// The chain's two declared tables (unified-chat plan phase 5c, G4) — read from the `done` payload, never
// from the model's say-so:
//
//   emitted(agent, payload, state)   what in a reply is an artifact to hand on, or null
//   decisionFor(...)                 what makes a turn the USER's call, or null
//
// A decision wins over an emit: a turn that needs the user stops the chain even if it also produced
// something. A route (the user asked for another desk) stops the chain without a decision — the floor
// moves and the user's next message is the next turn.

/**
 * An artifact the reply hands on, or null. None since 2026-11-28: Argus's single pick for Mentor was the one (he was
 * deleted — forecast-view.md §7); the hook stays for the next desk that hands a result on.
 */
export function emitted(_agent, _payload, _state) {
    return null
}

/** A finished chain: nothing left to tap — its choices, its pending step and its in-flight step all go. */
export const endedChain = (chain) => ({ ...chain, status: 'done', awaiting: null, next: null, current: null, pending: null, pauseRequested: false })

/**
 * The user's call, or null. `choices` are the taps the decision offers (ids the continue route takes);
 * none means the user answers by typing, or with the desk's own card in the side pane.
 * @returns {{ question: string, choices: { id: string, label: string }[] } | null}
 */
export function decisionFor(agent, payload, state, chain = null) {
    if (!payload) return null
    if (agent === 'mentor' && (payload.gate || payload.setups || (payload.setup && payload.readiness?.ready))) {
        return { question: 'Your call on the trade', choices: [] }
    }
    if (agent === 'portfolio' && (payload.plan || payload.update || payload.mandate)) {
        return { question: 'A portfolio proposal for you', choices: [] }
    }
    if (agent === 'analyst' && payload.coverage) {
        const q = chain?.queue
        const more = q && q.index + 1 < q.artifact.items.length
        return { question: 'A coverage draft is ready', choices: q ? [{ id: 'next', label: more ? 'Next name' : 'Finish the run' }] : [] }
    }
    return null
}
