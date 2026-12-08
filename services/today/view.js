// TODAY'S LIST AS USERS SEE IT (docs/design/today-list.md §5; UI principles 1–3, Roy 2026-12-08): the day, and per pick
// its rank, company, the horizon's verdict and end, price → target and the gain, THE ODDS, the bottom line, and the setup's
// plans with their odds. Never how: no model, cost, gathered or skipped names (the admin reads the whole doc). Pure.

/** The day's list for a reader → `{ date, made_at, none_why, picks }`, or `{ date: null }` before the first. */
/** `seen`: the user opened THIS list (on any device) — the account's last opened date is its date. Pure. */
export const withSeen = (view, seenDate) => ({ ...view, seen: Boolean(view?.date) && seenDate === view.date })

export function todayView(list, { admin = false } = {}) {
    if (!list) return { date: null, made_at: null, none_why: null, picks: [] }
    if (admin) return list
    return {
        date: list.date, made_at: list.made_at, none_why: list.none_why ?? null,
        picks: (list.picks ?? []).map(p => ({
            rank: p.rank, symbol: p.symbol, name: p.name ?? null, line: p.line,
            verdict: p.verdict, ends_on: p.ends_on, price: p.price, pt: p.pt, gain_pct: p.gain_pct, odds: p.odds,
            plans: (p.plans ?? []).map(x => ({ id: x.id, label: x.label, way: x.way, entry: x.entry, stop: x.stop, target: x.target, fill: x.fill, target_first: x.target_first, state: x.state })),
        })),
    }
}
