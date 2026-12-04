// THE FORECAST MODE's desk (docs/design/forecast-questions.md; Roy, 2026-11-29: "a builder mode like atlas and mentor and
// analyst" — and "it should be pulsing checking or building under the user prompt box and when finished offering a summary
// like with other builders; Axl can talk about it after it already exists"). A builder whose turn is CODE, on its own lane:
//   1. CHECK the question against what the house tracks (situation/questionCheck);
//   2. what the house can ANSWER — the same question, a near one the user wants shown, a company with a part of its own,
//      advice, a refusal — ends READY with an ANSWER summary (`draft.kind: 'answer'`: nothing to confirm, Done only);
//      nothing is built and the week's question is kept;
//   3. what it must BUILD — a new question, a near one built anyway, a company with no part of its own — spends the week's
//      question (forecastQuestions: one a week, the allow-list none), is recorded and built (situation/userQuestion), and
//      ends READY with its summary to Confirm — or NOT BUILT with why (the week used, the build's own refusal).
// Working state: `{ question: { text, by, near, verdict, company, recordId }, draft }`.

import { buildUserQuestion } from '../situation/userQuestion.js'
import { canAsk, recordQuestion, markQuestion } from '../forecastQuestions.service.js'
import { BUILD_MINE } from './questions.js'
import { forecastActions, FORECAST_REASONS } from './actions/forecast.actions.js'

const LOG = '[forecast:desk]'
/** The line a build that ends with nothing starts with (builds.declineReason reads it). */
export const NOT_BUILT = 'NOT BUILT —'

const _deps = {
    check: async (q) => (await import('../situation/questionCheck.js')).checkQuestion(q),
    // A part of the company's OWN (`co:SYM`) — a member row in a theme's or an industry's part is not the house's read on it
    // (dev, 2026-11-29: QUBT, a member of the quantum theme's part, was "tracked already" with no call of its own).
    ownPart: async (sym) => {
        const [{ situationDb }, { PARTS }] = await Promise.all([import('../situation/sourceDb.js'), import('../situation/companyParts.js')])
        return Boolean(await (await situationDb()).collection(PARTS).findOne({ key: `co:${String(sym).toUpperCase()}`, status: 'open' }, { projection: { _id: 0, key: 1 } }))
    },
    // The house's forecast on the name as text — one helper, shared with ask_forecast and the analyst's turns.
    company: async (sym) => (await import('../tools/forecast.tools.js')).houseForecastText(sym),
    // A GROUP's read (Roy, 2026-11-30); one the house does not track is proposed as a theme first — this lane waits for it.
    group: async (check, question) => (await import('../tools/forecast.tools.js')).houseGroupRead(check, { question, propose: true }),
    matchText: async (m) => (await import('../situation/questionCheck.js')).matchText(m),
    canAsk: (userId) => canAsk(userId), record: (row) => recordQuestion(row),
    build: (args) => buildUserQuestion(args), mark: (id, set) => markQuestion(id, set),
    // PROMETHEUS AS THE COMPANY LAYER (PROMETHEUS_LAYER; prometheus-company-layer.md §9.6): a company question is a run of
    // his (his trade under 7 days old answers it) — no one-company part, and the week's question is not spent.
    layer: async () => (await import('../prometheus/layer.js')).layerOn(),
    ask: async (sym, question) => (await import('../prometheus/layer.js')).askCompany(sym, question),
    tradeText: async (t) => (await import('../prometheus/view.js')).tradeText(t),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * What the check leads to → 'answer' (from what the house tracks — nothing built) · 'build' (a new question, a near one
 * the user wants built anyway, a company with no part of its own) · 'failed' (the check did not run). Pure.
 */
export function forecastPath(check, { near = null, ownPart = false } = {}) {
    if (!check?.ok) return 'failed'
    if (check.verdict === 'new') return 'build'
    if (check.verdict === 'close') return near === BUILD_MINE ? 'build' : 'answer'
    if (check.verdict === 'company') return ownPart ? 'answer' : 'build'
    return 'answer'
}

/** The reason when the week's question is spent. Pure. */
export function weekUsedLine(next) {
    const day = next ? new Date(next).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'Monday'
    return `your question for this week is built already — the next one opens on ${day}`
}

// The house's answer, for the user (matchText's note to a model said as a plain fact).
const plain = (t) => String(t ?? '').replace(/: these odds hold on that branch alone — say so, never as plain odds\./, ': these odds hold only on that branch.')

/**
 * The ANSWER summary — what the house already says, and that nothing was built. `body` the house's text; `added` (a group's)
 * what became of its theme: one ADDED now is said in the header, not "nothing was built" (Roy, 2026-11-30). Pure.
 */
export function answerSummary(check, body = null, { added = null } = {}) {
    const kept = 'Nothing was built — your weekly question is kept.'
    if (check.verdict === 'same') return [`**The house already tracks this.** ${kept}`, '', plain(body)].join('\n')
    if (check.verdict === 'close') return [`**The house tracks a near question** — ${check.differs || 'not quite yours'}. ${kept}`, '', plain(body), '',
        `To put your exact question in, ask it again and choose "${BUILD_MINE}".`].join('\n')
    if (check.verdict === 'company') return [`**The house already reads ${check.company} on its own.** ${kept}`, '', body ?? ''].join('\n').trim()
    if (check.verdict === 'group') {
        const name = check.group?.name ?? 'this group', nowLive = added?.live && !added.already
        const head = nowLive ? `**${name} — added as a theme the house now tracks${added.scored?.ok ? ', and read just now' : ''}.** Your weekly question is kept.` : `**The house's read on ${name}.** ${kept}`
        return [head, '', body ?? 'The house could not read it just now.'].join('\n').trim()
    }
    if (check.verdict === 'not_a_question') return `**Not a question the forecast can decide** — ${check.reason || 'it asks for a view or advice'}. ${kept}\n\nAsk it as an event, decided by a date — e.g. "Does the Fed cut its rate by June 30, 2027?"`
    return `**Not a question the forecast asks** — ${check.reason || 'it cannot be decided by a date'}. ${kept}`
}

/** The state after a turn: the draft a build made (or the answer), the question kept. Pure. */
export function forecastNextState(prev, result) {
    return { ...(prev ?? {}), question: result.question ?? prev?.question ?? null, draft: result.draft ?? null }
}

async function run({ state, common }, deps = _deps) {
    const q = state?.question
    if (!q?.text) return { reply: `${NOT_BUILT} there is no question to build.` }
    const userId = common?.userId ?? null
    // 1. The check.
    const check = await deps.check(q.text).catch(() => ({ ok: false }))
    const own = check?.verdict === 'company' && check.company ? await deps.ownPart(check.company).catch(() => false) : false
    const path = forecastPath(check, { near: q.near ?? null, ownPart: own })
    const asked = { ...q, verdict: check?.verdict ?? null, company: check?.company ?? null }
    if (path === 'failed') return { reply: `${NOT_BUILT} the check against the forecast could not run just now — try again.`, question: asked }
    // 1b. A company, with Prometheus as the company layer: his trade.
    if (check.verdict === 'company' && check.company && await Promise.resolve(deps.layer?.()).catch(() => false)) {
        const r = await deps.ask(check.company, q.text).catch(err => ({ ok: false, reason: err.message }))
        // Refused by the layer's guards (askCompany): said in the user's words, never as a code.
        const why = { busy: ' — he is on it already; ask again in a few minutes', ceiling: " — he has done the day's work-ups; ask again tomorrow", off: ' — he is not taking new names just now' }
        if (!r?.ok) return { reply: `${NOT_BUILT} the house's analyst could not work ${check.company} up just now${why[r?.reason] ?? (r?.reason ? ` (${r.reason})` : '')}.`, question: asked }
        const head = r.fresh ? `**The house's trade on ${check.company}** — from its latest look.` : `**The house's analyst has worked ${check.company} up just now.**`
        return { reply: [head, '', await deps.tradeText(r.trade)].join('\n'), draft: { kind: 'answer', verdict: 'company', trade: r.trade.id }, question: asked }
    }
    // 2. Answered from what the house tracks.
    if (path === 'answer') {
        const body = check.verdict === 'company' ? await deps.company(check.company).catch(() => null)
            : check.verdict === 'group' ? await deps.group(check, q.text).catch(() => null)
            : check.match ? await deps.matchText(check.match) : null
        // A group's read comes with what became of its theme; the rest are text.
        const text = body && typeof body === 'object' ? body.text : body
        return { reply: answerSummary(check, text, { added: body && typeof body === 'object' ? body.added : null }), draft: { kind: 'answer', verdict: check.verdict }, question: asked }
    }
    // 3. Built: the week's question first.
    const allowed = await Promise.resolve(deps.canAsk(userId)).catch(() => ({ ok: true }))
    if (!allowed.ok) return { reply: `${NOT_BUILT} ${weekUsedLine(allowed.next)}.`, question: asked }
    const recordId = await Promise.resolve(deps.record({ userId, question: q.text, by: q.by ?? null, verdict: check.verdict, near: check.match?.question ?? null, company: check.company ?? null })).catch(() => null)
    const r = await deps.build({ question: q.text, by: q.by ?? null, check, userId })
    if (!r?.ok) {
        await Promise.resolve(deps.mark(recordId, { status: 'declined', reason: r?.reason ?? null })).catch(() => {})
        return { reply: `${NOT_BUILT} ${r?.reason ?? 'it could not be built'}.`, question: { ...asked, recordId } }
    }
    await Promise.resolve(deps.mark(recordId, { status: 'ready', cost_usd: r.cost_usd ?? null })).catch(() => {})
    return { reply: r.summary, draft: r.draft, question: { ...asked, recordId } }
}
/** Test seam: the turn with its own deps. */
export const _run = run

export const forecastDesk = {
    agent: 'forecast',
    log:   LOG,
    nextState: forecastNextState,
    // A build on the table is work too: a NOT BUILT one has no draft, and Dismiss (the pipe's discard) must clear it.
    hasWork: (state) => !!state?.draft || !!state?.build,
    run: (args) => run(args, _deps),
    actions: forecastActions,
    reasons: FORECAST_REASONS,
    done: (result) => ({ reply: result.reply, ...(result.draft ? { draft: result.draft } : {}) }),
}
