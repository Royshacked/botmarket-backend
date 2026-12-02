// LIVE RISK of a book (atlas-on-network.md §8, §10 step 8; Roy 2026-12-02).
//
//   R1  the fall from the PEAK, live — a return index the review's daily read steps forward (money a tranche or an add
//       brings in is a flow, not a gain), its high-water mark kept on the book's record. At ⅔ of the most the mandate
//       may fall: said, one action recommended. At the limit: de-risk, the tactical part first. The user confirms —
//       nothing is sold on the line alone. Replaces "book down 8pt since the last look", which forgot every loss once a
//       review reset the fingerprint.
//   R2  stops by PART — a tactical name keeps a price stop in its own σ (Proteus v2's constant on the quarterly scale,
//       √2 wider for a far-window book; Roy: fixed at entry, not trailed); a core name or ETF has none and leaves on its
//       thesis (the review's coverage triggers).
//   R3  the build's limits, re-checked WEEKLY on the live weights: the stresses, a third of the book per industry or
//       theme, a third of the tactical part per story, and the core's band (5/25: ±5pt or a quarter of its target,
//       whichever is tighter — Roy). A breach is a review trigger with a trim recommended; the tactical part is never
//       rebalanced to target — a winner runs while the network still calls it.
//
// Every trigger's LABEL is stable for its condition (the doorbell's ratchet dedups on it — _eventSig); the figure of
// the day rides in `detail`.
//
// Pure, except the tactical stop's read of the stock's profile (stopFor), injectable.

import { levelsFor } from './stockProfile.service.js'
import { themeName } from './allocationChecks.service.js'

export const DAY_MS = 24 * 60 * 60 * 1000
/** R1's early line: this share of the most the book may fall. */
export const WARN_AT = 2 / 3
/** R3 runs this often. */
export const WEEKLY_MS = 7 * DAY_MS
/** R3's story cap (the build's: a third of the tactical part). The theme cap is the build's (allocationChecks.THEME_SHARE). */
export const STORY_CAP = 1 / 3
/** The core's band (5/25, the tighter of the two). */
export const BAND_POINTS = 0.05
export const BAND_SHARE = 0.25
/** R2: a far-window book holds about twice as long — √2 the quarterly σ stop. */
export const FAR_STOP_FACTOR = Math.SQRT2

const pct = (x) => `${Math.round(x * 100)}%`
const r4 = (x) => Math.round(x * 10000) / 10000

// ─── R1 ───────────────────────────────────────────────────────────────────────

/**
 * Step the book's return index: `value` = the holdings' market value now, `cost` = what was paid for them. The day's
 * return is (value − the new money since the last step) ÷ the last value — a tranche, an add or a trim moves the cost,
 * not the index. The first read (or a book back from empty) starts it at 1. → `{ index, peak, value, cost, at }`. Pure.
 */
export function stepTrack(prev, { value, cost }, now = Date.now()) {
    if (!(value > 0) || !(cost > 0)) return prev ?? null
    if (!prev || !(prev.value > 0)) return { index: 1, peak: 1, value, cost, at: now }
    const flow = cost - prev.cost
    const r = (value - flow) / prev.value
    if (!(r > 0) || !Number.isFinite(r)) return { ...prev, value, cost, at: now }
    const index = r4(prev.index * r)
    return { index, peak: Math.max(prev.peak, index), value, cost, at: now }
}

/** How far the book is below its peak, a fraction (0 at the peak). Pure. */
export const fallFromPeak = (track) => (track?.peak > 0 ? Math.max(0, 1 - track.index / track.peak) : 0)

/** R1's triggers against the mandate's most it may fall (a fraction, or null — then nothing to measure). Pure. */
export function fallTriggers(track, maxFall) {
    if (!(maxFall > 0) || !track) return []
    const fall = fallFromPeak(track)
    const detail = `${pct(fall)} below its peak; the mandate allows ${pct(maxFall)}`
    if (fall >= maxFall) {
        return [{ kind: 'drawdown', severity: 'high', label: `the book is at the ${pct(maxFall)} it may fall from its peak — recommend de-risking, the tactical part first, the core last`, detail }]
    }
    if (fall >= WARN_AT * maxFall) {
        return [{ kind: 'drawdown', severity: 'medium', label: `the book is past two-thirds of the ${pct(maxFall)} it may fall from its peak — say it, and recommend one action`, detail }]
    }
    return []
}

// ─── R2 ───────────────────────────────────────────────────────────────────────

/**
 * A TACTICAL holding's stop at `price`: the house's quarterly-scale stop (Proteus v2 — a constant × the stock's σ over a
 * quarter), × √2 on a far-window book. → `{ price, pct }` (pct a fraction), or null when the profile cannot say (too
 * little history) — the plan then says the name has no stop. A core holding is never asked. `deps.levels` for tests.
 */
export async function stopFor(asset, price, { window = 'far', deps = {} } = {}) {
    if (!(price > 0)) return null
    const levels = deps.levels ?? levelsFor
    const lv = await Promise.resolve(levels(asset, 1, { horizon: 'long term', side: 'long' })).catch(() => null)
    const base = Number(lv?.stop?.pct)
    if (!lv?.enough || !(base > 0)) return null
    const dist = Math.min(0.6, base * (window === 'far' ? FAR_STOP_FACTOR : 1))
    return { price: Math.round(price * (1 - dist) * 100) / 100, pct: r4(dist) }
}

// ─── R3 ───────────────────────────────────────────────────────────────────────

/** The core's band around its target share (5/25: ±5pt or a quarter of the target, whichever is tighter). Pure. */
export const coreBand = (target) => Math.min(BAND_POINTS, BAND_SHARE * Math.max(0, Number(target) || 0))

/**
 * The live book as the build's checks read a plan: each holding IN POSITION, its share of what is held now, its part
 * and sleeve. Pending holdings (a tranche to come, an entry not filled) are left out — they hold nothing yet. Pure.
 */
export function liveRows(state) {
    return (state?.ideas ?? [])
        .filter(i => ['long', 'short'].includes(i?.status) && Number(i.actualWeight) > 0)
        .map(i => ({ asset: i.asset, allocationRatio: Number(i.actualWeight), book: i.book ? { ...i.book } : null }))
}

/**
 * The industries holding more than `cap` of the LIVE book (`rows` = `{ asset, weight }`, weight a share of the book;
 * `industries` = industryClassification's `{ SYM: { code, name } }`) → `[{ industry, weight, assets }]`. The build's cap
 * caps at the plan; this only says the live book drifted past it. Unclassified names are never counted. Pure.
 */
export function industryOver(rows, industries = {}, cap = 1 / 3) {
    const by = new Map()
    for (const r of rows) {
        const c = industries?.[String(r.asset).toUpperCase()]
        if (!c?.code) continue
        const cur = by.get(c.code) ?? { industry: c.name ?? c.code, weight: 0, assets: [] }
        cur.weight += r.weight > 0 ? r.weight : 0
        cur.assets.push(r.asset)
        by.set(c.code, cur)
    }
    return [...by.values()].filter(x => x.weight > cap + 1e-9).sort((a, b) => b.weight - a.weight)
}

/**
 * The weekly re-check's triggers from the build's checks run on the live rows (`checks` = runChecks' output) and the
 * industry cap's (`capped` = applyIndustryLimits' capped list). Stable labels; the day's figures in `detail`. Pure.
 */
export function weeklyTriggers({ checks = null, capped = [], maxFall = null } = {}) {
    const out = []
    if (!checks) return out
    const worst = (checks.stress ?? []).reduce((a, b) => (b.fall > (a?.fall ?? -Infinity) ? b : a), null)
    if (maxFall > 0 && worst && worst.fall > maxFall) {
        out.push({ kind: 'limits', severity: 'high', label: `${worst.label}, replayed on the live book, falls past the ${pct(maxFall)} it may fall — recommend a trim (most of it: ${worst.worst.join(', ')})`, detail: `about ${pct(worst.fall)}` })
    }
    for (const c of capped ?? []) {
        out.push({ kind: 'limits', severity: 'medium', label: `${c.industry ?? c.name ?? 'an industry'} holds more than a third of the book — recommend a trim (${(c.assets ?? []).join(', ')})`, detail: c.weight != null ? pct(c.weight) : null })
    }
    for (const b of checks.themes ?? []) {
        out.push({ kind: 'limits', severity: 'medium', label: `the ${themeName(b.sleeve)} theme holds more than a third of the book through its members — recommend a trim (${b.assets.join(', ')})`, detail: pct(b.weight) })
    }
    for (const s of (checks.stories ?? []).filter(x => x.share > STORY_CAP)) {
        out.push({ kind: 'limits', severity: 'medium', label: `one story carries more than a third of the tactical part — "${String(s.question).replace(/\?$/, '').slice(0, 100)}?" (${s.assets.join(', ')})`, detail: pct(s.share) })
    }
    const split = checks.split, core = checks.parts?.core
    if (split && Number.isFinite(core) && Math.abs(core - split.core) > coreBand(split.core)) {
        out.push({ kind: 'rebalance', severity: 'medium', label: `the core is outside its band around ${pct(split.core)} — recommend rebalancing it back to target (the tactical part is not rebalanced)`, detail: `core ${pct(core)} of the money in holdings` })
    }
    return out
}
