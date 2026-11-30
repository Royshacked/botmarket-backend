// THE COVERAGE CONTRACT (docs/design/situation-network-coverage.md, Roy 2026-11-30): every entity's four places, the
// contract step that fills the empty ones, the limits keeping a place's only path, the sector rows, the tails and their
// crisis / upside flags, and the card lines.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placesOf, emptyPlaces, onlyPaths, coverageSummary, placeGroups, placeKey, effectSig, heldSmaller } from '../../services/situation/coverage.js'
import { fillContract, checkClaims, _setIO as setContractIO } from '../../services/situation/contract.js'
import { writeContract, contractPlaces, placeLines, _setIO as setGrowIO } from '../../services/situation/grow.js'
import { limitOut, limitLine, RANK_CEILING } from '../../services/situation/treeBuild.js'
import { tailFlags, TAIL_AT, flagsPrompt } from '../../services/situation/flags.js'
import { scoreIndustries, shapeEffects } from '../../services/situation/industries.js'
import { sectorTargets, withSectors, isSectorRowCode, SECTOR_ROWS } from '../../services/situation/market.js'
import { exposureLine } from '../../services/situation/exposure.js'
import { callsOf, sectorCallsOf } from '../../services/situation/scorecard.js'
import { coverageLines } from '../../services/situation/review.js'
import { newTargets } from '../../services/situation/update.js'
import { openers } from '../../services/situation/companyParts.js'
import { checkIndustry } from '../../services/situation/model.js'
import { sectorOf } from '../../services/situation/sectors.js'

const asOf = '2026-12-01'
const fx = (code, direction, bucket = 'medium', starts = 'now') => ({ code, direction, bucket, starts, lasts: 'quarters', why: 'w' })
const node = (node_id, options, over = {}) => ({
    node_id, tree: node_id, question: `${node_id}?`, status: 'live', kind: 'open', impact: 'high', layer: 'macro', given: null, resolve_by: '2027-02-01', review: null,
    options: options.map(([key, p, effects]) => ({ key, label: key, p, signpost: 's', effects, ends: null })), ...over,
})
const T = [{ code: '45301020', name: 'Semis', level: 'sub_industry' }, { code: '60101010', name: 'Diversified REITs', level: 'sub_industry' }, ...sectorTargets().slice(0, 1), { code: 'M_SPY', name: 'S&P 500', level: 'market' }]

test('placesOf: medium and large fill a place, small does not; the far window is where the effect STARTS; only live questions', () => {
    const nodes = [
        node('a', [['up', 0.05, [fx('45301020', 'up', 'large')]], ['down', 0.95, [fx('45301020', 'down', 'small')]]]),
        node('b', [['y', 0.5, [fx('45301020', 'down', 'medium', 'next_year')]], ['n', 0.5, []]]),
        node('gone', [['y', 1, [fx('60101010', 'up', 'large')]]], { status: 'resolved' }),
    ]
    const p = placesOf(nodes, T, asOf)
    assert.deepEqual([...p.get(placeKey('45301020', 'win', 'near'))], ['a'])          // a 5% path still fills its place
    assert.equal(p.get(placeKey('45301020', 'lose', 'near')).size, 0)                // small: no
    assert.deepEqual([...p.get(placeKey('45301020', 'lose', 'far'))], ['b'])
    assert.equal(p.get(placeKey('60101010', 'win', 'near')).size, 0)                 // answered: a path chosen, not open
    const empty = emptyPlaces(p, T, new Set([placeKey('M_SPY', 'win', 'far')]))
    assert.equal(empty.length, T.length * 4 - 2 - 1)
    assert.ok(!empty.some(e => e.code === 'M_SPY' && e.side === 'win' && e.window === 'far'))   // quiet: left out
})

test('placesOf: a sector row is filled only by an effect on the row itself, never by one of its industries', () => {
    const p = placesOf([node('a', [['y', 0.5, [fx('10102010', 'up', 'large')]], ['n', 0.5, [fx('S_10', 'down', 'large')]]])], [...T, { code: '10102010', name: 'Oil', level: 'sub_industry' }], asOf)
    assert.equal(p.get(placeKey('S_10', 'win', 'near')).size, 0)
    assert.equal(p.get(placeKey('S_10', 'lose', 'near')).size, 1)
})

test('onlyPaths: a place\'s single path and every question above it; a place with two paths has none', () => {
    const nodes = [
        node('top', [['y', 0.5, []], ['n', 0.5, []]]),
        node('kid', [['y', 0.5, [fx('60101010', 'up')]], ['n', 0.5, []]], { given: { node_id: 'top', option: 'y' } }),
        node('x1', [['y', 0.5, [fx('45301020', 'up')]], ['n', 0.5, []]]), node('x2', [['y', 0.5, [fx('45301020', 'up')]], ['n', 0.5, []]]),
    ]
    assert.deepEqual([...onlyPaths(nodes, T, asOf)].sort(), ['kid', 'top'])
})

test('coverageSummary: filled, empty and quiet counted, by level, with the lists', () => {
    const nodes = [node('a', [['y', 0.5, [fx('45301020', 'up'), fx('M_SPY', 'down', 'large')]], ['n', 0.5, [fx('45301020', 'down')]]])]
    const c = coverageSummary(nodes, T, asOf, [{ code: '60101010', side: 'win', window: 'far', why: 'nothing' }, { code: '45301020', side: 'win', window: 'near', why: 'filled anyway' }])
    assert.deepEqual([c.entities, c.places, c.filled, c.quiet, c.empty], [4, 16, 3, 1, 12])
    assert.deepEqual(c.by_level.sub_industry, { entities: 2, empty: 5, quiet: 1, smaller: 0 })
    assert.equal(c.quiet_list[0].why, 'nothing')                                       // a quiet place that got filled is just filled
    assert.ok(c.empty_list.every(p => p.code && p.side && p.window))
})

test('placeGroups: an industry in its sector, a sector row in its own, the market and themes together', () => {
    const empty = [{ code: '45301020', side: 'win', window: 'far' }, { code: 'S_10', side: 'lose', window: 'near' }, { code: 'M_SPY', side: 'win', window: 'near' }, { code: 'T_x', side: 'win', window: 'near' }]
    const g = placeGroups(empty, [...T, { code: 'T_x', name: 'X', level: 'theme' }], sectorOf)
    assert.deepEqual(g.map(x => [x.group, x.places.length]), [['45', 1], ['10', 1], ['market', 2]])
    assert.equal(g.find(x => x.group === 'market').sector, null)
})

test('writeContract: every place answered — new, existing (by its number) or quiet; the room capped; a refused question and its claim dropped; an unanswered place counted', async () => {
    const calls = []
    const ask = (q, over = {}) => ({ question: q, layer: '45', options: [{ key: 'a', label: 'A', rough: 50 }, { key: 'b', label: 'B', rough: 50 }], impact: 'high', uncertainty: 'medium', why: 'w', industries: ['45301020'], months: 9, tree: 't', under: null, ...over })
    setGrowIO({
        payer: async () => null, record: async () => {}, system: (k) => k,
        call: async (a) => { calls.push(a); return { data: { places: [
            { code: '45301020', side: 'win', window: 'far', answer: 'new', question: 1, why: null },
            { code: '45301020', side: 'lose', window: 'far', answer: 'new', question: 2, why: null },            // refused → no claim, unanswered
            { code: 'S_45', side: 'lose', window: 'far', answer: 'quiet', question: null, why: 'nothing could' },
            { code: 'S_45', side: 'win', window: 'far', answer: 'existing', question: 1, why: 'the old one does' },
            { code: 'NOT_ASKED', side: 'win', window: 'far', answer: 'quiet', question: null, why: 'x' }],
            questions: [ask('Does the CHIPS Act second round pay out by March 2027?'), ask('a?', { options: [{ key: 'a', label: 'A', rough: 1 }] }), ask('Does the Fed cut by June 2027?', { under: 1 })] } } },
    })
    const nodes = [node('existing', [['y', 0.5, []], ['n', 0.5, []]])]
    const groups = [{ group: '45', sector: '45', places: [{ code: '45301020', name: 'Semis', side: 'win', window: 'far' }, { code: '45301020', name: 'Semis', side: 'lose', window: 'far' },
        { code: 'S_45', name: 'IT', side: 'lose', window: 'far' }, { code: 'S_45', name: 'IT', side: 'win', window: 'far' }] }]
    const r = await writeContract({ text: 'TEXT', nodes, groups, industries: [...T, ...sectorTargets()], asOf })
    assert.equal(r.ok, true, r.reason)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].systemPrompt, 'contract')
    assert.match(calls[0].user, /Semis: WIN \(go up\), FAR/)
    assert.match(calls[0].user, /At most 2 new questions/)
    assert.deepEqual(r.added.map(q => q.question), ['Does the CHIPS Act second round pay out by March 2027?'])   // room 2: the bad one refused, the third past it
    assert.deepEqual(r.claims.map(c => [c.code, c.side, c.id]), [['45301020', 'win', r.added[0].id], ['S_45', 'win', 'existing']])
    assert.deepEqual(r.quiet, [{ code: 'S_45', side: 'lose', window: 'far', why: 'nothing could' }])
    assert.deepEqual([r.stats.refused.length, r.stats.unanswered], [1, 1])
    assert.match(r.gaps.join(), /left 1 places unanswered/)
    assert.deepEqual([contractPlaces(1), contractPlaces(9), contractPlaces(60)], [2, 3, 8])
    assert.match(placeLines([{ code: 'c', name: 'N', side: 'win', window: 'near' }, { code: 'c', name: 'N', side: 'lose', window: 'far' }]), /^- c N: WIN.*; LOSE/)
})

test('writeContract: the MARKET group writes first; the sectors see its questions, may point at them, and a repeat of one moves its claim to it', async () => {
    const users = []
    setGrowIO({
        payer: async () => null, record: async () => {}, system: (k) => k,
        call: async (a) => {
            users.push(a.user)
            const market = /US stock market as a whole/.test(a.user)
            const q = { question: 'Do US high-yield spreads widen past 500bp by June 2027?', layer: 'macro', options: [{ key: 'y', label: 'Yes', rough: 20 }, { key: 'n', label: 'No', rough: 80 }], impact: 'high', uncertainty: 'high', why: 'w', industries: [], months: 7, tree: 'credit', under: null }
            if (market) return { data: { places: [{ code: 'M_SPY', side: 'lose', window: 'far', answer: 'new', question: 1, why: null }], questions: [q] } }
            const shown = (a.user.match(/^(\d+)\. \(macro\) Do US high-yield spreads/m) ?? [])[1]
            return { data: { places: [{ code: '60101010', side: 'lose', window: 'far', answer: 'existing', question: Number(shown), why: 'credit' }, { code: '60101010', side: 'win', window: 'far', answer: 'new', question: 1, why: null }], questions: [q] } }
        },
    })
    const groups = [{ group: '60', sector: '60', places: [{ code: '60101010', name: 'REITs', side: 'lose', window: 'far' }, { code: '60101010', name: 'REITs', side: 'win', window: 'far' }] },
        { group: 'market', sector: null, places: [{ code: 'M_SPY', name: 'S&P', side: 'lose', window: 'far' }] }]
    const r = await writeContract({ text: 'T', nodes: [], groups, industries: T, asOf })
    assert.equal(r.ok, true, r.reason)
    assert.match(users[0], /US stock market as a whole/)                                    // the market first
    assert.match(users[1], /\(macro\) Do US high-yield spreads/)                            // the sector saw it
    assert.equal(r.added.length, 1)                                                         // the sector's repeat dropped
    assert.equal(r.stats.duplicates.length, 1)
    const id = r.added[0].id
    assert.deepEqual(r.claims.map(c => [c.code, c.side, c.id]), [['M_SPY', 'lose', id], ['60101010', 'lose', id], ['60101010', 'win', id]])
})

test('fillContract: round one fills, round two asks only what is still empty and not quiet; at most two rounds; new questions mapped and linked across stories only', async () => {
    const seen = { write: [], odds: 0, map: 0, links: [] }
    let k = 0
    setContractIO({
        write: async (o) => {
            seen.write.push(o.groups.flatMap(g => g.places.map(p => `${p.code}|${p.side}|${p.window}`)))
            const id = `q${++k}`
            return { ok: true, questions: [], added: [{ id, question: `${id}?`, tree: id, layer: 'macro', impact: 'high', uncertainty: 'medium', why: 'w', industries: [], months: 3, given: null, answered: null, options: [{ key: 'a', label: 'A', rough: 0.5, ends: null }, { key: 'b', label: 'B', rough: 0.5, ends: null }] }],
                quiet: k === 1 ? [{ code: 'S_10', side: 'win', window: 'far', why: 'none' }] : [], stats: {}, gaps: [], cost_usd: 1 }
        },
        odds: async (o) => { seen.odds++; seen.answered = o.answeredText({ answered: null }); return { ok: true, odds: new Map([...o.only].map(id => [id, { p: [0.4, 0.6], spread: 0, confidence: 'high', reasoning: 'r', base_rate: null, lag: null, resolve_by: '2027-02-01', signposts: { a: 's', b: 's' } }])), gaps: [], cost_usd: 1 } },
        map: async (made) => { seen.map++; return { ok: true, effects: new Map(made.map(n => [`${n.node_id}|a`, [fx('45301020', 'up', 'large')]])), cost_usd: 1 } },
        links: async (all, ids) => { seen.links.push(ids); return { ok: true, links: [{ link_id: 'L', from: { node_id: ids[0], option: 'a' }, to: { node_id: 'old', option: 'y' }, shift: 1, live: true }, { link_id: 'IN', from: { node_id: ids[0], option: 'a' }, to: { node_id: ids[0], option: 'b' }, shift: 1, live: true }], cost_usd: 1 } },
    })
    const old = node('old', [['y', 0.5, []], ['n', 0.5, []]])
    const r = await fillContract({ text: 'T', nodes: [old], targets: T, asOf })
    assert.equal(r.ok, true)
    assert.equal(seen.write.length, 2)                                                    // two rounds, no more
    assert.equal(seen.answered, null)                                                     // the odds call always gets a callable (dev 2026-11-30: null crashed it)
    assert.ok(seen.write[0].includes('45301020|win|near') && !seen.write[1].includes('45301020|win|near'))   // filled in round one
    assert.ok(!seen.write[1].includes('S_10|win|far'))                                    // quiet: not asked again this run
    assert.equal(r.added.length, 2)
    assert.equal(r.nodes.length, 3)
    assert.equal(r.forecasts.length, 4)
    assert.deepEqual(r.links.map(l => l.link_id), ['L'])                                  // a link inside one story dropped
    assert.equal(r.cost_usd, 2 * 3 + 1)
    assert.deepEqual(r.stats.rounds.map(x => x.questions), [1, 1])
    assert.ok(r.coverage.empty < T.length * 4)
})

test('fillContract: the budget stops it before a paid call, with a gap; link: false leaves the links to the caller; nothing empty → no call', async () => {
    let writes = 0
    setContractIO({ write: async () => { writes++; return { ok: true, questions: [], added: [], quiet: [], stats: {}, gaps: [], cost_usd: 5 } }, links: async () => { throw new Error('no') } })
    const r = await fillContract({ text: 'T', nodes: [], targets: T, asOf, budget: 0 })
    assert.equal(writes, 0)
    assert.match(r.gaps.join(), /stopped before round 1/)
    const full = node('f', [['y', 0.5, T.flatMap(t => [fx(t.code, 'up', 'large'), fx(t.code, 'down', 'large'), fx(t.code, 'up', 'large', 'next_year'), fx(t.code, 'down', 'large', 'next_year')])]])
    const none = await fillContract({ text: 'T', nodes: [full], targets: T.filter(t => t.level !== 'market'), asOf, link: false })
    assert.deepEqual([none.ok, none.added.length, writes, none.coverage.empty], [true, 0, 0, 0])
})

test('fillContract: a question under an answer that had ended opens it again; a failed mapping is a gap and the question stays, unmapped', async () => {
    setContractIO({
        write: async () => ({ ok: true, questions: [], added: [{ id: 'c1', question: 'c1?', tree: 'old', layer: 'macro', impact: 'high', why: 'w', industries: [], months: 3, given: { q: 'old', option: 'n' }, answered: null, options: [{ key: 'a', label: 'A', rough: 0.5, ends: null }, { key: 'b', label: 'B', rough: 0.5, ends: null }] }], quiet: [], stats: {}, gaps: [], cost_usd: 0 }),
        odds: async (o) => ({ ok: true, odds: new Map([...o.only].map(id => [id, { p: [0.5, 0.5], spread: 0, confidence: 'high', reasoning: 'r', base_rate: null, lag: null, resolve_by: '2027-02-01', signposts: { a: 's', b: 's' } }])), gaps: [], cost_usd: 0 }),
        map: async () => ({ ok: false, reason: 'down', cost_usd: 0 }), links: async () => ({ ok: true, links: [], cost_usd: 0 }),
    })
    const old = node('old', [['y', 0.5, []], ['n', 0.5, []]])
    old.options[1].ends = 'nothing further'
    const r = await fillContract({ text: 'T', nodes: [old], targets: T, asOf, rounds: 1 })
    assert.equal(r.nodes.find(n => n.node_id === 'old').options[1].ends, null)
    assert.match(r.gaps.join(), /not mapped/)
    assert.equal(r.added.length, 1)
})

test('checkClaims: borne out, never judged (to map again), judged otherwise, or lost', () => {
    const nodes = [
        node('a', [['y', 0.5, [fx('45301020', 'up', 'large')]], ['n', 0.5, [fx('60101010', 'down', 'small')]]]),
        node('gone', [['y', 0.5, []], ['n', 0.5, []]], { status: 'dropped' }),
    ]
    const claims = [{ code: '45301020', side: 'win', window: 'near', id: 'q1' }, { code: '60101010', side: 'lose', window: 'near', id: 'a' },
        { code: 'M_SPY', side: 'lose', window: 'far', id: 'a' }, { code: '45301020', side: 'win', window: 'near', id: 'gone' }, { code: '45301020', side: 'win', window: 'near', id: 'never' }]
    const r = checkClaims(claims, new Map([['q1', 'a']]), nodes, T, asOf)
    assert.equal(r.filled, 1)
    assert.deepEqual(r.disagreed.map(c => c.code), ['60101010'])                           // mapped small: the mapping's word stands
    assert.deepEqual(r.remap.map(c => [c.code, c.node_id]), [['M_SPY', 'a']])
    assert.equal(r.lost, 2)
})

test('fillContract: a claim the mapping never judged is mapped again for that pair alone; only the claimed pair is added', async () => {
    const maps = []
    setContractIO({
        write: async () => ({ ok: true, questions: [], added: [], claims: [{ code: '60101010', side: 'lose', window: 'near', id: 'old' }], quiet: [], stats: {}, gaps: [], cost_usd: 0 }),
        map: async (nodes, targets) => { maps.push([nodes.map(n => n.node_id), targets.map(t => t.code)]); return { ok: true, effects: new Map([['old|y', [fx('60101010', 'down', 'medium'), fx('45301020', 'up', 'large')]]]), cost_usd: 0.5 } },
        links: async () => ({ ok: true, links: [], cost_usd: 0 }),
    })
    const old = node('old', [['y', 0.5, [fx('S_10', 'up', 'small')]], ['n', 0.5, []]])
    const r = await fillContract({ text: 'T', nodes: [old], targets: T, asOf, rounds: 1 })
    assert.deepEqual(maps, [[['old'], ['60101010']]])
    const effects = r.nodes[0].options[0].effects.map(e => e.code)
    assert.deepEqual(effects, ['S_10', '60101010'])                                         // not the unclaimed 45301020
    assert.deepEqual([r.stats.rounds[0].remapped, r.stats.rounds[0].remap_filled], [1, 1])
    assert.equal(r.cost_usd, 0.5)
})

test('mapped smaller: a place held while its question is live and its mapping of that code unchanged; counted apart from empty and quiet', () => {
    const a = node('a', [['y', 0.5, [fx('60101010', 'down', 'small')]], ['n', 0.5, []]])
    const rec = { code: '60101010', side: 'lose', window: 'near', node_id: 'a', question: 'a?', sig: effectSig(a, '60101010') }
    assert.equal(rec.sig, 'y:down:small:now')
    assert.equal(effectSig(a, 'M_SPY'), 'none')
    assert.equal(heldSmaller([rec], [a]).length, 1)
    assert.equal(heldSmaller([rec], [{ ...a, status: 'resolved' }]).length, 0)                       // its question answered
    const remapped = node('a', [['y', 0.5, [fx('60101010', 'down', 'medium')]], ['n', 0.5, []]])
    assert.equal(heldSmaller([rec], [remapped]).length, 0)                                              // mapped otherwise
    const c = coverageSummary([a], T, asOf, [], [rec])
    assert.deepEqual([c.smaller, c.by_level.sub_industry.smaller, c.smaller_list[0].question], [1, 1, 'a?'])
    assert.ok(!c.empty_list.some(p => p.code === '60101010' && p.side === 'lose' && p.window === 'near'))
    assert.equal(c.empty + c.quiet + c.smaller + c.filled, c.places)
})

test('fillContract: a claim judged smaller is recorded with its question and not asked again in round two; a carried one is not asked at all', async () => {
    const asked = []
    setContractIO({
        write: async (o) => { asked.push(o.groups.flatMap(g => g.places.map(p => `${p.code}|${p.side}|${p.window}`))); return { ok: true, questions: [], added: [], claims: asked.length === 1 ? [{ code: '60101010', side: 'lose', window: 'near', id: 'old' }] : [], quiet: [], stats: {}, gaps: [], cost_usd: 0 } },
        map: async () => ({ ok: true, effects: new Map(), cost_usd: 0 }), links: async () => ({ ok: true, links: [], cost_usd: 0 }),
    })
    const old = node('old', [['y', 0.5, [fx('60101010', 'down', 'small')]], ['n', 0.5, []]])
    const carried = [{ code: '45301020', side: 'win', window: 'far', node_id: 'old', question: 'old?', sig: 'none' }]
    const r = await fillContract({ text: 'T', nodes: [old], targets: T, asOf, smaller: carried })
    assert.ok(!asked[0].includes('45301020|win|far'))                                                    // carried: not asked
    assert.ok(asked[0].includes('60101010|lose|near') && !asked[1].includes('60101010|lose|near'))      // judged smaller in round one
    assert.deepEqual(r.smaller.map(x => [x.code, x.node_id, x.sig]), [['45301020', 'old', 'none'], ['60101010', 'old', 'y:down:small:now']])
    assert.equal(r.coverage.smaller, 2)
})

test('limitOut: a question that is some entity\'s ONLY path is kept BESIDE the limits, uncounted; two on one place compete — and the cut never empties the place: the better one comes back', () => {
    const filler = (id) => node(id, [['y', 0.5, [fx('45301020', 'up', 'small')]], ['n', 0.5, []]], { impact: 'high', layer: '45' })
    const sole = node('sole', [['y', 0.5, [fx('60101010', 'down', 'medium')]], ['n', 0.5, []]], { impact: 'low', layer: '60' })
    const nodes = [filler('f1'), filler('f2'), filler('f3'), sole]
    const out = limitOut(nodes, { total: 2, starts: null, perStory: null, longStarts: null, sectorStarts: false, depth: 2 }, { asOf, industries: T })
    assert.ok(!out.has('sole'))
    assert.deepEqual([...out.keys()], ['f3'])
    const twin = node('twin', [['y', 0.5, [fx('60101010', 'down', 'large')]], ['n', 0.5, []]], { impact: 'medium', layer: '60' })
    const both = limitOut([...nodes, twin], { total: 2, starts: null, perStory: null, longStarts: null, sectorStarts: false, depth: 2 }, { asOf, industries: T })
    assert.equal([...both.keys()].filter(id => id === 'sole' || id === 'twin').length, 1)                  // one comes back: the place keeps a path
    assert.ok(!both.has('twin'))                                                                          // the better-ranked one
})

test('checkClaims: a market claim the mapping bore out but the market-breadth rule took off is NARROW — not remapped, recorded apart', async () => {
    const raw = [node('m', [['y', 0.5, [fx('M_SPY', 'down', 'large'), fx('45301020', 'down', 'small')]], ['n', 0.5, []]])]
    const { asScored } = await import('../../services/situation/contract.js')
    const r = checkClaims([{ code: 'M_SPY', side: 'lose', window: 'near', id: 'm' }], new Map(), asScored(raw), T, asOf, raw)
    assert.deepEqual([r.filled, r.narrow.length, r.remap.length, r.disagreed.length], [0, 1, 0, 0])
    const lines = coverageLines({ run: { stats: { coverage: { entities: 1, places: 4, filled: 0, empty: 0, quiet: 0, smaller: 2,
        smaller_list: [{ code: 'M_SPY', name: 'S&P 500', side: 'lose', window: 'near', why: 'narrow' }, { code: 'x', name: 'Tobacco', side: 'win', window: 'far' }] } } } })
    assert.ok(lines.some(l => /^Asked, too narrow to move the market .*S&P 500 \(down near\)/.test(l)))
    assert.ok(lines.some(l => /^Asked, mapped smaller .*Tobacco \(up far\)/.test(l) && !/S&P/.test(l)))
})

test('the sector rows carry their ETF\'s sensitivities; the mapping keeps sector and market effects outside its 8 places', () => {
    const t = sectorTargets({ S_60: { beta: 1.1, rates: { slope: -4, t: -3 }, oil: null, dollar: null } })
    assert.match(exposureLine(t.find(x => x.code === 'S_60')), /XLRE .* beta 1\.10\. after the market: -4\.00% per \+1pt 10y/)
    assert.equal(withSectors([], { S_10: { beta: 1 } })[0].sens.beta, 1)
    const branches = [{ node_id: 'n', option: 'y' }]
    const codes = new Set([...Array.from({ length: 9 }, (_, i) => `1010101${i}`), 'S_10', 'M_SPY'])
    const e = shapeEffects({ branches: [{ branch: 1, effects: [...[...codes].filter(c => /^1/.test(c)).map(code => ({ code, direction: 'up', bucket: 'small' })), { code: 'S_10', direction: 'up', bucket: 'large' }, { code: 'M_SPY', direction: 'up', bucket: 'large' }] }] }, branches, codes)
    assert.deepEqual(e.effects.get('n|y').map(x => x.code).filter(c => !/^1/.test(c)), ['S_10', 'M_SPY'])
    assert.equal(e.effects.get('n|y').filter(x => /^1/.test(x.code)).length, 8)
})

test('scoreIndustries: the tail is the chance of a LARGE net move each way', () => {
    const nodes = [node('a', [['big', 0.5, [fx('M_SPY', 'down', 'large')]], ['med', 0.5, [fx('M_SPY', 'up', 'medium')]]])]
    const effects = new Map(nodes[0].options.map(o => [`a|${o.key}`, o.effects]))
    const r = scoreIndustries(nodes, [], effects, [{ code: 'M_SPY', name: 'SPY', level: 'market' }], { samples: 2000, asOf })[0]
    assert.ok(Math.abs(r.tail.p_lose - 0.5) < 0.05)
    assert.equal(r.tail.p_win, 0)                                                          // medium (2) is under TAIL_AT (3)
    assert.ok(r.far.tail)
    assert.deepEqual(checkIndustry({ ...r, name: 'SPY' }).value.tail, r.tail)
})

test('tailFlags: crisis at TAIL_AT or a rise of TAIL_RISE, upside the same; the market and sectors only; the paths carrying it', () => {
    const row = (code, level, lose, win, far = null) => ({ code, name: code, level, p_win: 0, p_lose: 0, tail: { p_win: win, p_lose: lose }, paths: [{ node_id: 'n', option: 'o', question: 'Recession?', label: 'Yes', weight: -1 }, { node_id: 'm', option: 'p', question: 'Cut?', label: 'Yes', weight: 0.5 }], far })
    const now = [row('M_SPY', 'market', TAIL_AT, 0.05), row('S_60', 'sector', 0.18, 0.3), row('60101010', 'sub_industry', 0.9, 0.9), row('M_QQQ', 'market', 0.1, 0.1, { p_win: 0, p_lose: 0, tail: { p_win: 0.4, p_lose: 0 }, paths: [] })]
    const f = tailFlags([row('S_60', 'sector', 0.05, 0.3)], now)
    assert.deepEqual(f.map(x => [x.kind, x.code, x.window]), [['upside', 'M_QQQ', 'far'], ['upside', 'S_60', 'near'], ['crisis', 'M_SPY', 'near'], ['crisis', 'S_60', 'near']])
    assert.equal(f.find(x => x.code === 'M_SPY').paths[0].question, 'Recession?')
    assert.ok(Math.abs(f.find(x => x.kind === 'crisis' && x.code === 'S_60').rose - 0.13) < 1e-9)
    assert.match(flagsPrompt(f, asOf), /CRISIS POSSIBLE — market M_SPY, next 6 months: chance of a large fall 25%/)
    assert.deepEqual(tailFlags([], [{ code: 'M_SPY', level: 'market', p_win: 0, p_lose: 0 }]), [])   // a row from before the tails
})

test('the sector rows: eleven, S_ codes, ETFs; added once; mapped with their own words; out of the industry baskets and the company parts', () => {
    assert.equal(SECTOR_ROWS.length, 11)
    assert.deepEqual([isSectorRowCode('S_10'), isSectorRowCode('10'), sectorOf('S_10')], [true, false, null])
    assert.equal(withSectors(withSectors([])).length, 11)
    assert.match(exposureLine(sectorTargets()[0]), /a whole SECTOR, as its ETF XLE/)
    const rows = [{ level: 'sector', code: 'S_10', p_win: 0.7, p_lose: 0.1, open: true, held: { p_win: 0.7, p_lose: 0.1 } }, { level: 'sub_industry', code: '10102010', p_win: 0.7, p_lose: 0.1, open: true, held: { p_win: 0.7, p_lose: 0.1 } }]
    assert.deepEqual(callsOf(rows, asOf).long, ['sub_industry:10102010'])
    assert.deepEqual(sectorCallsOf(rows, asOf).long, ['sector:S_10'])
    assert.deepEqual(openers({ industries: rows }).map(o => o.basket), ['sub_industry:10102010'])
    assert.deepEqual(newTargets([...sectorTargets().slice(0, 2), { code: '1', level: 'industry' }], ['S_10'], []).map(t => t.code), ['S_15'])
})

test('coverageLines: the counts, the empty and quiet entities, and the market\'s danger and good paths; nothing for an old run', () => {
    const run = { run: { stats: { coverage: { entities: 2, places: 8, filled: 5, empty: 2, quiet: 1, added: 3,
        empty_list: [{ code: 'a', name: 'Office REITs', side: 'lose', window: 'far' }, { code: 'a', name: 'Office REITs', side: 'win', window: 'near' }], quiet_list: [{ code: 'b', name: 'Tobacco', side: 'win', window: 'far', why: 'x' }] } } },
        industries: [{ code: 'M_SPY', paths: [{ question: 'CPI 4%?', label: 'Yes', weight: -1 }, { question: 'Cut?', label: 'Yes', weight: 0.4 }], far: { paths: [{ question: 'Spreads 500bp?', label: 'Yes', weight: -0.5 }] } }] }
    const l = coverageLines(run)
    assert.match(l[0], /5 of 8 places filled across 2 entities; 2 empty, 1 quiet, 0 asked but mapped smaller \(3 questions added/)
    assert.match(l[1], /Empty: Office REITs \(down far, up near\)/)
    assert.match(l[2], /Quiet .*Tobacco \(up far\)/)
    assert.match(l[3], /Market danger paths: CPI 4%\? → Yes; Spreads 500bp\? → Yes/)
    assert.match(l[4], /Market good paths: Cut\? → Yes/)
    assert.deepEqual(coverageLines({ run: { stats: {} } }), [])
})

test('limitLine: 0 while the news room has room; full, the weakest kept rank (not counting questions due soon or sole paths)', () => {
    const q = (id, p, over = {}) => node(id, [['y', p, [fx('45301020', 'up', 'small')]], ['n', 1 - p, []]], { layer: 'macro', ...over })
    const nodes = [q('strong', 0.5), q('mid', 0.8), q('weak', 0.95), q('soon', 0.99, { resolve_by: '2026-12-05' })]
    const lim = { total: 10, starts: null, perStory: null, longStarts: null, sectorStarts: false, depth: 2 }
    assert.equal(limitLine(nodes, lim, { asOf, industries: T }), 0)                              // room
    const full = { ...lim, total: 3 }
    const line = limitLine(nodes, full, { asOf, industries: T })
    assert.ok(line > 0)
    // The cut keeps 'soon' and the two best; the line is the weaker of those two, never the due-soon one's rank.
    const out = limitOut(nodes, full, { asOf, industries: T })
    assert.deepEqual([...out.keys()], ['weak'])
    assert.ok(line <= RANK_CEILING)
    assert.equal(limitLine(nodes, null, { asOf }), 0)
})

test('fillContract: the budget is checked before EVERY paid call — a round that used it up gives no odds and no mapping, with a gap', async () => {
    const called = []
    setContractIO({
        write: async () => { called.push('write'); return { ok: true, questions: [], added: [{ id: 'q1', question: 'q1?', tree: 'q1', layer: 'macro', impact: 'high', why: 'w', industries: [], months: 3, given: null, answered: null, options: [{ key: 'a', label: 'A', rough: 0.5, ends: null }, { key: 'b', label: 'B', rough: 0.5, ends: null }] }], quiet: [], stats: {}, gaps: [], cost_usd: 2 } },
        odds: async () => { called.push('odds'); return { ok: true, odds: new Map(), gaps: [], cost_usd: 0 } },
        map: async () => { called.push('map'); return { ok: true, effects: new Map(), cost_usd: 0 } }, links: async () => { called.push('links'); return { ok: true, links: [], cost_usd: 0 } },
    })
    const r = await fillContract({ text: 'T', nodes: [], targets: T, asOf, budget: 1 })
    assert.deepEqual(called, ['write'])
    assert.match(r.gaps.join(), /were not given odds: the ceiling/)
})
