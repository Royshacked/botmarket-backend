// STEP 4'S TRIAL (services/situation/value.js; network-architecture.md §9): the last run and the groups' own questions scored
// on ONE meaning of a win, each call with its size. PAID the first time (Luna); every part is kept in the folder given and
// not paid again. The groups' odds are SAVED on their questions (the live network does not read them); nothing else is.
//
//   node scripts/value-trial.mjs <folder>            run what is missing, then print the splits
//   node scripts/value-trial.mjs <folder> --row CODE also what moves one row
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import fs from 'node:fs'
import { join } from 'node:path'
import { latestRun, readRun } from '../services/situation/store.js'
import { buildExposures } from '../services/situation/exposure.js'
import { allTargets } from '../services/situation/targets.js'
import { listThemes } from '../services/situation/themes.js'
import { frameFacts } from '../services/situation/frame.js'
import { lastStates, openQuestions, saveOdds } from '../services/situation/groupStore.js'
import { wordOf, plainName, isGroup } from '../services/situation/entities.js'
import { oddsOwn, ownNodes, frameLive, influenceAll, scoreValue, splitOf, SIZES } from '../services/situation/value.js'

const [dir, ...args] = process.argv.slice(2)
if (!dir) { console.error('say where to keep the parts: node scripts/value-trial.mjs <folder>'); process.exit(1) }
fs.mkdirSync(dir, { recursive: true })
let cost = 0
const keep = async (name, make) => {
    const f = join(dir, `${name}.json`)
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'))
    const v = await make()
    fs.writeFileSync(f, JSON.stringify(v))
    return v
}
const net = await keep('network', async () => {
    const head = await readRun((await latestRun()).run_id)
    const exp = await buildExposures(new Map(head.industries.map(r => [`${r.level}:${r.code}`, r.name])))
    return { as_of: new Date().toISOString().slice(0, 10), facts: frameFacts(head), nodes: head.nodes, links: head.links ?? [], rows: head.industries,
        targets: allTargets(exp.industries, { themes: await listThemes({ status: 'live' }), sens: exp.sector_sens }) }
})
if (!net.facts) throw new Error('the run has no state: nothing to read today from')
const framed = await keep('framed', async () => {
    const r = await frameLive(net.nodes, { asOf: net.as_of, facts: net.facts })
    cost += r.cost_usd
    if (r.missing) console.log(`${r.missing} questions were not framed`)
    return r.nodes
})
const mapped = await keep('mapped', async () => {
    const r = await influenceAll(framed, net.targets)
    cost += r.cost_usd
    if (!r.ok) throw new Error(r.reason)
    return r.nodes
})

// The groups' own questions: those without odds get them, six groups at a time.
const states = await lastStates(), names = new Map(net.rows.filter(isGroup).map(r => [String(r.code), r]))
const todo = [...await openQuestions()].filter(([code, qs]) => names.has(code) && states.has(code) && qs.some(q => !q.odds))
const failed = []
const worker = async () => {
    for (let x = todo.shift(); x; x = todo.shift()) {
        const [code, qs] = x, row = names.get(code), s = states.get(code)
        const r = await oddsOwn({ code, word: wordOf(row), name: plainName(row) }, net.as_of, s.state, qs.filter(q => !q.odds))
        cost += r.cost_usd
        if (!r.ok) { failed.push(`${plainName(row)}: ${r.reason}`); continue }
        await saveOdds(r.odds, net.as_of)
    }
}
await Promise.all(Array.from({ length: 6 }, worker))
for (const f of failed) console.log(`NO ODDS ${f}`)

const questions = [...(await openQuestions()).values()].flat(), own = ownNodes(questions)
const live = mapped.filter(n => n.status === 'live'), today = live.filter(n => n.frame?.today).length
const ups = live.flatMap(n => n.options).flatMap(o => o.effects).reduce((s, e) => { s[e.direction]++; return s }, { up: 0, down: 0 })
console.log(`${live.length} questions from above (${today} with an "as today" answer), their influences ${ups.up} up / ${ups.down} down · ${own.length} of ${questions.length} own questions with odds, ${new Set(own.map(n => n.layer)).size} groups`)
const pc = (x) => Math.round((x ?? 0) * 100)
const bySize = (c) => SIZES.map(([size]) => `${c[size]} ${size}`).join(', ')
const code = args.includes('--row') ? args[args.indexOf('--row') + 1] : null
const silent = mapped.map(n => ({ ...n, options: n.options.map(o => ({ ...o, effects: [] })) }))
for (const [name, from, mine] of [['both', mapped, own], ['only from above', mapped, []], ['only their own', silent, own]]) {
    const rows = scoreValue(from, net.links, mine, net.targets, { asOf: net.as_of }), split = splitOf(rows), spy = rows.find(r => r.code === 'M_SPY')
    console.log(name)
    for (const [w, s] of Object.entries(split)) console.log(`  ${w}: up ${bySize(s.win)} · down ${bySize(s.lose)} · none ${s.none}`)
    if (spy) for (const [w, x] of [['near', spy], ['far', spy.far]]) console.log(`  S&P ${w}: ${SIZES.map(([size]) => `${size} ${pc(x?.sizes[size].p_win)}/${pc(x?.sizes[size].p_lose)}`).join(', ')}`)
    const row = name === 'both' && code ? rows.find(r => r.code === code) : null
    if (row) for (const [w, x] of [['near', row], ['far', row.far]]) { console.log(`  ${row.name} ${w}: ${pc(x.p_win)}/${pc(x.p_lose)} ${x.call ?? ''} ${x.size ?? ''}`); for (const p of x.paths) console.log(`    ${p.weight.toFixed(2)} ${p.question} → ${p.label}`) }
}
console.log(`$${cost.toFixed(2)}`)
process.exit(0)
