// STEP 5, ODDS AND INFLUENCES, on dev (services/network/odds.js, influence.js; network-architecture.md §7, §8, §9).
// Dry by default: `--apply` writes. PAID: model calls for each entity named.
//
//   node scripts/network-odds.mjs --odds --codes macro,S_10 [--week ...] [--redo] [--apply]
//   node scripts/network-odds.mjs --influences --codes macro,S_10 [--week ...] [--redo] [--apply]
//   node scripts/network-odds.mjs --show CODE [--week ...]     its questions with their odds, and the influences from them
//
// `--kinds a,b` instead of `--codes` names every entity of those kinds. The week defaults to the latest week with a State.
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { read } from '../services/network/store.js'
import { oddsWeek } from '../services/network/odds.js'
import { influenceWeek } from '../services/network/influence.js'
import { latestOdds } from '../services/network/outlook.js'

const args = process.argv.slice(2), apply = args.includes('--apply')
const arg = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] ?? null }
const all = await read('entity', { active_until: null }), names = new Map(all.map(e => [e.code, e.name]))
const week = arg('--week') ?? (await read('state', {})).map(s => s.week).sort().at(-1)

if (arg('--show')) {
    const code = arg('--show'), questions = await read('question', { status: 'open' }), byId = new Map(questions.map(q => [q.id, q]))
    const odds = latestOdds(await read('odds', {}), week), influences = (await read('influence', { ended: null })).filter(i => byId.get(i.from.question)?.entity === code)
    for (const q of questions.filter(x => x.entity === code).sort((a, b) => a.by.localeCompare(b.by))) {
        const o = odds.get(q.id)
        console.log(`\n${q.after ? '  ↳ ' : ''}by ${q.by}: ${q.text}`)
        for (const a of q.answers) console.log(`    ${o ? `${String(Math.round(o.p[a.key] * 100)).padStart(3)}%` : '  — '} ${a.label} [${a.moves}${a.size !== 'none' ? `, ${a.size}` : ''}]`)
        if (o) console.log(`    base rate: ${o.base_rate}`)
        for (const i of influences.filter(x => x.from.question === q.id)) {
            const to = i.to.entity ? `${names.get(i.to.entity)}: ${i.direction}, ${i.size}, ${i.starts}, ${i.lasts}` : `"${byId.get(i.to.question)?.text.slice(0, 60)}" → ${i.to.answer} ${i.shift > 0 ? '+' : ''}${i.shift}`
            console.log(`    → if ${i.from.answer}: ${to} (${i.why})`)
        }
    }
    process.exit(0)
}
const kinds = arg('--kinds')?.split(','), named = arg('--codes')?.split(',')
const codes = named ?? (kinds ? all.filter(e => kinds.includes(e.kind)).map(e => e.code) : null)
if (!codes?.length) { console.error('name the entities: --kinds a,b or --codes a,b (or --show CODE)'); process.exit(1) }
const step = args.includes('--odds') ? oddsWeek : args.includes('--influences') ? influenceWeek : null
if (!step) { console.error('--odds or --influences'); process.exit(1) }
const r = await step(week, { codes, redo: args.includes('--redo'), apply })
console.log(JSON.stringify({ week, ...r, cost_usd: +r.cost_usd.toFixed(3), applied: apply }, null, 1))
process.exit(0)
