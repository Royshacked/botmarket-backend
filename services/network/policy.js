// THE NETWORK'S SETTINGS (docs/design/network-architecture.md §10, §13): the knobs Roy turns as the budget grows, in one place.
// Each has a default for dev and an override in .env; nothing else in the network hard-codes them.
//
//   NETWORK_CALL_AT=0.6          the call: a side above this share…
//   NETWORK_CALL_LEAD=0.4        …this far ahead of the other…
//   NETWORK_CALL_RULE=or         …`or` (either is enough) or `and` (both) — Roy, 2026-12-12: "above 60% or above 40 diff"
//   NETWORK_COMPANY_GATE=up      companies are run only under an industry or theme with a call on these sides
//                                (`up`; `up,down`; `all` runs every company) — Roy, 2026-12-12: "company layer and questions
//                                will be only from industries or themes with up calls"
//   NETWORK_COMPANY_GATE_WINDOWS=near,far   …a call in these windows (`near`; `far`; `near,far`)
//   NEAR / FAR (Roy, 2026-12-13): an entity's story starts at its FIRST effect, not today; near = what acts in its first
//   NETWORK_NEAR_MONTHS=6        months (swing), far = what acts after them (long term), to NETWORK_FAR_END_MONTHS=24 from
//                                the week. An effect counts only WHILE IT ACTS — from its answer's day plus when it starts, for
//                                as long as it lasts (the answer's `starts` / `lasts`, in months):
//   NETWORK_STARTS_MONTHS=3      `months` (a few months later) · NETWORK_STARTS_NEXT_YEAR=12 `next_year` (`now` is 0)
//   NETWORK_LASTS_WEEKS=1        `weeks` · NETWORK_LASTS_QUARTERS=3 `quarters` · `years`: to the end
//   THE SECTORS' OWN VIEW (Roy, 2026-12-14 — the down lean: sectors were 1–24% their own questions, the rest the economy's):
//   NETWORK_SECTOR_MIN_OWN=8     a sector keeps at least this many open questions of its own (0: off)
//   NETWORK_ECONOMY_NORMAL=on    the US economy's measures are set on their NORMAL range, not today's pace: an ordinary
//                                reading moves nothing (off: today's pace, as every other entity)
//   THE WARNINGS (warnings.js; Roy, 2026-12-14): a window's chance of a LARGE fall (crisis) or rise (upside)…
//   NETWORK_WARN_AT=0.5          …at or past this (2026-12-14: "large" is a sum of many effects, reached in a quarter of all
//                                windows — at 0.5 about 7% warn; the old network's 0.25 warned on nearly every entity)…
//   NETWORK_WARN_RISE=0.15       …or up this much since last week, from NETWORK_WARN_RISE_FROM=0.35 or more
//   NETWORK_MARKET_RETURN=0.07   the market's NORMAL CLIMB a year (§9c step 4): the S&P 500's long-run PRICE return (about 7%;
//                                about 10% with dividends — our targets are prices). A stock's normal return is its beta × this
//                                (normalMove.service.js marketPart) — the market part of a user's return, never the market's news
//   PROTEUS_SETUP_VERDICTS=buy   Proteus draws setups on the trade's horizons with these verdicts (`buy`; `buy,sell`) — or
//                                on a horizon a user asked for (Roy, 2026-12-13: "one gate for now is up industry and buy
//                                trade"; mentor-house-setups.md)

const env = (name) => (process.env[name] ?? '').trim()
const num = (name, fallback) => { const v = Number(env(name)); return env(name) && Number.isFinite(v) ? v : fallback }

/** The settings in force → `{ call: { at, lead, rule }, companies: { gate: null | ['up', ...], windows }, windows: { near, end },
 *  timing: { starts, lasts }, setups: { verdicts } }`.
 *  Read at each use. */
export function policy() {
    const rule = env('NETWORK_CALL_RULE').toLowerCase() === 'and' ? 'and' : 'or'
    const gate = env('NETWORK_COMPANY_GATE').toLowerCase() || 'up'
    return {
        call: { at: num('NETWORK_CALL_AT', 0.6), lead: num('NETWORK_CALL_LEAD', 0.4), rule },
        companies: { gate: gate === 'all' ? null : gate.split(',').map(s => s.trim()).filter(s => s === 'up' || s === 'down'),
            windows: (env('NETWORK_COMPANY_GATE_WINDOWS').toLowerCase() || 'near,far').split(',').map(s => s.trim()).filter(s => s === 'near' || s === 'far') },
        windows: { near: Math.max(1, Math.round(num('NETWORK_NEAR_MONTHS', 6))), end: Math.max(2, Math.round(num('NETWORK_FAR_END_MONTHS', 24))) },
        timing: {
            starts: { now: 0, months: Math.max(0, Math.round(num('NETWORK_STARTS_MONTHS', 3))), next_year: Math.max(0, Math.round(num('NETWORK_STARTS_NEXT_YEAR', 12))) },
            lasts: { weeks: Math.max(1, Math.round(num('NETWORK_LASTS_WEEKS', 1))), quarters: Math.max(1, Math.round(num('NETWORK_LASTS_QUARTERS', 3))), years: Infinity },
        },
        own: { sector: Math.max(0, Math.round(num('NETWORK_SECTOR_MIN_OWN', 8))) },
        warn: { at: num('NETWORK_WARN_AT', 0.5), rise: num('NETWORK_WARN_RISE', 0.15), from: num('NETWORK_WARN_RISE_FROM', 0.35) },
        economyNormal: (env('NETWORK_ECONOMY_NORMAL').toLowerCase() || 'on') !== 'off',
        // `in_return`: the market's part in the expected return a user sees (Roy, 2026-12-16: "put it aside for one go" — off).
        market: { annual: num('NETWORK_MARKET_RETURN', 0.07), in_return: env('NETWORK_RETURN_MARKET').toLowerCase() === 'true' },
        setups: { verdicts: (env('PROTEUS_SETUP_VERDICTS').toLowerCase() || 'buy').split(',').map(s => s.trim()).filter(s => s === 'buy' || s === 'sell') },
    }
}

/**
 * Is a company run this week → true when the gate is off, or one of its parents (an industry or a theme) has a call on a
 * gated side in a gated window (near / far). `scored`: Map(code → the State's `scored`). Pure.
 */
export function companyOpen(company, scored, { gate, windows = ['near', 'far'] }) {
    if (!gate) return true
    return company.parents.some(p => gatedCall(scored.get(p), { gate, windows }) != null)
}

/** A score's call on a gated side in a gated window → `{ window, side, size, from }` (near first) or null. Pure. */
export function gatedCall(scored, { gate, windows = ['near', 'far'] }) {
    for (const w of windows) {
        const x = scored?.[w]
        if (x?.call && (!gate || gate.includes(x.call.side))) return { window: w, ...x.call, from: x.from ?? null }
    }
    return null
}

const TRUE = /^(1|true|yes|on)$/i
/**
 * THE HOUSE'S LAYERS ON (Prometheus, Proteus, For Today — their own loop since 2026-12-13, monitoring/houseLayers.monitor):
 * HOUSE_LAYERS=true. Unset, the old network's two switches decide as before (SITUATION_NETWORK and SITUATION_COMPANY both
 * on), so nothing changes until the setting is written — and switching the old network off then stops nothing of theirs.
 */
export function layersOn(env = process.env) {
    const v = String(env.HOUSE_LAYERS ?? '').trim()
    if (v) return TRUE.test(v)
    return TRUE.test(String(env.SITUATION_NETWORK ?? '').trim()) && TRUE.test(String(env.SITUATION_COMPANY ?? '').trim())
}
