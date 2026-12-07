// FOLLOW-UPS — ONE RULE FOR EVERY OWNER (docs/design/one-source.md §2.6, build step 5; Roy, 2026-12-07: "Proteus has
// follow ups as the rest", "main network rule"). A follow-up is a question under an ANSWER (`given`), asked before the
// answer is known; its odds are conditional on that branch.
//   the grow rule   every live answer at FOLLOW_UP_MIN_P or more, under the depth limit, has a follow-up (a live question
//                   under it) or `ends` (why it has none). One with neither is its OWNER's gap: the main network's Grow
//                   asks it weekly (grow.openOf — the same rule over its question shape); Prometheus's and Proteus's go to
//                   the event register (events.js) and wake them; their hand-ins are refused while one of theirs is open.
//   a parent leaving  the MAIN NETWORK's rule on every layer (propagate.dropOrphans): a follow-up under another answer, or
//                   under a question gone, is dropped (never graded), with all under it; under the answer that happened it
//                   stands (its reach is 1).
// Pure.

/** A follow-up hangs only under an answer at least this likely (the outcomes review's own floor, outcomes.js). */
export const FOLLOW_UP_MIN_P = 0.2
/** A question and its follow-ups, at most this many levels (the main network's Grow, grow.js). */
export const MAX_DEPTH = 4

/** A node's level: 1 for a question on its own, +1 per question above it (`byId` — the nodes known). Pure. */
export function depthOf(n, byId) {
    let d = 1
    for (let g = n?.given, seen = new Set(); g && byId.has(g.node_id) && !seen.has(g.node_id); g = byId.get(g.node_id)?.given) { seen.add(g.node_id); d++ }
    return d
}

/**
 * THE GROW RULE → the open branches `[{ node_id, option, label, p, depth }]`: of the live questions in `nodes` (an owner's,
 * `by` — null: all), each answer (not dormant) at `minP` or more with no live follow-up under it among `all` and no
 * `ends`, its question under the depth limit. `ends` (Map `node_id|option` → why) the ends being written now. Pure.
 */
export function openBranches(nodes = [], { all = nodes, by = null, maxDepth = MAX_DEPTH, minP = FOLLOW_UP_MIN_P, ends = new Map() } = {}) {
    const byId = new Map(all.map(n => [n.node_id, n]))
    const under = new Set(all.filter(n => n.status === 'live' && n.given).map(n => `${n.given.node_id}|${n.given.option}`))
    const out = []
    for (const n of nodes) {
        if (n.status !== 'live' || (by && n.by !== by)) continue
        const depth = depthOf(n, byId)
        if (depth >= maxDepth) continue
        for (const o of n.options ?? []) {
            const k = `${n.node_id}|${o.key}`
            if (o.dormant || !(o.p >= minP) || o.ends || ends.has(k) || under.has(k)) continue
            out.push({ node_id: n.node_id, option: o.key, label: o.label ?? o.key, p: o.p, depth })
        }
    }
    return out
}
