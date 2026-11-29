/**
 * `get_forecast` — the house's FORECAST VIEW as a read tool (docs/design/forecast-view.md §5; Roy, 2026-11-28: the situation
 * network replaces Pythia; "yes" to Axl reading it for every user and to Prometheus reading it instead of her case).
 * The same reads as the page (services/situation/forecast.js), as text:
 *   summary   the week's note (the market, industries, themes, what can happen), the calls near and far, what is moving
 *   industry  one industry or theme (by name or code): its calls near and far, what drives them, its companies' own calls
 *   company   one ticker: the call that speaks for it (its own, its industry's, a theme's), what drives it, its place on
 *             the house's Swing / Long term lists with the timing read
 * What drives a call is said as plain IF-statements (users are not shown the network's questions as such — Roy). A forecast
 * in test: untested, never advice. UNBOUND — no userId: the forecast is the house's broadcast. READ-ONLY.
 */
import { makeToolHandler } from '../agentUtils.js'
import { forecastView, forecastLists, industryStory, companyStory } from '../situation/forecast.js'

const LOG = '[forecast.tools]'

export const FORECAST_TOOL_SPEC = {
    get_forecast: `The house's FORECAST — which industries, themes and companies the events ahead favour or hurt, near (0–6 months) and far (6–24 months), and the market's lean. \`view\`: "summary" (default: the week's note, the calls, what is moving), "industry" with \`name\` (an industry or theme: its calls, what drives them, its companies), "company" with \`symbol\` (the call that speaks for it, what drives it, its place on the house's Swing / Long term lists with the timing). A call is 60% or more to win or to lose. It is a forecast in TEST, untested: say so, give the numbers as the house's with the date, and never turn a call into advice to buy or sell.`,
}

const pct = (p) => (typeof p === 'number' ? `${Math.round(p * 100)}%` : 'n/a')
const said = (w) => (!w ? 'not scored' : w.call === 'win' ? `called to WIN (${pct(w.p_win)})` : w.call === 'lose' ? `called to LOSE (${pct(w.p_lose)})` : `no call (win ${pct(w.p_win)}, lose ${pct(w.p_lose)})`)
/** A branch as a plain statement: "If the Fed hikes in January → Hikes: helps (by 2027-01-31)". */
const ifLine = (p) => `- If "${String(p.question).replace(/\?$/, '')}" → ${p.label}: ${p.helps ? 'helps' : 'hurts'}${p.why ? ` (${p.why})` : ''}${p.resolve_by ? ` — decided by ${p.resolve_by}` : ''}`

/** A list row's timing read in words (bookTiming's verdicts). Pure. */
export function timingWords(t) {
    if (!t?.verdict) return null
    if (t.verdict === 'now') return `now${t.why ? ` — ${t.why}` : ''}`
    if (t.verdict === 'against') return 'against — the forecast calls it to lose'
    return `wait for ${t.wait_for ?? (t.verdict === 'wait_odds' ? 'the forecast to call it' : 'a lower price')}${t.why ? ` — ${t.why}` : ''}`
}

/** The week's note as text: its storylines (since 2026-11-29), or the older four parts. Pure. */
export function noteText(n) {
    if (n?.storylines?.length) {
        return [`THE WEEK'S NOTE (${n.as_of}): ${n.headline ?? ''}`,
            ...n.storylines.map(st => `- ${st.title}: ${st.story}${st.could_go?.length ? ` How it could go: ${st.could_go.join(' ')}` : ''}${st.watch ? ` Watch: ${st.watch}` : ''}${st.names?.length ? ` Names: ${st.names.map(x => `${x.symbol} (${x.line})`).join('; ')}` : ''}`),
            n.companies?.length ? `COMPANIES IN FOCUS: ${n.companies.map(c => `${c.symbol} — ${c.line}`).join(' | ')}` : null,
            n.market ? `THE MARKET: ${n.market}` : null].filter(Boolean).join('\n')
    }
    return `THE WEEK'S NOTE (${n.as_of}): MARKET — ${n.market} INDUSTRIES — ${n.industries} THEMES — ${n.themes}${n.can_happen?.length ? ` WHAT CAN HAPPEN — ${n.can_happen.join(' ')}` : ''}`
}

/** The summary view. Pure. */
export function formatForecast(v) {
    if (!v?.run) return 'The house has no forecast yet.'
    const calls = (rows, w, side) => rows.filter(r => r[w]?.call === side).sort((a, b) => (b[w][side === 'win' ? 'p_win' : 'p_lose']) - (a[w][side === 'win' ? 'p_win' : 'p_lose']))
        .map(r => `${r.name} ${pct(r[w][side === 'win' ? 'p_win' : 'p_lose'])}`).join('; ') || 'none'
    const all = [...v.industries, ...v.themes.map(t => ({ ...t, name: `${t.name} (theme)` }))]
    const n = v.note
    return [
        `THE HOUSE'S FORECAST — as of ${v.run.as_of}. A forecast in test, untested; not advice.`,
        n ? noteText(n) : null,
        v.market?.length ? `THE MARKET (the chance the events ahead push each index up or down on balance — NOT a price forecast; it weighs shocks, not the usual drift, so it leans down): ${v.market.map(m => `${m.symbol ?? m.code} up ${pct(m.near?.up)} / down ${pct(m.near?.down)}`).join('; ')}` : null,
        `CALLED TO WIN, near (0–6 months): ${calls(all, 'near', 'win')}`,
        `CALLED TO LOSE, near: ${calls(all, 'near', 'lose')}`,
        `CALLED TO WIN, far (6–24 months): ${calls(all, 'far', 'win')}`,
        `CALLED TO LOSE, far: ${calls(all, 'far', 'lose')}`,
        v.flags?.length ? `MOVING THIS WEEK: ${v.flags.map(f => f.line ?? f.name).join(' | ')}` : null,
    ].filter(Boolean).join('\n')
}

/** One industry or theme. Pure. */
export function formatIndustry(st) {
    if (!st) return null
    const called = st.companies.filter(c => c.call && (c.call.near?.call || c.call.far?.call))
    return [
        `${st.row.name} (${st.row.level === 'theme' ? 'theme' : st.row.level.replace('_', ' ')}) — the house's forecast as of ${st.run.as_of}. A forecast in test, untested; not advice.`,
        `NEAR (0–6 months): ${said(st.row.near)}. FAR (6–24 months): ${said(st.row.far)}.`,
        st.paths.near.length ? `WHAT DRIVES IT, near:\n${st.paths.near.map(ifLine).join('\n')}` : null,
        st.paths.far.length ? `WHAT DRIVES IT, far:\n${st.paths.far.map(ifLine).join('\n')}` : null,
        st.flags.length ? `MOVING THIS WEEK: ${st.flags.map(f => f.line ?? f.name).join(' | ')}` : null,
        called.length ? `ITS COMPANIES WITH A CALL OF THEIR OWN: ${called.map(c => `${c.symbol} near ${said(c.call.near)}, far ${said(c.call.far)}`).join('; ')}` : null,
        `ITS LARGEST COMPANIES: ${st.companies.slice(0, 12).map(c => c.symbol).join(', ') || 'none on file'}.`,
    ].filter(Boolean).join('\n')
}

/** One company; `list` its row on a house list (`{ book, … }`) or null. Pure. */
export function formatCompany(st, list = null) {
    if (!st) return null
    const lead = (l) => (!l ? 'no call on it, its industry or a theme of it' : `called to ${l.call.toUpperCase()} (${pct(l.p)}) — ${l.on === 'company' ? 'on the company itself' : `on its ${l.on}, ${l.name}`}`)
    const t = list ? timingWords(list.timing) : null
    return [
        `${st.symbol} — the house's forecast as of ${st.run.as_of}. A forecast in test, untested; not advice.`,
        `NEAR (0–6 months): ${lead(st.lead?.near)}. FAR (6–24 months): ${lead(st.lead?.far)}.`,
        st.paths?.near?.length || st.paths?.far?.length
            ? `WHAT DRIVES IT (${st.paths.on === 'company' ? 'its own call' : `its industry, ${st.paths.name}`}):\n${[...(st.paths.near ?? []), ...(st.paths.far ?? [])].slice(0, 6).map(ifLine).join('\n')}` : null,
        list ? `ON THE HOUSE'S ${list.book === 'swing' ? 'SWING' : 'LONG TERM'} LIST${t ? ` — timing: ${t.replace(/[.\s]+$/, '')}` : ''}.` : 'Not on the house\'s Swing or Long term list.',
    ].filter(Boolean).join('\n')
}

const _deps = { view: () => forecastView(), lists: () => forecastLists(), industry: (c) => industryStory(c), company: (s) => companyStory(s) }

/** @returns {{ get_forecast: Function }} */
export function makeForecastHandlers(deps = _deps) {
    return {
        get_forecast: makeToolHandler('get_forecast', async ({ view = 'summary', name, symbol } = {}) => {
            if (view === 'company') {
                const sym = String(symbol ?? name ?? '').toUpperCase().trim()
                if (!sym) return 'Pass `symbol`, one ticker.'
                const [st, lists] = await Promise.all([deps.company(sym), Promise.resolve(deps.lists()).catch(() => null)])
                const row = ['swing', 'long_term'].map(b => ({ book: b, r: (lists?.[b] ?? []).find(x => x.symbol === sym) })).find(x => x.r)
                return formatCompany(st, row ? { book: row.book, ...row.r } : null) ?? `The house's forecast says nothing on ${sym} yet.`
            }
            const v = await deps.view()
            if (view === 'industry') {
                const q = String(name ?? '').toLowerCase().trim()
                if (!q) return `Pass \`name\`: an industry or theme. The forecast covers ${v.industries?.length ?? 0} industries and ${v.themes?.length ?? 0} themes.`
                const rows = [...(v.industries ?? []), ...(v.themes ?? [])]
                const hit = rows.find(r => r.code === name || r.name.toLowerCase() === q) ?? rows.find(r => r.name.toLowerCase().includes(q))
                if (!hit) return `The forecast covers no industry or theme matching "${name}". Some it covers: ${rows.slice(0, 15).map(r => r.name).join(', ')}…`
                return formatIndustry(await deps.industry(hit.code)) ?? `Could not read ${hit.name} just now.`
            }
            return formatForecast(v)
        }, (err) => `Could not read the house's forecast: ${err.message}`, LOG),
    }
}
