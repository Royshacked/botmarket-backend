import { test } from 'node:test'
import assert from 'node:assert/strict'

import { sideMove, scaleFacts, volumePhases, atrNow, atrSeries, behaviourFacts, factsText, WINDOW, FACT_SCALES } from '../../services/proteus/facts.js'

// Proteus's price behaviour facts (docs/design/proteus-setup-layer.md §1; build step 2).

const DAY = 86400
const T0 = Date.parse('2024-01-02T21:00:00Z') / 1000
/** Bars from a list of closes: high / low `spread` around the close, volume `vol(i)`. */
const barsOf = (closes, { spread = 0.005, vol = () => 1e6 } = {}) =>
    closes.map((c, i) => ({ timestamp: T0 + i * DAY, open: c, high: c * (1 + spread), low: c * (1 - spread), close: c, volume: vol(i) }))
/** A seeded wiggle around a level, so σ is not zero. */
function wiggle(n, level, amp = 0.01, seed = 3) {
    let s = seed
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5 }
    return Array.from({ length: n }, () => level * (1 + amp * rnd()))
}
const ramp = (from, to, n) => Array.from({ length: n }, (_, k) => from + (to - from) * (k + 1) / n)

test('sideMove (long): from the window\'s high to the lowest low after it; used = the fall ÷ the noise; the rebound and what was given back', () => {
    // flat 100, up to 120, down to 90, back up to 105, down to 99
    const closes = [...wiggle(30, 100), ...ramp(100, 120, 10), ...ramp(120, 90, 10), ...ramp(90, 105, 5), ...ramp(105, 99, 3)]
    const bars = barsOf(closes, { spread: 0 })
    const m = sideMove(bars, 40, 0.2)
    assert.equal(m.start.price, 120)
    assert.equal(m.end.price, 90)
    assert.equal(m.move_pct, 0.25)
    assert.equal(m.used, 1.25, '25% against a 20% normal')
    assert.equal(m.exceeded, true)
    assert.equal(m.noise_from_start, 96, 'a normal counter-move from the start ends at 120 × 0.8')
    assert.equal(m.rebound.best.price, 105)
    assert.equal(m.rebound.given_back, 0.4, '(105 − 99) ÷ (105 − 90)')
    assert.equal(m.end.sessions_ago, 8)
    const inside = sideMove(bars, 40, 0.3)
    assert.equal(inside.exceeded, false, 'a 25% fall inside a 30% normal is a pullback')
})

test('sideMove: at its far end now → no rebound; the window bounds where the start is looked for', () => {
    const bars = barsOf([...wiggle(30, 100), ...ramp(100, 150, 10), ...ramp(150, 100, 20)], { spread: 0 })
    const m = sideMove(bars, 15, 0.1)
    assert.equal(m.rebound, null)
    assert.ok(m.start.price < 150, 'the 150 high (20 sessions back) is outside a 15-session window')
    assert.equal(m.began_before_window, true, 'the fall began before the window — said, not hidden')
    assert.match(factsText({ as_of: '2024-03-01', close: 100, scales: { swing: { enough: true, label: 'swing', per: 'month', sigma: 0.1, window: 15, long: m } } }), /it began before this window/)
    assert.equal(sideMove(bars, 60, 0.1).start.price, 150)
    assert.equal(sideMove(bars, 60, 0.1).began_before_window, false)
    assert.equal(sideMove(bars, 60, 0), null)
    assert.equal(sideMove([], 10, 0.1), null)
})

test('sideMove (short) is the mirror: the rise from the window\'s low against a short', () => {
    const bars = barsOf([...wiggle(30, 100), ...ramp(100, 80, 10), ...ramp(80, 104, 10), ...ramp(104, 96, 4)], { spread: 0 })
    const m = sideMove(bars, 40, 0.2, true)
    assert.equal(m.start.price, 80)
    assert.equal(m.end.price, 104)
    assert.equal(m.move_pct, 0.3)
    assert.equal(m.exceeded, true)
    assert.equal(m.noise_from_start, 96)
    assert.equal(m.rebound.best.price, 96, 'the short\'s rebound is the fall back from the high')
})

test('scaleFacts: each scale its σ over its horizon, both sides at its own noise; too few bars says so', () => {
    const bars = barsOf([...wiggle(300, 100, 0.03), ...ramp(100, 130, 20), ...ramp(130, 105, 15)])
    const sw = scaleFacts(bars, 'swing'), lg = scaleFacts(bars, 'long')
    assert.equal(sw.enough, true)
    assert.equal(sw.window, WINDOW.swing)
    assert.ok(lg.sigma > sw.sigma, 'a quarter\'s σ over a month\'s')
    assert.ok(Math.abs(sw.long.noise_pct - 1.73 * sw.sigma) < 0.002)
    assert.ok(Math.abs(sw.short.noise_pct - 2.10 * sw.sigma) < 0.002, 'the short side its own constant (v3)')
    assert.deepEqual(scaleFacts(bars.slice(0, 20), 'swing'), { scale: 'swing', enough: false, reason: 'too_short' })
    assert.equal(scaleFacts(bars, 'day').enough, false, 'the day scale has its own bars')
})

test('volumePhases: the fall, the rebound and since, each against the 50 sessions before the fall; heavy days named', () => {
    const closes = [...wiggle(60, 100), ...ramp(100, 120, 5), ...ramp(120, 90, 10), ...ramp(90, 110, 5), ...ramp(110, 100, 4)]
    const heavyAt = 60 + 5 + 4   // a day inside the fall
    const bars = barsOf(closes, { spread: 0, vol: (i) => (i === heavyAt ? 3e6 : i >= 65 && i < 75 ? 1.5e6 : 1e6) })
    const m = sideMove(bars, 40, 0.2)
    const v = volumePhases(bars, m)
    assert.ok(v.fall.volume_x > 1.4, 'the fall on more volume than before it')
    assert.equal(v.fall.heavy.length, 1)
    assert.equal(v.fall.heavy[0].volume_x, 3)
    assert.ok(v.fall.heavy[0].change_pct < 0)
    assert.equal(v.rebound.sessions, 5)
    assert.equal(v.since.sessions, 4)
    assert.equal(volumePhases(barsOf(closes, { vol: () => 0 }), m), null, 'no volume, no phases')
    assert.equal(volumePhases(bars, null), null)
})

test('atrNow: the ATR(14) now against its median over the last year', () => {
    const calm = barsOf(wiggle(300, 100, 0.002), { spread: 0.005 })
    const wild = calm.concat(barsOf(wiggle(20, 100, 0.002, 9), { spread: 0.02 }).map((b, k) => ({ ...b, timestamp: calm.at(-1).timestamp + (k + 1) * DAY })))
    const a = atrNow(wild)
    assert.ok(a.ratio > 2.5, `the range widened: ${a.ratio}`)
    assert.ok(Math.abs(atrNow(calm).ratio - 1) < 0.2)
    assert.equal(atrNow(calm.slice(0, 10)), null)
    assert.equal(atrSeries(calm)[13], null)
    assert.ok(atrSeries(calm)[14] > 0)
})

test('behaviourFacts + factsText: every fact scale, the volume and the range, in plain words with no lean', () => {
    const bars = barsOf([...wiggle(600, 100, 0.03), ...ramp(100, 130, 20), ...ramp(130, 100, 15), ...ramp(100, 112, 4), ...ramp(112, 106, 3)],
        { vol: (i) => (i === 630 ? 4e6 : 1e6) })
    const f = behaviourFacts(bars)
    assert.deepEqual(Object.keys(f.scales), [...FACT_SCALES])
    assert.ok(f.volume?.fall)
    assert.ok(f.atr)
    const t = factsText(f)
    assert.match(t, /^PRICE BEHAVIOUR \(daily bars to \d{4}-\d{2}-\d{2}, close \$/)
    assert.match(t, /swing \(σ [\d.]+% a month, the last 63 sessions\): the fall from \$/)
    assert.match(t, /× this scale's normal counter-move/)
    assert.match(t, /Volume against the 50 sessions before the fall began: the fall/)
    assert.match(t, /The daily range: ATR/)
    assert.doesNotMatch(t, /buy|sell|should|likely|lean/i, 'facts, no advice')
    assert.match(factsText(f, { side: 'short' }), /the rise from \$/)
    assert.equal(behaviourFacts([]), null)
    assert.equal(factsText(null), 'PRICE BEHAVIOUR: not read.')
})

test('the rebound is read from the session after the far end — none when nothing rose past it', () => {
    const bars = barsOf([...wiggle(30, 100), ...ramp(100, 120, 10), ...ramp(120, 90, 10), 90.6, 90.4], { spread: 0.01 })
    const m = sideMove(bars, 40, 0.2)
    assert.ok(m.rebound.best.date > m.end.date, `the far end's own range is no rebound: ${JSON.stringify(m.rebound)}`)
})
