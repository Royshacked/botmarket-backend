// THE COVERAGE BOOKS KEPT ALIGNED — dev's and prod's (Roy, 2026-11-29: "lets do 3" → a DAILY two-way sync). Each side runs
// its own Prometheus, so the books drift; once a day the reader (prod, SITUATION_SOURCE_DB) aligns its book with the
// source's (dev's), both ways:
//   • per symbol, the version RESEARCHED LATER (its last re-model, its target's date, its update, its creation) is written
//     to the side that lacks it or holds the older one, its scorecard calls (prometheus_calls) with it; the older thesis's
//     still-open calls on that side are marked superseded, as a revision does;
//   • a coverage DELETED on one side is remembered (`coverage_tombstones`, coverage.service deleteCoverage) and, when the
//     delete is later than every version of it, deleted on the other side too — never copied back.
// The documents replaced or deleted are logged on the reader's own database (`coverage_sync_log`, LOG_DAYS kept).
// scripts/align-coverage.mjs runs the same sync by hand (the first alignment, 2026-11-29: both books 549).
import { getDb, getSiblingDb } from '../providers/mongodb.provider.js'
import { sourceDbName } from './situation/sourceDb.js'
import { logger } from './logger.service.js'

const LOG = '[coverageSync]'
export const COVERAGE = 'coverage', CALLS = 'prometheus_calls', TOMBSTONES = 'coverage_tombstones', SYNC_LOG = 'coverage_sync_log', SYNC_STATE = 'coverage_sync'
/** How long the replaced / deleted documents are kept in the log. */
export const LOG_DAYS = 14

/** When a coverage was last researched or changed — ISO, '' when nothing is dated. Pure. */
export const researchedOn = (c) => [c?.monitor?.last_remodel_at, c?.price_target?.set_at, c?.updated_at, c?.created_at].filter(Boolean).map(String).sort().pop() ?? ''

/**
 * The plan for two books → `{ [side]: { put: [{ symbol, win, replaces }], drop: [{ symbol, doc }], tomb: [tombstone] } }`.
 * `books` `{ a: Map(symbol → doc), b: … }`; `tombs` `{ a: Map(symbol → tombstone), b: … }`. Per symbol: the later
 * version wins; a tombstone later than every version wins over them (the coverage goes on both sides, its tombstone kept
 * on both). Pure.
 */
export function planSync(books, tombs = {}) {
    const sides = Object.keys(books)
    const plan = Object.fromEntries(sides.map(s => [s, { put: [], drop: [], tomb: [] }]))
    const symbols = new Set(sides.flatMap(s => [...books[s].keys(), ...(tombs[s]?.keys() ?? [])]))
    for (const sym of [...symbols].sort()) {
        const docs = sides.map(s => books[s].get(sym)).filter(Boolean)
        const win = docs.length ? docs.reduce((a, b) => (researchedOn(b) > researchedOn(a) ? b : a)) : null
        const tomb = sides.map(s => tombs[s]?.get(sym)).filter(Boolean).sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)))[0] ?? null
        if (tomb && (!win || String(tomb.deleted_at) > researchedOn(win))) {
            for (const s of sides) {
                if (books[s].has(sym)) plan[s].drop.push({ symbol: sym, doc: books[s].get(sym) })
                if (!tombs[s]?.has(sym)) plan[s].tomb.push(tomb)
            }
            continue
        }
        for (const s of sides) {
            const here = books[s].get(sym) ?? null
            if (here && (here === win || (here.id === win.id && researchedOn(here) === researchedOn(win)))) continue
            plan[s].put.push({ symbol: sym, win, replaces: here })
        }
    }
    return plan
}

const readSide = async (db) => {
    const [docs, tombs] = await Promise.all([
        db.collection(COVERAGE).find({}, { projection: { _id: 0 } }).toArray(),
        db.collection(TOMBSTONES).find({}, { projection: { _id: 0 } }).toArray().catch(() => []),
    ])
    return { book: new Map(docs.map(c => [c.symbol, c])), tombs: new Map(tombs.map(t => [t.symbol, t])) }
}

/**
 * Sync two databases' books → `{ [name]: { put, replaced, dropped, calls, superseded } }`. `dbs` `{ name: db }`, two of
 * them; `log` the database the replaced / deleted documents are logged on (null: not logged); `dry` plans only. Throws
 * only on a read failure (the writes are per document).
 */
export async function syncBooks(dbs, { log = null, dry = false, now = new Date() } = {}) {
    const names = Object.keys(dbs)
    const read = Object.fromEntries(await Promise.all(names.map(async n => [n, await readSide(dbs[n])])))
    const plan = planSync(Object.fromEntries(names.map(n => [n, read[n].book])), Object.fromEntries(names.map(n => [n, read[n].tombs])))
    const out = Object.fromEntries(names.map(n => [n, { put: plan[n].put.length, replaced: plan[n].put.filter(p => p.replaces).length, dropped: plan[n].drop.length, calls: 0, superseded: 0 }]))
    if (dry) return out
    const at = now.toISOString()
    for (const n of names) {
        const from = names.find(x => x !== n)
        const db = dbs[n]
        const gone = [...plan[n].put.filter(p => p.replaces).map(p => p.replaces), ...plan[n].drop.map(d => d.doc)]
        if (log && gone.length) await log.collection(SYNC_LOG).insertOne({ at, db: n, docs: gone }).catch(err => logger.warn(LOG, 'the sync log was not written', err.message))
        for (const p of plan[n].put) {
            if (p.replaces) {
                await db.collection(COVERAGE).deleteOne({ symbol: p.symbol })
                const r = await db.collection(CALLS).updateMany({ coverage_id: p.replaces.id, superseded_at: null, done: { $ne: true } }, { $set: { superseded_at: at } })
                out[n].superseded += r.modifiedCount ?? 0
            }
            await db.collection(COVERAGE).insertOne({ ...p.win })
            for (const c of await dbs[from].collection(CALLS).find({ coverage_id: p.win.id }, { projection: { _id: 0 } }).toArray()) {
                const r = await db.collection(CALLS).updateOne({ symbol: c.symbol, source: c.source, made_at: c.made_at }, { $setOnInsert: c }, { upsert: true })
                out[n].calls += r.upsertedCount ?? 0
            }
        }
        for (const d of plan[n].drop) await db.collection(COVERAGE).deleteOne({ symbol: d.symbol, id: d.doc.id })
        for (const t of plan[n].tomb) await db.collection(TOMBSTONES).updateOne({ symbol: t.symbol }, { $set: t }, { upsert: true })
    }
    if (log) await log.collection(SYNC_LOG).deleteMany({ at: { $lt: new Date(now.getTime() - LOG_DAYS * 86_400_000).toISOString() } }).catch(() => {})
    return out
}

const _deps = { own: () => getDb(), sibling: (n) => getSiblingDb(n), source: () => sourceDbName(), now: () => new Date() }
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * THE DAILY SYNC — on a reader only (prod: its book ↔ the source's), once a UTC day. → `{ off: true }` · `{ did: 'nothing' }`
 * · `{ did: 'sync', … }` · `{ did: 'error', reason }`. Never throws.
 */
export async function dailySync(deps = _deps) {
    const src = deps.source()
    if (!src) return { off: true }
    try {
        const own = await deps.own()
        const day = deps.now().toISOString().slice(0, 10)
        const state = await own.collection(SYNC_STATE).findOne({ _id: 'last' })
        if (state?.day === day) return { did: 'nothing' }
        const out = await syncBooks({ [own.databaseName ?? 'own']: own, [src]: await deps.sibling(src) }, { log: own, now: deps.now() })
        await own.collection(SYNC_STATE).updateOne({ _id: 'last' }, { $set: { day, at: deps.now().toISOString(), out } }, { upsert: true })
        logger.info(LOG, 'the coverage books synced', out)
        return { did: 'sync', ...out }
    } catch (err) {
        logger.warn(LOG, 'the coverage sync failed', err.message)
        return { did: 'error', reason: err.message }
    }
}
