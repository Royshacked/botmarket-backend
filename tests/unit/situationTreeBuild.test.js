// The build with trees and its limits (services/situation/treeBuild.js; situation-network-trees.md §3, §5).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { limitOut, applyLimits, buildTrees, LIMITS, _setIO } from '../../services/situation/treeBuild.js'
import { checkBundle } from '../../services/situation/store.js'
import { SECTORS } from '../../services/situation/sectors.js'

const asOf = '2025-01-07'
const node = (node_id, over = {}) => ({ node_id, question: `${node_id}?`, tree: 't', kind: 'open', status: 'live', layer: 'macro', origin: 'macro', impact: 'high', resolve_by: '2025-03-01', given: null,
    options: [{ key: 'yes', label: 'Yes', p: 0.5, signpost: 's', effects: [], ends: null }, { key: 'no', label: 'No', p: 0.5, signpost: 's', effects: [], ends: null }], ...over })
const under = (id, option = 'yes') => ({ given: { node_id: id, option } })
const off = { macro: 99, perStory: 99, longStarts: 99, sectorStarts: false }

test('limitOut: off, nothing moves; a story keeps its best, a question is never cut to keep its own follow-up', () => {
    const ns = [node('a', { impact: 'low' }), node('b', under('a')), node('c', under('a', 'no')), node('d', under('b')), node('z')]
    assert.equal(limitOut(ns, null).size, 0)
    const out = limitOut(ns, { ...off, perStory: 2 }, { asOf })
    assert.ok(!out.has('a') && !out.has('z'))
    assert.deepEqual([...out.values()], ['story_full', 'story_full'])
    assert.ok(out.has('d'))
})

test('limitOut: macro total, long starts, sector starts by its industries; settled and answered do not count; a cut takes all under it', () => {
    const ns = [node('a'), node('b', { impact: 'medium' }), node('b1', under('b')), node('c', { impact: 'low' }), node('s', { kind: 'settled' }), node('r', { status: 'resolved', resolved: { option: 'yes', on: asOf } })]
    const out = limitOut(ns, { ...off, macro: 2 }, { asOf })
    assert.ok(out.has('c') && !out.has('a') && !out.has('s') && !out.has('r'))
    for (const [id, n] of ns.map(n => [n.node_id, n])) if (n.given && out.has(n.given.node_id)) assert.ok(out.has(id))
    const long = [node('l1', { resolve_by: '2026-06-01' }), node('l2', { resolve_by: '2026-06-01', impact: 'low' }), node('l3', { resolve_by: '2026-06-01', ...under('l1') })]
    assert.deepEqual([...limitOut(long, { ...off, longStarts: 1 }, { asOf })], [['l2', 'long_full']])
    const sec = ['s1', 's2', 's3'].map((id, i) => node(id, { layer: '55', impact: i === 2 ? 'low' : 'high' }))
    assert.deepEqual([...limitOut(sec, { ...off, sectorStarts: true }, { asOf, industries: [{ code: '55101010' }] })], [['s3', 'cap']])
})

test('applyLimits: the cut go to the dropped list with their reason; their branch says so; links and forecasts follow', () => {
    const ns = [node('a'), node('b', { ...under('a'), impact: 'low' })]
    const link = { link_id: 'L', from: { node_id: 'b', option: 'yes' }, to: { node_id: 'a', option: 'yes' }, shift: 1 }
    const r = applyLimits({ nodes: ns, links: [link], forecasts: [{ node_id: 'a' }, { node_id: 'b' }], dropped: [{ question: 'x' }] }, { ...off, perStory: 1 }, { asOf })
    assert.deepEqual(r.nodes.map(n => n.node_id), ['a'])
    assert.deepEqual(r.nodes[0].options.map(o => o.ends), ['Its follow-up was left out by a limit.', null])
    assert.equal(ns[0].options[0].ends, null)
    assert.deepEqual([r.links.length, r.forecasts.length], [0, 1])
    assert.deepEqual(r.dropped.map(d => d.reason), [undefined, 'story_full'])
})

const sections = { regime: [{ text: 'Growth slows', value: null, as_of: asOf, source: 's', tag: 'reading' }], policy: [], money: [], stories: [], prices: [], calendar: [] }
const INDS = [{ code: '45301020', name: 'Semis', level: 'industry' }]
const q = (id, given = null, answered = null) => ({ id, question: `${id}?`, tree: 't', layer: 'macro', impact: 'high', uncertainty: 'high', why: 'w', industries: [], given, answered, options: ['yes', 'no'].map(key => ({ key, label: key, rough: 0.5, ends: null })) })
const c = { p: [0.5, 0.5], spread: 0, confidence: 'high', reasoning: 'r', base_rate: 'b', lag: null, resolve_by: '2025-03-01', signposts: { yes: 's', no: 's' } }
const was = { ...node('old'), kind: 'settled', status: 'resolved', resolved: { option: 'yes', evidence: 'e', on: '2025-01-02', by: 'llm' }, options: [{ key: 'yes', label: 'Yes', p: 1, signpost: 's', effects: [{ code: '45301020', direction: 'up', bucket: 'small', why: 'w' }] }, { key: 'no', label: 'No', p: 0, signpost: 's', effects: [] }] }

function wire(over = {}) {
    const seen = { calls: [] }
    const mark = (k, v) => async (...a) => { seen.calls.push(k); seen[k] = a; return v }
    _setIO({
        state: mark('state', { ok: true, state: { as_of: asOf, sections, articles: [] }, numbers: { industries: [] }, gaps: ['g1'], cost_usd: 1 }),
        sectors: mark('sectors', { sectors: [{ sector: SECTORS[7], state: { state: { sector: '45', as_of: asOf, sections: { backdrop: [], prices: [], news: [], policy: [], calendar: [] }, articles: [] }, questions: [] } }], counts: [{ sector: '45' }], gaps: [], failed: [], cost_usd: 2 }),
        exposures: mark('exposures', { industries: INDS, gaps: [] }),
        write: mark('write', { ok: true, questions: [q('a', null, { node_id: 'old', option: 'yes' }), q('b', { q: 'a', option: 'yes' })], stats: { stories: 1 }, gaps: ['g2'], cost_usd: 3 }),
        odds: mark('odds', { ok: true, odds: new Map([['a', c], ['b', c]]), gaps: [], cost_usd: 4 }),
        links: mark('links', { ok: true, links: [], inside: 1, cost_usd: 0.5 }),
        map: async (nodes) => { seen.calls.push('map'); return { ok: true, effects: new Map(nodes.map(n => [`${n.node_id}|no`, [{ code: '45301020', direction: 'down', bucket: 'large', starts: 'now', lasts: 'quarters' }]])), cost_usd: 5, dropped: 0, disagreed: 0 } },
        // The contract step (coverage §3): nothing to add unless a test says so.
        contract: async (o) => { seen.calls.push('contract'); seen.contract = o; return { ok: true, nodes: o.nodes, added: [], links: [], forecasts: [], dropped: [], quiet: [], gaps: [], stats: { rounds: [] }, cost_usd: 0 } },
        latest: async () => ({ run_id: 'r0' }), read: async () => ({ nodes: [was], industries: [] }), themes: async () => [],
        save: async (b) => { seen.saved = b; const k = checkBundle(b); return k.ok ? { ok: true, run_id: 'new' } : k }, ...over,
    })
    return seen
}

test('buildTrees: every stage in order, a valid run, its tree hanging under the answered question, costs and gaps kept', async () => {
    const seen = wire()
    const r = await buildTrees({ asOf })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(seen.calls, ['state', 'sectors', 'exposures', 'write', 'odds', 'links', 'map', 'contract'])
    assert.equal(r.run_id, 'new')
    assert.equal(r.stats.cost_usd, 15.5)
    assert.deepEqual(seen.saved.nodes.map(n => n.given?.option ?? null), ['yes', 'yes', null])
    assert.equal(seen.saved.nodes[0].given.node_id, 'old')
    assert.equal(seen.saved.forecasts.length, 4)
    assert.equal(seen.saved.dropped.resolved, 1)
    assert.ok(['g1', 'g2'].every(g => r.stats.gaps.includes(g)))
    assert.equal(r.stats.trees.checks.follow_ups, 2)
    assert.match(seen.write[0].text, /A1\. old\? → Yes/)
    assert.match(seen.odds[0].answeredText({ answered: { node_id: 'old', option: 'yes' } }), /"old\?" → Yes/)
    assert.equal(seen.odds[0].answeredText({ answered: null }), null)
    assert.ok(r.bundle.industries[0].p_win > 0 && r.bundle.industries[0].p_lose > 0)
})

test('buildTrees: dry saves nothing; a cache resumes after the stage that failed, with the same node ids and the same cost', async () => {
    const kept = new Map(), cache = { get: (k) => kept.get(k), put: (k, v) => { kept.set(k, v) } }
    wire({ map: async () => ({ ok: false, reason: 'down', cost_usd: 1 }) })
    const bad = await buildTrees({ asOf, save: false, cache })
    assert.deepEqual([bad.ok, bad.stage, bad.reason], [false, 'mapping', 'down'])
    assert.ok(!kept.has('mapping') && kept.has('links'))
    const ids = kept.get('nodes').nodes.map(n => n.node_id)
    const seen = wire()
    const r = await buildTrees({ asOf, save: false, cache, limits: null })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(seen.calls, ['exposures', 'map', 'contract'])
    assert.equal(seen.saved, undefined)
    assert.deepEqual(r.bundle.nodes.slice(0, 2).map(n => n.node_id), ids)
    assert.equal(r.stats.cost_usd, 15.5)
    assert.equal(r.before.nodes.length, 3)
    assert.ok(checkBundle(r.bundle).ok)
})

test('buildTrees: each stage failing says which; a failed links call or unreadable run before is a gap', async () => {
    for (const [k, stage] of [['state', 'state'], ['write', 'trees'], ['odds', 'odds']]) {
        wire({ [k]: async () => ({ ok: false, reason: 'no', cost_usd: 1 }) })
        assert.equal((await buildTrees({ asOf })).stage, stage)
    }
    wire({ exposures: async () => ({ industries: [], gaps: ['x'] }) })
    assert.equal((await buildTrees({ asOf })).stage, 'exposures')
    wire({ links: async () => ({ ok: false, links: [], cost_usd: 0 }), read: async () => { throw new Error('down') }, write: async () => ({ ok: true, questions: [q('a')], stats: {}, gaps: [], cost_usd: 0 }) })
    const r = await buildTrees({ asOf })
    assert.equal(r.ok, true, r.reason)
    assert.match(r.stats.gaps.join(), /not linked/)
    assert.match(r.stats.gaps.join(), /not carried over/)
    // No content limits since 2026-12-07 (one-source.md §5b): only the runaway guard and the depth.
    assert.deepEqual([LIMITS.total, LIMITS.starts, LIMITS.longStarts, LIMITS.depth, LIMITS.perStory, LIMITS.sectorStarts], [1300, null, null, 2, null, false])
})

test('limitOut: the starts and total limits; a trend\'s cause and rival rank with their trend, ahead of filler', () => {
    const starts = ['a', 'b', 'c'].map((id, i) => node(id, { impact: i === 2 ? 'low' : 'high', tree: id }))
    assert.deepEqual([...limitOut(starts, { ...off, starts: 2 }, { asOf })], [['c', 'starts_full']])
    const tot = [node('a'), node('a1', under('a')), node('b', { impact: 'low', tree: 'b' })]
    assert.deepEqual([...limitOut(tot, { ...off, total: 2 }, { asOf })], [['b', 'cap']])
    // The rival alone would rank last (low impact); with its trend's rank it beats the medium filler.
    const ns = [node('t', { tree: 'ai', role: 'trend' }), node('r', { tree: 'cheap', role: 'rival', role_of: 'ai', impact: 'low' }), node('f', { tree: 'f', impact: 'medium' })]
    assert.deepEqual([...limitOut(ns, { ...off, total: 2 }, { asOf })], [['f', 'cap']])
    assert.deepEqual([...limitOut(ns.map(n => ({ ...n, role_of: null })), { ...off, total: 2 }, { asOf })], [['r', 'cap']])
})

test('limitOut: a question due within two weeks is kept ahead of all others, with the questions above it', () => {
    // b would be cut (low impact, last); due in 10 days it stays, and so does its parent p; the better a goes instead.
    const ns = [node('a', { tree: 'a' }), node('p', { tree: 'p', impact: 'low' }), node('b', { ...under('p'), tree: 'p', impact: 'low', resolve_by: '2025-01-17' })]
    assert.deepEqual([...limitOut(ns, { ...off, total: 2 }, { asOf })], [['a', 'cap']])
    assert.deepEqual([...limitOut(ns.map(n => ({ ...n, resolve_by: '2025-03-01' })), { ...off, total: 2 }, { asOf })], [['b', 'cap']])
})
