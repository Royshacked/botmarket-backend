import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { tradeWakes, barWake, proteusTick, dailyUsd, _reset, RUNS_PER_TICK, MAX_USD_DAY } from '../../services/proteus/layer.js'

// Proteus's wakes (docs/design/proteus-setup-layer.md §7 step 5).

const T = (symbol, id, verdicts = ['buy']) => ({ symbol, id, horizons: verdicts.map((v, i) => ({ key: `h${i + 1}`, verdict: v })) })
const sc = (over = {}) => ({ id: 'A', entry: { kind: 'limit', price: 95 }, stop: { price: 90, chart: 'day' }, targets: [{ price: 110 }], when: { kind: 'now' }, valid_until: '2027-03-31', ...over })
const doc = (scenarios, over = {}) => ({ symbol: 'ACME', trade_id: 't1', as_of: '2026-12-04', horizons: [{ key: 'h1', setup: true, side: 'long', ends_on: '2027-03-31', scenarios }], ...over })
function rows(bars, start = '2026-12-07') {
    const out = []
    let t = Date.parse(`${start}T12:00:00Z`)
    for (const [o, h, l, c] of bars) {
        while ([0, 6].includes(new Date(t).getUTCDay())) t += 86400000
        out.push({ date: new Date(t).toISOString().slice(0, 10), open: o, high: h, low: l, close: c })
        t += 86400000
    }
    return out
}
const flat = (p, n) => Array.from({ length: n }, () => [p, p + 1, p - 1, p])

test('trade wakes: no setups or setups on another trade wake him; a trade with no BUY / SELL retires its setups', () => {
    const r = tradeWakes([T('A', 't1'), T('B', 't2'), T('C', 't3'), T('D', 't4', ['hold']), T('E', 't5', ['hold'])],
        [{ symbol: 'B', trade_id: 't2' }, { symbol: 'C', trade_id: 'old' }, { symbol: 'D', trade_id: 'old' }])
    assert.deepEqual(r.wakes.map(w => `${w.symbol} ${w.detail}`), ['A a new trade', 'C the trade was revised'])
    assert.deepEqual(r.retire, ['D'])
})

test('bar wakes: due (its day came), died (all over), expired (all unfilled), nothing while a fill is open', () => {
    assert.equal(barWake(doc([sc()]), rows(flat(100, 3))), null, 'armed from the start: nothing came due')
    const due = barWake(doc([sc({ when: { kind: 'date', on: '2026-12-08', why: 'after the report' } })]), rows(flat(100, 3)))
    assert.equal(due.kind, 'due')
    assert.match(due.detail, /h1 A: its day 2026-12-08 came/)
    const died = barWake(doc([sc()]), rows([...flat(100, 1), [104, 111, 103, 108]]))
    assert.equal(died.kind, 'died')
    assert.match(died.detail, /A died \(ran\)/)
    assert.equal(barWake(doc([sc({ valid_until: '2026-12-08' })]), rows(flat(100, 4))).kind, 'expired')
    assert.equal(barWake(doc([sc({ entry: { kind: 'now', price: 100 } })]), rows(flat(100, 4))), null, 'an open paper trade runs to its exits')
    const stopped = barWake(doc([sc({ entry: { kind: 'now', price: 100 } })]), rows([...flat(100, 1), [92, 93, 88, 89]]))
    assert.match(stopped.detail, /A closed \(stop, -1R\)/)
    assert.equal(barWake(doc([sc({ when: { kind: 'date', on: '2026-12-08', why: 'x' } }), sc({ id: 'B', entry: { kind: 'now', price: 100 } })]), rows(flat(100, 3))), null, 'a horizon with an open fill wakes nothing')
})

function fakeDb() {
    const rowsLog = []
    return {
        rowsLog,
        collection: () => ({
            find: (q) => ({ toArray: async () => rowsLog.filter(r => r.day === q.day) }),
            insertOne: async (r) => { rowsLog.push(r) },
        }),
    }
}
function deps({ trades = [], setups = [], hour = 15, run, bars = async () => [], on = true } = {}) {
    const db = fakeDb(), retired = [], runs = []
    return {
        db, retired, runs,
        d: {
            on: async () => on, db: async () => db, trades: async () => trades, setups: async () => setups,
            retire: async (s) => { retired.push(s) }, bars, pause: null,
            run: run ?? (async (s, o) => { runs.push(`${s} ${o.trigger.kind}`); return { ok: true, setups: { id: `x_${s}` }, cost_usd: 0.005 } }),
            now: () => new Date(`2026-12-07T${String(hour).padStart(2, '0')}:00:00Z`),
        },
    }
}

beforeEach(() => { _reset(); delete process.env.PROTEUS_DAILY_USD })
afterEach(() => { delete process.env.PROTEUS_DAILY_USD })

test('the tick: trade wakes run, logged; one run a name a day; at most RUNS_PER_TICK a tick', async () => {
    const trades = Array.from({ length: RUNS_PER_TICK + 2 }, (_, i) => T(`N${i}`, `t${i}`))
    const x = deps({ trades })
    const r = await proteusTick(x.d)
    assert.equal(r.ran.length, RUNS_PER_TICK)
    assert.equal(r.pending, 2)
    assert.equal(x.db.rowsLog.length, RUNS_PER_TICK)
    assert.equal(x.db.rowsLog[0].trigger, 'trade')
    const r2 = await proteusTick(x.d)
    assert.deepEqual(r2.ran.map(z => z.symbol), [`N${RUNS_PER_TICK}`, `N${RUNS_PER_TICK + 1}`], 'the names run today are not run again')
})

test('the ceiling: past the day\'s spend the rest wait; "0" runs nothing; not the company layer\'s process → off', async () => {
    process.env.PROTEUS_DAILY_USD = '0.01'
    const x = deps({ trades: [T('A', '1'), T('B', '2'), T('C', '3')] })
    const r = await proteusTick(x.d)
    assert.equal(r.ran.length, 2)
    assert.match(r.waiting_on, /ceiling \(\$0\.01\)/)
    process.env.PROTEUS_DAILY_USD = '0'
    assert.equal((await proteusTick(deps({ trades: [T('A', '1')] }).d)).off, true)
    delete process.env.PROTEUS_DAILY_USD
    assert.equal(dailyUsd(), MAX_USD_DAY)
    assert.equal((await proteusTick(deps({ trades: [T('A', '1')], on: false }).d)).off, true)
})

test('the bars are read once a day after the close; their wakes wait until run', async () => {
    const setups = [doc([sc({ valid_until: '2026-12-08' })], { symbol: 'ACME', trade_id: 't1' })]
    let reads = 0
    const bars = async () => { reads++; return rows(flat(100, 4)).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })) }
    const early = deps({ trades: [T('ACME', 't1')], setups, bars, hour: 15 })
    assert.equal((await proteusTick(early.d)).ran.length, 0)
    assert.equal(reads, 0)
    const late = deps({ trades: [T('ACME', 't1')], setups, bars, hour: 23 })
    const r = await proteusTick(late.d)
    assert.deepEqual(late.runs, ['ACME expired'])
    assert.equal(r.ran[0].kind, 'expired')
    await proteusTick(late.d)
    assert.equal(reads, 1, 'once a day')
})

test('a trade without a BUY / SELL retires its setups — no run', async () => {
    const x = deps({ trades: [T('ACME', 't9', ['hold'])], setups: [doc([sc()])] })
    const r = await proteusTick(x.d)
    assert.deepEqual(x.retired, ['ACME'])
    assert.deepEqual(r.retired, ['ACME'])
    assert.equal(x.runs.length, 0)
})
