// HEATING UP · COOLING DOWN — THE STORE (docs/design/heating-cooling.md §4): `situation_heat`, one doc a day — the
// `situation_` prefix is what makes prod read dev's (the network's database rule, situation/sourceDb.js; For today's lesson
// of 2026-12-08). { id, date, made_at, groups: { run_id, as_of, made_at, model, items, none_why, cost_usd },
// companies: { made_at, model, items, none_why, cost_usd, skipped }, cost_usd }. A rerun the same day replaces it.

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { stripId } from '../../providers/mongodb.provider.js'
import { logger } from '../logger.service.js'

const LOG = '[heat]'
export const COLLECTION = 'situation_heat'

const _deps = { read: () => situationDb(), write: () => situationWriteDb() }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

let _indexed = false
/** Test seam. */
export function _resetIndexes() { _indexed = false }

/** Save the day's heat (replacing a rerun's) → `{ ok: true, value }`. A database error throws. */
export async function saveHeat(doc, deps = _deps) {
    const db = await deps.write()
    const coll = db.collection(COLLECTION)
    if (!_indexed) { await coll.createIndex({ date: 1 }, { unique: true }); _indexed = true }
    await coll.replaceOne({ date: doc.date }, { ...doc }, { upsert: true })
    const n = (part, dir) => (part?.items ?? []).filter(x => x.dir === dir).map(x => x.key)
    logger.info(LOG, 'the day\'s heat saved', { date: doc.date, heating: [...n(doc.groups, 'heating'), ...n(doc.companies, 'heating')], cooling: [...n(doc.groups, 'cooling'), ...n(doc.companies, 'cooling')] })
    return { ok: true, value: doc }
}

/** The latest day's heat, or null. */
export async function latestHeat(deps = _deps) {
    const db = await deps.read()
    const [d] = await db.collection(COLLECTION).find({}, { projection: { _id: 0 } }).sort({ date: -1 }).limit(1).toArray()
    return stripId(d ?? null)
}

/** A day's heat, or null. */
export async function heatOf(date, deps = _deps) {
    const db = await deps.read()
    return stripId(await db.collection(COLLECTION).findOne({ date }, { projection: { _id: 0 } }))
}
