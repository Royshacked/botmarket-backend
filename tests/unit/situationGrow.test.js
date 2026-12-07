// Writing the trees (services/situation/grow.js; docs/design/situation-network-trees.md §3).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shapeQuestion, writeTrees, pathChance, levelOf, treeText, chainText, gapPlaces, openOf, storiesSchema, growSchema, gapsSchema, isNearQ, lackingCompanions, NEAR_MONTHS, nodesAsQuestions, growNetwork, extendsBranch, contractSchema, ownsTheme, themesWithoutOwn, _setIO } from '../../services/situation/grow.js'

const INDS = [{ code: '35101010', name: 'Devices' }, { code: '35202010', name: 'Pharma' }, { code: '45301020', name: 'Semis' }]
const CODES = new Set(INDS.map(i => i.code))
const opt = (key, rough = 50) => ({ key, label: key.toUpperCase(), rough })
const raw = (question, over = {}) => ({ question, layer: 'macro', tree: 'T one', options: [opt('yes', 60), opt('no', 40)], impact: 'high', uncertainty: 'high', why: 'w', industries: [], months: 3, core: 'none', from_answered: null, under: null, role: 'decision', of: null, ...over })
const END = (n) => ({ branch: n, follow_ups: [], ends: 'stops' })

/** A model that answers by kind; `seen` keeps every call. */
function model({ stories = [], grow = (n) => Array.from({ length: n }, (_, i) => END(i + 1)), gaps = () => ({ industries: [], questions: [] }), core = () => [] }) {
    const seen = []
    _setIO({ payer: async () => null, record: async () => {}, system: (k) => k, call: async (a) => {
        seen.push(a)
        a.onUsage({ input_tokens: 1000, output_tokens: 100 }, 'claude-opus-5-5')
        if (a.systemPrompt === 'stories') return { data: { stories: /Nothing else\.$/.test(a.user) ? core(a.user) : stories } }
        if (a.systemPrompt === 'gaps') { const d = gaps(a.user); if (d instanceof Error) throw d; return { data: d } }
        const n = Number(/THE BRANCHES TO HANDLE \((\d+)\)/.exec(a.user)[1]), d = grow(n, a.user)
        if (d instanceof Error) throw d
        return { data: { branches: d } }
    } })
    return seen
}
const write = (over = {}) => writeTrees({ text: 'THE STATE', industries: INDS, sectors: [], ...over })

test('schemas: every object closed and fully required', () => {
    const walk = (s) => { if (s?.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk) } if (s?.items) walk(s.items) }
    for (const s of [storiesSchema(), growSchema(), gapsSchema()]) walk(s)
})

test('shapeQuestion: rough sums to one, unknown industries go, a follow-up loses "it never came"', () => {
    const a = shapeQuestion(raw('Q?', { industries: ['35202010', '35202010', '99'], options: [opt('yes', 30), opt('no', 30)] }), CODES)
    assert.deepEqual(a.options.map(o => o.rough), [0.5, 0.5])
    assert.deepEqual(a.industries, ['35202010'])
    assert.deepEqual(shapeQuestion(raw('Q?', { options: [opt('a'), opt('b'), opt('not_imposed')] }), CODES, { followUp: true }).options.map(o => o.key), ['a', 'b'])
    assert.match(shapeQuestion(raw('Q?', { options: [opt('a'), opt('not_imposed')] }), CODES, { followUp: true }).refused, /2–4 answers/)
    assert.equal(shapeQuestion(raw('Q?', { options: [opt('a'), opt('not_imposed')] }), CODES).refused, undefined)
    for (const bad of [raw(''), raw('Q?', { options: [opt('a'), opt('a')] }), raw('Q?', { impact: 'huge' }), null]) assert.ok(shapeQuestion(bad, CODES).refused)
    assert.deepEqual(shapeQuestion(raw('Q?', { options: [opt('a', 0), opt('b', 0)] }), CODES).options.map(o => o.rough), [0.5, 0.5])
})

test('writeTrees: every answer is grown or ended, level by level to the depth limit; follow-ups keep their branch and story', async () => {
    const seen = model({ stories: [raw('Start?')], grow: (n, user) => Array.from({ length: n }, (_, i) => (/→ YES {3}/.test(user.split('\n').find(l => l.startsWith(`${i + 1}. "`))) ? { branch: i + 1, follow_ups: [raw(`${user.includes('⇒') ? 'Then what happens' : 'Next'} ${i + 1} of ${n}?`, { layer: '45' })], ends: null } : END(i + 1))) })
    const r = await write({ maxDepth: 3 })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.questions.map(q => q.given), [null, { q: 'q1', option: 'yes' }, { q: 'q2', option: 'yes' }])
    assert.deepEqual(r.questions.map(q => q.tree), ['t_one', 't_one', 't_one'])
    assert.equal(r.questions[1].layer, '45')
    assert.equal(r.questions[0].options[1].ends, 'stops')
    assert.equal(r.questions[2].options[0].ends, null)          // at the limit: not asked
    assert.equal(seen.filter(a => a.systemPrompt === 'grow').length, 2)
    assert.deepEqual([r.stats.grown, r.stats.ended, r.stats.failed], [2, 2, 0])
    assert.ok(r.cost_usd > 0)
    const byId = new Map(r.questions.map(q => [q.id, q]))
    assert.equal(levelOf(r.questions[2], byId), 3)
    assert.ok(Math.abs(pathChance(r.questions[2], 'yes', byId) - 0.216) < 1e-9)
    assert.match(chainText(r.questions[1], 'no', byId), /"Start\?" → YES {2}⇒ {2}"Next 1 of 2\?" → NO/)
    assert.match(treeText(r.questions), /^1\. \(macro\) Start\?[^\n]*\n {2}2\. \(45\) \[if YES\] Next/)
})

test('writeTrees: a branch not worth it, a full tree, a failed or partial grow call and a refused follow-up are counted, never lost quietly', async () => {
    model({ stories: [raw('Start?', { options: [opt('yes', 95), opt('no', 5)] })] })
    const weak = await write({ minWorth: 0.3 })
    assert.deepEqual([weak.stats.asked, weak.stats.not_worth], [1, 1])
    model({ stories: [raw('A?'), raw('B?')] })
    const full = await write({ maxQuestions: 3 })
    assert.deepEqual([full.stats.asked, full.stats.no_room], [1, 3])
    assert.match(full.gaps.join(), /not grown: the guard of 3 new questions a run was hit/)
    model({ stories: [raw('A?')], grow: () => new Error('down') })
    const down = await write()
    assert.equal(down.ok, true)
    assert.equal(down.stats.failed, 2)
    assert.match(down.gaps.join(), /2 branches were not grown: down/)
    model({ stories: [raw('A?')], grow: () => [{ branch: 1, follow_ups: [raw('Bad?', { options: [opt('x'), opt('not_announced')] })], ends: null }, { branch: 9, follow_ups: [], ends: 'x' }] })
    const part = await write()
    assert.equal(part.stats.failed, 2)
    assert.equal(part.stats.refused.length, 1)
    assert.equal(part.questions.length, 1)
    assert.equal(openOf(part.questions, part.questions, 4).length, 2)
})

test('writeTrees: the gaps — covered by the tree, by a new question, or nothing open; a new one can reopen an ended branch and is grown itself', async () => {
    const seen = model({
        stories: [raw('Start?', { industries: ['45301020'] })],
        gaps: (user) => { assert.match(user, /WITHIN 6 MONTHS NAMES \(2\)/); assert.match(user, /At most 2 new questions/); return {
            industries: [{ code: '35101010', covered_by: 1, nothing_open: null }, { code: '35202010', covered_by: null, nothing_open: null }, { code: '45301020', covered_by: 1, nothing_open: null }],
            questions: [raw('Pharma?', { layer: '35', under: 2, industries: ['35202010'], options: [opt('a'), opt('b'), opt('not_imposed')] }), raw('Alone?', { layer: '35', tree: 'own' }), raw('Third?')] } },
    })
    const r = await write({ sectors: ['35', '45'] })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.questions.map(q => q.question), ['Start?', 'Pharma?', 'Alone?'])
    assert.deepEqual(r.questions[1].given, { q: 'q1', option: 'no' })
    assert.equal(r.questions[0].options.find(o => o.key === 'no').ends, null)
    assert.equal(r.questions[2].tree, 'own')
    assert.deepEqual(r.questions[0].industries, ['45301020', '35101010'])
    assert.deepEqual(r.stats.coverage.find(c => c.sector === '35'), { sector: '35', industries: 2, open: 2, by_new: 1, by_tree: 1, nothing: 0 })
    assert.equal(r.stats.coverage.find(c => c.sector === '45').open, 0)
    assert.equal(seen.filter(a => a.systemPrompt === 'gaps').length, 1)
    assert.ok(r.questions.slice(1).every(q => q.options.every(o => o.ends === 'stops')))
    model({ stories: [raw('Start?')], gaps: () => new Error('down') })
    assert.match((await write({ sectors: ['35'] })).gaps.join(), /Health Care: its uncovered industries were not looked at \(down\)/)
    assert.deepEqual([6, 13, 24].map(gapPlaces), [2, 5, 8])
})

test('writeTrees: a story can start from an answered question; no usable story, or a failed call, is a clear failure', async () => {
    model({ stories: [raw('After it?', { from_answered: 1 }), raw('Other?', { from_answered: 7 })] })
    const r = await write({ answered: [{ node_id: 'n1', resolved: { option: 'imposed' } }] })
    assert.deepEqual(r.questions.map(q => q.answered), [{ node_id: 'n1', option: 'imposed' }, null])
    model({ stories: [raw('')] })
    assert.match((await write()).reason, /no usable story/)
    _setIO({ call: async () => { throw new Error('overloaded') } })
    assert.match((await write()).reason, /not written: overloaded/)
})

test('writeTrees: a core subject with no story is asked for once more; still none is a gap; another subject is not taken', async () => {
    const all = (xs) => xs.map(c => raw(`${c}?`, { core: c }))
    const seen = model({ stories: [raw('Fed?', { core: 'inflation_fed_rates' }), raw('Own?')], core: (user) => { assert.match(user, /core subjects: growth_jobs, energy, tariffs_trade, geopolitics\./); assert.doesNotMatch(user, /TRENDS/); return [...all(['growth_jobs', 'growth_jobs', 'energy', 'tariffs_trade']), raw('Extra?')] } })
    const r = await write({ maxDepth: 1 })
    assert.deepEqual(r.questions.map(q => q.core), ['inflation_fed_rates', null, 'growth_jobs', 'energy', 'tariffs_trade'])
    assert.equal(r.stats.stories, 5)
    assert.match(r.gaps.join(), /no story on geopolitics$/)
    assert.equal(seen.filter(a => a.systemPrompt === 'stories').length, 2)
    const full = model({ stories: all(['inflation_fed_rates', 'growth_jobs', 'energy', 'tariffs_trade', 'geopolitics']) })
    assert.deepEqual((await write({ maxDepth: 1 })).gaps, [])
    assert.equal(full.length, 1)
})

test('writeTrees: one question under two answers of the same question is counted', async () => {
    model({ stories: [raw('Start?')], grow: (n) => Array.from({ length: n }, (_, i) => ({ branch: i + 1, follow_ups: [raw('What is the Baker Hughes rig count in June?')], ends: null })) })
    assert.equal((await write({ maxDepth: 2 })).stats.repeated.length, 1)
})

test('months: kept as whole months from 0 to 36, missing is null; only a question answered within 6 months is near', () => {
    assert.deepEqual([2.4, -3, 99, null, undefined, 'x'].map(m => shapeQuestion(raw('Q?', { months: m }), CODES).months), [2, 0, 36, null, null, null])
    assert.deepEqual([{ months: 0 }, { months: NEAR_MONTHS }, { months: 7 }, { months: null }, {}].map(isNearQ), [true, true, false, false, false])
})

test('writeTrees: the gaps count only NEAR questions — a far question naming an industry, or pointed to, does not cover it', async () => {
    let asked = ''
    model({
        stories: [raw('Far?', { industries: ['35101010'], months: 12 }), raw('Near?', { tree: 'n', months: 2 })],
        gaps: (user) => { asked = user; return { industries: [{ code: '35101010', covered_by: 1, nothing_open: null }, { code: '35202010', covered_by: 2, nothing_open: null }], questions: [] } },
    })
    const r = await write({ sectors: ['35'], maxDepth: 1 })
    assert.match(asked, /WITHIN 6 MONTHS NAMES \(2\)/)                      // the far one's industry is still open
    assert.match(asked, /Far\?[^\n]*\[answered in about 12 months\]/)
    assert.deepEqual(r.questions.map(q => q.industries), [['35101010'], ['35202010']])   // only the near one is told
    assert.deepEqual(r.stats.coverage[0], { sector: '35', industries: 2, open: 2, by_new: 0, by_tree: 1, nothing: 0 })
})

test('writeTrees: every trend gets its cause and rival — the missing ones asked once, only those taken, still missing is a gap', async () => {
    const trend = raw('Capex?', { tree: 'ai_capex', role: 'trend' })
    let asked = ''
    const seen = model({
        stories: [trend, raw('Why?', { tree: 'ai_rev', role: 'cause', of: 'ai_capex' }), raw('Orphan?', { tree: 'x', role: 'rival', of: 'nothing' }), raw('Jobs?', { tree: 'jobs', role: 'trend' })],
        core: (user) => { asked = user; return [raw('Cheap?', { tree: 'cheap', role: 'rival', of: 'AI capex' }), raw('Again?', { tree: 'again', role: 'cause', of: 'ai_capex' }), raw('Dup?', { tree: 'dup', role: 'rival', of: 'ai_capex' })] },
    })
    const r = await write({ maxDepth: 1 })
    assert.match(asked, /- tree ai_capex: "Capex\?" needs: rival \(what could break it: technology, demand or competition\)\n/)
    assert.match(asked, /- tree jobs: "Jobs\?" needs: cause \(why it keeps going\) and rival/)
    assert.deepEqual(r.questions.map(q => [q.question, q.role, q.role_of]), [
        ['Capex?', 'trend', null], ['Why?', 'cause', 'ai_capex'], ['Orphan?', 'decision', null], ['Jobs?', 'trend', null], ['Cheap?', 'rival', 'ai_capex']])
    assert.deepEqual(lackingCompanions(r.questions).map(t => [t.q.tree, t.want]), [['jobs', ['cause', 'rival']]])
    assert.deepEqual(r.questions.map(q => q.tree), ['ai_capex', 'ai_capex_cause', 'x', 'jobs', 'ai_capex_rival'])   // a companion is its own story
    assert.match(r.gaps.join(), /the trend jobs has no cause or rival story/)
    assert.deepEqual(r.stats.roles, { decision: 1, trend: 2, cause: 1, rival: 1 })
    assert.equal(seen.filter(a => a.systemPrompt === 'stories').length, 2)
    // A trend with both companions, and every core subject: one call only.
    const cores = ['inflation_fed_rates', 'growth_jobs', 'energy', 'tariffs_trade', 'geopolitics'].map(c => raw(`${c}?`, { core: c, tree: c }))
    const one = model({ stories: [...cores, trend, raw('W?', { tree: 'w', role: 'cause', of: 'ai_capex' }), raw('R?', { tree: 'r', role: 'rival', of: 'ai_capex' })] })
    assert.deepEqual((await write({ maxDepth: 1 })).gaps, [])
    assert.equal(one.length, 1)
})

// ── the weekly grow (trees §6) ──
const liveNode = (node_id, over = {}) => ({ node_id, question: `${node_id}?`, tree: 't', layer: 'macro', status: 'live', kind: 'open', impact: 'high', resolve_by: '2025-04-07', given: null, reasoning: 'r',
    options: [{ key: 'yes', label: 'YES', p: 0.6, ends: null, effects: [{ code: '45301020', direction: 'up', bucket: 'small' }] }, { key: 'no', label: 'NO', p: 0.4, ends: null, effects: [] }], ...over })

test('nodesAsQuestions: live only; under an ANSWERED parent the chain starts again; odds as rough, months from resolve_by', () => {
    const ns = [liveNode('r', { status: 'resolved' }), liveNode('a', { given: { node_id: 'r', option: 'yes' } }), liveNode('b', { given: { node_id: 'a', option: 'no' } })]
    const qs = nodesAsQuestions(ns, '2025-01-07')
    assert.deepEqual(qs.map(q => [q.id, q.given]), [['a', null], ['b', { q: 'a', option: 'no' }]])
    assert.deepEqual([qs[0].months, qs[0].options.map(o => o.rough), qs[0].industries], [3, [0.6, 0.4], ['45301020']])
    const byId = new Map(qs.map(q => [q.id, q]))
    assert.deepEqual(qs.map(q => levelOf(q, byId)), [1, 2])     // depth counts from the first question still open
})

test('growNetwork: only unhandled answers below the depth are asked; ends that changed and the new questions come back; gaps only where asked', async () => {
    const ns = [liveNode('a', { options: [{ key: 'yes', label: 'YES', p: 0.6, ends: 'done', effects: [] }, { key: 'no', label: 'NO', p: 0.4, ends: null, effects: [] }] }),
        liveNode('b', { given: { node_id: 'a', option: 'yes' } }), liveNode('c', { tree: 'c' })]
    let asked = []
    const seen = model({ grow: (n, user) => { asked = user.split('\n').filter(l => /^\d+\. "/.test(l)); return Array.from({ length: n }, (_, i) => (i === 0 ? { branch: 1, follow_ups: [raw('New?')], ends: null } : END(i + 1))) } })
    const r = await growNetwork({ text: 'T', nodes: ns, industries: INDS, asOf: '2025-01-07', maxDepth: 2, sectors: [] })
    assert.equal(r.ok, true, r.reason)
    assert.equal(asked.length, 3)                                 // a.no, c.yes, c.no — not a.yes (ended), not b (at the depth)
    assert.ok(asked.every(l => !/"b\?"/.test(l.split('⇒').at(-1))))
    assert.match(asked[0], /^1\. "c\?" → YES/)                   // the worthiest first: 60% × high
    assert.deepEqual(r.added.map(q => [q.question, q.given]), [['New?', { q: 'c', option: 'yes' }]])
    assert.deepEqual(r.ends.map(e => [e.node_id, e.option, e.ends]), [['a', 'no', 'stops'], ['c', 'no', 'stops']])
    // No sector had news, but 35 and 45 have no question of their own: THIN, so both are looked at (thinSectors).
    assert.equal(seen.filter(a => a.systemPrompt === 'gaps').length, 2)
    assert.ok(r.stats.thin.includes('35') && r.stats.thin.includes('45'))
    const own = (id, layer) => liveNode(id, { layer, tree: id, options: [{ key: 'yes', label: 'Y', p: 0.5, ends: 'x', effects: [] }, { key: 'no', label: 'N', p: 0.5, ends: 'x', effects: [] }] })
    const full = [...['s1', 's2', 's3'].map(i => own(i, '35')), ...['t1', 't2', 't3'].map(i => own(i, '45'))]
    const quiet = model({ gaps: () => ({ industries: [], questions: [] }) })
    await growNetwork({ text: 'T', nodes: full, industries: INDS, asOf: '2025-01-07', sectors: [] })
    assert.equal(quiet.filter(a => a.systemPrompt === 'gaps').length, 0, 'no news, no thin sector: no gaps call')
    const gapped = model({ gaps: () => ({ industries: [], questions: [] }) })
    await growNetwork({ text: 'T', nodes: full, industries: INDS, asOf: '2025-01-07', sectors: ['35'] })
    assert.equal(gapped.filter(a => a.systemPrompt === 'gaps').length, 1)
    assert.equal(gapped.filter(a => a.systemPrompt === 'grow').length, 0)   // nothing unhandled: no grow call
})

test('growNetwork: a THIN sector is looked at with no news, and a macro question naming its industry does not cover it (dev 2026-11-27: IT kept 1 question)', async () => {
    const done = { options: [{ key: 'yes', label: 'Y', p: 0.5, ends: 'x', effects: [{ code: '45301020', direction: 'up', bucket: 'small' }] }, { key: 'no', label: 'N', p: 0.5, ends: 'x', effects: [] }] }
    const ns = [liveNode('m', { ...done }), liveNode('it', { layer: '45', tree: 'it', options: done.options.map(o => ({ ...o, effects: [] })) }), ...['s1', 's2', 's3'].map(i => liveNode(i, { ...done, layer: '35', tree: i }))]
    const calls = model({ gaps: () => ({ industries: [], questions: [] }) })
    const r = await growNetwork({ text: 'T', nodes: ns, industries: INDS, asOf: '2025-01-07', sectors: [] })
    assert.equal(r.ok, true, r.reason)
    assert.ok(r.stats.thin.includes('45') && !r.stats.thin.includes('35'), '35 has three of its own')
    const g = calls.filter(a => a.systemPrompt === 'gaps')
    assert.equal(g.length, 1)
    assert.match(g[0].user, /YOUR SECTOR: .*\(45\)/)
    assert.match(g[0].user, /ONLY 1 QUESTION OF THIS SECTOR'S OWN/)
    assert.match(g[0].user, /45301020/, 'Semis is listed although the macro question names it')
    assert.equal(r.stats.coverage.find(c => c.sector === '45').thin, 1)
})

test('growNetwork on a rebuild: the stories call sees the network and writes only new stories; a NEW trend gets its companions, an old one is not asked', async () => {
    const ns = [liveNode('old_trend', { tree: 'old', role: 'trend', question: 'Do container freight rates keep falling through March?', options: [{ key: 'yes', label: 'Y', p: 0.5, ends: 'x', effects: [] }, { key: 'no', label: 'N', p: 0.5, ends: 'x', effects: [] }] })]
    const again = []
    const seen = model({ stories: [raw('New trend?', { tree: 'capex', role: 'trend' }), raw('Plain new?', { tree: 'plain' })],
        core: (user) => { again.push(user); return [raw('Why?', { tree: 'w', role: 'cause', of: 'capex' }), raw('Break?', { tree: 'b', role: 'rival', of: 'capex' }), raw('Old cause?', { tree: 'oc', role: 'cause', of: 'old' })] } })
    const r = await growNetwork({ text: 'FRESH', nodes: ns, industries: INDS, asOf: '2025-01-07', maxDepth: 1, sectors: [], newStories: true })
    assert.equal(r.ok, true, r.reason)
    const first = seen.find(a => a.systemPrompt === 'stories')
    assert.match(first.user, /THE NETWORK ALREADY ASKS[^\n]*\n1\. \(macro\) Do container freight rates/)
    assert.match(first.user, /Write only the NEW stories/)
    assert.deepEqual(r.added.map(q => [q.question, q.role, q.tree]), [['New trend?', 'trend', 'capex'], ['Plain new?', 'decision', 'plain'], ['Why?', 'cause', 'capex_cause'], ['Break?', 'rival', 'capex_rival']])
    assert.match(again[0], /- tree capex: "New trend\?" needs: cause/)
    assert.doesNotMatch(again[0], /tree old:/)                          // the old trend is not asked about here
    assert.equal(r.stats.new_stories, 4)
})

test('growNetwork on a rebuild: a new story the network already asks, in other words, is dropped and counted', async () => {
    const ns = [liveNode('Does the Fed raise rates at its December meeting', { options: [{ key: 'yes', label: 'Y', p: 0.5, ends: 'x', effects: [] }, { key: 'no', label: 'N', p: 0.5, ends: 'x', effects: [] }] })]
    ns[0].question = 'Does the Fed raise rates at its December meeting?'
    model({ stories: [raw('Does the Fed raise rates at the December meeting?', { tree: 'fed' }), raw('Do tariffs on chips start?', { tree: 'chips' })] })
    const r = await growNetwork({ text: 'FRESH', nodes: ns, industries: INDS, asOf: '2025-01-07', maxDepth: 1, newStories: true })
    assert.deepEqual(r.added.map(q => q.question), ['Do tariffs on chips start?'])
    assert.deepEqual(r.stats.repeated_stories, ['Does the Fed raise rates at the December meeting?'])
})

// ── dev build 2026-11-27: one question asked in two stories; questions about an industry's own performance ──
test('sameQuestion: near-identical, answered within a month, is the same; another date, level or event is not', async () => {
    const { sameQuestion } = await import('../../services/situation/trees.js')
    const q = (question, months = 2) => ({ question, months })
    assert.equal(sameQuestion(q('Does the Fed raise rates again at its 27 January 2027 meeting?'), q('Does the Fed raise rates at its 27 January 2027 meeting?')), true)
    assert.equal(sameQuestion(q('Does the Fed raise rates at its 27 January 2027 meeting?', 2), q('Does the Fed raise rates at its 27 January 2027 meeting?', 6)), false)
    assert.equal(sameQuestion(q('Does the Fed cut its target rate at any meeting by 30 September 2027?'), q('What does the Fed do at its 9 December 2026 meeting?')), false)
    assert.equal(sameQuestion(q('Does unemployment reach 4.4% by 28 February 2027?'), q('Does unemployment reach 4.8% by 30 September 2027?')), false)
})

test('growing: a follow-up the network already asks (in another story) is dropped and counted; a branch left with none ends, saying where', async () => {
    const fed = raw('Does the Fed raise rates at its 27 January 2027 meeting?', { months: 2 })
    model({ stories: [raw('Fed?', { tree: 'fed' }), raw('Inflation?', { tree: 'cpi' })],
        grow: (n, user) => Array.from({ length: n }, (_, i) => (i < 2 ? { branch: i + 1, follow_ups: [fed], ends: null } : END(i + 1))) })
    const r = await write({ maxDepth: 2 })
    assert.equal(r.questions.filter(q => /27 January/.test(q.question)).length, 1)
    assert.equal(r.stats.duplicates.length, 1)
    assert.match(r.questions.flatMap(q => q.options).map(o => o.ends).join('|'), /Asked already in the network: "Does the Fed raise rates/)
})

test('a question about an industry beating the market is refused, by the code too', () => {
    assert.match(shapeQuestion(raw('Do Semiconductors beat the S&P 500 over the three months to 26 February 2027?'), CODES).refused, /beats the market/)
    assert.match(shapeQuestion(raw('Do homebuilders underperform the market through March?'), CODES).refused, /beats the market/)
    assert.equal(shapeQuestion(raw('Does the Nasdaq close 20% below its record by 31 January 2027?'), CODES).refused, undefined)
    assert.equal(shapeQuestion(raw('Do airlines lag on capacity plans?'), CODES).refused, undefined)
})

test('the gaps step: a gap question the tree already asks is dropped, counted', async () => {
    model({ stories: [raw('Does the Fed raise rates at its 27 January 2027 meeting?', { industries: ['45301020'] })],
        gaps: () => ({ industries: [], questions: [raw('Does the Fed raise rates at its 27 January 2027 meeting?', { layer: '35', tree: 'x' }), raw('Does CMS cut Medicare Advantage rates?', { layer: '35', tree: 'ma' })] }) })
    const r = await write({ sectors: ['35'], maxDepth: 1 })
    assert.deepEqual(r.questions.map(q => q.question), ['Does the Fed raise rates at its 27 January 2027 meeting?', 'Does CMS cut Medicare Advantage rates?'])
    assert.equal(r.stats.duplicates.length, 1)
})

// ── Roy, 2026-11-27 (trees §6.0): a lone answered question is grown, or its path closes ──
const answeredNode = (node_id, over = {}) => liveNode(node_id, { status: 'resolved', kind: 'settled', resolve_by: '2027-05-31',
    resolved: { option: 'yes', evidence: 'Deere guided higher', on: '2025-01-06', by: 'llm', unforeseen: false },
    options: [{ key: 'yes', label: 'Recovery', p: 1, ends: null, effects: [{ code: '45301020', direction: 'up', bucket: 'small', lasts: 'years' }] }, { key: 'no', label: 'Decline', p: 0, ends: null, effects: [] }], ...over })

test('loneAnswered: answered, nothing under the answer that happened, its effect still counting; not one with a follow-up, an "ends here" or an ended effect', async () => {
    const { loneAnswered } = await import('../../services/situation/grow.js')
    const lone = answeredNode('deere'), followed = answeredNode('fed'), ended = answeredNode('done')
    ended.options[0].ends = 'nothing further'
    const kid = liveNode('k', { given: { node_id: 'fed', option: 'yes' } })
    assert.deepEqual(loneAnswered([lone, followed, ended, kid], '2025-01-07').map(x => x.n.node_id), ['deere'])
    const qs = nodesAsQuestions([lone], '2025-01-07')
    assert.deepEqual([qs[0].options.map(o => o.key), qs[0].happened, qs[0].given], [['yes'], '2025-01-06', null])
})

test('the weekly Grow asks a lone answered question what comes next; its follow-up hangs under the answer, or its "ends here" closes it', async () => {
    let user = ''
    model({ grow: (n, u) => { user = u; return [{ branch: 1, follow_ups: [raw('Do Q1 farm-equipment orders rise?')], ends: null }] } })
    const r = await growNetwork({ text: 'T', nodes: [answeredNode('deere')], industries: INDS, asOf: '2025-01-07', maxDepth: 2 })
    assert.match(user, /"deere\?" → Recovery {3}\(layer macro; this HAPPENED on 2025-01-06: ask what comes next on it\)/)
    assert.deepEqual(r.added.map(q => [q.question, q.given]), [['Do Q1 farm-equipment orders rise?', { q: 'deere', option: 'yes' }]])
    model({ grow: () => [{ branch: 1, follow_ups: [], ends: 'Nothing further would change who gains.' }] })
    const closed = await growNetwork({ text: 'T', nodes: [answeredNode('deere')], industries: INDS, asOf: '2025-01-07', maxDepth: 2 })
    assert.deepEqual(closed.ends, [{ node_id: 'deere', option: 'yes', ends: 'Nothing further would change who gains.' }])
})

test('growNetwork: the stop caps what ONE RUN writes, not the network (dev weekly 2026-11-30: 217 questions left room 0)', async () => {
    const big = Array.from({ length: 6 }, (_, i) => liveNode(`n${i}`, { tree: `t${i}` }))
    model({ grow: (n) => Array.from({ length: n }, (_, i) => ({ branch: i + 1, follow_ups: [raw(`Does follow-up number ${i} happen?`, { options: [opt('up'), opt('down')] })], ends: null })) })
    const r = await growNetwork({ text: 'T', nodes: big, industries: INDS, asOf: '2025-01-07', maxDepth: 2, sectors: [], maxQuestions: 4 })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.added.length, 4)                                                  // 6 questions already there: still room for 4
    assert.match(r.gaps.join(), /the guard of 4 new questions a run was hit/)
})

test('growNetwork: the run\'s growing BUDGET (one-source.md §5b) — spent, the rest wait for the next run, said and counted', async () => {
    const big = Array.from({ length: 3 }, (_, i) => liveNode(`n${i}`, { tree: `t${i}` }))
    let asked = 0
    model({ grow: (n) => { asked++; return Array.from({ length: n }, (_, i) => ({ branch: i + 1, follow_ups: [raw(`Does follow-up ${i} happen?`, { options: [opt('up'), opt('down')] })], ends: null })) } })
    const r = await growNetwork({ text: 'T', nodes: big, industries: INDS, asOf: '2025-01-07', maxDepth: 2, sectors: [], maxUsd: 0 })
    assert.equal(r.ok, true, r.reason)
    assert.equal(asked, 0)
    assert.equal(r.added.length, 0)
    assert.ok(r.stats.over_budget > 0)
    assert.match(r.gaps.join(), /growing budget \(\$0\) was spent; they wait for the next run/)
})

test('extendsBranch: the same event over a longer window hangs under the answer it continues; a bad number or answer is no claim', () => {
    const shown = [{ id: 'q1', options: [{ key: 'yes' }, { key: 'not_yet' }] }]
    assert.deepEqual(extendsBranch({ extends_question: 1, extends_option: 'not_yet' }, shown), { q: shown[0], option: 'not_yet' })
    assert.equal(extendsBranch({ extends_question: 2, extends_option: 'not_yet' }, shown), null)
    assert.equal(extendsBranch({ extends_question: 1, extends_option: 'nope' }, shown), null)
    assert.equal(extendsBranch({ extends_question: null, extends_option: null }, shown), null)
    const walk = (s) => { if (s?.type === 'object') { assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk) } if (s?.items) walk(s.items) }
    for (const s of [storiesSchema(), growSchema(), gapsSchema(), contractSchema()]) walk(s)
    assert.ok(gapsSchema().properties.questions.items.properties.extends_question)
})

test('the gaps step and a rebuild\'s new story: a question that EXTENDS a shown one hangs under its continuing answer, reopening it', async () => {
    const jan = liveNode('jan', { question: 'Does the 10-year close above 5% by January 31?', options: [{ key: 'yes', label: 'Y', p: 0.4, ends: null, effects: [] }, { key: 'not_yet', label: 'Not by January', p: 0.6, ends: 'nothing further', effects: [] }] })
    model({
        stories: [raw('Does the 10-year close above 5% by May 31?', { tree: 'x', extends_question: 1, extends_option: 'not_yet', options: [opt('above'), opt('stays_below')] })],
        gaps: (user) => /\(45\)/.test(user) ? ({ industries: [], questions: [{ ...raw('Does the 10-year close above 5% by June 30?', { layer: '45', tree: 'y', options: [opt('above'), opt('stays_below')] }), extends_question: 1, extends_option: 'not_yet', under: null }] }) : ({ industries: [], questions: [] }),
    })
    const r = await growNetwork({ text: 'T', nodes: [jan], industries: INDS, asOf: '2025-01-07', maxDepth: 3, sectors: ['45'], newStories: true })
    assert.equal(r.ok, true, r.reason)
    const may = r.added.find(q => /May/.test(q.question)), june = r.added.find(q => /June/.test(q.question))
    assert.deepEqual([may.given, may.role, may.tree], [{ q: 'jan', option: 'not_yet' }, null, 't'])
    assert.deepEqual(june.given, { q: 'jan', option: 'not_yet' })
    assert.ok(r.ends.some(e => e.node_id === 'jan' && e.option === 'not_yet' && e.ends === null))   // reopened
    assert.equal(r.stats.extended, 2)
})

test('growNetwork: with the news room full, a branch too unlikely to clear the limits\' line is not grown; one under a question due soon is', async () => {
    const nodes = [liveNode('likely', { tree: 'a', options: [{ key: 'up', label: 'UP', p: 0.9, ends: null, effects: [] }, { key: 'down', label: 'DOWN', p: 0.1, ends: 'x', effects: [] }] }),
        liveNode('soon', { tree: 'b', options: [{ key: 'up', label: 'UP', p: 0.05, ends: null, effects: [] }, { key: 'down', label: 'DOWN', p: 0.95, ends: 'x', effects: [] }] })]
    let handled = []
    model({ grow: (n, user) => { handled = user.split('\n').filter(l => /^\d+\. "/.test(l)); return Array.from({ length: n }, (_, i) => END(i + 1)) } })
    const r = await growNetwork({ text: 'T', nodes, industries: INDS, asOf: '2025-01-07', maxDepth: 2, sectors: [], minReach: 0.2, ungated: new Set(['soon']) })
    assert.equal(r.ok, true, r.reason)
    assert.equal(handled.length, 2)                                                          // likely.up (0.9 > 0.2) and soon.up (ungated)
    const r2 = await growNetwork({ text: 'T', nodes, industries: INDS, asOf: '2025-01-07', maxDepth: 2, sectors: [], minReach: 0.2 })
    assert.equal(r2.stats.below_line, 1)                                                     // soon.up (5%) held back without the due-soon pass
})

test('ownsTheme: a question WRITTEN for the theme owns it; one the mapping merely touched it with does not (dev: nuclear got only AI capex and rates)', () => {
    const written = liveNode('w', { themes: ['T_nuke'] })
    const touched = liveNode('t', { options: [{ key: 'yes', label: 'Y', p: 0.5, ends: null, effects: [{ code: 'T_nuke', direction: 'up', bucket: 'large' }] }, { key: 'no', label: 'N', p: 0.5, ends: null, effects: [] }] })
    const qs = nodesAsQuestions([written, touched], '2025-01-07')
    assert.deepEqual(qs.map(q => ownsTheme(q, 'T_nuke')), [true, false])
    assert.ok(qs[1].industries.includes('T_nuke'))                                      // still moved by it — just not its own
    assert.equal(ownsTheme({ industries: ['T_nuke'] }, 'T_nuke'), true)                 // a question written this run names it
    assert.deepEqual(themesWithoutOwn(qs.slice(1), [{ code: 'T_nuke' }]).map(t => t.code), ['T_nuke'])
})

test('growNetwork themesOnly: the theme with no question of its own gets its story and that story\'s follow-ups — nothing else grown, no gaps step', async () => {
    const touched = liveNode('t', { options: [{ key: 'yes', label: 'Y', p: 0.5, ends: null, effects: [{ code: 'T_nuke', direction: 'up', bucket: 'large' }] }, { key: 'no', label: 'N', p: 0.5, ends: null, effects: [] }] })
    let grownUser = ''
    const seen = model({ core: (user) => (/These THEMES have no story of their OWN[\s\S]*- T_nuke Nuclear/.test(user) ? [raw('Does the NRC approve a new reactor design by June 2027?', { tree: 'nrc', industries: ['T_nuke'], options: [opt('approves'), opt('delays')] })] : []),
        grow: (n, user) => { grownUser = user; return Array.from({ length: n }, (_, i) => END(i + 1)) } })
    const r = await growNetwork({ text: 'T', nodes: [touched], industries: [...INDS, { code: 'T_nuke', name: 'Nuclear' }], asOf: '2025-01-07', maxDepth: 2, sectors: ['35'], themes: [{ code: 'T_nuke', name: 'Nuclear' }], themesOnly: true })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.added.map(q => q.question), ['Does the NRC approve a new reactor design by June 2027?'])
    assert.equal(seen.filter(a => a.systemPrompt === 'gaps').length, 0)
    assert.match(grownUser, /NRC approve/)
    assert.doesNotMatch(grownUser, /"t\?"/)                                               // the old question's branches were not grown
})
