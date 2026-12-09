// THE COMPANY CALLS' GRADES (services/situation/companyGrades.js; scorecard.companySeries / triageHits; layers §8.6 7):
// frozen one a company a week, graded against the company's own basket at 63 and 126 bars, stored; the triage's hit rate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { callRecords, callRowsOf, retFrom, gradeOne, gradeCalls, _setDeps } from '../../services/situation/companyGrades.js'
import { CALLS, callSummary } from '../../services/situation/grades.js'
import { companySeries, triageHits, TRIAGE_HIT_MOVE } from '../../services/situation/scorecard.js'

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`)
// 200 trading days from 2026-01-01, a line rising by `step` a day.
const dates = Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10))
const line = (step) => dates.map((_, i) => 100 * (1 + step * i))

test('callRecords: only rows with a call, one a company a week (a company in two parts once, both parts named), keyed by the week', () => {
    const scores = new Map([
        ['ind:a', [{ symbol: 'AGNC', call: 'lose', p_win: 0.1, p_lose: 0.7 }, { symbol: 'NLY', call: null, p_win: 0.3, p_lose: 0.3 }]],
        ['theme:T_x', [{ symbol: 'AGNC', call: 'lose', p_win: 0.1, p_lose: 0.7 }]],
    ])
    const r = callRecords(scores, new Map([['AGNC', 'sub_industry:40204010']]), '2026-11-27', 'run_1')
    assert.equal(r.length, 1)
    assert.deepEqual([r[0]._id, r[0].week, r[0].basket, r[0].call, r[0].parts, r[0].m3], ['2026-11-23|AGNC', '2026-11-23', 'sub_industry:40204010', 'lose', ['ind:a', 'theme:T_x'], null])
})

test('retFrom / gradeOne: from the last bar on or before the call; excess over the basket; a LOSE call\'s edge is minus the excess; null without the bars', () => {
    near(retFrom(dates, line(0.01), '2026-01-01', 10), 0.1)
    near(retFrom(dates, line(0.01), '2025-12-31', 10) ?? -1, -1, 0)   // before the first bar: null
    assert.equal(retFrom(dates, line(0.01), dates[195], 10), null, 'not 10 bars after it yet')
    const px = { dates, close: line(0.02) }, ln = { dates, levels: line(0.01) }
    const win = gradeOne({ as_of: '2026-01-01', call: 'win' }, px, ln, 63), lose = gradeOne({ as_of: '2026-01-01', call: 'lose' }, px, ln, 63)
    near(win.excess, 1.26 - 0.63)
    near(win.edge, win.excess)
    near(lose.edge, -win.excess)
    assert.equal(gradeOne({ as_of: '2026-01-01', call: 'win' }, null, ln, 63), null)
})

test('AGAINST ITSELF (Roy, 2026-12-08): a call measured on its own price — a WIN right when it rose, a LOSE when it fell; its basket beside it; an older call keeps its basket measure', () => {
    const px = { dates, close: line(0.02) }, ln = { dates, levels: line(0.01) }
    const win = gradeOne({ as_of: '2026-01-01', call: 'win', measure: 'own' }, px, ln, 63)
    const lose = gradeOne({ as_of: '2026-01-01', call: 'lose', measure: 'own' }, px, ln, 63)
    near(win.edge, win.company)
    near(lose.edge, -win.company)
    near(win.basket, 0.63)
    // A company whose basket has no line is still graded on itself.
    const alone = gradeOne({ as_of: '2026-01-01', call: 'win', measure: 'own' }, px, null, 63)
    near(alone.edge, alone.company)
    assert.deepEqual([alone.basket, alone.excess], [null, null])
    // An old call (no measure): its basket as before.
    near(gradeOne({ as_of: '2026-01-01', call: 'win' }, px, ln, 63).edge, 1.26 - 0.63)
    // New rows carry the measure.
    const [c] = callRecords(new Map([['ind:a', [{ symbol: 'AGNC', call: 'win', p_win: 0.8, p_lose: 0.1 }]]]), new Map([['AGNC', 'b']]), '2026-12-09', 'run_1')
    assert.deepEqual(callRowsOf(c).map(r => r.measure), ['own', 'own'])
})

test('callRowsOf: a frozen call is two open rows of the one call table, m3 and m6, its basket the benchmark', () => {
    const [c] = callRecords(new Map([['ind:a', [{ symbol: 'AGNC', call: 'lose', p_win: 0.1, p_lose: 0.7 }]]]), new Map([['AGNC', 'b']]), '2026-11-27', 'run_1')
    const rows = callRowsOf(c)
    assert.deepEqual(rows.map(r => [r._id, r.writer, r.horizon, r.side, r.status, r.benchmark.name, r.call_id]),
        [['company|2026-11-23|AGNC|m3', 'company', 'm3', 'short', 'open', 'b', '2026-11-23|AGNC'], ['company|2026-11-23|AGNC|m6', 'company', 'm6', 'short', 'open', 'b', '2026-11-23|AGNC']])
})

test('gradeCalls: grades what is old enough and stores it; a call whose bars rolled off is marked lost; never throws', async () => {
    const rec = (id, as_of, symbol) => ({ _id: id, week: 'w1', as_of, symbol, basket: 'b', call: 'win', p_win: 0.7, p_lose: 0.1, parts: [], head: null })
    const calls = [...callRowsOf(rec('w1|A', '2026-01-01', 'A')), ...callRowsOf(rec('w1|OLD', '2025-06-01', 'OLD'))]
    const writes = []
    const db = { collection: (n) => { assert.equal(n, CALLS); return { find: () => ({ toArray: async () => calls }), replaceOne: async (q, doc) => writes.push([q._id, doc]) } } }
    const edb = { collection: (n) => ({ find: () => ({ toArray: async () => (n === 'daily_prices_recent' ? [{ _id: 'A', dates, close: line(0.02) }, { _id: 'OLD', dates, close: line(0.02) }] : [{ _id: 'b', dates, levels: line(0.01) }]) }) }) }
    _setDeps({ db: async () => db, engineDb: async () => edb })
    const r = await gradeCalls('2026-07-20')
    assert.deepEqual([r.graded, r.lost], [2, 2], 'A at 63 and 126 bars; OLD before the bars began, at both')
    const a3 = writes.find(w => w[0] === 'company|w1|A|m3')[1], a6 = writes.find(w => w[0] === 'company|w1|A|m6')[1]
    near(a3.edge, 1.26)   // a new call: measured on its own price (2026-12-08)
    near(a3.excess, 1.26 - 0.63)
    assert.deepEqual([a3.status, a3.right, a3.graded_on], ['graded', true, '2026-07-20'])
    near(a3.benchmark.ret, 0.63)
    assert.ok(a6.edge > 0)
    assert.deepEqual([writes.find(w => w[0] === 'company|w1|OLD|m3')[1].status, writes.find(w => w[0] === 'company|w1|OLD|m3')[1].graded_on], ['lost', '2026-07-20'])
    // The one summary reads them as every writer's calls.
    const sum = callSummary(writes.map(w => w[1])).company
    assert.deepEqual([sum.n, sum.called, sum.right, sum.lost], [2, 2, 2, 2])
    _setDeps({ db: async () => { throw new Error('down') } })
    assert.deepEqual(await gradeCalls('2026-07-20'), { graded: 0, lost: 0, error: 'down' })
})

test('companySeries: one number a week (the mean edge of its calls), win and lose apart, lost counted', () => {
    // Rows of the one call table: graded at m3, open at m6.
    let n = 0
    const c = (week, call, edge) => { const id = `c${n++}`; return [{ call_id: id, week, horizon: 'm3', side: call === 'win' ? 'long' : 'short', status: 'graded', edge, ret: edge }, { call_id: id, week, horizon: 'm6', status: 'open' }] }
    const s = companySeries([...c('w1', 'win', 0.04), ...c('w1', 'lose', 0.02), ...c('w2', 'win', -0.01), ...c('w3', 'win', 0.05), { call_id: 'c9', week: 'w3', horizon: 'm3', side: 'long', status: 'lost' }])
    assert.deepEqual([s.m3.n, s.m3.calls, s.m3.lost, s.frozen], [3, 4, 1, 5])
    near(s.m3.mean, (0.03 - 0.01 + 0.05) / 3)
    assert.equal(s.m3.win.n, 3)
    assert.equal(s.m3.lose.n, 1)
    assert.equal(s.m6.n, 0)
})

test('triageHits: a single-company part hits when a question moved 15+ points from its first odds or was answered; triage passes beside big events', () => {
    const q = (part, p, first, status = 'live') => ({ part, status, options: [{ key: 'yes', p }, { key: 'no', p: 1 - p }], first_p: { yes: first, no: 1 - first } })
    const parts = [{ key: 'co:A', kind: 'co', source: 'surprise' }, { key: 'co:B', kind: 'co', source: 'surprise' }, { key: 'co:C', kind: 'co', source: 'big' }, { key: 'ind:x', kind: 'ind', source: 'call' }]
    const cn = [q('co:A', 0.5 + TRIAGE_HIT_MOVE, 0.5), q('co:B', 0.55, 0.5), q('co:C', 1, 0.4, 'resolved'), q('ind:x', 1, 0, 'resolved')]
    const r = triageHits(parts, cn, 8)
    assert.deepEqual(r, { passed: 8, surprise: { parts: 2, hits: 1, rate: 0.5 }, big: { parts: 1, hits: 1, rate: 1 } })
})
