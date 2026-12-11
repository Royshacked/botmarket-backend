// EVERY INDUSTRY'S AND THEME'S OWN STATE AND QUESTIONS (services/situation/groupWeek.js; network-architecture.md §9 step 3).
// PAID: one web search and two or three model calls a group. The live network does not read what it writes.
//
//   node scripts/group-states.mjs                      who is due: no model call, nothing saved
//   node scripts/group-states.mjs 20302010 T_robots    DRY RUN of these — paid, printed, nothing saved
//   node scripts/group-states.mjs --apply              every one that is due, saved; run it again to go on after a failure
//   add --force                                        also those written this week
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { runGroupWeek, dueGroups } from '../services/situation/groupWeek.js'
import { stateLines } from '../services/situation/groupState.js'

const args = process.argv.slice(2), apply = args.includes('--apply'), force = args.includes('--force')
const codes = args.filter(a => !a.startsWith('--')), only = codes.length ? codes : null
if (!apply && !only) {
    const { todo } = await dueGroups({ force })
    console.log(`${todo.groups.length} due, ${todo.fresh} written this week`)
    for (const g of todo.groups) console.log(`  ${g.code}  ${g.name} · ${g.companies.length} companies · ${g.prices.length} price lines · ${g.sector ? `under ${g.sector.name}` : 'no sector'} · ${g.others.length} questions reach it`)
    process.exit(0)
}
const r = await runGroupWeek({ only, force, save: apply })
if (!r.ok) { console.error(r.reason); process.exit(1) }
for (const x of r.results) {
    console.log(`\n# ${x.name}\n${stateLines(x.state).join('\n')}`)
    for (const q of x.questions) console.log(`* ${q.question} (by ${q.resolve_by})\n    today: ${q.today}\n${q.options.map(o => `    - ${o.label} → ${o.key === q.as_today ? 'as today' : `${o.moves} ${o.size}`}`).join('\n')}`)
    for (const p of x.places) console.log(`  ${p.side} ${p.window}: ${p.filled ? p.answer : 'EMPTY'} — ${p.reason ?? p.why}`)
}
for (const f of r.failed) console.log(`FAILED ${f.code} ${f.name}: ${f.reason}`)
console.log(`\n${r.written} states, ${r.asked} asked, ${r.questions} questions, ${r.unfilled} empty places, ${r.failed.length} failed, $${r.cost_usd.toFixed(2)} — ${apply ? 'saved' : 'dry run: nothing saved'}`)
process.exit(r.failed.length ? 1 : 0)
