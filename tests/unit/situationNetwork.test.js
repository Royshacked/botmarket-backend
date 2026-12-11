import { test } from 'node:test'
import assert from 'node:assert/strict'

import { oddsSchema, linksSchema, combineRuns, optionKey, uncertainty } from '../../services/situation/network.js'

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`)
const Q = (question, keys, over = {}) => ({ question, tree: 'tariffs_trade', options: keys.map(k => ({ key: k, label: k })), impact: 'high', uncertainty: 'high', why: '', ...over })
const ans = (question, probs, over = {}) => ({
    question, reasoning: 'r', base_rate: null, confidence: 'high', lag_days: { min: 0, max: 30 }, resolve_by: '2025-03-31',
    probabilities: Object.entries(probs).map(([option, value]) => ({ option, value })),
    signposts: Object.keys(probs).map(option => ({ option, signpost: `sign of ${option}` })), ...over,
})

test('the odds schema is strict, its options are the asked questions\' keys; the links schema asks for links only', () => {
    const s = oddsSchema()
    assert.equal(s.properties.nodes.items.additionalProperties, false)
    assert.deepEqual(Object.keys(s.properties), ['nodes'])
    const it = oddsSchema([Q('A?', ['yes', 'no']), Q('B?', ['yes', 'all'])]).properties.nodes.items.properties
    assert.deepEqual(it.probabilities.items.properties.option.enum, ['yes', 'no', 'all'])
    assert.deepEqual(it.signposts.items.properties.option.enum, ['yes', 'no', 'all'])
    assert.deepEqual(Object.keys(linksSchema().properties), ['links'])
})

test('uncertainty: 1 for even odds, 0 for certainty', () => {
    near(uncertainty([0.5, 0.5]), 1)
    near(uncertainty([1, 0]), 0)
    assert.ok(uncertainty([0.85, 0.15]) < uncertainty([0.45, 0.55]))
})

test('combineRuns: the median per option, renormalised; spread marks confidence', () => {
    const qs = [Q('Tariffs in Q1?', ['yes', 'no']), Q('How broad?', ['threats', 'all'])]
    const runs = [
        { nodes: [ans(1, { yes: 0.8, no: 0.2 }), ans(2, { threats: 0.6, all: 0.4 })] },
        { nodes: [ans(1, { yes: 0.9, no: 0.1 }), ans(2, { threats: 0.2, all: 0.8 })] },
        { nodes: [ans(1, { yes: 0.85, no: 0.15 }), ans(2, { threats: 0.5, all: 0.5 })] },
    ]
    const c = combineRuns(runs, qs, '2025-01-07')
    near(c.get(1).p[0], 0.85)
    assert.equal(c.get(1).confidence, 'high')
    assert.equal(c.get(2).confidence, 'low', 'runs spread by 0.4')
})

test('combineRuns: an answer with keys matching none of the question is no answer, never equal odds', () => {
    const qs = [Q('Tariffs in Q1?', ['yes', 'no']), Q('How broad?', ['threats', 'all'])]
    const runs = [
        { nodes: [ans(1, { yes: 0.8, no: 0.2 }), ans(2, { wrong: 0.7, keys: 0.3 })] },
        { nodes: [ans(1, { y: 0.5, n: 0.5 }), ans(2, { wrong: 0.6, keys: 0.4 })] },
    ]
    const c = combineRuns(runs, qs, '2025-01-07')
    near(c.get(1).p[0], 0.8) // the mismatched run is left out, not averaged in as 50/50
    assert.equal(c.has(2), false, 'no run used its keys: the question is absent')
})

test('combineRuns: an option named by its LABEL counts as its key (dev 2026-11-30: the empty odds)', () => {
    const qs = [{ ...Q('EPS vs consensus?', ['beats', 'in_line', 'misses']), options: [
        { key: 'beats', label: 'Above $0.39 (beats by more than the band)' }, { key: 'in_line', label: '$0.35 to $0.39' }, { key: 'misses', label: 'Below $0.35' }] }]
    const run = ans(1, { 'Above $0.39 (beats by more than the band)': 0.3, ' $0.35 TO $0.39 ': 0.3, 'Below $0.35': 0.4 })
    const c = combineRuns([{ nodes: [run] }], qs, '2025-01-07')
    assert.ok(c.has(1), 'not dropped as "keys match none"')
    near(c.get(1).p[2], 0.4)
    assert.equal(c.get(1).signposts.beats, 'sign of Above $0.39 (beats by more than the band)')
    assert.equal(optionKey(qs[0], 'in_line'), 'in_line')
    assert.equal(optionKey(qs[0], 'nonsense'), null)
})
