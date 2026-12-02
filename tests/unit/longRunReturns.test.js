// LONG-RUN EXPECTED RETURNS (services/longRunReturns.service.js; atlas-on-network.md §10 step 2): cash, Treasuries, TIPS,
// corporate bonds from FRED; US large caps from building blocks (the house's yields + growth + inflation + Shiller's valuation,
// half the gap to the median since 1990); small caps from the earnings yield, low confidence.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { valuationTerm, largeCapReturn, returnsFrom, longRunReturns, _setDeps, _resetKept, REAL_GROWTH, HY_LOSS, IG_LOSS, CHECK_GAP, YIELDS_STALE_DAYS, GAPS_KEEP_MS, CORE_ETFS } from '../../services/longRunReturns.service.js'
import { formatLongRun, leftWords, makeLongRunHandlers, LONG_RUN_TOOL_SPEC } from '../../services/tools/longRunReturns.tools.js'
import { TOOLS as PORTFOLIO_TOOLS } from '../../services/agents/portfolio.agent.service.js'

const near = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`)
const FRED = { bill: { value: 4.17, date: '2026-11-27' }, t10: { value: 4.94, date: '2026-11-27' }, real10: { value: 2.79, date: '2026-11-27' },
    breakeven10: { value: 2.15, date: '2026-11-30' }, ig: { value: 5.88, date: '2026-11-30' }, hy: { value: 8.42, date: '2026-11-27' } }
const SHILLER = { source: 'shiller', as_of: '2026-11', cape: 39.374, cape_medians: { since_1871: 16.61, since_1950: 20.196, since_1990: 26.401 } }
const YIELDS = { source: 'house_yields', as_of: '2026-12-01',
    large: { n: 483, earnings_yield: 0.0387, dividend_yield: 0.0091, buyback_yield: 0.0083, cash_yield: 0.0174, left_out: { unfilled: 8, short: 4, implausible: 4, no_statements: 1 } },
    small: { n: 1574, earnings_yield: 0.0236, left_out: { bad_data: 61 } } }

test('valuationTerm: the CAPE moving a share of the way to normal over ten years, a year', () => {
    near(valuationTerm(39.374, 26.401), (32.8875 / 39.374) ** 0.1 - 1)
    near(valuationTerm(39.374, 26.401, 1), (26.401 / 39.374) ** 0.1 - 1)
    assert.equal(valuationTerm(20, 20), 0)
    assert.ok(valuationTerm(15, 26.4) > 0, 'cheap → a tailwind')
    assert.equal(valuationTerm(null, 26), null)
    assert.equal(valuationTerm(39, 0), null)
})

test('largeCapReturn: the blocks, the range, the check against the no-reversion figure', () => {
    const r = largeCapReturn({ cash_yield: 0.0174, inflation: 0.0215, earnings_yield: 0.0387, cape: 39.374, normal: 26.401 })
    near(r.range.no_reversion, 0.0174 + REAL_GROWTH + 0.0215)
    near(r.expected, r.range.no_reversion + r.parts.valuation)
    near(r.expected, 0.039, 0.002)
    near(r.range.full_reversion, 0.018, 0.002)
    near(r.check, 0.0602)
    assert.equal(r.flagged, false, 'the check agrees with the figure before valuation')
    const off = largeCapReturn({ cash_yield: 0.0174, inflation: 0.0215, earnings_yield: 0.0387 + CHECK_GAP + 0.01, cape: 39.374, normal: 26.401 })
    assert.equal(off.flagged, true)
    const noShiller = largeCapReturn({ cash_yield: 0.0174, inflation: 0.0215, earnings_yield: 0.0387 })
    assert.equal(noShiller.expected, null, 'no valuation → no expected figure, the blocks still given')
    assert.equal(noShiller.range.full_reversion, null)
    assert.equal(largeCapReturn({ cash_yield: null, inflation: 0.02 }), null)
})

test('returnsFrom: every row from its inputs; the premium over the 10-year; a missing input is null, never guessed', () => {
    const v = returnsFrom({ fred: FRED, valuation: SHILLER, yields: YIELDS })
    const at = (k) => v.rows.find(r => r.key === k)
    near(at('cash').expected, 0.0417)
    near(at('treasuries').expected, 0.0494)
    near(at('tips').expected, 0.0279 + 0.0215)
    near(at('ig').expected, 0.0588 - IG_LOSS)
    near(at('hy').expected, 0.0842 - HY_LOSS)
    near(at('us_small').expected, 0.0236 + 0.0215)
    assert.equal(at('us_small').confidence, 'low')
    assert.equal(at('us_large').set.as_of, '2026-12-01')
    near(v.equity_premium, at('us_large').expected - 0.0494)
    const bare = returnsFrom({ fred: { ...FRED, real10: null, hy: null }, valuation: null, yields: null })
    assert.equal(bare.rows.find(r => r.key === 'tips').expected, null)
    assert.equal(bare.rows.find(r => r.key === 'hy').expected, null)
    assert.equal(bare.rows.find(r => r.key === 'us_large').expected, null)
    assert.equal(bare.rows.find(r => r.key === 'us_large').blocks, null)
    assert.equal(bare.equity_premium, null)
})

// A fake engine database: market_valuation answers by `source`, newest first.
function engine(docs, { fail = false } = {}) {
    return async () => ({ collection: () => ({ find: (q) => ({ sort: () => ({ limit: () => ({ next: async () => {
        if (fail) throw new Error('down')
        return docs.filter(d => d.source === q.source).sort((a, b) => b.as_of.localeCompare(a.as_of))[0] ?? null
    } }) }) }) }) })
}
const series = async (id) => {
    const by = { DTB3: FRED.bill, DGS10: FRED.t10, DFII10: FRED.real10, T10YIE: FRED.breakeven10, BAMLC0A0CMEY: FRED.ig, BAMLH0A0HYM2EY: FRED.hy }
    return [{ date: '2026-11-01', value: 1 }, by[id]]
}
const NOW = Date.parse('2026-12-02T12:00:00Z')
beforeEach(() => _resetKept())

test('longRunReturns: FRED and the engine read once, kept; the date; no gaps when all is there', async () => {
    let reads = 0
    _setDeps({ now: () => NOW, series: async (id, from) => { reads++; assert.equal(from, '2026-11-02'); return series(id) }, engineDb: engine([SHILLER, YIELDS, { ...YIELDS, as_of: '2026-11-20' }]) })
    const v = await longRunReturns()
    assert.equal(v.as_of, '2026-12-02')
    assert.deepEqual(v.gaps, [])
    near(v.rows.find(r => r.key === 'us_large').expected, 0.039, 0.002)
    await longRunReturns()
    assert.equal(reads, 6, 'kept: six series read once')
    await longRunReturns({ fresh: true })
    assert.equal(reads, 12)
})

test('longRunReturns: nothing from the engine yet, stale yields, a failed series and a failed engine are named gaps', async () => {
    _setDeps({ now: () => NOW, series: async (id) => { if (id === 'BAMLH0A0HYM2EY') throw new Error('timeout'); return id === 'DTB3' ? [] : series(id) }, engineDb: engine([]) })
    const v = await longRunReturns()
    assert.ok(v.gaps.some(g => /FRED DTB3: no print/.test(g)))
    assert.ok(v.gaps.some(g => /FRED BAMLH0A0HYM2EY: timeout/.test(g)))
    assert.ok(v.gaps.some(g => /market yields: not computed yet/.test(g)))
    assert.ok(v.gaps.some(g => /Shiller's valuation: not fetched yet/.test(g)))
    assert.equal(v.rows.find(r => r.key === 'cash').expected, null)

    _resetKept()
    const old = new Date(NOW - (YIELDS_STALE_DAYS + 3) * 864e5).toISOString().slice(0, 10)
    _setDeps({ engineDb: engine([SHILLER, { ...YIELDS, as_of: old }]), series })
    assert.ok((await longRunReturns()).gaps.some(g => /market yields are 1\d days old/.test(g) && g.includes(old)))

    _resetKept()
    _setDeps({ engineDb: async () => { throw new Error('no engine') } })
    const none = await longRunReturns()
    assert.ok(none.gaps.some(g => /the engine database: no engine/.test(g)))
    assert.equal(none.rows.find(r => r.key === 'us_large').expected, null)
})

test('longRunReturns: a read with gaps is kept only GAPS_KEEP_MS — the engine data may land meanwhile; each row names its core ETF', async () => {
    let now = NOW, reads = 0
    _setDeps({ now: () => now, series: async (id) => { reads++; return series(id) }, engineDb: engine([]) })
    const gappy = await longRunReturns()
    assert.ok(gappy.gaps.length)
    await longRunReturns()
    assert.equal(reads, 6, 'kept a while')
    now += GAPS_KEEP_MS + 1
    _setDeps({ engineDb: engine([SHILLER, YIELDS]) })
    const full = await longRunReturns()
    assert.equal(reads, 12, 're-read after GAPS_KEEP_MS, not KEEP_MS')
    assert.deepEqual(full.gaps, [])
    assert.deepEqual(Object.fromEntries(full.rows.map(r => [r.key, r.etf])), CORE_ETFS)
    assert.match(formatLongRun(full), /THE CORE'S ETFs — .*placeable in the CORE without the house's coverage.*: Cash BIL · US Treasuries IEF · TIPS TIP · Investment-grade corporate bonds LQD · High-yield bonds HYG · US large caps VOO · US small caps IWM\./)
    assert.match(formatLongRun(full), /When your search cannot reach them, say these are the house's figures alone/)
})

test('formatLongRun: each row with its date, the large-cap blocks, range and check, what was left out, the premium, the cross-check', () => {
    const t = formatLongRun({ as_of: '2026-12-02', ...returnsFrom({ fred: FRED, valuation: SHILLER, yields: YIELDS }), gaps: [] })
    assert.match(t, /a year over the next 10 years, nominal, as of 2026-12-02/)
    assert.match(t, /not a forecast of any one year; not advice/)
    assert.match(t, /- Cash \(3-month bills\): 4\.2% — today's 3-month bill yield \(2026-11-27\)\./)
    assert.match(t, /- High-yield bonds: 6\.0% — effective yield − 2\.4%\/yr expected default loss \(assumed\)/)
    assert.match(t, /US large caps \(the 500 largest\): 3\.91% = cash paid to holders 1\.74% \(dividends 0\.91% \+ net buybacks 0\.83%\) \+ real growth 1\.80% \+ inflation 2\.15% −1\.78% valuation \(CAPE 39\.4 moving halfway to 26\.4, its median since 1990, over 10 years; Shiller's data to 2026-11\)/)
    assert.match(t, /Range: 5\.7% if valuations hold, 1\.8% if the CAPE returns all the way to 26\.4\./)
    assert.match(t, /Check: the earnings yield 3\.9% \+ inflation = 6\.0%, against 5\.7% before valuation — they agree\./)
    assert.match(t, /From 483 of the 500 largest companies; left out: 8 with a quarter not filled in, 4 without four quarters in a row, 4 with implausible figures, 1 with no statements \(their statements as of 2026-12-01\)\./)
    assert.match(t, /US small caps \(ranks 1001–3000\): 4\.5% — earnings yield \+ inflation; no valuation term — LOW confidence \(1574 companies; left out: 61 as bad data\)/)
    assert.match(t, /EQUITY PREMIUM \(US large caps over the 10-year\): −1\.0 points\./)
    assert.match(t, /CROSS-CHECK/)
    assert.doesNotMatch(t, /NOT READ/)
})

test('formatLongRun: without Shiller the large-cap figure is BEFORE valuation, said; gaps said; nothing read at all', () => {
    const t = formatLongRun({ as_of: '2026-12-02', ...returnsFrom({ fred: FRED, valuation: null, yields: YIELDS }), gaps: ["Shiller's valuation: not fetched yet"] })
    assert.match(t, /US large caps \(the 500 largest\): 5\.69% BEFORE valuation = /)
    assert.match(t, /The valuation term is missing/)
    assert.doesNotMatch(t, /Range:/)
    assert.doesNotMatch(t, /EQUITY PREMIUM/)
    assert.match(t, /NOT READ: Shiller's valuation: not fetched yet\./)
    assert.match(formatLongRun({ rows: [], gaps: ['down'] }), /could not be read just now \(down\)\. Use the published estimates/)
    assert.match(formatLongRun({ ...returnsFrom({ fred: FRED, yields: null }), as_of: 'x', gaps: [] }), /US large caps \(the 500 largest\): n\/a/)
    assert.equal(leftWords({}), '')
    assert.match(formatLongRun({ as_of: 'x', ...returnsFrom({ fred: { ...FRED, breakeven10: { value: 2.15 } }, valuation: SHILLER, yields: YIELDS }), gaps: [] }), /inflation 2\.15%/)
    assert.equal(leftWords({ new_gate: 2 }), '; left out: 2 new_gate', 'an unknown gate is said as it is')
})

test('the tool: Atlas has it, before consult; no arguments; the handler formats the read', async () => {
    const tool = PORTFOLIO_TOOLS.find(t => t.name === 'get_long_run_returns')
    assert.ok(tool)
    assert.equal(tool.description, LONG_RUN_TOOL_SPEC.get_long_run_returns)
    assert.deepEqual(tool.input_schema.properties, {})
    assert.equal(PORTFOLIO_TOOLS.at(-1).name, 'consult', 'the sidecar stays last')
    assert.match(LONG_RUN_TOOL_SPEC.get_long_run_returns, /STRATEGIC CORE/)
    assert.match(LONG_RUN_TOOL_SPEC.get_long_run_returns, /web_search/)
    const out = await makeLongRunHandlers({ read: async () => ({ as_of: 'd', ...returnsFrom({ fred: FRED, valuation: SHILLER, yields: YIELDS }), gaps: [] }) }).get_long_run_returns({})
    assert.match(out, /THE HOUSE'S LONG-RUN EXPECTED RETURNS/)
})
