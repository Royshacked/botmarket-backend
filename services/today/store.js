// TODAY'S LISTS (docs/design/today-list.md §6) — `situation_today_lists`, on the network's database rule (situation/sourceDb.js:
// prod reads dev's — ONLY because of the `situation_` prefix: as `today_lists` prod read its own, empty, 2026-12-08). One doc a day: { id, date, made_at, model, picks: [checkPicks' pick], none_why, gathered, skipped,
// cost_usd }. A rerun the same day replaces the day's list.

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { stripId } from '../../providers/mongodb.provider.js'
import { logger } from '../logger.service.js'

const LOG = '[todayLists]'
export const COLLECTION = 'situation_today_lists'

const _deps = { read: () => situationDb(), write: () => situationWriteDb() }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

let _indexed = false
/** Test seam. */
export function _resetIndexes() { _indexed = false }

/** Save the day's list (replacing a rerun's) → `{ ok: true, value }`. A database error throws. */
export async function saveList(doc, deps = _deps) {
    const db = await deps.write()
    const coll = db.collection(COLLECTION)
    if (!_indexed) { await coll.createIndex({ date: 1 }, { unique: true }); _indexed = true }
    await coll.replaceOne({ date: doc.date }, { ...doc }, { upsert: true })
    logger.info(LOG, 'the day\'s list saved', { date: doc.date, picks: doc.picks.map(p => p.symbol), none_why: doc.none_why ?? null })
    return { ok: true, value: doc }
}

/** The latest day's list, or null (yesterday's stays until today's is out). */
export async function latestList(deps = _deps) {
    const db = await deps.read()
    const [d] = await db.collection(COLLECTION).find({}, { projection: { _id: 0 } }).sort({ date: -1 }).limit(1).toArray()
    return stripId(d ?? null)
}

/** A day's list, or null. */
export async function listOf(date, deps = _deps) {
    const db = await deps.read()
    return stripId(await db.collection(COLLECTION).findOne({ date }, { projection: { _id: 0 } }))
}
