// Delete what the old coverage left in Mongo — docs/design/prometheus-company-layer.md §11 step 7 (Roy, 2026-12-05: "the
// old monitor and coverages die"; back up, then delete — every old coverage, none kept). What goes and what stays is
// services/migrations/oldCoverage.migration.js: the `coverage`, `coverage_tombstones`, `coverage_sync*` and `research_queue` collections
// dropped, `agent_contexts` of kind `coverage` deleted, the retired analyst cleared out of `sessions`.
//
// Everything removed is written to backups/old-coverage-<db>-<stamp>.json first (backups/ is gitignored). DRY RUN by
// default: it prints the counts. Run it — on dev AND prod — only AFTER §11 step 6 has deployed: prod's old code syncs its
// coverage with dev's both ways every day (coverageSync), so a dev book emptied before the deploy is refilled from prod's.
//
//   node scripts/delete-old-coverage.mjs                        # local DB_NAME, dry run
//   node scripts/delete-old-coverage.mjs --apply
//   DB_NAME=test node scripts/delete-old-coverage.mjs           # prod's counts (show Roy before --apply)

import dns from 'node:dns'
import fs from 'node:fs'
import { getDb, getDbName, closeDb } from '../providers/mongodb.provider.js'
import { DROP, CONTEXTS, SESSION_FILTER, sessionPatch } from '../services/migrations/oldCoverage.migration.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')

const db = await getDb()
const name = getDbName()
const names = new Set((await db.listCollections().toArray()).map(c => c.name))
const drop = DROP.filter(c => names.has(c))
const counts = {}
for (const c of drop) counts[c] = await db.collection(c).countDocuments()
counts.agent_contexts_coverage = names.has('agent_contexts') ? await db.collection('agent_contexts').countDocuments(CONTEXTS) : 0
const sessions = names.has('sessions') ? await db.collection('sessions').find(SESSION_FILTER).toArray() : []
const patches = sessions.map(d => ({ _id: d._id, ...sessionPatch(d) })).filter(p => p.update)
counts.sessions = patches.length
counts.sessions_floor_analyst = patches.filter(p => p.backup.floor).length
console.log(`[${name}]`, JSON.stringify(counts))

if (APPLY) {
    const backup = { at: new Date().toISOString(), db: name, collections: {}, agent_contexts: [], sessions: [] }
    for (const c of drop) backup.collections[c] = await db.collection(c).find({}).toArray()
    if (counts.agent_contexts_coverage) backup.agent_contexts = await db.collection('agent_contexts').find(CONTEXTS).toArray()
    backup.sessions = patches.map(p => ({ _id: p._id, removed: p.backup }))
    fs.mkdirSync('backups', { recursive: true })
    const file = `backups/old-coverage-${name}-${backup.at.replace(/[:.]/g, '-')}.json`
    fs.writeFileSync(file, JSON.stringify(backup))
    // The backup is read back before anything is removed: a short write deletes nothing.
    const back = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const c of drop) if (back.collections[c]?.length !== counts[c]) throw new Error(`backup of ${c}: ${back.collections[c]?.length} of ${counts[c]} — nothing deleted`)
    console.log('backup:', file, `(${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`)
    for (const c of drop) { await db.collection(c).drop(); console.log(`dropped ${c}`) }
    if (counts.agent_contexts_coverage) console.log(`deleted ${(await db.collection('agent_contexts').deleteMany(CONTEXTS)).deletedCount} coverage contexts`)
    for (const p of patches) await db.collection('sessions').updateOne({ _id: p._id }, p.update)
    if (patches.length) console.log(`cleared the analyst out of ${patches.length} sessions`)
} else console.log('dry run — pass --apply to delete')
await closeDb()
