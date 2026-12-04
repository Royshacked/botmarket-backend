import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'

import { bookOfHorizon, horizonLabel, horizonOn, tradeCoverages, coverageOfTrade } from '../../services/prometheus/asCoverage.js'
import * as asCoverage from '../../services/prometheus/asCoverage.js'
import { houseBook, bookSeed } from '../../services/houseBook.service.js'
import { readFor, requestRead, settlePending, resumePending, onReadSettled, tradeRead, _resetPending } from '../../services/mentorReads.service.js'

// His trade where coverage was read (prometheus-company-layer.md §9.6; Roy, 2026-12-04: "Go") — the Book and Mentor.

const TODAY = '2026-12-07'
const H = (ends_on, verdict, over = {}) => ({ key: `h_${ends_on}`, ends_on, verdict, band: verdict, conviction: 'medium', pt: verdict === 'hold' ? 105 : verdict === 'buy' ? 130 : 80,
    pt_low: 90, pt_high: 150, decided_by: 'the print', breaks: `breaks ${ends_on}`, scenarios: [], ...over })
const TRADE = { id: 'trd_1', symbol: 'AAA', made_at: '2026-12-01T10:00:00.000Z', model: 'gpt-6-luna', has_trade: true, why: 'the print should beat', story: 'AAA makes widgets. A beat could lift it.',
    horizons: [H('2027-03-01', 'hold'), H('2027-05-15', 'buy'), H('2027-12-01', 'sell')] }

test('the adapter: a horizon to its book and label; one row a name a book, its first non-HOLD', () => {
    assert.equal(bookOfHorizon(TRADE, TRADE.horizons[0]), 'swing')
    assert.equal(bookOfHorizon(TRADE, TRADE.horizons[2]), 'long_term')
    assert.equal(horizonLabel(TRADE, TRADE.horizons[0]), '3m')
    assert.equal(horizonLabel(TRADE, TRADE.horizons[1]), '6m')
    assert.equal(horizonLabel(TRADE, TRADE.horizons[2]), '12m')
    assert.equal(horizonOn(TRADE, 'swing').ends_on, '2027-05-15', 'the BUY, not the HOLD before it')
    const rows = tradeCoverages([TRADE])
    assert.deepEqual(rows.map(r => [r.price_target.horizon, r.rating, r.price_target.value, r.kill_criteria[0]]), [['6m', 'buy', 130, 'breaks 2027-05-15'], ['12m', 'sell', 80, 'breaks 2027-12-01']])
    assert.equal(rows[0].thesis, TRADE.story)
    assert.equal(rows[0].price_target.set_at, TRADE.made_at)
    assert.equal(rows[0].conviction.level, 'medium')
    assert.equal(coverageOfTrade(TRADE).rating, 'buy')
    assert.equal(coverageOfTrade({ ...TRADE, horizons: [] }), null)
    const light = { ...TRADE, made_at: '2026-12-05T00:00:00.000Z', modeled_at: '2026-12-01T10:00:00.000Z' }
    assert.equal(tradeCoverages([light])[0].price_target.set_at, light.modeled_at, 'set when he modelled it, not when code repriced it')
})

const bar = (day, close) => ({ timestamp: Date.parse(`${day}T04:00:00Z`) / 1000, close })

test('the Book with the layer: his horizons as the rows, his BUYs on the list, no chain picks, the coverage ignored', async () => {
    const { db, rows } = memDb()
    rows('coverage').push({ symbol: 'OLD', status: 'active', rating: 'buy', price_target: { value: 1, horizon: '6m', set_at: '2026-09-01T14:00:00Z', target_date: '2027-03-01' } })
    rows('daily_screener_stats').push({ symbol: 'AAA', day: '2026-12-04', close: 110, name: 'Alpha' })
    const book = await houseBook({ deps: {
        db: async () => db, now: () => Date.parse(`${TODAY}T15:00:00Z`), price: async () => 500, awaitFill: true,
        bars: async (s) => (s === 'SPY' ? [bar('2026-12-01', 490)] : [bar('2026-12-01', 100)]), views: async () => ({}),
        layer: async () => true, trades: async () => [TRADE],
    } })
    assert.deepEqual(book.swing.map(r => [r.symbol, r.rating, r.target, r.list, r.origin.source]), [['AAA', 'buy', 130, 'on', 'prometheus']])
    assert.deepEqual(book.long_term.map(r => [r.symbol, r.rating, r.list]), [['AAA', 'sell', null]])
    assert.equal(book.swing[0].upside_pct, 18.18)
    assert.equal(book.swing[0].origin.why, 'the print should beat')
    assert.deepEqual(book.picks, { swing: [], long_term: [] })
    assert.equal(book.record.swing.n, 1)
})

test('the hand-off to Mentor with the layer: the horizon on the column the user came from', async () => {
    const { db } = memDb()
    const deps = { db: async () => db, layer: async () => true, trade: async (s) => (s === 'AAA' ? TRADE : null) }
    const s = await bookSeed({ symbol: 'AAA', column: 'swing' }, deps)
    assert.equal(s.book, 'swing')
    assert.equal(s.horizon, 'swing')
    assert.match(s.book_facts, /the analyst buy \(medium conviction\), target 130\.00 by 2027-05-15/)
    assert.equal(s.caution, 'breaks 2027-05-15')
    assert.equal((await bookSeed({ symbol: 'AAA', column: 'long_term' }, deps)).book, 'long_term')
    assert.equal(await bookSeed({ symbol: 'ZZZ', column: 'swing' }, deps), null)
})

test("Mentor's read is his trade: the build's book, against when not a BUY or no horizon there", () => {
    const swing = tradeRead(TRADE, 'swing', asCoverage)
    assert.equal(swing.against, false)
    assert.match(swing.facts, /target 130\.00 by 2027-05-15[\s\S]*his horizons: to 2027-03-01 HOLD \(target 105\.00\); to 2027-05-15 BUY/)
    assert.equal(tradeRead(TRADE, 'long_term', asCoverage).against, true, 'a SELL')
    const short = { ...TRADE, horizons: [TRADE.horizons[1]] }
    const none = tradeRead(short, 'long_term', asCoverage)
    assert.equal(none.against, true)
    assert.match(none.facts, /no long-term horizon on AAA/)
    assert.equal(tradeRead(TRADE, null, asCoverage).against, false, 'deciding: his first non-HOLD')
})

function mentorDeps(over = {}) {
    const queued = []
    let state = null
    return {
        queued,
        setState: (s) => { state = s },
        layer: async () => true, now: () => Date.parse(`${TODAY}T15:00:00Z`),
        trade: async () => null,
        queueState: async () => state,
        queueName: async (s, context, who) => { queued.push({ s, ...who }); state = { status: 'queued', ahead: 2 }; return { ok: true, queued: true } },
        waitingSessions: async () => [{ symbol: 'BBB', sessionId: 's9', userId: 'u9', horizon: 'swing' }],
        startRun: async () => { throw new Error('no research run with the layer') }, getRun: () => null,
        ...over,
    }
}

test("Mentor's read with the layer: missing → his queue (the build's session on it) → waiting → his run lands → settled", async () => {
    _resetPending()
    const d = mentorDeps()
    assert.equal((await readFor('AAA', 'swing', d)).state, 'missing')
    const r = await requestRead({ symbol: 'AAA', horizon: 'swing', sessionId: 's1', userId: 'u1' }, d)
    assert.equal(r.state, 'waiting')
    assert.equal(r.ahead, 2)
    assert.equal(r.asked, true)
    assert.deepEqual(d.queued, [{ s: 'AAA', sessionId: 's1', userId: 'u1', horizon: 'swing' }])
    const handed = []
    onReadSettled(async (p, read) => { handed.push([p.symbol, read.state, read.against]); return true })
    await settlePending(d)
    assert.deepEqual(handed, [], 'still waiting: nothing handed, no research run started')
    d.trade = async () => TRADE
    await settlePending(d)
    assert.deepEqual(handed, [['AAA', 'ready', false]])
    _resetPending()
})

test("Mentor's read with the layer: a ready trade answers at once; a failed run says so; a restart finds who waits", async () => {
    _resetPending()
    const d = mentorDeps({ trade: async () => TRADE })
    const r = await requestRead({ symbol: 'AAA', horizon: null, sessionId: 's1' }, d)
    assert.equal(r.state, 'ready')
    assert.equal(r.decide, true)
    assert.equal(d.queued.length, 0)
    const f = mentorDeps()
    f.setState({ status: 'failed', at: '2026-12-07T10:00:00Z' })
    assert.equal((await readFor('AAA', 'swing', f)).state, 'failed')
    assert.equal((await readFor('AAA', 'swing', mentorDeps({ queueState: async () => { throw new Error('down') } }))).state, 'unknown')
    assert.deepEqual(await resumePending(mentorDeps()), { resumed: 1 })
    _resetPending()
})
