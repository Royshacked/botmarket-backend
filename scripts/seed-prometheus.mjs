// SEED THE COMPANY LAYER (docs/design/prometheus-company-layer.md §11, step 1 — Roy, 2026-12-05: "lets cover the network
// names … portfolio names — lets insert them to network"). One run of his for every name that should be covered and has
// no live trade of his:
//   - the network's names: every company in an open company part (readHead().companies);
//   - the portfolio names: open portfolio holdings, trade ideas and setups (`entities`), open paper positions, open trades — on THIS
//     database and on prod's (`--prod-db`, default `test`), stocks only. His run puts them in the network (§4).
// Each run is LIVE (his model, his tools, real money): his questions are written into the network and his trade saved —
// the network prod reads. Run it on the database that runs the network (the laptop's axl_dev).
//
//   node scripts/seed-prometheus.mjs                 # dry run: the list, what each costs roughly, nothing run
//   node scripts/seed-prometheus.mjs --apply [--max-usd 4] [--only network|portfolio] [--prod-db test]
//
// Resumable: a name with a live trade is skipped, so a stopped run picks up where it was. Stops at --max-usd spent (this
// run's own runs). One at a time (a run takes about a minute).
import dns from 'dns'
import 'dotenv/config'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt }
const APPLY = args.includes('--apply')
const MAX_USD = Number(opt('--max-usd', '4'))
const ONLY = opt('--only', null)
const PROD_DB = opt('--prod-db', 'test')

const { getDb, getDbName, getSiblingDb, closeDb } = await import('../providers/mongodb.provider.js')
const { readHead } = await import('../services/situation/networkView.js')
const { liveTrades } = await import('../services/prometheus/store.js')

/** A stock symbol (no FX pair, crypto, index or future): letters, an optional class suffix. Pure. */
export const isStock = (s) => /^[A-Z]{1,5}([.-][A-Z])?$/.test(String(s ?? ''))
const CLOSED = /closed|cancel|delet|archiv|expired|stopped|rejected|dismiss|failed|invalid|retired/i

/** The names a database holds in portfolios and positions → Set of symbols. */
async function portfolioNames(db) {
    const out = new Set()
    const add = (s, cls) => { const u = String(s ?? '').toUpperCase().trim(); if (isStock(u) && (!cls || /stock|equit|share/i.test(cls))) out.add(u) }
    const read = (c, q, p) => db.collection(c).find(q, { projection: { _id: 0, ...p } }).toArray().catch(() => [])
    // `entities` — the execution tier's own collection (holdings, ideas, setups); `ideas` is the pre-cutover copy nothing
    // reads (entityCollection.LEGACY_IDEAS — the first seed read it and missed AZN, SYK, DHR…, 2026-12-05).
    for (const d of await read('entities', {}, { asset: 1, symbol: 1, status: 1, asset_class: 1 })) if (!CLOSED.test(String(d.status ?? ''))) add(d.asset ?? d.symbol, d.asset_class)
    for (const d of await read('paperPositions', { status: 'open' }, { symbol: 1 })) add(d.symbol)
    for (const d of await read('trades', { status: 'open' }, { symbol: 1, asset_class: 1 })) add(d.symbol, d.asset_class)
    return out
}

const db = await getDb()
const head = await readHead(undefined, { fresh: true })
if (!head) { console.log('no network run — nothing to seed'); process.exit(1) }
const held = new Set((await liveTrades()).map(t => t.symbol))
const network = [...head.companies.keys()]
const mine = await portfolioNames(db)
let prod = new Set()
if (PROD_DB && PROD_DB !== getDbName()) prod = await portfolioNames(await getSiblingDb(PROD_DB)).catch(err => { console.log(`prod (${PROD_DB}) not read: ${err.message}`); return new Set() })
// Companies only: a fund (an ETF — SPY, GLD, XLU…) is a basket, not a company of his (the listing's own flag, FMP).
const { getListingFacts } = await import('../providers/fmp.provider.js')
const funds = []
const portfolio = []
for (const s of [...new Set([...mine, ...prod])].filter(x => !network.includes(x))) {
    const f = await getListingFacts(s).catch(() => null)
    if (f?.fund) funds.push(s); else portfolio.push(s)
}

const plan = [
    ...(ONLY === 'portfolio' ? [] : network.map(s => ({ symbol: s, why: 'network' }))),
    ...(ONLY === 'network' ? [] : portfolio.map(s => ({ symbol: s, why: 'portfolio' }))),
].filter(n => !held.has(n.symbol))

console.log(`[${getDbName()}] network run ${head.run_id} (${head.as_of})`)
console.log(`network companies ${network.length} · portfolio names ${portfolio.length} (here ${mine.size}, ${PROD_DB} ${prod.size}) · his live trades ${held.size}`)
if (funds.length) console.log(`funds left out (not companies): ${funds.join(' ')}`)
console.log(`to run: ${plan.length} — ~$${(plan.length * 0.015).toFixed(2)} at ~1.5¢ a run; this call stops at $${MAX_USD}`)
console.log(plan.map(n => `${n.symbol}${n.why === 'portfolio' ? '*' : ''}`).join(' '), '\n(* = a portfolio name)')

if (!APPLY) { console.log('dry run — --apply to run them'); await closeDb(); process.exit(0) }

const { runTrade } = await import('../services/prometheus/run.js')
let spent = 0, ok = 0, failed = 0
for (const n of plan) {
    if (spent >= MAX_USD) { console.log(`stopped at $${spent.toFixed(3)} (--max-usd ${MAX_USD}); run again to go on`); break }
    const context = n.why === 'network'
        ? 'The network holds this company (one of its company parts): the house covers it from today.'
        : 'A user holds this company in a portfolio or a position: the house covers it from today.'
    const r = await runTrade(n.symbol, { trigger: { kind: 'switch' }, context }).catch(err => ({ ok: false, reason: err.message }))
    spent += Number(r.cost_usd ?? 0)
    if (r.ok) ok++; else failed++
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${n.symbol}${n.why === 'portfolio' ? '*' : ''} $${Number(r.cost_usd ?? 0).toFixed(3)}${r.ok ? '' : ` — ${r.reason}`}  (total $${spent.toFixed(3)})`)
}
console.log(`done: ${ok} ok, ${failed} failed, $${spent.toFixed(3)}`)
await closeDb()
