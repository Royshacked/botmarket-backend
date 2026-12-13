import { test } from 'node:test'
import assert from 'node:assert/strict'

import { trackScenario, trackHorizon, weekClosed, rowsOf, closedOnly, cancelAlternatives } from '../../services/proteus/track.js'

// The paper tracking (docs/design/proteus-setup-layer.md §7 steps 5–6).

/** Weekday rows from 2026-12-07 (a Monday): each [open, high, low, close]. */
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
const AS_OF = '2026-12-04'
const sc = (over = {}) => ({ id: 'A', entry: { kind: 'limit', price: 95 }, stop: { price: 90, chart: 'day' }, targets: [{ price: 110 }], when: { kind: 'now' }, valid_until: '2027-03-31', ...over })
const opts = { as_of: AS_OF, side: 'long', time_exit: '2027-03-31' }

test('a limit fills when a session trades through it, then the target: +3R', () => {
    const t = trackScenario(sc(), rows([...flat(100, 2), [98, 99, 94, 96], ...flat(100, 2), [105, 111, 104, 109]]), opts)
    assert.equal(t.state, 'closed')
    assert.deepEqual(t.filled, { date: '2026-12-09', price: 95 })
    assert.equal(t.exit.why, 'target')
    assert.equal(t.r, 3)
})

test('a gap through the limit fills at the open; a gap through the stop exits at the open — the real price', () => {
    const t = trackScenario(sc(), rows([...flat(100, 1), [93, 94, 92, 93], [88, 89, 87, 88]]), opts)
    assert.equal(t.filled.price, 93)
    assert.equal(t.exit.why, 'stop')
    assert.equal(t.exit.price, 88)
    assert.equal(t.r, -1, '(88 − 93) ÷ 5')
})

test('one session through the limit and the stop: the stop\'s', () => {
    const t = trackScenario(sc(), rows([...flat(100, 1), [96, 97, 89, 91]]), opts)
    assert.equal(t.state, 'closed')
    assert.equal(t.exit.why, 'stop')
    assert.equal(t.r, -1)
})

test('before a fill: the first target reached → died (ran); not filled by valid_until → expired', () => {
    assert.deepEqual(trackScenario(sc(), rows([...flat(100, 1), [104, 111, 103, 108]]), opts).died, { date: '2026-12-08', why: 'ran' })
    const e = trackScenario(sc({ valid_until: '2026-12-09' }), rows(flat(100, 5)), opts)
    assert.equal(e.state, 'expired')
    assert.equal(trackScenario(sc(), rows(flat(100, 3)), opts).state, 'armed')
})

test('a scenario that waits for a date: nothing fills before it', () => {
    const t = trackScenario(sc({ when: { kind: 'date', on: '2026-12-10' } }), rows([...flat(100, 1), [96, 97, 94, 95], ...flat(100, 1), [96, 97, 94, 95]]), opts)
    assert.equal(t.armed_on, '2026-12-10')
    assert.equal(t.filled.date, '2026-12-10', 'the dip on the 8th was before it armed')
    const w = trackScenario(sc({ when: { kind: 'date', on: '2026-12-20' } }), rows(flat(100, 3)), opts)
    assert.equal(w.state, 'waiting')
})

test('a break fills on its close past the line — and its assumed stop does not kill it before the break', () => {
    const brk = sc({ entry: { kind: 'break', price: 105 }, stop: { price: 98, chart: 'day' }, targets: [{ price: 120 }], when: { kind: 'close', chart: 'day', dir: 'over', level: 105 } })
    const t = trackScenario(brk, rows([[100, 101, 96, 97], [100, 104, 99, 103], [104, 107, 103, 106], [106, 121, 105, 119]]), opts)
    assert.deepEqual(t.filled, { date: '2026-12-09', price: 106 })
    assert.equal(t.exit.why, 'target')
    assert.equal(t.r, 2, '(120 − 106) ÷ 7')
})

test('a weekly break waits for the week\'s close', () => {
    const brk = sc({ entry: { kind: 'break', price: 105 }, stop: { price: 98, chart: 'week' }, targets: [{ price: 130 }], when: { kind: 'now' } })
    // Mon 106 (mid-week), Fri back to 104: no weekly close over; next Fri 107: filled.
    const r = rows([[100, 107, 100, 106], ...flat(104, 4), ...flat(106, 4), [106, 108, 105, 107]])
    const t = trackScenario(brk, r, opts)
    assert.equal(t.filled.date, '2026-12-18')
    assert.equal(weekClosed(r, 4), true)
    assert.equal(weekClosed(r, 2), false)
})

test('"now" is filled at the as_of close; the time exit closes it at the horizon\'s end', () => {
    const t = trackScenario(sc({ entry: { kind: 'now', price: 100 } }), rows(flat(101, 5)), { ...opts, time_exit: '2026-12-10' })
    assert.equal(t.filled.date, AS_OF)
    assert.deepEqual(t.exit, { date: '2026-12-10', price: 101, why: 'time' })
    assert.equal(t.r, 0.1)
})

test('a short mirrors it', () => {
    const s = sc({ entry: { kind: 'limit', price: 105 }, stop: { price: 110, chart: 'day' }, targets: [{ price: 90 }] })
    const t = trackScenario(s, rows([...flat(100, 1), [102, 106, 101, 104], [95, 96, 89, 91]]), { ...opts, side: 'short' })
    assert.equal(t.filled.price, 105)
    assert.equal(t.exit.why, 'target')
    assert.equal(t.r, 3)
})

test('trackHorizon: live while one waits, armed or is open; done when all died, expired or closed; rowsOf dates ET', () => {
    const h = { side: 'long', ends_on: '2027-03-31', scenarios: [sc(), sc({ id: 'B', valid_until: '2026-12-08' })] }
    const t = trackHorizon(h, rows(flat(100, 4)), AS_OF)
    assert.equal(t.scenarios.B.state, 'expired')
    assert.equal(t.live, true)
    assert.equal(t.done, false)
    assert.equal(trackHorizon({ ...h, scenarios: [h.scenarios[1]] }, rows(flat(100, 4)), AS_OF).done, true)
    assert.equal(rowsOf([{ timestamp: Date.parse('2026-12-07T21:00:00Z') / 1000, open: 1, high: 1, low: 1, close: 1 }])[0].date, '2026-12-07')
})

test('alternatives: the first fill cancels the rest; together keeps them; a horizon all over (cancelled too) is done', () => {
    const A = sc(), B = sc({ id: 'B', entry: { kind: 'limit', price: 97 } })
    const r = rows([...flat(100, 1), [98, 99, 96, 97], [97, 98, 94, 95], [100, 111, 99, 109]])
    const alt = trackHorizon({ side: 'long', ends_on: '2027-03-31', relation: 'alternatives', scenarios: [A, B] }, r, AS_OF)
    assert.equal(alt.scenarios.B.state, 'closed', 'B filled first (97, the 8th)')
    assert.deepEqual(alt.scenarios.A.died, { date: '2026-12-08', why: 'alternative filled' })
    assert.equal(alt.scenarios.A.state, 'cancelled')
    assert.equal(alt.done, true)
    const tog = trackHorizon({ side: 'long', ends_on: '2027-03-31', relation: 'together', scenarios: [A, B] }, r, AS_OF)
    assert.equal(tog.scenarios.A.state, 'closed')
    assert.deepEqual(cancelAlternatives({}, 'alternatives'), {})
})

test('a weekly break reads the ENTRY\'s chart, not the stop\'s', () => {
    const brk = sc({ entry: { kind: 'break', price: 105, chart: 'week' }, stop: { price: 98, chart: 'day' }, targets: [{ price: 130 }] })
    const t = trackScenario(brk, rows([[100, 107, 100, 106], ...flat(104, 4), ...flat(106, 4), [106, 108, 105, 107]]), opts)
    assert.equal(t.filled.date, '2026-12-18', 'Monday\'s daily close over the line is no weekly close')
})

test('closedOnly: today\'s bar before the close is dropped; after it, kept', () => {
    const b = rows(flat(100, 3), '2026-12-07')
    const midday = Date.parse('2026-12-09T17:00:00Z'), evening = Date.parse('2026-12-09T22:00:00Z')
    assert.equal(closedOnly(b, midday).length, 2)
    assert.equal(closedOnly(b, evening).length, 3)
    assert.equal(closedOnly(b, Date.parse('2026-12-10T17:00:00Z')).length, 3, 'yesterday\'s bar is closed')
    assert.deepEqual(closedOnly([], midday), [])
})

test('the view: a carried horizon says so, with its own day and each plan\'s fill; its odds win / lose (Roy, 2026-12-13)', async () => {
    const { setupsView } = await import('../../services/proteus/view.js')
    const doc = { trade_id: 't1', made_at: '2026-12-10T23:00:00Z', horizons: [{ key: 'h1', ends_on: '2027-03-31', side: 'long', setup: true, carried: true, made_at: '2026-12-05T23:00:00Z',
        scenarios: [{ ...sc(), filled: { date: '2026-12-08', price: 95 }, odds: { fill: 1, target_first: 0.6, stop_first: 0.4 } }] }] }
    const v = setupsView(doc, { id: 't1' })
    assert.equal(v.horizons[0].carried, true)
    assert.equal(v.horizons[0].made_at, '2026-12-05T23:00:00Z')
    assert.deepEqual(v.horizons[0].scenarios[0].filled, { date: '2026-12-08', price: 95 })
    assert.deepEqual(v.horizons[0].scenarios[0].odds, { fill: 1, win: 0.6, lose: 0.4 })
    assert.equal(v.horizons[0].key, 'h1', 'the key Build trade names')
})
