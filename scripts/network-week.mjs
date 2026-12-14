// THE WEEK on dev (services/network/week.js; network-architecture.md §9): steps 1–6 layer by layer, then the pass and the
// score. PAID: news searches and model calls for every entity named. Dry by default: `--apply` writes.
//
//   node scripts/network-week.mjs --codes macro,S_10 [--week ...] [--redo] [--apply]
//   node scripts/network-week.mjs --score [--week ...] [--apply]       steps 7–8 alone (code, free)
//   node scripts/network-week.mjs --show CODE [--week ...]              its score: the chances at each size, the call, why
//   node scripts/network-week.mjs --find [--areas themes,possibilities] [--week ...] [--apply]   the finder alone (PAID)
//   node scripts/network-week.mjs --story [--codes ...] [--week ...] [--apply]   the weekly stories alone (PAID)
//   node scripts/network-week.mjs --grade                               grade what has come due (code, free; writes)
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
    // Its timeline read at a few dates (any date can be read: score.readingAt), then the events that move it most.
    const at = [1, 3, 6, 12, 24].map(m => m - 1).filter(i => i < s.scored.months.length)
    if (!at.includes(s.scored.months.length - 1)) at.push(s.scored.months.length - 1)
    console.log(`\n${code}: a timeline of ${s.scored.months.length} months`)
    for (const i of at) {
        const x = s.scored.months[i]
        console.log(`  by ${x.by}: call ${x.call ? `${x.call.side} ${x.call.size}` : 'flat'} · win ${x.win.map(pct).join(' / ')} · lose ${x.lose.map(pct).join(' / ')} · expected ${x.expected}`)
    }
    console.log('  (win and lose at small / medium / large)\nWHAT MOVES IT:')
    for (const e of s.scored.events) console.log(`  ${e.v > 0 ? '+' : ''}${e.v}  ${(events.get(e.event) ?? e.event).slice(0, 120)}`)
    process.exit(0)
}
if (args.includes('--find')) { const { findWeek } = await import('../services/network/finder.js'); const areas = arg('--areas')?.split(','); console.log(JSON.stringify({ week, ...(await findWeek(week, { apply, ...(areas ? { areas } : {}) })), applied: apply }, null, 1)); process.exit(0) }
if (args.includes('--story')) { const { storyWeek } = await import('../services/network/stories.js'); const codes = arg('--codes')?.split(','); console.log(JSON.stringify({ week, ...(await storyWeek(week, { apply, ...(codes ? { codes } : {}) })), applied: apply }, null, 1)); process.exit(0) }
if (args.includes('--grade')) { const { gradeDue } = await import('../services/network/grade.js'); console.log(JSON.stringify(await gradeDue(), null, 1)); process.exit(0) }
if (args.includes('--score')) { console.log(JSON.stringify({ week, ...(await scoreWeek(week, { apply })), applied: apply }, null, 1)); process.exit(0) }
const codes = arg('--codes')?.split(',')
if (!codes?.length) { console.error('name the entities: --codes a,b (or --score, or --show CODE)'); process.exit(1) }
const r = await runWeek(week, { codes, redo: args.includes('--redo'), apply })
console.log(JSON.stringify({ week, ...r, cost_usd: +r.cost_usd.toFixed(3), applied: apply }, null, 1))
process.exit(0)
