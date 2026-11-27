// The week's company triage (situation-network-layers.md §8.5 5; step 4): one cheap model call over the flags' surprises
// (at most 20), kept on the week's flags. Run after scripts/situation-company-flags.mjs. About $0.50 a week.
//   node scripts/situation-company-triage.mjs [--week 2026-11-23] [--force]
import 'dotenv/config'
import { getDbName, closeDb } from '../providers/mongodb.provider.js'
import { triageWeek } from '../services/situation/companyTriage.js'

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback }
console.log(`database: ${getDbName()}`)
const r = await triageWeek({ week: arg('week', null), force: process.argv.includes('--force') })
if (!r.ok) console.log(`not triaged: ${r.reason}`)
else {
    console.log(`${r.already ? 'already triaged' : 'triaged'}: ${r.read} read${r.cut ? `, ${r.cut} cut by the cap` : ''}, ${r.passed} passed · ${r.model ?? 'no call'} · $${(r.cost_usd ?? 0).toFixed(3)}`)
    for (const v of r.verdicts) console.log(`  ${v.pass ? 'PASS' : '  - '} ${v.beyond ? 'beyond' : '      '} ${v.kind.padEnd(14)} ${v.symbol.padEnd(6)} ${v.why}`)
    if (r.gaps?.length) console.log(`gaps (${r.gaps.length}): ${r.gaps.join('; ')}`)
}
await closeDb()
process.exit(0)
