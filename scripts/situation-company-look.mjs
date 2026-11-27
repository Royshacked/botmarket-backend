// The cheap weekly look at every company (situation-network-layers.md §8.3, §8.5), in pieces until every company is
// fresh this week or the time budget is spent. The first run on a database is the BACKFILL (5 years of 8-Ks a company,
// ~1 s a company, ~50 minutes in all); a run later in the week picks up where it stopped. Code only, no model cost.
//   node scripts/situation-company-look.mjs [--minutes 5] [--piece 100] [--symbols AAPL,MSFT]
import 'dotenv/config'
import { getDbName, closeDb } from '../providers/mongodb.provider.js'
import { lookPiece } from '../services/situation/companyLook.js'

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback }
const minutes = Number(arg('minutes', 5)), piece = Number(arg('piece', 100)), symbols = arg('symbols', null)?.split(',') ?? null
console.log(`database: ${getDbName()} · budget ${minutes} min · pieces of ${piece}`)
const until = Date.now() + minutes * 60_000
let total = 0, failed = 0, r
do {
    r = await lookPiece({ limit: piece, symbols })
    total += r.looked; failed += r.failed
    console.log(`looked ${r.looked} (${r.failed} failed) · ${r.left} left of ${r.universe}`)
} while (!symbols && r.left > 0 && r.looked > 0 && Date.now() < until)
console.log(`done: ${total} looked, ${failed} failed${r.left ? `, ${r.left} still to look at this week (run again)` : ', every company fresh this week'}`)
await closeDb()
process.exit(0)
