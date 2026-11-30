// Delete what Echo left in Mongo — 2026-11-30 (Roy: "I think now we don't need echo and event driven"; "Delete code +
// data"). The code is gone from both repos; this removes the documents nothing reads any more: every `echo_*` collection
// (echo_events, echo_map, echo_intake, echo_handoffs, echo_templates, echo_user_events, echo_forward — whatever this
// database holds), research_queue rows from Echo still waiting (rejected `read_deleted`; old done rows stay as history),
// and the `echo_map` status lines left in sessions' `waiting` (nothing clears them now that Echo's boot sweep is gone).
//
// KEPT: the situation network's news readers (Federal Register, FMP news) moved to services/situation/intake.js — they
// read the web, not these collections. Old chat messages from Echo stay and still render (a retired bot).
//
// Everything removed is written to backups/echo-<db>-<stamp>.json first (backups/ is gitignored). DRY RUN by default.
// Run it on prod only AFTER the deletion has deployed — the old code would write Echo's documents again.
//
//   node scripts/delete-echo.mjs                        # local DB_NAME, dry run
//   node scripts/delete-echo.mjs --apply
//   DB_NAME=test node scripts/delete-echo.mjs --apply   # prod

import dns from 'node:dns'
import fs from 'node:fs'
import { getDb, getDbName, closeDb } from '../providers/mongodb.provider.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')
const WAITING = { source: 'echo', status: { $in: ['queued', 'in_research'] } }

const db = await getDb()
const name = getDbName()
const names = (await db.listCollections().toArray()).map(c => c.name)
const whole = names.filter(n => n.startsWith('echo_'))
const counts = {}
for (const c of whole) counts[c] = await db.collection(c).countDocuments()
counts.research_queue_waiting = names.includes('research_queue') ? await db.collection('research_queue').countDocuments(WAITING) : 0
const echoWaits = (doc) => Object.entries(doc.waiting ?? {}).filter(([, w]) => w?.kind === 'echo_map').map(([k]) => k)
const stale = names.includes('sessions') ? (await db.collection('sessions').find({ waiting: { $exists: true, $ne: {} } }, { projection: { waiting: 1 } }).toArray()).filter(d => echoWaits(d).length) : []
counts.sessions_echo_waiting = stale.length
console.log(`[${name}]`, JSON.stringify(counts))

if (APPLY) {
    const backup = { at: new Date().toISOString(), db: name, whole: {}, waiting: [] }
    for (const c of whole) backup.whole[c] = await db.collection(c).find({}).toArray()
    if (counts.research_queue_waiting) backup.waiting = await db.collection('research_queue').find(WAITING).toArray()
    backup.sessions = stale.map(d => ({ _id: d._id, waiting: Object.fromEntries(echoWaits(d).map(k => [k, d.waiting[k]])) }))
    fs.mkdirSync('backups', { recursive: true })
    const file = `backups/echo-${name}-${backup.at.replace(/[:.]/g, '-')}.json`
    fs.writeFileSync(file, JSON.stringify(backup))
    console.log('backup:', file)
    for (const c of whole) { await db.collection(c).drop(); console.log(`dropped ${c}`) }
    if (counts.research_queue_waiting) {
        const r = await db.collection('research_queue').updateMany(WAITING, { $set: { status: 'rejected', reason: 'read_deleted', updated_at: new Date().toISOString() } })
        console.log(`rejected ${r.modifiedCount} waiting Echo rows`)
    }
    for (const d of stale) await db.collection('sessions').updateOne({ _id: d._id }, { $unset: Object.fromEntries(echoWaits(d).map(k => [`waiting.${k}`, ''])) })
    if (stale.length) console.log(`cleared Echo status lines in ${stale.length} sessions`)
} else console.log('dry run — pass --apply to delete')
await closeDb()
