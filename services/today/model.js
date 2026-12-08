// TODAY — THE JUDGE'S HAND-IN CHECKED (docs/design/today-list.md §4): only gathered companies, a real horizon of theirs,
// once each; a plain line users read (no prices, no percentages, no jargon, no house machinery); an empty day with its
// reason. Each pick gets the numbers the row shows, from the gathered block — never from him. Pure.

/** Words that name HOW the house works or its jargon — never in a user's line (UI principle 1). */
// Narrow on purpose: "EV" is also electric vehicles, "network" a company's business, "worth" plain English, "armed" too
// (Roy, 2026-12-08: allowed). The prompt asks for plain words wider than this; the code refuses only what is never plain.
export const MACHINERY = /(\bthe (?:house's |situation )?network\b|\bprometheus\b|\bproteus\b|\bpythia\b|σ|\bsigma\b|\bR:R\b|\bATR\b|\bexpected value\b)/i
/** A price or a percentage in the line (the row writes the numbers): $, %, "percent" / "per cent" / "pct", a number in
 *  dollars or cents, a decimal — but not a filing's item ("8-K item 2.02", review 2026-12-08: a good line refused). */
export const NUMBERS = /\$\s?\d|\d\s?%|\bper ?cent\b|\bpct\b|\d[\d,.]*\s?(?:dollars?|cents?|bucks)\b|(?<!\bitems? )\b\d+\.\d+/i

const str = (x, max = 400) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null)

/** The numbers a row shows for a pick, from its gathered block. Pure. */
export function snapshotOf(b, h) {
    return { price: b.price, as_of: b.as_of, verdict: h.verdict, ends_on: h.ends_on, pt: h.pt, gain_pct: h.gain_pct, odds: h.odds,
        plans: h.setup.plans.map(p => ({ id: p.id, label: p.label, way: p.way, entry: p.entry, stop: p.stop, target: p.target, fill: p.fill, target_first: p.target_first, state: p.state })) }
}

/** His hand-in `{ picks: [{ symbol, horizon, line }], none_why }` against the gathered `blocks` → `{ ok, value }` or
 *  `{ ok: false, reason }`. The order he gives is the rank. Pure. */
export function checkPicks(draft, { blocks }) {
    const picks = Array.isArray(draft?.picks) ? draft.picks : []
    if (!picks.length) {
        const why = str(draft?.none_why, 600)
        return why ? { ok: true, value: { picks: [], none_why: why } } : { ok: false, reason: 'no picks: say why nothing is for today (none_why), or pick' }
    }
    const bySym = new Map(blocks.map(b => [b.symbol, b]))
    const seen = new Set(), out = []
    for (const [i, p] of picks.entries()) {
        const sym = String(p?.symbol ?? '').toUpperCase().trim()
        const b = bySym.get(sym)
        if (!b) return { ok: false, reason: `pick ${i + 1}: ${sym || '(no symbol)'} is not one of today's companies` }
        if (seen.has(sym)) return { ok: false, reason: `pick ${i + 1}: ${sym} is picked twice — one pick a company` }
        seen.add(sym)
        const h = b.horizons.find(x => x.key === p.horizon)
        if (!h) return { ok: false, reason: `pick ${i + 1} (${sym}): horizon ${p?.horizon ?? '(none)'} is not one of its (${b.horizons.map(x => x.key).join(', ')})` }
        const line = str(p.line, 400)
        if (!line) return { ok: false, reason: `pick ${i + 1} (${sym}): the line users read is missing` }
        if (NUMBERS.test(line)) return { ok: false, reason: `pick ${i + 1} (${sym}): no prices or percentages in the line — the row writes the numbers beside it` }
        const m = line.match(MACHINERY)
        if (m) return { ok: false, reason: `pick ${i + 1} (${sym}): "${m[0]}" is not for users — plain words, never how the house works` }
        out.push({ rank: out.length + 1, symbol: sym, horizon: h.key, line, ...snapshotOf(b, h) })
    }
    return { ok: true, value: { picks: out, none_why: null } }
}
