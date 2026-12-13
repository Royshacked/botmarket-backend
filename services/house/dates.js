// SMALL SHARED RULES of the house's work (moved out of the old situation network's folder on 2026-12-13): a real calendar
// date, a lower_snake key, and today in New York. The old network's modules re-export them from here until the switch.

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** A lower_snake key, 1–40 characters (an answer's key, a scenario's). */
export const KEY = /^[a-z0-9_]{1,40}$/
/** Is `d` a real YYYY-MM-DD date (not 2026-02-30). Pure. */
export const realDate = (d) => {
    if (typeof d !== 'string' || !DATE.test(d)) return false
    const t = new Date(`${d}T00:00:00Z`)
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d
}
/** Today (or `d`) as YYYY-MM-DD in New York — the market's day. */
export const etToday = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
