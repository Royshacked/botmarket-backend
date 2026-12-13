// OUR ANALYSIS DEPARTMENT — a user's yes to Axl's offer (docs/design/axl-analysis-offer.md §3; Roy 2026-12-06/07). Axl
// answers a company or a theme himself; one the house does not cover he OFFERS — "want our analysis department to start
// covering it?" — and the user's yes calls start_analysis, which lands here:
//   1. checked at once (a name the house can read: listed, liquid; one analysis at a time in a session) — a refusal goes
//      back to Axl's turn, said in plain words;
//   2. the work runs in the BACKGROUND (no mode, no Confirm, no cap — §2): a company → the house analyst's run on it
//      (prometheus/layer.askCompany: his trade); a theme → made, its members picked, live at once and scored
//      (themes.addUserTheme, uncapped and forced live);
//   3. the PULSE under the prompt box meanwhile — the session's waiting line (`waiting.analysis`, `kind: 'analysis'`), which
//      the chat draws under the prompt box (frontend readWaiting.behindLines) on every open screen; no build, no mode;
//   4. ONE summary when it is done, as Axl's message — written in his voice from the result, NEVER HOW (§3: no questions,
//      odds, scenarios, network, forecasting machinery or agents by name), checked by code before it is posted.
// After it the name or theme is covered for everyone.

import { randomUUID } from 'node:crypto'
import { sessionService } from './session.service.js'
import { callStructured } from './llmStructured.js'
import { callOf } from './network/models.js'
import { recordUsage } from './tokenUsage.service.js'
import { logger } from './logger.service.js'
import { howWord, plainTrade } from './plainWords.js'

const LOG = '[analysis]'
/** The session's waiting line the pulse is (session.setWaiting). */
export const WAIT_KEY = 'analysis'
/** A line older than this is a run a restart cut off — it no longer blocks a new one (the chat hides it after 6 h). */
export const STALE_MS = 60 * 60_000
/** The pulse's words. Pure. */
export const pulseText = (title) => `Our analysis department · analysing ${title}`
export const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/

const WRITER_SYSTEM = [
    "You are Axl, the app's assistant, telling the user what OUR ANALYSIS DEPARTMENT found — its first read on a company or a theme the user asked it to cover.",
    'Write it for the user in plain, warm English: what the department sees — the rating and price target with their dates (a company), or the outlook near and far and the leading names (a theme); why; what could lift it and what could sink it; what would change its mind.',
    'NEVER HOW: never mention questions, odds, probabilities, percent chances, scenarios, a network, forecasts or forecasting, branches, signposts, models, or any analyst or agent by name. Say what the department sees and why — never how it got there. A price target, a range or a percent price move is fine.',
    'End with one line: the department keeps following it from now on, and its view updates as news comes in.',
    'Short: 6-12 lines. The first line is a bold heading naming the company or theme, ALONE on its line; the text starts on the next. Not advice: say it is the department\'s view.',
    'Answer as JSON {"text": "..."}.',
].join('\n')

const _deps = {
    sessions: sessionService,
    look: async (sym) => {
        const [{ situationDb }, { LOOK }] = await Promise.all([import('./situation/sourceDb.js'), import('./situation/companyLook.js')])
        return (await situationDb()).collection(LOOK).findOne({ symbol: sym }, { projection: { _id: 0, symbol: 1, name: 1, illiquid: 1 } })
    },
    // A name the house does not cover joins its company layer first — the user's pick (network/picks.js; network-ui.md 10):
    // the network reads it, then the house analyst models it. No cap on a user's analysis (§2 1): the daily ceiling does not refuse it.
    ask: async (sym, question, userId) => {
        const picked = await (await import('./network/picks.js')).pickCompany({ symbol: sym, user_id: userId ? String(userId) : null, wait: true })
        if (!picked?.ok) return { ok: false, reason: 'not_in_network', detail: picked?.reason ?? null }
        const l = await import('./prometheus/layer.js')
        return l.askCompany(sym, question, undefined, { ceiling: false })
    },
    tradeText: async (t) => (await import('./prometheus/view.js')).tradeText(t),
    addTheme: async (name, question) => (await import('./situation/themes.js')).addUserTheme({ name, question, capped: false, force: true }),
    themeRead: async (name, code) => (await import('./tools/forecast.tools.js')).houseGroupRead({ group: { name, code, related: [] } }),
    call: (args) => callStructured(args),
    record: (userId, model, usage) => recordUsage(userId, model, usage, 'analysis'),
    now: () => Date.now(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (s, max = 80) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * The subject a tool call names → `{ kind: 'company', symbol } | { kind: 'theme', name }`, or `{ reason }`. Pure.
 */
export function subjectOf({ company = null, theme = null } = {}) {
    const sym = clean(company, 12).toUpperCase().replace(/^\$/, '')
    if (sym) return SYMBOL.test(sym) ? { kind: 'company', symbol: sym } : { reason: `"${company}" is not a ticker` }
    const name = clean(theme, 60)
    if (name.length >= 3) return { kind: 'theme', name }
    return { reason: 'name the company (its ticker) or the theme' }
}

/**
 * Start an analysis (the user said yes) → `{ ok: true, started: true, title }` or `{ ok: false, reason }` (said by Axl in
 * plain words). The work runs on after this returns; its summary lands in the session. Never throws.
 */
export async function startAnalysis({ userId, sessionId, company = null, theme = null, question = null }, deps = _deps) {
    try {
        const subject = subjectOf({ company, theme })
        if (subject.reason) return { ok: false, reason: subject.reason }
        const session = await deps.sessions.get({ sessionId, userId })
        if (!session) return { ok: false, reason: 'no open conversation to bring the result to' }
        const on = session.waiting?.[WAIT_KEY] ?? null
        if (on && deps.now() - (on.since ?? 0) < STALE_MS) return { ok: false, reason: `our analysis department is already working on ${on.title} for you — one at a time; I'll bring that first` }
        if (subject.kind === 'company') {
            const me = await deps.look(subject.symbol).catch(() => null)
            // Not on our list says just that — never that the company is not listed (2026-12-08: ANT, listed Nov 19, was
            // refused as if it were not a public company; the list took in new listings only by hand until then).
            if (!me) return { ok: false, reason: `${subject.symbol} is not on our analysis department's list of companies yet — a new listing joins it within a week; if ${subject.symbol} is a US-listed company, ask me again then` }
            if (me.illiquid) return { ok: false, reason: `our analysis department covers companies that trade enough (about $300M in market value and $1M a day) — ${subject.symbol} is too small for it` }
        }
        const title = subject.kind === 'company' ? subject.symbol : subject.name
        const id = `ana_${randomUUID().slice(0, 8)}`
        // The subject and question ride the line, so a restart can pick the work up again (sweep).
        await deps.sessions.setWaiting({ sessionId, userId, key: WAIT_KEY, entry: { kind: 'analysis', id, title, text: pulseText(title), since: deps.now(), subject, question: question ? clean(question, 300) : null } })
        logger.info(LOG, 'started', { sessionId, subject })
        // Fire and forget: the turn answers now; the summary comes when the work is done.
        Promise.resolve().then(() => runAnalysis({ userId, sessionId, subject, question, id }, deps)).catch(err => logger.error(LOG, 'the run threw', { error: err.message }))
        return { ok: true, started: true, title }
    } catch (err) {
        logger.warn(LOG, 'could not start', { error: err.message })
        return { ok: false, reason: 'it could not be started just now — ask me again in a minute' }
    }
}

// Refusals from the work, in the user's words — never a code or a mechanism.
const COMPANY_REFUSED = { busy: 'the department is on it already — ask me again in a few minutes', ceiling: "the department has done today's analyses — ask me again tomorrow", off: 'the department is not taking on new names just now',
    not_in_network: 'it has no industry or theme of ours to follow it under yet' }

/** The work, then ONE message, then the pulse cleared. Never throws. Exported for tests. */
export async function runAnalysis({ userId, sessionId, subject, question = null, id }, deps = _deps) {
    let content
    try {
        content = subject.kind === 'company' ? await companyRun(subject, question, userId, deps) : await themeRun(subject, question, userId, deps)
    } catch (err) {
        logger.warn(LOG, 'the analysis failed', { subject, error: err.message })
        content = `Our analysis department couldn't finish its look at ${subject.symbol ?? subject.name} just now. Ask me again and they'll pick it up.`
    }
    await post({ userId, sessionId, content, subject }, deps)
    // The pulse off — only this analysis's (a new one started meanwhile is left).
    try {
        const s = await deps.sessions.get({ sessionId, userId })
        if (s?.waiting?.[WAIT_KEY]?.id === id) await deps.sessions.setWaiting({ sessionId, userId, key: WAIT_KEY, entry: null })
    } catch (err) { logger.warn(LOG, 'the pulse was not cleared', { error: err.message }) }
    logger.info(LOG, 'done', { sessionId, subject })
}

/**
 * The summary into the session it was asked in — or, when that one was filed meanwhile (the user started a new chat), into
 * the user's chat now, so it is never lost. Never throws.
 */
async function post({ userId, sessionId, content, subject }, deps) {
    const message = { agent: 'axl', role: 'assistant', content, ref: { analysis: { kind: subject.kind, id: subject.symbol ?? subject.name } } }
    try {
        const r = await deps.sessions.append({ sessionId, userId, message })
        if (!r?.reason) return
        const now = await deps.sessions.getActive({ userId })
        const again = now?.sessionId ? await deps.sessions.append({ sessionId: now.sessionId, userId, message }) : { reason: 'no_active' }
        if (again?.reason) logger.warn(LOG, 'the summary was not posted', { sessionId, reason: again.reason })
    } catch (err) { logger.warn(LOG, 'the summary was not posted', { error: err.message }) }
}

/**
 * At boot: an analysis a restart cut off (its line still up) is RUN AGAIN — the user said yes; their read still comes.
 * @returns {Promise<number>} the analyses picked up
 */
export async function sweep(deps = _deps) {
    const list = await Promise.resolve(deps.sessions.findWaiting(WAIT_KEY)).catch(err => { logger.warn(LOG, 'sweep could not list sessions', { error: err.message }); return [] })
    let n = 0
    for (const s of list) {
        const w = s.waiting?.[WAIT_KEY]
        if (!w?.subject?.kind) { await Promise.resolve(deps.sessions.setWaiting({ sessionId: s.sessionId, userId: s.userId, key: WAIT_KEY, entry: null })).catch(() => {}); continue }
        Promise.resolve().then(() => runAnalysis({ userId: s.userId, sessionId: s.sessionId, subject: w.subject, question: w.question ?? null, id: w.id }, deps)).catch(err => logger.error(LOG, 'a resumed run threw', { error: err.message }))
        n++
    }
    if (n) logger.info(LOG, 'analyses a restart cut off — run again', { n })
    return n
}

async function companyRun({ symbol }, question, userId, deps) {
    const r = await deps.ask(symbol, question ?? `A user asked our analysis department to cover ${symbol}.`, userId)
    if (!r?.ok) return `Our analysis department couldn't take ${symbol} on right now — ${COMPANY_REFUSED[r?.reason] ?? 'something went wrong on their side; ask me again later'}.`
    const body = plainTrade(await deps.tradeText(r.trade))
    return writeSummary({ kind: 'company', title: symbol, body }, userId, deps, () => fallbackCompany(r.trade))
}

async function themeRun({ name }, question, userId, deps) {
    const added = await deps.addTheme(name, question ?? `A user asked our analysis department to cover ${name}.`)
    if (!added?.ok) return `Our analysis department couldn't take "${name}" on right now — ${plainReason(added?.reason) ?? 'ask me again later'}.`
    if (!added.live) return `Our analysis department looked at "${name}" but didn't take it on as a theme of its own: ${(added.reasons ?? []).map(plainReason).filter(Boolean).join('; ') || 'it did not hold together as a group'}. I can still tell you what I know about it.`
    const read = await deps.themeRead(added.theme?.name ?? name, added.theme?.code ?? null).catch(() => null)
    const members = (added.theme?.members ?? []).map(m => m.symbol).slice(0, 12)
    const body = plainTrade([`THEME: ${added.theme?.name ?? name}. Its companies: ${members.join(', ') || 'n/a'}.`, read?.text ?? 'Its first read is not in yet — it is scored at the next weekly pass.'].join('\n'))
    return writeSummary({ kind: 'theme', title: added.theme?.name ?? name, body }, userId, deps, () => `**${added.theme?.name ?? name}** — our analysis department has started covering it (${members.slice(0, 6).join(', ')}${members.length > 6 ? ', …' : ''}). Its first read is in the Analysis view, and it keeps following it from now on.`)
}

/** A reason the work gave, in plain words — one that names the machinery is left out (null). Pure. */
export const plainReason = (r) => (r && !howWord(r) ? String(r) : null)

/** The company summary when the writer's fails its check: code's, from the trade's ratings and targets alone. Pure. */
export function fallbackCompany(t) {
    const hs = (t?.horizons ?? []).map(h => `- to ${h.ends_on}: **${String(h.verdict).toUpperCase()}**${h.pt ? ` — target $${h.pt}${h.pt_low && h.pt_high ? ` (range $${h.pt_low}–$${h.pt_high})` : ''}` : ''}${h.conviction ? `, ${h.conviction} conviction` : ''}`)
    return [`**${t?.symbol} — our analysis department's first read**`, ...hs, '', 'The department keeps following it from now on; its view updates as news comes in.'].join('\n')
}

/**
 * A bold heading the text runs straight on from ("**Costco (COST): Hold** The department's…") gets its own line; a name
 * led into with a dash or a colon ("**CVX** — rated BUY") is meant that way and stays. Pure.
 */
export function headingOwnLine(text) {
    return String(text ?? '').replace(/^(\*\*[^*\n]+\*\*)[ \t]*(?=[^\s—–:-])/, '$1\n\n')
}

/** The writer's summary, checked (never how); once more on a slip, then code's fallback. */
async function writeSummary({ kind, title, body }, userId, deps, fallback) {
    let note = ''
    for (let attempt = 0; attempt < 2; attempt++) {
        const r = await deps.call({ ...callOf('analysis_summary'), systemPrompt: WRITER_SYSTEM, maxTokens: 4000,
            user: [`THE ${kind.toUpperCase()}: ${title}`, '', "THE DEPARTMENT'S WORK (internal — say what it SEES, never how):", body, note].join('\n'),
            schema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } },
            onUsage: (u, m) => { Promise.resolve(deps.record(userId, m, u)).catch(() => {}) } }).catch(err => ({ data: null, reason: err.message }))
        const text = String(r?.data?.text ?? '').trim()
        const slip = text ? howWord(text) : 'nothing written'
        if (!slip) return headingOwnLine(text)
        logger.warn(LOG, 'the summary was refused', { title, slip, attempt })
        note = `\nYOUR LAST TRY SAID "${slip}" — a word the user must never read. Write it again without it.`
    }
    return fallback()
}

