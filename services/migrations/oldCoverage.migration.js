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
// ONLY HIS COVERAGE EXISTS (Roy, 2026-12-06: "i want only the new prometheus coverages to exist") — the second pass:
//   - `prometheus_calls` dropped too (step 8 had kept it frozen as his baseline; the baseline and "his past calls" went);
//   - in `entities`, a position's stamp from the old coverage: `research_basis_prev` (the old stamp kept beside his at the
//     re-stamp) unset, and a `research_basis` that is not his (`source` ≠ 'prometheus') unset — none is on an open
//     position (the re-stamp gave every open one his); a closed one keeps its trade, without the old analyst's target.
//   - his CARDS and LINES (Roy, 2026-12-06: "old chat cards should go to", then "delete both"): every chat message he
//     sent (`chat_messages`, sender `analyst` — `coverage_refreshed` / `coverage_event`), and every row of his in the
//     session timelines (`session_messages` of agent `analyst` — his cards and the lines of a conversation with him, the
//     user's too — written before 2026-12-04: OLD_DESK_BEFORE); a conversation whose preview was one of them is re-previewed from its newest remaining message. A
//     session's seq may have gaps after: its readers page by `seq > n`.
// KEPT: `house_book_marks` (the Book's, on his trades), Mentor's own `agentState.mentor.coverage` (his markets).
//
// Pure planning here; scripts/delete-old-coverage.mjs reads, backs up and applies.

export const DROP = Object.freeze(['coverage', 'coverage_tombstones', 'coverage_sync', 'coverage_sync_log', 'research_queue', 'prometheus_calls'])
export const CONTEXTS = Object.freeze({ kind: 'coverage' })
export const ANALYST = 'analyst'
const PER_DESK = ['agentState', 'seals', 'summaries', 'agentRev']

// THE OLD DESK'S ROWS ONLY: the new Prometheus still speaks in a session as agent `analyst` (chain/runner.js: his read
// on a name, handed to Mentor), from the company layer's first day — so his rows are bounded to before it. On dev two rows
// of the PWR drive (2026-12-04) went by the unbounded first run and were put back from its backup the same hour.
export const OLD_DESK_BEFORE = Date.parse('2026-12-04T00:00:00.000Z')

/** His cards in the chat (`chat_messages`): everything he sent before the new layer. */
export const CHAT_CARDS = Object.freeze({ senderId: ANALYST, createdAt: { $lt: OLD_DESK_BEFORE } })
/**
 * His rows in the session timelines (`session_messages`): his cards and every line of a conversation with him — and any
 * card about an old coverage (Axl's "saved to Coverage" seal, `ref.kind: 'coverage'`).
 */
export const SESSION_CARDS = Object.freeze({ at: { $lt: OLD_DESK_BEFORE }, $or: [{ agent: ANALYST }, { 'ref.kind': 'coverage' }] })

/** The entities the pass touches (a Mongo filter): an old stamp kept beside his, or a stamp that is not his. */
export const ENTITY_FILTER = Object.freeze({
    $or: [
        { research_basis_prev: { $exists: true } },
        { research_basis: { $exists: true, $ne: null }, 'research_basis.source': { $ne: 'prometheus' } },
    ],
})

/**
 * One entity → `{ update, backup }`, or null when it carries nothing of the old coverage. Only the old stamps go: his
 * stamp (`source: 'prometheus'`) is never touched. Pure.
 */
export function entityPatch(doc) {
    if (!doc) return null
    const $unset = {}, backup = {}
    if (Object.hasOwn(doc, 'research_basis_prev')) { $unset.research_basis_prev = ''; backup.research_basis_prev = doc.research_basis_prev }
    if (doc.research_basis != null && doc.research_basis.source !== 'prometheus') { $unset.research_basis = ''; backup.research_basis = doc.research_basis }
    return Object.keys($unset).length ? { update: { $unset }, backup } : null
}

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
