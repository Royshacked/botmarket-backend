// ALIGN THE COVERAGE BOOKS of dev (axl_dev) and prod (test) by hand — the same sync prod runs once a day
// (services/coverageSync.service.js: the later research wins per symbol, its calls with it; a delete remembered wins
// over older versions). The first run, 2026-11-29, aligned both books at 549 (Roy: "can we align covered names" → B).
//
// The documents replaced or deleted are logged on prod (`coverage_sync_log`). DRY RUN by default.
//
//   node scripts/align-coverage.mjs            # counts only
//   node scripts/align-coverage.mjs --apply

import dns from 'node:dns'
import { getDb, getSiblingDb, closeDb } from '../providers/mongodb.provider.js'
import { syncBooks } from '../services/coverageSync.service.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')

await getDb()
const dbs = { axl_dev: await getSiblingDb('axl_dev'), test: await getSiblingDb('test') }
const out = await syncBooks(dbs, { log: dbs.test, dry: !APPLY })
for (const [n, o] of Object.entries(out)) console.log(`[${n}] to put ${o.put} (replacing ${o.replaced}) · to delete ${o.dropped}${APPLY ? ` · calls brought over ${o.calls} · older open calls superseded ${o.superseded}` : ''}`)
if (!APPLY) console.log('dry run — pass --apply to write')
await closeDb()
