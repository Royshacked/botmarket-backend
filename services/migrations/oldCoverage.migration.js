// THE OLD COVERAGE'S DATA GOES (docs/design/prometheus-company-layer.md §11 step 7, Roy 2026-12-05: back up, then
// delete — every old coverage, none kept). The code went in step 6; this is what it left in Mongo that nothing reads:
//   - the collections, dropped whole: `coverage` (the per-name theses), `coverage_tombstones` (deleted names held off),
//     `coverage_sync` / `coverage_sync_log` (the two-way dev↔prod sync's state and log, on the reader — prod),
//     `research_queue` (the old analyst's work queue — his trades queue in `situation_prometheus_queue` now);
//   - `agent_contexts` of kind `coverage` (a thesis's chat thread; the kind has no entity since 6c);
//   - in `sessions`, the retired analyst desk: his state, seals, summaries and rev (`agentState.analyst`,
//     `seals.analyst`, `summaries.analyst`, `agentRev.analyst`), a floor left on him (→ `axl`, where the app already
//     reads it), and a coverage link.
// ORDER: prod's OLD code syncs its book with dev's both ways, daily (coverageSync) — run this on BOTH only after the
// deploy, or prod copies its old coverage back into dev's.
// KEPT: chat cards and session messages from him (they render — a retired desk), `prometheus_calls` (step 8: frozen, his
// baseline), `house_book_marks` (the Book's, on his trades), Mentor's own `agentState.mentor.coverage` (his markets).
//
// Pure planning here; scripts/delete-old-coverage.mjs reads, backs up and applies.

export const DROP = Object.freeze(['coverage', 'coverage_tombstones', 'coverage_sync', 'coverage_sync_log', 'research_queue'])
export const CONTEXTS = Object.freeze({ kind: 'coverage' })
export const ANALYST = 'analyst'
const PER_DESK = ['agentState', 'seals', 'summaries', 'agentRev']

/** The sessions the step touches (a Mongo filter): any trace of the retired desk, or a coverage link. */
export const SESSION_FILTER = Object.freeze({
    $or: [
        ...PER_DESK.map(f => ({ [`${f}.${ANALYST}`]: { $exists: true } })),
        { floor: ANALYST },
        { 'links.kind': 'coverage' },
        { 'links.agent': ANALYST },
    ],
})

const isOld = (l) => l?.kind === 'coverage' || l?.agent === ANALYST

/**
 * One session → `{ update, backup }`, or null when it holds nothing of the old desk. `update` is a Mongo update;
 * `backup` is exactly what it removes or changes (to put back by hand). Pure.
 */
export function sessionPatch(doc) {
    if (!doc) return null
    const $unset = {}, $set = {}, backup = {}
    for (const f of PER_DESK) {
        if (doc[f] && Object.hasOwn(doc[f], ANALYST)) { $unset[`${f}.${ANALYST}`] = ''; backup[`${f}.${ANALYST}`] = doc[f][ANALYST] }
    }
    if (doc.floor === ANALYST) { $set.floor = 'axl'; backup.floor = ANALYST }
    const links = Array.isArray(doc.links) ? doc.links : null
    if (links?.some(isOld)) { $set.links = links.filter(l => !isOld(l)); backup.links = links.filter(isOld) }
    if (!Object.keys($unset).length && !Object.keys($set).length) return null
    return { update: { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) }, backup }
}
