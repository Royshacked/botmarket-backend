// THE ONE LINK WRITER (docs/design/one-source.md §2.3; build step 3). Who PROPOSES a link stays the layer's — the links
// model (network.linksFor) for the main network, the company and Prometheus; Proteus's `of`, judged by the same model
// (§6 answer 3, Roy: "3b") — but every link is written one way:
//   the check   model.checkLink: two different nodes, a branch that exists at each end, a log-odds shift (the one
//               validator the main network's run save uses);
//   once        one link a branch pair: a second from A.a to B.b is dropped (review 2026-12-07: a repeated pair doubled
//               its pull);
//   one way     links run ONE WAY (§6 answer 2, Roy: "2b for now"): B.b → A.a is refused where A.a → B.b stands — but
//               for the one exception, a Proteus question's link back UP to the house's question it hangs off (`up:
//               true`: a company's stock reaction tells the house something about the event);
//   stamped     `by` — who wrote it (a part's links are pulled by writer: Proteus's own on a re-set node);
//   added       to a part's list with $push, never the list re-set; pulled with $pull (review 2026-12-07).

import { checkLink } from './model.js'
import { PARTS } from './companyNetDb.js'

const pairKey = (l) => `${l.from.node_id}|${l.from.option}>${l.to.node_id}|${l.to.option}`
const backKey = (l) => `${l.to.node_id}|${l.to.option}>${l.from.node_id}|${l.from.option}`

/**
 * Proposed links → `{ links, refused: [{ link, reason }] }`: each checked (`nodesById` Map node id → node; null skips the
 * branch check), once a branch pair, one way (`up: true` the one exception), stamped `by` (a link's own wins). `existing`
 * the links already in the store the new ones join. Pure.
 */
export function checkLinks(proposed = [], { nodesById = null, existing = [], by = null } = {}) {
    const seen = new Set(existing.map(pairKey)), links = [], refused = []
    for (const l of proposed) {
        const c = checkLink(l, nodesById)
        if (!c.ok) { refused.push({ link: l, reason: c.reason }); continue }
        const v = { ...c.value, by: l.by ?? by ?? null, ...(l.up === true ? { up: true } : {}) }
        if (seen.has(pairKey(v))) { refused.push({ link: l, reason: 'that branch pair is linked already' }); continue }
        if (!v.up && seen.has(backKey(v))) { refused.push({ link: l, reason: 'links run one way: the reverse stands' }); continue }
        seen.add(pairKey(v))
        links.push(v)
    }
    return { links, refused }
}

/**
 * New links into a company-side part (situation_company_parts) → `{ added, refused }`: checked against `nodes` (both ends)
 * and the part's links as they stand, then pushed. `db` a write database. Throws on a failed write.
 */
export async function addLinks(db, key, proposed = [], { nodes = [], by = null } = {}) {
    if (!proposed.length) return { added: [], refused: [] }
    const part = await db.collection(PARTS).findOne({ key }, { projection: { _id: 0, links: 1 } })
    const c = checkLinks(proposed, { nodesById: nodes.length ? new Map(nodes.map(n => [n.node_id, n])) : null, existing: part?.links ?? [], by })
    if (c.links.length) await db.collection(PARTS).updateOne({ key }, { $push: { links: { $each: c.links } } })
    return { added: c.links, refused: c.refused }
}

/** A writer's links on these nodes out of a part (`by` and node ids: either end). Throws on a failed write. */
export async function pullLinks(db, key, { by, nodeIds = [] }) {
    if (!nodeIds.length) return
    await db.collection(PARTS).updateOne({ key }, { $pull: { links: { by, $or: [{ 'from.node_id': { $in: nodeIds } }, { 'to.node_id': { $in: nodeIds } }] } } })
}
