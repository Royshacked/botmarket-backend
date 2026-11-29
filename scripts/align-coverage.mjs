// ALIGN THE COVERAGE BOOKS of dev (axl_dev) and prod (test) — a one-time two-way merge (Roy, 2026-11-29: "can we align
// covered names from dev with prod?" → B). Each side's Prometheus researched its own names, so the books drifted: per
// symbol, the version RESEARCHED LATER (its last re-model, its target's date, its update, its creation) is written to the
// side that lacks it or holds the older one. With it go its scorecard calls (prometheus_calls, upserted on their unique
// symbol + source + made_at); the older thesis's still-open calls on that side are marked superseded, as a revision does.
// Coverage is house-owned and one per symbol on each side (unique `symbol`), and both sides share their user ids.
//
// Everything replaced is written to backups/align-coverage-<db>-<stamp>.json first (backups/ is gitignored). DRY RUN by
// default.
//
//   node scripts/align-coverage.mjs            # counts only
//   node scripts/align-coverage.mjs --apply

import dns from 'node:dns'
import fs from 'node:fs'
import { getDb, getSiblingDb, closeDb } from '../providers/mongodb.provider.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')
const SIDES = ['axl_dev', 'test']

/** When a coverage was last researched or changed — ISO, '' when nothing is dated. Pure. */
export const researchedOn = (c) => [c?.monitor?.last_remodel_at, c?.price_target?.set_at, c?.updated_at, c?.created_at].filter(Boolean).map(String).sort().pop() ?? ''

await getDb()
const db = Object.fromEntries(await Promise.all(SIDES.map(async n => [n, await getSiblingDb(n)])))
const docs = Object.fromEntries(await Promise.all(SIDES.map(async n => [n, new Map((await db[n].collection('coverage').find({}, { projection: { _id: 0 } }).toArray()).map(c => [c.symbol, c]))])))
const symbols = [...new Set(SIDES.flatMap(n => [...docs[n].keys()]))].sort()

// The plan: per side, the winners it must take (and the doc each replaces, if any).
const plan = Object.fromEntries(SIDES.map(n => [n, []]))
for (const s of symbols) {
    const [a, b] = SIDES.map(n => docs[n].get(s) ?? null)
    const win = !a ? b : !b ? a : researchedOn(a) >= researchedOn(b) ? a : b
    for (const n of SIDES) {
        const here = docs[n].get(s) ?? null
        if (here && (here === win || (here.id === win.id && researchedOn(here) === researchedOn(win)))) continue
        plan[n].push({ symbol: s, win, replaces: here })
    }
}
for (const n of SIDES) {
    const add = plan[n].filter(p => !p.replaces).length, rep = plan[n].length - add
    console.log(`[${n}] ${docs[n].size} docs now · to add ${add} · to replace with a later version ${rep} · after: ${docs[n].size + add}`)
}

if (APPLY) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.mkdirSync('backups', { recursive: true })
    for (const n of SIDES) {
        const from = SIDES.find(x => x !== n)
        const replaced = plan[n].filter(p => p.replaces).map(p => p.replaces)
        const oldIds = replaced.map(c => c.id)
        const oldCalls = oldIds.length ? await db[n].collection('prometheus_calls').find({ coverage_id: { $in: oldIds } }, { projection: { _id: 0 } }).toArray() : []
        const file = `backups/align-coverage-${n}-${stamp}.json`
        fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), db: n, replaced, calls_of_replaced: oldCalls }))
        console.log(`[${n}] backup: ${file} (${replaced.length} docs, ${oldCalls.length} of their calls)`)
        let written = 0, calls = 0, superseded = 0
        for (const p of plan[n]) {
            if (p.replaces) {
                await db[n].collection('coverage').deleteOne({ symbol: p.symbol })
                const r = await db[n].collection('prometheus_calls').updateMany({ coverage_id: p.replaces.id, superseded_at: null, done: { $ne: true } }, { $set: { superseded_at: new Date().toISOString() } })
                superseded += r.modifiedCount ?? 0
            }
            await db[n].collection('coverage').insertOne({ ...p.win })
            written++
            const theirs = await db[from].collection('prometheus_calls').find({ coverage_id: p.win.id }, { projection: { _id: 0 } }).toArray()
            for (const c of theirs) {
                const r = await db[n].collection('prometheus_calls').updateOne({ symbol: c.symbol, source: c.source, made_at: c.made_at }, { $setOnInsert: c }, { upsert: true })
                calls += r.upsertedCount ?? 0
            }
        }
        console.log(`[${n}] written ${written} · calls brought over ${calls} · older open calls superseded ${superseded} · coverage now ${await db[n].collection('coverage').countDocuments()}`)
    }
} else console.log('dry run — pass --apply to write')
await closeDb()
