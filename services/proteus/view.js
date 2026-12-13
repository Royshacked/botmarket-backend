// THE HOUSE'S SETUPS AS USERS SEE THEM (docs/design/proteus-setup-layer.md §6 6) — on the Forecast view's company page,
// one per horizon under the trade, live for everyone. Only setups resting on the LIVE trade (a setup on a superseded trade
// is not shown — its re-run is on its way). Never the machinery: no candidate ids, no questions, no EV, no blind setup —
// and no odds (Roy, 2026-12-06: "remove the chance"; the spec shows users none).
// Pure.

/** → `{ made_at, horizons: [{ ends_on, side, setup, why, relation, relation_why, scenarios: [...] }], combined, conflict }`, or
 *  null. `combined` — the horizons' setups taken together (combine.js): each part its horizon's plan, its own stop, target and
 *  end, the position split equally by risk; `conflict` — set-up horizons facing both ways. */
export function setupsView(doc, trade) {
    if (!doc || !trade || doc.trade_id !== trade.id) return null
    const plan = (s) => ({
        id: s.id, label: s.label,
        entry: { kind: s.entry.kind, price: s.entry.price, chart: s.entry.kind === 'break' ? ((s.entry.chart ?? s.stop.chart) === 'week' ? 'week' : 'day') : null },
        stop: s.stop.price, targets: (s.targets ?? []).map(t => t.price), rr: s.targets?.[0]?.rr ?? null,
        when: s.when?.kind === 'now' || !s.when ? { kind: 'now' } : { ...s.when },
        valid_until: s.valid_until, filled: s.filled ? { date: s.filled.date, price: s.filled.price } : null,
    })
    const ends = new Map((doc.horizons ?? []).map(h => [h.key, h.ends_on]))
    return {
        made_at: doc.made_at,
        combined: doc.combined ? { side: doc.combined.side, ends_on: doc.combined.ends_on,
            parts: doc.combined.scenarios.map(s => ({ ...plan(s), horizon_ends_on: ends.get(s.from) ?? s.time_exit, time_exit: s.time_exit, shared_entry: (s.merged?.length ?? 0) > 1 })) } : null,
        conflict: doc.conflict ? doc.conflict.map(c => ({ side: c.side, ends_on: c.ends_on })) : null,
        horizons: (doc.horizons ?? []).map(h => ({
            ends_on: h.ends_on, side: h.side, setup: h.setup === true, why: h.why ?? null,
            // Carried (a plan filled and still open — run.js): its own day, and each plan's fill (review 2026-12-06).
            carried: h.carried === true, made_at: h.made_at ?? doc.made_at,
            relation: h.relation ?? null, relation_why: h.relation_why ?? null,
            scenarios: (h.scenarios ?? []).map(plan),
        })),
    }
}
