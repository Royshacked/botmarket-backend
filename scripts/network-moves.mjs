// THE MOVES, measured on dev (services/network/moves.js; network-architecture.md §7a). Code only, no model. Dry by default.
//
//   node scripts/network-moves.mjs            a summary by kind, and how far each ratio is from the old network's
//   node scripts/network-moves.mjs --apply    saved to network_moves
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { getDb } from '../providers/mongodb.provider.js'
import { measureMoves } from '../services/network/moves.js'
import { kindOf } from '../services/network/kinds.js'

const apply = process.argv.includes('--apply')
const r = await measureMoves({ save: apply })
if (!r.ok) { console.error(r.reason); process.exit(1) }
const at = (xs, p) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) * p)]
const pairs = r.rows.flatMap(x => x.moves.map(m => ({ kind: `${kindOf(x._id)} with ${kindOf(m.with)}`, code: x._id, ...m })))
for (const k of [...new Set(pairs.map(p => p.kind))]) {
    const of = pairs.filter(p => p.kind === k), fits = of.map(p => p.fit).filter(f => f !== null)
    console.log(`${k}: ${of.length} pairs · ratio ${at(of.map(p => p.ratio), 0.1)} / ${at(of.map(p => p.ratio), 0.5)} / ${at(of.map(p => p.ratio), 0.9)} · explains ${fits.length ? Math.round(at(fits, 0.5) * 100) : '-'}%`)
}
const old = new Map((await (await getDb()).collection('situation_moves').find({}).toArray()).map(x => [x._id, x.moves]))
const both = pairs.map(p => ({ ...p, was: old.get(p.code)?.find(m => m.with === p.with)?.ratio })).filter(p => p.was !== undefined)
const off = both.map(p => Math.abs(p.ratio - p.was))
console.log(`\nagainst the old network's: ${both.length} pairs in both · off by ${at(off, 0.5)} (middle), ${at(off, 0.9)} (9 in 10)`)
console.log(`${r.rows.length} entities measured; gaps: ${r.gaps.join('; ') || 'none'}; ${apply ? 'saved' : 'dry run: nothing saved'}`)
process.exit(0)
