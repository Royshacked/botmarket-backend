// THE WINDOWS (docs/design/network-architecture.md §6, §10): NEAR, within 183 days of the week; FAR, 184 to 730 days. Nothing
// past 730 days. A question is NEAR or FAR by the day it is answered; an effect counts in the window it starts in (part 6).
// The ONE place these numbers live; the old network's horizon.js reads them from here.

export const NEAR_DAYS = 183
export const FAR_DAYS = 730
const DAY = 864e5

/** Whole days from one ISO day to another. Pure. */
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

/** The ISO day `days` after `from`. Pure. */
export const dayAfter = (from, days) => new Date(Date.parse(`${from}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** The window a day falls in, counted from the week → 'near' | 'far' | null (on or before the week, or past the far window). Pure. */
export function windowOf(week, day) {
    const d = daysBetween(week, day)
    if (!(d > 0)) return null
    return d <= NEAR_DAYS ? 'near' : d <= FAR_DAYS ? 'far' : null
}
