// TREES STEP 6, the updates (situation-network-trees.md §6, §6.1; Roy's choices 2026-11-26): a network built as trees
// grows on the weekly only, holds the tree limits at every update, has no promotion, keeps no link inside a story; the
// review writes no follow-ups and leaves a question it changed alone for four weeks. A layered network is unchanged.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runUpdate, isTreeRun, growText, _setIO } from '../../services/situation/update.js'
import { applyOutcomes, REVIEW_QUIET_DAYS } from '../../services/situation/outcomes.js'
import { giveOdds, toNodes, _setIO as setOddsIO } from '../../services/situation/odds.js'
import { anchorFor } from '../../services/situation/propagate.js'
import { checkBundle } from '../../services/situation/store.js'
import { LIMITS } from '../../services/situation/treeBuild.js'
import { scoresByKind } from '../../services/situation/scorecard.js'

const asOf = '2025-01-07', on = '2025-01-14'
const node = (node_id, over = {}) => ({
    node_id, tree: node_id, question: `Q ${node_id}?`, status: 'live', kind: 'open', impact: 'high', given: null, anchor: null, review: null, woken: [], layer: 'macro', origin: 'macro',
    resolve_by: '2025-03-31', options: ['yes', 'no'].map(key => ({ key, label: key, p: 0.5, signpost: `sign ${key}`, dormant: false, effects: [], ends: null })), ...over,
})
const sections = { regime: [{ text: 'Growth slowing', value: null, as_of: asOf, source: 'reading', tag: 'reading' }], policy: [], money: [], stories: [], prices: [], calendar: [] }
const sstate = (sector) => ({ sector, as_of: asOf, sections: { backdrop: [], prices: [], news: [], policy: [], calendar: [] }, articles: [] })
const article = { url: 'u1', title: 'Chips', source: 'AP', published_at: '2025-01-10T10:00:00Z', text: '' }
const INDS = [{ code: '45301020', name: 'Semis', level: 'industry', p_win: 0.2, p_lose: 0.1 }]

/** An update over `nodes` on a network built as trees (or not). `grow` answers the weekly Grow. → { r, saved, seen }. */
async function update({ nodes, trees = true, kind = 'weekly', grow = null, links = [], review = { changes: [] }, odds = null, fresh = null, themes = [], contract = null, prevCoverage = null }) {
    const ns = nodes.map(n => ({ ...n, anchor: anchorFor(nodes, [], n.node_id, asOf) }))
    const seen = { grow: 0, odds: [], links: [], review: 0, contract: [] }
    let saved = null
    _setIO({
        sectorsOn: () => true, names: async () => new Map(), payer: async () => null, system: () => 'S', grade: async () => 0, themes: async () => themes,
        latest: async () => ({ run_id: 'run_1', as_of: asOf }),
        read: async () => ({ run: { run_id: 'run_1', stats: trees ? { trees: { stories: 2 }, ...(prevCoverage ? { coverage: prevCoverage } : {}) } : {} }, state: { as_of: asOf, sections, articles: [] }, sector_states: [sstate('45')],
            nodes: ns, links: [], dropped: { considered: ns.length, open: ns.length, settled: 0, dropped: [] }, industries: INDS }),
        news: async () => ({ articles: [article], gaps: [] }), sectorNews: async () => ({ articles: [article], gaps: [] }),
        call: async () => ({ data: { events: [], signposts_fired: [], due: [] } }),
        outcomes: async (all) => { seen.review++; return { ok: true, data: review, list: all.filter(n => n.status === 'live').map((node, i) => ({ n: i + 1, node })), cost_usd: 0 } },
        check: async (items) => ({ ok: true, checks: items.map(() => ({ fits: true, unforeseen: null })), cost_usd: 0 }),
        data: async () => ({ sections: null, gaps: [] }),
        rewriteSector: async (x) => ({ ok: true, state: { ...sstate(x.code), as_of: on }, cost_usd: 0 }),
        exposures: async () => ({ industries: INDS, gaps: [] }),
        grow: async (o) => { seen.grow++; seen.growArgs = o; seen.growText = o.text; seen.growSectors = o.sectors; seen.newStories = o.newStories; return grow ? grow(o) : { ok: true, questions: [], added: [], ends: [], stats: {}, gaps: [], cost_usd: 0.5 } },
        odds: async (o) => { seen.odds.push([...o.only]); if (odds) return odds(o); return { ok: true, odds: new Map([...o.only].map(id => [id, { p: [0.7, 0.3], spread: 0, confidence: 'high', reasoning: 'r', base_rate: null, lag: null, resolve_by: '2025-02-28', signposts: { a: 's', b: 's' } }])), gaps: [], cost_usd: 0.2 } },
        mapTrees: async (made) => ({ ok: true, effects: new Map(made.map(n => [`${n.node_id}|a`, [{ code: '45301020', direction: 'up', bucket: 'small', starts: 'now', lasts: 'quarters' }]])), cost_usd: 0.1 }),
        map: async () => ({ ok: true, effects: new Map(), cost_usd: 0 }),
        links: async (all, ids) => { seen.links.push(ids); return { ok: true, links: links.map(f => f(all, ids)), cost_usd: 0.05 } },
        save: async (b) => { saved = b; const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_2' } : c },
        // The contract step (coverage §3): adds nothing unless the test says so — never the real model.
        contract: async (o) => { seen.contract.push(o); return contract ? contract(o) : { ok: true, nodes: o.nodes, added: [], links: [], forecasts: [], dropped: [], quiet: [], gaps: [], stats: { rounds: [] }, cost_usd: 0 } },
    })
    const r = await runUpdate({ kind, trigger: kind === 'event' ? 'x' : null, asOf: on, layers: kind === 'event' ? ['macro'] : null, fresh })
    return { r, saved, seen }
}
const followUp = (under, option = 'yes') => (o) => ({ ok: true, questions: [...o.nodes.map(n => ({ id: n.node_id, question: n.question, tree: n.tree, layer: 'macro', options: n.options.map(x => ({ ...x, rough: x.p })), given: null })), { id: 'g1', question: 'Then what?', tree: 'm', layer: 'macro', impact: 'high', why: 'w', options: [{ key: 'a', label: 'A', rough: 0.5, ends: null }, { key: 'b', label: 'B', rough: 0.5, ends: null }], given: { q: under, option }, industries: [], months: 2 }],
    added: [{ id: 'g1', question: 'Then what?', tree: 'm', layer: 'macro', impact: 'high', why: 'w', options: [{ key: 'a', label: 'A', rough: 0.5, ends: null }, { key: 'b', label: 'B', rough: 0.5, ends: null }], given: { q: under, option }, industries: [], months: 2 }],
    ends: [{ node_id: under, option: 'no', ends: 'nothing further' }], stats: { grown: 1, ended: 1 }, gaps: [], cost_usd: 0.5 })

test('isTreeRun: a run whose stats carry `trees`', () => {
    assert.equal(isTreeRun({ run: { stats: { trees: {} } } }), true)
    assert.deepEqual([isTreeRun({ run: { stats: {} } }), isTreeRun(null)], [false, false])
})

test('weekly on a tree network: the follow-up hangs under its branch with odds, effects, a link, a forecast and a card line; ends kept; the marker carried', async () => {
    const across = () => ({ link_id: 'L1', from: { node_id: 'other', option: 'yes' }, to: { node_id: 'x', option: 'a' }, shift: 0.5, lag: null, why: 'w', live: true })
    const { r, saved, seen } = await update({ nodes: [node('m'), node('other')], grow: followUp('m'), links: [(all, ids) => ({ ...across(), to: { node_id: ids[0], option: 'a' } }), (all, ids) => ({ ...across(), link_id: 'L2', from: { node_id: 'm', option: 'yes' }, to: { node_id: ids[0], option: 'a' } })] })
    assert.equal(r.ok, true, r.reason)
    const f = saved.nodes.find(n => n.question === 'Then what?')
    assert.deepEqual([f.given, f.options.map(o => o.p)], [{ node_id: 'm', option: 'yes' }, [0.7, 0.3]])
    assert.equal(f.options[0].effects[0].code, '45301020')
    assert.equal(saved.nodes.find(n => n.node_id === 'm').options.find(o => o.key === 'no').ends, 'nothing further')
    assert.deepEqual(saved.links.map(l => l.link_id), ['L1'])                    // m → its own follow-up sits inside one story: dropped
    assert.ok(saved.forecasts.some(x => x.node_id === f.node_id))
    assert.ok(r.stats.review.some(x => x.why === 'follow_up' && x.node_id === f.node_id && x.parent === 'm'))
    assert.deepEqual([seen.grow, seen.odds, seen.growSectors], [1, [['g1']], ['45']])
    assert.match(seen.growText, /THIS WEEK'S NEWS, Macro \(1\)/)
    assert.equal(r.stats.trees.built_as, 'trees')
    assert.equal(r.stats.trees.weekly.added, 1)
    assert.equal(r.stats.trees.checks.follow_ups, 1)
    assert.deepEqual([seen.growArgs.minReach, seen.growArgs.ungated instanceof Set], [0, true])   // two questions: the news room has room, no line
})

test('weekly on a tree network: the contract step runs on every target (sectors and market too); its question is linked, logged, on the card, and the coverage is in the stats', async () => {
    const added = (o) => {
        const n = node('ct', { question: 'Do high-yield spreads pass 500bp by June 2025?', options: [
            { key: 'yes', label: 'Yes', p: 0.2, signpost: 's', dormant: false, ends: null, effects: [{ code: 'M_SPY', direction: 'down', bucket: 'large', starts: 'now', lasts: 'quarters' }, { code: '45301020', direction: 'down', bucket: 'medium', starts: 'now', lasts: 'quarters' }] },
            { key: 'no', label: 'No', p: 0.8, signpost: 's', dormant: false, ends: null, effects: [{ code: '45301020', direction: 'up', bucket: 'medium', starts: 'now', lasts: 'quarters' }] }] })
        return { ok: true, nodes: [...o.nodes, n], added: ['ct'], links: [], forecasts: [], dropped: [], quiet: [{ code: 'S_55', side: 'win', window: 'far', why: 'nothing' }], gaps: ['a contract gap'], stats: { rounds: [{ empty: 9, questions: 1 }] }, cost_usd: 0.3 }
    }
    const { r, saved, seen } = await update({ nodes: [node('m')], contract: added })
    assert.equal(r.ok, true, r.reason)
    const targets = seen.contract[0].targets.map(t => t.code)
    assert.ok(['45301020', 'M_SPY', 'S_45', 'S_10'].every(c => targets.includes(c)))
    assert.equal(seen.contract[0].link, false)
    assert.ok(seen.links.some(ids => ids.includes('ct')))                           // linked with the week's other new questions
    assert.ok(saved.forecasts.some(f => f.node_id === 'ct'))                        // logged: its numbers were set this update
    assert.ok(r.stats.review.some(x => x.why === 'contract' && x.node_id === 'ct'))
    assert.ok(r.stats.gaps.includes('a contract gap'))
    assert.equal(r.stats.coverage.added, 1)
    assert.ok(!r.stats.coverage.empty_list.some(p => p.code === '45301020' && p.window === 'near'))   // both near places filled
    assert.ok(r.stats.coverage.quiet_list.some(p => p.code === 'S_55'))
    // Every row carries its tails; the market effect went (SPY alone, not all three indexes: industries.scoreReady cuts part of a set).
    assert.ok(saved.industries.every(x => x.tail && typeof x.tail.p_lose === 'number'))
    assert.ok(r.stats.cost_by_stage.links > 0)                                          // measured, for the next weekly's contract budget
    assert.ok(!saved.industries.some(x => x.code === 'M_SPY'))
})

test('weekly: the mapped-smaller places of last week are carried into the contract step while their question is live and mapped the same', async () => {
    const held = { code: '45301020', side: 'win', window: 'far', node_id: 'm', question: 'Q m?', sig: 'none' }, gone = { ...held, node_id: 'nope' }, changed = { ...held, side: 'lose', sig: 'yes:up:large:now' }
    const { r, seen } = await update({ nodes: [node('m')], prevCoverage: { smaller_list: [held, gone, changed] } })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(seen.contract[0].smaller, [held])
})

test('events never run the contract step; a layered network never does', async () => {
    const ev = await update({ nodes: [node('m')], kind: 'event' })
    assert.equal(ev.r.ok, true, ev.r.reason)
    const lay = await update({ nodes: [node('m')], trees: false })
    assert.equal(lay.r.ok, true, lay.r.reason)
    assert.deepEqual([ev.seen.contract.length, lay.seen.contract.length], [0, 0])
})

test('events never grow; a layered network never grows and keeps its old rules', async () => {
    const ev = await update({ nodes: [node('m')], kind: 'event', grow: followUp('m') })
    assert.equal(ev.r.ok, true, ev.r.reason)
    assert.equal(ev.seen.grow, 0)
    assert.equal(ev.r.stats.trees.weekly, null)
    const layered = await update({ nodes: [node('m')], trees: false, grow: followUp('m') })
    assert.equal(layered.r.ok, true, layered.r.reason)
    assert.equal(layered.seen.grow, 0)
    assert.equal(layered.r.stats.trees, undefined)
})

test('a failed weekly Grow leaves the network as it was and says so', async () => {
    const { r, saved } = await update({ nodes: [node('m')], grow: () => ({ ok: false, reason: 'overloaded', cost_usd: 0.1 }) })
    assert.equal(r.ok, true, r.reason)
    assert.equal(saved.nodes.length, 1)
    assert.ok(r.stats.gaps.some(g => /the weekly Grow failed \(overloaded\)/.test(g)))
    assert.equal(r.stats.trees.weekly.ran, false)
})

test('no content limit at an update (one-source.md §5b): 37 starting stories, the old 35, all kept; nothing cut under the guard', async () => {
    const many = Array.from({ length: 37 }, (_, i) => node(`s${i}`, { impact: i < 2 ? 'medium' : 'high' }))
    const { r, saved } = await update({ nodes: many })
    assert.equal(r.ok, true, r.reason)
    assert.equal(saved.nodes.length, 37)
    assert.equal(saved.dropped.dropped.filter(d => ['starts_full', 'story_full', 'long_full', 'cap'].includes(d.reason)).length, 0)
    assert.ok(LIMITS.total >= 1300, 'the guard')
})

test('the review under trees: no follow-ups; a question it changed under four weeks ago is left alone; a change is dated', () => {
    const n = node('m'), list = [{ n: 1, node: n }]
    const fu = { node: 1, reasoning: 'r', verdict: 'follow_up', new_option: null, reworded: null, follow_up: { under_option: 'yes', question: 'Who?', options: [{ key: 'a', label: 'A', signpost: 's' }, { key: 'b', label: 'B', signpost: 's' }], resolve_by: '2025-03-01' }, probabilities: [{ option: 'a', value: 0.5 }, { option: 'b', value: 0.5 }] }
    assert.equal(applyOutcomes({ changes: [fu] }, list, [n], on).followUps.length, 1)                        // the layered rule: as built
    const off = applyOutcomes({ changes: [fu] }, list, [n], on, { followUps: false, quietDays: REVIEW_QUIET_DAYS })
    assert.deepEqual([off.followUps.length, off.skipped[0].reason], [0, 'under trees the follow-ups come from the weekly Grow'])
    const add = { node: 1, reasoning: 'r', verdict: 'add_option', new_option: { key: 'maybe', label: 'Maybe', signpost: 's' }, reworded: null, follow_up: null, probabilities: [{ option: 'yes', value: 0.4 }, { option: 'no', value: 0.4 }, { option: 'maybe', value: 0.2 }] }
    const a = applyOutcomes({ changes: [add] }, list, [n], on, { quietDays: REVIEW_QUIET_DAYS })
    assert.equal(a.nodes[0].changed_on, on)
    const again = applyOutcomes({ changes: [add] }, [{ n: 1, node: a.nodes[0] }], a.nodes, '2025-02-04', { quietDays: REVIEW_QUIET_DAYS })
    assert.match(again.skipped[0].reason, /changed it on 2025-01-14; it is left alone for 28 days/)
    assert.equal(applyOutcomes({ changes: [add] }, [{ n: 1, node: a.nodes[0] }], a.nodes, '2025-02-12', { quietDays: REVIEW_QUIET_DAYS }).added.length, 0, 'the option is there already')
    assert.equal(applyOutcomes({ changes: [{ ...add, new_option: { key: 'other', label: 'O', signpost: 's' }, probabilities: [{ option: 'yes', value: 0.3 }, { option: 'no', value: 0.3 }, { option: 'maybe', value: 0.2 }, { option: 'other', value: 0.2 }] }] }, [{ n: 1, node: a.nodes[0] }], a.nodes, '2025-02-12', { quietDays: REVIEW_QUIET_DAYS }).added.length, 1, 'after 28 days it may change again')
})

test('odds for the new questions only, the whole tree shown; a new follow-up hangs under a node already in the network', async () => {
    const qs = [{ id: 'm', question: 'm?', tree: 'm', layer: 'macro', impact: 'high', options: [{ key: 'yes', label: 'Y', rough: 0.5 }, { key: 'no', label: 'N', rough: 0.5 }], given: null },
        { id: 'g1', question: 'g?', tree: 'm', layer: 'macro', impact: 'high', why: 'w', options: [{ key: 'a', label: 'A', rough: 0.5, ends: null }, { key: 'b', label: 'B', rough: 0.5, ends: null }], given: { q: 'm', option: 'yes' } }]
    const users = []
    // g1 is number 2 IN THE TREE — the one numbering (2026-11-29): the answer names it by that number.
    setOddsIO({ payer: async () => null, system: () => 'S', call: async (a) => { users.push(a.user); return { data: { nodes: [{ question: 2, reasoning: 'r', probabilities: [{ option: 'a', value: 0.6 }, { option: 'b', value: 0.4 }], base_rate: null, confidence: 'high', lag_days: { min: 1, max: 2 }, resolve_by: '2025-03-01', signposts: [] }] } } } })
    const r = await giveOdds({ text: 'T', questions: qs, asOf, only: new Set(['g1']) })
    assert.deepEqual([...r.odds.keys()], ['g1'])
    assert.match(users[0], /THE QUESTIONS TO ANSWER \(1\) — each by ITS NUMBER IN THE TREE:\n2\. \[macro\]/)
    assert.match(users[0], /giving each its number as above \(2\)/)
    assert.match(users[0], /THE WHOLE TREE:\n1\. \(macro\) m\?/)
    const known = new Map([['m', { ...node('m'), resolve_by: '2025-04-30' }]])
    const made = toNodes([qs[1]], r.odds, asOf, { known })
    assert.deepEqual([made.nodes[0].given, made.nodes[0].resolve_by], [{ node_id: 'm', option: 'yes' }, '2025-04-30'])   // never before its parent
})

test('growText: the joined description as of today, then the week\'s news by layer', () => {
    const t = growText({ state: { as_of: asOf, sections }, sector_states: [sstate('45')] }, [], [{ layer: 'macro', news: { articles: [article] } }, { layer: '45', news: { articles: [] } }], on)
    assert.match(t, /^AS-OF DATE: 2025-01-14/)
    assert.match(t, /THIS WEEK'S NEWS, Macro \(1\):/)
    assert.doesNotMatch(t, /THIS WEEK'S NEWS, Information Technology/)
})

test('a woken answer that had ended is asked again by the weekly Grow; one woken long ago is not', async () => {
    const ended = (over) => node('m', { kind: 'settled', options: [{ key: 'yes', label: 'yes', p: 0.85, signpost: 's', dormant: false, effects: [], ends: null }, { key: 'no', label: 'no', p: 0.15, signpost: 'sign no', dormant: true, effects: [], ends: 'nothing further' }], ...over })
    let shown = null
    const look = (o) => { shown = o.nodes.find(n => n.node_id === 'm').options.find(x => x.key === 'no').ends; return { ok: true, questions: [], added: [], ends: [], stats: {}, gaps: [], cost_usd: 0 } }
    await update({ nodes: [ended({ woken: [{ option: 'no', on: '2025-01-10', evidence: 'e' }] })], grow: look })
    assert.equal(shown, null, 'woken this week: its "ends here" cleared for the Grow')
    await update({ nodes: [ended({ woken: [{ option: 'no', on: '2024-12-20', evidence: 'e' }] })], grow: look })
    assert.equal(shown, 'nothing further', 'woken weeks ago: left as it was')
})

test('a failed odds call leaves the grown answer open for next week; a follow-up dropped WITH odds ends its answer', async () => {
    const failed = await update({ nodes: [node('m')], grow: followUp('m'), odds: async () => ({ ok: false, reason: 'down', gaps: ['no odds'], cost_usd: 0 }) })
    assert.equal(failed.r.ok, true, failed.r.reason)
    assert.equal(failed.saved.nodes.length, 1)
    assert.equal(failed.saved.nodes[0].options.find(o => o.key === 'yes').ends, null, 'asked again next week')
    // The odds answered, but not for this question (it got none): dropped, and its answer ends so it is not asked weekly.
    const none = await update({ nodes: [node('m')], grow: followUp('m'), odds: async () => ({ ok: true, odds: new Map(), gaps: [], cost_usd: 0 }) })
    assert.equal(none.r.ok, true, none.r.reason)
    assert.equal(none.saved.nodes[0].options.find(o => o.key === 'yes').ends, 'Its follow-up was dropped.')
})

// ── step 7: the scorecard splits starting questions from follow-ups (trees §7) ──
test('a forecast set on a follow-up under a branch still open is marked follow_up; one under an answered question is not', async () => {
    const { saved } = await update({ nodes: [node('m'), node('done', { status: 'resolved', kind: 'settled', resolved: { option: 'yes', evidence: 'e', on: asOf, by: 'llm', unforeseen: false } }),
        node('after', { given: { node_id: 'done', option: 'yes' } })], grow: followUp('m') })
    const f = saved.nodes.find(n => n.question === 'Then what?')
    assert.ok(saved.forecasts.filter(x => x.node_id === f.node_id).every(x => x.follow_up === true))
    const qs = [{ id: 'r', question: 'r?', tree: 'r', layer: 'macro', impact: 'high', why: 'w', options: [{ key: 'a', label: 'A', rough: 0.5 }, { key: 'b', label: 'B', rough: 0.5 }], given: null, answered: { node_id: 'old', option: 'yes' } },
        { id: 'k', question: 'k?', tree: 'r', layer: 'macro', impact: 'high', why: 'w', options: [{ key: 'a', label: 'A', rough: 0.5 }, { key: 'b', label: 'B', rough: 0.5 }], given: { q: 'r', option: 'a' } }]
    const c = { p: [0.5, 0.5], spread: 0, confidence: 'high', reasoning: 'r', base_rate: null, lag: null, resolve_by: '2025-03-01', signposts: { a: 's', b: 's' } }
    const made = toNodes(qs, new Map([['r', c], ['k', c]]), asOf)
    assert.deepEqual(made.forecasts.map(x => x.follow_up), [false, false, true, true])   // r starts from an answer; k hangs under r
})

test('scoresByKind: starting questions and follow-ups scored apart; a row from before the trees is a start', () => {
    const row = (node_id, p, outcome, follow_up) => ({ run_id: 'r', node_id, option: outcome ? 'yes' : 'no', p, set_by: 'llm', outcome, ...(follow_up === undefined ? {} : { follow_up }) })
    const k = scoresByKind([row('a', 0.9, 1), row('a', 0.1, 0), row('b', 0.6, 1, false), row('b', 0.4, 0, false), row('c', 0.2, 1, true), row('c', 0.8, 0, true)])
    assert.deepEqual([k.starts.questions, k.follow_ups.questions], [2, 1])
    assert.ok(k.starts.brier < k.follow_ups.brier)
})

test('a rebuild of a tree network (B): the fresh readings are the text, new stories are asked for, every sector gets its gaps step, the trees stay', async () => {
    const freshState = { as_of: on, sections: { ...sections, regime: [{ text: 'FRESH READING', value: null, as_of: on, source: 'reading', tag: 'reading' }] }, articles: [article] }
    const fresh = { state: freshState, questions: [], gaps: [], cost_usd: 1, sectors: [{ sector: '45', state: { ...sstate('45'), as_of: on }, questions: [] }] }
    const { r, saved, seen } = await update({ nodes: [node('m'), node('n')], kind: 'rebuild', fresh, grow: followUp('m') })
    assert.equal(r.ok, true, r.reason)
    assert.equal(seen.newStories, true)
    assert.equal(seen.growSectors.length, 11)
    assert.match(seen.growText, /FRESH READING/)
    assert.ok(['m', 'n'].every(id => saved.nodes.some(x => x.node_id === id)), 'the open questions stay, so they are still graded')
    assert.ok(saved.nodes.some(x => x.question === 'Then what?'))
    const weekly = await update({ nodes: [node('m')], grow: followUp('m') })
    assert.deepEqual([weekly.seen.newStories, weekly.seen.growSectors], [false, ['45']])
})

// ── Roy, 2026-11-27: only what happens after a question is asked answers it ──
test('a question shows the day it was asked; a resolution by something from before then is refused and the question stays open', async () => {
    const { checkPrompt } = await import('../../services/situation/outcomes.js')
    const { updatePrompt, applyAnswer } = await import('../../services/situation/update.js')
    const n = { ...node('iran', { asked_on: '2026-11-25', question: 'Is there a military strike on Iran by 31 May 2027?' }) }
    assert.match(updatePrompt(on, asOf, [{ n: 1, node: n }], []), /Iran by 31 May 2027\? \(asked 2026-11-25; resolve by/)
    assert.match(checkPrompt(on, [{ node: n, option: 'yes', evidence: 'At war for 267 days' }]), /\(ASKED 2026-11-25\)/)
    const ev = { articles: [1], summary: 's', reasoning: 'r', decision: 'resolves', node: 1, probabilities: [], new_option: null, new_question: null, outside: null, resolution: { option: 'yes', evidence: 'At war for 267 days', fits: true, unforeseen: null, before_asked: true } }
    const r = applyAnswer({ events: [ev], signposts_fired: [], due: [] }, [{ n: 1, node: n }], [n], on)
    assert.equal(r.nodes[0].status, 'live')
    assert.equal(r.resolved.length, 0)
    assert.deepEqual(r.refused.map(x => x.node_id), ['iran'])
    assert.match(r.decisions[0].reason, /before the question was asked/)
    // Due and answered by an old event: refused too, and given a new date.
    const due = applyAnswer({ events: [], signposts_fired: [], due: [{ node: 1, resolved: true, option: 'yes', evidence: 'old', new_resolve_by: null, before_asked: true }] }, [{ n: 1, node: n }], [n], on)
    assert.equal(due.nodes[0].status, 'live')
    assert.ok(due.nodes[0].resolve_by > on)
    // The same evidence after the asked day resolves it.
    const fine = applyAnswer({ events: [{ ...ev, resolution: { ...ev.resolution, before_asked: false } }], signposts_fired: [], due: [] }, [{ n: 1, node: n }], [n], on)
    assert.equal(fine.nodes[0].status, 'resolved')
})

test('a new question records the day it was asked; one from before has none (its review date moves)', async () => {
    const { askedOn, checkNode } = await import('../../services/situation/model.js')
    const c = checkNode({ ...node('q'), asked_on: '2026-11-27' })
    assert.equal(c.value.asked_on, '2026-11-27')
    assert.equal(askedOn({ review: { on: '2026-11-20' } }), null, 'the review date moves with the card: never taken as the asked date')
    assert.equal(askedOn({}), null)
    const made = toNodes([{ id: 'a', question: 'a?', tree: 't', layer: 'macro', impact: 'high', why: 'w', options: [{ key: 'x', label: 'X', rough: 0.5 }, { key: 'y', label: 'Y', rough: 0.5 }], given: null, answered: null }],
        new Map([['a', { p: [0.5, 0.5], spread: 0, confidence: 'high', reasoning: 'r', base_rate: null, lag: null, resolve_by: '2025-03-01', signposts: { x: 's', y: 's' } }]]), asOf)
    assert.equal(made.nodes[0].asked_on, asOf)
})

test('a call needs something undecided: an industry moved only by an answered question is scored but makes no call, no entry', async () => {
    const { scoreIndustries, isCall, wouldBeEntries } = await import('../../services/situation/industries.js')
    const { callsOf } = await import('../../services/situation/scorecard.js')
    const fx = (code, direction = 'up', bucket = 'small') => [{ code, direction, bucket, starts: 'now', lasts: 'quarters' }]
    const done = { ...node('iran', { status: 'resolved', kind: 'settled', resolved: { option: 'yes', evidence: 'e', on: asOf, by: 'llm', unforeseen: false } }) }
    done.options = [{ ...done.options[0], p: 1, effects: fx('IT') }, { ...done.options[1], p: 0, effects: [] }]
    const open = node('fed')
    open.options = [{ ...open.options[0], p: 0.9, effects: fx('HOME', 'down', 'medium') }, { ...open.options[1], p: 0.1, effects: [] }]
    const nodes = [done, open]
    const effects = new Map(nodes.flatMap(n => n.options.map(o => [`${n.node_id}|${o.key}`, o.effects])))
    const rows = new Map(scoreIndustries(nodes, [], effects, [{ code: 'IT', name: 'IT', level: 'industry' }, { code: 'HOME', name: 'Home', level: 'industry' }], { asOf }).map(r => [r.code, r]))
    assert.deepEqual([rows.get('IT').p_win, rows.get('IT').open], [1, false])        // the score stays: the path is chosen
    assert.equal(rows.get('HOME').open, true)
    assert.deepEqual([isCall(rows.get('IT')), isCall(rows.get('HOME'))], [false, true])
    assert.equal(isCall({ p_win: 0.9, p_lose: 0 }), true, 'a score from before the mark counts as open')
    assert.deepEqual(callsOf([...rows.values()], asOf), { as_of: asOf, long: [], short: ['industry:HOME'] })
    assert.deepEqual(wouldBeEntries([], [...rows.values()], asOf).map(e => e.code), ['HOME', 'HOME', 'HOME'])
})

test('the `open` mark survives the save, in both windows (a call rule lost on save would count every saved row as open)', async () => {
    const { checkIndustry } = await import('../../services/situation/model.js')
    const { isCall } = await import('../../services/situation/industries.js')
    const row = { code: 'IT', name: 'IT', level: 'industry', p_win: 1, p_lose: 0, open: false, far: { p_win: 0.7, p_lose: 0, open: true } }
    const saved = checkIndustry(row).value
    assert.deepEqual([saved.open, saved.far.open], [false, true])
    assert.deepEqual([isCall(saved), isCall(saved.far)], [false, true])
    assert.equal(checkIndustry({ ...row, open: undefined }).value.open, null, 'a row from before: no mark, counted as open')
})

test('the tighter rule: a call must hold on the open questions alone (an open question that only adds to a certain push is no call)', async () => {
    const { scoreIndustries, isCall, callSide } = await import('../../services/situation/industries.js')
    const { checkIndustry } = await import('../../services/situation/model.js')
    const fx = (code, direction = 'up', bucket = 'small') => [{ code, direction, bucket, starts: 'now', lasts: 'quarters' }]
    const deere = { ...node('deere', { status: 'resolved', kind: 'settled', resolved: { option: 'yes', evidence: 'e', on: asOf, by: 'llm', unforeseen: false } }) }
    deere.options = [{ ...deere.options[0], p: 1, effects: fx('MACH') }, { ...deere.options[1], p: 0, effects: [] }]
    const cat = node('cat'), fed = node('fed')
    cat.options = [{ ...cat.options[0], p: 0.25, effects: fx('MACH') }, { ...cat.options[1], p: 0.75, effects: [] }]
    fed.options = [{ ...fed.options[0], p: 0.9, effects: fx('HOME', 'down', 'medium') }, { ...fed.options[1], p: 0.1, effects: [] }]
    const nodes = [deere, cat, fed], effects = new Map(nodes.flatMap(n => n.options.map(o => [`${n.node_id}|${o.key}`, o.effects])))
    const rows = new Map(scoreIndustries(nodes, [], effects, [{ code: 'MACH', name: 'Machinery', level: 'industry' }, { code: 'HOME', name: 'Home', level: 'industry' }], { asOf }).map(r => [r.code, r]))
    const mach = rows.get('MACH'), home = rows.get('HOME')
    assert.deepEqual([mach.p_win, mach.open], [1, true])                    // wins in every path, and an open question acts on it
    assert.ok(Math.abs(mach.held.p_win - 0.25) < 0.03, String(mach.held.p_win))   // on the open questions alone: about 25%
    assert.deepEqual([isCall(mach), callSide(home)], [false, 'lose'])
    const saved = checkIndustry(mach).value
    assert.deepEqual([saved.held.p_win > 0.2, isCall(saved)], [true, false])   // survives the save
    assert.equal(isCall({ p_win: 0.9, p_lose: 0 }), true, 'a score from before the marks is taken as it is')
})

// ── Roy, 2026-11-27: fix a wrong answer by reopening it ──
test('reopen: the answered question is live again with its last odds, the wrong grading is undone, the run says why; the tree marker stays', async () => {
    const { reopenNode, overrideNode, _setIO: setReviewIO } = await import('../../services/situation/review.js')
    const keep = process.env.SITUATION_USERS
    try {
        process.env.SITUATION_USERS = 'roy'
        const iran = { ...node('iran', { question: 'Is there a military strike on Iran by 31 May 2027?', status: 'resolved', kind: 'settled', resolve_by: '2027-05-31',
            resolved: { option: 'yes', evidence: 'At war for 267 days', on: '2026-11-26', by: 'llm', unforeseen: false } }) }
        iran.options = [{ ...iran.options[0], p: 1, effects: [] }, { ...iran.options[1], p: 0, effects: [] }]
        const other = { ...node('m') }
        let saved = null, ungraded = null
        setReviewIO({ busy: async () => null, now: () => new Date('2026-11-27T10:00:00Z'), latest: async () => ({ run_id: 'run_1' }),
            read: async () => ({ run: { run_id: 'run_1', stats: { trees: { built_as: 'trees' } } }, state: { as_of: asOf, sections, articles: [] }, sector_states: [], nodes: [iran, other], links: [], dropped: { considered: 2, open: 1, settled: 0, resolved: 1, dropped: [] }, industries: [] }),
            save: async (b) => { saved = b; const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_2' } : c },
            lastOdds: async (id, before) => { assert.deepEqual([id, before], ['iran', '2026-11-26']); return { yes: 0.3, no: 0.7 } },
            ungrade: async (id, on) => { ungraded = [id, on]; return 2 } })
        assert.match((await reopenNode('iran', '', 'roy')).reason, /say why/)
        assert.equal((await reopenNode('iran', 'x', 'someone')).reason, 'not allowed')
        assert.match((await reopenNode('m', 'x', 'roy')).reason, /no answered question/)
        const r = await reopenNode('iran', 'No new strike yet: the war was already running when it was asked', 'roy')
        assert.equal(r.ok, true, r.reason)
        const n = saved.nodes.find(x => x.node_id === 'iran')
        assert.deepEqual([n.status, n.resolved, n.options.map(o => o.p)], ['live', null, [0.3, 0.7]])
        assert.deepEqual(ungraded, ['iran', '2026-11-26'])
        assert.deepEqual(saved.forecasts.map(f => [f.option, f.p]), [['yes', 0.3], ['no', 0.7]])
        assert.match(saved.stats.reopened.reason, /war was already running/)
        assert.equal(saved.stats.reopened.was, 'yes')
        assert.equal(saved.stats.trees.built_as, 'trees', 'the network stays a tree network')
        // No odds before it: equal odds.
        setReviewIO({ lastOdds: async () => null })
        await reopenNode('iran', 'wrong', 'roy')
        assert.deepEqual(saved.nodes.find(x => x.node_id === 'iran').options.map(o => o.p), [0.5, 0.5])
        // The override keeps the tree marker too (it lost it before: the next weekly ran the layered rules).
        await overrideNode('m', { yes: 3, no: 1 }, 'roy')
        assert.equal(saved.stats.trees.built_as, 'trees')
    } finally { if (keep === undefined) delete process.env.SITUATION_USERS; else process.env.SITUATION_USERS = keep }
})

test('ungradeForecasts opens the rows a resolution graded and removes its absent rows; lastOdds reads the last run before', async () => {
    const { ungradeForecasts, lastOdds, COLLECTIONS } = await import('../../services/situation/store.js')
    const rows = [
        { forecast_id: 'f1', run_id: 'r1', node_id: 'iran', option: 'yes', p: 0.3, outcome: 1, resolved_on: '2026-11-26', brier: 0.49 },
        { forecast_id: 'f2', run_id: 'r1', node_id: 'iran', option: 'no', p: 0.7, outcome: 0, resolved_on: '2026-11-26', brier: 0.49 },
        { forecast_id: 'f3', run_id: 'r0', node_id: 'iran', option: 'yes', p: 0, outcome: 1, resolved_on: '2026-11-26', brier: 1, absent: true },
        { forecast_id: 'f4', run_id: 'r0', node_id: 'iran', option: 'yes', p: 0.2, outcome: null, resolved_on: null },
        { forecast_id: 'f5', run_id: 'r0', node_id: 'iran', option: 'no', p: 0.8, outcome: null, resolved_on: null },
    ]
    const runs = [{ run_id: 'r0', as_of: '2026-11-20', complete: true, finished_at: 'a' }, { run_id: 'r1', as_of: '2026-11-25', complete: true, finished_at: 'b' }]
    const match = (d, q) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' ? ('$ne' in v ? d[k] !== v.$ne : '$in' in v ? v.$in.includes(d[k]) : '$lte' in v ? d[k] <= v.$lte : true) : d[k] === v))
    const coll = (arr) => ({
        updateMany: async (q, u) => { let n = 0; for (const d of arr) if (match(d, q)) { Object.assign(d, u.$set); n++ } return { modifiedCount: n } },
        deleteMany: async (q) => { const before = arr.length; for (let i = arr.length - 1; i >= 0; i--) if (match(arr[i], q)) arr.splice(i, 1); return { deletedCount: before - arr.length } },
        find: (q) => { let out = arr.filter(d => match(d, q)); const c = { sort: () => { out = [...out].sort((a, b) => (b.as_of ?? '').localeCompare(a.as_of ?? '')); return c }, limit: (k) => { out = out.slice(0, k); return c }, toArray: async () => out }; return c },
    })
    const deps = { db: async () => ({ collection: (name) => coll(name === COLLECTIONS.forecasts ? rows : runs) }) }
    assert.equal(await ungradeForecasts('iran', '2026-11-26', deps), 3)
    assert.deepEqual(rows.map(r => [r.forecast_id, r.outcome]), [['f1', null], ['f2', null], ['f4', null], ['f5', null]])
    assert.deepEqual(await lastOdds('iran', '2026-11-26', deps), { yes: 0.3, no: 0.7 })
    assert.deepEqual(await lastOdds('iran', '2026-11-22', deps), { yes: 0.2, no: 0.8 })
    assert.equal(await lastOdds('nothing', '2026-11-26', deps), null)
})

test('a closed path stops counting: its effect leaves the scores, the carry into a new build and the joined reading', async () => {
    const { pathClosed, effectEnded } = await import('../../services/situation/horizon.js')
    const { carryAnswered } = await import('../../services/situation/build.js')
    const { scoreIndustries } = await import('../../services/situation/industries.js')
    const e = { code: 'MACH', direction: 'up', bucket: 'small', lasts: 'years' }
    const open = { ...node('deere', { status: 'resolved', kind: 'settled', resolved: { option: 'yes', evidence: 'e', on: asOf, by: 'llm', unforeseen: false } }) }
    open.options = [{ ...open.options[0], p: 1, effects: [e], ends: null }, { ...open.options[1], p: 0, effects: [] }]
    const closed = { ...open, options: [{ ...open.options[0], ends: 'Nothing further would change who gains.' }, open.options[1]] }
    assert.deepEqual([pathClosed(open), pathClosed(closed)], [false, true])
    assert.deepEqual([effectEnded(open, e, on), effectEnded(closed, e, on), effectEnded(closed, e, null)], [false, true, true])
    assert.deepEqual([carryAnswered([open], on).length, carryAnswered([closed], on).length], [1, 0])
    const score = (n) => scoreIndustries([n], [], new Map([['deere|yes', [e]], ['deere|no', []]]), [{ code: 'MACH', name: 'M', level: 'industry' }], { asOf: on })
    assert.equal(score(open)[0].p_win, 1)
    assert.equal(score(closed).length, 0, 'nothing acts on it any more')
})

test('the weekly grows a lone answered question: the follow-up hangs under the answer, dated by itself, not by the old deadline', async () => {
    const deere = { ...node('deere', { status: 'resolved', kind: 'settled', resolve_by: '2027-05-31', resolved: { option: 'yes', evidence: 'e', on: asOf, by: 'llm', unforeseen: false } }) }
    deere.options = [{ ...deere.options[0], p: 1, effects: [{ code: '45301020', direction: 'up', bucket: 'small', lasts: 'years', starts: 'now' }] }, { ...deere.options[1], p: 0, effects: [] }]
    const { saved } = await update({ nodes: [node('m'), deere], grow: followUp('deere', 'yes') })
    const f = saved.nodes.find(n => n.question === 'Then what?')
    assert.deepEqual([f.given, f.resolve_by], [{ node_id: 'deere', option: 'yes' }, '2025-02-28'])
    assert.ok(saved.forecasts.filter(x => x.node_id === f.node_id).every(x => x.follow_up === false), 'its branch happened: plain odds')
})

// ONE NUMBERING (2026-11-29): the batch was numbered 1…k under a tree numbered 1…N, so an answer by the tree's number landed on
// another question of the batch — silently when their keys matched. Now the tree's number is the only one.
test('the odds answers by the TREE\'s numbers: mapped back to their own question; a number outside the batch is dropped, never moved', async () => {
    const { fromTreeNumbers } = await import('../../services/situation/odds.js')
    const yn = (id, given = null) => ({ id, question: `${id}?`, tree: 't', layer: 'macro', impact: 'high', options: [{ key: 'yes', label: 'Y', rough: 0.5 }, { key: 'no', label: 'N', rough: 0.5 }], given })
    const qs = [yn('a1'), yn('a2'), yn('p1'), yn('p2')]   // two shown above, the part's two asked
    const batch = [qs[2], qs[3]]
    const ans = (n, y) => ({ question: n, probabilities: [{ option: 'yes', value: y }, { option: 'no', value: 1 - y }] })
    const r = fromTreeNumbers({ nodes: [ans(3, 0.7), ans(4, 0.2), ans(1, 0.9)] }, qs, batch)
    assert.deepEqual(r.nodes.map(x => [x.question, x.probabilities[0].value]), [[1, 0.7], [2, 0.2]], 'p1 is 3 in the tree, 1 in the batch; a1 (1) is not asked')
    // Through giveOdds: the old bug — answering 1 and 2 put a1's and a2's odds on p1 and p2. Now they are not asked: no odds.
    setOddsIO({ payer: async () => null, system: () => 'S', call: async () => ({ data: { nodes: [ans(1, 0.9), ans(2, 0.9)] } }) })
    const wrong = await giveOdds({ text: 'T', questions: qs, asOf, only: new Set(['p1', 'p2']) })
    assert.equal(wrong.ok, false, 'an answer to questions not asked gives no odds — never the wrong ones')
    setOddsIO({ call: async () => ({ data: { nodes: [ans(3, 0.7), ans(4, 0.2)] } }) })
    const right = await giveOdds({ text: 'T', questions: qs, asOf, only: new Set(['p1', 'p2']) })
    assert.deepEqual([right.odds.get('p1').p[0], right.odds.get('p2').p[0]].map(x => Math.round(x * 100)), [70, 20])
})
