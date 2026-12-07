// ONE CALIBRATION STEP (docs/design/one-source.md §2.2; build step 6, 2026-12-07): Prometheus's correction document
// (situation_prometheus_calibration, `_id: 'questions'`) → the one store, one document a writer (situation_calibration,
// `_id: 'prometheus'`). The fit itself is rebuilt from his graded rows at his next grading pass; what is carried is Roy's
// `off` (a correction he stopped stays stopped) and the fit as it stood (`prev` of the next). Run it on the database
// that RUNS the network (the laptop's axl_dev — prod reads it). DRY RUN by default; --apply to write and drop the old.
//
//   node scripts/migrate-one-calibration.mjs            # dry run
//   node scripts/migrate-one-calibration.mjs --apply

import dns from 'node:dns'
import { getDb, getDbName, closeDb } from '../providers/mongodb.provider.js'
import { COLLECTION } from '../services/situation/calibration.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')
const OLD = 'situation_prometheus_calibration'

const db = await getDb()
console.log(`database ${getDbName?.() ?? '?'} — ${APPLY ? 'APPLY' : 'dry run'}`)
const old = await db.collection(OLD).findOne({ _id: 'questions' })
const now = await db.collection(COLLECTION).findOne({ _id: 'prometheus' })
if (!old) console.log(`${OLD}: nothing there`)
else {
    const { _id, ...doc } = old
    console.log(`${OLD}: applies ${doc.applies}, questions ${doc.questions ?? 0}, off ${Boolean(doc.off)}; ${COLLECTION}/prometheus ${now ? 'exists' : 'missing'}`)
    if (APPLY) {
        // An existing new document wins (a refit already ran on the new code) — but Roy's `off` is carried either way.
        if (!now) await db.collection(COLLECTION).insertOne({ _id: 'prometheus', writer: 'prometheus', ...doc })
        else if (doc.off) await db.collection(COLLECTION).updateOne({ _id: 'prometheus' }, { $set: { off: true } })
        await db.collection(OLD).drop()
        console.log(`carried; ${OLD} dropped`)
    }
}
await closeDb()
process.exit(0)
