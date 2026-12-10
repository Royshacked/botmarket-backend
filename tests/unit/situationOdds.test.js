// Odds, nodes, links and mapping of the written trees (services/situation/odds.js; situation-network-trees.md §3).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pack, stories, oddsSchema, oddsPrompt, giveOdds, toNodes, storyLinks, anchored, mapTrees, mapOntoThemes, MAP_BATCH, unlinkedCompanions, _setIO } from '../../services/situation/odds.js'
import { checkBundle } from '../../services/situation/store.js'
import { branchList, mapPrompt, scoreIndustries } from '../../services/situation/industries.js'
import { linksPrompt } from '../../services/situation/network.js'

const asOf = '2025-01-07'
const q = (id, over = {}) => ({ id, question: `${id}?`, tree: 't', layer: 'macro', impact: 'high', uncertainty: 'high', why: 'w', industries: [], given: null, answered: null,
    options: [{ key: 'yes', label: 'Yes', rough: 0.5, ends: null }, { key: 'no', label: 'No', rough: 0.5, ends: 'stops' }], ...over })
const odd = (p = 0.6, over = {}) => ({ p: [p, 1 - p], spread: 0, confidence: 'high', reasoning: 'r', base_rate: 'b', lag: null, resolve_by: '2025-03-01', signposts: { yes: 's', no: 's' }, ...over })
const tree = () => [q('a'), q('b', { given: { q: 'a', option: 'yes' }, layer: '45' }), q('c', { given: { q: 'b', option: 'no' } }), q('z', { tree: 'other' })]

test('pack and stories: whole stories together, never split, in order', () => {
    assert.deepEqual(stories(tree()).map(s => s.map(x => x.id)), [['a', 'b', 'c'], ['z']])
    assert.deepEqual(pack([[1, 2, 3], [4], [5, 6], [7, 8, 9, 10, 11]], 4), [[1, 2, 3, 4], [5, 6], [7, 8, 9, 10, 11]])
    assert.deepEqual(pack([], 4), [])
})

test('the odds prompt shows a follow-up its whole chain, and the answered event its story starts from; the schema has no tree parts', () => {
    const qs = [{ ...q('a'), answered: { node_id: 'old', option: 'yes' } }, ...tree().slice(1)]
    const p = oddsPrompt('STATE', qs, qs.slice(0, 3), x => (x.answered ? '"Old?" → Yes' : null))
    assert.match(p, /1\. \[macro\] CHAIN: "Old\?" → Yes\n {3}a\?/)
    assert.match(p, /3\. \[macro\] CHAIN: "Old\?" → Yes {2}⇒ {2}"a\?" → Yes {2}⇒ {2}"b\?" → No\n {3}c\?/)
    const props = Object.keys(oddsSchema().properties.nodes.items.properties)
    assert.ok(!props.includes('given') && !props.includes('duplicate_of') && props.includes('signposts'))
    assert.deepEqual([...oddsSchema().properties.nodes.items.required].sort(), props.sort())
})

test('giveOdds: the median of the runs by question; a batch with under two answers is a gap; none at all is a failure', async () => {
    let k = 0
    const answer = (n, v) => ({ nodes: Array.from({ length: n }, (_, i) => ({ question: i + 1, reasoning: 'r', probabilities: [{ option: 'yes', value: v }, { option: 'no', value: 1 - v }], base_rate: null, confidence: 'high', lag_days: { min: 1, max: 2 }, resolve_by: '2025-03-01', signposts: [] })) })
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => { a.onUsage({ input_tokens: 1000, output_tokens: 10 }, 'claude-opus-5-5'); return { data: answer(4, [0.5, 0.6, 0.9][k++ % 3]) } } })
    const r = await giveOdds({ text: 'STATE', questions: tree(), asOf })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual([...r.odds.keys()], ['a', 'b', 'c', 'z'])
    assert.ok(Math.abs(r.odds.get('b').p[0] - 0.6) < 1e-9)
    assert.ok(r.cost_usd > 0)
    k = 0
    _setIO({ call: async () => { if (k++) throw new Error('down'); return { data: answer(4, 0.5) } } })
    // Too few runs answered: the batch is asked once more (3 + 3 calls), then it is a gap.
    assert.match((await giveOdds({ text: 'STATE', questions: tree(), asOf })).reason, /only 0 of 3 runs/)
    assert.equal(k, 6)
})

test('giveOdds: a batch that comes back with no odds is asked once more, and the second answer is used (dev 2026-11-27: IT lost)', async () => {
    let k = 0
    const answer = (keys) => ({ nodes: [1, 2, 3, 4].map(i => ({ question: i, reasoning: 'r', probabilities: keys.map((option, j) => ({ option, value: j ? 0.4 : 0.6 })), base_rate: null, confidence: 'high', lag_days: { min: 1, max: 2 }, resolve_by: '2025-03-01', signposts: [] })) })
    _setIO({ payer: async () => null, system: () => 'S', call: async () => ({ data: answer(k++ < 3 ? ['maybe', 'nope'] : ['yes', 'no']) }) })
    const r = await giveOdds({ text: 'STATE', questions: tree(), asOf })
    assert.equal(r.ok, true, r.reason)
    assert.equal(k, 6)
    assert.equal(r.odds.size, 4)
    assert.deepEqual(r.gaps, [])
})

test('giveOdds: each batch is asked with a schema whose options are ITS keys only — no label can be written (dev 2026-11-30)', async () => {
    const seen = []
    const qs = [q('a'), q('e', { tree: 'eps', options: [{ key: 'beats', label: 'Above $0.39' }, { key: 'in_line', label: '$0.35–$0.39' }, { key: 'misses', label: 'Below $0.35' }] })]
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => { seen.push(a.schema); return { data: { nodes: [] } } } })
    await giveOdds({ text: 'STATE', questions: qs, asOf, only: new Set(['e']) })
    assert.ok(seen.length > 0)
    const items = seen[0].properties.nodes.items.properties
    assert.deepEqual(items.probabilities.items.properties.option.enum, ['beats', 'in_line', 'misses'], 'only the batch asked, not the shown tree')
    assert.deepEqual(items.signposts.items.properties.option.enum, ['beats', 'in_line', 'misses'])
    assert.equal(oddsSchema().properties.nodes.items.properties.probabilities.items.properties.option.enum, undefined, 'no questions: any string')
})

test('toNodes: follow-ups hang under their branch and never resolve before it; `ends` is kept; a valid bundle', () => {
    const odds = new Map([['a', odd()], ['b', odd(0.7, { resolve_by: '2025-02-01' })], ['c', odd()], ['z', odd(0.9)]])
    const { nodes, forecasts, dropped } = toNodes(tree(), odds, asOf)
    assert.equal(nodes.length, 4)
    assert.deepEqual(nodes[1].given, { node_id: nodes[0].node_id, option: 'yes' })
    assert.equal(nodes[1].resolve_by, '2025-03-01')
    assert.equal(nodes[1].layer, '45')
    assert.equal(nodes[0].options[1].ends, 'stops')
    assert.equal(nodes[3].kind, 'settled')
    assert.equal(forecasts.length, 8)
    assert.equal(forecasts[2].layer, '45')
    assert.equal(dropped.length, 0)
    const c = checkBundle({ run: { kind: 'build', as_of: asOf }, nodes: anchored(nodes, []), forecasts })
    assert.equal(c.ok, true, c.reason)
})

test('toNodes: a dropped question takes all under it, and its branch says so; a story can hang under an answered question', () => {
    const qs = tree()
    qs[1].impact = 'low'
    const { nodes, dropped } = toNodes(qs, new Map([['a', odd()], ['b', odd()], ['c', odd()]]), asOf)
    assert.deepEqual(nodes.map(n => n.question), ['a?'])
    assert.deepEqual(dropped.map(d => d.question), ['b?', 'c?', 'z?'])
    assert.match(dropped[1].note, /hangs under/)
    assert.match(dropped[2].note, /no odds/)
    assert.equal(nodes[0].options[0].ends, 'Its follow-up was dropped.')
    const two = [q('a'), q('b', { given: { q: 'a', option: 'yes' }, impact: 'low' }), q('b2', { given: { q: 'a', option: 'yes' } })]
    assert.equal(toNodes(two, new Map(two.map(x => [x.id, odd()])), asOf).nodes[0].options[0].ends, null)
    const from = toNodes([q('a', { answered: { node_id: 'old', option: 'yes' } })], new Map([['a', odd()]]), asOf)
    assert.deepEqual(from.nodes[0].given, { node_id: 'old', option: 'yes' })
})

test('storyLinks: only links between stories are kept; the links prompt says what a follow-up hangs under', async () => {
    const { nodes } = toNodes(tree(), new Map(tree().map(x => [x.id, odd()])), asOf)
    const [a, b, , z] = nodes
    const link = (f, t) => ({ link_id: f.node_id + t.node_id, from: { node_id: f.node_id, option: 'yes' }, to: { node_id: t.node_id, option: 'yes' }, shift: 0.8 })
    _setIO({ links: async (ns, ids) => { assert.equal(ids.length, 4); assert.equal(ns.length, 4); return { ok: true, links: [link(a, b), link(b, z)], cost_usd: 0.1 } } })
    const r = await storyLinks(nodes)
    assert.deepEqual(r.links.map(l => l.to.node_id), [z.node_id])
    assert.equal(r.inside, 1)
    assert.match(linksPrompt(nodes, []), /2\. \[[^\]]+\] \(only if "a\?" → Yes\) b\?/)
})

test('mapTrees: whole stories a call, the chain on every follow-up\'s branch; one failed call fails it', async () => {
    const { nodes } = toNodes(tree(), new Map(tree().map(x => [x.id, odd()])), asOf)
    const seen = []
    _setIO({ map: async (ns, inds, o) => { seen.push([ns.length, o.all.length]); return { ok: true, effects: new Map(ns.map(n => [`${n.node_id}|yes`, [{ code: 'G', direction: 'up', bucket: 'small' }]])), cost_usd: 0.2, dropped: 1, disagreed: 2 } } })
    const r = await mapTrees(nodes, [])
    assert.deepEqual(seen, [[4, 4]])
    assert.equal(r.effects.size, 4)
    assert.equal(r.disagreed, 2)
    const p = mapPrompt(branchList(nodes.slice(1, 2), nodes), [])
    assert.match(p, /1\. \[after "a\?" → Yes\] "b\?" → Yes/)
    assert.ok(!mapPrompt(branchList(nodes.slice(0, 1)), []).includes('[after'))
    const many = Array.from({ length: MAP_BATCH }, (_, i) => ({ ...nodes[3], node_id: `n${i}` }))
    seen.length = 0
    await mapTrees(many, [])
    assert.equal(seen.length, 2)
    _setIO({ map: async () => ({ ok: false, reason: 'down', cost_usd: 0.1 }) })
    assert.deepEqual(await mapTrees(nodes, []), { ok: false, reason: 'down', cost_usd: 0.1 })
})

test('scoring a tree: a follow-up acts only where its branch was drawn — no impossible path', () => {
    const { nodes } = toNodes([q('a'), q('b', { given: { q: 'a', option: 'yes' } })], new Map([['a', odd(0.5)], ['b', odd(0.5)]]), asOf)
    const fx = new Map([[`${nodes[0].node_id}|no`, [{ code: 'G', direction: 'up', bucket: 'large' }]], [`${nodes[1].node_id}|yes`, [{ code: 'G', direction: 'down', bucket: 'small' }]]])
    const r = scoreIndustries(nodes, [], fx, [{ code: 'G', name: 'Gold' }], { asOf })[0]
    assert.ok(Math.abs(r.p_win - 0.5) < 0.03, `${r.p_win}`)
    assert.ok(Math.abs(r.p_lose - 0.25) < 0.03, `${r.p_lose}`)
})

test('a trend\'s cause and rival keep their role on the node and say which trend in the links prompt; a follow-up has none', () => {
    const qs = [q('t', { tree: 'ai', role: 'trend' }), q('r', { tree: 'cheap', role: 'rival', role_of: 'ai' }), q('k', { given: { q: 't', option: 'yes' }, role: 'cause', role_of: 'ai' }), q('o')]
    const { nodes } = toNodes(qs, new Map(qs.map(x => [x.id, odd()])), asOf)
    assert.deepEqual(nodes.map(n => [n.role, n.role_of]), [['trend', null], ['rival', 'ai'], [null, null], [null, null]])
    const text = linksPrompt(nodes, nodes.map(n => n.node_id))
    assert.match(text, /\[Macro · cheap · what could break the trend ai\]/)
    assert.doesNotMatch(text, /keeps going/)
})

test('storyLinks: a cause or rival left unlinked to its trend is asked once more, for that pair only; still none is counted', async () => {
    const qs = [q('t', { tree: 'ai', role: 'trend' }), q('c', { tree: 'ai_cause', role: 'cause', role_of: 'ai' }), q('r', { tree: 'ai_rival', role: 'rival', role_of: 'ai' }), q('o', { tree: 'o' })]
    const { nodes } = toNodes(qs, new Map(qs.map(x => [x.id, odd()])), asOf)
    const [t, c, r, o] = nodes.map(n => n.node_id)
    const L = (a, b) => ({ link_id: `${a}>${b}`, from: { node_id: a, option: 'yes' }, to: { node_id: b, option: 'yes' }, shift: 1 })
    const seen = []
    _setIO({ links: async (all, ids, opts = {}) => { seen.push([ids.length, opts.note ?? null]); return seen.length === 1 ? { ok: true, links: [L(r, t), L(o, t)], cost_usd: 1 } : { ok: true, links: [L(c, o), L(t, c)], cost_usd: 0.5 } } })
    const res = await storyLinks(nodes)
    assert.deepEqual(seen.map(s => s[0]), [4, 1])                       // the rival was linked: only the cause is asked again
    assert.match(seen[1][1], /its OWN trend's question only/)
    assert.deepEqual(res.links.map(l => l.link_id), [`${r}>${t}`, `${o}>${t}`, `${t}>${c}`])   // c → o is not its trend: left out
    assert.deepEqual([res.cost_usd, res.companions], [1.5, { asked: 1, unlinked: 0 }])
    assert.deepEqual(unlinkedCompanions(nodes, []).map(x => x.c.node_id), [c, r])
    _setIO({ links: async () => ({ ok: true, links: [], cost_usd: 0 }) })
    assert.deepEqual((await storyLinks(nodes)).companions, { asked: 2, unlinked: 2 })
    assert.match(linksPrompt(nodes, [c], [], 'THE NOTE'), /NEW question\.\n\nTHE NOTE$/)
})

test('mapOntoThemes: each theme mapped ALONE over the live and resolved questions, replacing its own effects alone; a failed theme named, keeping what it had', async () => {
    const e = (code, direction = 'up') => ({ code, direction, bucket: 'medium' })
    const nodes = [
        { node_id: 'a', status: 'live', options: [{ key: 'y', effects: [e('45103010'), e('T_cyber', 'down'), e('T_bad')] }, { key: 'n', effects: [] }] },
        { node_id: 'b', status: 'resolved', options: [{ key: 'y', effects: [] }] },
        { node_id: 'c', status: 'dropped', options: [{ key: 'y', effects: [] }] },
    ]
    const calls = []
    const mapOne = async (subject, targets) => {
        calls.push([subject.map(n => n.node_id).join(','), targets.map(t => t.code).join(',')])
        if (targets[0].code === 'T_bad') return { ok: false, reason: 'x', cost_usd: 0.01 }
        return { ok: true, cost_usd: 0.02, effects: new Map([['a|y', [e(targets[0].code)]], ['a|n', [e(targets[0].code, 'down')]], ['b|y', [e(targets[0].code)]]]) }
    }
    const r = await mapOntoThemes(nodes, [{ code: 'T_cyber' }, { code: 'T_bad' }, { code: 'T_sat' }], mapOne)
    assert.deepEqual(calls, [['a,b', 'T_cyber'], ['a,b', 'T_bad'], ['a,b', 'T_sat']], 'one theme a call; the dropped question not asked')
    const fx = (id, key) => r.nodes.find(n => n.node_id === id).options.find(o => o.key === key).effects.map(x => `${x.code}:${x.direction}`)
    assert.deepEqual(fx('a', 'y'), ['45103010:up', 'T_bad:up', 'T_cyber:up', 'T_sat:up'], 'the new answer replaces the theme; other codes and the failed theme stay')
    assert.deepEqual(fx('a', 'n'), ['T_cyber:down', 'T_sat:down'])
    assert.deepEqual([r.failed, r.added, r.ok, Math.round(r.cost_usd * 100)], [['T_bad'], 5, true, 5])
    assert.equal((await mapOntoThemes(nodes, [{ code: 'T_bad' }], mapOne)).ok, false, 'every theme failed: not ok')
})
