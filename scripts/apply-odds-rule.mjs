// THE HOUSE'S RULE on the trades already live (Roy, 2026-12-08; absolute-odds.md §6): a BUY needs its paths up at 60%+,
// likelier than down and 10 points above the network's S&P rise in the window; a SELL the mirror — else HOLD (and a HOLD
// that passes becomes one). New trades get it from horizonNumbers; this restates the live ones once, as a code version
// (`rule_changed`), on today's price — nothing re-priced. Idempotent: a trade the rule leaves alone is not touched.
//
//   node scripts/apply-odds-rule.mjs           # dry run: what would change
//   node scripts/apply-odds-rule.mjs --apply   # save the new versions
//
// Writes the network's DB (dev's; prod reads it) — run on dev only.

import dns from 'node:dns'
import 'dotenv/config'
import { liveTrades, saveTrade } from '../services/prometheus/store.js'
import { ruleRevision } from '../services/prometheus/pricing.js'
import { readHead } from '../services/situation/networkView.js'
import { marketOf } from '../services/prometheus/state.js'
import { getNumericQuote } from '../providers/yahoofinance.provider.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const apply = process.argv.includes('--apply')
const now = new Date().toISOString()
let changed = 0, failed = 0
const market = marketOf(await readHead(undefined, { fresh: true }))
if (!market) { console.log('no network S&P read — nothing judged'); process.exit(1) }
console.log(`the network's S&P: near rise ${Math.round(market.near.p_win * 100)}% / fall ${Math.round(market.near.p_lose * 100)}% · far ${Math.round(market.far.p_win * 100)}% / ${Math.round(market.far.p_lose * 100)}%`)
let unpriced = 0
for (const t of await liveTrades()) {
    const price = await getNumericQuote(t.symbol).then(q => q?.price ?? null).catch(() => null)
    if (!(price > 0)) { unpriced++; console.log(`${t.symbol}: no price today — not judged`); continue }
    const r = ruleRevision(t, now, { market, price })
    if (!r) continue
    changed++
    console.log(`${t.symbol}: ${r.trigger.detail.split(' — ')[1]}${r.has_trade ? '' : ' · no trade left'}`)
    if (!apply) continue
    const s = await saveTrade(r)
    if (s?.ok === false) { failed++; console.log(`  NOT SAVED: ${s.reason}`) }
}
console.log(`${apply ? 'applied' : 'dry run'}: ${changed} trades${failed ? `, ${failed} failed` : ''}${unpriced ? `, ${unpriced} unpriced` : ''}`)
process.exit(failed ? 1 : 0)
