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
import { forecastView, forecastLists, industryStory, companyStory, groupRead, bookRead } from '../situation/forecast.js'
import { networkViews, leadCall, forecastOf } from '../situation/networkView.js'
import { sensText } from '../situation/exposure.js'
import { checkQuestion, matchText } from '../situation/questionCheck.js'
import { heatView, heatText } from '../heat/view.js'

const LOG = '[forecast.tools]'

export const FORECAST_TOOL_SPEC = {
    // A user's QUESTION to the forecast (docs/design/forecast-questions.md §2; Roy, 2026-11-29): checked against what the
    // house already tracks — answered from it, or said plainly that the house does not track it.
    ask_forecast: `A user's QUESTION about what could happen — "will the Fed cut in March?", "what happens to airlines if Iran closes Hormuz?", "does OPEC+ cut next year?" — checked against the questions the house's forecast already tracks. Pass the user's question in \`question\`, in their words, standing alone. It says whether the house tracks it (its answers with the house's odds, what each would move, when it is decided), a NEAR one (and how it differs), a company (its read), or not at all. A view on a COMPANY ("is QUBT good for investment?") is get_company_view's: it carries the house's forecast on the name. Report it as the house's forecast, with the date; the network's questions are never listed as such — say what the house expects. A forecast in test, never advice.`,
    // ATLAS's read (atlas-on-network.md §10 step 1): the same tool, the `book` view first — one window, what a book is built from.
    get_forecast_book: `The house's FORECAST, read for a BOOK. \`view\`: "book" with \`window\` — "far" (6–24 months: a book of a year or more, and the core's filter) or "near" (0–6 months: a swing book) — and optionally \`symbols\` (candidates or holdings: each name's call on that window and its place on the house's lists). It gives: the MARKET (SPY / QQQ / IWM, the chance of a large move, crisis / upside flags); the SECTORS as rows with their ETFs (the check against the benchmark, with their sensitivities); every industry and theme CALLED to win or to lose on the window, strongest first, with what drives each call, its flags and its sensitivities (beta; rates, oil, the dollar after the market); and the SHARED STORIES — one question carrying several calls is ONE bet across those sleeves. "industry" with \`name\` and "company" with \`symbol\` read one row in full. A call is 60% or more to win or to lose, and at least 40 points ahead of the other side. A forecast in TEST, untested: give its numbers as the house's with the date; never present a call as certain.`,
    // ATLAS's P3 (atlas-on-network.md §4): a THEME the user wants that the forecast does not track — offered, confirmed, then asked.
    ask_forecast_atlas: `Put a THEME the user wants in the book into the house's forecast, when the forecast does not track it (get_forecast view "industry" found nothing for it). ASK THE USER FIRST, in one line ("The house does not forecast nuclear SMRs yet — shall I ask for it to be added? Meanwhile it goes in as your bet."); call this only on their yes. Pass their theme as a \`question\` in their words ("is nuclear SMRs a good theme to invest in?"). It says whether the house tracks it, a near one, or adds it (a few minutes, or the next run) — say what it said, and build on meanwhile with the theme as the user's bet, sized as one. Never for a name (a name goes to coverage: <screen_request> with symbols) and never to ask the forecast's odds of an event in a build.`,
    get_forecast: `The house's FORECAST — which industries, themes and companies the events ahead favour or hurt, near (0–6 months) and far (6–24 months), and the market's lean. \`view\`: "summary" (default: the week's note, the calls, what is moving), "heat" (what is HEATING UP or COOLING DOWN — whose case is getting stronger or weaker over its last reads, groups and companies, each with its odds then → now and why), "industry" with \`name\` (an industry or theme: its calls, what drives them, its companies), "company" with \`symbol\` (the call that speaks for it, what drives it, its place on the house's Swing / Long term lists with the timing). A call is 60% or more to win or to lose, and at least 40 points ahead of the other side. It is a forecast in TEST, untested: say so, give the numbers as the house's with the date, and never turn a call into advice to buy or sell.`,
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
        // Every theme followed, called or not (review 2026-12-08: Cyber security had no call, so it was nowhere here, and
        // Axl told the user the house had no view). "No call" IS a view: the odds, and what moves them.
        v.themes?.length ? `THEMES THE HOUSE FOLLOWS — each has a read, with a call or not; open one with view "industry" and its name: ${v.themes.map(t => `${t.name} (near ${t.near?.call ? `${t.near.call.toUpperCase()}` : 'no call'}, far ${t.far?.call ? `${t.far.call.toUpperCase()}` : 'no call'})`).join('; ')}` : null,
        v.industries?.length ? `INDUSTRIES: every GICS industry (${v.industries.length}) has a read too — open one with view "industry" and its name.` : null,
    ].filter(Boolean).join('\n')
}

/** A name as the house's rows are matched: case, spaces and punctuation ignored ("cybersecurity" = "Cyber security"). */
const squash = (s) => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '')

/**
 * The industry or theme a user named → `{ hit }`, `{ many }` (several match: name them) or `{}`. By code, then the whole
 * name, then a part of it either way ("cyber" → Cyber security; "cyber security stocks" → Cyber security). Review
 * 2026-12-08: "cybersecurity" found nothing, and Axl told the user the house had no view. Pure.
 */
export function findGroup(rows, name) {
    const q = squash(name)
    if (!q) return {}
    const exact = rows.find(r => r.code === name || squash(r.name) === q)
    if (exact) return { hit: exact }
    const part = rows.filter(r => { const n = squash(r.name); return n.includes(q) || (n.length >= 4 && q.includes(n)) })
    if (part.length === 1) return { hit: part[0] }
    if (part.length > 1) return { many: part.slice(0, 12) }
    return {}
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

const _deps = { book: (o) => bookRead(o), views: (s) => networkViews(s), view: () => forecastView(), lists: () => forecastLists(), industry: (c) => industryStory(c), company: (s) => companyStory(s), check: (q) => checkQuestion(q),
    group: (codes) => groupRead(codes), addTheme: async (o) => (await import('../situation/themes.js')).addUserTheme(o),
    heat: async () => (await import('../heat/store.js')).latestHeat() }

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

const callLine = (w, t) => {
    if (!w) return 'not scored'
    const call = w.call ? `called to ${w.call}, ${pct(w.call === 'win' ? w.p_win : w.p_lose)}` : `no call — up ${pct(w.p_win)}, down ${pct(w.p_lose)}`
    const big = t ? [t.down > 0 ? `large fall ${pct(t.down)}` : null, t.up > 0 ? `large rise ${pct(t.up)}` : null].filter(Boolean) : []
    return [call, ...big].join(', ')
}

/** A lean this many points apart, up over down, is "leaning" one way; less is no clear view. */
export const LEAN_AT = 0.15
/** A chance of a large move at or past this is said in the short read. */
export const BIG_AT = 0.25

/** One window of a row in plain words: favourable / unfavourable (called), leaning, or no clear view; a large move when likely. Pure. */
export function windowWords(w, t) {
    if (!w) return 'not scored'
    const word = w.call === 'win' ? `favourable (called, ${pct(w.p_win)})` : w.call === 'lose' ? `unfavourable (called, ${pct(w.p_lose)})`
        : w.p_win - w.p_lose >= LEAN_AT ? 'leaning favourable' : w.p_lose - w.p_win >= LEAN_AT ? 'leaning unfavourable' : 'no clear view'
    const big = t?.up >= BIG_AT ? `, with a ${pct(t.up)} chance of a large rise` : t?.down >= BIG_AT ? `, with a ${pct(t.down)} chance of a large fall` : ''
    return `${word}${big}`
}

/** IN SHORT (Roy, 2026-11-30: "I didn't see the in short description"): each row, near and far, in plain words. Pure. */
export function inShort(rows = []) {
    if (!rows.length) return null
    return ['IN SHORT:', ...rows.map(r => `- ${r.name}: the next 6 months ${windowWords(r.near, r.tail?.near)}; 6–24 months out ${windowWords(r.far, r.tail?.far)}.`)].join('\n')
}

/**
 * A GROUP's read as text (Roy, 2026-11-30): IN SHORT first, then its own row — or, a group the house does not track and
 * could not add, the nearest rows it scores — each near and far with its chance of a large move and its flags in words;
 * and what became of the theme (`added`: themes.addUserTheme's; null: none asked). No questions. Pure.
 */
export function groupText({ name, tracked, read, added = null }) {
    const head = `THE HOUSE'S READ${read?.as_of ? ` (as of ${read.as_of})` : ''} — a forecast in test, untested; not advice.`
    const rows = read?.rows ?? []
    const detail = rows.map(r => [`- ${r.name}: next 6 months ${callLine(r.near, r.tail?.near)}; 6–24 months ${callLine(r.far, r.tail?.far)}.`,
        ...r.flags.filter(f => f.line).map(f => `  ${f.line}`)].join('\n'))
    const nowLive = added?.live && !added.already
    const theme = !added ? null
        : nowLive ? `${name} is now a THEME the house tracks (${added.theme?.members?.length ?? 0} companies: ${(added.theme?.members ?? []).map(m => m.symbol).join(', ')})${added.scored?.ok ? ', scored just now — the read above is its own' : ' — its own read comes with the next run; until then, where its companies sit'}.`
            : added.already === 'live' ? null
                : added.live === false && added.reasons?.length ? `${name} is proposed as a theme but not added: ${added.reasons.join('; ')}.`
                    : added.ok === false ? `${name} could not be added as a theme just now (${added.reason}).` : null
    const intro = tracked ? null : rows.length ? `The house does not read ${name} as a group of its own yet. Where its companies sit, it reads:` : null
    return [head, inShort(rows), '', 'IN DETAIL:', intro, ...detail, rows.length ? null : 'Nothing the house scores is close to it yet.', theme].filter(x => x !== null).join('\n')
}

/**
 * The house's read of a GROUP the check named → `{ text, added }` (`added`: themes.addUserTheme's, or null — what became
 * of the theme, so the Forecast mode's summary says it). A group it does not track is ADDED as a theme first when
 * `propose` is true (made live when reasonable and scored now — the mode's lane waits for it, a few minutes). Axl's turn
 * never adds one: it OFFERS our analysis department (start_analysis — axl-analysis-offer.md, 2026-12-07). Never throws.
 */
export async function houseGroupRead(check, opts = {}, deps = _deps) {
    const g = check?.group
    if (!g) return null
    const { question = null, propose = false } = opts
    let own = g.code, added = null
    if (!own && propose === true) {
        added = await Promise.resolve(deps.addTheme({ name: g.name, question })).catch(err => ({ ok: false, live: false, reason: err.message }))
        if (added?.live && added.theme?.code) own = added.theme.code
    }
    const read = await Promise.resolve(deps.group(own ? [own, ...g.related] : g.related)).catch(() => null)
    // TRACKED only when the read holds the group's OWN row: a theme live but not scored yet is read from where its companies
    // sit, and said so — never shown as its own read.
    const tracked = Boolean(own && (read?.rows ?? []).some(r => r.code === own))
    return { text: groupText({ name: g.name ?? 'this group', tracked, read, added }), added }
}

/** houseGroupRead's text alone (Axl's ask_forecast). Never throws. */
export async function houseGroupText(check, opts = {}, deps = _deps) {
    return (await houseGroupRead(check, opts, deps))?.text ?? null
}

const winWords = (r) => `${r.call === 'win' ? 'WIN' : 'LOSE'} ${pct(r.p)}`
const bigWords = (t) => (t ? [t.down >= BIG_AT ? `large fall ${pct(t.down)}` : null, t.up >= BIG_AT ? `large rise ${pct(t.up)}` : null].filter(Boolean).join(', ') : '')
const SECTOR_NAMES = Object.freeze({ 10: 'Energy', 15: 'Materials', 20: 'Industrials', 25: 'Consumer Discretionary', 30: 'Consumer Staples', 35: 'Health Care',
    40: 'Financials', 45: 'Information Technology', 50: 'Communication Services', 55: 'Utilities', 60: 'Real Estate' })

/** The drivers a called-to-win row shows: its strongest DISTINCT questions (both answers of one question are one driver). */
export const BOOK_DRIVERS = 2
/** A question is cut at this length in the book view (the industry view gives it whole). */
export const BOOK_QUESTION_MAX = 140
const shortQ = (q) => { const t = String(q ?? '').replace(/\?$/, ''); return t.length > BOOK_QUESTION_MAX ? `${t.slice(0, BOOK_QUESTION_MAX - 1)}…` : t }

/**
 * One called row of a book read (2026-12-01: the first live read was 49k characters — trimmed to what a build uses). A call
 * to WIN — a sleeve candidate: where it sits, its strongest distinct drivers (no why: `view: "industry"` has it), its
 * flags, its sensitivities. A call to LOSE — an avoid / underweight: one line. Pure.
 */
export function bookRow(r) {
    const where = r.level === 'theme' ? 'theme' : `${String(r.level ?? '').replace('_', ' ')}${r.sector ? `, ${SECTOR_NAMES[r.sector] ?? `sector ${r.sector}`}` : ''}`
    const big = bigWords(r.tail)
    const head = `- ${r.name} [${r.code}] (${where}) — called to ${winWords(r)}${big ? `; ${big}` : ''}`
    if (r.call !== 'win') return head
    const seen = new Set(), drivers = []
    for (const p of r.paths ?? []) {
        if (drivers.length >= BOOK_DRIVERS || seen.has(p.node_id ?? p.question)) continue
        seen.add(p.node_id ?? p.question)
        drivers.push(`  if "${shortQ(p.question)}" → ${p.label}: ${p.helps ? 'helps' : 'hurts'}${p.resolve_by ? ` (by ${p.resolve_by})` : ''}`)
    }
    return [head, ...drivers,
        ...(r.flags ?? []).filter(f => f.line).map(f => `  flag: ${f.line}`),
        r.sens ? `  sensitivities: ${sensText(r.sens)}` : null,
    ].filter(Boolean).join('\n')
}

/** The stories a book view shows: those behind at least one call to WIN (4d's limit is on the tactical part, which holds wins). Pure. */
export const bookStories = (stories = []) => stories.filter(s => s.rows.some(r => r.call === 'win'))

/** One name of a book read: its lead call (else its odds) on the window, and its place on the house's lists. Pure. */
function bookName(n) {
    const l = n.lead, o = n.odds
    const call = l ? `called to ${l.call.toUpperCase()} ${pct(l.p)} (${l.on === 'company' ? 'its own call' : `its ${l.on}, ${l.name}`})`
        : o ? `no call — win ${pct(o.p_win)}, lose ${pct(o.p_lose)} (${o.on === 'company' ? 'its own' : `its ${o.on}, ${o.name}`})` : 'nothing scored on it, its industry or a theme of it'
    const t = n.list ? timingWords(n.list.timing) : null
    const list = n.list ? `; on the house's ${n.list.book === 'swing' ? 'Swing' : 'Long term'} list${t ? ` (timing: ${t.replace(/[.\s]+$/, '')})` : ''}` : ''
    return `- ${n.symbol}: ${call}${list}`
}

/** A sector row of a book read. Pure. */
function bookSector(s) {
    const v = s.view
    const call = v?.call ? `called to ${v.call.toUpperCase()} ${pct(v.call === 'win' ? v.p_win : v.p_lose)}` : v ? `no call (win ${pct(v.p_win)}, lose ${pct(v.p_lose)})` : 'not scored'
    const big = bigWords(s.tail)
    return `- ${s.name}${s.symbol ? ` (${s.symbol})` : ''}: ${call}${big ? `; ${big}` : ''}${(s.flags ?? []).filter(f => f.line).map(f => ` — flag: ${f.line}`).join('')}${s.sens ? ` · ${sensText(s.sens)}` : ''}`
}

/**
 * The BOOK view as text (Atlas, atlas-on-network.md §10 step 1): the market, the sectors, the calls to win and to lose with
 * what drives each, the SHARED STORIES (4d), and — when asked — the names. `b`: forecast.bookRead's; `names`:
 * `[{ symbol, lead, odds, list }]`. Pure.
 */
export function formatBook(b, names = []) {
    if (!b?.run) return 'The house has no forecast yet — build from the mandate, the school and coverage alone, and say so.'
    const span = b.window === 'near' ? 'NEAR window, 0–6 months' : 'FAR window, 6–24 months'
    const market = (m) => `- ${m.symbol ?? m.code}: up ${pct(m.up)} / down ${pct(m.down)}${bigWords(m.tail) ? `; ${bigWords(m.tail)}` : ''}${(m.flags ?? []).filter(f => f.line).map(f => ` — ${String(f.kind).toUpperCase()} FLAG: ${f.line}`).join('')}`
    // Each member's CALL, not helps / hurts: a question's two answers can both sit among a row's drivers, and the first one
    // found said "Office REITs (lose, helps)" on the live read.
    const story = (s) => `- "${shortQ(s.question)}?" carries ${s.rows.map(r => `${r.name} (${r.call})`).join(', ')}`
    const stories = bookStories(b.stories)
    return [
        `THE HOUSE'S FORECAST FOR A BOOK — the ${span}, as of ${b.run.as_of}. A forecast in test, untested; not advice.`,
        b.market?.length ? `THE MARKET (the chance the events ahead push each index up or down on balance — NOT a price forecast; it weighs shocks, not the usual drift, so it leans down):\n${b.market.map(market).join('\n')}` : null,
        b.sectors?.length ? `THE SECTORS (the check against the benchmark):\n${b.sectors.map(bookSector).join('\n')}` : null,
        `CALLED TO WIN (strongest first):\n${b.win.map(bookRow).join('\n') || '- none'}`,
        `CALLED TO LOSE (no new money; an underweight against the benchmark — long only, never a short; \`view: "industry"\` for what drives one):\n${b.lose.map(bookRow).join('\n') || '- none'}`,
        stories.length ? `SHARED STORIES (one question behind several calls is ONE bet across those sleeves; the ones behind a call to win):\n${stories.map(story).join('\n')}` : 'SHARED STORIES: none — no question carries a call to win and another call.',
        names.length ? `THE NAMES:\n${names.map(bookName).join('\n')}` : null,
        b.exposures_at ? null : 'Sensitivities: not kept yet (the next run of the network keeps them).',
    ].filter(Boolean).join('\n')
}

/** At most this many names in one book read. */
export const BOOK_NAMES = 40

/** The book view's names: each symbol's lead call and odds on the window, its place on the house's lists. Never throws. */
export async function bookNames(symbols, window, deps = _deps) {
    const list = Array.isArray(symbols) ? symbols : String(symbols ?? '').split(/[\s,]+/)
    const syms = [...new Set(list.map(x => String(x).toUpperCase().trim()).filter(Boolean))].slice(0, BOOK_NAMES)
    if (!syms.length) return []
    const [views, lists] = await Promise.all([Promise.resolve(deps.views(syms)).catch(() => ({})), Promise.resolve(deps.lists()).catch(() => null)])
    return syms.map(sym => {
        const row = ['swing', 'long_term'].map(b => ({ book: b, r: (lists?.[b] ?? []).find(x => x.symbol === sym) })).find(x => x.r)
        const v = views?.[sym] ?? null
        return { symbol: sym, lead: leadCall(v, window), odds: forecastOf(v, window), list: row ? { book: row.book, timing: row.r.timing ?? null } : null }
    })
}

/** The check's answer as the tool's text. `company` the company's text (formatCompany) when the question was one. Pure. */
export function askText(r, company = null, group = null) {
    if (!r?.ok) return `Could not check the question against the house's forecast just now${r?.reason ? ` (${r.reason})` : ''}.`
    const head = `THE HOUSE'S FORECAST (as of ${r.as_of}) — a forecast in test, untested; not advice.`
    if (r.verdict === 'same') return [head, 'The house tracks this:', matchText(r.match)].join('\n')
    if (r.verdict === 'close') return [head, `The house tracks a NEAR question — ${r.differs || 'not quite the same'}:`, matchText(r.match),
        'Say how it differs from what the user asked; the house does not track their exact question.'].join('\n')
    if (r.verdict === 'company') return company ?? `${head}\nThe house's forecast says nothing on ${r.company} yet: no call on it, its industry or a theme of it.`
    if (r.verdict === 'group') return group ?? `${head}\nThe house could not read ${r.group?.name ?? 'that group'} just now.`
    if (r.verdict === 'not_a_question') return `Not a question the forecast answers (${r.reason}). It forecasts what could happen — events, and what they would move — never whether to buy or sell.`
    if (r.verdict === 'refused') return `Not a question the forecast asks (${r.reason}). It forecasts what could happen and what it would move — events, industries, themes and companies.`
    return `${head}\nThe house does not track this question yet (${r.reason}). Say so plainly — never guess the odds yourself.`
}

/** @returns {{ ask_forecast: Function, get_forecast: Function }} */
export function makeForecastHandlers(deps = _deps) {
    return {
        ask_forecast: makeToolHandler('ask_forecast', async ({ question } = {}) => {
            if (!String(question ?? '').trim()) return 'Pass `question`: the user\'s question, in their words.'
            const r = await deps.check(String(question))
            const company = r?.ok && r.verdict === 'company' && r.company ? await houseForecastText(r.company, deps) : null
            // A group it does not track is OFFERED, never added from here (axl-analysis-offer.md §3, Roy 2026-12-07): the user's yes
            // calls start_analysis with the theme.
            const group = r?.ok && r.verdict === 'group' ? await houseGroupText(r, {}, deps) : null
            const offer = r?.ok && r.verdict === 'group' && !r.group?.code ? `\n\nNOT FOLLOWED AS A THEME: our analysis department does not follow "${r.group?.name ?? 'this group'}" as a theme of its own. After your reading, OFFER it (start_analysis with theme "${r.group?.name ?? ''}" on the user's yes).` : ''
            return askText(r, company, group) + offer
        }, (err) => `Could not check the question: ${err.message}`, LOG),
        get_forecast: makeToolHandler('get_forecast', async ({ view = 'summary', name, symbol, window, symbols } = {}) => {
            // Heating up · Cooling down (heating-cooling.md §5): whose case is getting stronger or weaker.
            if (view === 'heat') return heatText(heatView(await deps.heat()))
            if (view === 'book') {
                const wnd = window === 'near' ? 'near' : 'far'
                const [b, names] = await Promise.all([deps.book({ window: wnd }), bookNames(symbols, wnd, deps)])
                return formatBook(b, names)
            }
            if (view === 'company') {
                const sym = String(symbol ?? name ?? '').toUpperCase().trim()
                if (!sym) return 'Pass `symbol`, one ticker.'
                const [st, lists] = await Promise.all([deps.company(sym), Promise.resolve(deps.lists()).catch(() => null)])
                const row = ['swing', 'long_term'].map(b => ({ book: b, r: (lists?.[b] ?? []).find(x => x.symbol === sym) })).find(x => x.r)
                return formatCompany(st, row ? { book: row.book, ...row.r } : null) ?? `The house's forecast says nothing on ${sym} yet.`
            }
            const v = await deps.view()
            if (view === 'industry') {
                if (!String(name ?? '').trim()) return `Pass \`name\`: an industry or theme. The forecast covers ${v.industries?.length ?? 0} industries and ${v.themes?.length ?? 0} themes.`
                const rows = [...(v.industries ?? []), ...(v.themes ?? []).map(t => ({ ...t, theme: true }))]
                const { hit, many } = findGroup(rows, name)
                if (many) return `Several industries or themes match "${name}": ${many.map(r => `${r.name}${r.theme ? ' (theme)' : ''}`).join('; ')}. Open the one the user means with view "industry" and its name.`
                if (!hit) return `The forecast covers no industry or theme matching "${name}". Its themes: ${(v.themes ?? []).map(t => t.name).join(', ') || 'none'}. Industries are the GICS ones (e.g. ${(v.industries ?? []).slice(0, 8).map(r => r.name).join(', ')}…).`
                return formatIndustry(await deps.industry(hit.code)) ?? `Could not read ${hit.name} just now.`
            }
            return formatForecast(v)
        }, (err) => `Could not read the house's forecast: ${err.message}`, LOG),
    }
}
