// The test model (services/situation/testModel.js): on dev only, every network call on one cheaper model, runs once.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { testModel, networkModel, modelFor, runsFor, neededOf, TEST_DB } from '../../services/situation/testModel.js'
import { giveOdds, _setIO } from '../../services/situation/odds.js'
import { calcCost } from '../../services/tokenUsage.service.js'

const was = { m: process.env.SITUATION_TEST_MODEL, db: process.env.DB_NAME, net: process.env.SITUATION_MODEL }
const set = (m, db) => { if (m == null) delete process.env.SITUATION_TEST_MODEL; else process.env.SITUATION_TEST_MODEL = m; if (db == null) delete process.env.DB_NAME; else process.env.DB_NAME = db }
afterEach(() => { set(was.m, was.db); if (was.net === undefined) delete process.env.SITUATION_MODEL; else process.env.SITUATION_MODEL = was.net })

test('testModel: honoured only when set AND on the dev database; never on prod', () => {
    set('claude-sonnet-5-5', TEST_DB)
    assert.deepEqual([testModel(), modelFor('claude-opus-5-5'), runsFor(3), runsFor(2)], ['claude-sonnet-5-5', 'claude-sonnet-5-5', 1, 1])
    for (const [m, db] of [['claude-sonnet-5-5', 'test'], ['claude-sonnet-5-5', null], ['  ', TEST_DB], [null, TEST_DB]]) {
        set(m, db)
        assert.deepEqual([testModel(), modelFor('claude-opus-5-5'), runsFor(3)], [null, 'claude-opus-5-5', 3])
    }
    assert.deepEqual([3, 2, 1].map(neededOf), [2, 2, 1])
})

test('giveOdds under the test model: one run a batch on that model, and it is enough', async () => {
    set('claude-sonnet-5-5', TEST_DB)
    const seen = []
    const q = { id: 'a', question: 'a?', tree: 't', layer: 'macro', impact: 'high', uncertainty: 'high', why: 'w', industries: [], given: null, answered: null, options: [{ key: 'yes', label: 'Yes', rough: 0.5, ends: null }, { key: 'no', label: 'No', rough: 0.5, ends: null }] }
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => { seen.push(a.model); return { data: { nodes: [{ question: 1, reasoning: 'r', probabilities: [{ option: 'yes', value: 0.7 }, { option: 'no', value: 0.3 }], base_rate: null, confidence: 'high', lag_days: { min: 1, max: 2 }, resolve_by: '2025-03-01', signposts: [] }] } } } })
    const r = await giveOdds({ text: 'STATE', questions: [q], asOf: '2025-01-07' })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(seen, ['claude-sonnet-5-5'])
    assert.ok(Math.abs(r.odds.get('a').p[0] - 0.7) < 1e-9)
})

test('the price book has Sonnet 5.5 at $2/$10', () => {
    assert.ok(Math.abs(calcCost('claude-sonnet-5-5', { input_tokens: 1e6, output_tokens: 1e6 }) - 12) < 1e-9)
})

test('SITUATION_MODEL: the network model on any database, prod included, with its repeated runs kept; the dev test model wins on dev', () => {
    set(null, 'test')
    process.env.SITUATION_MODEL = 'claude-sonnet-5-5'
    assert.deepEqual([networkModel(), modelFor('claude-opus-5-5'), runsFor(3), runsFor(2)], ['claude-sonnet-5-5', 'claude-sonnet-5-5', 3, 2])
    set('claude-haiku-5-5', TEST_DB)
    assert.deepEqual([modelFor('claude-opus-5-5'), runsFor(3)], ['claude-haiku-5-5', 1])
    delete process.env.SITUATION_MODEL
    set(null, 'test')
    assert.deepEqual([networkModel(), modelFor('claude-opus-5-5')], [null, 'claude-opus-5-5'], 'unset: each call keeps its own (prod unchanged)')
})
