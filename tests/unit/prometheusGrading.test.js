import { test } from 'node:test'
import assert from 'node:assert/strict'

import { gradeHorizon, questionRows, horizonSummary, gradePass, entryDay, GRADES } from '../../services/prometheus/grading.js'
import { nodeRows } from '../../services/situation/grades.js'

// His grades (prometheus-company-layer.md §8; step 8).

/** Daily bars from `start` (ET days, weekdays included — the grader reads closes by day). */
function bars(start, closes, { high = null, low = null } = {}) {
    const t0 = Date.parse(`${start}T20:00:00Z`)
    return closes.map((c, i) => ({ timestamp: t0 + i * 86_400_000, close: c, high: high?.[i] ?? c, low: low?.[i] ?? c }))
}
const TRADE = { id: 'trd_a', symbol: 'AAA', made_at: '2027-01-04T15:00:00.000Z' }
const H = (over) => ({ ends_on: '2027-01-10', verdict: 'buy', conviction: 'medium', pt: 110, ...over })

test('a BUY that beat SPY is right; its PT touched on the way and missed at the end', () => {
    const stock = bars('2027-01-04', [100, 104, 112, 108, 106, 105, 107, 107], { high: [100, 104, 113, 108, 106, 105, 107, 107] })
    const spy = bars('2027-01-04', [400, 401, 402, 403, 404, 404, 404, 404])
    const g = gradeHorizon(TRADE, H(), stock, spy, '2027-01-12')
    assert.equal(g.basis, 'priced')
    assert.equal(g.entry.day, '2027-01-04')
    assert.equal(g.return_pct, 7)
    assert.equal(g.spy_return_pct, 1)
    assert.equal(g.vs_spy, 6)
    assert.equal(g.right, true)
    assert.equal(g.pt_touched, '2027-01-06')
    assert.equal(g.pt_at_end, false)
    assert.equal(g._id, 'prometheus|trd_a|2027-01-10')
    // The one call table's common shape (one-source step 1): returns as fractions, the edge against SPY on its side.
    assert.deepEqual([g.writer, g.kind, g.side, g.unit, g.status, g.benchmark.name, g.right], ['prometheus', 'trade_horizon', 'long', 'return', 'graded', 'SPY', true])
    assert.ok(Math.abs(g.edge - 0.06) < 1e-9 && Math.abs(g.ret - 0.07) < 1e-9 && Math.abs(g.benchmark.ret - 0.01) < 1e-9)
})

test('a SELL is right when it lags; a HOLD has no way, its move kept; not yet, or unpriced when late', () => {
    const stock = bars('2027-01-04', [100, 98, 95, 94, 93, 92, 90, 90])
    const spy = bars('2027-01-04', [400, 401, 402, 403, 404, 404, 404, 404])
    const sell = gradeHorizon(TRADE, H({ verdict: 'sell', pt: 92 }), stock, spy, '2027-01-12')
    assert.equal(sell.right, true)
    assert.equal(sell.signed, 11)
    assert.equal(sell.pt_at_end, true)
    const hold = gradeHorizon(TRADE, H({ verdict: 'hold', pt: 101 }), stock, spy, '2027-01-12')
    assert.equal(hold.right, null)
    assert.equal(hold.signed, null)
    assert.deepEqual([sell.side, hold.side, hold.edge], ['short', null, null])
    assert.equal(gradeHorizon(TRADE, H(), stock, spy, '2027-01-10'), null, 'its day has not passed')
    assert.equal(gradeHorizon(TRADE, H(), stock.slice(0, 3), spy, '2027-01-12'), null, 'the bars do not reach it yet')
    assert.equal(gradeHorizon(TRADE, H(), stock.slice(0, 3), spy, '2027-01-30').basis, 'unpriced')
})

test('his questions: on the odds published and on his raw; only resolved ones', () => {
    const nodes = [
        { node_id: 'n1', by: 'prometheus', status: 'resolved', resolved: { option: 'yes', on: '2027-01-05' }, options: [{ key: 'yes' }, { key: 'no' }], first_p: { yes: 0.7, no: 0.3 }, p_raw: { yes: 0.8, no: 0.2 } },
        { node_id: 'n2', by: 'prometheus', status: 'live', options: [{ key: 'a' }], first_p: { a: 1 } },
    ]
    // His graded rows of the one question table (one-source step 1).
    const q = questionRows(nodes.flatMap(nodeRows))
    assert.deepEqual(q.said.map(r => [r.option, r.p, r.outcome]), [['yes', 0.7, 1], ['no', 0.3, 0]])
    assert.deepEqual(q.raw.map(r => r.p), [0.8, 0.2])
})

test('the summary of his graded horizons', () => {
    const rows = [
        { symbol: 'A', basis: 'priced', right: true, signed: 4, vs_spy: 4, pt_at_end: true, pt_touched: 'x' },
        { symbol: 'B', basis: 'priced', right: false, signed: -2, vs_spy: 2, pt_at_end: false, pt_touched: null },
        { symbol: 'C', basis: 'priced', right: null, signed: null, vs_spy: -3, pt_at_end: false, pt_touched: null },
        { symbol: 'D', basis: 'unpriced' },
    ]
    const s = horizonSummary(rows)
    assert.deepEqual([s.n, s.called, s.right, s.hit_rate, s.mean_signed, s.pt_at_end, s.pt_touched, s.holds.n, s.holds.mean_abs_vs_spy, s.unpriced], [3, 2, 1, 0.5, 1, 1, 1, 1, 3, 1])
})

test('the pass: grades what is due once, skips the code\'s repricings, and refits no calibration (ended 2026-12-13)', async () => {
    const stored = new Map()
    const trades = [
        { ...TRADE, model: 'gpt-6-luna', horizons: [H(), H({ ends_on: '2027-06-01' })] },
        { ...TRADE, id: 'trd_code', model: 'code', horizons: [H()] },
    ]
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === GRADES ? [...stored.keys()].map(_id => ({ _id })) : trades.filter(t => t.model !== q.model?.$ne)) }),
        replaceOne: async (q, doc) => { stored.set(q._id, doc) },
    })
    const db = async () => ({ collection: coll })
    let refits = 0
    const stock = bars('2027-01-04', [100, 104, 112, 108, 106, 105, 107, 107]), spy = bars('2027-01-04', [400, 401, 402, 403, 404, 404, 404, 404])
    const deps = { read: db, write: db, bars: async (s) => (s === 'SPY' ? spy : stock), refit: async () => { refits++; return { n: 0 } }, now: () => Date.parse('2027-01-12T18:00:00Z') }
    const r = await gradePass(deps)
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.graded, 1)
    assert.deepEqual([...stored.keys()], ['prometheus|trd_a|2027-01-10'])
    assert.equal(refits, 0, 'his calibration ended with the old network')
    assert.equal((await gradePass(deps)).graded, 0, 'graded once')
})

test('the entry day: a call made before the 16:00 ET close enters on that day’s close, after it on the next', () => {
    assert.equal(entryDay('2026-03-02T15:00:00.000Z'), '2026-03-02', '10:00 ET — that day’s close')
    assert.equal(entryDay('2026-03-02T22:00:00.000Z'), '2026-03-03', '17:00 ET — the next')
})
