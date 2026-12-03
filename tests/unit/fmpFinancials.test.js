// THE ANALYST'S MISSING INPUTS (Roy, 2026-12-03 — QBTS: "I couldn't verify FY2027 revenue or the latest year-to-date
// results, cash and diluted shares"): the next twelve months from the annual estimates (ntmOf), the latest quarters and the
// balance sheet (financialSnapshot), and the consensus showing the years ahead, not only the one ending in weeks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ntmOf, financialSnapshot, formatFinancialSnapshot } from '../../providers/fmp.provider.js'
import { formatConsensus, fwdLabel } from '../../services/tools/valuation.tools.js'

const ROWS = [
    { fy: '2025', date: '2025-12-31', eps: -0.21, revenue: 25.6e6, ebitda: -62.9e6, net_income: -69.2e6, num_analysts: 8 },
    { fy: '2026', date: '2026-12-31', eps: -0.29, revenue: 36.4e6, ebitda: -111e6, net_income: -117.8e6, num_analysts: 11 },
    { fy: '2027', date: '2027-12-31', eps: -0.38, revenue: 75.5e6, ebitda: -147e6, net_income: -155.7e6, num_analysts: 11 },
    { fy: '2028', date: '2028-12-31', eps: -0.34, revenue: 142.6e6, ebitda: -100e6, net_income: -112.8e6, num_analysts: 9 },
    { fy: '2029', date: '2029-12-31', eps: -0.23, revenue: 273e6, ebitda: -55e6, net_income: -75e6, num_analysts: 3 },
]

test('ntmOf: on Dec 3 the year ending in 28 days weighs ~8%, the next year the rest; mid-year about half each; the last year alone', () => {
    const n = ntmOf(ROWS, '2026-12-03')
    assert.deepEqual([n.fy0, n.fy1, n.days_left], ['2026', '2027', 28])
    assert.ok(Math.abs(n.w0 - 0.08) < 0.01)
    assert.ok(Math.abs(n.revenue - (36.4e6 * (28 / 365) + 75.5e6 * (1 - 28 / 365))) < 1)
    const mid = ntmOf(ROWS, '2026-07-01')
    assert.ok(mid.w0 > 0.49 && mid.w0 < 0.51)
    const last = ntmOf(ROWS, '2029-06-01')
    assert.deepEqual([last.fy0, last.fy1, last.w0, last.revenue], ['2029', null, 1, 273e6])
    assert.equal(ntmOf(ROWS, '2030-02-01'), null)
    assert.equal(ntmOf([], '2026-12-03'), null)
})

const INC = [
    { date: '2026-09-30', period: 'Q3', fiscalYear: '2026', revenue: 4513000, netIncome: -48197000, weightedAverageShsOutDil: 374112327 },
    { date: '2026-06-30', period: 'Q2', fiscalYear: '2026', revenue: 3076000, netIncome: -48028000, weightedAverageShsOutDil: 370840115 },
    { date: '2026-03-31', period: 'Q1', fiscalYear: '2026', revenue: 2858000, netIncome: -18357000, weightedAverageShsOutDil: 367473219 },
    { date: '2025-12-31', period: 'Q4', fiscalYear: '2025', revenue: 2752000, netIncome: -42326000, weightedAverageShsOutDil: 352932400 },
]
const BAL = [{ date: '2026-09-30', cashAndCashEquivalents: 279366000, cashAndShortTermInvestments: 503356000, totalDebt: 56879000 }]
const CF = [{ date: '2026-09-30', freeCashFlow: -42998000 }]

test('financialSnapshot: the quarters newest first, the fiscal year to date, the trailing 12 months, cash with short-term investments, net debt, diluted shares', () => {
    const s = financialSnapshot([...INC].reverse(), BAL, CF)
    assert.equal(s.as_of, '2026-09-30')
    assert.deepEqual(s.quarters.map(q => q.label), ['Q3 FY2026', 'Q2 FY2026', 'Q1 FY2026', 'Q4 FY2025'])
    assert.deepEqual(s.ytd, { fy: '2026', revenue: 10447000, net_income: -114582000, quarters: 3 })
    assert.equal(s.ttm.revenue, 13199000)
    assert.deepEqual([s.cash, s.debt, s.net_debt, s.shares_diluted, s.fcf_q], [503356000, 56879000, 56879000 - 503356000, 374112327, -42998000])
    // Cash only when there are no short-term investments; no balance sheet: no bridge.
    assert.equal(financialSnapshot(INC, [{ date: '2026-09-30', cashAndCashEquivalents: 100, totalDebt: 40 }]).net_debt, -60)
    assert.equal(financialSnapshot(INC, []).net_debt, null)
    assert.equal(financialSnapshot([], BAL), null)
    // Three quarters only: no trailing 12 months.
    assert.equal(financialSnapshot(INC.slice(0, 3), BAL).ttm, null)
})

test('formatFinancialSnapshot: the section the analyst reads in the fundamentals', () => {
    const t = formatFinancialSnapshot(financialSnapshot(INC, BAL, CF))
    assert.match(t, /— Latest quarters \(as of 2026-09-30\) —/)
    assert.match(t, /Q3 FY2026 \(2026-09-30\): revenue \$4\.5\dM, net income -?\$?-?48\.2\dM/)
    assert.match(t, /Year to date FY2026 \(3 quarters\): revenue \$10\.4\dM/)
    assert.match(t, /Net debt: .*\(net cash\)/)
    assert.match(t, /Diluted shares: 374\.1M/)
    assert.equal(formatFinancialSnapshot(null), '')
})

test('formatConsensus: the years ahead with the ending year\'s days left, and the next 12 months the valuation uses', () => {
    const est = { rows: ROWS, next: ROWS[1], ntm: ntmOf(ROWS, '2026-12-03') }
    const c = formatConsensus('QBTS', { estimates: est, pt: null, grades: null, gradesHist: [] })
    assert.match(c, /- Estimates by fiscal year:\n {2}- FY2026 \(ends in 28 days\): EPS -0\.29, Revenue [^\n]+\[11 analysts\]\n {2}- FY2027: EPS -0\.38[^\n]+\n {2}- FY2028:/)
    assert.ok(!/FY2029/.test(c), 'three years')
    assert.match(c, /- Next 12 months \(8% FY2026 \+ 92% FY2027\): [^\n]+ — what compute_valuation uses/)
    assert.equal(fwdLabel(est.ntm, est.next), 'next 12 months, 8% FY2026 + 92% FY2027')
    assert.equal(fwdLabel(null, { fy: '2026' }), 'FY2026')
})

// ── PEER MULTIPLES (Roy, 2026-12-03 — QBTS / QUBT passed: "the EV/sales multiple lacks a verified peer or historical-range anchor") ──
test('peerMultipleOf: forward, on the valuation\'s basis — EV ÷ NTM revenue / EBITDA, market cap ÷ NTM net income; positive only', async () => {
    const { peerMultipleOf } = await import('../../providers/fmp.provider.js')
    const km = { enterpriseValueTTM: 14e9, marketCap: 14.1e9 }
    assert.equal(peerMultipleOf('ev_sales', km, { revenue: 200e6 }), 70)
    assert.equal(peerMultipleOf('ev_ebitda', km, { ebitda: 1e9 }), 14)
    assert.equal(peerMultipleOf('pe', km, { net_income: 470e6 }), 30)
    assert.equal(peerMultipleOf('pe', km, { net_income: -5e6 }), null, 'a loss has no P/E')
    assert.equal(peerMultipleOf('ev_sales', km, null), null)
    assert.equal(peerMultipleOf('ev_sales', {}, { revenue: 1 }), null)
})

test('the anchor: a stable history; an unstable one (a revenue ramp) gives way to the peers\' range; too few peers → the history, said unstable', async () => {
    const { computeValuation, HIST_UNSTABLE_RATIO, MIN_PEERS } = await import('../../services/valuation.engine.js')
    const base = { method: 'ev_sales', forward_metric: 72e6, shares_out: 374e6, net_debt: -446e6, current_price: 10.22 }
    const stable = computeValuation({ ...base, historical_multiples: [20, 25, 30, 35, 40], peer_multiples: [60, 70, 80] })
    assert.equal(stable.multiple.basis, 'historical_quartiles')
    // QUBT-like: 5x .. 900x — no anchor; the peers' quartiles instead.
    const ramp = computeValuation({ ...base, historical_multiples: [5, 40, 300, 900], peer_multiples: [37, 55, 70, 120] })
    assert.equal(ramp.multiple.basis, 'peer_quartiles')
    assert.equal(ramp.peer_median_multiple, 62.5)
    assert.ok(ramp.pt.base > 0)
    const fewPeers = computeValuation({ ...base, historical_multiples: [5, 40, 300, 900], peer_multiples: [37, 55] })
    assert.equal(fewPeers.multiple.basis, 'historical_quartiles_unstable')
    const peersOnly = computeValuation({ ...base, historical_multiples: [], peer_multiples: [37, 55, 70] })
    assert.equal(peersOnly.multiple.basis, 'peer_quartiles')
    assert.equal(computeValuation({ ...base, multiple: 20, historical_multiples: [5, 900], peer_multiples: [1, 2, 3] }).multiple.basis, 'provided')
    assert.deepEqual([HIST_UNSTABLE_RATIO, MIN_PEERS], [3, 3])
})
