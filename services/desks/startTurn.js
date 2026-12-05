// Accept a turn and run it in the background (unified-chat plan phase 5b, G2).
//
// The turn endpoint answers at once with the turn id; everything the turn produces — its streamed
// tokens, its reply, its state, where the floor goes — arrives on the session channel (the WebSocket).
//
//   who answers   the agent the user tapped, else an "@Brand" at the start of the text, else the floor
//   one at a time a per-session queue (turnLock): a turn posted while another runs waits its turn
//   stoppable     registered in turnRegistry under the client's turnId — the existing
//                 POST /api/turns/:turnId/stop stops it
//   after         `afterTurn` — the chain runner (phase 5c) decides what, if anything, runs next
//
// Built as a factory so the tests run it with stubs and no socket.

import { sessionService } from '../session.service.js'
import { parseMention } from '../session.util.js'
import { registerTurn } from '../../api/_shared/turnRegistry.js'
import { turnEmitter, turnNotice } from '../sessionChannel.js'
import { withSessionLock, laneKey, trackTurn, sessionDepth } from './turnLock.js'
import { sessionTurn as defaultSessionTurn, canSpeak } from './sessionTurn.js'
import { framePayload } from './index.js'
import { builds as defaultBuilds } from './builds.js'
import { isBuildOpen, buildOpenMessage, draftInTheWay, draftOpenMessage } from './openBuild.js'
import { isSubagent, deskOf } from './registry.js'
import { logger } from '../logger.service.js'

const LOG = '[startTurn]'

export function makeStartTurn({
    sessions    = sessionService,
    sessionTurn = defaultSessionTurn,
    emitterFor  = turnEmitter,
    notice      = turnNotice,
    afterTurn   = async () => {},
    onUserTurn  = async () => {},   // a user turn accepted — the chain pauses after the turn in flight (G4)
    lock        = withSessionLock,
    builds      = defaultBuilds,
} = {}) {

    /**
     * Run one turn (already accepted) under the session lock, streaming through the channel.
     * Exported through the factory so the chain runner can queue its own turns the same way.
     */
    function runQueued({ user, sessionId, agent, text, input = {}, turnId, origin = 'user' }) {
        // Registered when it is ACCEPTED, not when it starts: a turn waiting behind another is the user's to
        // stop too — Stop on a queued turn must cancel it, not let it run later and spend anyway.
        const ac      = new AbortController()
        const release = registerTurn(turnId, ac, user._id)
        // This agent's own count — what a build reads to know whether its builder still has a turn coming (builds.settle).
        const untrack = trackTurn(sessionId, agent)
        // Behind another turn on its lane (a build's step): the screen says it waits, not "thinking…" (Roy, 2026-11-20).
        if (sessionDepth(laneKey(sessionId, agent)) > 0) notice({ userId: user._id, sessionId, turnId, agent, status: 'queued', extra: { origin } })
        return lock(laneKey(sessionId, agent), async () => {
            if (ac.signal.aborted) {
                release()
                untrack()
                emitterFor({ userId: user._id, sessionId, turnId, agent }).status('stopped', { queued: true })
                return { stopped: true }
            }
            const te = emitterFor({ userId: user._id, sessionId, turnId, agent })
            te.status('started', { origin })
            try {
                const out = await sessionTurn({ user, sessionId, agent, text, input, origin, emit: te.emit, signal: ac.signal })
                if (out.reason)  te.status('refused', { reason: out.reason, ...(out.message ? { message: out.message } : {}) })
                else if (out.stopped) te.status('stopped')
                else te.status('done', { payload: framePayload(agent, out.payload) })
                await afterTurn({ user, sessionId, agent, turnId, origin, out, input })
                // A build's turn that left nothing in flight: it needs the user (builds.settle).
                await builds.settle({ user, sessionId, agent, out, buildId: input?.buildId ?? null }).catch(err => logger.warn(LOG, 'build settle failed', err.message))
                return out
            } catch (err) {
                logger.warn(LOG, 'turn failed', { sessionId, agent, message: err.message })
                te.status('error', { message: 'The turn failed' })
                // The chain hears about a failed step too — it pauses and offers to try again, rather than
                // staying "running" with nothing in flight.
                await afterTurn({ user, sessionId, agent, turnId, origin, out: { reason: 'error' } })
                    .catch(e => logger.warn(LOG, 'after-turn on a failed turn failed', e.message))
                await builds.settle({ user, sessionId, agent, out: { reason: 'error' }, buildId: input?.buildId ?? null }).catch(() => {})
                return { reason: 'error' }
            } finally {
                release()
                untrack()
                te.end()
            }
        })
    }

    /**
     * Accept a user's turn. Answers at once — `{ turnId, agent }` or `{ reason }`; the turn runs queued.
     * @param {{ user: object, sessionId: string, text: string, agent?: string, input?: object, turnId?: string }} p
     */
    async function startTurn({ user, sessionId, text, agent = null, input = {}, turnId = null }) {
        if (typeof text !== 'string' || !text.trim()) return { reason: 'empty' }
        const session = await sessions.get({ sessionId, userId: user._id })
        if (!session || session.status !== 'active') return { reason: 'not_found' }

        const mention = agent ? null : parseMention(text)
        // A floor left on a desk that no longer exists (Proteus, deleted 2026-11-21 — proteus-v2.md P1) is Axl's: the
        // session would otherwise refuse every turn (canSpeak knows no such desk).
        // The same for a RETIRED desk (the analyst's, 2026-12-05): its key is kept, but it speaks no turn.
        const floor   = session.floor && deskOf(session.floor) && !deskOf(session.floor).retired ? session.floor : null
        const asked   = agent ?? mention?.agent ?? floor ?? 'axl'
        if (!canSpeak(asked, session, user)) return { reason: 'forbidden' }
        // Who actually answers (modes-and-builders.md M2/M16): a subagent's turn — "@role", a floor
        // left on it by an older session — is Axl's, who asks it. (The stock picker's own rule went with him, 2026-11-28.)
        const toAxl = isSubagent(asked)
        const who   = toAxl ? 'axl' : asked
        if (toAxl) input = { ...input, via: asked }

        // A chain is a desk's: talking to Axl leaves it running (his own lane — step 5a); talking to a desk pauses it (G4).
        // A HAND-OFF (a name handed to a builder — it carries a seed) onto a builder whose build is open is a NEW build over
        // it: refused at once, with the builder named (M20 — Roy, 2026-12-02). Talking to the builder about its build is not.
        if (input?.seed && isBuildOpen(session.agentState?.[who], who)) return { reason: 'build_open', agent: who, message: buildOpenMessage(who) }
        // The trader's unsaved setup of another name, the same (openBuild.draftInTheWay — Roy, 2026-12-04).
        const inTheWay = input?.seed ? draftInTheWay(session.agentState?.[who], who, input.seed.ticker) : null
        if (inTheWay) return { reason: 'build_open', agent: who, message: draftOpenMessage(inTheWay) }
        if (who !== 'axl') await onUserTurn({ user, sessionId })
        const id = typeof turnId === 'string' && turnId ? turnId : `turn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        runQueued({ user, sessionId, agent: who, text: mention ? mention.text || text : text, input, turnId: id })
            .catch(err => logger.warn(LOG, 'queued turn crashed', err.message))
        return { turnId: id, agent: who }
    }

    return { startTurn, runQueued }
}

