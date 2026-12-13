// WHERE THE HOUSE'S DATA LIVES (moved from house/sourceDb.js on 2026-12-13, out of the old network's folder; the NEW
// network's `network_*` collections follow the same rule since). Roy, 2026-11-29: "just for now, when developing — no need to run the situation network in
// dev and prod. Enough to run it in dev and prod will get the data from dev"). One switch, SITUATION_SOURCE_DB:
//   unset (or this process's own database)  the network reads and writes its collections here, as always;
//   set (prod: axl_dev)                     this process is a READER — every `situation_*` collection is opened on that
//                                           database of the same cluster, READ-ONLY (a write throws), and every other
//                                           collection (gics_companies, coverage, the research queue, users…) stays on
//                                           this process's own. The network's loops do not run here; the feed does
//                                           (feed.js readerFeedTick), so the network's names reach THIS database's queue.
// Every module of the house's work (the networks, Prometheus, Proteus, For Today, heating / cooling) opens its database
// through situationDb() — share the pipe, one place for the rule.
import { getDb, getDbName, getSiblingDb } from '../../providers/mongodb.provider.js'

/** The house's collections: the old network's prefix (which the house's layers kept: trades, setups, lists…) and the new network's. */
export const PREFIX = 'situation_'
export const PREFIXES = Object.freeze([PREFIX, 'network_'])
/** Is a collection the house's (read from the source on a reader). Pure. */
export const isHouse = (name) => PREFIXES.some(p => String(name).startsWith(p))
/** What a reader may not do to the source. */
export const WRITES = Object.freeze(['insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany', 'bulkWrite',
    'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'createIndex', 'createIndexes', 'drop', 'dropIndex', 'dropIndexes', 'rename'])

/** The source database's name when this process reads the network from ANOTHER database, else null. */
export function sourceDbName() {
    const s = String(process.env.SITUATION_SOURCE_DB ?? '').trim()
    return s && s !== getDbName() ? s : null
}

/** True when this process reads the network from another database (and so never runs it). */
export const readsElsewhere = () => sourceDbName() !== null

/** A collection that answers reads and refuses writes. Pure wrapper. */
export function readOnly(coll, where) {
    return new Proxy(coll, {
        get(target, prop, receiver) {
            if (WRITES.includes(prop)) {
                return () => { throw new Error(`the situation network is read-only here: it is read from ${where} (SITUATION_SOURCE_DB)`) }
            }
            const v = Reflect.get(target, prop, receiver)
            return typeof v === 'function' ? v.bind(target) : v
        },
    })
}

/**
 * THE FORECAST MODE's narrow write (forecast-questions.md §5; Roy, 2026-11-29: "can't prod write to dev db?"): a user's
 * question saved from prod goes into the network it reads — the source, WRITABLE, for this path only (userQuestion's
 * saves). Every other situation write on a reader stays refused (situationDb). A process that runs the network itself:
 * its own database, as always.
 */
export async function situationWriteDb(deps = { own: () => getDb(), sibling: (n) => getSiblingDb(n), source: () => sourceDbName() }) {
    const src = deps.source()
    const own = await deps.own()
    if (!src) return own
    const source = await deps.sibling(src)
    return { collection: (name, opts) => (isHouse(name) ? source : own).collection(name, opts), databaseName: own.databaseName }
}

/**
 * The database a situation module works on → this process's own, or (a reader) a handle whose `collection(name)` opens
 * `situation_*` on the source, read-only, and anything else here. `deps` for tests.
 */
export async function situationDb(deps = { own: () => getDb(), sibling: (n) => getSiblingDb(n), source: () => sourceDbName() }) {
    const own = await deps.own()
    const src = deps.source()
    if (!src) return own
    const source = await deps.sibling(src)
    return {
        collection: (name, opts) => isHouse(name) ? readOnly(source.collection(name, opts), src) : own.collection(name, opts),
        databaseName: own.databaseName,
    }
}
