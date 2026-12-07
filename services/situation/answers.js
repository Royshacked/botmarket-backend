// THE ONE ANSWER PATH (docs/design/one-source.md §2.7; build step 2). Whoever DECIDES an answer — the news model (the
// main network, the company review), code on the reported EPS, code on the bars (Proteus) — it is written one way:
//   answer      propagate.resolve: the node resolved, its odds 1 / 0, `resolved: { option, evidence, on, by }` (pure);
//   the store   the company side's (situation_company_nodes): written only over the node AS IT WAS READ — still live, so
//               an answer never lands twice nor over a node another writer changed meanwhile;
//   the grade   then, and only once the answer is saved, its rows in the one question table (grades.gradeNodes — first
//               odds as published, the writer's raw and a base rate beside).
// The main network's answers are written whole with their run (update.js → store.saveRun) and graded on their per-run rows
// (store.gradeForecasts); the company side's weekly (companyParts.runParts) writes its batch over the nodes as read and
// grades through the same gradeNodes; one node at a time — Proteus's, answered on the bars — comes here.

import { situationDb, situationWriteDb } from './sourceDb.js'
import { CNODES } from './companyNetDb.js'
import { resolve } from './propagate.js'
import { gradeNodes } from './grades.js'

const _deps = { read: () => situationDb(), write: () => situationWriteDb(), grade: (nodes, base) => gradeNodes(nodes, undefined, { base }) }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * A company-side question VOID — its event never came to be read (one-source.md §3.2: a reaction to an event that was not
 * answered by its deadline): dropped, never graded → `{ ok, dropped }`. Written over a live node only. Throws on a failed write.
 */
export async function dropStored(node_id, { on, why = '' } = {}, deps = _deps) {
    const w = await (await deps.write()).collection(CNODES).updateOne({ node_id, status: 'live' }, { $set: { status: 'dropped', dropped_on: on ?? null, dropped_why: why } })
    return { ok: true, dropped: Boolean(w?.matchedCount) }
}

/** A node answered (pure): THE answer's shape for every layer — propagate.resolve on one node. */
export const answerNode = (node, option, { on, by = 'code', evidence = '', unforeseen = false } = {}) => resolve([node], node.node_id, option, { on, by, evidence, unforeseen })[0]

/**
 * One company-side question answered, saved and graded → `{ ok: true, answered: true, graded }`, or `{ ok: true,
 * answered: false, status }` (not live: answered already, dropped, or changed under us — nothing written), or `{ ok:
 * false, reason }` (an option it does not have). `ctx` { on, by, evidence, base } — `base` a writer's base rate per option,
 * graded beside. Throws on a failed read or write (the caller waits and tries again).
 */
export async function answerStored(node_id, option, ctx = {}, deps = _deps) {
    const coll = (await deps.read()).collection(CNODES)
    const n = await coll.findOne({ node_id }, { projection: { _id: 0 } })
    if (!n || n.status !== 'live') return { ok: true, answered: false, status: n?.status ?? 'missing' }
    if (!(n.options ?? []).some(o => o.key === option)) return { ok: false, reason: `"${n.question}" has no answer ${option}` }
    const done = answerNode(n, option, ctx)
    const w = await (await deps.write()).collection(CNODES).updateOne({ node_id, status: 'live', changed_on: n.changed_on ?? null }, { $set: done })
    if (!w?.matchedCount) return { ok: true, answered: false, status: 'changed' }
    const graded = await deps.grade([done], ctx.base ? new Map([[node_id, ctx.base]]) : null)
    return { ok: true, answered: true, graded, node: done }
}
