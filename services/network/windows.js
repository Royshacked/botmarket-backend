// THE TIMELINE (docs/design/network-architecture.md §6, §10; Roy, 2026-12-12: "we have the timings — we don't need this
// division", and no limit on how far ahead): every answer moves its entity's value on the day it is known, counted in whole
// MONTHS from the week; a reading at any date counts everything decided by then. The new network has no windows.
// NEAR_DAYS / FAR_DAYS / windowOf stay for the OLD network only (situation/horizon.js reads them from here).

export const NEAR_DAYS = 183
export const FAR_DAYS = 730
const DAY = 864e5

/** Whole days from one ISO day to another. Pure. */
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

/** The forward test starts with this week ([Roy], 2026-12-13): from it a week's calls are written once (grade.js, store.js). */
export const FORWARD_FROM = '2026-12-18'
/** Is this week's record frozen. Pure. */
export const frozen = (week) => week >= FORWARD_FROM
/** A step asked to run a frozen week again → throws (the forward test's record is written once). */
export function refuseRedo(week, redo) {
    if (redo && frozen(week)) throw new Error(`the week of ${week} is frozen (the forward test from ${FORWARD_FROM}): it is not run again`)
}
/** The ISO day `days` after `from`. Pure. */
export const dayAfter = (from, days) => new Date(Date.parse(`${from}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** The window a day falls in, counted from the week → 'near' | 'far' | null (on or before the week, or past the far window). Pure. */
export function windowOf(week, day) {
    const d = daysBetween(week, day)
    if (!(d > 0)) return null
    return d <= NEAR_DAYS ? 'near' : d <= FAR_DAYS ? 'far' : null
}

/** A month of the timeline, in days. */
export const MONTH_DAYS = 30.44

/**
 * The month of the timeline a day falls in, counted from the week → 1, 2, ... A day on or before the week (a question past
 * its day and still open) is month 1: it is known from the week on. Pure.
 */
export const monthOf = (week, day) => Math.max(1, Math.ceil(daysBetween(week, day) / MONTH_DAYS))

