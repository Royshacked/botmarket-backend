import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { tradeWakes, barWake, questionWake, eventWake, movedEv, restsOnIds, proteusTick, dailyUsd, _reset, RUNS_PER_TICK, MAX_USD_DAY } from '../../services/proteus/layer.js'

// Proteus's wakes (docs/design/proteus-setup-layer.md §7 step 5).

const T = (symbol, id, verdicts = ['buy'], ends_on = '2027-12-31') => ({ symbol, id, horizons: verdicts.map((v, i) => ({ key: `h${i + 1}`, verdict: v, ends_on })) })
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
        [{ symbol: 'B', trade_id: 't2' }, { symbol: 'C', trade_id: 'old' }, { symbol: 'D', trade_id: 'old' }, { symbol: 'Z', trade_id: 'gone' }])
    assert.deepEqual(r.wakes.map(w => `${w.symbol} ${w.detail} ${w.trade_id}`), ['A a new trade t1', 'C the trade was revised t3'])
    assert.deepEqual(r.retire, ['D', 'Z'], 'a name with no live trade at all retires too')
})

test('bar wakes: due (its day came), died (all over), expired (all unfilled), nothing while a fill is open', () => {
    assert.equal(barWake(doc([sc()]), rows(flat(100, 3))), null, 'armed from the start: nothing came due')
    const due = barWake(doc([sc({ when: { kind: 'date', on: '2026-12-08', why: 'after the report' } })]), rows(flat(100, 2)))
    assert.equal(due.kind, 'due')
    assert.equal(barWake(doc([sc({ when: { kind: 'date', on: '2026-12-08', why: 'x' } })]), rows(flat(100, 3))).kind, 'due', 'a pass that missed the evening still wakes it')
    assert.equal(barWake(doc([sc({ when: { kind: 'date', on: '2026-12-08', why: 'x' } })]), rows(flat(100, 3)), new Set(['h1:A'])), null, 'once per doc and scenario')
    assert.equal(due.due, 'h1:A')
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
            find: (q) => ({ toArray: async () => rowsLog.filter(r => (q.doc_id ? (q.trigger?.$in ? q.trigger.$in.includes(r.trigger) : r.trigger === q.trigger) && q.doc_id.$in.includes(r.doc_id) : typeof q.day === 'string' ? r.day === q.day : r.day >= q.day.$gte)) }),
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
    await proteusTick(early.d)   // the first tick after a restart reads them (the test below)
    reads = 0
    assert.equal((await proteusTick(early.d)).ran.length, 0)
    assert.equal(reads, 0, 'not again before the close')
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

test('a trade revised again the same day is run again; the bar wakes once a day', async () => {
    const x = deps({ trades: [T('A', 't1')] })
    assert.equal((await proteusTick(x.d)).ran.length, 1)
    assert.equal((await proteusTick(x.d)).ran.length, 0, 'the same trade: not again today')
    x.d.trades = async () => [T('A', 't2')]
    assert.deepEqual((await proteusTick(x.d)).ran.map(r => r.symbol), ['A'], 'a new trade id: its own run')
})

test('backoff: a trade whose runs failed MAX_FAILS times in a week is left', async () => {
    const x = deps({ trades: [T('A', 't1')], run: async () => ({ ok: false, reason: 'every hand-in was refused', cost_usd: 0.004 }) })
    for (const d of ['2026-12-03', '2026-12-04', '2026-12-05']) x.db.rowsLog.push({ symbol: 'A', key: 'A|trade|t1', trade_id: 't1', day: d, ok: false })
    const r = await proteusTick(x.d)
    assert.equal(r.ran.length, 0)
    assert.deepEqual(r.held, ['A'])
})

test('a failure no retry cures (too few daily bars) holds the trade after ONE run; a new trade id runs again', async () => {
    const x = deps({ trades: [T('A', 't1')] })
    x.db.rowsLog.push({ symbol: 'A', key: 'A|trade|t1', trade_id: 't1', day: '2026-12-05', ok: false, reason: 'too few daily bars (128)' })
    const r = await proteusTick(x.d)
    assert.equal(r.ran.length, 0)
    assert.deepEqual(r.held, ['A'])
    x.d.trades = async () => [T('A', 't2')]
    assert.deepEqual((await proteusTick(x.d)).ran.map(y => y.symbol), ['A'], 'a revised trade is tried again')
})

test('a trade whose BUY / SELL horizons have all ended retires its setups', () => {
    const r = tradeWakes([T('A', 't1', ['buy'], '2026-12-01'), T('B', 't2', ['buy'], '2027-01-31')], [{ symbol: 'A', trade_id: 't1' }, { symbol: 'B', trade_id: 't2' }], '2026-12-07')
    assert.deepEqual(r.retire, ['A'])
    assert.deepEqual(r.wakes, [])
})

test('the bar pass reads from the OLDEST horizon\'s close: a carried fill is seen, not taken as expired', async () => {
    const carried = { key: 'h1', setup: true, side: 'long', ends_on: '2027-03-31', as_of: '2026-11-20', carried: true,
        scenarios: [sc({ id: 'A', entry: { kind: 'limit', price: 95 }, valid_until: '2026-12-01' })] }
    const d = doc([], { id: 'd2', as_of: '2026-12-04', horizons: [carried] })
    let from = null
    const bars = async (s, f) => {
        from = f
        return rows([[100, 101, 94, 96], ...flat(100, 15)], '2026-11-23').map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 }))
    }
    const x = deps({ trades: [T('ACME', 't1')], setups: [d], bars, hour: 23 })
    const r = await proteusTick(x.d)
    assert.equal(new Date(from).toISOString().slice(0, 10), '2026-11-15')
    assert.deepEqual(r.ran, [], 'filled on the 23rd and open: nothing wakes')
})

test('a due wake runs once per doc and scenario — the log remembers it', async () => {
    const d = doc([sc({ when: { kind: 'date', on: '2026-12-08', why: 'x' } })], { id: 'd1' })
    const bars = async () => rows(flat(100, 4)).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 }))
    const x = deps({ trades: [T('ACME', 't1')], setups: [d], bars, hour: 23, run: async () => ({ ok: false, reason: 'every hand-in was refused', cost_usd: 0.003 }) })
    assert.deepEqual((await proteusTick(x.d)).ran.map(r => r.kind), ['due'])
    assert.equal(x.db.rowsLog[0].doc_id, 'd1')
    _reset()
    x.d.now = () => new Date('2026-12-08T23:00:00Z')
    assert.deepEqual((await proteusTick(x.d)).ran, [], 'the next evening: already run for this doc')
})

test('backoff resets after a good run', async () => {
    const x = deps({ trades: [T('A', 't1')] })
    const row = (day, at, ok) => ({ symbol: 'A', key: 'A|trade|t1', trade_id: 't1', day, at, ok })
    x.db.rowsLog.push(row('2026-12-02', '2026-12-02T10:00:00Z', false), row('2026-12-03', '2026-12-03T10:00:00Z', false), row('2026-12-04', '2026-12-04T10:00:00Z', true), row('2026-12-05', '2026-12-05T10:00:00Z', false), row('2026-12-06', '2026-12-06T10:00:00Z', false))
    const r = await proteusTick(x.d)
    assert.deepEqual(r.held, [])
    assert.equal(r.ran.length, 1)
})

// ─── state-chain.md §11.3 step 4: what a plan RESTS ON wakes him ───
// His question (the setup's, on the doc): a reaction on a day the rows have not reached, tied to the house's EPS question.
const QS = [{ id: 'q1', key: 'proteus|ACME|reaction|2027-01-21', kind: 'reaction', text: 'how the report lands', on: '2027-01-21', by: '2027-01-29',
    answers: [{ id: 'up', odds: 0.6 }, { id: 'within', odds: 0.3 }, { id: 'down', odds: 0.1 }], of: [{ node_id: 'n_eps', option: 'beats', answer: 'up', direction: 'raises', strength: 'large', p0: 0.5 }] }]
const rested = (over = {}) => sc({ targets: [{ price: 110, rr: 3 }], odds: { fill: 0.5, target_first: 0.5, stop_first: 0.4 }, ev: 1.1, rests_on: { question: 'q1', answer: 'up' }, ...over })
const qdoc = (s = [rested()], qs = QS) => doc(s, { id: 'd1', questions: qs })
const eps = (beats = 0.5, status = 'live', option = null) => ({ node_id: 'n_eps', status, question: 'What EPS?', resolved: option ? { option } : null, options: [{ key: 'beats', label: 'beats', p: beats }, { key: 'misses', label: 'misses', p: 1 - beats }] })

test('movedEv: target_first scales by the answer\'s odds now ÷ then; what it loses goes to the stop; the time exit\'s share kept', () => {
    const m = movedEv(rested(), 0.6, 0.3)
    assert.equal(m.target_first, 0.25)
    assert.equal(m.stop_first, 0.65)
    assert.equal(m.ev, 0.1)
    assert.equal(movedEv(rested(), 0.6, 0.9).target_first, 0.75)
    assert.equal(movedEv(rested(), 0.3, 0.9).target_first, 0.9, 'never past target + stop together')
    assert.equal(movedEv(rested(), 0, 0.5), null)
    assert.deepEqual(restsOnIds(qdoc()), ['n_eps'], "the doc rests on the house's questions his hang off")
})

test('question wakes: his question answered (code, on the bars), or the house\'s it hangs off; the EV under +0.2R on odds moved through his tie; once each', () => {
    const r = rows(flat(100, 2))
    assert.equal(questionWake(qdoc(), r, new Map([['n_eps', eps(0.5)]])), null, 'nothing moved, nothing answered')
    // His own: a calm question due 2026-12-07, answered "no" on the closes.
    const calm = [{ id: 'q1', key: 'k_calm', kind: 'calm', text: 'calm by Monday', by: '2026-12-07', answers: [{ id: 'yes', odds: 0.7 }, { id: 'no', odds: 0.3 }] }]
    const mine = questionWake(qdoc([rested({ rests_on: { question: 'q1', answer: 'yes' } })], calm), r, new Map())
    assert.equal(mine.kind, 'resolved')
    assert.equal(mine.due, 'resolved:k_calm')
    assert.match(mine.detail, /h1 A rests on your "calm by Monday" — answered: no — not yes, the answer it rests on/)
    const above = questionWake(qdoc(), r, new Map([['n_eps', eps(0, 'resolved', 'misses')]]))
    assert.equal(above.due, 'resolved:n_eps')
    assert.match(above.detail, /hangs off the house's "What EPS\?" — answered: misses/)
    assert.equal(questionWake(qdoc(), r, new Map([['n_eps', eps(0, 'resolved', 'misses')]]), new Set(['resolved:n_eps'])), null, 'once')
    // Moved: beats 50% → 5%, large (0.35): up 0.6 − 0.35 × 0.45 ÷ 0.5 = 0.285 → the EV 0.05R.
    const moved = questionWake(qdoc(), r, new Map([['n_eps', eps(0.05)]]))
    assert.equal(moved.kind, 'odds_moved')
    assert.equal(moved.due, 'ev:h1:A')
    assert.match(moved.detail, /→ up, now \d+% through the house's questions it hangs off \(60% when you drew it\): on those odds its expected value is 0\.05R \(was 1\.1R\) — under \+0\.2R/)
    assert.equal(questionWake(qdoc(), r, new Map([['n_eps', eps(0.4)]])), null, 'moved, still over the floor')
    assert.equal(questionWake(qdoc(), r, new Map([['n_eps', eps(0.05)]]), new Set(['ev:h1:A'])), null, 'once')
    assert.equal(questionWake(qdoc(), r, new Map()), null, 'the house question gone: his tie moves nothing')
})

test('question wakes: a filled plan runs to its exits; a plan resting on nothing wakes nothing', () => {
    const filled = qdoc([rested({ entry: { kind: 'now', price: 100 } })])
    assert.equal(questionWake(filled, rows(flat(100, 2)), new Map([['n_eps', eps(0, 'resolved', 'misses')]])), null)
    assert.equal(questionWake(qdoc([sc()]), rows(flat(100, 2)), new Map([['n_eps', eps(0.05)]])), null)
})

test('the tick: a question wake runs once a doc after the close, logged with its key', async () => {
    const x = deps({ trades: [T('ACME', 't1')], setups: [qdoc()], hour: 23, bars: async () => rows(flat(100, 2)).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })) })
    x.d.nodes = async () => new Map([['n_eps', eps(0, 'resolved', 'misses')]])
    x.d.grade = async () => null
    const r = await proteusTick(x.d)
    assert.deepEqual(r.ran.map(w => `${w.symbol} ${w.kind}`), ['ACME resolved'])
    assert.equal(x.db.rowsLog[0].due, 'resolved:n_eps')
    _reset()
    x.d.now = () => new Date('2026-12-08T23:00:00Z')
    assert.deepEqual((await proteusTick(x.d)).ran, [], 'the next evening: already run for this doc')
})

test("eventWake: a known event of the trade's inside his horizons with no reaction of his wakes him; reacted, past his horizons, gone or run — nothing", () => {
    const trade = { events: [{ question: 'q_fda', what: 'the FDA decision', kind: 'fda', on: '2027-01-15' }] }
    const nodes = new Map([['q_fda', { node_id: 'q_fda', status: 'live' }]])
    const d = doc([sc()], { id: 'd1', questions: [] })
    const w = eventWake(d, trade, nodes, new Set(), '2026-12-07')
    assert.deepEqual([w.kind, w.due], ['event_unasked', 'event:q_fda'])
    assert.match(w.detail, /"the FDA decision" \(on 2027-01-15\) falls inside your horizons with no reaction question of yours/)
    assert.equal(eventWake({ ...d, questions: [{ id: 'q1', event: 'q_fda' }] }, trade, nodes, new Set(), '2026-12-07'), null, 'reacted')
    assert.equal(eventWake(d, { events: [{ ...trade.events[0], on: '2027-06-01' }] }, nodes, new Set(), '2026-12-07'), null, 'past his horizons')
    assert.equal(eventWake(d, trade, new Map(), new Set(), '2026-12-07'), null, 'its question gone')
    assert.equal(eventWake(d, trade, nodes, new Set(['event:q_fda']), '2026-12-07'), null, 'once')
})

test('the tick: an event wake runs, logged with its key', async () => {
    const trade = { ...T('ACME', 't1'), events: [{ question: 'q_fda', what: 'the FDA decision', kind: 'fda', on: '2027-01-15' }] }
    const x = deps({ trades: [trade], setups: [doc([sc()], { id: 'd1', questions: [] })], hour: 23, bars: async () => rows(flat(100, 2)).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })) })
    x.d.nodes = async () => new Map([['q_fda', { node_id: 'q_fda', status: 'live' }]])
    x.d.grade = async () => null
    const r = await proteusTick(x.d)
    assert.deepEqual(r.ran.map(w => `${w.symbol} ${w.kind}`), ['ACME event_unasked'])
    assert.equal(x.db.rowsLog[0].due, 'event:q_fda')
})

// Review 2026-12-08: the wakes lived in memory; a restart before the evening lost them, the queue read 0, and Today ran
// on setups never redrawn.
test('after a restart the first tick reads the bar wakes, before the close too; the evening read still comes; grades only after the close', async () => {
    const setups = [doc([sc({ valid_until: '2026-12-08' })], { symbol: 'ACME', trade_id: 't1' })]
    let reads = 0, grades = 0
    const bars = async () => { reads++; return rows(flat(100, 4)).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })) }
    const grade = async () => { grades++; return { ok: true } }
    const morning = deps({ trades: [T('ACME', 't1')], setups, bars, hour: 9 })
    morning.d.grade = grade
    const r = await proteusTick(morning.d)
    assert.equal(reads, 1, 'read on the first tick')
    assert.deepEqual(morning.runs, ['ACME expired'], 'the owed redraw runs')
    assert.equal(r.pending, 0)
    assert.equal(grades, 0, 'no grades before the close')
    await proteusTick(morning.d)
    assert.equal(reads, 1, 'once')
    const evening = deps({ trades: [T('ACME', 't1')], setups, bars, hour: 23 })
    evening.d.grade = grade
    await proteusTick(evening.d)
    assert.equal(reads, 2, 'the evening read')
    assert.equal(grades, 1)
})

test('tradeWakes: a user\'s ask his doc does not answer yet wakes the name (flow C); answered — no wake', async () => {
    const { tradeWakes: tw } = await import('../../services/proteus/layer.js')
    const t = { symbol: 'ACME', id: 't1', horizons: [{ key: 'h1', verdict: 'buy', ends_on: '2099-01-01' }, { key: 'h2', verdict: 'hold', ends_on: '2099-06-01' }], asked: [{ key: 'h2', side: 'long', ends_on: '2099-06-01' }] }
    const owed = tw([t], [{ symbol: 'ACME', trade_id: 't1', horizons: [{ key: 'h1', side: 'long' }] }], '2026-12-13')
    assert.deepEqual(owed.wakes.map(w => [w.kind, w.detail]), [['asked', 'a user asked for h2 on the long side']])
    assert.equal(tw([t], [{ symbol: 'ACME', trade_id: 't1', horizons: [{ key: 'h1', side: 'long' }, { key: 'h2', side: 'long', setup: false }] }], '2026-12-13').wakes.length, 0, 'answered, even with no setup')
    const moved = { ...t, asked: [{ key: 'h2', side: 'long', ends_on: '2098-01-01' }] }
    assert.equal(tw([moved], [{ symbol: 'ACME', trade_id: 't1', horizons: [{ key: 'h1', side: 'long' }] }], '2026-12-13').wakes.length, 0, 'an ask on another horizon that had this key is not this one')
})
