// STEP 3, THE STATE, on dev (services/network/state.js; network-architecture.md §4, §9). Dry by default: `--apply` writes.
//
//   node scripts/network-states.mjs --import-groups [--apply]     the live run's group states, read ONCE into State records (§13)
//   node scripts/network-states.mjs --week --kinds economy,world,sector [--redo] [--apply]
//   node scripts/network-states.mjs --week --codes macro,S_10 [--redo] [--apply]
//                                                                  the week's NOW for those without one (PAID: news + model each)
//   node scripts/network-states.mjs --moves [--apply]               this week's states given the moves as measured now (code only)
//   node scripts/network-states.mjs --show CODE                    an entity's latest State, as the next steps read it
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { getDb } from '../providers/mongodb.provider.js'
import { read, save } from '../services/network/store.js'
import { stateWeek, stateLines } from '../services/network/state.js'
import { readMoves, parentMovesOf } from '../services/network/moves.js'

const args = process.argv.slice(2), apply = args.includes('--apply'), week = new Date().toISOString().slice(0, 10)
const arg = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] ?? null }
const all = await read('entity', { active_until: null }), byCode = new Map(all.map(e => [e.code, e]))

if (args.includes('--import-groups')) {
    const docs = await (await getDb()).collection('situation_group_states').find({}).toArray(), moves = await readMoves()
    const states = docs.filter(d => byCode.has(d.code)).map(d => ({
        entity: d.code, week: d.as_of, measured: [], parent_moves: parentMovesOf(byCode.get(d.code), moves), run: d.from_run ?? null,
        model: d.models?.group_state?.model ?? null, nothing_new_since: null,
        now: {
            happening: d.state.now.map(i => ({ text: i.text, as_of: i.as_of, tag: i.tag, sources: i.sources ?? [] })),
            decides: d.state.decides.map(x => ({ driver: x.driver, today: x.today, up_if: x.up_if, down_if: x.down_if, sources: x.sources ?? [] })),
            undecided: d.state.undecided.map(u => ({ text: u.text, when: u.when, sources: u.sources ?? [] })),
        },
    }))
    console.log(`${docs.length} group states; ${states.length} have an entity; weeks ${[...new Set(states.map(s => s.week))].join(', ')}`)
    if (apply) console.log(await save('state', states, { why: 'the live run\'s group states, read once (network-architecture.md §13)', run: 'import' }))
    process.exit(0)
}
if (args.includes('--week')) {
    // Named every time: a week of every entity is 580 paid searches and calls (companies come in part 7).
    const kinds = arg('--kinds')?.split(','), named = arg('--codes')?.split(',')
    const codes = named ?? (kinds ? all.filter(e => kinds.includes(e.kind)).map(e => e.code) : null)
    if (!codes?.length) { console.error('name the entities: --kinds a,b or --codes a,b'); process.exit(1) }
    const r = await stateWeek(week, { codes, redo: args.includes('--redo'), apply })
    console.log(JSON.stringify({ ...r, cost_usd: +r.cost_usd.toFixed(3), applied: apply }, null, 1))
    process.exit(0)
}
if (args.includes('--moves')) {
    const moves = await readMoves(), states = await read('state', { week })
    const changed = states.filter(s => byCode.has(s.entity)).map(s => [s, parentMovesOf(byCode.get(s.entity), moves)])
        .filter(([s, now]) => JSON.stringify(now) !== JSON.stringify(s.parent_moves)).map(([s, now]) => ({ ...s, parent_moves: now }))
    console.log(`${states.length} states this week; ${changed.length} with other moves now`)
    if (apply && changed.length) console.log(await save('state', changed, { why: 'the moves as measured by the network\'s own service (network/moves.js)' }))
    process.exit(0)
}
if (arg('--show')) {
    const s = (await read('state', { entity: arg('--show') })).sort((a, b) => b.week.localeCompare(a.week))[0]
    console.log(s ? stateLines(s, new Map(all.map(e => [e.code, e.name]))).join('\n') : 'no state')
    process.exit(0)
}
console.error('--import-groups, --week or --show CODE')
process.exit(1)
