// THE HOUSE'S SETUPS AS USERS SEE THEM (docs/design/proteus-setup-layer.md §6 6) — on the Forecast view's company page,
// one per horizon under the trade, live for everyone. Only setups resting on the LIVE trade (a setup on a superseded trade
// is not shown — its re-run is on its way). Never the machinery: no candidate ids, no questions, no EV, no blind setup.
// ODDS shown again, win / lose (Roy, 2026-12-13 — network-ui.md 12: "show them as usual win/lose and I'll decide about them
// after I'll see it"): `odds: { fill, win, lose }` — the target first, the stop first. Each horizon and the combined plan
// carry their `key`: what the company page's Build trade names (/api/setups/from-house).
// Pure.

/** → `{ made_at, horizons: [{ ends_on, side, setup, why, relation, relation_why, scenarios: [...] }], combined, conflict }`, or
 *  null. `combined` — the horizons' setups taken together (combine.js): each part its horizon's plan, its own stop, target and
 *  end, the position split equally by risk; `conflict` — set-up horizons facing both ways. */
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null)
/** A plan's odds → `{ fill, win, lose }` (win: its target first; lose: its stop first), or null. Pure. */
export const oddsOf = (o) => (o && (Number.isFinite(o.target_first) || Number.isFinite(o.stop_first)) ? { fill: r2(o.fill), win: r2(o.target_first), lose: r2(o.stop_first) } : null)

export function setupsView(doc, trade) {
    if (!doc || !trade || doc.trade_id !== trade.id) return null
    const plan = (s) => ({
        id: s.id, label: s.label,
        entry: { kind: s.entry.kind, price: s.entry.price, chart: s.entry.kind === 'break' ? ((s.entry.chart ?? s.stop.chart) === 'week' ? 'week' : 'day') : null },
        stop: s.stop.price, targets: (s.targets ?? []).map(t => t.price), rr: s.targets?.[0]?.rr ?? null,
        when: s.when?.kind === 'now' || !s.when ? { kind: 'now' } : { ...s.when },
        valid_until: s.valid_until, before: s.before ?? null, filled: s.filled ? { date: s.filled.date, price: s.filled.price } : null,
        odds: oddsOf(s.odds),
    })
    // A combined part's odds: its horizon's plan it was taken from (combine.js — the best by EV).
    const bestOf = (key) => [...((doc.horizons ?? []).find(h => h.key === key)?.scenarios ?? [])].sort((a, b) => (b.ev ?? -9) - (a.ev ?? -9))[0] ?? null
    const ends = new Map((doc.horizons ?? []).map(h => [h.key, h.ends_on]))
    return {
        made_at: doc.made_at,
        combined: doc.combined ? { key: 'combined', side: doc.combined.side, ends_on: doc.combined.ends_on,
            parts: doc.combined.scenarios.map(s => ({ ...plan(s), odds: oddsOf(s.odds ?? bestOf(s.from)?.odds), horizon_ends_on: ends.get(s.from) ?? s.time_exit, time_exit: s.time_exit, shared_entry: (s.merged?.length ?? 0) > 1 })) } : null,
        conflict: doc.conflict ? doc.conflict.map(c => ({ side: c.side, ends_on: c.ends_on })) : null,
        horizons: (doc.horizons ?? []).map(h => ({
            key: h.key, ends_on: h.ends_on, side: h.side, setup: h.setup === true, why: h.why ?? null,
            // Carried (a plan filled and still open — run.js): its own day, and each plan's fill (review 2026-12-06).
            carried: h.carried === true, made_at: h.made_at ?? doc.made_at,
            relation: h.relation ?? null, relation_why: h.relation_why ?? null,
            scenarios: (h.scenarios ?? []).map(plan),
        })),
    }
}
