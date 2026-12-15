// THE WARNINGS (Roy, 2026-12-14: "there were warnings against a possible crisis or a possible very positive move — if there
// are any"): read by code from an entity's score, no model. In a window (near / far), its chance of a LARGE move:
//
//   crisis   its chance of a large FALL is at or past NETWORK_WARN_AT, or rose NETWORK_WARN_RISE or more since last week to
//            at least NETWORK_WARN_RISE_FROM
//   upside   the same for a large RISE
//
// Each says which questions carry it (its window's events that push that way, the strongest first). Every entity with a value
// of its own can have one (a sector, an industry, a theme, a company); the old network warned on the market and sectors only.

import { policy } from './policy.js'

/** The events named as carrying a warning. */
export const CARRIERS = 3
const r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000)

/**
 * An entity's warnings this week → `[{ kind, window, p, was, rise, carried_by: [event id] }]`: `latest` its State's `scored`,
 * `before` last week's (or null). Large is the score's third size. `at` / `rise`: the settings' (policy().warn). Pure.
 */
export function warningsOf(latest, before = null, { at, rise, from = 0 } = policy().warn) {
    if (!latest) return []
    const out = []
    for (const window of ['near', 'far']) {
        const w = latest[window]
        if (!w) continue
        for (const [kind, side, sign] of [['crisis', 'lose', -1], ['upside', 'win', 1]]) {
            const p = w[side]?.[2] ?? null, was = before?.[window]?.[side]?.[2] ?? null
            if (p == null) continue
            const up = was == null ? null : p - was
            if (p < at && !(up != null && up >= rise && p >= from)) continue
            // The window's own movers (a score from before 2026-12-14 has none: the whole horizon's).
            const carried_by = (w.events ?? latest.events ?? []).filter(e => Math.sign(e.v) === sign).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, CARRIERS).map(e => e.event)
            out.push({ kind, window, p: r3(p), was: r3(was), rise: r3(up), carried_by })
        }
    }
    return out
}

/**
 * The States of one entity → its warnings now: the latest scored week against the one before it — only a week a whole run
 * closed (`scored.final`), so a jump is the week's news and not a sample or a re-score (2026-12-14: the sample week of
 * 2026-12-11 made 130 false jumps). Pure.
 */
export function latestWarnings(states) {
    const scored = [...states].filter(s => s.scored).sort((a, b) => b.week.localeCompare(a.week))
    return warningsOf(scored[0]?.scored ?? null, scored[1]?.scored?.final ? scored[1].scored : null)
}
