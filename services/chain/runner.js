// The chain runner (unified-chat plan phase 5c, decision 11: the SERVER runs the chain).
//
// After EVERY turn — the user's or the chain's — it asks the reply three things, from the declared tables
// (rules.js), never the model's say-so:
//   needs the user?  → a `decision` message (with taps when there is a choice) and the chain stops;
//   routed?          → the chain ends (the floor moved; the user's next message is the next turn);
//   emitted an artifact? → a `handoff` message (sender → receiver, the receiver's brief) and the receiver's
//                          turn runs, queued, with no user message.
// And what a ROUTE carries (plan phase 7, J4): the user's words for the desk it lands on (`opening`) run as
// that desk's first turn; an `edit` reopens the item it names, asking first when its desk holds other work.
// Answering a decision by typing is just the next turn. Only taps need an explicit continue: a paused or
// interrupted chain, the step cap, a real choice (a busy agent; the next name in a queue).
//
// The chain's state lives on the session (`session.chain`), written BEFORE each step — a restart finds it,
// and the boot sweep pauses it and asks (G4: never an automatic re-run). A chain step that is refused or
// fails pauses the chain and offers to try again — it is never left "running" with nothing in flight.

import { sessionService } from '../session.service.js'
import { deskOf, entryOf, handBackOf, RECEPTION } from '../desks/registry.js'
import { DESK_DEFS, hasWork } from '../desks/index.js'
import { canSpeak } from '../desks/sessionTurn.js'
import { withSessionLock, sessionDepth } from '../desks/turnLock.js'
import { findForEdit, lookupForEdit } from '../desks/entityLookup.js'
import { sealing as defaultSealing } from '../desks/seal.js'
import { isAdminUserCached } from '../../api/user/user.model.js'
import { KIND, makeArtifact } from './artifact.js'
import { receiverOf, briefFor } from './contracts.js'
import { emitted, decisionFor, endedChain } from './rules.js'
import { requestRead as _requestRead, readTarget as _readTarget } from '../mentorReads.service.js'
import { logger } from '../logger.service.js'
import { keepBounded } from '../bounded.util.js'
import { builds as defaultBuilds, isBuilding, buildRef, buildOpenMessage } from '../desks/builds.js'
import { revisionNote, revisionTitle } from '../desks/analyst.desk.js'

const LOG = '[chain]'
export const MAX_STEPS = 12
// The name a reopened item's card shows ("NVDA", "Growth book") instead of its id.
const nameOf = (doc) => doc?.asset ?? doc?.name ?? doc?.symbol ?? null
// What an opening may carry: the user's own sentence, passed on — never a document.
const MAX_OPENING_CHARS = 4000
// The per-turn extras the user's turn carried that the desk a route lands on needs too — never a card press's
// ops, a seed or a brief, which were for the turn they rode.
const carried = (input) => {
    const out = {}
    for (const k of ['accounts', 'mainAccountId', 'clientTime']) if (input?.[k] != null) out[k] = input[k]
    return out
}

const newChain = (origin) => ({
    id: `chn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    status: 'running', origin, steps: 0, startedAt: Date.now(),
    next: null, current: null, queue: null, awaiting: null, pauseRequested: false,
})

// The user a turn acts as when no request carries one (the restart sweep, a settled sleeve): the id AND the
// role — an admin's chain keeps an admin's reach (Atlas's coverage refresh is admin-only). The cached admin
// read every desk turn already uses, not a second lookup.
const _loadUser = async (userId) => ({ _id: String(userId), role: (await isAdminUserCached(userId)) ? 'admin' : 'trader' })

// Whether a name came into house coverage (the house analyst's live trade, §11) — what a finished research run reports to Atlas.
const _covered = async (ticker) => !!(await (await import('../prometheus/store.js')).liveTrade(String(ticker ?? '').toUpperCase()))

/**
 * Mentor's line on the turn a read is asked for: which read, and how many names are ahead of it on the house's one
 * research run (Roy, 2026-11-11: it waits in line — say so). Pure. `t` — { symbol, horizon }; `r` — readFor's answer.
 */
export function readWaitLine(t, r) {
    // The DECIDING read (no horizon yet — argus-rework.md §2.3): what the trade is worth, and on which horizon.
    if (t.horizon == null) {
        const again = r.need === 'reinit' ? 'the coverage again (it is over 30 days old, or a report has come out since)' : 'the coverage'
        const ahead = r.ahead > 0 ? ` It waits in line behind ${r.ahead} name${r.ahead === 1 ? '' : 's'} in the house's research (about four minutes each).` : ''
        return `Before I say whether ${t.symbol} is worth trading, and on which horizon, I'm reading the business first — ${again}.${ahead} I'll carry on as soon as it lands.`
    }
    const what = r.need === 'view' ? `the ${t.horizon} view (the coverage is on the other horizon)`
            : r.need === 'reinit' ? 'the coverage again (it was not live)' : 'the full coverage'
    const ahead = r.ahead > 0 ? ` It waits in line behind ${r.ahead} name${r.ahead === 1 ? '' : 's'} in the house's research (about four minutes each).` : ''
    return `Before I build the ${t.horizon} trade on ${t.symbol}, I'm reading the business first — ${what}.${ahead} I'll carry on as soon as it lands.`
}

/** A build cut short by the tool budget is carried on at most this many turns in a row (Roy, 2026-11-12: auto-continue). */
const MAX_CARRY = 3

// Why an armed go came back unarmed, in words (setups.service patchSetup: `cannot_arm_<gate reason>`, …).
const armWhy = (reason) => String(reason ?? 'arm_failed').replace(/^cannot_arm_/, '').replace(/_/g, ' ')

/**
 * The desks that can say <go> (argus-rework.md §2.2, Roy 2026-11-12) — what it presses, and whether it needs the marked
 * accounts. Mentor: generate AND arm. Atlas: generate the book — activating it stays the user's press. BOTH take the marked
 * accounts, as their Generate press does: a book's holdings with no venue are refused one by one (`no_venue`, so the book
 * was `nothing_saved` — the Atlas drive, 2026-11-12). Atlas's also needs the plan's capital (`positionSize`) — Roy, 2026-11-12.
 */
const GO = Object.freeze({
    mentor:    Object.freeze({ action: 'generateArmed', accounts: true }),
    portfolio: Object.freeze({ action: 'generate', accounts: true, capital: true, checks: true }),
})

export function makeChainRunner({
    sessions = sessionService, desks = DESK_DEFS, maxSteps = MAX_STEPS,
    loadUser = _loadUser, isCovered = _covered, lock = withSessionLock,
    findEdit = findForEdit, lookupEdit = lookupForEdit, sealing = defaultSealing,
    reads = { request: _requestRead, target: _readTarget }, depth = sessionDepth, builds = defaultBuilds,
} = {}) {
    // The queued-turn runner (startTurn's runQueued) — bound after construction, because it needs this
    // runner's afterTurn in return (services/desks/turns.js wires the pair).
    let runQueued = null
    const bindRunQueued = (fn) => { runQueued = fn }
    // The commit pipe's held entry (act.actHeld) — bound after construction, like runQueued (services/desks/turns.js).
    let actHeld = null
    const bindAct = (fn) => { actHeld = fn }
    // How many turns in a row a build has been carried on, by session and desk (carryOn). In memory: one instance runs
    // the turns, and a restart forgetting a count only allows a few more carries.
    const carryCount = new Map()
    // The deciding reads already handed to Mentor, by `${sessionId}|${symbol}` — each once, whether it was fresh (askRead)
    // or landed later (readSettled). Both are BOUNDED (keepBounded): in memory, never pruned by a session ending.
    const handedDecide = new Set()

    /**
     * THE CHAT'S STATUS LINE for a read in line (Roy, 2026-11-14: a read takes minutes, and after one line the chat went
     * quiet) — `r` a readFor answer: waiting / missing sets it, anything else clears it. Never fails a turn.
     */
    const showWaiting = async ({ userId, sessionId, symbol, horizon, kind, r }) => {
        if (!sessions.setWaiting || !symbol || !kind) return
        const on = ['waiting', 'missing'].includes(r?.state)
        const entry = on ? { symbol, horizon: horizon ?? null, kind, ahead: Number.isFinite(r.ahead) ? r.ahead : null, running: Boolean(r.running), since: Date.now() } : null
        await sessions.setWaiting({ sessionId, userId, key: `${symbol}|${kind}`, entry }).catch(err => logger.warn(LOG, 'waiting line not set', err.message))
    }

    const save = (user, sessionId, chain) => sessions.setChain({ sessionId, userId: user._id, chain })
    const end  = (user, sessionId, chain) => save(user, sessionId, endedChain(chain))

    async function decide({ user, sessionId, agent, decision, chain }) {
        await sessions.append({ sessionId, userId: user._id, message: {
            agent, role: 'assistant', kind: 'decision', content: decision.question,
            ref: { choices: decision.choices, view: agent },
        } })
        if (chain) {
            await save(user, sessionId, {
                ...chain, pauseRequested: false,
                status:   decision.choices.length ? 'awaiting' : 'waiting',
                awaiting: decision.choices.length ? { agent, choices: decision.choices.map(c => c.id) } : null,
            })
        }
    }

    /** Hand an artifact to its receiver and run the receiver's turn. */
    async function hop({ user, session, chain, art, from, index = 0, force = false, forBuild = null }) {
        const sessionId = session.sessionId
        const to = receiverOf(art)
        if (!to || !canSpeak(to, session, user)) return end(user, sessionId, chain)

        // BUSY: the receiver holds the user's own UNSEALED work (its desk says what work is) that this chain
        // did not give it — ask before the chain takes it over. The desk that started the chain is never busy
        // to it: Atlas's own sleeve coming back is the work Atlas is waiting for.
        const theirs = session.agentState?.[to] ?? null
        if (!force && to !== chain.origin && theirs?.chainId !== chain.id && hasWork(to, theirs)) {
            return decide({ user, sessionId, agent: 'axl', chain: { ...chain, next: { art, from, index } }, decision: {
                question: `There is other unsaved work with the ${deskOf(to)?.role ?? 'desk'} — finish that first or set it aside?`,
                choices: [{ id: 'finish', label: 'Finish that first' }, { id: 'aside', label: 'Set it aside' }],
            } })
        }
        if (chain.steps >= maxSteps) {
            return decide({ user, sessionId, agent: from, chain: { ...chain, next: { art, from, index } }, decision: {
                question: `The chain has taken ${chain.steps} steps on its own — keep going?`,
                choices: [{ id: 'more', label: 'Keep going' }],
            } })
        }

        const brief = briefFor(art, { index })
        await sessions.append({ sessionId, userId: user._id, message: {
            agent: from, role: 'assistant', kind: 'handoff', to, content: brief.text,
            ref: { artifact: { kind: art.kind, key: art.key, items: art.items, context: art.context, status: art.status } },
        } })
        // The receiver works FOR this chain now (the busy rule reads the mark). Set aside → it starts clean;
        // otherwise what it holds is kept — a desk's own conversation-long state (Atlas's mandate) is not
        // thrown away to receive a hand-off.
        const base = force ? (desks[to]?.emptyState?.() ?? {}) : (theirs ?? desks[to]?.emptyState?.() ?? {})
        await sessions.setAgentState({ sessionId, userId: user._id, agent: to, state: { ...base, chainId: chain.id } })
        // A builder building in the background takes the hand-off without the floor — the chat stays where the user is
        // (step 5b; the drive found the trader's read landing pulled the chat to him).
        if (!isBuilding(theirs)) await sessions.setFloor({ sessionId, userId: user._id, agent: to })
        const step = chain.steps + 1
        // Written BEFORE the turn runs: a restart mid-turn finds `current` and can offer to run it again.
        await save(user, sessionId, {
            ...chain, status: 'running', steps: step, next: null, awaiting: null, pauseRequested: false,
            current: { to, input: brief.input, step },
            queue:   art.context?.queued ? { artifact: art, index } : chain.queue,
        })
        // A HAND-BACK FOR A BUILD (`forBuild` — a sleeve's research for a book being built): the turn names its build and runs
        // only while that build is still building (sessionTurn — the talk-first drive, 2026-12-02: two hand-backs queued
        // before "ready" ran after it, rebuilt the plan behind the summary and held the Confirm for six minutes). Named
        // `build_<id>_…`, so a Dismiss stops it with the build's own turns (act._stopBuildTurn).
        const input  = forBuild ? { ...brief.input, buildId: forBuild, handBack: true } : brief.input
        const turnId = forBuild ? `build_${forBuild}_handback_${chain.id}_${step}` : `${chain.id}_${step}`
        runQueued?.({ user, sessionId, agent: to, text: null, input, turnId, origin: 'chain' })
            .catch(err => logger.warn(LOG, 'chain turn failed', err.message))
    }

    /** A route with the user's words: they run as the landing desk's first turn, queued like any turn. */
    function followRoute({ user, session, payload, turnId, input }) {
        const entry = entryOf(payload.route)
        const text  = typeof payload.opening === 'string' ? payload.opening.trim().slice(0, MAX_OPENING_CHARS) : ''
        if (!entry || !text || !canSpeak(entry.agent, session, user)) return
        // origin 'opening', not 'user': an opening runs ONE turn and never another opening or edit — two desks
        // routing to each other with openings would otherwise ping-pong paid turns with no cap and no chain to pause.
        // A hand-back to Axl runs as 'reception': Axl may send the question on ONCE (to an 'opening', which stops) — so
        // a question asked at the wrong desk costs at most two automatic turns, and never loops (Roy, 2026-11-13).
        const origin = payload.route === RECEPTION ? 'reception' : 'opening'
        runQueued?.({ user, sessionId: session.sessionId, agent: entry.agent, text, input: { ...carried(input), ...(payload.routeSymbol ? { routeSymbol: payload.routeSymbol } : {}) }, turnId: `${turnId ?? 'turn'}_${origin === 'reception' ? 'axl' : 'open'}`, origin })
            .catch(err => logger.warn(LOG, 'opening turn failed', err.message))
    }

    /**
     * A COVERAGE reopened for revision is a BUILD (Roy, 2026-11-21: "I am revising NVDA — instead of the building line it
     * only put a chip above the prompt box"): the analyst re-models it in the background, the building line says so, and
     * the summary's Confirm saves the revision — the way a portfolio's review runs (sessions.controller editInSession).
     * The chat stays with Axl. Other kinds reopen on their desk's floor, as before.
     */
    async function reviseInBackground({ user, sessionId, kind, doc }) {
        if (kind !== 'coverage') return
        const session = await sessions.get({ sessionId, userId: user._id })
        await builds.begin({ user, sessionId, agent: 'analyst', state: session?.agentState?.analyst ?? null, title: revisionTitle(doc?.symbol), text: revisionNote(doc?.symbol) })
            .catch(err => logger.warn(LOG, 'the revision build failed to start', err.message))
    }

    /**
     * An `edit`: reopen the item it names in the live session — the same openForEdit the edit route runs. Its
     * desk holding other unsealed work → ask (set it aside, or keep working). Nothing found → say so.
     */
    async function reopen({ user, sessionId, edit, agent }) {
        const say = (content) => sessions.append({ sessionId, userId: user._id, message: { agent, role: 'assistant', content } })
        const found = await findEdit({ kind: edit.kind, ref: edit.ref, user })
        if (!found.ok) {
            // Not theirs to revise (house coverage is an admin's) is a different answer from not found.
            return say(found.reason === 'forbidden'
                ? 'That one is not yours to change here — it is maintained by the house. I can show you what it says.'
                : 'I could not find that one to open — open it from its list and I will pick it up.')
        }
        const out = await sealing.openForEdit({ userId: user._id, sessionId, kind: edit.kind, entity: found.doc, name: nameOf(found.doc) })
        // Its desk lives in another chat (a setup asked for from Pythia's admin session): say where, move nothing.
        if (out.reason === 'wrong_scope') return say('That one opens in the main chat — reopen it there.')
        // Its builder has a build open (M20, 2026-12-02): said plainly — the build is the user's to finish first.
        if (out.reason === 'build_open') return say(`${buildOpenMessage(out.agent)}.`)
        if (out.reason === 'busy') {
            return decide({ user, sessionId, agent: 'axl', chain: { ...newChain('axl'), pending: { edit: { kind: edit.kind, id: found.id } } }, decision: {
                question: `There is other unsaved work with the ${deskOf(out.agent)?.role ?? 'desk'} — set it aside and open this?`,
                choices: [{ id: 'reopen', label: 'Set it aside and open it' }, { id: 'keep', label: 'Keep working' }],
            } })
        }
        if (out.reason) return logger.warn(LOG, 'reopen refused', { kind: edit.kind, reason: out.reason })
        await reviseInBackground({ user, sessionId, kind: edit.kind, doc: found.doc })
    }

    /** startTurn's after-hook: what, if anything, runs next. */
    async function afterTurn({ user, sessionId, agent, turnId, origin, out, input }) {
        if (!out) return
        // A BACKGROUND announcement (the event analyst's map landing, until Echo was deleted 2026-11-30) is no step of anything: no user acted, so
        // it must not end, pause or advance a chain the user has going (CR 2026-11-20).
        if (origin === 'background') return
        const session = await sessions.get({ sessionId, userId: user._id })
        if (!session) return
        // A chain is a DESK's: Axl's turns run in their own lane (step 5a) and never end, pause or advance one a builder
        // has going — his routes are still followed below.
        let chain = agent !== 'axl' && session.chain && session.chain.status !== 'done' ? session.chain : null

        // A CHAIN step that was refused or failed: pause and offer to try it again — `current` still names it.
        if (out.reason) {
            if (origin === 'chain' && chain) {
                return decide({ user, sessionId, agent, chain: { ...chain, next: null }, decision: {
                    question: 'That step did not go through — try it again?', choices: [{ id: 'continue', label: 'Try again' }],
                } })
            }
            return
        }
        // A hand-back its build no longer needs (finished or dismissed before the turn ran) did nothing: the chain is over.
        if (out.skipped) { if (chain) await end(user, sessionId, chain); return }
        if (out.stopped) { if (chain) await save(user, sessionId, { ...chain, status: 'paused', current: null }); return }

        // MENTOR'S READ (argus-rework.md step 3): once the build has a name and a confirmed horizon, Prometheus's read for
        // it must exist — code checks, and asks for a missing one. Said once in the chat, on the turn it is asked for.
        // A read handed over here queued Mentor's next turn on a NEW chain (hop): this turn's chain and session are stale
        // now, and nothing below may end, decide or carry on over it (CR 2026-11-12).
        if (agent === 'mentor' && await askRead({ user, sessionId, state: session.agentState?.mentor ?? null })) return
        // A DESK'S GO (argus-rework.md §2.2): Mentor or Atlas said done — generate it (Mentor's armed too), if code lets
        // them. A go that went through ended the session; nothing else runs after it.
        // A BUILD's go (step 5b): built — READY for the user's Confirm, never saved on its own.
        if (out.payload?.go && GO[agent] && isBuilding(session.agentState?.[agent])) {
            // Ready only when the draft could be generated — the readiness the pane's Generate reads. Not yet: carried on
            // with what is missing, as a refused go always was (the drive, 2026-11-20: "go" with no quantities).
            const r = session.agentState[agent]?.view?.readiness
            if (r && r.ready === false) {
                const why = [...(r.missing ?? []), ...(r.problems ?? [])].join('; ')
                await builds.carry({ user, sessionId, agent, buildId: input?.buildId ?? null, note: `Your go did not generate: it still needs ${why || 'more'}. Fix exactly that (size_position for a quantity), then go again.` })
                return
            }
            if (chain) await end(user, sessionId, chain)
            // A book that breaks its hard limits is left to the build's settle, right after this turn: its ready() sends it
            // back to Atlas ONCE (both calling it here and there carried it twice).
            const broken = agent === 'portfolio' && (session.agentState[agent]?.pendingPlan?.checks?.blocking ?? []).length > 0
            if (!broken) await builds.ready({ user, sessionId, agent, buildId: input?.buildId ?? null })
            return
        }
        if (out.payload?.go && GO[agent] && await deskGo({ user, sessionId, session, input, agent })) return
        // A one-answer build cut short by the turn's tool budget: carried on into another turn, at most MAX_CARRY in a row
        // (the count resets when the user speaks).
        if (origin === 'user') carryCount.delete(`${sessionId}:${agent}`)
        // Not when the user spoke meanwhile (their turn is queued behind this one, or a chain was asked to pause): their
        // message is the next thing that happens, never a stale "carry on".
        if (out.payload?.cut_short && GO[agent] && !out.payload?.route && !chain?.pauseRequested && depth(sessionId) <= 1
            && await carryOn({ user, sessionId, agent, input })) return

        const payload  = out.payload
        const state    = session.agentState?.[agent] ?? null
        const decision = decisionFor(agent, payload, state, chain)
        const art = decision || payload?.route ? null : emitted(agent, payload, state)

        // A chain MENTOR started on his own reads (a landed or fresh Prometheus read handed to him, Argus's pick coming back):
        // the user is talking to Mentor already — no "paused, continue?" and no "Mentor needs your call" cards (the TSLA
        // drive, 2026-11-12: two cards of noise in a one-answer build). The chain just ends; his reply is the answer.
        if (chain && chain.origin === 'mentor' && agent === 'mentor' && (chain.pauseRequested || decision)) {
            await end(user, sessionId, chain)
            return
        }

        // The user interjected while this chain turn ran: stop here, keep what comes next, ask.
        if (origin === 'chain' && chain?.pauseRequested) {
            return decide({ user, sessionId, agent, chain: { ...chain, next: art ? { art, from: agent, index: 0 } : null, current: null }, decision: {
                question: 'Paused while you spoke — continue the chain?', choices: art ? [{ id: 'continue', label: 'Continue' }] : [],
            } })
        }
        if (decision) {
            // Inside a chain, or when there is a real choice, the decision shows in the timeline as a card.
            if (chain || decision.choices.length) return decide({ user, sessionId, agent, decision, chain: chain ?? newChain(agent) })
            return
        }
        if (payload?.edit && origin === 'user') {
            if (chain) await end(user, sessionId, chain)
            return reopen({ user, sessionId, edit: payload.edit, agent })
        }
        if (payload?.route || !art) {
            if (chain) await end(user, sessionId, chain)
            // The user's own turn, or Axl sending on a question a desk handed back (never back to reception again), or an
            // opening turn's HAND-BACK route (Axl → Mentor's opening → "the stock picker will find one"): that one is
            // followed, as an opening — the picker cannot route on, and his name comes back through the chain. Not
            // following it left the floor on the picker with no turn run (the drive, 2026-11-17).
            const handBack = origin === 'opening' && !!handBackOf(agent, entryOf(payload?.route)?.agent)
            if (payload?.route && (origin === 'user' || handBack || (origin === 'reception' && payload.route !== RECEPTION))) {
                followRoute({ user, session, payload, turnId, input })
            }
            return
        }
        return hop({ user, session, chain: chain ?? newChain(agent), art, from: agent })
    }

    /**
     * A desk's go (GO below): Mentor saves AND arms the draft, Atlas saves the book — through the commit pipe's held
     * entry (this runs inside the turn's lock). Mentor's takes the accounts the user's screen marked for this turn — or,
     * on the chain turn after a read landed, the ones kept when the go was first held. Refused:
     *   read_pending → the go is held (`go_pending` on Mentor's state): the read's landing runs Mentor's turn, and his
     *                 next go uses the kept accounts. His read-wait line was already said (askRead).
     *   no accounts  → one line: mark the account, then say go.
     *   anything else → one line saying why (the setup routes' own words), nothing saved.
     * @returns {Promise<boolean>} true when it went through (the session has ended)
     */
    async function deskGo({ user, sessionId, session, input, agent }) {
        const rule = GO[agent]
        const state = session.agentState?.[agent] ?? null
        const say = (content) => sessions.append({ sessionId, userId: user._id, message: { agent, role: 'assistant', content } })
        // The name this go is for: a held go's accounts are kept for THAT name only (CR 2026-11-12 — a TSLA go held for its
        // read must never generate NVDA on TSLA's accounts).
        const symbol = String(state?.active_asset || state?.draft?.asset || '').toUpperCase().trim() || null
        try {
            let args = {}
            if (rule.accounts) {
                const marked = input?.accounts?.length ? { accounts: input.accounts, mainAccountId: input.mainAccountId ?? null } : null
                const held = state?.go_pending && (state.go_pending.symbol ?? null) === symbol ? state.go_pending : null
                args = marked ?? (held ? { accounts: held.accounts, mainAccountId: held.mainAccountId ?? null } : null)
                if (!args?.accounts?.length) {
                    await say(`It's ready, but no account is marked to put ${agent === 'portfolio' ? 'the book' : 'the trade'} in — mark one in the account picker and say go.`)
                    return false
                }
            }
            // Atlas's go needs the book's CAPITAL (Roy, 2026-11-12): without it nothing is sized, and a book is never built
            // on money the user did not name. Refused before the press, in words that ask for it.
            if (rule.capital && !(Number(state?.pendingPlan?.positionSize) > 0)) {
                await say('The book is built, but I need its capital before I generate it — how much should it deploy?')
                return false
            }
            // The book's HARD limits (allocationChecks, atlas-on-network.md §10 step 6): the plan goes back to the desk to fix them.
            const blocking = rule.checks ? (state?.pendingPlan?.checks?.blocking ?? []) : []
            if (blocking.length) {
                await say(`Not generated yet — the plan breaks the book's limits:\n${blocking.map(b => `- ${b}`).join('\n')}`)
                if (depth(sessionId) <= 1) await carryOn({ user, sessionId, agent, input })
                return false
            }
            if (!actHeld) { logger.warn(LOG, 'go not bound — nothing generated'); return false }
            const r = await actHeld({ user, sessionId, agent, action: rule.action, args })
            if (r.reason === 'read_pending' && rule.accounts) {
                // The state as it is NOW (this turn's snapshot predates the turn's own writes — its chain id among them).
                const now = (await sessions.get({ sessionId, userId: user._id }))?.agentState?.[agent] ?? state
                await sessions.setAgentState({ sessionId, userId: user._id, agent, state: { ...now, go_pending: { ...args, symbol } } })
                return false
            }
            if (r.reason) {
                const reason = desks[agent]?.reasons
                const why = (typeof reason === 'function' ? reason(r.reason) : reason?.[r.reason])?.[1] ?? r.reason
                await say(`Not generated yet — ${why}.`)
                // A one-answer build stalls on a refusal nobody is there to answer (the TSLA drive, 2026-11-12): the desk
                // gets the build back to fix what the refusal names and say go again — within the carry limit.
                if (depth(sessionId) <= 1) await carryOn({ user, sessionId, agent, input })
                return false
            }
            if (r.result?.armed === false) {
                // Saved, not armed: the session ended with "saved" — the new one says why it is not watching.
                logger.warn(LOG, 'go: generated, not armed', { reason: r.result.armReason })
                if (r.result.nextSessionId) {
                    await sessions.append({ sessionId: r.result.nextSessionId, userId: user._id, message: { agent, role: 'assistant',
                        content: `Saved, but not armed — ${armWhy(r.result.armReason)}. Open it from your Setups and arm it when that is fixed.` } }).catch(() => {})
                }
            }
            return true
        } catch (err) {
            logger.warn(LOG, 'go failed — nothing generated', { agent, error: err.message })
            await say("Something went wrong generating it — nothing was saved. Say go again, or press Generate.").catch(() => {})
            return false
        }
    }

    /**
     * Carry a build on that the turn's tool budget cut short (argus-rework.md §2.2: one answer, then the desk finishes —
     * nobody is there to say "continue"). A hand-off line to the same desk, then its turn queued, like a chain hop; the
     * turn's input (the marked accounts) rides along. After MAX_CARRY in a row it stops and says so.
     * @returns {Promise<boolean>} true when another turn was queued
     */
    async function carryOn({ user, sessionId, agent, input }) {
        const key = `${sessionId}:${agent}`
        const n = carryCount.get(key) ?? 0
        // Past the limit it stays past it until the USER speaks (afterTurn) — a system-queued turn never resets it. Said once.
        if (n >= MAX_CARRY) {
            if (n === MAX_CARRY) {
                keepBounded(carryCount, key, n + 1)
                await sessions.append({ sessionId, userId: user._id, message: { agent, role: 'assistant',
                    content: 'This build is taking longer than usual — say "continue" and I will carry on from here.' } })
            }
            return false
        }
        keepBounded(carryCount, key, n + 1)
        await sessions.append({ sessionId, userId: user._id, message: {
            agent, role: 'assistant', kind: 'handoff', to: agent, content: 'Carry on the build from where the last turn stopped.',
        } })
        runQueued?.({ user, sessionId, agent, text: null, input: carried(input), turnId: `carry_${agent}_${Date.now()}`, origin: 'chain' })
            ?.catch?.(err => logger.warn(LOG, 'carry-on turn failed', err.message))
        return true
    }

    /**
     * Ask for the read Mentor's build needs, if it is missing; never fails the turn.
     * @returns {Promise<boolean>} true when a fresh deciding read was HANDED to Mentor (his next turn is queued on a new chain)
     */
    async function askRead({ user, sessionId, state }) {
        try {
            const t = reads.target(state)
            if (!t) return false
            // A deciding read already handed (fresh here, or landed later through readSettled): never again.
            if (t.horizon == null && handedDecide.has(`${sessionId}|${t.symbol}`)) return false
            // …or one this turn already judged on (mentor.desk `decide_seen` — a hand-off's first turn reads both experts).
            if (t.horizon == null && state?.decide_seen === t.symbol) return false
            const r = await reads.request({ ...t, sessionId, userId: user._id })
            await showWaiting({ userId: user._id, sessionId, symbol: t.symbol, horizon: t.horizon, kind: r?.kind, r })
            // A DECIDING read already fresh (argus-rework.md §2.3): handed to Mentor at once, the way a landed one is — his
            // first reply had no reads to judge on, so his verdict is the turn this hand-off runs. Once per session and name.
            if (t.horizon == null && r?.state === 'ready' && r.decide) {
                return await _readSettled({ userId: user._id, sessionId, symbol: t.symbol, horizon: null }, r) === 'handed'
            }
            if (!r?.asked) return false
            await sessions.append({ sessionId, userId: user._id, message: { agent: 'mentor', role: 'assistant', content: readWaitLine(t, r), ref: buildRef(state) } })
            return false
        } catch (err) {
            logger.warn(LOG, 'read not asked for', { error: err.message })
            return false
        }
    }

    /** A user turn arrived while a chain runs: pause after the turn in flight (G4). */
    async function requestPause({ user, sessionId }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        if (session?.chain?.status === 'running') await save(user, sessionId, { ...session.chain, pauseRequested: true })
    }

    /**
     * A tap on a decision. @returns {{ ok: true } | { reason: string }}
     * Under the session lock, like every turn: its hand-off message must never interleave with a turn still
     * writing. (The receiver's turn it queues runs after the lock is released.)
     */
    function resume(args) { return lock(args.sessionId, () => _resume(args)) }

    async function _resume({ user, sessionId, choice }) {
        const session = await sessions.get({ sessionId, userId: user._id })
        const chain   = session?.chain
        if (!session || session.status !== 'active') return { reason: 'not_found' }
        // Only a chain that is actually waiting on the user takes a tap — a stale card on a finished chain does not.
        const allowed = chain?.status === 'awaiting' ? (chain.awaiting?.choices ?? [])
            : chain?.status === 'paused' ? ['continue', ...(chain.awaiting?.choices ?? [])]
            : []
        if (!allowed.includes(choice)) return { reason: 'no_such_choice' }

        if (choice === 'continue' || choice === 'more' || choice === 'aside') {
            if (chain.next) {
                await hop({ user, session, chain: { ...chain, steps: choice === 'more' ? 0 : chain.steps }, ...chain.next, force: choice === 'aside' })
                return { ok: true }
            }
            if (chain.current) {   // interrupted or failed mid-turn: run that step again, with the brief it had
                await save(user, sessionId, { ...chain, status: 'running', awaiting: null })
                runQueued?.({ user, sessionId, agent: chain.current.to, text: null, input: chain.current.input, turnId: `${chain.id}_${chain.current.step}_r${Date.now()}`, origin: 'chain' })
                    .catch(err => logger.warn(LOG, 'chain re-run failed', err.message))
                return { ok: true }
            }
            await end(user, sessionId, chain)
            return { ok: true }
        }
        if (choice === 'finish' || choice === 'keep') { await end(user, sessionId, chain); return { ok: true } }
        if (choice === 'reopen') {
            const edit  = chain.pending?.edit
            const found = edit ? await lookupEdit({ kind: edit.kind, id: edit.id, user }) : { ok: false }
            await end(user, sessionId, { ...chain, pending: null })
            if (!found.ok) return { reason: 'not_found' }
            const out = await sealing.openForEdit({ userId: user._id, sessionId, kind: edit.kind, entity: found.doc, name: nameOf(found.doc), force: true })
            if (out.reason) return { reason: out.reason }
            await reviseInBackground({ user, sessionId, kind: edit.kind, doc: found.doc })
            return { ok: true }
        }
        // 'research' (an investing list's top N → Prometheus) left on 2026-11-09 with Argus's lists (archive/README.md).
        // Nothing builds a research queue any more, so the 'next' branch below is dormant; it is the generic queue walk.
        if (choice === 'next') {
            const q = chain.queue
            if (q && q.index + 1 < q.artifact.items.length) {
                await hop({ user, session, chain, art: q.artifact, from: 'portfolio', index: q.index + 1 })
                return { ok: true }
            }
            // The run is over. What came back is what is IN coverage now — a name Prometheus passed on, or whose
            // draft was never initiated, is reported as researched-but-not-covered, never as covered.
            const sector = q?.artifact.context?.sector ?? null
            const items = [], declined = []
            for (const c of q?.artifact.items ?? []) {
                const row = { ticker: c.ticker, sector };
                (await isCovered(c.ticker) ? items : declined).push(row)
            }
            const done = makeArtifact({ kind: KIND.COVERAGE_SET, from: { agent: 'analyst', label: 'Research' }, items, context: { unfilled: [], declined } })
            if (chain.origin === 'portfolio') { await hop({ user, session, chain, art: done, from: 'analyst' }); return { ok: true } }
            await end(user, sessionId, { ...chain, queue: null })
            return { ok: true }
        }
        return { reason: 'no_such_choice' }
    }

    /**
     * A sleeve Atlas sent to be sourced has settled (sleeveSource → onSleeveSettled, plan phase 5d). The
     * screen is code (decision 1a), shown as ARGUS's work: Argus's line goes into Argus's segment — so a
     * follow-up to Argus can be answered — then what came back is handed to Atlas as a coverage set, saying
     * what did NOT come back too. Answers false when the session is gone, so the card is posted instead.
     * Under the session lock, like a turn.
     */
    function sleeveSettled(sleeve, outcome) { return lock(sleeve.sessionId, () => _sleeveSettled(sleeve, outcome)) }

    async function _sleeveSettled(sleeve, outcome) {
        const user    = await loadUser(sleeve.userId)
        const session = await sessions.get({ sessionId: sleeve.sessionId, userId: user._id })
        if (!session || session.status !== 'active') return false
        const school = sleeve.school ? ` (${sleeve.school})` : ''
        // A sleeve is named by what it is: its GICS sub-industry (and code — Atlas places by it), or the old sector sleeve.
        // A NAMED sleeve (the user's names, a theme's members) has neither: its note names it (the Milestone A drive said
        // "the null sleeve").
        const label = sleeve.industryCode && sleeve.industry ? `${sleeve.industry} (${sleeve.industryCode})` : (sleeve.sector ?? sleeve.industry ?? 'named names')
        const already = outcome.alreadyCovered ?? 0
        const tail = [
            outcome.passed.length     ? `${outcome.passed.length} passed on (no edge)` : null,
            outcome.failed.length     ? `${outcome.failed.length} failed to save` : null,
            outcome.unresolved.length ? `${outcome.unresolved.length} left unresearched` : null,
        ].filter(Boolean).join(', ')
        const line = outcome.covered.length
            ? `Screened ${outcome.screened} for the ${label} sleeve${school} → ${outcome.covered.length} now in coverage: ${outcome.covered.join(', ')}${tail ? `; ${tail}` : ''}.`
            : already
                ? `Screened ${outcome.screened} for the ${label} sleeve${school} → all ${already} already in coverage — nothing new to research${tail ? ` (${tail})` : ''}.`
                : `Screened ${outcome.screened} for the ${label} sleeve${school} → none came into coverage${tail ? ` (${tail})` : ''}.`
        // A sleeve sent for a build the user has since DISMISSED (M20, 2026-12-02 — the sleeve names its build): its research
        // stands in coverage, but nothing comes back into the session — no line in a chat that moved on, and no hand-back,
        // which would build the dismissed book again.
        if (sleeve.buildId && session.agentState?.portfolio?.build?.id !== sleeve.buildId) {
            logger.info(LOG, 'sleeve settled after its build was dismissed — ignored', { sessionId: sleeve.sessionId, build: sleeve.buildId })
            return true
        }
        // A book built in the background takes its sleeve's line into its pane (step 9).
        // Said by the portfolio manager (the stock picker, who said it until 2026-11-28, is deleted — forecast-view.md §7).
        await sessions.append({ sessionId: sleeve.sessionId, userId: user._id, message: { agent: 'portfolio', role: 'assistant', content: line, ref: buildRef(session.agentState?.portfolio) } })

        // A build already FINISHED (ready — the user is looking at its summary — or declined, failed): the line is the news,
        // no turn. A turn here rebuilt the plan behind the summary, and the Confirm confirmed another (the talk-first drive,
        // 2026-12-02). Atlas reads the coverage on his next turn — the user's Change, or a new build.
        const built = session.agentState?.portfolio?.build?.status
        if (['ready', 'declined', 'failed'].includes(built)) {
            logger.info(LOG, 'sleeve settled after its build finished — its line only, no turn', { sessionId: sleeve.sessionId, build: built })
            return true
        }


        // `sector` on an item is the sleeve's label (the brief groups by it) — the industry for an industry sleeve.
        const declined = [...outcome.passed, ...outcome.failed].map(ticker => ({ ticker, sector: label }))
        const art = makeArtifact({
            kind: KIND.COVERAGE_SET, from: { agent: 'analyst', label: 'Research' },
            items:   outcome.covered.map(ticker => ({ ticker, sector: label })),
            // A sleeve whose names were all covered already is READY, not unfilled: Atlas builds it from get_coverage.
            // Unfilled = nothing came back at all; names passed on are DECLINED (the brief says so), not "nothing screened".
            context: { unfilled: outcome.covered.length || already || declined.length ? [] : [label], declined, ready: !outcome.covered.length && already ? [label] : [],
                // The card's "Decide for me", carried on the build: the brief tells Atlas to choose, not to ask.
                decide: session.agentState?.portfolio?.build?.decide === true },
        })
        const chain = session.chain && session.chain.status !== 'done' ? session.chain : newChain('portfolio')
        const building = session.agentState?.portfolio?.build?.status === 'building' ? session.agentState.portfolio.build.id : null
        await hop({ user, session, chain: { ...chain, origin: 'portfolio' }, art, from: 'analyst', forBuild: building })
        return true
    }

    /**
     * Prometheus's read for a Mentor build has landed (mentorReads → onReadSettled; argus-rework.md step 3). His line goes
     * into his own segment; then, if Mentor is still on that name and horizon, the read is handed to Mentor and his turn
     * runs — the build carries on with the read in front of him. A user who moved on keeps the line, and nothing is
     * pushed into a different trade, nor another desk's running chain taken over. False when the session is gone. Under the
 * session lock, like a turn.
     */
    // Public: whether the read was taken (said or handed); askRead alone needs to know it was HANDED.
    function readSettled(pending, read) { return lock(pending.sessionId, () => _readSettled(pending, read)).then(r => r !== false) }

    async function _readSettled(pending, read) {
        const user    = await loadUser(pending.userId)
        const session = await sessions.get({ sessionId: pending.sessionId, userId: user._id })
        if (!session || session.status !== 'active') return false
        await showWaiting({ userId: user._id, sessionId: pending.sessionId, symbol: pending.symbol, kind: pending.kind ?? read.kind, r: null })
        const line = read.state === 'failed'
            ? `I could not make a read on ${pending.symbol}${pending.horizon ? ` for the ${pending.horizon}` : ''}.`
            : `${pending.symbol}${pending.horizon ? `, ${pending.horizon}` : ''}: ${read.facts}`
        // A build in the background takes the read into its pane, not the chat (step 5b).
        await sessions.append({ sessionId: pending.sessionId, userId: user._id, message: { agent: 'analyst', role: 'assistant', content: line, ref: buildRef(session.agentState?.mentor) } })

        const now = reads.target(session.agentState?.mentor ?? null)
        if (now?.symbol !== pending.symbol || now?.horizon !== pending.horizon) return true
        // Another desk's chain is running (an Atlas sleeve, say): it is not taken over. The line is in the timeline, and
        // Mentor reads the read in his context on his next turn (mentor.desk _prometheusRead).
        const running = session.chain && session.chain.status !== 'done' ? session.chain : null
        if (running && running.origin !== 'mentor') return true
        const art = makeArtifact({
            kind: KIND.PROMETHEUS_READ, from: { agent: 'analyst', label: 'Analyst' },
            items: [{ ticker: pending.symbol, horizon: pending.horizon, kind: read.kind ?? null, state: read.state, facts: read.facts ?? null, against: Boolean(read.against) }],
        })
        // A deciding read is handed ONCE per session and name, however it came (CR 2026-11-12: a landed one was handed again
        // by the next turn's askRead, which found it fresh — a second line and a second paid turn).
        if (pending.horizon == null) keepBounded(handedDecide, `${pending.sessionId}|${pending.symbol}`)
        await hop({ user, session, chain: running ?? newChain('mentor'), art, from: 'analyst' })
        return 'handed'
    }

    /** A read still in line after a run settled (mentorReads → onReadWaiting): the status line's count, kept current. */
    function readWaiting(pending, read) {
        // A house read (no user, resumed at boot) has no chat to show it in.
        if (!pending?.userId || !pending.sessionId) return Promise.resolve()
        return lock(pending.sessionId, async () => {
            const user = await loadUser(pending.userId)
            await showWaiting({ userId: user._id, sessionId: pending.sessionId, symbol: pending.symbol, horizon: pending.horizon, kind: pending.kind, r: read })
        })
    }

    /** At boot: every chain a restart cut off is PAUSED and its floor-holder asks (G4). */
    async function sweep() {
        const cut = await sessions.findRunningChains()
        for (const s of cut) {
            const user = await loadUser(s.userId)
            await save(user, s.sessionId, { ...s.chain, status: 'paused', next: null, awaiting: null, pauseRequested: false })
            await sessions.append({ sessionId: s.sessionId, userId: s.userId, message: {
                agent: s.chain.current?.to ?? s.floor ?? 'axl', role: 'assistant', kind: 'decision',
                content: 'I was interrupted — continue?', ref: { choices: [{ id: 'continue', label: 'Continue' }] },
            } })
        }
        if (cut.length) logger.info(LOG, `paused ${cut.length} chain(s) a restart cut off`)
        return cut.length
    }

    return { afterTurn, requestPause, resume, sweep, sleeveSettled, readSettled, readWaiting, bindRunQueued, bindAct, _hop: hop }
}
