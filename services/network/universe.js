// THE COMPANIES THAT COUNT (docs/design/network-architecture.md §7a): which listed companies are counted in an industry's or a
// theme's move. A common share (not a preferred or a note), a market cap of at least MIN_CAP, and trading at least
// MIN_DOLLAR_VOLUME a day. The old network's company look uses the same rules from here (situation/companyLook.js).

export const MIN_CAP = 300e6, MIN_DOLLAR_VOLUME = 1e6, DOLLAR_VOLUME_DAYS = 60

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null }

/**
 * A common share, not a preferred or a note (Roy, 2026-11-27): the engine's universe carries ~43 of those with their
 * parent's market cap (Athene's 7.25% preferred, Fifth Third's FITB-PM, Xcel's notes due 2085). Out: a `-P…` symbol, a
 * name with a coupon (`7.250%`), preferred, depositary shares, notes, debentures, subordinated, capital securities. Share
 * classes (BRK-A, BF-B, MOG-A) stay. Pure.
 */
export function isCommon(c) {
    if (/-P[A-Z]?$/i.test(String(c.symbol ?? ''))) return false
    return !/\d(?:\.\d+)?\s?%|\bpfd\b|preferred (?:stock|shares|units|securities)|perp(?:etual)?\.? pfd|depositary shares|\bnotes?\b(?: due)?|\bdebentures?\b|subordinat|cap(?:ital)? secs?\b|\btrust preferred\b/i.test(String(c.name ?? ''))
}

/**
 * How much it trades: the median close × volume over the last DOLLAR_VOLUME_DAYS bars on or before `asOf` → a number, or
 * null without a bar. Its OWN prices only — never its basket's (2026-12-08: ANT, listed Nov 19, had bars past its basket
 * line's last day, so the price step came back null and a $1.5T company read as illiquid). Pure.
 */
export function dollarVolume(px, asOf) {
    const dates = px?.dates ?? []
    let end = dates.length - 1
    while (end >= 0 && dates[end] > asOf) end--
    const dv = []
    for (let i = Math.max(0, end - DOLLAR_VOLUME_DAYS + 1); i <= end; i++) if (px.close?.[i] > 0 && px.volume?.[i] > 0) dv.push(px.close[i] * px.volume[i])
    return dv.length ? median(dv) : null
}
