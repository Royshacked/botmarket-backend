// The trees' records and checks (services/situation/trees.js; docs/design/situation-network-trees.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkNode } from '../../services/situation/model.js'
import { storyRoots, depthOf, unhandled, saysNotHappened, sameWords, treeChecks } from '../../services/situation/trees.js'

const fx = (code, direction = 'up', over = {}) => ({ code, direction, bucket: 'small', why: 'w', ...over })
const q = (node_id, opts, over = {}) => ({
    node_id, question: over.question ?? `${node_id}?`, tree: 't', status: 'live', kind: 'open', layer: 'macro', resolve_by: '2025-03-01',
    options: Object.entries(opts).map(([key, effects]) => ({ key, label: key, p: 1 / Object.keys(opts).length, signpost: 's', effects })), ...over,
})
const under = (id, option) => ({ given: { node_id: id, option } })

test('checkNode keeps an answer\'s `ends`, and has null without one', () => {
    const n = q('a', { yes: [], no: [] })
    n.options[1].ends = '  nothing follows  '
    const c = checkNode(n)
    assert.equal(c.ok, true, c.reason)
    assert.deepEqual(c.value.options.map(o => o.ends), [null, 'nothing follows'])
})

test('storyRoots and depthOf: the whole chain has one root; a lost parent or a loop never hangs', () => {
    const ns = [q('a', { y: [], n: [] }), q('b', { y: [], n: [] }, under('a', 'y')), q('c', { y: [], n: [] }, under('b', 'n')), q('lost', { y: [], n: [] }, under('gone', 'y'))]
    const r = storyRoots(ns), m = new Map(ns.map(n => [n.node_id, n]))
    assert.deepEqual(ns.map(n => r.get(n.node_id)), ['a', 'a', 'a', 'lost'])
    assert.deepEqual(ns.map(n => depthOf(n, m)), [1, 2, 3, 1])
    const loop = [q('x', { y: [], n: [] }, under('z', 'y')), q('z', { y: [], n: [] }, under('x', 'y'))]
    storyRoots(loop)
    assert.equal(depthOf(loop[0], new Map(loop.map(n => [n.node_id, n]))), 2)
})

test('unhandled: no follow-up and no `ends`; a dropped follow-up does not count; nothing is owed at the limit or once answered', () => {
    const a = q('a', { y: [], n: [], z: [] })
    a.options[1].ends = 'stops'
    const b = q('b', { y: [], n: [] }, under('a', 'y'))
    assert.deepEqual(unhandled([a, b], { maxDepth: 2 }), [{ node_id: 'a', option: 'z' }])
    assert.equal(unhandled([a, b]).length, 3)
    assert.equal(unhandled([a, { ...b, status: 'dropped' }], { maxDepth: 2 }).length, 2)
    assert.deepEqual(unhandled([{ ...a, status: 'resolved', resolved: { option: 'z', on: '2025-01-01' } }]), [])
})

test('saysNotHappened: today\'s catch-all answers, not a real "no"', () => {
    for (const key of ['no_new_us_tariffs', 'not_imposed', 'not_imposed_by_q1', 'not_announced', 'never_happens']) assert.equal(saysNotHappened({ key }), true, key)
    for (const key of ['no', 'no_action', 'talks_no_retaliation', 'neither', 'retaliates', 'no_cut']) assert.equal(saysNotHappened({ key }), false, key)
})

test('sameWords: one event in two wordings is alike; two events are not', () => {
    assert.ok(sameWords('By 31 March 2027, what happens to the BIS rule restricting chip exports to overseas remote access?', 'How does the BIS chip exports remote access rule restricting overseas users change?') >= 0.6)
    assert.ok(sameWords('Does Nvidia guide revenue higher?', 'How does the EU respond to tariffs?') < 0.3)
    assert.equal(sameWords('', 'x'), 0)
})

test('treeChecks: stories, depth, sides, coverage by distinct stories in the near window', () => {
    const a = q('a', { y: [fx('G'), fx('H')], n: [fx('I'), fx('J')] })
    const b = q('b', { y: [fx('G')], no_new_tariffs: [] }, under('a', 'y'))
    const c = q('c', { y: [fx('G', 'down')], n: [fx('K', 'up')] }, { resolve_by: '2026-12-01' })   // its effects start past the near window
    const done = q('d', { y: [fx('L')], n: [fx('M')] }, { status: 'resolved', resolved: { option: 'y', on: '2025-01-01' } })
    const out = treeChecks([a, b, c, done, { ...q('gone', { y: [], n: [] }), status: 'dropped' }], ['G', 'H', 'I', 'J', 'K', 'L', 'M'].map(code => ({ code })), { asOf: '2025-01-07', maxDepth: 2 })
    assert.equal(out.stories, 3)
    assert.equal(out.questions, 4)
    assert.equal(out.follow_ups, 1)
    assert.deepEqual(out.depth, { 1: 3, 2: 1 })
    assert.equal(out.branched, 1)
    assert.deepEqual(out.one_sided.map(x => [x.up, x.down]), [[5, 0]])
    assert.equal(out.one_branch.length, 1)
    assert.deepEqual(out.not_happened.map(x => x.option), ['no_new_tariffs'])
    assert.deepEqual(out.coverage, { 0: 2, 1: 5, 2: 0, '3+': 0 })   // G twice in ONE story is one; K is far; M did not happen
})
