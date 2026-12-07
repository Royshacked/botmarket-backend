// THE MODE the chat is in (docs/design/modes-and-builders.md M3/M4, step 3 — Roy, 2026-11-20): General (Axl) or one of
// the BUILDERS — the trader, the portfolio manager, the forecast. The picker on the prompt box shows it and switches it;
// Axl switches it himself when the prompt asks to build (his route to a builder moves the floor there).
//
// The mode is DERIVED from the floor, never stored beside it — a second copy would drift: a builder on the floor is that
// builder's mode, anyone else is General. Switching moves the floor, under the session lock, so it never races a turn.
// A builder left with work on its table keeps it (agentState), parked: picking it again picks the work up.
//
// Built as a factory so the tests run it on memDb.

import { sessionService } from '../session.service.js'
import { withSessionLock, laneKey } from './turnLock.js'
import { canSpeak } from './sessionTurn.js'
import { asking as defaultAsking } from './asking.js'
import { needsQuestions } from './questions.js'

/** The modes the picker offers → the agent that holds the floor in each. */
// `analyst` (the Coverage mode) left on 2026-12-05 with the analyst's desk (prometheus-company-layer.md §11 step 6).
export const MODES = Object.freeze({ general: 'axl', mentor: 'mentor', portfolio: 'portfolio', forecast: 'forecast' })
/** Modes the admin alone may pick — the Forecast mode since 2026-12-07 (axl-analysis-offer.md §2 4). */
export const ADMIN_MODES = new Set(['forecast'])

/** The mode a floor means. Pure; exported for tests and the client's twin (mode.utils). */
export function modeOf(floor) {
    return floor && floor !== 'axl' && MODES[floor] === floor ? floor : 'general'
}

export function makeModes({ sessions = sessionService, lock = withSessionLock, asks = defaultAsking } = {}) {
    /**
     * Switch the session's mode. Queued behind a running turn (the lock), so it lands after it — the reply to a 202.
     * @returns {Promise<{ mode: string, floor: string } | { reason: string }>} `done` resolves when it is applied
     */
    async function setMode({ user, sessionId, mode }) {
        const agent = MODES[mode]
        if (!agent) return { reason: 'invalid_mode' }
        const session = await sessions.get({ sessionId, userId: user._id })
        if (!session || session.status !== 'active') return { reason: 'not_found' }
        if (!canSpeak(agent, session, user)) return { reason: 'forbidden' }
        // A mode only the admin picks (axl-analysis-offer.md §2 4, Roy 2026-12-06): a user asks Axl, who offers the analysis.
        if (ADMIN_MODES.has(mode) && user?.role !== 'admin') return { reason: 'forbidden' }
        // Axl's lane (step 5a): a switch never waits behind a builder at work — only behind Axl's own turn.
        const done = lock(laneKey(sessionId, 'axl'), async () => {
            const r = await sessions.setFloor({ sessionId, userId: user._id, agent })
            if (r.reason) return r
            // A builder picked with nothing on its table starts a new build: its questions, on a card (step 4).
            const now = await sessions.get({ sessionId, userId: user._id })
            const state = now?.agentState?.[agent] ?? null
            const card = needsQuestions(agent, state, 'mode') ? await asks.post({ user, sessionId, agent, state }) : null
            return { mode, floor: agent, ...(card?.seq ? { card: card.seq } : {}) }
        })
        return { mode, floor: agent, done }
    }

    return { setMode }
}

export const modes = makeModes()
