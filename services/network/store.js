// THE STORE (docs/design/network-architecture.md §3): ONE way to write and read every record. A write is checked against its
// record's rules (records.js); a record that is new or different is written, and the EVENT saying so with it. A record that
// is the same is not written again and makes no event. Events are only ever added.
//
// THE READER RULE (house/sourceDb.js, since 2026-12-13): prod reads the network from dev (SITUATION_SOURCE_DB) — its
// collections are opened on the source, READ-ONLY. One write goes to the source from a reader, asked for by name
// (`toSource`): a user's question confirmed there (userQuestion.saveUserQuestion). Every other write on a reader throws.

import { situationDb, situationWriteDb } from '../house/sourceDb.js'
import { frozen } from './windows.js'
import { RECORDS } from './records.js'

export const COLLECTIONS = Object.freeze({
    entity: 'network_entities', state: 'network_states', question: 'network_questions',
    odds: 'network_odds', influence: 'network_influences', event: 'network_events', possibility: 'network_possibilities',
})

const _deps = { db: () => situationDb(), writeDb: () => situationWriteDb(), now: () => new Date().toISOString() }
export function _setDeps(d) { Object.assign(_deps, d) }

/** The fields two versions of a record differ in, `id` and the store's own left out. Pure. */
export function changedFields(before, after) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)].filter(k => k !== '_id' && k !== 'id'))
    return [...keys].filter(k => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)).sort()
}

/**
 * Records of one kind written → `{ created, changed, same }`. `why`, `run` and `model` go on each event. A record its rules
 * refuse, or two records with one id, stop the whole write before anything is written.
 *
 * The EVENTS are written FIRST, then the records: a write that fails half way leaves at most an event whose record was not
 * written, and the next write of that record sees it still old and writes it again, with its own event. A change is never
 * left without its event. (No transaction: the app uses none.)
 */
export async function save(record, docs, { why, run = null, model = null, toSource = false } = {}) {
    const def = RECORDS[record]
    if (!def || record === 'event') throw new Error(`no such record: ${record}`)
    if (!String(why ?? '').trim()) throw new Error('a write says why')
    const rows = docs.map(d => ({ ...d, id: def.id(d) }))
    for (const r of rows) { const broken = def.check(r); if (broken) throw new Error(`${record} ${r.id}: ${broken}`) }
    const twice = rows.find((r, i) => rows.findIndex(x => x.id === r.id) !== i)
    if (twice) throw new Error(`${record} ${twice.id}: twice in one write`)
    const db = await (toSource ? _deps.writeDb() : _deps.db()), coll = db.collection(COLLECTIONS[record]), at = _deps.now()
    const before = new Map((await coll.find({ _id: { $in: rows.map(r => r.id) } }).toArray()).map(d => [d._id, d]))
    const out = { created: 0, changed: 0, same: 0 }, writes = []
    for (const r of rows) {
        const old = before.get(r.id), fields = old ? changedFields(old, r) : Object.keys(r).filter(k => k !== 'id').sort()
        if (old && !fields.length) { out.same++; continue }
        // THE FREEZE (grade.js): a frozen week's FINAL score (the end of its run) and its control are written once.
        if (record === 'state' && old && frozen(r.week)) {
            const kept = [['scored', old.scored?.final], ['control', old.control]].find(([f, set]) => set && fields.includes(f))?.[0]
            if (kept) throw new Error(`state ${r.id}: its ${kept} is frozen (the forward test): it is written once`)
        }
        out[old ? 'changed' : 'created']++
        writes.push([r, { record, key: r.id, change: old ? 'changed' : 'created', fields, at, why, run, model }])
    }
    if (!writes.length) return out
    const broken = writes.map(([, e]) => RECORDS.event.check(e)).find(Boolean)
    if (broken) throw new Error(`event: ${broken}`)
    await db.collection(COLLECTIONS.event).insertMany(writes.map(([, e]) => ({ ...e, id: RECORDS.event.id(e) })))
    for (const [r] of writes) await coll.replaceOne({ _id: r.id }, { _id: r.id, ...r }, { upsert: true })
    return out
}

/** Records of one kind matching `filter` (a Mongo filter on their fields), without the store's own `_id`. `projection`
 *  narrows what comes back (a reader that needs a part of big records — the view: network/view.js). */
export async function read(record, filter = {}, { projection = null } = {}) {
    if (!COLLECTIONS[record]) throw new Error(`no such record: ${record}`)
    const db = await _deps.db()
    return (await db.collection(COLLECTIONS[record]).find(filter, { projection: { ...(projection ?? {}), _id: 0 } }).toArray())
}
