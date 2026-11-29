// Delete what the Hotlist left in Mongo — 2026-11-29 (Roy: "all we need from there now is coverages, and event driven";
// "delete engines too", code and data). The code is gone from both repos (docs/design/forecast-view.md §8c); this removes
// the documents nothing reads any more:
//
//   • hotlist_boards, hotlist_outcomes, hotlist_day_boards, hotlist_backtest — the boards, their outcome log, the replay
//   • catalyst_reads                       — Prometheus's catalyst / run-up reads (the mode is deleted everywhere)
//   • research_queue rows with context.hotlist still waiting — rejected `read_deleted` (a run skips them anyway, but
//     they would sit in the admin's queue)
//
// KEPT: daily_screener_stats and daily_screener_runs — the nightly stats pass and its claim ledger (the house's lists
// price from them; the timing read charts from them).
//
// Everything removed is written to backups/hotlist-<db>-<stamp>.json first (backups/ is gitignored). DRY RUN by default.
// Run it on prod only AFTER the deletion has deployed — the old code would write boards again.
//
//   node scripts/delete-hotlist.mjs                        # local DB_NAME, dry run
//   node scripts/delete-hotlist.mjs --apply
//   DB_NAME=test node scripts/delete-hotlist.mjs --apply   # prod

import dns from 'node:dns'
import fs from 'node:fs'
import { getDb, getDbName, closeDb } from '../providers/mongodb.provider.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')
const WHOLE = ['hotlist_boards', 'hotlist_outcomes', 'hotlist_day_boards', 'hotlist_backtest', 'catalyst_reads']
const WAITING = { 'context.hotlist': true, status: { $in: ['queued', 'in_research'] } }

const db = await getDb()
const name = getDbName()
const have = new Set((await db.listCollections().toArray()).map(c => c.name))
const counts = {}
for (const c of WHOLE) counts[c] = have.has(c) ? await db.collection(c).countDocuments() : 'absent'
counts.research_queue_waiting = have.has('research_queue') ? await db.collection('research_queue').countDocuments(WAITING) : 0
console.log(`[${name}]`, JSON.stringify(counts))

if (APPLY) {
    const backup = { at: new Date().toISOString(), db: name, whole: {}, waiting: [] }
    for (const c of WHOLE) if (have.has(c)) backup.whole[c] = await db.collection(c).find({}).toArray()
    if (counts.research_queue_waiting) backup.waiting = await db.collection('research_queue').find(WAITING).toArray()
    fs.mkdirSync('backups', { recursive: true })
    const file = `backups/hotlist-${name}-${backup.at.replace(/[:.]/g, '-')}.json`
    fs.writeFileSync(file, JSON.stringify(backup))
    console.log('backup:', file)
    for (const c of WHOLE) if (have.has(c)) { await db.collection(c).drop(); console.log(`dropped ${c}`) }
    if (counts.research_queue_waiting) {
        const r = await db.collection('research_queue').updateMany(WAITING, { $set: { status: 'rejected', reason: 'read_deleted', updated_at: new Date().toISOString() } })
        console.log(`rejected ${r.modifiedCount} waiting catalyst rows`)
    }
} else console.log('dry run — pass --apply to delete')
await closeDb()
