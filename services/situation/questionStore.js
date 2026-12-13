// THE QUESTIONS' DOORS (docs/design/one-source.md §2.9; build step 8, move 1 — Roy, 2026-12-07: "go"). Every reader and
// writer of the network's questions comes through here; no one else names a question store. Two stores stay behind it
// (the move to one collection, move 2, is decided apart):
//   the MAIN network   per-run snapshots. A run is more than its questions (industries, links, states), so the main
//                      network's own pipeline — the update, the review, the tree build, a theme, a user's question —
//                      and the views that show a run whole read and save RUNS through store.js (latestRun / readRun /
//                      saveRun), the main side's one module. A reader that wants the main network's QUESTIONS beside the
//                      company side's comes here: readHead (the latest complete run, kept — store.readRunKept), headNodes;
//   the COMPANY side   one long-lived document a question (situation_company_nodes) — the parts', Prometheus's, Proteus's
//                      and the users': readCompany(filter) over ONE query builder (companyQuery), and the writes
//                      (insertCompany, replaceCompany, updateCompany) — the answer path (answers.js), the write path
//                      (odds.toNodes → these) and the follow-up / grading writes all land here;
//   either             readNode(id) — a question by id wherever it lives (the company side first, then the head).
// `db`: a caller that holds a database (a test's fake, a pass that read its own) passes it; else the network's (reads:
// sourceDb.situationDb — prod reads dev; writes: situationWriteDb).

import { situationDb, situationWriteDb } from '../house/sourceDb.js'
import { CNODES, PROTEUS_BY, companyQuery } from './companyNetDb.js'
import { latestRun, readRunKept } from './store.js'

/** The answers' fields the follow-up rule reads (followups.openBranches). */
export const OPTION_FIELDS = Object.freeze({ 'options.key': 1, 'options.label': 1, 'options.p': 1, 'options.ends': 1, 'options.dormant': 1 })
/** What a question carries that most readers never need: its anchor and its review (big). */
export const HEAVY = Object.freeze({ anchor: 0, review: 0 })
export { CNODES, PROTEUS_BY, companyQuery }

const readOf = async (db) => db ?? situationDb()
const writeOf = async (db) => db ?? situationWriteDb()

/** Company-side questions by the one query → `[node]`. `projection` the fields (default: all but `_id`). Throws on a failed read. */
export async function readCompany(filter = {}, { db = null, projection = null } = {}) {
    return (await readOf(db)).collection(CNODES).find(companyQuery(filter), { projection: { _id: 0, ...(projection ?? {}) } }).toArray()
}

/** The main network as it stands: the latest complete run, read whole (kept a few minutes — store.readRunKept), or null. */
export async function readHead() {
    const h = await latestRun()
    return h ? readRunKept(h.run_id) : null
}

/** The head's questions (`status` null: all; 'live' the default). [] when there is no run. */
export async function headNodes({ status = 'live' } = {}) {
    const run = await readHead()
    return (run?.nodes ?? []).filter(n => status == null || n.status === status)
}

/** A company-side question by id, any status, or null. Throws on a failed read. */
export async function readCompanyNode(node_id, { db = null, projection = null } = {}) {
    return (await readOf(db)).collection(CNODES).findOne({ node_id }, { projection: { _id: 0, ...(projection ?? {}) } })
}

/** A question by id wherever it lives — the company side first, then the head — or null. `projection` for the company read. */
export async function readNode(node_id, { db = null, projection = null } = {}) {
    const c = await readCompanyNode(node_id, { db, projection })
    if (c) return c
    return (await headNodes({ status: null })).find(n => n.node_id === node_id) ?? null
}

/** New company-side questions (the one write path's output) inserted. Throws on a failed write. */
export async function insertCompany(nodes = [], { db = null } = {}) {
    if (!nodes.length) return { inserted: 0 }
    await (await writeOf(db)).collection(CNODES).insertMany(nodes.map(n => ({ ...n })))
    return { inserted: nodes.length }
}

/** A company-side question set whole (a writer re-setting his own — Proteus's), upserted. Throws on a failed write. */
export async function replaceCompany(node, { db = null } = {}) {
    return (await writeOf(db)).collection(CNODES).replaceOne({ node_id: node.node_id }, node, { upsert: true })
}

/**
 * A guarded update of company-side questions: `where` the exact match (the guard — e.g. still live, unchanged since
 * read), `set` the fields; `many` for several; `upsert` for a question new to the store. → the driver's result. Throws.
 */
export async function updateCompany(where, set, { db = null, many = false, upsert = false } = {}) {
    const c = (await writeOf(db)).collection(CNODES)
    return many ? c.updateMany(where, { $set: set }) : c.updateOne(where, { $set: set }, upsert ? { upsert: true } : {})
}
