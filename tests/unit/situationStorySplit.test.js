// THE STORY SPLIT (one-source.md §5b, Roy 2026-12-07): double counting is the scoring's, not the caps'. In a sample a
// story's drawn effects on one industry count as one (their mean); questions of different stories add.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreIndustries, storyKeys } from '../../services/situation/industries.js'

const IND = [{ code: '45301020', name: 'Semiconductors', level: 'sub_industry' }]
const sure = (id, extra = {}) => ({ node_id: id, status: 'live', kind: 'open', question: `${id}?`, options: [{ key: 'yes', p: 0.999 }, { key: 'no', p: 0.001 }], ...extra })
const up = (bucket = 'medium') => [{ code: '45301020', direction: 'up', bucket }]
const fx = (ids) => new Map(ids.map(id => [`${id}|yes`, up()]))
const score = (nodes, opts = {}) => scoreIndustries(nodes, [], fx(nodes.map(n => n.node_id)), IND, { samples: 400, ...opts })[0]

test('one story asked three times moves an industry as much as once; the old sum is kept behind split: false', () => {
    const one = score([sure('a', { tree: 'ai_buildout' })])
    const three = score(['a', 'b', 'c'].map(id => sure(id, { tree: 'ai_buildout' })))
    assert.ok(Math.abs(three.expected - one.expected) < 0.05, `${three.expected} vs ${one.expected}`)
    const summed = score(['a', 'b', 'c'].map(id => sure(id, { tree: 'ai_buildout' })), { split: false })
    assert.ok(Math.abs(summed.expected - 3 * one.expected) < 0.1)
})

test('different stories add; a follow-up chain is one story; a company part\'s question is its chain, not its part', () => {
    const one = score([sure('a', { tree: 's1' })])
    const two = score([sure('a', { tree: 's1' }), sure('b', { tree: 's2' })])
    assert.ok(Math.abs(two.expected - 2 * one.expected) < 0.1)
    const chain = score([sure('a'), sure('k', { given: { node_id: 'a', option: 'yes' } })])
    assert.ok(Math.abs(chain.expected - one.expected) < 0.05, 'a parent and its follow-up: one story')
    const keys = storyKeys([sure('x', { tree: 'ai_buildout' }), sure('p1', { part: 'ind:a', tree: 'ind_a' }), sure('p2', { part: 'ind:a', tree: 'ind_a' }), sure('o', { tree: 'other' })])
    assert.deepEqual([...keys.values()], ['tree:ai_buildout', 'root:p1', 'root:p2', 'root:o'])
})
