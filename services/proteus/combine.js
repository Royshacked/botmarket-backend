// THE COMBINED SETUP (Roy, 2026-12-13): when two or more of a trade's horizons have a setup on the same side, one plan
// that takes them together — each horizon a PART with its own stop, target and time exit, the position split equally
// by risk (so the plan's R is the parts' mean). Built by code from his setups: no new judgment, no new number (an
// entry is only ever one of his). Entries of one kind close together (within MERGE_OF_RISK of the smaller part's risk,
// or the same candidate level) are one entry — the part that fills first sets it. Opposite sides → no combination,
// only the conflict named. Shown beside the horizons' setups, paper-tracked and graded like one (relation `together`).
// Pure.

/** Two entries are one when they are this close, as a share of the smaller part's risk (entry to stop). */
export const MERGE_OF_RISK = 0.25
export const COMBINED_KEY = 'combined'

const rrOf = (entry, stop, target) => (Math.abs(entry - stop) > 0 ? Math.round(Math.abs(target - entry) / Math.abs(entry - stop) * 100) / 100 : null)
const risk = (s) => Math.abs((s.entry?.price ?? 0) - (s.stop?.price ?? 0))
/** A horizon's plan for the combination: its best by expected value (alternatives fill one; `together` all are his). */
const best = (h) => [...(h.scenarios ?? [])].filter(s => s.entry && s.stop && s.targets?.length).sort((a, b) => (b.ev ?? -Infinity) - (a.ev ?? -Infinity))[0] ?? null

/** Of entries of one kind, the one that fills first: a long limit (a buy on a dip) the highest, a long break the lowest. */
function fillsFirst(entries, kind, side) {
    const up = (side === 'long') === (kind === 'limit')
    return [...entries].sort((a, b) => (up ? b.price - a.price : a.price - b.price))[0]
}

/**
 * A setup doc → `{ combined }` the horizon-shaped plan (key COMBINED_KEY, relation `together`, one scenario a part, each
 * with its own `time_exit`, `from` its horizon), `{ conflict }` when the set-up horizons face both ways, or null (fewer
 * than two set up). A carried horizon (a fill open) is left out: it is already a position.
 */
export function combineSetups(doc) {
    const hs = (doc?.horizons ?? []).filter(h => h.setup && !h.carried && best(h))
    if (hs.length < 2) return null
    const sides = [...new Set(hs.map(h => h.side))]
    if (sides.length > 1) return { conflict: hs.map(h => ({ key: h.key, side: h.side, ends_on: h.ends_on })) }
    const side = sides[0]
    const parts = hs.map(h => ({ h, s: best(h) }))
    // Group entries: same kind and the same level, or close by the smaller risk.
    const groups = []
    for (const p of parts) {
        const g = groups.find(x => x.kind === p.s.entry.kind && x.parts.some(o => (o.s.entry.id && o.s.entry.id === p.s.entry.id)
            || Math.abs(o.s.entry.price - p.s.entry.price) <= MERGE_OF_RISK * Math.min(risk(o.s), risk(p.s))))
        if (g) g.parts.push(p); else groups.push({ kind: p.s.entry.kind, parts: [p] })
    }
    const scenarios = []
    for (const g of groups) {
        const entry = g.parts.length > 1 ? fillsFirst(g.parts.map(p => p.s.entry), g.kind, side) : g.parts[0].s.entry
        for (const { h, s } of g.parts) {
            scenarios.push({
                // A shared entry moves a part's risk : reward a little — worked out again on the entry it takes.
                id: h.key, from: h.key, label: s.label ?? null, entry: { ...entry }, stop: { ...s.stop },
                targets: s.targets.map(t => ({ ...t, rr: rrOf(entry.price, s.stop.price, t.price) ?? t.rr ?? null })),
                when: s.when ?? { kind: 'now' }, valid_until: s.valid_until ?? h.time_exit ?? h.ends_on, time_exit: h.time_exit ?? h.ends_on,
                merged: g.parts.length > 1 ? g.parts.map(p => p.h.key) : null,
            })
        }
    }
    const last = (k) => hs.map(h => h[k] ?? h.ends_on).sort().at(-1)
    return {
        combined: {
            key: COMBINED_KEY, side, setup: true, relation: 'together', scale: COMBINED_KEY, from: hs.map(h => h.key),
            ends_on: last('ends_on'), time_exit: last('time_exit'), as_of: doc.as_of, scenarios,
        },
    }
}
