// THE HOUSE'S SETUPS (docs/design/proteus-setup-layer.md §7 step 4) — `situation_setups`, on the network's database rule
// (situation/sourceDb.js: prod reads dev's). One LIVE doc a name: Proteus's setups on its live trade, a horizon each;
// a new run supersedes the name's live doc. A doc: { id, symbol, trade_id, trade_made_at, made_at, model, trigger,
// close, as_of, horizons: [checkSetups' horizon], status: live | superseded, superseded_at }.

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { stripId } from '../../providers/mongodb.provider.js'
import { logger } from '../logger.service.js'

const LOG = '[proteusSetups]'
export const COLLECTION = 'situation_setups'

const _deps = { read: () => situationDb(), write: () => situationWriteDb() }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

let _indexed = false
/** Test seam. */
export function _resetIndexes() { _indexed = false }
async function _ensureIndexes(coll) {
    if (_indexed) return
    await coll.createIndex({ id: 1 }, { unique: true })
    await coll.createIndex({ symbol: 1, made_at: -1 })
    await coll.createIndex({ symbol: 1 }, { unique: true, partialFilterExpression: { status: 'live' }, name: 'one_live_setup_per_symbol' })
    await coll.createIndex({ status: 1 })
    _indexed = true
}

/** Save a name's setups as its live doc, superseding the one before → `{ ok: true, value }`. A database error throws. */
export async function saveSetups(doc, deps = _deps) {
    const db = await deps.write()
    const coll = db.collection(COLLECTION)
    await _ensureIndexes(coll)
    const d = { ...doc, status: 'live', superseded_at: null }
    const was = await coll.findOne({ symbol: d.symbol, status: 'live' }, { projection: { _id: 0, id: 1 } })
    if (was) await coll.updateOne({ id: was.id, status: 'live' }, { $set: { status: 'superseded', superseded_at: d.made_at } })
    try {
        await coll.insertOne({ ...d })
    } catch (err) {
        // Give it back — unless another run's doc is live now (that restore would hit the same unique index and throw).
        if (was) await coll.updateOne({ id: was.id }, { $set: { status: 'live', superseded_at: null } }).catch(() => {})
        if (err?.code === 11000) return { ok: false, reason: `stale: another run saved ${d.symbol}'s setups meanwhile` }
        throw err
    }
    // The revision as an open fill's event exit (run.js `closes`): stamped on the doc whose grade carries it.
    for (const c of d.closes ?? []) await coll.updateOne({ id: c.doc_id }, { $set: { [`closed_at.${c.key}`]: d.made_at } }).catch(() => {})
    logger.info(LOG, 'setups saved', { symbol: d.symbol, id: d.id, trade: d.trade_id, horizons: d.horizons.map(h => `${h.key} ${h.setup ? h.scenarios.map(s => s.id).join('+') : 'none'}`) })
    return { ok: true, value: d }
}

/** A name's live setups, or null. */
export async function liveSetups(symbol, deps = _deps) {
    const db = await deps.read()
    return stripId(await db.collection(COLLECTION).findOne({ symbol: String(symbol ?? '').toUpperCase(), status: 'live' }, { projection: { _id: 0 } }))
}

/** Every live setup doc (the watch and the grader walk them). */
export async function allLiveSetups(deps = _deps) {
    const db = await deps.read()
    return db.collection(COLLECTION).find({ status: 'live' }, { projection: { _id: 0 } }).toArray()
}

/** Retire a name's live setups without a new run (its trade has no BUY / SELL horizon now) → `{ ok, retired }`. */
export async function retireSetups(symbol, why, at = new Date().toISOString(), deps = _deps) {
    const db = await deps.write()
    const r = await db.collection(COLLECTION).updateMany({ symbol: String(symbol ?? '').toUpperCase(), status: 'live' }, { $set: { status: 'superseded', superseded_at: at, retired: why } })
    if (r.modifiedCount) logger.info(LOG, 'setups retired', { symbol, why })
    return { ok: true, retired: r.modifiedCount }
}
