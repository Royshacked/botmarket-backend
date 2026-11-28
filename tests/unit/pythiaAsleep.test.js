// PYTHIA ASLEEP (docs/design/forecast-view.md §5, step 5; Roy, 2026-11-28): Atlas's reads of her are off — his limits see
// only each name's industry (the third-of-the-book cap stands; no HYPE brake, no AVOID) — and Prometheus's calls freeze
// THE FORECAST's stance on their book instead of hers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyIndustryLimits, limitAddByRatio, industriesFor, avoidNames, _setDeps as setLimitDeps } from '../../services/industryLimits.service.js'
import { forecastOnCall, callFromCoverage, byPythia } from '../../services/prometheusCalls.service.js'

const cls = { AAA: { code: '45301020', name: 'Semis', sector: 'IT', assessment: null }, BBB: { code: '45301020', name: 'Semis', sector: 'IT', assessment: null },
    CCC: { code: '40101010', name: 'Banks', sector: 'Fin', assessment: null }, DDD: { code: '55101010', name: 'Utilities', sector: 'Util', assessment: null } }

test('Atlas\'s limits on classification only: the cap still holds; no HYPE brake, no AVOID — whatever a stale row says', async () => {
    setLimitDeps({ views: async () => cls })
    const by = await industriesFor(['AAA', 'BBB', 'CCC'])
    assert.ok(Object.values(by).every(v => v.assessment === null))
    assert.deepEqual(await avoidNames(['AAA', 'CCC']), [])
    // A book over three industries (one at 80%+ would be a single-industry book, where the cap is off by design).
    const add = limitAddByRatio({ asset: 'AAA', allocationRatio: 0.3 }, [{ asset: 'BBB', allocationRatio: 0.3 }, { asset: 'CCC', allocationRatio: 0.35 }, { asset: 'DDD', allocationRatio: 0.35 }], { ...by, DDD: cls.DDD })
    assert.equal(add.ok, true)
    assert.ok(add.allocationRatio < 0.3, 'the third-of-the-book cap still cuts it')
    assert.ok(!add.notes.some(n => /Hype brake/.test(n)))
})

test('the forecast\'s stance on a call: its book from the horizon, for / against / neutral, the call that speaks', () => {
    const view = { symbol: 'X', as_of: '2026-11-27', company: null, industries: [{ name: 'Semis', near: { call: 'win', p_win: 0.7 }, far: { call: 'lose', p_lose: 0.65 } }], themes: [] }
    assert.deepEqual(forecastOnCall(view, '6m'), { book: 'swing', stance: 'for', on: 'industry', name: 'Semis', p: 0.7, as_of: '2026-11-27' })
    assert.deepEqual(forecastOnCall(view, '12m'), { book: 'long_term', stance: 'against', on: 'industry', name: 'Semis', p: 0.65, as_of: '2026-11-27' })
    assert.equal(forecastOnCall({ ...view, industries: [] }, '3m').stance, 'neutral')
    assert.equal(forecastOnCall(null, '6m'), null)
    const own = { ...view, company: { near: { call: 'lose', p_lose: 0.8 }, far: null } }
    assert.equal(forecastOnCall(own, '3m').on, 'company', 'the company\'s own call first')
})

test('a call carries the forecast\'s stance; the record splits the calls with it and against it', () => {
    const cov = { symbol: 'X', rating: 'buy', price_target: { value: 120, horizon: '6m' } }
    const row = callFromCoverage(cov, { madeAt: 'x', forecast: { stance: 'for' } })
    assert.deepEqual([row.forecast.stance, row.pythia], ['for', null])
    const c = (direction, stance) => ({ direction, forecast: stance ? { stance } : null, marks: { m3: { vs_spy_signed: 1 } } })
    const split = byPythia([c(1, 'for'), c(-1, 'for'), c(1, 'neutral'), c(1, null)], undefined, 'forecast')
    assert.deepEqual(Object.fromEntries(Object.entries(split).map(([k, v]) => [k, v.calls])), { with: 1, against: 1, neutral: 1, unread: 1 })
})

test('applyIndustryLimits on classification: nothing braked, nothing flagged, the cap still applies', () => {
    const r = applyIndustryLimits([{ asset: 'AAA', weight: 0.3 }, { asset: 'BBB', weight: 0.3 }, { asset: 'CCC', weight: 0.2 }, { asset: 'DDD', weight: 0.2 }], cls)
    assert.deepEqual([r.braked.length, r.avoid.length], [0, 0])
    assert.deepEqual(r.capped, ['45301020'])
})
