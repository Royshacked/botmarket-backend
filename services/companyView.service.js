/**
 * A COMPANY, as Axl reads it (docs/design/axl-one-voice.md §2–§4, Roy 2026-11-21): the house's work on it, read only.
 *
 *   trade       THE HOUSE ANALYST'S TRADE on the company (prometheus/store.liveTrade) — since 2026-12-05 the house's only
 *               read on a company (prometheus-company-layer.md §11: the old coverage ended). A name with none is OFFERED
 *               the forecast (§10), never queued from here.
 *   technicals  the stored profile's scales, or built now (code only, one daily fetch, seconds) — stockProfile.profileFor.
 *   forecast    THE HOUSE'S FORECAST on the name — the new network's read (network/story.companyOutlook, since
 *               2026-12-13): its reading near and far (its own, else its industry's or theme's), what is happening, and
 *               the ways up and down from its own questions. Read only, no model.
 *
 * Built as a factory so the tests run it with stand-ins.
 */

import { tradeText } from './prometheus/view.js'
import { profileFor } from './stockProfile.service.js'
import { profileBrief } from './stockProfile.format.js'
import { plainTrade, likelihood, departmentWords } from './plainWords.js'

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

/**
 * The view → the text Axl reads FOR A USER (axl-analysis-offer.md §3, Roy 2026-12-07): our analysis department's view in
 * what it SEES — the outlook in words, the ways up and down as events, the rating and target, why — and NEVER HOW (no
 * questions, odds or percent chances, scenarios, forecasts, network, names). Not covered: the offer, which says what
 * coverage means. Pure — exported for testing.
 */
export function formatCompanyViewForUser(v) {
    const t = v.prometheus?.trade
    const f = v.forecast
    const head = `OUR ANALYSIS DEPARTMENT ON ${v.symbol} — material for you, never quoted. Say what the department SEES, as "our analysis department" (its rating and target with their dates, why, the ways up and down, what would change its mind), beside your own reading (news, web, knowledge) said as yours. NEVER HOW: no questions, odds or percent chances, scenarios, forecasts, a network, models or anyone by name. Not advice: the department's view. No offer to trade.`
    const outlook = f && !f.error ? plainOutlook(f) : null
    const trade = t ? `ITS RATING (the department's, dated):\n${plainTrade(tradeText(t, { story: false }))}`
        : v.prometheus?.error ? `ITS RATING: could not be read just now — say so; do not call the name uncovered.`
            : `NOT COVERED: the department has no rating on ${v.symbol}. Give your own reading only (what it does, the price, the next report, the news), and END with the offer, short, saying what coverage means — e.g. "Our analysis department doesn't cover ${v.symbol} yet. Want them to start? They'll analyse it now and keep following it — their view updates as news comes in. I'll bring you their first read when it's ready." On a yes, call start_analysis.`
    const tech = v.technicals.profile
        ? `HOW IT TRADES (measured from its candles, ${day(v.technicals.profile.built?.swing) ?? 'recent'}):\n${profileBrief(v.technicals.profile, { scales: TECH_SCALES })}`
        : 'HOW IT TRADES: not available.'
    return [head, outlook, trade, tech].filter(Boolean).join('\n\n')
}

/** The forecast's company read → the department's outlook in words (no odds, no questions as questions). Pure. */
export function plainOutlook(f) {
    const lean = (o) => {
        if (!o) return 'no view'
        const on = o.on === 'company' ? '' : ` (its ${o.on}, ${o.name})`
        if (o.call === 'win') return `expected to do well${on}`
        if (o.call === 'lose') return `expected to do poorly${on}`
        const up = o.p_win ?? 0, down = o.p_lose ?? 0
        return Math.max(up, down) < 0.4 ? `no clear lean${on}` : `leaning ${up > down ? 'up' : 'down'}${on}`
    }
    const way = (l) => `  - ${departmentWords(l.question)} → ${l.answer} (${likelihood(l.p)}, a ${l.size} move, ${WHEN[l.window] ?? l.window}${l.decided_by ? `, known by ${l.decided_by}` : ''})${l.why ? `: ${departmentWords(l.why)}` : ''}`
    const s = f.story
    return [`ITS OUTLOOK (the department's, ${f.run?.as_of ?? 'this week'}) — next 6 months: ${lean(f.odds?.near)}; 6–24 months: ${lean(f.odds?.far)}.`,
        s?.text ? `  What it sees (${s.written_on ?? 'this week'}): ${departmentWords(s.text)}` : null,
        s?.up?.length ? `  Ways up (events — say them as things that could happen, never as questions):\n${s.up.slice(0, FORECAST_PATHS).map(way).join('\n')}` : null,
        s?.down?.length ? `  Ways down:\n${s.down.slice(0, FORECAST_PATHS).map(way).join('\n')}` : null,
    ].filter(Boolean).join('\n')
}

/** The view → the text Axl reads FOR THE ADMIN (the machinery named: admin screens may — axl-analysis-offer.md §4 5). Pure — exported for testing. */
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
    // The new network's read on the company (network/story.js, since 2026-12-13; loaded when first used).
    forecast: async (s) => (await import('./network/story.js')).companyOutlook(s),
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
