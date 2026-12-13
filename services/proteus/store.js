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

// ─── A USER'S ASK (mentor-house-setups.md flow C; Roy, 2026-12-13) ───────────────────────────────────────────────────
// The house says HOLD or SELL on a horizon and a user still wants to trade it: Proteus draws that horizon on the user's
// side too (model.gatedTrade), graded as usual. `situation_setup_asks`: { symbol, key, side, user_id, ends_on, at } —
// one a name, horizon and side; it lapses with the horizon's end.
export const ASKS = 'situation_setup_asks'

/** A user asks for a horizon's setup on a side → `{ ok }`. A database error throws. */
export async function askSetup({ symbol, key, side, user_id = null, ends_on = null }, at = new Date().toISOString(), deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym || !key || !['long', 'short'].includes(side)) return { ok: false, reason: 'an ask needs a symbol, a horizon and a side' }
    const db = await deps.write()
    await db.collection(ASKS).updateOne({ symbol: sym, key, side }, { $set: { symbol: sym, key, side, ends_on, at }, $addToSet: { users: user_id ?? 'unknown' } }, { upsert: true })
    return { ok: true }
}

/** The live asks → Map(symbol → [{ key, side, ends_on }]) (`today` drops the lapsed). */
export async function liveAsks(today = new Date().toISOString().slice(0, 10), deps = _deps) {
    const db = await deps.read()
    const out = new Map()
    for (const a of await db.collection(ASKS).find({ $or: [{ ends_on: null }, { ends_on: { $gte: today } }] }, { projection: { _id: 0 } }).toArray()) {
        if (!out.has(a.symbol)) out.set(a.symbol, [])
        out.get(a.symbol).push({ key: a.key, side: a.side, ends_on: a.ends_on ?? null })
    }
    return out
}
