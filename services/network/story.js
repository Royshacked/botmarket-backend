// THE NEW NETWORK IN WORDS, FOR AXL (network-ui.md 10; Roy 2026-12-13 "go" on wiring the new network in): what his tools
// read in place of the old network's (situation/forecast.js). Code only, no model:
//   summaryText(view)       get_forecast "summary": the calls near (swing) and far (long term), sectors, industries, themes;
//   entityText(page)        get_forecast "industry" / "company": an entity's NOW, its reading near and far, what is decided when,
//                           what moves it most;
//   companyOutlook(symbol)  get_company_view's forecast: the company's reading (its own, else its first parent's) and the ways
//                           up and down from its questions — in the shape companyView's formatters read;
//   searchQuestions(text)   ask_forecast: the open questions whose words match the user's, with their odds.

import { networkView, entityPage, questionView } from './view.js'
import { read } from './store.js'
import { latestOdds } from './outlook.js'
import { companyCode } from './company.js'
import { policy } from './policy.js'
import { logger } from '../logger.service.js'

const LOG = '[network:story]'
const pct = (p) => (typeof p === 'number' ? `${Math.round(p * 100)}%` : 'n/a')
/** The calls a summary names per kind and side. */
export const SUMMARY_CALLS = 8
/** The questions an entity's text lists (decided when), and the matches a search returns. */
export const QUESTIONS_SHOWN = 8, MATCHES = 3

const callWords = (r) => (!r ? 'not clear (nothing the network waits for acts in it)' : r.call ? `called ${r.call.side.toUpperCase()} ${r.call.size} (win ${pct(r.p_win)}, lose ${pct(r.p_lose)})` : `no call (win ${pct(r.p_win)}, lose ${pct(r.p_lose)})`)
/** What near and far mean, for Axl (Roy, 2026-12-13). */
const WINDOWS_LINE = () => `Near (swing) = what acts in the first ${policy().windows.near} months of its story, counted from its first effect, not from today; far (long term) = what acts after that. An effect counts only while it acts.`
const HEAD = (week) => `THE HOUSE'S FORECAST (the network of ${week}) — a forecast in TEST, untested: give its numbers as the house's, dated; never advice to buy or sell. A call is ${'over 60% or 40 points ahead'} on its side (the house's call rule).`

/** The view → the summary: per kind, the rows called up and down near and far, strongest first. Pure. */
export function summaryText(view) {
    if (!view?.week) return "The house's forecast has no scored week yet."
    const L = [HEAD(view.week), WINDOWS_LINE()]
    for (const [kind, rows] of [['Sectors', view.sectors], ['Industries', view.industries], ['Themes', view.themes]]) {
        for (const label of ['near', 'far']) {
            const called = (rows ?? []).map(r => ({ r, x: r[label] })).filter(({ x }) => x?.call)
            const side = (s) => called.filter(({ x }) => x.call.side === s).sort((a, b) => (s === 'up' ? b.x.p_win - a.x.p_win : b.x.p_lose - a.x.p_lose)).slice(0, SUMMARY_CALLS)
                .map(({ r, x }) => `${r.name} (${x.call.size}, ${pct(s === 'up' ? x.p_win : x.p_lose)})`)
            const up = side('up'), down = side('down')
            L.push(`${kind}, ${label}: up — ${up.join('; ') || 'none'} · down — ${down.join('; ') || 'none'}`)
        }
    }
    return L.join('\n')
}

/** An open question in words: its answers with their odds and what each moves, and its date (set or assessed). Pure. */
export function questionLine(q) {
    const answers = (q.answers ?? []).map(a => `${a.label} ${pct(a.p)}${a.moves && a.moves !== 'none' ? ` (${a.moves} ${a.size ?? ''})`.replace(' )', ')') : ''}`).join(' / ')
    return `- ${q.text}${q.date ? ` — decided ${q.dated === 'set' ? 'on' : 'about'} ${q.date}` : ''}: ${answers}`
}

/** An entity's page → its text. Pure. */
export function entityText(page) {
    if (!page) return null
    const L = [`${HEAD(page.week ?? 'latest')}`, WINDOWS_LINE(), `${page.name} (${page.kind})${page.parents?.length ? ` — under ${page.parents.map(p => p.name).join(', ')}` : ''}`,
        `Near (swing${page.near?.from ? `, ${page.near.from} to ${page.near.to}` : ''}): ${callWords(page.near)}. Far (long term${page.far?.from ? `, ${page.far.from} to ${page.far.to}` : ''}): ${callWords(page.far)}.`]
    if (page.story?.text) L.push(`The house's story (${page.story.week}): ${page.story.text}`)
    if (page.warnings?.length) L.push('WARNINGS:', ...page.warnings.map(w => `- a chance of a LARGE ${w.kind === 'crisis' ? 'FALL' : 'RISE'} ${w.window === 'near' ? 'near (swing)' : 'far (long term)'}: ${Math.round(w.p * 100)}%${w.rise > 0 ? ` (up from ${Math.round(w.was * 100)}% last week)` : ''}${w.carried_by?.length ? `; carried by: ${w.carried_by.join(' | ')}` : ''}`))
    if (page.now?.length) L.push('What is happening:', ...page.now.slice(0, 5).map(n => `- ${n.text}${n.as_of ? ` (${n.as_of})` : ''}`))
    if (page.decided?.length) L.push('What is decided when (its own questions):', ...page.decided.slice(0, QUESTIONS_SHOWN).map(questionLine))
    if (page.movers?.length) L.push('What moves it most:', ...page.movers.map(m => `- ${m.text}: ${m.helps ? 'helps' : 'hurts'}${m.from ? ` (asked at ${m.from})` : ''}${m.date ? `, decided ${m.dated === 'set' ? 'on' : 'about'} ${m.date}` : ''}`))
    if (page.companies?.length) L.push(`Its companies (the house trades ${page.companies.filter(c => c.traded).map(c => c.symbol).join(', ') || 'none of them'}): ${page.companies.slice(0, 15).map(c => c.symbol).join(', ')}`)
    return L.join('\n')
}

const reading = (r, on, name) => (r ? { on, name, call: r.call?.side === 'up' ? 'win' : r.call?.side === 'down' ? 'lose' : null, p_win: r.p_win, p_lose: r.p_lose } : null)

/**
 * A company's outlook → `{ symbol, run: { as_of }, odds: { near, far }, story: { text, written_on, up, down } }` in the shape
 * companyView's formatters read, or null when the network does not hold the company. Its own reading when it is scored,
 * else its first scored parent's (`on` says which). Never throws.
 */
export async function companyOutlook(symbol, deps = { page: (c, o) => entityPage(c, o) }) {
    try {
        const sym = String(symbol ?? '').toUpperCase().trim()
        const own = await deps.page(companyCode(sym))
        if (!own) return null
        let src = own, on = 'company', name = own.name
        if (!own.week) {
            for (const p of own.parents ?? []) {
                const pp = await deps.page(p.code)
                if (pp?.week) { src = pp; on = pp.kind; name = pp.name; break }
            }
        }
        const ways = (dir) => (own.decided ?? []).flatMap(q => q.answers.filter(a => a.moves === dir).map(a => ({ question: q.text, answer: a.label, p: a.p, size: a.size,
            window: q.date && own.near?.to && q.date <= own.near.to ? 'near' : 'far', decided_by: q.date, why: null }))).sort((a, b) => (b.p ?? 0) - (a.p ?? 0))
        return {
            symbol: sym, run: { as_of: own.week ?? src.week ?? null },
            odds: { near: reading(src.near, on, name), far: reading(src.far, on, name) },
            story: own.decided?.length || own.now?.length ? { text: (own.now ?? []).slice(0, 3).map(n => n.text).join(' '), written_on: own.week, up: ways('up'), down: ways('down') } : null,
        }
    } catch (err) {
        logger.warn(LOG, 'a company outlook not read', { symbol, error: err.message })
        return { error: 'not read' }
    }
}

const WORD = /[a-z0-9$%.]{3,}/g
const STOP = new Set(['will', 'the', 'and', 'for', 'what', 'does', 'with', 'from', 'that', 'this', 'than', 'into', 'over', 'next', 'year', 'by', 'its', 'any'])
const words = (s) => new Set((String(s).toLowerCase().match(WORD) ?? []).filter(w => !STOP.has(w)))

/** The open questions ranked by shared words with `text` → the best `limit` with at least two words shared. Pure. */
export function rankQuestions(text, questions, limit = MATCHES) {
    const want = words(text)
    return questions.map(q => ({ q, n: [...words(q.text)].filter(w => want.has(w)).length })).filter(x => x.n >= 2)
        .sort((a, b) => b.n - a.n).slice(0, limit).map(x => x.q)
}

/** ask_forecast on the new network: the open questions matching the user's, with their odds, as text. Never throws. */
export async function searchQuestions(text, deps = { read }) {
    try {
        const open = await deps.read('question', { status: 'open' }, { projection: { _id: 0, id: 1, entity: 1, text: 1, by: 1, date: 1, answers: 1 } })
        const hits = rankQuestions(text, open)
        if (!hits.length) return { found: false }
        const odds = latestOdds(await deps.read('odds', { question: { $in: hits.map(q => q.id) } }), '9999')
        const entities = new Map((await deps.read('entity', { code: { $in: [...new Set(hits.map(q => q.entity))] } }, { projection: { _id: 0, code: 1, name: 1 } })).map(e => [e.code, e.name]))
        return { found: true, text: hits.map(q => `${questionLine(questionView(q, odds.get(q.id)))} [asked at ${entities.get(q.entity) ?? q.entity}]`).join('\n') }
    } catch (err) {
        logger.warn(LOG, 'the questions not searched', err.message)
        return { found: false, error: 'not read' }
    }
}

/** get_forecast's reads on the new network. */
export const networkReads = {
    summary: async () => summaryText(await networkView()),
    entity: async (code) => entityText(await entityPage(code)),
    rows: async () => { const v = await networkView(); return [...(v.sectors ?? []), ...(v.industries ?? []), ...(v.themes ?? []).map(t => ({ ...t, theme: true }))] },
}

/**
 * A GROUP a user asked about (the Forecast mode, the analysis department) → `{ text, added }`. The group the network scores:
 * its own page. One it does not follow: proposed as a theme when `addTheme` is given (made live and run into the network by
 * situation/themes.addUserTheme → userQuestion.runNewTheme), then its page; else, or while it is not read yet, the nearest
 * groups' readings, said as theirs. Never throws.
 */
export async function groupRead(group, { question = null, addTheme = null } = {}, deps = { page: (c) => entityPage(c) }) {
    if (!group) return null
    try {
        let own = group.code ?? null, added = null
        if (!own && addTheme) {
            added = await Promise.resolve(addTheme({ name: group.name, question })).catch(err => ({ ok: false, live: false, reason: err.message }))
            if (added?.live && added.theme?.code) own = added.theme.code
        }
        const page = own ? await deps.page(own) : null
        if (page?.week) return { text: entityText(page), added }
        const near = (await Promise.all((group.related ?? []).map(c => deps.page(c)))).filter(Boolean)
        const head = own ? `${group.name}: followed by the house, but not read yet — what the nearest groups it sits in say:` : `${group.name} is not a group the house follows${added?.reasons?.length ? ` (${added.reasons.join('; ')})` : ''}. The nearest groups it follows:`
        const lines = near.map(p => `- ${p.name} (${p.kind}): near ${callWords(p.near)}; far ${callWords(p.far)}`)
        return { text: [head, ...(lines.length ? lines : ['(none named)'])].join('\n'), added }
    } catch (err) {
        logger.warn(LOG, 'a group not read', { group: group.name, error: err.message })
        return { text: null, added: null }
    }
}
