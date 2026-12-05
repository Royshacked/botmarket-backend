/**
 * A COMPANY, as Axl reads it (docs/design/axl-one-voice.md §2–§4, Roy 2026-11-21): the house's work on it, read only.
 *
 *   trade       THE HOUSE ANALYST'S TRADE on the company (prometheus/store.liveTrade) — since 2026-12-05 the house's only
 *               read on a company (prometheus-company-layer.md §11: the old coverage ended). A name with none is OFFERED
 *               the forecast (§10), never queued from here.
 *   technicals  the stored profile's scales, or built now (code only, one daily fetch, seconds) — stockProfile.profileFor.
 *   forecast    THE HOUSE'S FORECAST on the name (Roy, 2026-12-03) — the Forecast view's own company read
 *               (situation/forecast.companyStory): the call and odds near and far, the week's written story, what could
 *               lift it and what could sink it. Read only, no model.
 *
 * Built as a factory so the tests run it with stand-ins.
 */

import { tradeText } from './prometheus/view.js'
import { profileFor } from './stockProfile.service.js'
import { profileBrief } from './stockProfile.format.js'

const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/

// ─── What Axl reads — pure ─────────────────────────────────────────────────────────────────────────────────────────────

const day = (d) => (d ? String(d instanceof Date ? d.toISOString() : d).slice(0, 10) : null)

/** His trade on the company, or the offer when he has none. Pure — exported for testing. */
export function prometheusBlock(p) {
    if (p.trade) return `THE HOUSE'S TRADE (the house's analyst's trade on the company, dated; give its targets as the house's, never as advice; its story is the forecast's, above):\n${tradeText(p.trade, { story: false })}`
    // Not covered (prometheus-company-layer.md §10; Roy, 2026-12-04: "Axl offers"): plain facts, no view, and the offer —
    // nothing is queued from here.
    if (p.error) return `THE HOUSE'S TRADE: could not be read just now (${p.error}) — say so; do not call the name uncovered.`
    return "THE HOUSE'S TRADE: none — the house's analyst has not worked this company up. Give plain facts only (what it does, the price, the next print), no view of the house's, and OFFER to ask the forecast about it (the Forecast mode in the prompt box) for the analyst's work-up. Never say it is being worked up."
}

/** The view → the text Axl reads. Pure — exported for testing. */
export function formatCompanyView(v) {
    const covBlock = prometheusBlock(v.prometheus ?? {})
    const fc = formatForecast(v.forecast)
    const tech = v.technicals.profile
        ? `OUR TECHNICAL PROFILE (measured from the candles, ${day(v.technicals.profile.built?.swing) ?? 'recent'}):\n${profileBrief(v.technicals.profile, { scales: TECH_SCALES })}`
        : `OUR TECHNICAL PROFILE: not available${v.technicals.error ? ` (${v.technicals.error})` : ''}.`
    return [
        `THE HOUSE'S WORK ON ${v.symbol} — say each part as the house's (the house's forecast / the analyst's / our technical read), dated; your own reading (news, web, knowledge) as yours, never blurred into it.`,
        fc, covBlock, tech,
    ].join('\n\n')
}

const pctOf = (p) => (typeof p === 'number' ? `${Math.round(p * 100)}%` : 'n/a')
const WHEN = { near: 'within 6 months', far: '6–24 months out', later: 'later' }
/** The paths shown on each side of the forecast block. */
export const FORECAST_PATHS = 3

/**
 * The house's forecast on the company (forecast.companyStory's read) → Axl's text. Pure — exported for testing. A
 * forecast in TEST: the block says so, and that it is never a reason to buy or sell.
 */
export function formatForecast(f) {
    if (f?.error) return `THE HOUSE'S FORECAST: could not be read (${f.error}).`
    if (!f) return "THE HOUSE'S FORECAST: the house's forecast has no read on this company or its industry yet."
    const odds = (o) => (!o ? 'no read' : `${o.call ? `called to ${o.call.toUpperCase()}` : 'no call'} — win ${pctOf(o.p_win)}, lose ${pctOf(o.p_lose)}, on ${o.on === 'company' ? 'the company itself' : `its ${o.on} ${o.name}`}`)
    const line = (l) => `  - ${l.answer} — ${l.question} (${pctOf(l.p)} likely, a ${l.size} move, ${WHEN[l.window] ?? l.window}${l.decided_by ? `, decided by ${l.decided_by}` : ''})${l.why ? `: ${l.why}` : ''}`
    const s = f.story
    return [`THE HOUSE'S FORECAST ON ${f.symbol} (${f.run?.as_of ?? 'latest run'}; a forecast in TEST, untested — give its numbers as the house's, dated, never as a reason to buy or sell):`,
        `  Next 6 months: ${odds(f.odds?.near)}. 6–24 months: ${odds(f.odds?.far)}.`,
        s?.text ? `  The house's story (${s.written_on ?? 'this week'}): ${s.text}` : null,
        s?.up?.length ? `  What could lift it:\n${s.up.slice(0, FORECAST_PATHS).map(line).join('\n')}` : null,
        s?.down?.length ? `  What could sink it:\n${s.down.slice(0, FORECAST_PATHS).map(line).join('\n')}` : null,
        s ? null : '  (No company-level questions on it: the read above is its industry\'s / themes\'.)',
    ].filter(Boolean).join('\n')
}

/** The scales a company question reads (proteus-v2 §5): a swing and long term. */
const TECH_SCALES = ['short', 'swing', 'long']   // v2: the short term swing too (one daily fetch for all three)

// ─── The service ───────────────────────────────────────────────────────────────────────────────────────────────────────

const _deps = {
    trade: async (s) => (await import('./prometheus/store.js')).liveTrade(s),
    profile: (s) => profileFor(s, { scales: TECH_SCALES }),
    // The Forecast view's company read (loaded when first used: the network's modules are heavy).
    forecast: async (s) => (await import('./situation/forecast.js')).companyStory(s),
}

export function makeCompanyView(deps = {}) {
    const d = { ..._deps, ...deps }

    /** The house's work on one company. Never throws: a part that cannot be read says so. */
    async function view({ symbol }) {
        const sym = String(symbol ?? '').trim().toUpperCase()
        if (!SYMBOL.test(sym)) return { symbol: sym, invalid: true }
        return prometheusView({ sym })
    }

    /** The view with HIS trade in the coverage's place. */
    async function prometheusView({ sym }) {
        const [trade, profile, forecast] = await Promise.all([
            Promise.resolve().then(() => d.trade(sym)).catch(err => ({ _error: err.message })),
            Promise.resolve().then(() => d.profile(sym)).catch(err => ({ _error: err.message })),
            Promise.resolve().then(() => d.forecast(sym)).catch(err => ({ error: err.message })),
        ])
        const prometheus = { trade: trade?._error ? null : trade ?? null, error: trade?._error ?? null }
        return {
            symbol: sym, prometheus,
            technicals: profile?._error ? { profile: null, error: profile._error } : { profile: profile ?? null, error: null },
            forecast: forecast ?? null,
        }
    }

    return { view }
}

export const companyView = makeCompanyView()
