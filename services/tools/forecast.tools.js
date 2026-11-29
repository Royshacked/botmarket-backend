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
import { checkQuestion, matchText } from '../situation/questionCheck.js'

const LOG = '[forecast.tools]'

export const FORECAST_TOOL_SPEC = {
    // A user's QUESTION to the forecast (docs/design/forecast-questions.md §2; Roy, 2026-11-29): checked against what the
    // house already tracks — answered from it, or said plainly that the house does not track it.
    ask_forecast: `A user's QUESTION about what could happen — "will the Fed cut in March?", "what happens to airlines if Iran closes Hormuz?", "is QUBT good for investment?" — checked against the questions the house's forecast already tracks. Pass the user's question in \`question\`, in their words, standing alone. It says whether the house tracks it (its answers with the house's odds, what each would move, when it is decided), a NEAR one (and how it differs), a company (its read), or not at all. Report it as the house's forecast, with the date; the network's questions are never listed as such — say what the house expects. A forecast in test, never advice.`,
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
    // No call (under 60%): its odds all the same — the company's own, else its industry's (Roy, 2026-11-29).
    const odds = (f) => (f && (f.p_win != null || f.p_lose != null) ? `no call — win ${pct(f.p_win)}, lose ${pct(f.p_lose)} (${f.on === 'company' ? 'on the company itself' : `on its ${f.on}, ${f.name}`})` : 'no call on it, its industry or a theme of it')
    const lead = (l, f) => (!l ? odds(f) : `called to ${l.call.toUpperCase()} (${pct(l.p)}) — ${l.on === 'company' ? 'on the company itself' : `on its ${l.on}, ${l.name}`}`)
    const t = list ? timingWords(list.timing) : null
    return [
        `${st.symbol} — the house's forecast as of ${st.run.as_of}. A forecast in test, untested; not advice.`,
        `NEAR (0–6 months): ${lead(st.lead?.near, st.odds?.near)}. FAR (6–24 months): ${lead(st.lead?.far, st.odds?.far)}.`,
        st.paths?.near?.length || st.paths?.far?.length
            ? `WHAT DRIVES IT (${st.paths.on === 'company' ? 'its own call' : `its industry, ${st.paths.name}`}):\n${[...(st.paths.near ?? []), ...(st.paths.far ?? [])].slice(0, 6).map(ifLine).join('\n')}` : null,
        list ? `ON THE HOUSE'S ${list.book === 'swing' ? 'SWING' : 'LONG TERM'} LIST${t ? ` — timing: ${t.replace(/[.\s]+$/, '')}` : ''}.` : 'Not on the house\'s Swing or Long term list.',
    ].filter(Boolean).join('\n')
}

const _deps = { view: () => forecastView(), lists: () => forecastLists(), industry: (c) => industryStory(c), company: (s) => companyStory(s), check: (q) => checkQuestion(q) }

/**
 * THE HOUSE'S FORECAST ON ONE NAME, as text (formatCompany with its place on the lists) — or null when the forecast says
 * nothing of it. ask_forecast's company read, and what the analyst's coverage turns are given (Roy, 2026-11-29). Never throws.
 */
export async function houseForecastText(symbol, deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return null
    try {
        const [st, lists] = await Promise.all([deps.company(sym), Promise.resolve(deps.lists()).catch(() => null)])
        const row = ['swing', 'long_term'].map(b => ({ book: b, r: (lists?.[b] ?? []).find(x => x.symbol === sym) })).find(x => x.r)
        return formatCompany(st, row ? { book: row.book, ...row.r } : null)
    } catch { return null }
}

/** The check's answer as the tool's text. `company` the company's text (formatCompany) when the question was one. Pure. */
export function askText(r, company = null) {
    if (!r?.ok) return `Could not check the question against the house's forecast just now${r?.reason ? ` (${r.reason})` : ''}.`
    const head = `THE HOUSE'S FORECAST (as of ${r.as_of}) — a forecast in test, untested; not advice.`
    if (r.verdict === 'same') return [head, 'The house tracks this:', matchText(r.match)].join('\n')
    if (r.verdict === 'close') return [head, `The house tracks a NEAR question — ${r.differs || 'not quite the same'}:`, matchText(r.match),
        'Say how it differs from what the user asked; the house does not track their exact question.'].join('\n')
    if (r.verdict === 'company') return company ?? `${head}\nThe house's forecast says nothing on ${r.company} yet: no call on it, its industry or a theme of it.`
    if (r.verdict === 'not_a_question') return `Not a question the forecast answers (${r.reason}). It forecasts what could happen — events, and what they would move — never whether to buy or sell.`
    if (r.verdict === 'refused') return `Not a question the forecast asks (${r.reason}). Whether an industry beats the market is what it forecasts — get_forecast has those calls.`
    return `${head}\nThe house does not track this question yet (${r.reason}). Say so plainly — never guess the odds yourself.`
}

/** @returns {{ ask_forecast: Function, get_forecast: Function }} */
export function makeForecastHandlers(deps = _deps) {
    return {
        ask_forecast: makeToolHandler('ask_forecast', async ({ question } = {}) => {
            if (!String(question ?? '').trim()) return 'Pass `question`: the user\'s question, in their words.'
            const r = await deps.check(String(question))
            const company = r?.ok && r.verdict === 'company' && r.company ? await houseForecastText(r.company, deps) : null
            return askText(r, company)
        }, (err) => `Could not check the question: ${err.message}`, LOG),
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
