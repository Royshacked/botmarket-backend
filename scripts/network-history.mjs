// THE MEMORY, BUILT (docs/design/network-architecture.md §9c): what happened to the network's entities, saved to
// `network_history` (apart from the live network; each entity's memory replaced, not added to).
//   node scripts/network-history.mjs --codes macro,S_10,C_NVDA [--code-only] [--apply] [--today 2026-12-15]
//   node scripts/network-history.mjs --all [--companies DIS,NVDA,...] [--apply]
//   --all        every active entity above companies, plus the companies named by --companies (symbols)
//   --code-only  no model: earnings and the event study only (free)
//   --apply      save; without it nothing is written
// The price lines (a group's member line) and the ratios with the S&P are read ONCE (moves.js): one measure for the network
// and the memory.
import dns from 'node:dns'
dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { read } from '../services/network/store.js'
import { readLines, readMoves } from '../services/network/moves.js'
import { buildHistory, YEARS, EARNINGS_YEARS, _setIO } from '../services/network/history.js'

const arg = (k) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : null }
const apply = process.argv.includes('--apply'), events = !process.argv.includes('--code-only')
const today = arg('--today') ?? new Date().toISOString().slice(0, 10)
const CONCURRENCY = Number(arg('--concurrency') ?? 5)

const entities = await read('entity', { active_until: null }), byCode = new Map(entities.map(e => [e.code, e]))
let codes
if (process.argv.includes('--all')) {
    const companies = String(arg('--companies') ?? '').split(/[,\s]+/).filter(Boolean).map(s => `C_${s.toUpperCase()}`).filter(c => byCode.has(c))
    codes = [...entities.filter(e => e.kind !== 'company').map(e => e.code), ...companies]
} else codes = String(arg('--codes') ?? '').split(',').map(s => s.trim()).filter(Boolean)
if (!codes.length) { console.log('give --codes or --all'); process.exit(1) }

// Lines and ratios, once.
const { lines } = await readLines()
const moves = await readMoves()
const ratioOf = (code) => moves.get(code)?.moves?.find(m => m.with === 'M_SPY')?.ratio ?? null
const { getTickerAggregates } = await import('../providers/candles.provider.js')
const now = Date.parse(`${today}T00:00:00Z`)
const spyBars = await getTickerAggregates('SPY', { timeSpan: 'day', multiplier: 1, from: now - (Math.max(YEARS, EARNINGS_YEARS) * 365 + 20) * 864e5, to: now + 864e5 })
const { lineOf } = await import('../services/network/history.js')
const market = lineOf(spyBars)
console.log(`${codes.length} entities · market line ${market.dates.length} days (${market.dates[0]} → ${market.dates.at(-1)}) · ${apply ? 'SAVING' : 'nothing saved'}`)

const results = []
let total = 0, done = 0
const queue = [...codes]
async function worker() {
    while (queue.length) {
        const code = queue.shift(), e = byCode.get(code)
        if (!e) { console.log(`${code}: no such entity`); continue }
        const r = await buildHistory(e, { today, events, apply, line: lines.get(code) ?? null, market, beta: ratioOf(code) })
        total += r.cost_usd; done++
        results.push({ e, r })
        const priced = r.events.filter(x => x.abnormal).length
        console.log(`[${done}/${codes.length}] ${e.name} (${code}, ${e.kind}) — ${r.events.length} events (${priced} priced), ${r.searches} searches, $${r.cost_usd.toFixed(3)}${r.gaps.length ? ` · gaps ${r.gaps.length}` : ''} · total $${total.toFixed(2)}`)
    }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker))

const by = {}
for (const { e, r } of results) { const k = (by[e.kind] ??= { n: 0, events: 0, priced: 0, cost: 0, empty: 0 }); k.n++; k.events += r.events.length; k.priced += r.events.filter(x => x.abnormal).length; k.cost += r.cost_usd; if (!r.events.length) k.empty++ }
console.log('\nBY KIND')
for (const [k, v] of Object.entries(by)) console.log(`  ${k.padEnd(9)} ${v.n} entities · ${v.events} events (${v.priced} priced) · ${v.empty} with none · $${v.cost.toFixed(2)}`)
console.log(`\nTOTAL $${total.toFixed(2)} for ${results.length} entities${apply ? ' (saved)' : ' (nothing saved)'}`)
process.exit(0)
