import { test } from 'node:test'
import assert from 'node:assert/strict'

import { candidateLevels, levelsText, sessionsBetween, defaultScale, rrOf, chartRows, LADDER } from '../../services/proteus/levels.js'
import { behaviourFacts } from '../../services/proteus/facts.js'

// Proteus's candidate levels (docs/design/proteus-setup-layer.md §2, §7 step 3).

/** Weekday daily bars from closes, 21:00 UTC (the close), from a Monday. */
function barsOf(closes, { spread = 0.01, t0 = Date.parse('2022-01-03T21:00:00Z') } = {}) {
    const out = []
    let t = t0
    for (const c of closes) {
        while ([0, 6].includes(new Date(t).getUTCDay())) t += 86400000
        out.push({ timestamp: t / 1000, open: c, high: c * (1 + spread), low: c * (1 - spread), close: c, volume: 1e6 })
        t += 86400000
    }
    return out
}
function wiggle(n, level, amp = 0.03, seed = 5) {
    let s = seed
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5 }
    return Array.from({ length: n }, () => level * (1 + amp * rnd()))
}
const ramp = (a, b, n) => Array.from({ length: n }, (_, k) => a + (b - a) * (k + 1) / n)
/** Two years of chop, a run up, a fall, a rebound and a pullback — the shape of AVGO's December. */
const SHAPE = [...wiggle(520, 100), ...ramp(100, 140, 30), ...ramp(140, 105, 25), ...ramp(105, 125, 8), ...ramp(125, 116, 6)]
const BARS = barsOf(SHAPE)
const TODAY = new Date(BARS.at(-1).timestamp * 1000).toISOString().slice(0, 10)
const trade = (horizons) => ({ symbol: 'ACME', horizons })
const H = (key, verdict, pt, ends_on = '2027-06-30') => ({ key, verdict, pt, ends_on })

test('sessionsBetween counts weekdays; the default scale is the nearest by length', () => {
    assert.equal(sessionsBetween('2026-12-04', '2026-12-11'), 5)
    assert.equal(sessionsBetween('2026-12-04', '2026-12-05'), 0, 'a Saturday is no session')
    assert.deepEqual([5, 10, 11, 36, 37, 126, 127, 400].map(defaultScale), ['short', 'short', 'swing', 'swing', 'long', 'long', 'year', 'year'])
})

test('rrOf: reward over risk on each side; a stop or target on the wrong side is null', () => {
    assert.equal(rrOf(100, 90, 120), 2)
    assert.equal(rrOf(100, 110, 80, 'short'), 2)
    assert.equal(rrOf(100, 105, 120), null)
    assert.equal(rrOf(100, 90, 95, 'short'), null)
})

test('chartRows: two years of days, six of weeks, the week still trading left out', () => {
    const r = chartRows(BARS, BARS.at(-1).timestamp * 1000)
    assert.ok(r.day.length <= 2 * 262 + 5 && r.day.length > 400)
    assert.ok(r.week.length > 100)
    assert.ok(r.week.at(-1).date < r.day.at(-1).date, 'the last (unfinished) week is not a weekly bar yet')
    const friday = BARS.at(-1).timestamp * 1000 + 3 * 86400000
    assert.ok(chartRows(BARS, friday + 3 * 86400000).week.length >= r.week.length)
})

test('a BUY horizon: stops under the price, targets over it, the PT among them, a ladder of limits under the close', () => {
    const c = candidateLevels({ trade: trade([H('h1', 'buy', 135), H('h2', 'hold', 120)]), bars: BARS, facts: behaviourFacts(BARS), today: TODAY })
    assert.equal(c.horizons.length, 1, 'a HOLD horizon has no candidates')
    const h = c.horizons[0]
    assert.equal(h.side, 'long')
    assert.ok(h.stops.length >= 2)
    for (const s of h.stops.filter(x => !x.assumed)) assert.ok(s.price < c.close, `stop ${s.price} under ${c.close}`)
    for (const t of h.targets) assert.ok(t.price > c.close)
    assert.ok(h.targets.some(t => t.price === 135 && /Prometheus/.test(t.from)))
    const limits = h.entries.filter(e => e.kind === 'limit')
    assert.ok(limits.length > 0)
    for (const e of limits) assert.ok(e.price < c.close)
    const base = h.scenarios.find(s => s.id === 'day_base')
    assert.ok(base)
    for (const l of base.ladder) {
        assert.ok(LADDER.includes(l.rr))
        const E = h.entries.find(e => e.id === l.entry).price, S = h.stops.find(s => s.id === base.stop).price, T = h.targets.find(t => t.id === l.target).price
        assert.ok(Math.abs(rrOf(E, S, T) - l.rr) < 0.02, `the ladder's rung is the arithmetic: ${rrOf(E, S, T)} vs ${l.rr}`)
    }
    for (const [tId, r] of Object.entries(base.rr_now)) assert.equal(r, rrOf(c.close, h.stops.find(s => s.id === base.stop).price, h.targets.find(t => t.id === tId).price))
})

test('every price a scenario names is a listed candidate — the ids are the whole vocabulary', () => {
    const c = candidateLevels({ trade: trade([H('h1', 'buy', 135)]), bars: BARS, facts: behaviourFacts(BARS), today: TODAY })
    const h = c.horizons[0]
    const ids = new Set([...h.stops, ...h.targets, ...h.entries].map(x => x.id))
    for (const s of h.scenarios) {
        for (const id of [s.stop, s.entry, s.entry_now, ...s.targets, ...(s.ladder ?? []).flatMap(l => [l.entry, l.target])].filter(Boolean)) assert.ok(ids.has(id), `${s.id}: ${id}`)
    }
})

test('a SELL horizon mirrors it: stops over the price, targets under', () => {
    const c = candidateLevels({ trade: trade([H('h1', 'sell', 100)]), bars: BARS, facts: behaviourFacts(BARS), today: TODAY })
    const h = c.horizons[0]
    assert.equal(h.side, 'short')
    for (const s of h.stops.filter(x => !x.assumed)) assert.ok(s.price > c.close)
    for (const t of h.targets) assert.ok(t.price < c.close)
    for (const e of h.entries.filter(x => x.kind === 'limit')) assert.ok(e.price > c.close, 'a short\'s limit is over the price')
})

test('the noise check: from the start, or — the fall having EXCEEDED a normal one — from the rebound\'s high, flagged (§6 9)', () => {
    const facts = behaviourFacts(BARS)
    // Make the swing scale's fall an exceeded one, the short scale's a normal one.
    const f = structuredClone(facts)
    f.scales.swing.long = { ...f.scales.swing.long, exceeded: true, used: 1.3, noise_pct: 0.1, rebound: { best: { date: TODAY, price: 125 }, pct: 0.19, given_back: 0.45 } }
    f.scales.short.long = { ...f.scales.short.long, exceeded: false, noise_from_start: 90 }
    const c = candidateLevels({ trade: trade([H('h1', 'buy', 135)]), bars: BARS, facts: f, today: TODAY })
    const s = c.horizons[0].stops.find(x => x.chart === 'day' && !x.assumed)
    assert.equal(s.noise.swing.exceeded, true)
    assert.equal(s.noise.swing.beyond, null, 'past "the start" is moot once the fall exceeded it')
    assert.equal(s.noise.swing.normal_from_rebound, 112.5, '125 × (1 − 0.10)')
    assert.equal(s.noise.short.beyond, s.price <= 90)
    assert.ok(c.horizons[0].scenarios.find(x => x.id === 'day_base').exceeded_on.includes('swing'))
    const t = levelsText(c)
    assert.match(t, /swing: the fall EXCEEDED a normal one \(1\.3×\); from the rebound's high a normal one ends at 112\.5/)
})

test('levelsText: ids, prices and their sources; told never to use another number; no advice', () => {
    const c = candidateLevels({ trade: trade([H('h1', 'buy', 135)]), bars: BARS, facts: behaviourFacts(BARS), today: TODAY })
    const t = levelsText(c)
    assert.match(t, /^CANDIDATE LEVELS \(code's — pick from these; never another number\)/)
    assert.match(t, /HORIZON h1 — BUY \(long\) to 2027-06-30, \d+ sessions; default scale (long|year); Prometheus's target 135/)
    assert.match(t, /- S1 [\d.]+ \([\d.]+% from the close( — [\d.]+× the scale's normal stop)?\)/)
    assert.match(t, /- T\d 135 /)
    assert.match(t, /day_base: in now or lower, stop S\d/)
    assert.doesNotMatch(t, /should|recommend|likely/i)
    assert.equal(levelsText(null), 'CANDIDATE LEVELS: not read.')
})

test('nothing to work on → null; too few bars → null', () => {
    assert.equal(candidateLevels({ trade: null, bars: BARS, facts: null, today: TODAY }), null)
    assert.equal(candidateLevels({ trade: trade([H('h1', 'buy', 135)]), bars: BARS.slice(0, 30), facts: null, today: TODAY }), null)
})

test('a horizon already ended gets no candidates; a break entry names its chart', () => {
    const c = candidateLevels({ trade: trade([H('h1', 'buy', 135, TODAY), H('h2', 'buy', 135)]), bars: BARS, facts: behaviourFacts(BARS), today: TODAY })
    assert.deepEqual(c.horizons.map(h => h.key), ['h2'])
    for (const e of c.horizons[0].entries.filter(x => x.kind === 'break')) assert.ok(['day', 'week'].includes(e.chart))
})

test('the distances in σ (2026-12-08): the scale normal stop, each stop against it, each waiting entry in σ over the horizon', async () => {
    const { stopRoom, awaySigma, px } = await import('../../services/proteus/levels.js')
    const c = candidateLevels({ trade: trade([H('h1', 'buy', 135)]), bars: BARS, facts: behaviourFacts(BARS), today: TODAY })
    assert.ok(Object.keys(c.sigma).length > 0, 'each scale σ carried on the candidates')
    const t = levelsText(c)
    assert.match(t, /a stop is normally given [\d.]+% of the price/)
    assert.match(t, /× the scale's normal stop/)
    // The profile's own constants (stockProfile.engine SCALES): swing 1.73σ, a short's 2.10σ.
    assert.equal(Math.round(stopRoom({ swing: 0.1 }, 'swing', 'long') * 1000) / 1000, 0.173)
    assert.equal(Math.round(stopRoom({ swing: 0.1 }, 'swing', 'short') * 1000) / 1000, 0.21)
    assert.equal(stopRoom({}, 'swing'), null)
    // +35% over a year on a 60% yearly σ: ln(1.35) / 0.6 ≈ 0.5σ.
    assert.equal(awaySigma({ year: 0.6 }, 'year', { close: 32, price: 43.2, sessions: 252 }), 0.5)
    assert.equal(awaySigma({ year: 0.6 }, 'year', { close: 32, price: 43.2, sessions: 63 }), 1, 'a quarter: √(63/252) of the σ — twice as far')
    assert.equal(awaySigma({}, 'year', { close: 32, price: 43.2, sessions: 252 }), null)
    // A price under $1 keeps four decimals (TCRX at 0.1382 collapsed onto cents).
    assert.deepEqual([px(0.13824), px(12.3456), px(null)], [0.1382, 12.35, null])
})
