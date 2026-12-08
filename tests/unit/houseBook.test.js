import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { bookOf, closeOn, bookRow, bookRecord, houseBook, MARKS } from '../../services/houseBook.service.js'

// The Swing and Long term lists and Covered (Roy, 2026-10-24): since 2026-12-05 the house analyst's trades, by horizon
// (prometheus-company-layer.md §11 — the old coverage ended).

const TODAY = '2026-10-24'
const cov = (symbol, horizon, extra = {}) => ({ symbol, status: 'active', rating: 'buy',
    price_target: { value: 120, horizon, set_at: '2026-09-01T14:00:00Z', target_date: '2027-03-01' }, ...extra })
const bar = (day, close) => ({ timestamp: Date.parse(`${day}T04:00:00Z`) / 1000, close })

test('the book follows the target horizon: 3m / 6m swing, 12m / 18m / 24m long term, anything else out', () => {
    assert.deepEqual(['3m', '6m', '12m', '18m', '24m', '1m', undefined].map(h => bookOf(cov('X', h))), ['swing', 'swing', 'long_term', 'long_term', 'long_term', null, null])
})

test('the close on a date: that day, else the last before it', () => {
    const bars = [bar('2026-08-28', 98), bar('2026-08-31', 99), bar('2026-09-02', 101)]
    assert.equal(closeOn(bars, '2026-09-01'), 99, 'the 1st had no bar')
    assert.equal(closeOn(bars, '2026-09-02'), 101)
    assert.equal(closeOn([], '2026-09-02'), null)
})

test('a row: upside to the target, the move since it was set against SPY, and how far toward the target', () => {
    const r = bookRow(cov('AAA', '6m'), { close: 110, mark: { price: 100, spy: 500 }, spyNow: 510, today: TODAY, name: 'Alpha' })
    assert.deepEqual([r.upside_pct, r.since_set_pct, r.spy_since_pct, r.vs_spy, r.progress, r.state, r.days_left], [9.09, 10, 2, 8, 0.5, 'live', 128])
    assert.deepEqual(r.origin, { source: 'prometheus', why: null, trade: null })
    const his = bookRow(cov('AAA', '6m', { why: 'orders outrun the grid', trade_id: 'trd_1', illiquid: true }), { close: 110, today: TODAY })
    assert.deepEqual([his.origin, his.illiquid], [{ source: 'prometheus', why: 'orders outrun the grid', trade: 'trd_1' }, true])
    assert.equal(his.since_set_pct, null, 'no set-day price yet: no move')
})

test('progress only toward a target well above the set price — a hold a hair over it, or a sell, has none', () => {
    const at = { price: 100, spy: 500 }
    assert.equal(bookRow(cov('A', '12m', { price_target: { value: 102, horizon: '12m' } }), { close: 90, mark: at, today: TODAY }).progress, null)
    assert.equal(bookRow(cov('A', '12m', { price_target: { value: 80, horizon: '12m' } }), { close: 90, mark: at, today: TODAY }).progress, null)
})

test("a row's state: the monitor's hit and broken, a passed target date expired, else live", () => {
    assert.equal(bookRow(cov('A', '6m', { status: 'target_hit' }), { today: TODAY }).state, 'hit')
    assert.equal(bookRow(cov('A', '6m', { status: 'thesis_broken' }), { today: TODAY }).state, 'broken')
    assert.equal(bookRow(cov('A', '3m', { price_target: { value: 1, horizon: '3m', target_date: '2026-10-01' } }), { today: TODAY }).state, 'expired')
})

test("a book's record: the settled and their hit rate, the live names' median move and how many beat SPY", () => {
    const rows = [{ state: 'hit', since_set_pct: 20, vs_spy: 15 }, { state: 'expired', since_set_pct: -5, vs_spy: -8 }, { state: 'broken', since_set_pct: -20, vs_spy: -22 },
        { state: 'live', since_set_pct: 4, vs_spy: 1 }, { state: 'live', since_set_pct: null, vs_spy: null }]
    assert.deepEqual(bookRecord(rows), { n: 5, live: 2, hit: 1, broken: 1, expired: 1, hit_rate: 33.33, priced: 4, median_since: -0.5, median_vs_spy: -3.5, beat_spy: 50 })
})

// A trade of his: its horizons (prometheus/asCoverage.js) — a swing one and a long-term one, set when he modelled it.
const SET = '2026-09-01T14:00:00.000Z'
const H = (ends_on, verdict, pt) => ({ key: `h_${ends_on}`, ends_on, verdict, band: verdict, conviction: 'medium', pt, pt_low: pt * 0.8, pt_high: pt * 1.2, breaks: `breaks ${ends_on}`, scenarios: [] })
const trade = (symbol, horizons) => ({ id: `trd_${symbol}`, symbol, made_at: SET, has_trade: true, why: `why ${symbol}`, story: `${symbol} story.`, horizons })

test('the book from the database: his trades by book, the most upside first, set-day prices read once and kept', async () => {
    const { db, rows } = memDb()
    // Old coverage in the database is not read (it ended, §11).
    rows('coverage').push(cov('OLD', '6m'))
    rows('daily_screener_stats').push({ symbol: 'AAA', day: '2026-10-23', close: 110, name: 'Alpha' }, { symbol: 'LOW', day: '2026-10-23', close: 105 },
        { symbol: 'AAA', day: '2026-10-22', close: 1 })
    const asked = []
    const deps = {
        db: async () => db, now: () => Date.parse(`${TODAY}T15:00:00Z`), price: async () => 510, awaitFill: true, views: async () => ({}),
        trades: async () => [trade('AAA', [H('2027-02-01', 'buy', 120)]), trade('LOW', [H('2027-09-01', 'buy', 110)]), trade('BIG', [H('2027-09-01', 'buy', 500)])],
        bars: async (sym) => { asked.push(sym); return sym === 'SPY' ? [bar('2026-09-01', 500)] : sym === 'BIG' ? [bar('2026-10-23', 300)] : [bar('2026-09-01', 100)] },
    }
    const first = await houseBook({ deps })
    assert.equal(first.asof, '2026-10-23')
    assert.deepEqual(first.swing.map(r => r.symbol), ['AAA'])
    assert.deepEqual(first.long_term.map(r => r.symbol), ['BIG', 'LOW'], 'the most upside first; the old coverage is not read')
    assert.deepEqual(first.long_term.map(r => r.list), ['on', 'on'], 'his BUYs are the list')
    assert.equal(first.long_term[1].origin.why, 'why LOW')
    // The test waits for the fill (awaitFill); a live read does not, and shows BIG without a price until the next.
    assert.equal(first.long_term[0].price, 300, 'BIG is outside the screener: its last daily close, read in the fill')
    const setDay = rows(MARKS).filter(m => !m.key.endsWith('|last'))
    assert.deepEqual(setDay.map(m => [m.symbol, m.price]).sort(), [['AAA', 100], ['BIG', null], ['LOW', 100]],
        'set-day prices kept, one per (symbol, set_at) — BIG had no bar that day: kept as a miss, tried again tomorrow')
    assert.deepEqual(rows(MARKS).filter(m => m.key.endsWith('|last')).map(m => [m.symbol, m.close, m.day]), [['BIG', 300, '2026-10-23']],
        "BIG's last close is kept in the database — a restart opens the book with it")
    const second = await houseBook({ deps })
    assert.equal(second.swing[0].since_set_pct, 10)
    assert.equal(second.swing[0].vs_spy, 8)
    const reads = asked.length
    await houseBook({ deps })
    assert.equal(asked.length, reads, 'nothing read again: the marks are kept, the last close is fresh for an hour')
})

// Roy, 2026-10-24: "hand off to Mentor — tell Mentor the horizon".
test('a book hand-off is a reference — which list — and the server reads the horizon off his trade', async () => {
    const { sanitizeScanSeed } = await import('../../services/scanSeed.util.js')
    assert.deepEqual(sanitizeScanSeed({ ticker: 'chn', book: { column: 'long_term', horizon: 'intraday' } }).book, { column: 'long_term', symbol: 'CHN' })
    assert.equal(sanitizeScanSeed({ ticker: 'CHN', book: { column: 'week' } }).book, null)
    const { bookSeed, bookFacts } = await import('../../services/houseBook.service.js')
    const { db, rows } = memDb()
    rows('daily_screener_stats').push({ symbol: 'CHN', day: '2026-10-23', close: 100 })
    const chn = { ...trade('CHN', [H('2027-03-01', 'buy', 130)]), story: 'Volumes recover into the cycle. More detail follows.', made_at: '2026-10-20T10:00:00.000Z' }
    chn.horizons[0].breaks = 'volumes fall two quarters running'
    const deps = { db: async () => db, trade: async (s) => (s === 'CHN' ? chn : null) }
    // The request said long term; his trade has no long-term horizon: the one it has (a swing).
    const s = await bookSeed({ column: 'long_term', symbol: 'CHN' }, deps)
    assert.deepEqual([s.book, s.horizon], ['swing', 'swing'])
    assert.equal(s.book_facts, 'the analyst buy (medium conviction), target 130.00 by 2027-03-01 (a 3m target), +30.0% from 100.00')
    assert.equal(s.thesis, 'Volumes recover into the cycle.')
    assert.equal(s.caution, 'volumes fall two quarters running')
    assert.equal(await bookSeed({ column: 'swing', symbol: 'NONE' }, deps), null)
    assert.equal(bookFacts({ rating: 'hold', price_target: { value: 50, horizon: '12m' } }), 'the analyst hold, target 50.00 (a 12m target)')
})

test("The trader's seed section says the book, the horizon (the user's to confirm), and what breaks it", async () => {
    const { _buildSeedSection } = await import('../../services/agents/mentor.agent.service.js')
    const text = _buildSeedSection({ ticker: 'CHN', direction: 'long', thesis: 'the leader', horizon: 'swing', book_name: 'swing',
        book_facts: 'the analyst buy, target 130.00 by 2027-03-01 (a 6m target)', caution: 'volumes fall' })
    assert.match(text, /From the house's SWING book: the analyst buy, target 130\.00 by 2027-03-01 \(a 6m target\)\. The horizon is swing — the user's to confirm\./)
    assert.match(text, /What would break the thesis: volumes fall/)
    assert.match(text, /not a take-profit/)
})

test("a book name's seed section is headed as the house's book, not as a plain hand-off", async () => {
    const { _buildSeedSection } = await import('../../services/agents/mentor.agent.service.js')
    assert.match(_buildSeedSection({ ticker: 'CHN', book_name: 'swing', book_facts: 'the analyst buy' }), /FROM THE HOUSE'S BOOK: CHN/)
    // The plain hand-off header named Argus until he was deleted (2026-11-28, forecast-view.md §7).
    assert.match(_buildSeedSection({ ticker: 'SPCX' }), /A NAME HANDED OVER: SPCX/)
})

// The company tables' trade cell (Roy, 2026-12-08): the trade's odds ride on its book row.
test('a book row carries its trade\'s odds on that horizon', async () => {
    const { coverageOfHorizon } = await import('../../services/prometheus/asCoverage.js')
    const t = { id: 't', symbol: 'AAA', made_at: '2026-12-01T00:00:00Z', horizons: [{ key: 'h1', verdict: 'sell', band: 'sell', pt: 80, ends_on: '2027-03-31', scenarios: [{ direction: 'down', p: 0.45 }, { direction: 'down', p: 0.2 }, { direction: 'up', p: 0.35 }] }] }
    const cov = coverageOfHorizon(t, t.horizons[0], 'swing')
    assert.equal(cov.odds, 0.65)
    assert.equal(bookRow(cov, { close: 100, today: TODAY }).odds, 0.65)
})
