import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatCompanyView, formatForecast, makeCompanyView } from '../../services/companyView.service.js'

// Axl's company view (docs/design/axl-one-voice.md §2–§4, Roy 2026-11-21): the house's forecast, the house analyst's trade
// (since 2026-12-05 the only company read — prometheus-company-layer.md §11) and the technical profile. Read only.

test('a part that cannot be read says so; a bad symbol is refused', async () => {
    const v = await makeCompanyView({ trade: async () => { throw new Error('db down') }, profile: async () => { throw new Error('DAILY_UNAVAILABLE') }, forecast: async () => { throw new Error('network down') } }).view({ symbol: 'NVDA' })
    assert.equal(v.prometheus.error, 'db down')
    assert.equal(v.technicals.error, 'DAILY_UNAVAILABLE')
    const text = formatCompanyView(v)
    assert.match(text, /OUR TECHNICAL PROFILE: not available \(DAILY_UNAVAILABLE\)/)
    assert.match(text, /THE HOUSE'S TRADE: could not be read just now \(db down\)/)
    assert.equal((await makeCompanyView({}).view({ symbol: 'not a ticker' })).invalid, true)
})

const FC = {
    symbol: 'QUBT', run: { as_of: '2026-12-01' },
    odds: { near: { on: 'industry', name: 'Technology Hardware', call: 'lose', p_win: 0.28, p_lose: 0.65 }, far: { on: 'company', name: 'QUBT', call: null, p_win: 0, p_lose: 0.56 } },
    story: { text: 'QUBT is a small quantum firm.', written_on: '2026-12-03',
        up: [{ answer: 'Above $1.0M', question: 'Does QUBT report revenue above $1.0M?', p: 0.55, size: 'small', window: 'near', decided_by: '2027-03-05', why: 'shows traction' },
            { answer: 'Yes', question: 'A contract above $5M?', p: 0.15, size: 'large', window: 'far', decided_by: null, why: null },
            { answer: 'a', question: 'q3', p: 0.1, size: 'small', window: 'near' }, { answer: 'b', question: 'q4 — never shown', p: 0.1, size: 'small', window: 'near' }],
        down: [{ answer: 'Yes', question: 'A peer raises $300M+?', p: 0.55, size: 'small', window: 'far', decided_by: '2027-06-30', why: 'dilution' }] },
}

test('formatForecast: the odds near and far (on what), the house\'s story, three ways up and down with chance, size, timing, date and why — said as a forecast in test', () => {
    const t = formatForecast(FC)
    assert.match(t, /^THE HOUSE'S FORECAST ON QUBT \(2026-12-01; a forecast in TEST, untested/)
    assert.match(t, /Next 6 months: called to LOSE — win 28%, lose 65%, on its industry Technology Hardware\. 6–24 months: no call — win 0%, lose 56%, on the company itself\./)
    assert.match(t, /The house's story \(2026-12-03\): QUBT is a small quantum firm\./)
    assert.match(t, /What could lift it:\n {2}- Above \$1\.0M — Does QUBT report revenue above \$1\.0M\? \(55% likely, a small move, within 6 months, decided by 2027-03-05\): shows traction/)
    assert.match(t, /- Yes — A contract above \$5M\? \(15% likely, a large move, 6–24 months out\)\n/)
    assert.ok(!t.includes('never shown'), 'three a side')
    assert.match(t, /What could sink it:\n {2}- Yes — A peer raises \$300M\+\?/)
    assert.match(formatForecast({ ...FC, story: null }), /No company-level questions on it/)
    assert.match(formatForecast(null), /has no read on this company/)
    assert.match(formatForecast({ error: 'boom' }), /could not be read \(boom\)/)
})

test('the company read carries the forecast, first in what Axl reads; a failed forecast read is said, the rest stands', async () => {
    const cv = makeCompanyView({ trade: async () => null, profile: async () => null, forecast: async (s) => ({ ...FC, symbol: s }) })
    const v = await cv.view({ symbol: 'qubt' })
    assert.equal(v.forecast.symbol, 'QUBT')
    const text = formatCompanyView(v)
    assert.ok(text.indexOf("THE HOUSE'S FORECAST ON QUBT") < text.indexOf("THE HOUSE'S TRADE"), 'the forecast first')
    assert.doesNotMatch(text, /COVERAGE/, 'the old coverage is gone')
    const bad = await makeCompanyView({ trade: async () => null, profile: async () => null, forecast: async () => { throw new Error('down') } }).view({ symbol: 'QUBT' })
    assert.match(formatCompanyView(bad), /THE HOUSE'S FORECAST: could not be read \(down\)/)
})
