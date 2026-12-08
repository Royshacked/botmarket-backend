// HIS TRADE AS USERS SEE IT (docs/design/prometheus-company-layer.md §9.6) — one shape and one text, shared by the
// Forecast view's company page (situation/forecast.companyStory), Axl (get_company_view / ask_forecast) and the Forecast
// mode's answer to a company question. Never his question ids, never the network's machinery: what could move it, the
// odds, the dates, the price targets, and the story. Pure.

const pct = (p) => `${Math.round((p ?? 0) * 100)}%`
const sgn = (x) => (x >= 0 ? `+${x}` : `${x}`)

/** The trade for a client → `{ id, symbol, made_at, has_trade, illiquid, why, story, horizons: [...] }`, or null. Pure. */
export function tradeView(t) {
    if (!t) return null
    return {
        id: t.id, symbol: t.symbol, made_at: t.made_at, modeled_at: t.modeled_at ?? t.made_at, by: t.model !== 'code' ? 'prometheus' : t.trigger?.kind === 'rule_changed' ? 'rerated' : 'repriced',
        has_trade: t.has_trade, illiquid: t.illiquid === true, why: t.why, story: t.story, trigger: t.trigger?.kind ?? null,
        horizons: (t.horizons ?? []).map(h => ({
            ends_on: h.ends_on, verdict: h.verdict, conviction: h.conviction ?? null, decided_by: h.decided_by ?? null, breaks: h.breaks ?? null, quiet: h.quiet ?? null,
            pt: h.pt ?? null, pt_low: h.pt_low ?? null, pt_high: h.pt_high ?? null, implied_pct: h.implied_pct ?? null,
            scenarios: (h.scenarios ?? []).map(s => ({ key: s.key, label: s.label, direction: s.direction, p: s.p, price: s.price ?? null })),
            // His chance to rise / to fall on the horizon — the company page's opening lines (Roy, 2026-12-08).
            ...(h.scenarios?.length ? chances(h.scenarios) : { rise: null, fall: null }),
        })),
    }
}

/** A horizon's chance to rise and to fall: the odds of its paths up and of its paths down (flat in neither). Pure. */
export function chances(scenarios) {
    const sum = (d) => Math.round((scenarios ?? []).filter(s => s.direction === d).reduce((t, s) => t + (s.p ?? 0), 0) * 10000) / 10000
    return { rise: sum('up'), fall: sum('down') }
}

/** THE TRADE'S ODDS on a horizon — the one number users see beside a verdict (UI principles, Roy 2026-12-08): the summed
 *  chance of its scenarios that go the verdict's way (up for a BUY, down for a SELL); null for a HOLD or no scenarios. Pure. */
export function tradeOdds(h) {
    const dir = h?.verdict === 'buy' ? 'up' : h?.verdict === 'sell' ? 'down' : null
    const ps = (h?.scenarios ?? []).filter(s => s.direction === dir && Number.isFinite(s.p)).map(s => s.p)
    return dir && ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) * 1000) / 1000 : null
}

/** The trade in words (Axl, the Forecast mode). `price` today's, optional; `story: false` leaves the story out (a reader that
 * shows it already). Pure. */
export function tradeText(t, { price = null, story = true } = {}) {
    if (!t) return null
    const L = [`THE HOUSE'S TRADE ON ${t.symbol} (${String(t.modeled_at ?? t.made_at).slice(0, 10)}${t.model === 'code' ? (t.trigger?.kind === 'split' ? `, restated ${String(t.made_at).slice(0, 10)} for a stock split` : t.trigger?.kind === 'rule_changed' ? `, re-rated ${String(t.made_at).slice(0, 10)}: a BUY needs its paths up likelier than down, a SELL its paths down` : `, repriced ${String(t.made_at).slice(0, 10)} as the odds moved`) : ''}): ${t.has_trade ? 'A TRADE' : 'NO TRADE'} — ${t.why}${t.illiquid ? ' (illiquid: under the liquidity floor)' : ''}`]
    if (price) L.push(`Price now $${price}.`)
    for (const h of t.horizons ?? []) {
        L.push(`- to ${h.ends_on}: ${String(h.verdict).toUpperCase()}${h.pt ? ` · price target $${h.pt} (${sgn(h.implied_pct)}%, range $${h.pt_low}–$${h.pt_high})` : ' · nothing decides it in the window'}${h.conviction ? ` · ${h.conviction} conviction` : ''}`)
        if (h.decided_by) L.push(`  decided by: ${h.decided_by}`)
        for (const s of h.scenarios ?? []) L.push(`  · ${s.label} — ${pct(s.p)}${s.price ? `, $${s.price}` : ''}`)
        if (h.breaks) L.push(`  what breaks it: ${h.breaks}`)
    }
    if (story && t.story) L.push('', t.story)
    return L.join('\n')
}
