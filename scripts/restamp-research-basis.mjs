// THE RE-STAMP (docs/design/prometheus-company-layer.md §11 step 4; Roy, 2026-12-05: "a, main horizon"). Every OPEN
// position (an entity in a long or short status) whose research basis is not the house analyst's — stamped on the old
// coverage, or never stamped — gets one stamp from his live trade's main horizon; the old stamp is kept beside it as
// `research_basis_prev`. A position on a name he has no trade on yet is left (run again after the seeding).
//
//   node scripts/restamp-research-basis.mjs                  # dry run on this process's database: what would change
//   node scripts/restamp-research-basis.mjs --db test        # dry run on prod's
//   node scripts/restamp-research-basis.mjs [--db test] --apply
//
// His trades are read from the network's database (situation_trades — prod reads dev's), the positions from --db.
import dns from 'dns'
import 'dotenv/config'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const i = args.indexOf('--db')
const DB = i >= 0 ? args[i + 1] : null

const { getDb, getDbName, getSiblingDb, closeDb } = await import('../providers/mongodb.provider.js')
const { ENTITIES } = await import('../services/entity/entityCollection.js')
const { liveTrade } = await import('../services/prometheus/store.js')
const { restampOf } = await import('../services/prometheus/positions.js')

const db = DB && DB !== getDbName() ? await getSiblingDb(DB) : await getDb()
const name = DB ?? getDbName()
const open = await db.collection(ENTITIES).find({ status: { $in: ['long', 'short'] } },
    { projection: { id: 1, kind: 1, asset: 1, userId: 1, status: 1, research_basis: 1, portfolioId: 1 } }).toArray()
const at = new Date().toISOString()
let changed = 0, his = 0, uncovered = []
for (const e of open) {
    const sym = String(e.asset ?? '').toUpperCase()
    if (e.research_basis?.source === 'prometheus') { his++; continue }
    const t = await liveTrade(sym).catch(() => null)
    const set = restampOf(e, t, at)
    if (!set) { uncovered.push(sym); continue }
    changed++
    const was = e.research_basis?.coveragePt ?? null
    console.log(`${e.kind ?? '?'} ${sym} (…${String(e.userId).slice(-4)}): ${was === null ? 'no stamp' : `old PT ${was}`} → his PT ${set.research_basis.coveragePt} (to ${set.research_basis.ends_on})`)
    if (APPLY) await db.collection(ENTITIES).updateOne({ _id: e._id }, { $set: set })
}
console.log(`[${name}] open positions ${open.length} · already his ${his} · ${APPLY ? 're-stamped' : 'to re-stamp'} ${changed} · no trade of his yet: ${[...new Set(uncovered)].join(' ') || 'none'}`)
if (!APPLY) console.log('dry run — --apply to write')
await closeDb()
