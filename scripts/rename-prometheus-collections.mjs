// His three collections into the network's namespace — 2026-12-04 (the QA/CR cycle on the company layer: on prod, a
// reader, `prometheus_queue` / `prometheus_trade_grades` / `prometheus_calibration` opened on prod's OWN database —
// sourceDb routes only `situation_*` to the source — so a name prod queued never ran, prod's grades card was empty and its
// runs were uncalibrated). The code now names them `situation_prometheus_*`; this renames what the database already holds.
//
// And his parts' wording (one-voice): `picked[].exposure` on his `pro:` parts said "the company Prometheus covers" and "a
// question of Prometheus's goes out to it" — which the company page showed and models read. Rewritten as the code now
// writes them.
//
// Run it on the database that RUNS the network (the laptop's axl_dev — prod reads it). Prod's own database holds none of
// these (the flag was never on there). DRY RUN by default; --apply to do it. A collection is copied, counted, and the old one
// dropped only when the counts match (the strict API has no rename); a target that already exists is left alone (reported).
//
//   node scripts/rename-prometheus-collections.mjs           # local DB_NAME, dry run
//   node scripts/rename-prometheus-collections.mjs --apply

import dns from 'node:dns'
import { getDb, getDbName, closeDb } from '../providers/mongodb.provider.js'
import { QUEUE } from '../services/prometheus/layer.js'
// The name it had then (prometheus/grading.GRADES is the one call table since one-source step 1).
const GRADES = 'situation_prometheus_trade_grades'
// The name it got then (one-source step 6 moved it on, 2026-12-07: scripts/migrate-one-calibration.mjs).
const CALIBRATION = 'situation_prometheus_calibration'
import { PARTS } from '../services/situation/companyNetDb.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')
const RENAMES = [['prometheus_queue', QUEUE], ['prometheus_trade_grades', GRADES], ['prometheus_calibration', CALIBRATION]]
const WORDS = [
    [/^the company Prometheus covers$/, () => 'the company the house covers'],
    [/^a side of (\S+): a question of Prometheus's goes out to it$/, (m) => `a side of ${m[1]} the house's analyst asks about`],
]

/** One exposure line in the code's words now, or null (already, or not his). Pure. */
export function newWords(text) {
    for (const [re, to] of WORDS) { const m = String(text ?? '').match(re); if (m) return to(m) }
    return null
}

const db = await getDb()
const name = getDbName()
const names = new Set((await db.listCollections().toArray()).map(c => c.name))
const plan = []
for (const [from, to] of RENAMES) {
    if (!names.has(from)) continue
    if (names.has(to)) { console.log(`[${name}] ${from}: ${to} exists already — left alone`); continue }
    plan.push({ from, to, docs: await db.collection(from).countDocuments() })
}
const parts = names.has(PARTS) ? await db.collection(PARTS).find({ 'picked.exposure': { $regex: 'Prometheus' } }, { projection: { _id: 1, key: 1, picked: 1 } }).toArray() : []
console.log(`[${name}]`, JSON.stringify({ renames: plan, parts_reworded: parts.map(p => p.key) }))

if (APPLY) {
    // Copied, counted, then the old dropped — the cluster's strict API has no renameCollection.
    for (const p of plan) {
        const docs = await db.collection(p.from).find({}).toArray()
        if (docs.length) await db.collection(p.to).insertMany(docs)
        const got = await db.collection(p.to).countDocuments()
        if (got !== docs.length) { console.log(`${p.from}: copied ${got} of ${docs.length} — the old is KEPT; look before running again`); continue }
        await db.collection(p.from).drop()
        console.log(`moved ${p.from} → ${p.to} (${docs.length} docs)`)
    }
    for (const p of parts) {
        const picked = p.picked.map(x => ({ ...x, exposure: newWords(x.exposure) ?? x.exposure }))
        await db.collection(PARTS).updateOne({ _id: p._id }, { $set: { picked } })
    }
    if (parts.length) console.log(`reworded ${parts.length} part(s)`)
} else console.log('dry run — --apply to do it')
await closeDb()
