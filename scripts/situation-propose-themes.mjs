// Propose themes by web search (situation-network-layers.md §8.4): each is saved as PROPOSED, never live — Roy confirms
// (POST /api/situation/themes/:code/confirm). Paid: one web-search call a theme.
//   node scripts/situation-propose-themes.mjs "Grid equipment" "Quantum" ...
import 'dotenv/config'
import { getDbName, closeDb } from '../providers/mongodb.provider.js'
import { proposeTheme } from '../services/situation/themes.js'

const names = process.argv.slice(2)
if (!names.length) { console.error('name at least one theme'); process.exit(1) }
console.log(`database: ${getDbName()}`)
let total = 0
for (const name of names) {
    const r = await proposeTheme({ name, named_by: 'roy' })
    total += r.cost_usd ?? 0
    if (!r.ok) { console.log(`✖ ${name}: ${r.reason}`); continue }
    console.log(`\n${r.theme.code} ${r.theme.name} — $${(r.cost_usd ?? 0).toFixed(2)}${r.dropped.length ? ` (not listed, dropped: ${r.dropped.join(', ')})` : ''}`)
    console.log(`  ${r.theme.description}`)
    console.log(`  members: ${r.theme.members.map(m => m.symbol).join(', ')}`)
    for (const e of r.theme.evidence) console.log(`  ${e.date} ${e.text}`)
}
console.log(`\ntotal $${total.toFixed(2)}`)
await closeDb()
