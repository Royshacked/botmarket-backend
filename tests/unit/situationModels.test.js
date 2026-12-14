// The model table (services/network/models.js): step → model, effort, runs; the two settings that move it at once.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { STEPS, callOf, testModel, modelFor, modelsNow, runsFor, neededOf, TEST_DB } from '../../services/network/models.js'
import { giveOdds, _setIO } from '../../services/situation/odds.js'
import { calcCost } from '../../services/tokenUsage.service.js'

const was = { m: process.env.SITUATION_TEST_MODEL, db: process.env.DB_NAME, net: process.env.SITUATION_MODEL }
const set = (m, db) => { if (m == null) delete process.env.SITUATION_TEST_MODEL; else process.env.SITUATION_TEST_MODEL = m; if (db == null) delete process.env.DB_NAME; else process.env.DB_NAME = db }
afterEach(() => { set(was.m, was.db); if (was.net === undefined) delete process.env.SITUATION_MODEL; else process.env.SITUATION_MODEL = was.net })

test('testModel: honoured only when set AND on the dev database; never on prod', () => {
    set('claude-sonnet-5-5', TEST_DB)
    assert.deepEqual([testModel(), modelFor('odds'), runsFor('odds'), runsFor('influences')], ['claude-sonnet-5-5', 'claude-sonnet-5-5', 1, 1])
    for (const [m, db] of [['claude-sonnet-5-5', 'test'], ['claude-sonnet-5-5', null], ['  ', TEST_DB], [null, TEST_DB]]) {
        set(m, db)
        assert.deepEqual([testModel(), modelFor('odds'), runsFor('odds')], [null, 'gpt-6-luna', 3])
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
    assert.deepEqual([modelFor('odds'), runsFor('odds'), runsFor('influences')], ['claude-sonnet-5-5', 3, 2])
    set('claude-haiku-5-5', TEST_DB)
    assert.deepEqual([modelFor('odds'), runsFor('odds')], ['claude-haiku-5-5', 1])
    delete process.env.SITUATION_MODEL
    set(null, 'test')
    assert.deepEqual([modelFor('odds')], ['gpt-6-luna'], 'unset: each step its own')
})

test('callOf: a step\'s model and effort; a web search has no effort and moves with the rest; an unknown step throws', () => {
    set(null, 'test'); delete process.env.SITUATION_MODEL
    assert.deepEqual(callOf('odds'), { model: 'gpt-6-luna', effort: 'high' })
    assert.deepEqual(callOf('find_news'), { model: 'gpt-6-luna' })
    set('claude-haiku-5-5', TEST_DB)
    assert.deepEqual([modelFor('odds'), modelFor('find_news')], ['claude-haiku-5-5', 'claude-haiku-5-5'])
    assert.throws(() => callOf('nope'), /no step "nope"/)
    assert.throws(() => runsFor('toString'), /no step/)
})

test('which settings move a step: the note and the user\'s question follow the test model only; a trade and a setup neither', () => {
    set(null, 'test'); process.env.SITUATION_MODEL = 'claude-sonnet-5-5'
    assert.deepEqual([modelFor('odds'), modelFor('forecast_note'), modelFor('trade')], ['claude-sonnet-5-5', 'gpt-6-luna', 'gpt-6-luna'])
    set('claude-haiku-5-5', TEST_DB)
    assert.deepEqual([modelFor('odds'), modelFor('forecast_note'), modelFor('trade')], ['claude-haiku-5-5', 'claude-haiku-5-5', 'gpt-6-luna'])
})

test('Luna for all until the costs are dealt with (Roy, 2026-12-11): no step names another model', () => {
    assert.deepEqual([...new Set(Object.values(STEPS).map(s => s.model))], ['gpt-6-luna'])
})

test('modelsNow: every network step as it runs now, the layers below left out', () => {
    set(null, 'test'); delete process.env.SITUATION_MODEL
    const m = modelsNow()
    assert.deepEqual(m.odds, { model: 'gpt-6-luna', effort: 'high', runs: 3 })
    assert.deepEqual(m.find_news, { model: 'gpt-6-luna', runs: 1 })
    assert.equal('trade' in m, false)
    assert.equal(Object.keys(m).length, Object.values(STEPS).filter(s => s.follows !== 'none').length)
})

test('the table is the only place: no network module names a model, and every step in it is used', () => {
    const dir = new URL('../../services/', import.meta.url)
    const files = ['situation', 'network', 'house', 'prometheus', 'proteus', 'heat', 'today', 'media'].flatMap(d => readdirSync(new URL(`${d}/`, dir)).filter(f => f.endsWith('.js') && f !== 'models.js').map(f => `${d}/${f}`)).concat('analysis.service.js')
    const all = files.map(f => [f, readFileSync(new URL(f, dir), 'utf8')])
    assert.deepEqual(all.filter(([, t]) => /['"](claude-|gpt-)/.test(t)).map(([f]) => f), [])
    const text = all.map(([, t]) => t).join('\n')
    assert.deepEqual(Object.keys(STEPS).filter(s => !text.includes(`'${s}'`)), [])
})
