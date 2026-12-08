// THE ODDS RULE on the trades already live (Roy, 2026-12-08, on QUBT): a BUY needs its paths up likelier than its paths
// down, a SELL the reverse — else HOLD. New trades get it from horizonNumbers; this restates the live ones once, as a code
// version (`rule_changed`), nothing re-priced. Idempotent: a trade the rule leaves alone is not touched.
//
//   node scripts/apply-odds-rule.mjs           # dry run: what would change
//   node scripts/apply-odds-rule.mjs --apply   # save the new versions
//
// Writes the network's DB (dev's; prod reads it) — run on dev only.

import dns from 'node:dns'
import 'dotenv/config'
import { liveTrades, saveTrade } from '../services/prometheus/store.js'
import { ruleRevision } from '../services/prometheus/pricing.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const apply = process.argv.includes('--apply')
const now = new Date().toISOString()
let changed = 0, failed = 0
for (const t of await liveTrades()) {
    const r = ruleRevision(t, now)
    if (!r) continue
    changed++
    console.log(`${t.symbol}: ${r.trigger.detail.split(' — ')[1]}${r.has_trade ? '' : ' · no trade left'}`)
    if (!apply) continue
    const s = await saveTrade(r)
    if (s?.ok === false) { failed++; console.log(`  NOT SAVED: ${s.reason}`) }
}
console.log(`${apply ? 'applied' : 'dry run'}: ${changed} trades${failed ? `, ${failed} failed` : ''}`)
process.exit(failed ? 1 : 0)
