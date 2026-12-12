// THE NETWORK'S ENTITIES (services/network/entities.js; network-architecture.md §13 part 1). No model call.
//
//   node scripts/network-entities.mjs                    what a refresh would do: nothing written
//   node scripts/network-entities.mjs --apply            the refresh, written (an event for every change)
//   add --from-live-run                                  also record the industries the live network covers (once, before the
//                                                        switch: the industries are kept by hand after it)
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { refreshEntities } from '../services/network/entities.js'
import { read } from '../services/network/store.js'
import { kindOf } from '../services/network/kinds.js'

const args = process.argv.slice(2), apply = args.includes('--apply'), day = new Date().toISOString().slice(0, 10)
let add = []
if (args.includes('--from-live-run')) {
    const { latestRun, readRun } = await import('../services/situation/store.js')
    const head = await readRun((await latestRun()).run_id)
    add = head.industries.filter(r => kindOf(r.code) === 'industry').map(r => ({ code: String(r.code), name: r.name }))
}
const r = await refreshEntities({ day, add, apply, why: add.length ? 'the industries the live network covers, recorded once' : undefined })
console.log(apply ? 'written' : 'dry run: nothing written', JSON.stringify(r))
if (apply) {
    const all = await read('entity', { active_until: null })
    const lonely = all.filter(e => e.layer > 1 && !e.parents.length)
    console.log(`${all.length} active; with no parent: ${lonely.length}${lonely.length ? ` (${lonely.slice(0, 10).map(e => e.code).join(', ')})` : ''}`)
}
process.exit(0)
