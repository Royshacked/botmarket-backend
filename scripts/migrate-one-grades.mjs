// ONE GRADING SYSTEM (docs/design/one-source.md §2.8; build step 1, 2026-12-07): the three grade tables into the one call
// table and the one question table —
//   situation_company_calls            → situation_call_grades (writer company: one row a call and horizon, m3 / m6)
//   situation_prometheus_trade_grades  → situation_call_grades (writer prometheus)
//   situation_proteus_grades           → horizons: situation_call_grades (writer proteus); questions: situation_forecasts
//                                         (writer proteus, his odds, the base rate beside)
//   and every company-side question already answered (situation_company_nodes, status resolved) graded into
//   situation_forecasts (grades.nodeRows) — before step 1 none was.
// Run it on the database that RUNS the network (the laptop's axl_dev — prod reads it). DRY RUN by default; --apply to
// write. Rows already in the new tables are left as they are; the old tables are dropped only with --drop, after --apply,
// and only when every one of their rows is in the new table.
//
//   node scripts/migrate-one-grades.mjs            # dry run
//   node scripts/migrate-one-grades.mjs --apply [--drop]

import dns from 'node:dns'
import { getDb, getDbName, closeDb } from '../providers/mongodb.provider.js'
import { CALLS, FORECASTS, callRow, questionRows, nodeRows } from '../services/situation/grades.js'
import { callRowsOf, gradedRow } from '../services/situation/companyGrades.js'
import { CNODES } from '../services/situation/companyNetDb.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply'), DROP = process.argv.includes('--drop')
const OLD = { company: 'situation_company_calls', prometheus: 'situation_prometheus_trade_grades', proteus: 'situation_proteus_grades' }

/** An old company call → its rows (one a horizon), graded where the old one was. Pure. */
export function companyRows(c) {
    return callRowsOf(c).map(r => {
        const g = c[r.horizon]
        if (!g) return r
        if (g.lost) return gradedRow(r, null, g.on ?? null)
        return gradedRow(r, g, g.on ?? null)
    })
}

/** An old Prometheus horizon grade → its row. Pure. */
export function prometheusRow(g) {
    const side = g.verdict === 'buy' ? 'long' : g.verdict === 'sell' ? 'short' : null
    const priced = g.basis === 'priced'
    return {
        ...g, ...callRow({ id: g._id, writer: 'prometheus', kind: 'trade_horizon', symbol: g.symbol, made_on: String(g.made_at ?? '').slice(0, 10) || null, side, horizon: g.ends_on, ends_on: g.ends_on,
            unit: 'return', status: priced ? 'graded' : 'unpriced', ret: priced ? g.return_pct / 100 : null, benchmark: { name: 'SPY', ret: priced ? g.spy_return_pct / 100 : null },
            edge: priced && g.signed != null ? g.signed / 100 : null, graded_on: g.graded_on ?? null }),
    }
}

/** An old Proteus horizon grade → its row. Pure. */
export function proteusHorizonRow(g) {
    return {
        ...g, ...callRow({ id: g._id, writer: 'proteus', kind: 'setup', symbol: g.symbol, made_on: String(g.made_at ?? '').slice(0, 10) || null, side: g.setup ? g.side : null, horizon: g.key,
            unit: 'R', status: 'graded', ret: g.his_r, benchmark: { name: 'blind', ret: g.blind_r }, edge: g.added, graded_on: g.graded_on ?? null }),
    }
}

/** An old Proteus question grade → its rows. Pure. */
export function proteusQuestionRows(g) {
    const [doc, key, q] = String(g._id).split('|')
    return questionRows({ key: g.node_id ?? `${doc}|${key}|${q}`, node_id: g.node_id ?? null, writer: 'proteus', layer: 'company', kind: g.kind, odds: g.his, base: g.base,
        option: g.answer, on: g.graded_on, set_by: 'llm', resolve_by: g.by ?? null, symbol: g.symbol })
}

if (process.argv[1]?.endsWith('migrate-one-grades.mjs')) {
    const db = await getDb()
    const name = getDbName()
    const names = new Set((await db.listCollections().toArray()).map(c => c.name))
    const read = async (c) => (names.has(c) ? db.collection(c).find({}).toArray() : [])
    const company = (await read(OLD.company)).flatMap(companyRows)
    const prometheus = (await read(OLD.prometheus)).map(prometheusRow)
    const pro = await read(OLD.proteus)
    const proteus = pro.filter(g => g.type !== 'question').map(proteusHorizonRow)
    const proteusQs = pro.filter(g => g.type === 'question').flatMap(proteusQuestionRows)
    const answered = (await db.collection(CNODES).find({ status: 'resolved' }, { projection: { _id: 0 } }).toArray()).flatMap(nodeRows)
    const calls = [...company, ...prometheus, ...proteus], questions = [...proteusQs, ...answered]
    console.log(`[${name}]`, JSON.stringify({ calls: { company: company.length, prometheus: prometheus.length, proteus: proteus.length }, questions: { proteus: proteusQs.length, company_side: answered.length } }))
    if (APPLY) {
        let c = 0, q = 0
        for (const r of calls) { const w = await db.collection(CALLS).updateOne({ _id: r._id }, { $setOnInsert: r }, { upsert: true }); c += w.upsertedCount ?? 0 }
        for (const r of questions) { const w = await db.collection(FORECASTS).updateOne({ forecast_id: r.forecast_id }, { $setOnInsert: r }, { upsert: true }); q += w.upsertedCount ?? 0 }
        console.log(`written: ${c} call rows, ${q} question rows (the rest were there)`)
        if (DROP) {
            const have = new Set((await db.collection(CALLS).find({}, { projection: { _id: 1 } }).toArray()).map(r => String(r._id)))
            const haveQ = new Set((await db.collection(FORECASTS).find({ writer: 'proteus' }, { projection: { _id: 0, forecast_id: 1 } }).toArray()).map(r => r.forecast_id))
            const all = (rows, set, id) => rows.every(r => set.has(id(r)))
            const checks = {
                [OLD.company]: all(company, have, r => r._id), [OLD.prometheus]: all(prometheus, have, r => r._id),
                [OLD.proteus]: all(proteus, have, r => r._id) && all(proteusQs, haveQ, r => r.forecast_id),
            }
            for (const [coll, ok] of Object.entries(checks)) {
                if (!names.has(coll)) continue
                if (!ok) { console.log(`${coll}: not every row is in the new table — KEPT`); continue }
                await db.collection(coll).drop()
                console.log(`dropped ${coll}`)
            }
        }
    }
    await closeDb()
}
