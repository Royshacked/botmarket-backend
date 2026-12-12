// THE WEEK on dev (services/network/week.js; network-architecture.md §9): steps 1–6 layer by layer, then the pass and the
// score. PAID: news searches and model calls for every entity named. Dry by default: `--apply` writes.
//
//   node scripts/network-week.mjs --codes macro,S_10 [--week ...] [--redo] [--apply]
//   node scripts/network-week.mjs --score [--week ...] [--apply]       steps 7–8 alone (code, free)
//   node scripts/network-week.mjs --show CODE [--week ...]              its score: the chances at each size, the call, why
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { read } from '../services/network/store.js'
import { runWeek } from '../services/network/week.js'
import { scoreWeek } from '../services/network/score.js'

const args = process.argv.slice(2), apply = args.includes('--apply')
const arg = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] ?? null }
const week = arg('--week') ?? (await read('state', {})).map(s => s.week).sort().at(-1)
const pct = (x) => `${Math.round(x * 100)}%`

if (arg('--show')) {
    const code = arg('--show'), s = (await read('state', { entity: code, week }))[0], events = new Map((await read('question', {})).map(q => [q.event, q.text]))
    if (!s?.scored) { console.log(`${code}: no score for ${week}`); process.exit(0) }
    for (const w of ['near', 'far']) {
        const x = s.scored[w]
        console.log(`\n${w.toUpperCase()}: call ${x.call ? `${x.call.side} ${x.call.size}` : 'flat'} · expected ${x.expected}`)
        console.log(`  win  ${x.win.map(pct).join(' / ')}   (small / medium / large)`)
        console.log(`  lose ${x.lose.map(pct).join(' / ')}`)
        for (const e of x.events) console.log(`  ${e.v > 0 ? '+' : ''}${e.v}  ${(events.get(e.event) ?? e.event).slice(0, 120)}`)
    }
    process.exit(0)
}
if (args.includes('--score')) { console.log(JSON.stringify({ week, ...(await scoreWeek(week, { apply })), applied: apply }, null, 1)); process.exit(0) }
const codes = arg('--codes')?.split(',')
if (!codes?.length) { console.error('name the entities: --codes a,b (or --score, or --show CODE)'); process.exit(1) }
const r = await runWeek(week, { codes, redo: args.includes('--redo'), apply })
console.log(JSON.stringify({ week, ...r, cost_usd: +r.cost_usd.toFixed(3), applied: apply }, null, 1))
process.exit(0)
