import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { weekOf, readable, dueRows, nameText, normalizeReads, runTiming, readsFor, _reset, COLLECTION, HISTORY, BATCH, BATCHES_PER_RUN, RETRY_MS,
    networkGate, gateRead, gradeRead, gradeReads, timingRecord, dayBars, proteusLine, SYSTEM, GRADE_DAYS }
    from '../../services/bookTiming.service.js'
import { timingOf } from '../../services/houseBook.service.js'

// THE TIMING READ on the Swing / Long term lists — the trader's since 2026-11-28 (forecast-view.md §6 2; Roy: the network's
// odds on the company and its industry and Prometheus's read decide now or wait, with Proteus's chart read beside them),
// Argus's before (2026-11-02: "Ask Argus" made automatic, re-read weekly). Graded.

const MON = Date.parse('2026-11-02T15:00:00Z')                 // a Monday, 10:00 ET
const row = (symbol, extra = {}) => ({ symbol, rating: 'buy', list: 'on', state: 'live', set_at: '2026-10-20T00:00:00Z',
    target: 120, upside_pct: 20, target_date: '2027-04-20', price: 100, origin: { source: 'pythia', why: 'the leader' }, ...extra })
const w = (call, p_win = 0.65) => ({ p_win, p_lose: 0.1, call })
const view = (symbol, { company = null, industries = [] } = {}) => ({ symbol, as_of: '2026-11-01', company, industries, themes: [] })
const WIN = (s) => view(s, { industries: [{ level: 'sub_industry', code: 'X', name: 'Semis', near: w('win'), far: w(null, 0.5) }] })

beforeEach(() => _reset())

test('the week is its ET Monday — a Sunday belongs to the week before, Monday starts a new one', () => {
    assert.equal(weekOf(MON), '2026-11-02')
    assert.equal(weekOf(Date.parse('2026-11-08T20:00:00Z')), '2026-11-02', 'Sunday')
    assert.equal(weekOf(Date.parse('2026-11-03T03:00:00Z')), '2026-11-02', 'Monday 22:00 ET is still Monday')
    assert.equal(weekOf(Date.parse('2026-11-09T05:00:00Z')), '2026-11-09', 'Monday 00:00 ET')
})

test('read: the buys on a list, live — not a desk name, a name that left, a hold, a hit', () => {
    const book = { swing: [row('A'), row('B', { list: null }), row('C', { list: 'left' }), row('D', { rating: 'hold' })],
        long_term: [row('E', { rating: 'strong_buy' }), row('F', { state: 'hit' })] }
    assert.deepEqual(readable(book).map(r => `${r.symbol}:${r.book}`), ['A:swing', 'E:long_term'])
    assert.deepEqual(readable(null), [])
    // A name a BUY on both lists (his trade's swing and long-term horizons): read ONCE, on the nearer list (CR 2026-12-04 —
    // the current read is kept by symbol, and two reads of it overwrote each other).
    const both = { swing: [row('A')], long_term: [row('A', { rating: 'strong_buy' }), row('E', { rating: 'strong_buy' })] }
    assert.deepEqual(readable(both).map(r => `${r.symbol}:${r.book}`), ['A:swing', 'E:long_term'])
})

test('due: no read, last week\'s, or a target re-set since — not this week\'s on the same target', () => {
    const stored = new Map([
        ['B', { week: '2026-10-26', set_at: '2026-10-20T00:00:00Z' }],
        ['C', { week: '2026-11-02', set_at: '2026-10-01T00:00:00Z' }],
        ['D', { week: '2026-11-02', set_at: '2026-10-20T00:00:00Z' }],
    ])
    assert.deepEqual(dueRows(['A', 'B', 'C', 'D'].map(s => row(s)), stored, '2026-11-02').map(r => r.symbol), ['A', 'B', 'C'])
})

test('the network\'s gate: the company\'s own call first, else the nearest industry with a call, on the book\'s window; other themes are not read', () => {
    assert.deepEqual(networkGate(WIN('A'), 'swing'), { state: 'win', on: 'industry', name: 'Semis', p_win: 0.65, p_lose: 0.1 })
    assert.deepEqual(networkGate(WIN('A'), 'long_term'), { state: 'none', on: 'industry', name: 'Semis', p_win: 0.5, p_lose: 0.1 })
    const own = view('A', { company: { near: w('lose', 0.2), far: null }, industries: [{ name: 'Semis', near: w('win'), far: null }] })
    assert.equal(networkGate(own, 'swing').state, 'lose', 'the company\'s own call before its industry\'s')
    const deeper = view('A', { industries: [{ name: 'Sub', near: w(null, 0.55), far: null }, { name: 'Group', near: w('win', 0.7), far: null }] })
    assert.deepEqual(networkGate(deeper, 'swing'), { state: 'win', on: 'industry', name: 'Group', p_win: 0.7, p_lose: 0.1 })
    const themeOnly = { ...view('A'), themes: [{ code: 'T_q', name: 'Quantum (theme)', near: w('win'), far: null }] }
    const none = { state: 'none', on: null, name: null, p_win: null, p_lose: null }
    assert.deepEqual(networkGate(themeOnly, 'swing'), none, 'a theme that did not send the name')
    assert.deepEqual(networkGate(null, 'swing'), none)
})

test('the network\'s gate: a name the network sent on a THEME\'s call reads that theme, after its own call and before its industry (Roy, 2026-11-28)', () => {
    const sent = { source: 'network', kind: 'theme', code: 'T_q', subject: 'Quantum' }
    const v = { ...view('QBTS', { industries: [{ name: 'Hardware', near: w('lose', 0.1), far: null }] }), themes: [{ code: 'T_q', name: 'Quantum (theme)', near: w('win', 0.7), far: null }] }
    assert.deepEqual(networkGate(v, 'swing', sent), { state: 'win', on: 'theme', name: 'Quantum', p_win: 0.7, p_lose: 0.1 })
    assert.equal(networkGate(v, 'swing').state, 'lose', 'without the origin: the industry decides')
    assert.equal(networkGate(v, 'swing', { ...sent, code: 'T_other' }).state, 'lose', 'another theme sent it')
    assert.equal(networkGate(v, 'swing', { source: 'pythia', kind: 'theme', code: 'T_q' }).state, 'lose', 'only the network\'s own sends')
    const cool = { ...v, themes: [{ code: 'T_q', name: 'Quantum (theme)', near: w(null, 0.45), far: null }], industries: [] }
    assert.match(gateRead(networkGate(cool, 'swing', sent), 'swing').wait_for, /^the situation network to call the theme Quantum to win \(near, 0–6 months; 45% to win, 10% to lose now; a call at 60%\)$/)
})

test('gateRead: against, or wait for the odds with both odds now and the mark — no model', () => {
    assert.match(gateRead({ state: 'lose', on: 'industry', name: 'Banks' }, 'swing').why, /calls its industry Banks to lose \(near, 0–6 months\)/)
    assert.equal(gateRead({ state: 'lose', on: 'company', name: 'X' }, 'swing').verdict, 'against')
    const wo = gateRead({ state: 'none', on: 'industry', name: 'Semis', p_win: 0.52, p_lose: 0.2 }, 'long_term')
    assert.deepEqual([wo.verdict, wo.wait_for], ['wait_odds', 'the situation network to call its industry Semis to win (far, 6–24 months; 52% to win, 20% to lose now; a call at 60%)'])
    // Nothing moves it: both near zero, said as such rather than "0% to win" alone.
    assert.match(gateRead({ state: 'none', on: 'industry', name: 'Power', p_win: 0, p_lose: 0 }, 'swing').wait_for, /0% to win, 0% to lose now/)
    assert.match(gateRead({ state: 'none' }, 'swing').wait_for, /no score on it yet/)
})

test('a name as the trader reads it: the thesis, what breaks it, the network, Proteus, the chart and its levels in dollars, the report', () => {
    const t = nameText({ ...row('ABC', { name: 'Alpha' }), book: 'swing' }, { thesis: 'The leader in its niche, taking share.', kill_criteria: ['margins fall below 20%'] },
        { close: 50, sma20: 48, sma50: 45, low20: 46, high20: 51, low52w: 30, high52w: 52, atr_pct: 2.5, ret5: 3, ret20: 8, rs5: 1, rs20: 4, vol5_vs_50: 1.4, next_earnings: '2026-11-06' },
        { network: 'The situation network (2026-11-01) — near: calls Semis to win (65%).', proteus: 'Bottom line: Leans up.' })
    for (const bit of ['ABC (Alpha) — SWING', 'the analyst buy', 'target 120.00 by 2027-04-20', '+20.0% from here', 'thesis: The leader in its niche, taking share.',
        'wrong if: margins fall below 20%', '| the network: The situation network', '| how it moves (measured, its own σ): Bottom line: Leans up.',
        'trend over 20d · over 50d', '50d avg 45.00', '20d range 46.00–51.00', 'ATR 2.5%', 'next report 2026-11-06']) {
        assert.ok(t.includes(bit), `missing "${bit}" in ${t}`)
    }
    assert.ok(nameText({ ...row('X'), book: 'long_term' }, null, null).includes('levels: no chart today'))
    // A report already out (the stats lag it) is not shown — a name was told to wait for a past date once.
    const stats = { close: 50, next_earnings: '2026-10-30' }
    assert.ok(!nameText({ ...row('X'), book: 'swing' }, null, stats, { today: '2026-11-02' }).includes('next report'))
    assert.ok(nameText({ ...row('X'), book: 'swing' }, null, { ...stats, next_earnings: '2026-11-02' }, { today: '2026-11-02' }).includes('next report 2026-11-02'), 'today still ahead')
    assert.match(SYSTEM, /^You are the trader/)
    assert.match(SYSTEM, /"wait_price"/)
    assert.equal(proteusLine(null, 'swing'), null)
})

test('the reply is held to the names asked: now or wait; a wait names a price under the close', () => {
    const closes = new Map([['ABC', 50], ['DEF', 45], ['GHI', 45], ['MNO', 45]])
    const reads = normalizeReads({ reads: [
        { symbol: 'abc', verdict: 'NOW', wait_for: 'ignored', wait_price: 40, wrong_if: 'loses 45', why: 'a base' },
        { symbol: 'DEF', verdict: 'wait', wait_price: 41.2, wait_for: 'a pullback to 41.20', wrong_if: 'runs past 50', why: 'stretched' },
        { symbol: 'GHI', verdict: 'wait', wait_for: 'a pullback' },
        { symbol: 'MNO', verdict: 'wait', wait_price: 47, wait_for: 'over the close' },
        { symbol: 'ZZZ', verdict: 'now' },
        { symbol: 'JKL', verdict: 'maybe' },
        { symbol: 'ABC', verdict: 'wait', wait_price: 1, wait_for: 'a repeat' },
    ] }, ['ABC', 'DEF', 'GHI', 'JKL', 'MNO'], closes)
    assert.deepEqual([...reads.keys()], ['ABC', 'DEF'], 'no price, or one over the close, is not a wait the grade can use')
    assert.deepEqual(reads.get('ABC'), { verdict: 'now', wait_for: null, wait_price: null, wrong_if: 'loses 45', why: 'a base' })
    assert.deepEqual([reads.get('DEF').wait_for, reads.get('DEF').wait_price], ['a pullback to 41.20', 41.2])
    // It reads after "Wait — for": a sentence's capital is lowered, a ticker's case kept; no words → the price in words.
    const cased = normalizeReads({ reads: [{ symbol: 'A', verdict: 'wait', wait_price: 9, wait_for: 'A pullback to 9' }, { symbol: 'B', verdict: 'wait', wait_price: 9, wait_for: 'SPY to hold 500' }, { symbol: 'C', verdict: 'wait', wait_price: 9 }] }, ['A', 'B', 'C'])
    assert.deepEqual([cased.get('A').wait_for, cased.get('B').wait_for, cased.get('C').wait_for], ['a pullback to 9', 'SPY to hold 500', 'a pullback to 9.00'])
    assert.equal(normalizeReads(null, ['A']).size, 0)
})

function harness({ rows, reply, now = MON, chartless = [], views = null } = {}) {
    const { db, rows: memRows } = memDb()
    // Last night's chart for every name but the chartless ones, and SPY's.
    memRows('daily_screener_stats').push(...rows.filter(r => !chartless.includes(r.symbol)).map(r => ({ symbol: r.symbol, day: '2026-10-30', close: 100, sma20: 95, sma50: 90 })),
        { symbol: 'SPY', day: '2026-10-30', close: 500 })
    const sent = [], booked = []
    let clock = now
    const deps = {
        db: async () => db,
        book: async () => ({ swing: rows, long_term: [] }),
        enabled: () => true,
        send: async (args) => { sent.push(args); args.onUsage?.({ input_tokens: 10, output_tokens: 5 }); return typeof reply === 'function' ? reply(args) : reply },
        model: async () => 'house-model',
        costOf: () => 0.01,
        ledger: async () => 'roy',
        record: async (...a) => { booked.push(a) },
        // The network calls every name's industry to win unless the test says otherwise.
        views: async (symbols) => Object.fromEntries(symbols.map(s => [s, views ? views[s] ?? null : WIN(s)])),
        profile: async () => null,
        bars: async () => [],
        now: () => clock,
    }
    return { db, rows: memRows, deps, sent, booked, tick: (ms) => { clock += ms } }
}
const answerAll = (args) => JSON.stringify({ reads: [...args.userText.matchAll(/^([A-Z]+) — /gm)].map(m => ({ symbol: m[1], verdict: 'now', wrong_if: 'w', why: 'y' })) })

test('with the company layer: a name a BUY on both lists is read once, on the swing, with the SWING horizon\'s "what breaks it" (CR 2026-12-04)', async () => {
    const h = harness({ rows: [row('A')], reply: answerAll })
    const trade = { id: 'trd_a', symbol: 'A', made_at: '2026-10-20T00:00:00Z', story: 'the story', why: 'why',
        horizons: [{ key: 'h1', ends_on: '2027-02-01', band: 'buy', verdict: 'buy', pt: 120, breaks: 'SWING BREAKS IT' },
            { key: 'h2', ends_on: '2028-06-01', band: 'buy', verdict: 'buy', pt: 150, breaks: 'LONG TERM BREAKS IT' }] }
    const deps = { ...h.deps, layer: async () => true, trades: async () => [trade],
        book: async () => ({ swing: [row('A')], long_term: [row('A', { rating: 'strong_buy' })] }) }
    const r = await runTiming({ deps })
    assert.equal(r.read, 1)
    assert.equal(h.sent.length, 1)
    assert.equal([...h.sent[0].userText.matchAll(/^A — /gm)].length, 1, 'the name once in the prompt')
    assert.match(h.sent[0].userText, /SWING BREAKS IT/)
    assert.doesNotMatch(h.sent[0].userText, /LONG TERM BREAKS IT/)
    assert.equal((await h.db.collection(COLLECTION).findOne({ _id: 'A' })).book, 'swing')
})

test('a run reads the due names in batches, stores one read per symbol and the history, books the spend to the house ledger', async () => {
    const rows = Array.from({ length: BATCH * BATCHES_PER_RUN + 3 }, (_, i) => row(`S${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`))
    const h = harness({ rows, reply: answerAll })
    const r = await runTiming({ deps: h.deps })
    assert.deepEqual([r.outcome, r.week, r.due, r.read, r.coded], ['done', '2026-11-02', rows.length, BATCH * BATCHES_PER_RUN, 0])
    assert.equal(h.sent.length, BATCHES_PER_RUN, 'the rest wait for the next run')
    assert.equal(h.sent[0].model, 'house-model')
    assert.match(h.sent[0].userText, /\| the network: The situation network \(2026-11-01\)/)
    assert.deepEqual(h.booked[0], ['roy', 'house-model', { input_tokens: 10, output_tokens: 5 }])
    const stored = h.rows(COLLECTION)
    assert.equal(stored.length, BATCH * BATCHES_PER_RUN)
    assert.deepEqual(Object.keys(stored[0]).filter(k => k !== '_id').sort(),
        ['book', 'by', 'model', 'odds', 'price', 'price_day', 'read_at', 'set_at', 'spy', 'symbol', 'verdict', 'wait_for', 'wait_price', 'week', 'why', 'wrong_if'])
    assert.deepEqual([stored[0].by, stored[0].spy, stored[0].price], ['mentor', 500, 100])
    assert.equal(h.rows(HISTORY).length, BATCH * BATCHES_PER_RUN)
    assert.match(h.rows(HISTORY)[0]._id, /^SAA\|swing\|2026-11-02$/)

    // Within CHECK_EVERY_MS: not looked at. After it: the 3 left, and then nothing until next week.
    assert.equal((await runTiming({ deps: h.deps })).outcome, 'not_due')
    h.tick(31 * 60_000)
    assert.equal((await runTiming({ deps: h.deps })).read, 3)
    h.tick(31 * 60_000)
    assert.deepEqual([(await runTiming({ deps: h.deps })).due, h.sent.length], [0, BATCHES_PER_RUN + 1])
    h.tick(7 * 86_400_000)
    assert.equal((await runTiming({ deps: h.deps })).week, '2026-11-09')
})

test('the network decides first: called to lose → against, not called → wait for the odds — neither asks the model', async () => {
    const views = {
        WIN: WIN('WIN'),
        LOSE: view('LOSE', { industries: [{ name: 'Banks', near: w('lose', 0.1), far: null }] }),
        NONE: view('NONE', { industries: [{ name: 'Rails', near: w(null, 0.52), far: null }] }),
    }
    const h = harness({ rows: [row('WIN'), row('LOSE'), row('NONE')], reply: answerAll, views })
    const r = await runTiming({ deps: h.deps })
    assert.deepEqual([r.read, r.coded, h.sent.length], [3, 2, 1])
    assert.ok(!h.sent[0].userText.includes('LOSE') && !h.sent[0].userText.includes('NONE'), 'only the called name goes to the trader')
    const by = new Map(h.rows(COLLECTION).map(d => [d.symbol, d]))
    assert.deepEqual([by.get('WIN').verdict, by.get('WIN').by], ['now', 'mentor'])
    assert.deepEqual([by.get('LOSE').verdict, by.get('LOSE').by, by.get('LOSE').model], ['against', 'code', null])
    assert.deepEqual([by.get('NONE').verdict, by.get('NONE').odds.p_win], ['wait_odds', 0.52])
    _reset()
    const none = harness({ rows: [row('NONE')], reply: answerAll, views })
    assert.deepEqual([(await runTiming({ deps: none.deps })).read, none.sent.length], [1, 0], 'no call at all when the network calls nothing')
})

test('a failed batch, or a name the reply leaves out, is tried again after RETRY_MS — not every tick', async () => {
    let fail = true
    const h = harness({ rows: [row('AAA'), row('BBB')], reply: () => {
        if (fail) throw new Error('model down')
        return JSON.stringify({ reads: [{ symbol: 'AAA', verdict: 'now', why: 'y' }] })
    } })
    assert.deepEqual([(await runTiming({ deps: h.deps })).read, h.sent.length], [0, 1])
    h.tick(31 * 60_000)
    assert.deepEqual([(await runTiming({ deps: h.deps })).due, h.sent.length], [0, 1], 'not asked again yet')
    fail = false
    h.tick(RETRY_MS)
    assert.equal((await runTiming({ deps: h.deps })).read, 1)
    h.tick(31 * 60_000)
    assert.deepEqual([(await runTiming({ deps: h.deps })).due, h.sent.length], [0, 2], 'BBB was left out — waits RETRY_MS too')
})

test('a name with no chart tonight is not read — no "wait for a chart" — and is tried again later', async () => {
    const h = harness({ rows: [row('AAA'), row('NOC')], reply: answerAll, chartless: ['NOC'] })
    const r = await runTiming({ deps: h.deps })
    assert.equal(r.read, 1)
    assert.ok(!h.sent[0].userText.includes('NOC'), 'not sent to the trader')
    assert.deepEqual(h.rows(COLLECTION).map(d => d.symbol), ['AAA'])
    _reset()
    const alone = harness({ rows: [row('NOC')], reply: answerAll, chartless: ['NOC'] })
    assert.deepEqual([(await runTiming({ deps: alone.deps })).read, alone.sent.length], [0, 0], 'no call at all')
})

test('off with BOOK_TIMING=false; a failing book read is an error result, never a throw', async () => {
    const h = harness({ rows: [row('AAA')], reply: answerAll })
    assert.equal((await runTiming({ deps: { ...h.deps, enabled: () => false } })).outcome, 'off')
    const r = await runTiming({ deps: { ...h.deps, book: async () => { throw new Error('db down') } } })
    assert.deepEqual([r.outcome, r.error], ['error', 'db down'])
})

test('the row shows the read only against the target it was made for', async () => {
    const h = harness({ rows: [row('AAA')], reply: answerAll })
    await runTiming({ deps: h.deps })
    const reads = await readsFor(['AAA', 'NONE'], h.deps)
    assert.deepEqual([...reads.keys()], ['AAA'])
    const read = reads.get('AAA')
    assert.deepEqual(timingOf(row('AAA'), read), { verdict: 'now', wait_for: null, wait_price: null, wrong_if: 'w', why: 'y', week: '2026-11-02', read_at: read.read_at, price: 100, by: 'mentor' })
    assert.equal(timingOf(row('AAA', { set_at: '2026-11-01T00:00:00Z' }), read), null, 'The analyst re-set the target since')
    assert.equal(timingOf(row('AAA'), null), null)
})

// ─── the grades ───
const bar = (day, close, low = close) => ({ timestamp: Date.parse(`${day}T20:00:00Z`), close, low })
const days = (from, n, f) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10); return f(d, i) })
const READ = { symbol: 'A', book: 'swing', price: 100, spy: 500, price_day: '2026-10-01', week: '2026-09-28' }

test('gradeRead: now and against after the window against SPY; a wait right when its price was touched, else only if buying lost', () => {
    const spy = dayBars(days('2026-10-01', 40, (d, i) => bar(d, 500 + i)))            // SPY +5.6% by day 28
    const up = dayBars(days('2026-10-01', 40, (d, i) => bar(d, 100 + i)))             // the name +28%
    const dipThenUp = dayBars(days('2026-10-01', 40, (d, i) => bar(d, 100 + i, i === 5 ? 94 : 100 + i)))
    const end = '2026-10-29'
    assert.equal(gradeRead({ ...READ, verdict: 'now' }, up, spy, { now: '2026-10-20' }), null, 'not yet')
    assert.deepEqual(gradeRead({ ...READ, verdict: 'now' }, up, spy, { now: '2026-11-05' }), { result: 'right', ret: 0.28, spy_ret: 0.056, at: end })
    assert.equal(gradeRead({ ...READ, verdict: 'against' }, up, spy, { now: '2026-11-05' }).result, 'wrong')
    assert.equal(gradeRead({ ...READ, verdict: 'wait', wait_price: 95 }, up, spy, { now: '2026-11-05' }).result, 'wrong', 'never touched, and buying won')
    assert.deepEqual(gradeRead({ ...READ, verdict: 'wait', wait_price: 95 }, dipThenUp, spy, { now: '2026-11-05' }), { result: 'right', ret: 0.28, spy_ret: 0.056, touched: true, at: end })
    const down = dayBars(days('2026-10-01', 40, (d, i) => bar(d, 100 - i * 0.1)))
    assert.equal(gradeRead({ ...READ, verdict: 'wait', wait_price: 90 }, down, spy, { now: '2026-11-05' }).result, 'right', 'not touched, but buying lost to SPY')
    assert.equal(gradeRead({ ...READ, verdict: 'now' }, [], spy, { now: '2026-11-05' }), null, 'no bars: not graded')
})

test('gradeRead: a wait for the odds is graded the week the network calls it, or when the name leaves the lists', () => {
    const spy = dayBars(days('2026-10-01', 40, (d, i) => bar(d, 500 + i)))
    const up = dayBars(days('2026-10-01', 40, (d, i) => bar(d, 100 + i)))
    const r = { ...READ, verdict: 'wait_odds' }
    assert.equal(gradeRead(r, up, spy, { now: '2026-10-10' }), null, 'still waiting')
    assert.deepEqual(gradeRead(r, up, spy, { now: '2026-10-10', call: { day: '2026-10-08', price: 96 } }), { result: 'right', ret: -0.04, spy_ret: 0.014, at: '2026-10-08', how: 'called' })
    assert.equal(gradeRead(r, up, spy, { now: '2026-10-10', call: { day: '2026-10-08', price: 107 } }).result, 'wrong', 'the wait cost the entry')
    assert.deepEqual(gradeRead(r, up, spy, { now: '2026-10-11', call: { left: '2026-10-11' } }), { result: 'wrong', ret: 0.1, spy_ret: 0.02, at: '2026-10-11', how: 'left' })
})

test('gradeReads: due reads graded and stored; a wait for the odds ends at the first later called read; never throws', async () => {
    const { db, rows } = memDb()
    rows(HISTORY).push(
        { _id: 'A|swing|2026-09-28', ...READ, verdict: 'now' },
        { _id: 'B|swing|2026-09-28', ...READ, symbol: 'B', verdict: 'wait_odds' },
        { _id: 'B|swing|2026-10-05', ...READ, symbol: 'B', verdict: 'now', price: 97, price_day: '2026-10-06', week: '2026-10-05' },
        { _id: 'C|swing|2026-09-28', ...READ, symbol: 'C', verdict: 'wait_odds' },
        { _id: 'D|swing|2026-10-26', ...READ, symbol: 'D', verdict: 'now', price_day: '2026-10-27', week: '2026-10-26' },
    )
    const spy = days('2026-10-01', 40, (d, i) => bar(d, 500 + i))
    const deps = { bars: async (s) => (s === 'SPY' ? spy : days('2026-10-01', 40, (d, i) => bar(d, 100 + i))) }
    const r = await gradeReads(db, { nowMs: Date.parse('2026-11-05T15:00:00Z'), onList: new Set(['C']), deps })
    const g = new Map(rows(HISTORY).map(d => [d._id, d.grade ?? null]))
    assert.equal(g.get('A|swing|2026-09-28').result, 'right')
    assert.deepEqual([g.get('B|swing|2026-09-28').result, g.get('B|swing|2026-09-28').how], ['right', 'called'])
    assert.equal(g.get('C|swing|2026-09-28'), null, 'still on the list, still waiting')
    assert.equal(g.get('D|swing|2026-10-26'), null, `not ${GRADE_DAYS} days old`)
    assert.equal(r.graded, 3, 'A, B\'s wait, and B\'s own now')
    assert.deepEqual(await gradeReads({ collection: () => { throw new Error('down') } }, { nowMs: Date.now(), deps }), { graded: 0 })
})

test('timingRecord: per verdict, right of counted; a name once per window; the overlap said', () => {
    const g = (result, ret = 0.05, spy_ret = 0.02) => ({ result, ret, spy_ret })
    const reads = [
        { symbol: 'A', book: 'swing', verdict: 'now', price_day: '2026-10-01', grade: g('right') },
        { symbol: 'A', book: 'swing', verdict: 'now', price_day: '2026-10-08', grade: g('right') },      // same window: not counted
        { symbol: 'A', book: 'swing', verdict: 'now', price_day: '2026-11-02', grade: g('wrong', 0, 0.01) },
        { symbol: 'B', book: 'swing', verdict: 'wait', price_day: '2026-10-01', grade: g('right') },
        { symbol: 'C', book: 'swing', verdict: 'wait_odds', price_day: '2026-10-01' },                   // not graded
    ]
    const rec = timingRecord(reads)
    assert.deepEqual([rec.counted, rec.graded], [3, 4])
    assert.deepEqual(rec.now, { n: 2, right: 1, median_vs_spy: 0.03 })
    assert.deepEqual(rec.wait, { n: 1, right: 1, median_vs_spy: 0.03 })
    assert.deepEqual(rec.wait_odds, { n: 0, right: 0, median_vs_spy: null })
    assert.match(rec.note, /once per 28 days/)
})
