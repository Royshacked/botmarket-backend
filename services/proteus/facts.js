// THE PRICE BEHAVIOUR FACTS — part of Proteus's input (docs/design/proteus-setup-layer.md §1; build step 2). Pure: daily
// bars in, the facts out. Code only, no model, no rule: what has ALREADY happened on each scale, said in the scale's own
// σ, for Proteus to judge from (§3 6 — no base rates, no lessons from other cases).
//
// Per scale (short / swing / long / year — stockProfile.engine SCALES, each its σ over its horizon), for each side:
//   the move against the side   from where it started (the side's extreme in the scale's window) to its far end — for a
//                               long, the fall from the high to the lowest low after it; for a short, the mirror;
//   used                        that move ÷ the scale's normal counter-move (its noise: the side's stop constant × σ now)
//                               — under 1 a pullback inside the scale's normal, over 1 the fall EXCEEDED it: a trend
//                               against the side on that scale, by the profile's own measure (§6 9);
//   the noise from the start    where a normal counter-move from the start would end — the level the agreed rule counts
//                               the stop from (§3 1);
//   the rebound                 from the far end to its best since, and how much of it was given back to now.
// Once for the bars: volume by phase on the swing scale's long side (the fall, the rebound, the pullback since), each
// against the 50 sessions before the fall began, and the heavy days in them (2× that or more); the ATR(14) against its
// median over the last year.
//
// Bars: `{ timestamp (s), open, high, low, close, volume? }`, oldest first. A scale without enough bars, or no σ, says
// `enough: false` — never a number borrowed from another scale.

import { SCALES, sigmaSeries } from '../stockProfile.engine.js'

/** The scales the facts are read on (the day scale has its own bars and no constant noise). */
export const FACT_SCALES = Object.freeze(['short', 'swing', 'long', 'year'])
/** How far back each scale looks for the start of the move: the bars its trades may last (its `cap`). */
export const WINDOW = Object.freeze({ short: 15, swing: 63, long: 189, year: 504 })
/** Volume: the sessions before the fall began it is measured against; a day this many times that is heavy. */
export const VOL_BASE = 50, HEAVY_X = 2
/** The ATR's length, and the sessions its normal (the median) is read over. */
export const ATR_N = 14, ATR_YEAR = 252

const fin = Number.isFinite
const r3 = (x) => (fin(x) ? Math.round(x * 1000) / 1000 : null)
const r2 = (x) => (fin(x) ? Math.round(x * 100) / 100 : null)
const day = (ts) => new Date(ts * 1000).toISOString().slice(0, 10)
const median = (xs) => { const v = xs.filter(fin).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null }

/** The ATR(14) in % of the close at every bar (null before it has 14 true ranges). Pure. */
export function atrSeries(bars, n = ATR_N) {
    const out = new Array(bars.length).fill(null)
    const tr = bars.map((b, i) => (i ? Math.max(b.high, bars[i - 1].close) - Math.min(b.low, bars[i - 1].close) : null))
    let sum = 0
    for (let i = 1; i < bars.length; i++) {
        sum += tr[i]
        if (i > n) sum -= tr[i - n]
        if (i >= n) out[i] = sum / n / bars[i].close
    }
    return out
}

/**
 * One side's move on one scale, from the side's extreme in the last `window` bars. `short` mirrors it: the rise from the
 * lowest low to the highest high after it. → the move, its share of the scale's noise, the rebound and what was given
 * back — or null when the window is empty.
 */
export function sideMove(bars, window, noisePct, short = false) {
    const n = bars.length
    if (n < 2 || !(noisePct > 0)) return null
    const from = Math.max(0, n - window)
    let s = from
    for (let i = from; i < n; i++) if (short ? bars[i].low < bars[s].low : bars[i].high > bars[s].high) s = i
    const start = short ? bars[s].low : bars[s].high
    let e = s
    for (let i = s; i < n; i++) if (short ? bars[i].high > bars[e].high : bars[i].low < bars[e].low) e = i
    const end = short ? bars[e].high : bars[e].low
    const move = short ? end / start - 1 : 1 - end / start
    // The rebound: from the far end, the best for the side since, and the close now against it.
    // From the session AFTER the far end (review: the far end's own high was read as a rebound when none followed).
    let b = e + 1 < n ? e + 1 : e
    for (let i = e + 1; i < n; i++) if (short ? bars[i].low < bars[b].low : bars[i].high > bars[b].high) b = i
    const best = short ? bars[b].low : bars[b].high, close = bars[n - 1].close
    const rebound = short ? 1 - best / end : best / end - 1
    const span = Math.abs(best - end)
    // The window's first bar as the start, with a bar before it at least as far: the move began before the window — its
    // real start is older than the scale looks.
    const before = s === from && from > 0 && (short ? bars[from - 1].low <= start : bars[from - 1].high >= start)
    return {
        start: { date: day(bars[s].timestamp), price: r2(start), sessions_ago: n - 1 - s },
        began_before_window: before,
        end: { date: day(bars[e].timestamp), price: r2(end), sessions_ago: n - 1 - e },
        move_pct: r3(move),
        noise_pct: r3(noisePct),
        used: r2(move / noisePct),
        exceeded: move > noisePct,
        noise_from_start: r2(short ? start * (1 + noisePct) : start * (1 - noisePct)),
        rebound: e === n - 1 ? null : {
            best: { date: day(bars[b].timestamp), price: r2(best) },
            pct: r3(rebound),
            given_back: span > 0 ? r2(Math.abs(best - close) / span) : null,
        },
    }
}

/** The facts on one scale: σ now, and each side's move (`long` the fall against a long, `short` the rise against a short). */
export function scaleFacts(bars, scale) {
    const cfg = SCALES[scale]
    if (!cfg || cfg.session) return { scale, enough: false, reason: 'no such scale' }
    if (!Array.isArray(bars) || bars.length < cfg.look + 2) return { scale, enough: false, reason: 'too_short' }
    const sig = sigmaSeries(bars, cfg, null).at(-1)
    if (!fin(sig) || sig <= 0) return { scale, enough: false, reason: 'no_sigma' }
    const w = WINDOW[scale] ?? cfg.cap
    return {
        scale, enough: true, label: cfg.label, per: cfg.per, sigma: r3(sig), window: w,
        long: sideMove(bars, w, cfg.stop * sig, false),
        short: sideMove(bars, w, (cfg.short_stop ?? cfg.stop) * sig, true),
    }
}

/**
 * Volume by phase on a long's move (the fall, the rebound, the pullback since), each the mean volume ÷ the mean of the
 * VOL_BASE sessions before the fall began, with the heavy days (HEAVY_X × that or more) in each. → null without volume.
 */
export function volumePhases(bars, move) {
    if (!move || !bars.some(b => b.volume > 0)) return null
    const n = bars.length
    const s = n - 1 - move.start.sessions_ago, e = n - 1 - move.end.sessions_ago
    const base = bars.slice(Math.max(0, s - VOL_BASE), s).map(b => b.volume).filter(v => v > 0)
    const ref = base.length ? base.reduce((a, v) => a + v, 0) / base.length : null
    if (!ref) return null
    const bIdx = move.rebound ? bars.findIndex((b, i) => i >= e && day(b.timestamp) === move.rebound.best.date) : -1
    const phase = (from, to) => {
        if (from < 0 || to < from) return null
        const rows = bars.slice(from, to + 1)
        if (!rows.length) return null
        const mean = rows.reduce((a, b) => a + (b.volume ?? 0), 0) / rows.length
        const heavy = rows.map((b, k) => ({ b, prev: bars[from + k - 1] }))
            .filter(({ b }) => b.volume >= HEAVY_X * ref)
            .map(({ b, prev }) => ({ date: day(b.timestamp), volume_x: r2(b.volume / ref), change_pct: prev ? r3(b.close / prev.close - 1) : null }))
        return { sessions: rows.length, volume_x: r2(mean / ref), heavy }
    }
    return {
        against: `the ${VOL_BASE} sessions before the fall began`,
        fall: phase(s + 1, e),
        rebound: bIdx > e ? phase(e + 1, bIdx) : null,
        since: bIdx >= 0 && bIdx < n - 1 ? phase(bIdx + 1, n - 1) : null,
    }
}

/** The ATR(14) now against its median over the last year. → `{ now_pct, normal_pct, ratio }` or null. */
export function atrNow(bars) {
    const a = atrSeries(bars)
    const now = a.at(-1), normal = median(a.slice(-ATR_YEAR - 1, -1))
    if (!fin(now) || !fin(normal) || normal <= 0) return null
    return { now_pct: r3(now), normal_pct: r3(normal), ratio: r2(now / normal) }
}

/** THE FACTS for one name's daily bars → `{ as_of, close, scales: { short, swing, long, year }, volume, atr }`. */
export function behaviourFacts(bars, { scales = FACT_SCALES } = {}) {
    if (!Array.isArray(bars) || !bars.length) return null
    const out = { as_of: day(bars.at(-1).timestamp), close: bars.at(-1).close, scales: {} }
    for (const s of scales) out.scales[s] = scaleFacts(bars, s)
    out.volume = out.scales.swing?.enough ? volumePhases(bars, out.scales.swing.long) : null
    out.atr = atrNow(bars)
    return out
}

const pc = (x) => (fin(x) ? `${(x * 100).toFixed(1)}%` : '—')
const px = (x) => (fin(x) ? `$${x}` : '—')

/** The facts in words — Proteus's input (§1). Plain facts; no lean, no advice. */
export function factsText(f, { side = 'long' } = {}) {
    if (!f) return 'PRICE BEHAVIOUR: not read.'
    const L = [`PRICE BEHAVIOUR (daily bars to ${f.as_of}, close ${px(f.close)}):`]
    for (const s of Object.values(f.scales)) {
        if (!s.enough) { L.push(`- ${s.scale}: too few bars to say.`); continue }
        const m = s[side === 'short' ? 'short' : 'long']
        if (!m) continue
        const what = side === 'short' ? 'rise' : 'fall'
        L.push(`- ${s.label} (σ ${pc(s.sigma)} a ${s.per}, the last ${s.window} sessions): the ${what} from ${px(m.start.price)} (${m.start.date}${m.began_before_window ? ` — it began before this window` : ''}) to ${px(m.end.price)} (${m.end.date}) is ${pc(m.move_pct)} — ${m.used}× this scale's normal counter-move (${pc(m.noise_pct)}; a normal one from the start ends at ${px(m.noise_from_start)})${m.exceeded ? ' — it EXCEEDED it: a trend against the ' + side + ' on this scale' : ''}.${m.rebound ? ` Since: to ${px(m.rebound.best.price)} (${m.rebound.best.date}, ${pc(m.rebound.pct)}), ${pc(m.rebound.given_back)} of that given back.` : ' It is at that end now.'}`)
    }
    const v = f.volume
    if (v) {
        const ph = (nm, p) => (p ? `${nm} ${p.sessions} sessions at ${p.volume_x}× volume${p.heavy.length ? ` (heavy: ${p.heavy.map(h => `${h.date} ${h.volume_x}×, ${pc(h.change_pct)}`).join('; ')})` : ''}` : null)
        L.push(`- Volume against ${v.against}: ${[ph('the fall', v.fall), ph('the rebound', v.rebound), ph('since', v.since)].filter(Boolean).join(' · ')}.`)
    }
    if (f.atr) L.push(`- The daily range: ATR ${pc(f.atr.now_pct)} now against ${pc(f.atr.normal_pct)} normal over the last year (${f.atr.ratio}×).`)
    return L.join('\n')
}
