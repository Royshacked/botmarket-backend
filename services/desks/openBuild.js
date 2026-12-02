// AN OPEN BUILD STAYS OPEN UNTIL THE USER PRESSES ONE OF ITS BUTTONS (Roy, 2026-12-02 — docs/design/modes-and-builders.md
// M20). For the three builders — the trader (`mentor`, a setup), the portfolio manager (`portfolio`), the analyst
// (`analyst`, coverage) — a `build` on the builder's state, whatever its status (queued, building, awaiting, ready,
// declined, failed), is OPEN: nothing times it out or settles it on the user's behalf, and no NEW build of that builder
// starts over it (a hand-off, a route's opening, a reopen, "New session" are refused `build_open`). The Forecast mode is
// out of the rule.
//
// Pure and import-free on purpose: the session service (New session) and the desks both read it, and builds.js imports
// the session service. The client's twin is botmarket-frontend SidePane/buildStatus.js (openBuildOf).

/** The builders the rule holds for. */
export const GUARDED = Object.freeze(['mentor', 'portfolio', 'analyst'])

/** What each builder's build makes, in the user's words. */
const WHAT = { mentor: 'setup', portfolio: 'portfolio', analyst: 'coverage' }

/** Is this builder's build open? `agent` given: only a guarded builder's counts. Pure. */
export function isBuildOpen(state, agent = null) {
    if (agent && !GUARDED.includes(agent)) return false
    return !!state?.build
}

/** The guarded builders with an open build in a session's agentState, in GUARDED order. Pure. */
export function openBuilds(agentState) {
    return GUARDED.filter(a => isBuildOpen(agentState?.[a], a))
}

/** The plain refusal: "Finish the open setup build first — Generate or Dismiss it". Pure. */
export function buildOpenMessage(agent) {
    return `Finish the open ${WHAT[agent] ?? 'build'} build first — Generate or Dismiss it`
}
