// TODAY'S LIST AS USERS SEE IT (docs/design/today-list.md §5; UI principles 1–3, Roy 2026-12-08): the day, and per pick
// its rank, company, the horizon's verdict and end, price → target and the gain, THE ODDS, the bottom line, and the setup's
// plans with their odds. Never how: no model, cost, gathered or skipped names (the admin reads the whole doc). Pure.

/** The day's list for a reader → `{ date, made_at, none_why, picks }`, or `{ date: null }` before the first. */
/** `seen`: the user opened THIS list (on any device) — the account's last opened date is its date. Pure. */
export const withSeen = (view, seenDate) => ({ ...view, seen: Boolean(view?.date) && seenDate === view.date })

/**
 * THE GUARD (2026-12-14; the fix is the re-make, layer.js): a pick whose LIVE trade changed after the list was made — a
 * new trade, or its horizon no longer BUY / SELL — is under review until the list is re-made. `trades` the live trades. Pure.
 */
export function underReview(list, trades = []) {
    const bySym = new Map((trades ?? []).map(t => [t.symbol, t]))
    return new Set((list?.picks ?? []).filter(p => {
        const t = bySym.get(p.symbol)
        if (!t) return true
        if (String(t.made_at) <= String(list.made_at)) return false
        return !(t.horizons ?? []).some(h => h.ends_on === p.ends_on && h.verdict === p.verdict)
    }).map(p => p.symbol))
}

export function todayView(list, { admin = false, review = new Set() } = {}) {
    if (!list) return { date: null, made_at: null, none_why: null, picks: [] }
    if (admin) return { ...list, under_review: [...review] }
    return {
        date: list.date, made_at: list.made_at, none_why: list.none_why ?? null,
        picks: (list.picks ?? []).map(p => ({
            rank: p.rank, symbol: p.symbol, name: p.name ?? null, line: p.line, under_review: review.has(p.symbol),
            verdict: p.verdict, ends_on: p.ends_on, price: p.price, pt: p.pt, gain_pct: p.gain_pct, odds: p.odds,
            plans: (p.plans ?? []).map(x => ({ id: x.id, label: x.label, way: x.way, entry: x.entry, stop: x.stop, target: x.target, fill: x.fill, target_first: x.target_first, state: x.state })),
        })),
    }
}
