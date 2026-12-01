// The markers on an agent's working state that the desk's own fold knows nothing about — what it is EDITING
// (seal.openForEdit: the sealed context is read on every turn, and an update seals only onto that entity) and which
// CHAIN it works for (the busy rule reads it). One rule for every writer that rebuilds a desk's state from its own
// fields: the session turn's fold, a direct edit, and a route landing on work in progress (plan phase 8a CR).

/** `next` with `prev`'s markers carried onto it. Pure; a null `next` stays null (the work is cleared). */
export function keepMarkers(next, prev) {
    if (!next) return next ?? null
    return {
        ...next,
        ...(prev?.editing ? { editing: prev.editing } : {}),
        ...(prev?.chainId ? { chainId: prev.chainId } : {}),
        // A builder's question card (desks/asking.js): open (`asking`), or answered in this build (`asked`).
        ...(prev?.asking ? { asking: prev.asking } : {}),
        ...(prev?.asked ? { asked: prev.asked } : {}),
        // The build in the background (desks/builds.js) — its status is the builds' to move, never a desk's fold.
        ...(prev?.build ? { build: prev.build } : {}),
        // Talk first (atlas-on-network.md §4): the portfolio card's "Let's discuss it first" — the accounts picked on it,
        // until the user says build (sessionTurn moves the work to the background then).
        ...(prev?.talkFirst ? { talkFirst: prev.talkFirst } : {}),
    }
}
