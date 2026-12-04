// A desk turn run against the SESSION (unified-chat plan phase 4 §6.1 step 4).
//
// The same desk definition the HTTP stream uses (services/desks/<agent>.desk.js), with the two things
// the browser used to carry taken over by the server:
//   the conversation — built from the session for THIS agent only (context.buildConversation);
//   the working state — `agentState[agent]`, folded after the turn by the desk's own `nextState`.
//
//   append the user's message → build the agent's conversation → run the desk → append its reply →
//   store the next state → move the floor when the reply routes → fold old turns into the summary
//   (background, past the high-water mark).
//
// No HTTP here (plan E1): phase 5 puts the turn endpoint and the session channel on top of this, and
// `emit` is pointed at that channel. A turn the user stops keeps their message and stores no state.
//
// Built as a factory so the tests run it on memDb with a stub desk.

import { sessionService } from '../session.service.js'
import { agentContextService } from '../agentContext.service.js'
import { getExperienceLevel } from '../experience.service.js'
import { userProfileService, aboutSection, workingOnLines } from '../userProfile.service.js'
import { routeFields } from '../routing.util.js'
import { deskOf, entryOf, handBackOf, isSubagent, RECEPTION } from './registry.js'
import { DESK_DEFS } from './index.js'
import { deskCommon } from './common.js'
import { buildConversation } from './context.js'
import { foldPlan, summarize as defaultSummarize } from './summarize.js'
import { logger } from '../logger.service.js'
import { keepMarkers } from './markers.js'
import { sealing as defaultSealing } from './seal.js'
import { asking as defaultAsking } from './asking.js'
import { needsQuestions } from './questions.js'
import { buildLines, buildTitle, builds as defaultBuilds } from './builds.js'
import { isBuildOpen, buildOpenMessage, draftInTheWay, draftOpenMessage } from './openBuild.js'

// The build's first turn when a talk-first conversation ends in "build" (atlas-on-network.md §4).
export const TALK_BUILD = 'Build it now, from the mandate and the preferences we settled in our talk. Ask me only for a choice they do not settle.'
/** …and under the card's "Decide for me": all the way, no questions. */
export const TALK_BUILD_DECIDE = 'Build it now, all the way, from the mandate and the preferences we settled in our talk — decide anything they do not settle (a school you chose yourself included) and tell me what you chose.'

const LOG = '[sessionTurn]'

/**
 * May this user run this agent in this session? An agent talks only in its own scope (the admin desks
 * keep their own panel and session — decision 16), and an admin desk only for an admin — the same gate
 * their HTTP routes keep.
 */
export function canSpeak(agent, session, user) {
    const d = deskOf(agent)
    if (!d) return false
    if (d.scope !== session.scope) return false
    if (d.admin && user?.role !== 'admin') return false
    return true
}

const MAX_TAP_OPTIONS = 6

/**
 * What a reply offered beside its prose, kept on its row (plan phase 7, J2): the tap options, the chart, the
 * "show me" offer — each only when present; null when there is none. Exported for tests.
 */
export function replyExtras(payload) {
    const out = {}
    const taps = Array.isArray(payload?.suggestions) ? payload.suggestions.filter(s => typeof s === 'string' && s.trim()) : []
    if (taps.length) out.suggestions = taps.slice(0, MAX_TAP_OPTIONS)
    if (payload?.chart) out.chart = payload.chart
    if (payload?.show) out.show = payload.show
    return Object.keys(out).length ? out : null
}

// The Floor's lists, as a `<show>` opens them (routing.util SHOW_LISTS; Roy, 2026-10-22).
const LIST_LINES = Object.freeze({
    orders: "Here's what's awaiting orders.", trades: "Here are your trades.",
    portfolios: "Here are your portfolios.",
    positions: "Here are your positions.", board: "Here's the forecast board.", research: "Here's the research queue.",
})

// chartLine moved to its own leaf module (desks/chartLine.js) — re-exported here for its callers.
import { chartLine } from './chartLine.js'
export { chartLine }

/**
 * A reply that was ONLY a `<show>` still offers its button, so it gets a row — one plain line saying what it
 * offers (the agent's memory then knows it offered it, too). Null when there is no show. Exported for tests.
 */
export function showLine(show) {
    if (!show?.kind) return null
    if (show.kind === 'ticket') return show.ref ? `Here's the order ticket for ${show.ref}.` : "Here's the order ticket."
    if (show.kind === 'heatmap') return show.ref ? `Here's the forecast heat map, on ${show.ref}.` : "Here's the forecast heat map."
    if (show.kind === 'calendar') return "Here's the calendar."
    if (LIST_LINES[show.kind]) return LIST_LINES[show.kind]
    return 'Here it is.'
}

/**
 * A desk Axl hands the user to always speaks first (Roy, 2026-10-19). A route from Axl with no `<open>` used to land
 * the desk silent — "Mentor will take it from here", then nothing until the user typed. The user's own words become
 * the opening instead: the desk reads them exactly as if they had been typed there. Axl only — a desk's own route
 * is answered with "yes" as often as not, which is no opening for anyone. Exported for tests.
 * A HAND-BACK route (Mentor → the stock picker, who brings a name back) carries them too: that desk must run, or the
 * pane shows "Finding a name" with nobody finding one (the drive, 2026-11-17).
 */
export function ownWords(routing, agent, text) {
    const words = typeof text === 'string' ? text.trim() : ''
    // Axl's every route, any desk's hand-back to him (the question it would not answer IS the user's message), and a
    // sender's route to a desk that works for it.
    const handBack = !!routing?.route && !!handBackOf(agent, entryOf(routing.route)?.agent)
    if ((agent !== 'axl' && routing?.route !== RECEPTION && !handBack) || !routing?.route || routing.opening || !words) return routing
    return { ...routing, opening: words }
}

export function makeSessionTurn({
    sessions   = sessionService,
    contexts   = agentContextService,
    desks      = DESK_DEFS,
    experience = getExperienceLevel,
    profiles   = userProfileService,
    summarize  = defaultSummarize,
    sealing    = defaultSealing,
    asks       = defaultAsking,
    buildsSvc  = defaultBuilds,
} = {}) {

    async function maybeSummarize({ user, sessionId, agent, messages, summary }) {
        const plan = foldPlan(messages, agent, summary, deskOf(agent)?.maxMessages)
        if (!plan) return
        const text = await summarize({ userId: user._id, agent, prior: summary?.text ?? null, turns: plan.fold })
        // setSummary keeps only a NEWER summary, so a slow fold can never overwrite a later one or a seal's reset.
        if (text) await sessions.setSummary({ sessionId, userId: user._id, agent, summary: { text, throughSeq: plan.throughSeq } })
    }

    /**
     * A route landed: the agent its desk enters at takes the floor, starting in that route's mode. The
     * landing desk RESETS its mode to the route's (a desk's `onRouted`; without one, the preset is merged)
     * — so a `trade` preset never outlives the trade.
     * A route to a desk in another scope (an admin desk asked for from the main chat) moves nothing here:
     * that desk keeps its own panel.
     */
    async function land({ user, session, routing, agent, next, hints = null }) {
        const entry = routing.route ? entryOf(routing.route) : null
        if (!entry || !canSpeak(entry.agent, session, user)) return agent
        // A subagent answers and never holds the floor (modes-and-builders.md M2): the trader sending the user's "how does
        // it trade?" to the technical analyst keeps the user — the answer comes, the next message is the trader's again.
        if (isSubagent(entry.agent)) return agent
        // A route onto a builder whose build is OPEN (M20 — Roy, 2026-12-02: "stay on Axl"): the user stays where they were,
        // and the builder's state is left alone (onRouted would reset it — the open build with it). Its opening is refused
        // `build_open`, which says "finish the open build first" and opens its pane.
        if (entry.agent !== agent && isBuildOpen(session.agentState?.[entry.agent], entry.agent)) return agent
        // The same for the trader's unsaved setup of another name (openBuild.draftInTheWay — Roy, 2026-12-04).
        if (entry.agent !== agent && draftInTheWay(session.agentState?.[entry.agent], entry.agent, routing.routeSymbol)) return agent
        const landing = desks[entry.agent]
        const theirs  = entry.agent === agent ? next : (session.agentState?.[entry.agent] ?? null)
        // `hints`: what the routing desk knows about the landing (Axl's adopt — the user already owns this book).
        // A sender that wants the result back presets the landing's mode too (Mentor → Argus: find ONE name).
        const back    = handBackOf(agent, entry.agent)
        const preset  = (hints || back) ? { ...(entry.state ?? {}), ...(back ?? {}), ...(hints ?? {}) } : entry.state
        const state   = landing?.onRouted ? landing.onRouted(theirs, preset)
            : entry.state ? { ...(theirs ?? {}), ...entry.state } : undefined
        if (state !== undefined) await sessions.setAgentState({ sessionId: session.sessionId, userId: user._id, agent: entry.agent, state })
        return entry.agent
    }

    /**
     * @param {{ user: { _id: string, role?: string }, sessionId: string, agent: string, text?: string, origin?: 'user'|'chain'|'opening',
     *           input?: object, emit?: Function, signal?: AbortSignal, model?: string }} p
     * @returns {Promise<{ reason: string } | { stopped: true } | { payload: object, reply: object|null }>}
     */
    return async function sessionTurn({ user, sessionId, agent, text, input = {}, origin = 'user', emit = () => {}, signal, model }) {
        const desk = desks[agent]
        if (!desk) return { reason: 'invalid_agent' }
        const session = await sessions.get({ sessionId, userId: user._id })
        if (!session || session.status !== 'active') return { reason: 'not_found' }
        if (!canSpeak(agent, session, user)) return { reason: 'forbidden' }

        // AN OPEN BUILD STAYS OPEN (M20 — Roy, 2026-12-02; openBuild.js). Before anything is written:
        //   • a turn run FOR a build (`input.buildId` — its first turn, a carry, a Change, an answer) whose build the user
        //     has since dismissed (or replaced) is dropped unrun — it must not bring the build back;
        //   • a route's OPENING, or a hand-off (a seed), onto a builder whose build is open would start a new build over it:
        //     refused, the builder named. The build's own turns (`buildId`, or the card's answers) are not openings of a new one.
        const openNow = session.agentState?.[agent]?.build ?? null
        // A HAND-BACK queued for a build (a sleeve's research — chain runner hop `forBuild`) runs only while that build is
        // still BUILDING. Queued before "ready" and run after it, it rebuilt the plan behind the summary the user was
        // reviewing and held their Confirm behind it (the talk-first drive, 2026-12-02). The line it carries is already in
        // the chat; Atlas reads the coverage on the user's Change, or the next build.
        if (input?.handBack && (openNow?.id !== input.buildId || openNow?.status !== 'building')) {
            logger.info(LOG, `${agent} hand-back for build ${input.buildId} skipped — the build is ${openNow?.id === input.buildId ? openNow.status : 'gone'}`)
            return { stopped: true, skipped: true }
        }
        if (input?.buildId && openNow?.id !== input.buildId) {
            logger.info(LOG, `${agent} turn for build ${input.buildId} dropped — that build is no longer on the table`)
            return { stopped: true }
        }
        if (!input?.buildId && !input?.answered && (origin === 'opening' || input?.seed) && isBuildOpen(session.agentState?.[agent], agent)) {
            return { reason: 'build_open', agent, message: buildOpenMessage(agent) }
        }
        // The same for the trader's unsaved setup built in words, when the name handed over is another (openBuild.js).
        const handed = input?.seed?.ticker ?? (origin === 'opening' ? input?.routeSymbol : null)
        const inTheWay = !input?.buildId && !input?.answered && (origin === 'opening' || input?.seed) ? draftInTheWay(session.agentState?.[agent], agent, handed) : null
        if (inTheWay) return { reason: 'build_open', agent, message: draftOpenMessage(inTheWay) }

        // A chain turn has no user message: the hand-off the runner appended (addressed to this agent, in its
        // segment as a user turn) IS its prompt.
        // A subagent's turn is read by whoever it answers for (`via`, subagent.js): the trader who handed the user's "how does it
        // trade?" over keeps the floor and reads the answer (CR 2026-11-20); a background announcement (its map landing) is Axl's.
        const via = isSubagent(agent) ? { via: origin === 'background' ? 'axl' : (session.floor ?? 'axl') } : null
        if (origin !== 'chain') {
            // A route's OPENING (or a hand-back to Axl, or the app's own background note) is the receiving role's first turn,
            // not something the user typed: marked, so the chat draws the user's words once (one-axl.md, 2026-11-13).
            const opening = origin === 'opening' || origin === 'reception' || origin === 'background'
            const asked = await sessions.append({ sessionId, userId: user._id, message: { agent, role: 'user', content: text, ...(opening ? { ref: { opening: true, ...(via ?? {}) } } : {}) } })
            if (asked.reason) return asked
        }

        const summary  = session.summaries?.[agent] ?? null
        // Only this agent's segment past its summary — never the whole timeline.
        const messages = await sessions.messagesForAgent({ sessionId, userId: user._id, agent, afterSeq: summary?.throughSeq ?? 0 })
        let state      = session.agentState?.[agent] ?? desk.emptyState?.() ?? null
        const editing  = state?.editing ?? null
        const sealed   = editing ? await contexts.load({ userId: user._id, kind: editing.kind, entityId: editing.entityId, agent }) : null

        let prepared   = desk.prepareInput ? await desk.prepareInput(input) : input

        // QUESTIONS UP FRONT (modes-and-builders.md step 4): a NEW build asks everything on one card instead of in prose —
        // the builder does not run; the answers run it (asking.answer). A card left open while the user typed is set
        // aside, and the build goes on in words.
        // A ROUTE's opening to a builder whose card is PARKED (the picker switched away and left it open — modes.js) is a
        // new ask: the old card is set aside and a fresh one, with the route's name, is posted. Prod, 2026-11-24: the parked
        // analyst card made the research route's opening a plain CHAT with the analyst, and the user then talked with
        // him — the design has no such chat (modes-and-builders.md §2: a question is Axl's subagent call, research is the card).
        // A HAND-OFF (a name handed over — it carries a seed) onto a card left open is the same new ask (2026-12-04: LLY handed
        // off the Book over PWR's open card set PWR's card aside as if the user had typed over it, and the trader built PWR in
        // words while reading LLY — the card never asked about LLY).
        if ((origin === 'opening' || prepared?.seed?.ticker) && state?.asking && !prepared?.answered && needsQuestions(agent, { ...state, asking: null }, origin, prepared)) {
            state = await asks.setAside({ user, sessionId, agent, state, superseded: true })
        }
        if (needsQuestions(agent, state, origin, prepared)) {
            const posted = await asks.post({ user, sessionId, agent, state, input: prepared })
            if (!posted.reason) {
                await sessions.setFloor({ sessionId, userId: user._id, agent })
                return { payload: { reply: '', questions: true }, reply: null }
            }
        }
        const typedOverCard = !!state?.asking && (origin === 'user' || origin === 'opening')
        if (typedOverCard) state = await asks.setAside({ user, sessionId, agent, state })
        // A BUILD IN THE BACKGROUND (step 5b): its turns keep no floor and their replies are the build's (the pane shows
        // them). The user turning to the builder mid-build takes it over in words — the build waits for them.
        if (state?.build?.status === 'building' && origin === 'user') {
            state = { ...state, build: { ...state.build, status: 'awaiting' } }
            await sessions.setAgentState({ sessionId, userId: user._id, agent, state })
        }
        // ANALYST MODE (step 9, M17; the card since 2026-11-21): the user TYPING in place of the analyst's open card, with
        // nothing on his table, starts a coverage build in words — this very turn is its first. Queued behind another
        // build: it waits. Only then: a question to the analyst in a conversation ("Why not nvidia", after he listed
        // semiconductor names — prod, 2026-11-24) is a chat turn, never a build.
        if (agent === 'analyst' && origin === 'user' && typedOverCard && !state?.build && !state?.draft && !state?.editing) {
            const started = await buildsSvc.start({ user, sessionId, agent, state, title: 'coverage', text, input: {} })
            await sessions.setFloor({ sessionId, userId: user._id, agent: 'axl' })
            if (!started.run) return { payload: { reply: '', queued: true }, reply: null }
            state = { ...(state ?? {}), build: started.build }
        }
        let building = state?.build?.status === 'building' ? state.build.id : null
        // A build's turn binds to the account(s) picked on its card, whatever turn it is (a chain step carries none).
        if (state?.build?.accounts?.length && !prepared?.accounts?.length) {
            prepared = { ...(prepared ?? {}), accounts: state.build.accounts, mainAccountId: state.build.mainAccountId ?? null }
        }
        // Talking first (atlas-on-network.md §4): the account(s) picked on the card bind each turn of the talk.
        if (state?.talkFirst?.accounts?.length && !prepared?.accounts?.length) {
            prepared = { ...(prepared ?? {}), accounts: state.talkFirst.accounts, mainAccountId: state.talkFirst.mainAccountId ?? null }
        }
        const common   = deskCommon({
            messages: buildConversation({ messages: messages ?? [], agent, summary, sealed }),
            // The level, and ABOUT THE USER — what they told any role, what is open at the others (one-axl.md step 3).
            model, user, signal, emit,
            audience: {
                level: await experience(user._id).catch(() => null),
                about: aboutSection({ profile: await profiles.read(user._id).catch(() => null), working: workingOnLines(session.agentState, agent) }),
            },
        })
        // Axl knows the builds going on (step 5b, M12): "how is the NVDA trade going?" has an answer.
        if (agent === 'axl') common.builds = buildLines(session.agentState)
        // The chart this turn put in the chat, whichever desk drew it (the one onChart every desk is handed) — so a reply
        // that was ONLY a chart still gets its row (chartLine below) and the desk remembers it showed it.
        let shownChart = null
        const deskOnChart = common.onChart
        common.onChart = (row) => {
            if (row?.symbol) shownChart = { ticker: row.symbol, timeframe: row.timeframe ?? null }
            return deskOnChart?.(row)
        }
        // The tools this turn called, whichever desk — kept on its reply so the desk's NEXT turn knows where its own figures
        // came from (context.toolNote; Roy 2026-11-13). The same callback every desk already forwards: the provider calls it
        // with the name when a call starts, agentIO.announceTargets again with the names it is about when it runs.
        const toolsCalled = new Map()   // name → Set of targets, in first-call order
        const deskOnToolStart = common.onToolStart
        common.onToolStart = (tool, extra) => {
            if (typeof tool === 'string' && tool) {
                const targets = toolsCalled.get(tool) ?? new Set()
                for (const t of extra?.targets ?? []) targets.add(String(t))
                toolsCalled.set(tool, targets)
            }
            return deskOnToolStart?.(tool, extra)
        }

        // A TURN THAT FINISHED THE ITEM IT WAS EDITING (a setup closed in the chat): its conversation goes onto the item,
        // and the desk's next work starts clean. A failure never undoes what the turn did.
        const sealFinished = async (finished) => {
            await sealing.sealFromSession({ userId: user._id, sessionId, agent, ...finished, keepTimeline: true })
                .then(() => sealing.putAside({ userId: user._id, sessionId, agent }))
                .catch(err => logger.warn(LOG, 'seal after a finishing turn failed', err.message))
        }
        // The item is finished the moment the tool says so, even if Stop or a failed model round ends the turn after it:
        // left as it was, the desk goes on editing a setup that is already closed (code review).
        let finishedEarly = null
        const finishAnyway = async () => {
            const finished = finishedEarly && desk.sealAfterTurn?.(finishedEarly)
            if (!finished) return
            const next = desk.nextState ? desk.nextState(state, finishedEarly, prepared) : state
            await sessions.setAgentState({ sessionId, userId: user._id, agent, state: keepMarkers(next, state) })
            await sealFinished(finished)
        }
        let result
        try {
            result = await desk.run({ user, state, input: prepared, signal, emit, common: { ...common, onFinished: (r) => { finishedEarly = r } }, sessionId })
        } catch (err) {
            await finishAnyway().catch(e => logger.warn(LOG, 'finishing after a failed turn failed', e.message))
            throw err
        }
        // Stopped: the user's message stays (it is theirs), and nothing else the turn produced is kept.
        if (!result || signal?.aborted) {
            await finishAnyway().catch(e => logger.warn(LOG, 'finishing after a stopped turn failed', e.message))
            return { stopped: true }
        }
        // A BUILD DISMISSED WHILE ITS TURN RAN (M20): the turn's state carries the build it started with — written back, it
        // would resurrect it. Compared by id against the table as it is NOW; gone or replaced → the result is dropped.
        if (building) {
            const nowBuild = (await sessions.get({ sessionId, userId: user._id }))?.agentState?.[agent]?.build ?? null
            if (nowBuild?.id !== building) {
                logger.info(LOG, `${agent} build ${building} was dismissed while its turn ran — its result is dropped`)
                return { stopped: true }
            }
        }

        let routing = ownWords(routeFields(result, user.role), agent, text)
        // A BUILD never hands the user to another desk (M7: the builder works in the background; the user is with Axl). A
        // route out of one is the model off its task — the TSLA coverage build on prod, 2026-11-21, routed to the trader
        // with a trade opening after a garbled reply — so it is dropped, not followed.
        if (building && (routing.route || routing.edit)) {
            logger.warn(LOG, `${agent} build ${building} emitted a route — dropped`, { route: routing.route, edit: !!routing.edit })
            routing = { ...routing, route: null, routeSymbol: null, opening: null, edit: null }
        }
        const payload = { ...desk.done(result, { routing }), ...routing }

        // A reply that was only tags (a card, a route) has no prose to keep — the state still moves. One with
        // prose keeps what it offered beside it (its tap options, chart, "show me"), so a reload still has them.
        // A reply with NO words that showed a chart keeps the chart on its row and one line naming it (Roy, 2026-11-12:
        // "show NVDA daily", then "and SPY daily" got NVDA again — the chart-only reply was never saved, so the desk's next
        // turn saw two asks in a row and answered the first). A reply with prose is unchanged.
        const wordless = !result.reply?.trim()
        const extras  = replyExtras(wordless && !payload.chart && shownChart ? { ...payload, chart: shownChart } : payload)
        const prose   = result.reply?.trim() ? result.reply : (showLine(extras?.show) ?? chartLine(extras?.chart))
        const tools   = [...toolsCalled].map(([name, targets]) => (targets.size ? `${name} ${[...targets].join(', ')}` : name))
        if (tools.length) logger.info(LOG, `${agent} turn tools`, { tools })
        const replied = prose
            ? await sessions.append({ sessionId, userId: user._id, message: { agent, role: 'assistant', content: prose, ref: via ? { ...(extras ?? {}), ...via } : building ? { ...(extras ?? {}), build: building } : extras, tools } })
            : null

        const next = desk.nextState ? desk.nextState(state, result, prepared) : state
        // The markers the desk's own fold knows nothing about survive it: what it is editing, and which chain
        // it is working for (the busy rule reads that).
        let kept = keepMarkers(next, state)
        await sessions.setAgentState({ sessionId, userId: user._id, agent, state: kept })
        // TALK FIRST ENDS (atlas-on-network.md §4): the user said build — the work goes to the background on the builder's
        // own lane, from the mandate and the preferences settled in the talk, with the card's accounts.
        // A build still OPEN — any status, failed and declined too (M20, 2026-12-02: it stays until the user presses Retry,
        // Change or Dismiss) — holds it back, and is logged (the Milestone A review: the say-so was dropped silently).
        const deadBuild = !isBuildOpen(kept, agent)
        if (result.build === true && kept?.talkFirst && !deadBuild) logger.warn(LOG, 'talk-first build not started — a build is already on the state', { status: kept.build.status })
        if (result.build === true && kept?.talkFirst && deadBuild) {
            const { talkFirst: talk, ...rest } = kept
            const begun = await buildsSvc.begin({ user, sessionId, agent, state: rest, title: buildTitle(agent, {}, rest), text: talk.decide ? TALK_BUILD_DECIDE : TALK_BUILD,
                input: { accounts: talk.accounts ?? [], mainAccountId: talk.mainAccountId ?? null, answered: true, ...(talk.decide ? { decide: true } : {}) } })
            kept = { ...rest, build: begun.build }
            building = begun.build.id
        }

        // The reply stays on screen; the rest as sealFinished says.
        const finished = desk.sealAfterTurn?.(result)
        if (finished) await sealFinished(finished)

        // The floor follows the reply: a route lands on its desk's entry agent; otherwise the agent that
        // answered keeps it. (Hand-offs and "@agent" join in phase 5.)
        // A subagent's own turn (its opening from the trader) leaves the floor where it was.
        // A build never leaves the chat on its builder: the user is back with Axl while it works (M7).
        const floor = building && !routing.route ? (session.floor && session.floor !== agent ? session.floor : 'axl')
            : isSubagent(agent) && !routing.route ? (session.floor ?? 'axl')
            : await land({ user, session, routing, agent, next: kept, hints: payload.adopt === true ? { adopt: true } : null })
        await sessions.setFloor({ sessionId, userId: user._id, agent: floor })

        // In the background, after the reply is out: fold the oldest turns into the summary when the
        // segment is past the high-water mark. A failure leaves everything as it was.
        const all = replied?.message ? [...(messages ?? []), replied.message] : (messages ?? [])
        maybeSummarize({ user, sessionId, agent, messages: all, summary })
            .catch(err => logger.warn(LOG, 'summary fold failed', err.message))

        return { payload, reply: replied?.message ?? null }
    }
}

export const sessionTurn = makeSessionTurn()
