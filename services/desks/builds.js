// A BUILD IN THE BACKGROUND (docs/design/modes-and-builders.md M7/M10, step 5b — Roy, 2026-11-20): after the question
// card is answered, the builder works on its own while the chat goes back to General — Axl answers meanwhile.
//
// The build lives on the builder's own state (one per builder — the state IS the work on its table):
//   build: { id, status, title, since, readyAt?, pending? }
//     queued    another builder is building — its answers wait in `pending` (M10: one build at a time)
//     building  the builder's turns run in the background: they keep no floor and their replies are the build's
//               (ref.build — the work pane shows them, the chat does not)
//     awaiting  the builder needs the user: a turn ended with nothing in flight and no go — its last reply comes into
//               the chat, and the mode goes back to the builder (the user's reply goes to it)
//     ready     the builder said go: built, waiting for the user's Confirm (Generate) — never saved on its own
//     failed    a turn failed
//
// Every call here is made under the session's desk lock (a turn's, a commit's); a queued build's first turn is started
// fire-and-forget, so it queues behind the lock instead of waiting for it.

import { randomUUID } from 'node:crypto'
import { sessionService } from '../session.service.js'
import { agentDepth } from './turnLock.js'
import { logger } from '../logger.service.js'
export { GUARDED, isBuildOpen, openBuilds, buildOpenMessage } from './openBuild.js'

const LOG = '[builds]'
// A build turn that stopped on a STATEMENT, not a question — "the earlier price figures are not in this turn, I won't
// invent them" (the drive, 2026-11-20) — has nobody to say "go on" in the background: the build says it, this many times.
export const MAX_CARRIES = 3

/**
 * Does a builder's reply ask the user something? A question mark near its end (its last 400 characters — a question with
 * its options listed under it still counts). In doubt it does: a question is the user's, never carried past. Pure.
 */
export function asksTheUser(text) {
    return /\?/.test(String(text ?? '').trim().slice(-400))
}

const MAX_QUESTION = 600
const MAX_OPTIONS = 6

/**
 * The builder's question as a card (step 8): its LAST paragraph with a question mark, and the bullet lines under it as
 * the options ("- A: the pullback at $436"); "Other" always. A reply that asks nothing (the carries ran out on a
 * statement) is put as it is, to be answered in words. Pure.
 */
export function midQuestion(text) {
    const clean = (s) => String(s ?? '').replace(/\*\*/g, '').trim()
    const lines = String(text ?? '').split('\n')
    let at = -1
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].includes('?') && !/^\s*[-*•\d]+[.)]?\s/.test(lines[i])) { at = i; break }
    if (at < 0) {
        return { id: 'answer', header: 'Answer', question: `The build stopped here: ${clean(text).slice(-MAX_QUESTION)} — how should it go on?`, multiSelect: false, other: true, options: [] }
    }
    // The paragraph the question ends: back to the blank line before it.
    let from = at
    while (from > 0 && lines[from - 1].trim() && !/^\s*[-*•]\s/.test(lines[from - 1])) from--
    const question = clean(lines.slice(from, at + 1).join(' ')).slice(-MAX_QUESTION)
    const options = []
    for (const l of lines.slice(at + 1)) {
        const m = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/)
        if (!m) { if (options.length && !l.trim()) continue; if (options.length) break; continue }
        const label = clean(m[1]).slice(0, 120)
        if (label && !options.some(o => o.label === label)) options.push({ label })
        if (options.length >= MAX_OPTIONS) break
    }
    return { id: 'answer', header: 'Answer', question, multiSelect: false, other: true, options }
}

/**
 * Could the build be confirmed now? Each builder's own "done" (step 9): a trade — the readiness the pane's Generate reads;
 * a new book — a sized plan on the table; a review — reviewed (its changes, or none = hold); coverage — a draft the
 * analyst stands behind. Pure.
 */
export function generatable(state, agent = 'mentor') {
    if (agent === 'portfolio') return state?.reviewMode ? state?.reviewed === true : !!state?.pendingPlan
    if (agent === 'analyst') return state?.standing === true && !!state?.draft
    // The Forecast mode (forecast-questions.md): a built question on the table.
    if (agent === 'forecast') return !!state?.draft
    return !!state?.draft && state?.view?.readiness?.ready === true
}

/**
 * The app's note that sends a book breaking its hard limits back to Atlas — each limit as the checks wrote it. RESIZE
 * the holdings first; more cash only when resizing cannot bring it inside (Roy 2026-12-03 — a drive answered a stress
 * limit with half the book in cash). Pure.
 */
export function limitsNote(blocking) {
    return `[App note, not the user's words: the plan breaks the book's HARD limits, so it is not ready. Fix each one in the plan — keeping THE BOOK'S SPLIT — by RESIZING the holdings first; hold more cash only when resizing cannot bring it inside, and say why. Then emit the corrected <portfolio_plan> with go:]\n${(blocking ?? []).map(b => `- ${b}`).join('\n')}`
}

/** A book that still breaks its limits past the carries — the reason its bar shows (Change or Dismiss). Pure. */
export function limitsReason(blocking) {
    const first = (b) => String(b).split(/(?<=[.;])\s/)[0].replace(/[.;]$/, '')
    return `it still breaks the book's limits — ${(blocking ?? []).map(first).join('; ')}`.slice(0, 600)
}

/**
 * The app's note that carries a stalled build on — in the BUILDER's own words for "nothing to build". The analyst's is a
 * PASS (analyst_system_prompt: a line beginning "PASS —", no coverage) — the TSLA prod build, 2026-11-21: told the trade
 * wording, the analyst that had PASSED twice answered "No trade: I can't build a TSLA trade setup with the tools
 * available in this analyst role", and the screen said "no trade on coverage". Pure.
 */
export function carryLine(agent = 'mentor') {
    const none = agent === 'analyst'
        ? 'If you cannot defend a number, say so in ONE line that starts with "PASS —" and why.'
        // The portfolio manager's own words (the Milestone A drive: told the trade wording while his sleeves were still being
        // researched, he answered "No trade: … no eligible covered names").
        : agent === 'portfolio'
            ? 'A sleeve still being researched is NOT a reason to stop: its research comes back to you on its own. Only if the book cannot be built at all, say so in ONE line that starts with "No trade:" and why.'
            : 'If there is no trade to build, say so in ONE line that starts with "No trade:" and why.'
    return "[App note, not the user's words: the user is not here — the build runs in the background. Carry on building from where you stopped: " +
        "call your tools again for any figure you need (a previous turn's numbers are not repeated to you), and finish it. Ask the user only " +
        `what their answers do not settle. ${none}]`
}

/** Under the card's "Decide for me": the answer the build gives to its builder's own question. */
export const DECIDE_ANSWER = '[App note, not the user\'s words: you asked a question, but the user chose "Decide for me" on the card — they answer none mid-build. Decide it yourself, say in one line what you chose and why, and finish the build.]'

/**
 * The app's note that sends the user's card answer back to the build. The answer may be NO: "I don't want to update
 * Nvidia" (prod, 2026-11-24) was told "carry on building with that … then go", and the analyst re-modelled NVDA anyway.
 * A no ends the build in the builder's own "nothing to build" line (declineReason), which the bar offers to Dismiss. Pure.
 */
export function answerNote(agent, text) {
    const stop = agent === 'analyst' ? 'one line that starts with "PASS — the user does not want this built"' : 'one line that starts with "No trade: the user does not want this built"'
    return `[App note: the user answered your question on the card, in the background build.]\n${text}\n` +
        `If that answer says they do not want this built (no, leave it, not now, nothing), do not build it: reply with only ${stop}. ` +
        'Otherwise carry on building with it — call your tools again for any figure you need — then go.'
}

/** A decline that is the user's own no (answerNote's words), not the builder's verdict. */
export const USER_DECLINED = /^the user does not want this built/i

/** The builder's verdict that there is nothing to build — a line starting "No trade:". → its reason, or null. Pure. */
export function noTradeReason(text) {
    const m = String(text ?? '').match(/(?:^|\n)\s*(?:\*\*)?no trade(?:\*\*)?\s*[:—-]\s*(.+)/i)
    return m ? m[1].replace(/\*\*/g, '').trim().slice(0, 300) : null
}

/** The analyst's verdict that it cannot defend a number — a line starting "PASS —". → its reason, or null. Pure. */
export function passReason(text) {
    const m = String(text ?? '').match(/(?:^|\n)\s*(?:\*\*)?PASS(?:\*\*)?\s*[:—–-]\s*(.+)/)
    return m ? m[1].replace(/\*\*/g, '').trim().slice(0, 300) : null
}

/** The Forecast mode's "nothing to build" — a line starting "NOT BUILT —" (forecast.desk). → its reason, or null. Pure. */
export function notBuiltReason(text) {
    const m = String(text ?? '').match(/(?:^|\n)\s*NOT BUILT\s*[:—–-]\s*(.+)/)
    return m ? m[1].trim().slice(0, 300) : null
}

/** A builder's "nothing to build", in its own words: the analyst's PASS, the forecast's NOT BUILT, anyone's "No trade:". → its reason, or null. */
export const declineReason = (text, agent) => (agent === 'analyst' ? passReason(text) ?? noTradeReason(text) : agent === 'forecast' ? notBuiltReason(text) : noTradeReason(text))
export const BUILDERS = Object.freeze(['mentor', 'portfolio', 'analyst', 'forecast'])
export const ACTIVE = Object.freeze(['building', 'awaiting'])
const now = () => Date.now()

/** The builder's build, or null. */
export const buildOf = (state) => state?.build ?? null
/** Is the builder working in the background right now? */
export const isBuilding = (state) => state?.build?.status === 'building'
/** The ref a line said FOR a build carries — the pane's, not the chat's — or null (no build in the background). */
export const buildRef = (state) => (isBuilding(state) ? { build: state.build.id } : null)

/** The work a build is about, in a few words — "NVDA trade", "Growth book". Pure. */
export function buildTitle(agent, answers = {}, state = null) {
    if (agent === 'mentor') {
        const name = String(answers.name?.choice && answers.name.choice !== 'Find one for me' ? answers.name.choice : answers.name?.other ?? state?.active_asset ?? '').trim().toUpperCase()
        return name ? `${name} trade` : 'a trade'
    }
    if (agent === 'portfolio') {
        const obj = String(answers.objective?.choice ?? answers.objective?.other ?? '').trim()
        return obj ? `${obj} book` : 'a portfolio'
    }
    if (agent === 'forecast') {
        const q = String(answers.question?.other ?? state?.question?.text ?? '').trim()
        return q ? `"${q.length > 48 ? `${q.slice(0, 47)}…` : q}"` : 'a question'
    }
    return 'coverage'
}

/** Is anything still in flight for this builder's build — a read it waits on, a chain step, a held go, a turn of ITS OWN queued? */
export function stillWorking(session, agent, depth = 0) {
    const chain = session?.chain
    if (chain && chain.status !== 'done' && (chain.origin === agent || chain.current?.to === agent)) return true
    if (session?.agentState?.[agent]?.go_pending) return true
    // `echo_map`: the deleted event analyst's status line (2026-11-30) — an old session may still carry one; it is no build's.
    if (Object.values(session?.waiting ?? {}).some(w => w && w.kind !== 'echo_map')) return true
    return depth > 1
}

/** The builds in a session, for Axl's turn context — one line each. Pure. */
export function buildLines(agentState = {}) {
    const ROLE = { mentor: 'the trader', portfolio: 'the portfolio manager', analyst: 'the analyst', forecast: "the forecast (a user's question built into it)" }
    const SAY = { queued: 'queued behind another build', building: 'building in the background', awaiting: 'has a question for the user — on the card above the prompt box, answered there', declined: 'found NO TRADE — the user may Change it or Dismiss it', ready: 'READY — waiting for the user to review and Generate it in the pane', failed: 'failed — the user can try it again' }
    return BUILDERS.map(a => [a, agentState?.[a]?.build]).filter(([, b]) => b && SAY[b.status])
        .map(([a, b]) => `- ${ROLE[a]}: ${b.title} — ${a === 'analyst' && b.status === 'declined' ? `PASSED — no price target it can defend${b.reason ? ` (${b.reason})` : ''}; the user may Change it or Dismiss it`
            : a === 'forecast' && b.status === 'declined' ? `NOT BUILT${b.reason ? ` — ${b.reason}` : ''}; the user may Dismiss it`
                : a === 'forecast' && b.status === 'ready' ? (agentState?.forecast?.draft?.kind === 'answer' ? 'ANSWERED from what the house already tracks — its summary is shown; nothing to confirm' : "READY — the user reviews it and Confirms it into the house's forecast") : SAY[b.status]}`)
}

// The turn path, imported when a queued build starts: turns.js → … → here would otherwise be a cycle.
const defaultRunTurn = async (args) => (await import('./turns.js')).runQueued(args)

// Atlas's sleeves still out for a session (sleeveSource) — imported when asked: sleeveSource → chat → … would be a cycle.
const defaultSleevesOut = async (sessionId) => (await import('../sleeveSource.service.js')).sleevesOut(sessionId)

export function makeBuilds({ sessions = sessionService, depth = agentDepth, runTurn = defaultRunTurn, sleevesOut = defaultSleevesOut } = {}) {
    const write = (user, sessionId, agent, state) => sessions.setAgentState({ sessionId, userId: user._id, agent, state })

    /**
     * Start a build from the answered card — or queue it behind the one running (M10). The caller holds the lock and runs
     * the first turn when `run` is true.
     * @returns {Promise<{ run: boolean, build: object }>}
     */
    async function start({ user, sessionId, agent, state, title, text, input }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        const busy = BUILDERS.some(a => a !== agent && ACTIVE.includes(session?.agentState?.[a]?.build?.status))
        // The account(s) picked on the card go with the build: its later turns are chain steps (a read landing) that carry
        // none of their own — without them the trader stopped to ask for the account (the drive, 2026-11-20).
        const accounts = Array.isArray(input?.accounts) && input.accounts.length ? { accounts: input.accounts, mainAccountId: input.mainAccountId ?? null } : {}
        // The card's "Decide for me" goes with the build too: a hand-off that lands later (a sleeve's research) must know
        // whether to offer the user a choice or make it (the Milestone A drive: Atlas asked under "Decide for me").
        const decide = input?.decide === true ? { decide: true } : {}
        const build = { id: `bld_${randomUUID().slice(0, 8)}`, status: busy ? 'queued' : 'building', title, since: now(), ...accounts, ...decide, ...(busy ? { pending: { text, input } } : {}) }
        await write(user, sessionId, agent, { ...(state ?? {}), build })
        logger.info(LOG, busy ? 'build queued' : 'build started', { sessionId, agent, title })
        return { run: !busy, build }
    }

    /** Start the oldest queued build, if no build is running. Fire-and-forget: its turn queues behind the caller's lock. */
    async function startNext({ user, sessionId }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        const st = session?.agentState ?? {}
        if (BUILDERS.some(a => ACTIVE.includes(st[a]?.build?.status))) return null
        const [agent] = BUILDERS.filter(a => st[a]?.build?.status === 'queued').sort((a, b) => st[a].build.since - st[b].build.since)
        if (!agent) return null
        const { pending, ...b } = st[agent].build
        await write(user, sessionId, agent, { ...st[agent], build: { ...b, status: 'building', since: now() } })
        runTurn({ user, sessionId, agent, text: pending?.text ?? '', input: { ...(pending?.input ?? {}), buildId: b.id }, origin: 'opening', turnId: `build_${b.id}_${now()}` })
            .catch(err => logger.warn(LOG, 'queued build failed to start', err.message))
        return agent
    }

    /**
     * Carry a build on with the app's note — after a turn that stopped on a statement, or a go that was not ready yet (the
     * reason in `note`). At most MAX_CARRIES a build. Fire-and-forget (the turn queues behind the caller's lock).
     * @returns {Promise<boolean>} false when the carries are spent (the build is the user's then)
     */
    async function carry({ user, sessionId, agent, note = null, buildId = null }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        const state = session?.agentState?.[agent]
        const b = state?.build
        if (!b || b.status !== 'building' || (b.carries ?? 0) >= MAX_CARRIES) return false
        // A turn of ANOTHER build (one the user dismissed) never carries this one on.
        if (buildId && b.id !== buildId) return false
        await write(user, sessionId, agent, { ...state, build: { ...b, carries: (b.carries ?? 0) + 1 } })
        runTurn({ user, sessionId, agent, text: note ? `${carryLine(agent)}\n${note}` : carryLine(agent), input: { buildId: b.id }, origin: 'opening', turnId: `build_${b.id}_carry_${now()}` })
            .catch(err => logger.warn(LOG, 'carry failed to start', err.message))
        logger.info(LOG, 'build carried on', { sessionId, agent, carries: (b.carries ?? 0) + 1, note: note ? 'not ready' : 'statement' })
        return true
    }

    /** The builder said go: built, waiting for the user's Confirm. Then the next queued build. */
    async function ready({ user, sessionId, agent, buildId = null }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        const state = session?.agentState?.[agent]
        if (!state?.build) return false
        if (buildId && state.build.id !== buildId) return false
        // A NEW BOOK THAT BREAKS ITS HARD LIMITS (allocationChecks, atlas-on-network.md §10 step 6) is not done — here, the
        // one place every "ready" passes (settle, and the chain runner on a build's go): back to Atlas with each limit, as
        // the chain's own go does. Marked ready, its Confirm was refused `limits_broken` and nothing saved (the talk-first
        // drives, 2026-12-02 — the 2022 replay 23% against a 20% limit; the parts 71/29 against 50/50). Past the carries it
        // is the user's — NOT as ready (a Confirm that cannot work, Roy 2026-12-03): it ends needing a change, the limits
        // named, with Change and Dismiss.
        const blocking = agent === 'portfolio' && !state.reviewMode ? (state.pendingPlan?.checks?.blocking ?? []) : []
        if (blocking.length) {
            if (await carry({ user, sessionId, agent, buildId, note: limitsNote(blocking) })) return 'carried'
            const fresh = (await sessions.get({ sessionId, userId: user._id }))?.agentState?.[agent] ?? state
            await write(user, sessionId, agent, { ...fresh, build: { ...fresh.build, status: 'declined', reason: limitsReason(blocking) } })
            logger.info(LOG, 'build needs a change — it still breaks the book\'s limits', { sessionId, agent, limits: blocking.length })
            await startNext({ user, sessionId })
            return 'declined'
        }
        // Coverage is named once the analyst has drafted it ("MSFT coverage").
        const title = agent === 'analyst' && state.draft?.symbol ? `${String(state.draft.symbol).toUpperCase()} coverage` : state.build.title
        await write(user, sessionId, agent, { ...state, build: { ...state.build, title, status: 'ready', readyAt: now() } })
        logger.info(LOG, 'build ready', { sessionId, agent, title: state.build.title })
        await startNext({ user, sessionId })
        return true
    }

    /**
     * After a builder's turn (runQueued, inside the lock): a build still building with nothing in flight needs the user —
     * its last reply comes into the chat and the mode goes back to the builder. A failed turn fails the build.
     */
    async function settle({ user, sessionId, agent, out, buildId = null }) {
        if (!BUILDERS.includes(agent)) return null
        // A turn that was REFUSED (a route's opening onto an open build — `build_open`) did no work: nothing to settle.
        if (out?.reason && out.reason !== 'error') return null
        const session = await sessions.get({ sessionId, userId: user._id })
        const state = session?.agentState?.[agent]
        const b = state?.build
        if (!b || b.status !== 'building') return null
        // AN IN-FLIGHT TURN OF A DISMISSED BUILD (M20 — Roy, 2026-12-02): the turn named the build it was run for, and the
        // build on the table now is another one — its result settles nothing (none on the table: returned above).
        if (buildId && b.id !== buildId) return null
        if (out?.reason === 'error') {
            await write(user, sessionId, agent, { ...state, build: { ...b, status: 'failed' } })
            await startNext({ user, sessionId })
            return 'failed'
        }
        if (out?.stopped || stillWorking(session, agent, depth(sessionId, agent))) return null
        // A sleeve the turn sent is still out (being screened, or researched): its hand-back is the build's next turn —
        // ready now, and that hand-back would rebuild the plan behind the summary (the talk-first drive, 2026-12-02).
        if (agent === 'portfolio' && await Promise.resolve(sleevesOut(sessionId)).catch(() => 0) > 0) return null
        const rows = await sessions.messagesForAgent({ sessionId, userId: user._id, agent, afterSeq: 0 })
        const last = [...(rows ?? [])].reverse().find(r => r.role === 'assistant' && r.ref?.build === b.id)
        // DECLINED (step 10 — the drive): the builder's verdict is that there is no trade. Not carried on (three paid turns
        // asking him to build what he has ruled out), not a question: the bar says it — Change or Dismiss. FIRST: a verdict
        // of no trade beats a draft still left from before it (the drive: after a Change, "No trade: …", and the old draft
        // was confirmed and armed).
        // The analyst's PASS is its "no trade": it ends the build the first time, with its reason — never carried on.
        const declined = declineReason(last?.content, agent)
        // The user's own NO on the card (answerNote): nothing to Change or Dismiss — the build is simply off the table.
        if (declined && USER_DECLINED.test(declined)) {
            const { build: _gone, ...left } = state
            await write(user, sessionId, agent, left)
            await startNext({ user, sessionId })
            logger.info(LOG, 'build dropped — the user said no', { sessionId, agent, title: b.title })
            return 'dropped'
        }
        if (declined) {
            const sym = String(state?.draft?.symbol ?? state?.active_symbol ?? '').toUpperCase()
            const title = agent === 'analyst' && sym && b.title === 'coverage' ? `${sym} coverage` : b.title
            await write(user, sessionId, agent, { ...state, build: { ...b, title, status: 'declined', reason: declined } })
            await startNext({ user, sessionId })
            logger.info(LOG, 'build declined', { sessionId, agent, title: b.title })
            return 'declined'
        }
        // Could it be confirmed now → the build is DONE, go or no go — even when it ends asking "shall I apply it?", which IS
        // the Confirm (after a Change the trader said "press Update" instead of going — the drive, 2026-11-20; a review ends
        // asking to accept). Otherwise: stopped on a statement → carry it on (a few times); on a question → the card.
        // ready() sends a book that breaks its hard limits back to Atlas instead (→ 'carried'), or past the carries ends it
        // needing a change (→ 'declined').
        if (generatable(state, agent)) {
            const r = await ready({ user, sessionId, agent })
            return r === 'carried' || r === 'declined' ? r : 'ready'
        }
        if (!asksTheUser(last?.content) && await carry({ user, sessionId, agent })) return 'carried'
        // "DECIDE FOR ME" (the card): a question is the builder's to answer, not the user's — told so twice in its prompt, it
        // still asked (the talk-first drives, 2026-12-02). The build answers for the user and carries on; past the carries,
        // the card as always (a builder that cannot stop asking is a thing the user must see).
        if (b.decide && asksTheUser(last?.content) && await carry({ user, sessionId, agent, note: DECIDE_ANSWER })) return 'carried'
        // THE BUILD PAUSES ON A CARD (step 8, M8): the builder's question — with the options it listed — above the prompt
        // box; the chat stays where the user is. Answering it sends the build back to work (asking.answer).
        const card = await sessions.append({ sessionId, userId: user._id, message: {
            agent, role: 'assistant', kind: 'questions', content: `${b.title} — a question before it goes on.`,
            ref: { state: 'open', mid: true, buildId: b.id, questions: [midQuestion(last?.content)] },
        } })
        await write(user, sessionId, agent, { ...state, build: { ...b, status: 'awaiting', ...(card?.message ? { card: card.message.seq } : {}) } })
        logger.info(LOG, 'build needs the user', { sessionId, agent, title: b.title })
        return 'awaiting'
    }

    /**
     * The summary's CHANGE, a failed build's RETRY, a stale one's RECHECK before Confirm (step 6, M9/M13/M14): the build goes
     * back to the background — its turns hidden again, its carries reset — and comes back READY with a new summary. The
     * caller holds the desk lock; the turn queues behind it.
     * @returns {Promise<{ ok: true } | { reason: string }>}
     */
    async function rework({ user, sessionId, agent, kind, text = null }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        const state = session?.agentState?.[agent]
        const b = state?.build
        if (!b) return { reason: 'no_build' }
        // `drop`: a build with nothing to save (declined, failed) taken off the table — Dismiss, where discard has no draft.
        if (kind === 'drop') {
            if (!['declined', 'failed'].includes(b.status)) return { reason: 'wrong_status' }
            const { build: _gone, ...left } = state
            await write(user, sessionId, agent, left)
            await startNext({ user, sessionId })
            return { ok: true }
        }
        const from = { change: ['ready', 'awaiting', 'declined'], retry: ['failed'], recheck: ['ready'] }[kind]
        if (!from) return { reason: 'invalid_action' }
        if (!from.includes(b.status)) return { reason: 'wrong_status' }
        const change = String(text ?? '').trim().slice(0, 1000)
        if (kind === 'change' && !change) return { reason: 'change_required' }
        const note = kind === 'change'
            ? `[App note, not the user's words: the user was shown this build and asks for a change: "${change}". Make exactly that change — call your tools again for any figure you need — then go.]`
            : kind === 'recheck'
                ? `[App note, not the user's words: the user is about to confirm this build, made ${Math.max(1, Math.round((now() - (b.readyAt ?? b.since)) / 60_000))} minutes ago. Recheck it against the current price and chart — redraw anything that moved, keep what still holds — then go.]`
                : carryLine(agent)
        const { readyAt: _r, ...rest } = b
        await write(user, sessionId, agent, { ...state, build: { ...rest, status: 'building', carries: 0, ...(kind === 'change' ? { change } : {}) } })
        runTurn({ user, sessionId, agent, text: note, input: { buildId: b.id }, origin: 'opening', turnId: `build_${b.id}_${kind}_${now()}` })
            .catch(err => logger.warn(LOG, `${kind} failed to start`, err.message))
        logger.info(LOG, `build ${kind}`, { sessionId, agent, title: b.title })
        return { ok: true }
    }

    /**
     * The user answered the build's question card (step 8): back to the background with the answer. Caller holds the lock.
     * @returns {Promise<{ ok: true } | { reason: string }>}
     */
    async function resume({ user, sessionId, agent, text = '', pick = null }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        const state = session?.agentState?.[agent]
        const b = state?.build
        if (!b || b.status !== 'awaiting') return { reason: 'wrong_status' }
        const { card: _answered, pending, picking: _picked, ...rest } = b
        // THE PICK (M18): the build's held answers run now, with the name picked in place of "Find one for me".
        if (pick && pending) {
            const answers = String(pending.text ?? '').replace(/(Which stock\? )Find one for me/, `$1${pick}`)
            await write(user, sessionId, agent, { ...state, build: { ...rest, title: `${pick} trade`, status: 'building', carries: 0 } })
            runTurn({ user, sessionId, agent, text: answers, input: { ...(pending.input ?? {}), buildId: b.id }, origin: 'opening', turnId: `build_${b.id}_pick_${now()}` })
                .catch(err => logger.warn(LOG, 'the picked build failed to start', err.message))
            logger.info(LOG, 'build picked', { sessionId, agent, pick })
            return { ok: true }
        }
        await write(user, sessionId, agent, { ...state, build: { ...rest, status: 'building', carries: 0 } })
        runTurn({ user, sessionId, agent, input: { buildId: b.id }, origin: 'opening', turnId: `build_${b.id}_answer_${now()}`, text: answerNote(agent, text) })
            .catch(err => logger.warn(LOG, 'resume failed to start', err.message))
        logger.info(LOG, 'build resumed', { sessionId, agent, title: b.title })
        return { ok: true }
    }

    /**
     * A build with no card (step 9): a portfolio review the review card opened, coverage asked for in Analyst mode — started
     * (or queued) and its first turn run in the background; the chat goes back to Axl. The caller holds the lock.
     */
    async function begin({ user, sessionId, agent, state, title, text, input = {} }) {
        const started = await start({ user, sessionId, agent, state, title, text, input })
        await sessions.setFloor({ sessionId, userId: user._id, agent: 'axl' })
        if (started.run) {
            runTurn({ user, sessionId, agent, text, input: { ...input, answered: true, buildId: started.build.id }, origin: 'opening', turnId: `build_${started.build.id}_${now()}` })
                .catch(err => logger.warn(LOG, 'the build failed to start', err.message))
        }
        return started
    }

    /**
     * At boot (step 10 — the drive found it): a build still BUILDING was cut off by the restart; nothing runs it now. It is
     * marked failed — its bar offers Retry, the user decides (no paid turn while they may be away) — and the queue moves.
     * @returns {Promise<number>} the builds swept
     */
    async function sweep() {
        const list = await sessions.findBuilding().catch(err => { logger.warn(LOG, 'sweep could not list sessions', err.message); return [] })
        let n = 0
        for (const s of list) {
            const user = { _id: s.userId }
            for (const agent of BUILDERS) {
                const state = s.agentState?.[agent]
                if (state?.build?.status !== 'building') continue
                await write(user, s.sessionId, agent, { ...state, build: { ...state.build, status: 'failed', failedBy: 'restart' } }).catch(() => {})
                n++
            }
            await startNext({ user, sessionId: s.sessionId }).catch(() => {})
        }
        if (n) logger.info(LOG, 'builds a restart cut off — marked failed (Retry)', { n })
        return n
    }

    return { start, startNext, carry, ready, settle, rework, resume, begin, sweep }
}

export const builds = makeBuilds()
