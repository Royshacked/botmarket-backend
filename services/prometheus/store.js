// PROMETHEUS'S TRADES — the store (docs/design/prometheus-company-layer.md §6; build step 1).
//
// One document per TRADE STATE, never rewritten: a revision is a new trade naming the one it revises (`prev`), and the
// one before is marked `superseded`. A company has at most one LIVE trade — the latest; every earlier one is kept (the
// grading reads them, and the state diff compares against the live one's input).
//
// WHERE: `situation_trades`, beside the network's records — he is the network's company layer, and his questions are
// the network's. So it follows the network's database rule (sourceDb.js): a reader process (prod, SITUATION_SOURCE_DB)
// reads the source's trades, and writes them there through the narrow write a user's Forecast question already uses
// (situationWriteDb) — a user's ask from prod is a trade of the one house.
//
// A REVISION RACE. A trade revises the live one it read (`prev`); if another run has saved since, the save is refused
// (`stale`) rather than two live trades or a lost revision — the run reads the new live trade and runs again. Two
// guards, both in the database, so two runs at once cannot both pass: the revised trade is CLAIMED atomically (live →
// superseded, one winner) before the new one goes in, and a unique index allows one live trade per name (a second first
// look loses on insert).

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { checkTrade } from './model.js'
import { stripId } from '../../providers/mongodb.provider.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusTrades]'
export const COLLECTION = 'situation_trades'
/** How many past trades a name's history returns by default. */
export const HISTORY = 20

const _deps = { read: () => situationDb(), write: () => situationWriteDb() }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

let _indexed = false
/** Test seam: forget that the indexes were made. */
export function _resetIndexes() { _indexed = false }
async function _ensureIndexes(coll) {
    if (_indexed) return
    await coll.createIndex({ id: 1 }, { unique: true })
    await coll.createIndex({ symbol: 1, status: 1, made_at: -1 })
    await coll.createIndex({ symbol: 1 }, { unique: true, partialFilterExpression: { status: 'live' }, name: 'one_live_per_symbol' })
    await coll.createIndex({ status: 1 })
    _indexed = true
}

/** findOneAndUpdate's result: the document (driver 6+) or `{ value }` (older drivers). */
const _doc = (r) => (r && typeof r === 'object' && 'value' in r && !('id' in r) ? r.value : r)
const _latest = (coll, q) => coll.find(q, { projection: { _id: 0 } }).sort({ made_at: -1 }).limit(1).next()

/**
 * Save a trade → `{ ok: true, value }`, or `{ ok: false, reason }` when it fails its check or is STALE (the live trade is
 * not the one it revises). The trade goes in `live`; every earlier live trade on the name is then superseded. A database
 * error throws — the trade is the run's output, the run must know.
 */
export async function saveTrade(trade, deps = _deps) {
    const c = checkTrade({ ...trade, status: 'live', superseded_at: null })
    if (!c.ok) return c
    const t = c.value
    const db = await deps.write()
    const coll = db.collection(COLLECTION)
    await _ensureIndexes(coll)
    const stale = async () => {
        const live = await _latest(coll, { symbol: t.symbol, status: 'live' })
        logger.warn(LOG, 'stale trade refused', { symbol: t.symbol, live: live?.id ?? null, prev: t.prev })
        return { ok: false, reason: `stale: the live trade on ${t.symbol} is ${live?.id ?? 'none'}, this one revises ${t.prev ?? 'none'}` }
    }
    if (t.prev) {
        // The claim: only the run that finds its prev still live supersedes it.
        const claimed = await coll.findOneAndUpdate({ id: t.prev, symbol: t.symbol, status: 'live' }, { $set: { status: 'superseded', superseded_at: t.made_at } })
        if (!_doc(claimed)) return stale()
    }
    try {
        await coll.insertOne({ ...t })
    } catch (err) {
        if (t.prev) await coll.updateOne({ id: t.prev }, { $set: { status: 'live', superseded_at: null } })   // give the claim back
        if (err?.code === 11000) return stale()
        throw err
    }
    logger.info(LOG, 'trade saved', { symbol: t.symbol, id: t.id, trigger: t.trigger.kind, has_trade: t.has_trade, horizons: t.horizons.map(h => `${h.ends_on} ${h.verdict}`) })
    return { ok: true, value: t }
}

/** The live trade on a name, or null. */
export async function liveTrade(symbol, deps = _deps) {
    const db = await deps.read()
    return stripId(await _latest(db.collection(COLLECTION), { symbol: String(symbol ?? '').toUpperCase(), status: 'live' }))
}

/** A name's trades, newest first (the live one and those it superseded). */
export async function tradeHistory(symbol, { limit = HISTORY } = {}, deps = _deps) {
    const db = await deps.read()
    return db.collection(COLLECTION).find({ symbol: String(symbol ?? '').toUpperCase() }, { projection: { _id: 0 } })
        .sort({ made_at: -1 }).limit(Math.max(1, Math.min(200, Number(limit) || HISTORY))).toArray()
}

/** Every live trade — what the revision watcher walks (§7). */
export async function liveTrades(deps = _deps) {
    const db = await deps.read()
    return db.collection(COLLECTION).find({ status: 'live' }, { projection: { _id: 0 } }).toArray()
}

/** THE COVERED NAMES (prometheus-company-layer.md §11, 2026-12-05): the symbols with a live trade of his → [symbol]. */
export async function liveSymbols(deps = _deps) {
    const db = await deps.read()
    return (await db.collection(COLLECTION).find({ status: 'live' }, { projection: { _id: 0, symbol: 1 } }).toArray()).map(t => t.symbol)
}
