// MEASURE HOW ENTITIES MOVE WITH EACH OTHER (services/situation/moves.js) — code only, no model call.
//
//   node scripts/measure-moves.mjs                 DRY RUN — a summary by kind
//   node scripts/measure-moves.mjs NVDA T_robots   these rows too (a symbol or a code)
//   add --apply                                    saved to situation_moves (run on the database that runs the network)
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { measureMoves } from '../services/situation/moves.js'
import { companyCode, kindOfCode } from '../services/situation/entities.js'

const args = process.argv.slice(2), apply = args.includes('--apply')
const want = args.filter(a => !a.startsWith('--')).map(a => (kindOfCode(a) ? a : companyCode(a)))
const r = await measureMoves({ save: apply })
if (!r.ok) { console.error(r.reason); process.exit(1) }
const at = (xs, p) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) * p)]
const pairs = r.rows.flatMap(x => x.moves.map(m => ({ kind: `${x.kind} with ${kindOfCode(m.with)}`, ...m })))
for (const k of [...new Set(pairs.map(p => p.kind))]) {
    const of = pairs.filter(p => p.kind === k), fits = of.map(p => p.fit).filter(f => f !== null)
    console.log(`${k}: ${of.length} pairs · ratio low ${at(of.map(p => p.ratio), 0.1)} / middle ${at(of.map(p => p.ratio), 0.5)} / high ${at(of.map(p => p.ratio), 0.9)} · explains ${Math.round(at(fits, 0.5) * 100)}%`)
}
for (const c of want) console.log(c, JSON.stringify(r.rows.find(x => x._id === c)?.moves ?? 'not measured'))
console.log(apply ? 'saved' : 'dry run: nothing saved')
process.exit(0)
