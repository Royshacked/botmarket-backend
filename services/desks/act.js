// A desk's commits and direct edits, against the session (unified-chat plan phase 8, K2/K3).
//
//   act        POST /api/sessions/:id/act { agent, action, args, rev }   — Generate, Arm, Update, Later…
//   editState  PATCH /api/sessions/:id/state { agent, edit, rev }        — the user changed the work by hand
//
// SHARE THE PIPE, NOT THE JUDGEMENT (CLAUDE.md): this module is the pipe — the session read, the speaker rule,
// the revision check, the lock, the seal, the state write. What a press MEANS is the desk's own (`actions` /
// `applyEdit` on its definition, services/desks/actions/* — the action contract is in mentor.actions.js). The draft a
// commit saves is read from the agent's state here, never taken from the client, so what is saved is what the user
// and the desk built.
//
// Both run under the session lock, like a turn: a commit reads the state, writes a document, seals the turns
// and sets the state — a turn interleaving would either lose its state to the seal or rewrite state for
// sealed work.
//
// THE REVISION (`rev`, phase 8a CR D2). Every state write bumps the agent's revision (session.service
// setAgentState), and a press names the revision the user was LOOKING AT. A press queued behind a turn would
// otherwise act on what the turn left — Generate pressed on draft v1 saving v2, a hand edit of v1 overwriting v2.
// A stale press is refused (`stale_state`, with the current revision) and the client redraws first.

import { sessionService } from '../session.service.js'
import { DESK_DEFS, hasWork } from './index.js'
import { endedChain } from '../chain/rules.js'
import { canSpeak } from './sessionTurn.js'
import { sealing as defaultSealing, sealLabel } from './seal.js'
import { withSessionLock } from './turnLock.js'
import { builds as defaultBuilds } from './builds.js'
import { isBuildOpen } from './openBuild.js'
import { stopTurnsByPrefix } from '../../api/_shared/turnRegistry.js'
import { agentForKind } from './registry.js'
import { keepMarkers } from './markers.js'
import { logger } from '../logger.service.js'

const LOG = '[desk:act]'
const ACTION_NAME = /^[a-zA-Z]{1,40}$/
// Where a saved thing lives — the next session's first line says so (endAfterCommit).
// The revision a held press names (actHeld) — never a number a client could send.
const HELD = Symbol('held')
const WHERE = { setup: ' to your Setups', portfolio: ' to your Portfolios', scan: ' to your Scans', coverage: ' to Coverage', industry_view: ' to the house views' }

export function makeAct({ sessions = sessionService, desks = DESK_DEFS, sealing = defaultSealing, lock = withSessionLock, builds = defaultBuilds, stopTurns = stopTurnsByPrefix } = {}) {

    /** The session, the desk, the speaker rule and the revision every press passes first (`rev: HELD` skips the
     *  revision: the caller holds the lock and acts on the state as it is now — the chain runner's go). */
    async function _open({ user, sessionId, agent, rev }) {
        const desk = desks[agent]
        if (!desk) return { reason: 'invalid_agent' }
        const session = await sessions.get({ sessionId, userId: user._id })
        if (!session || session.status !== 'active') return { reason: 'not_found' }
        if (!canSpeak(agent, session, user)) return { reason: 'forbidden' }
        const current = session.agentRev?.[agent] ?? 0
        if (rev !== HELD && (!Number.isInteger(rev) || rev !== current)) return { reason: 'stale_state', extra: { rev: current } }
        return { desk, session, state: session.agentState?.[agent] ?? null }
    }

    /** The agent's revision once a press has written — what the client's next press names. */
    async function _revNow({ user, sessionId, agent }) {
        const session = await sessions.get({ sessionId, userId: user._id }).catch(() => null)
        return session?.agentRev?.[agent] ?? null
    }

    /**
     * A COMMIT ENDS THE SESSION (Roy, 2026-10-18). Saving the work — Generate, Update, Initiate, Accept, Publish — is the
     * end of that piece of work, and the session is RESOLVED: its conversation is sealed onto the entity (§6.2), so the
     * session itself is not kept (`discard` — History holds what ended WITHOUT a save). A fresh one opens with Axl, its
     * first line saying what was saved, so the user sees they are back at the start. Every open screen follows
     * (startNew's `archived → next` frame).
     *
     * Not mid-chain: while a chain runs, a save by a desk the chain went THROUGH (Argus's list, Prometheus's coverage on
     * Atlas's errand) keeps the session — the chain ends it, when the desk that started it commits (`endsSession`).
     * The seal before it leaves the timeline as it was (`keepTimeline`): nothing moves in a session about to close.
     * @returns {Promise<string|null>} the new session's id, or null when the session goes on
     */
    async function endAfterCommit({ user, session, agent, seal, armed = false }) {
        const next = await sessions.startNew({ userId: user._id, scope: session.scope ?? 'main', force: true, discard: true })
        if (!next?.sessionId || next.sessionId === session.sessionId) return null
        const ids = (seal.entityIds ?? []).filter(Boolean).map(String)
        await sessions.append({ sessionId: next.sessionId, userId: user._id, message: {
            agent: 'axl', role: 'assistant', kind: 'sealed',
            content: `✓ ${sealLabel({ agent, kind: seal.kind, ids, name: seal.name ?? null })} — saved${armed ? ' and armed' : ''}${WHERE[seal.kind] ?? ''}${armed ? ', watching' : ''}. You're back with Axl.`,
            ref: { kind: seal.kind, ids, ended: true, ...(armed ? { armed: true } : {}) },
        } })
        return next.sessionId
    }

    /**
     * Whether a commit by `agent` ends this session — always, except a save by a desk a running chain went THROUGH, and
     * except while ANOTHER builder has a build in this session (queued, building, waiting on the user, ready, declined,
     * failed): ending the session would throw that build away (Roy, 2026-11-20 — the trader's Generate opened a new
     * session and the analyst's queued coverage build was lost). The save is still sealed; its line lands in the thread.
     */
    function endsSession(session, agent) {
        const chain = session.chain
        if (chain && chain.status !== 'done' && chain.origin && chain.origin !== agent) return false
        return !Object.entries(session.agentState ?? {}).some(([a, s]) => a !== agent && s?.build)
    }

    /** @returns {Promise<{ reason: string, extra?: object } | { result: object, rev: number|null, stateWritten?: false }>} */
    function act(press) {
        if (typeof press?.action !== 'string' || !ACTION_NAME.test(press.action)) return Promise.resolve({ reason: 'no_such_action' })
        // A build at work dismissed: its turn was stopped, so the press must land — never refused as stale over the very
        // turn it stopped (that would leave the build "building" with nothing running). It acts on the state as it is.
        return _stopBuildTurn(press).then((stopped) => lock(press.sessionId, () => _act(stopped ? { ...press, rev: HELD } : press)))
    }

    /**
     * DISMISS A BUILD AT WORK (M20 — Roy, 2026-12-02): its turn holds the session's lane, and the press would wait behind it
     * for minutes. A discard (or a Later, the editing build's Dismiss) stops the build's own running turn first — the
     * turns builds.js runs are named `build_<id>_…` — then queues as every press does. Whatever still finishes after the
     * press is dropped by its build id (sessionTurn, builds.settle). Never fails the press.
     * @returns {Promise<boolean>} whether a build at work was being dismissed (its turns told to stop)
     */
    async function _stopBuildTurn({ user, sessionId, agent, action }) {
        if (action !== 'discard' && action !== 'later') return false
        try {
            const session = await sessions.get({ sessionId, userId: user._id })
            const b = session?.agentState?.[agent]?.build
            if (!b?.id || !['building', 'queued'].includes(b.status)) return false
            stopTurns(`build_${b.id}_`, user._id)
            return true
        } catch (err) { logger.warn(LOG, 'stopping the build turn before a dismiss failed', err.message); return false }
    }

    /**
     * The same press from a caller that ALREADY HOLDS the session lock — the chain runner's go after a Mentor turn
     * (argus-rework.md §2.2; the lock is not re-entrant, so `act` from there would wait on itself forever). No revision
     * to name: it acts on the state the turn just wrote.
     */
    function actHeld(press) {
        if (typeof press?.action !== 'string' || !ACTION_NAME.test(press.action)) return Promise.resolve({ reason: 'no_such_action' })
        return _act({ ...press, rev: HELD })
    }

    async function _act({ user, sessionId, agent, action, args = {}, rev }) {
        const opened = await _open({ user, sessionId, agent, rev })
        if (opened.reason) return opened
        // OWN keys only: `constructor` / `valueOf` resolve on any object literal (phase 8a bug hunt #2).
        const actions = opened.desk.actions
        const handler = actions && Object.hasOwn(actions, action) ? actions[action] : null
        // DISCARD is the pipe's, not a desk's (phase 8e — the old panels' Clear): UNSAVED work is thrown away and its
        // turns set aside, so they never seal onto what the desk builds next. Nothing is saved, so nothing is judged.
        //   • a saved item being edited is Later's, not this (its turns belong to it) — refused;
        //   • a table holding only settings (a lens, a mandate) has nothing to discard;
        //   • the desk's settings stay (`cleanTable`, when the desk names what survives — Argus's lens);
        //   • a chain the work belonged to ends with it, or it would bring the discarded work back (phase 8e CR).
        if (action === 'discard' && typeof handler !== 'function') {
            const state = opened.state
            if (state?.editing) return { reason: 'editing_use_later' }
            // An OPEN BUILD is work to discard whatever its status (M20, 2026-12-02): one still building, queued or waiting on
            // the user has nothing on the table yet, and its Dismiss must still take it off.
            if (!hasWork(agent, state) && !isBuildOpen(state)) return { reason: 'nothing_to_commit' }
            const chain = opened.session.chain
            if (state.chainId && chain?.id === state.chainId && chain.status !== 'done') {
                await sessions.setChain({ sessionId, userId: user._id, chain: endedChain(chain) })
            }
            const kept = typeof opened.desk.cleanTable === 'function' ? opened.desk.cleanTable(state) : null
            await sessions.setAgentState({ sessionId, userId: user._id, agent, state: kept })
            await sealing.putAside({ userId: user._id, sessionId, agent })
            // A build dismissed frees the slot: the next queued build starts (modes-and-builders.md M10, step 6).
            if (state.build) await builds.startNext({ user, sessionId }).catch(() => {})
            return { result: {}, rev: await _revNow({ user, sessionId, agent }) }
        }
        if (typeof handler !== 'function') return { reason: 'no_such_action' }

        const out = await handler({ user, sessionId, state: opened.state, args: args && typeof args === 'object' ? args : {} })
        if (!out || out.reason) {
            // A refusal can still narrow what is on the table (Atlas: the changes refused for AVOID, marked to ask).
            if (out?.after !== undefined) await sessions.setAgentState({ sessionId, userId: user._id, agent, state: out.after })
            return { reason: out?.reason ?? 'action_failed', ...(out?.extra ? { extra: out.extra } : {}) }
        }

        // The turns that built it move onto what was saved — in-line, so the client's next read already has the
        // sealed line. A seal that fails never undoes the save (the document is the user's).
        const sealAgent = out.seal ? agentForKind(out.seal.kind) ?? agent : null
        // A commit that ENDS the session leaves its timeline as it was — no turns moved out, no line, no state write:
        // the session closes a moment later, and anything changed in it now only flashes on screen first.
        const ending = !!out.seal && endsSession(opened.session, sealAgent)
        if (out.seal) {
            await sealing.sealFromSession({ userId: user._id, sessionId, agent: sealAgent, ...out.seal, ...(ending ? { keepTimeline: true } : {}) })
                .catch(err => logger.warn(LOG, 'seal after commit failed (the entity is saved)', err.message))
        }
        // AFTER the seal, which clears the state itself — the desk's `after` is what stands once it has. The entity
        // exists by now, so a failed state write is logged and SAID (`stateWritten: false`), never answered as a
        // failure: a 500 here invites the retry that saves the same work twice (phase 8a bug hunt #4).
        if (out.after !== undefined && !ending) {
            try {
                await sessions.setAgentState({ sessionId, userId: user._id, agent, state: out.after })
            } catch (err) {
                logger.error(LOG, 'state write after a commit failed (the entity is saved)', { agent, action, error: err.message })
                return { result: out.result ?? {}, rev: null, stateWritten: false }
            }
            // A press that took the build off the table (Later — an editing build's Dismiss — or a save) frees the slot, as
            // discard does: the next queued build starts (M10, M20).
            if (opened.state?.build && !out.after?.build) await Promise.resolve(builds.startNext?.({ user, sessionId })).catch(() => {})
        }
        const revNow = await _revNow({ user, sessionId, agent })
        // Last: the save, the seal and the state all landed — THEN the session ends (never a failure: it is saved).
        const next = ending
            ? await endAfterCommit({ user, session: opened.session, agent: sealAgent, seal: out.seal, armed: out.result?.armed === true })
                .catch(err => { logger.warn(LOG, 'ending the session after a commit failed (the entity is saved)', err.message); return null })
            : null
        // The session did NOT end after all: the state the desk left must stand, or the saved draft stays on the table and
        // the next press saves it twice (CR 2026-11-12).
        if (ending && !next && out.after !== undefined) {
            await sessions.setAgentState({ sessionId, userId: user._id, agent, state: out.after })
                .catch(err => logger.error(LOG, 'state write after a commit failed (the entity is saved)', { agent, action, error: err.message }))
        }
        return { result: { ...(out.result ?? {}), ...(next ? { nextSessionId: next } : {}) }, rev: revNow }
    }

    /** @returns {Promise<{ reason: string, extra?: object } | { ok: true, rev: number|null }>} */
    function editState({ user, sessionId, agent, edit, rev }) {
        return lock(sessionId, async () => {
            const opened = await _open({ user, sessionId, agent, rev })
            if (opened.reason) return opened
            if (typeof opened.desk.applyEdit !== 'function') return { reason: 'not_editable' }
            // The user rides along for an edit that writes something of theirs (Atlas staging an adoption).
            const out = await opened.desk.applyEdit(opened.state, edit && typeof edit === 'object' ? edit : {}, { user })
            if (!out || out.reason) return { reason: out?.reason ?? 'invalid_edit' }
            // An edit that REPLACES the work (a shared plan forked onto the trader's table) is a new build over an open one
            // (M20, 2026-12-02): refused — the user finishes the build first.
            if (out.dropMarkers === true && isBuildOpen(opened.state, agent)) return { reason: 'build_open', extra: { agent } }
            // The markers survive a hand edit — unless the edit replaces the work outright (`dropMarkers`: a new plan
            // is not an edit of the one being edited). Then the turns about the old work are set aside too (phase 8e),
            // AFTER the write they belong to: a write that failed leaves the old work on the table with its turns.
            const next = out.dropMarkers === true ? out.state : keepMarkers(out.state, opened.state)
            const written = await sessions.setAgentState({ sessionId, userId: user._id, agent, state: next })
            if (out.dropMarkers === true) await sealing.putAside({ userId: user._id, sessionId, agent })
            return { ok: true, rev: written?.rev ?? null }
        })
    }

    return { act, actHeld, editState }
}

export const deskAct = makeAct()
