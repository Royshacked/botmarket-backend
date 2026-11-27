// The week's company flags (situation-network-layers.md §8.5 3–5) from the cheap look's documents: flagged from below,
// the big events, the surprises for the triage. Code only (a few EDGAR reads for the 4.01 and 1.01 filings), no model.
// Run after the week's look (scripts/situation-company-look.mjs) is done.
//   node scripts/situation-company-flags.mjs [--as-of 2026-11-27]
import 'dotenv/config'
import { getDbName, closeDb } from '../providers/mongodb.provider.js'
import { flagWeek, signalName } from '../services/situation/companyFlags.js'
import { latestRun, readRun } from '../services/situation/store.js'

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback }
console.log(`database: ${getDbName()}`)
const r = await flagWeek({ asOf: arg('as-of', null) })
if (!r.ok) { console.log(`waiting: ${r.waiting}`); await closeDb(); process.exit(0) }
const run = await latestRun().catch(() => null)
const names = new Map(((run && (await readRun(run.run_id))?.industries) ?? []).map(i => [`${i.level}:${i.code}`, i.name]))
const basket = (b) => names.get(b) ?? b
const pct = (x) => `${(x * 100).toFixed(0)}%`
console.log(`week of ${r.week}: ${r.looked} of ${r.universe} looked at, ${r.read} liquid read`)
console.log(`\nFLAGGED FROM BELOW (${r.from_below.length}):`)
for (const f of r.from_below) console.log(`  ${basket(f.basket)}: ${f.signals.map(s => `${signalName(s.signal)} ${s.showing.length}/${s.on_file} (${pct(s.share)}, line ${pct(s.p95)}) [${s.showing.slice(0, 6).join(' ')}]`).join(' · ')}`)
console.log(`\nBIG EVENTS (${r.big.length}):`)
for (const e of r.big) console.log(`  ${e.kind.padEnd(16)} ${e.symbol.padEnd(6)} ${e.day} ${e.why} — ${basket(e.basket)}`)
console.log(`\nSURPRISING, for the triage (${r.surprising.length}):`)
for (const s of r.surprising) console.log(`  ${s.kind.padEnd(14)} ${s.symbol.padEnd(6)} ${s.day} ${s.why} — ${basket(s.basket)}`)
if (r.gaps.length) console.log(`\ngaps (${r.gaps.length}): ${r.gaps.join('; ')}`)
await closeDb()
process.exit(0)
