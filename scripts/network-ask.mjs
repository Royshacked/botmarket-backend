// STEP 4, ASK, on dev (services/network/ask.js; network-architecture.md §6, §9). Dry by default: `--apply` writes.
//
//   node scripts/network-ask.mjs --kinds economy,world,sector [--week 2026-12-11] [--redo] [--apply]
//   node scripts/network-ask.mjs --codes macro,S_10 [--week ...] [--redo] [--apply]     PAID: one or two model calls each
//   node scripts/network-ask.mjs --codes ... --recentre [--apply]     asks again those with a range question priced off its middle
//   node scripts/network-ask.mjs --show CODE [--week ...]                                what it asked, as code reads it
//
// The week defaults to the latest week with a State.
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { read } from '../services/network/store.js'
import { askWeek } from '../services/network/ask.js'

const args = process.argv.slice(2), apply = args.includes('--apply')
const arg = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] ?? null }
const all = await read('entity', { active_until: null }), names = new Map(all.map(e => [e.code, e.name]))
const week = arg('--week') ?? (await read('state', {})).map(s => s.week).sort().at(-1)

if (arg('--show')) {
    const code = arg('--show'), state = (await read('state', { entity: code, week }))[0]
    const qs = (await read('question', { entity: code, status: 'open' })).sort((a, b) => a.by.localeCompare(b.by))
    const byId = new Map((await read('question', {})).map(q => [q.id, q]))
    console.log(`${names.get(code) ?? code}, week ${week}: ${qs.length} open questions`)
    for (const q of qs) {
        console.log(`\n${q.after ? `  ↳ after "${byId.get(q.after.question)?.text.slice(0, 60)}…" = ${q.after.answer}\n  ` : ''}by ${q.by}: ${q.text}\n  today: ${q.today}`)
        for (const a of q.answers) console.log(`    ${a.key === q.as_today ? '=' : a.moves === 'up' ? '+' : '-'} ${a.label} [${a.moves}, ${a.size}]${a.then ? ` · then: ${a.then}` : ''}`)
        if (q.one_sided) console.log(`  one-sided: ${q.one_sided}`)
        if (q.decided_by) console.log(`  decided by: ${q.decided_by}`)
    }
    const asked = state?.asked
    if (!asked) { console.log('\nnot asked this week'); process.exit(0) }
    console.log('\nPLACES:')
    for (const p of asked.places) console.log(`  ${p.side}: ${p.filled ? '' : 'NOT FILLED '}${p.answer}${p.question ? ` → ${byId.get(p.question)?.text.slice(0, 80) ?? p.question}` : ''}${p.why ? ` (${p.why})` : ''}`)
    console.log(`UNDER (${asked.under.length}):`)
    for (const u of asked.under) console.log(`  ${names.get(u.entity) ?? u.entity}: ${u.questions.length ? u.questions.map(id => byId.get(id)?.text.slice(0, 60) ?? id).join(' | ') : u.why}`)
    console.log(`GAPS (${asked.gaps.length}):`, ...asked.gaps.map(g => `\n  ${g}`))
    process.exit(0)
}
// Named every time: asking every entity at once is a paid run of hundreds of calls.
const kinds = arg('--kinds')?.split(','), named = arg('--codes')?.split(',')
const codes = named ?? (kinds ? all.filter(e => kinds.includes(e.kind)).map(e => e.code) : null)
if (!codes?.length) { console.error('name the entities: --kinds a,b or --codes a,b (or --show CODE)'); process.exit(1) }
const r = await askWeek(week, { codes, redo: args.includes('--redo'), recentre: args.includes('--recentre'), apply })
console.log(JSON.stringify({ week, ...r, cost_usd: +r.cost_usd.toFixed(3), applied: apply }, null, 1))
process.exit(0)
