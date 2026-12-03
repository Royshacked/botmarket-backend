// ONE NETWORK ACROSS THE COMPANY LAYER (Roy, 2026-12-03: "I want links to be possible between companies paths and all other
// branches"; situation-network-layers.md §8.9). A company question may be linked to ANY live question — the main network's
// and every other part's — and the links are APPLIED both ways:
//
//   · the MAIN side (the weekly update, Roy's override and reopen, a theme added now, a user's question saved): its nodes
//     are spread with the company questions beside them as FIXED SOURCES, so a company question that moved since a main
//     node's anchor pushes it along its links (propagate's rule: shift × the move of the source's marginal); and the
//     industries are scored with the company questions drawn beside the network, so their links correlate the paths;
//   · the COMPANY side (companyParts.runParts): the parts' questions are spread with the main network beside them as fixed
//     sources — a main branch, or another part's question, that moved since a company question's anchor pushes it.
//
// Each side moves only its own nodes and reads the other as it stands (its anchors stripped: propagate leaves a node with no
// anchor as it is). A loop through both sides closes one step a week, not in one spread. The links stay with the part that
// made them (`part.links`); the main run keeps its own — a run never holds a link to a company question.
//
//   readCompanyNet()                                    → { nodes, links } (never throws: EMPTY_NET on a failed read)
//   joinSides(own, ownLinks, other, otherLinks)         → { nodes, links, own }          pure
//   spreadSide(own, ownLinks, other, otherLinks, opts)  → { nodes, links, changes, rounds, settled }   pure
//   scoreWithCompanies(nodes, links, co, effects, inds, opts) → rows                     pure

import { propagate, anchorFor } from './propagate.js'
import { anchorLinks, withMacroScores } from './layers.js'
import { scoreIndustries } from './industries.js'
// The read lives in companyNetDb.js (a light module the test process stubs); its names are this module's too.
export { readCompanyNet, PARTS, CNODES, RUNNING, EMPTY_NET, _setDeps } from './companyNetDb.js'

/** Nodes as fixed sources: no anchor, so propagate never moves them. Pure. */
export const asSources = (nodes) => nodes.map(n => (n.anchor ? { ...n, anchor: null } : n))

/**
 * One side joined with the other as fixed sources → `{ nodes (own first, in order, then the other's), links (every link
 * between two present nodes, once), own (Set of own ids) }`. A node on both sides is the own side's. Pure.
 */
export function joinSides(own, ownLinks = [], other = [], otherLinks = []) {
    const ids = new Set(own.map(n => n.node_id))
    const nodes = [...own, ...asSources(other.filter(n => !ids.has(n.node_id)))]
    const present = new Set(nodes.map(n => n.node_id)), seen = new Set()
    const links = [...ownLinks, ...otherLinks].filter(l => present.has(l.from?.node_id) && present.has(l.to?.node_id) && !seen.has(l.link_id) && seen.add(l.link_id))
    return { nodes, links, own: ids }
}

/**
 * Spread ONE side with the other fixed: fresh anchors for `anchorIds` (numbers set now), a link its target's anchor does
 * not know yet counted from now (layers.anchorLinks), then propagate → `{ nodes (own only, in order), links (all usable),
 * changes (own only), rounds, settled }`. Pure.
 */
export function spreadSide(own, ownLinks = [], other = [], otherLinks = [], { anchorIds = [], asOf = null } = {}) {
    const j = joinSides(own, ownLinks, other, otherLinks)
    const want = new Set(anchorIds)
    let all = j.nodes
    if (want.size) all = all.map(n => (want.has(n.node_id) && j.own.has(n.node_id) ? { ...n, anchor: anchorFor(all, j.links, n.node_id, asOf) } : n))
    all = anchorLinks(all, j.links)
    const s = propagate(all, j.links)
    return { nodes: s.nodes.filter(n => j.own.has(n.node_id)), links: j.links, changes: s.changes.filter(c => j.own.has(c.node_id)), rounds: s.rounds, settled: s.settled }
}

/**
 * The industries scored over the main network WITH the company questions drawn beside it (`co`: readCompanyNet's) — their
 * links correlate the main paths; their own effects are on company codes, never an industry's; they draw from their own
 * random stream, so with no link the scores are exactly the old ones — and the macro layer's scores over the main network
 * alone, as before. Pure.
 */
export function scoreWithCompanies(nodes, links, co, effects, inds, opts = {}) {
    const j = joinSides(nodes, links, co?.nodes ?? [], co?.links ?? [])
    // The company questions draw from their own stream (`beside`): with no link joining them, the scores are the old ones.
    const beside = new Set(j.nodes.filter(n => !j.own.has(n.node_id)).map(n => n.node_id))
    // Drawn FIRST: the sampler walks the nodes in order (parents before children only), and a link acts in a sample only
    // when its source was drawn before its target — a company question linked into the network must come before it. One
    // hanging under a main branch still waits for it (industries.walkOrder).
    const drawn = [...j.nodes.filter(n => beside.has(n.node_id)), ...j.nodes.filter(n => !beside.has(n.node_id))]
    return withMacroScores(scoreIndustries(drawn, j.links, effects, inds, { ...opts, beside }), nodes, links, effects, inds, opts)
}
