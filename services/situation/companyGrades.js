// THE COMPANY CALLS' GRADES (situation-network-layers.md §8.6 7; step 5e). A company CALL (companyParts.scoreParts: 60% with a 40-point lead,
// on every path and on the open questions alone) is FROZEN the week it is made, one per company a week, and graded
// against its OWN basket — the company's return minus its industry basket's (industry_index) — at 63 and 126 trading
// days. Graded on the company tick and STORED: the engine keeps only ~280 daily bars a company, so a call is graded
// while its bars are there, never recomputed later. The scorecard reports the series BESIDE the verdict, never in it.
// Since one-source step 1 (one-source.md §2.8) a call is rows of the ONE call table (grades.CALLS, writer `company`): one a
// horizon (m3, m6), `open` until graded — its benchmark the company's own basket, `edge` its excess on the call's side.
// AGAINST ITSELF since 2026-12-08 (absolute-odds.md §7; Roy: "company calls suppose to be graded against themselves"): a
// call made from then on carries `measure: 'own'` — a WIN is right when the company's own price rose, a LOSE when it fell;
// `edge` is its own return on the call's side, and its basket's return stays beside it as context. A call frozen before
// keeps the measure it was made under (its basket), so the record never grades an old call by a new rule.

import { situationDb } from '../house/sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { dailyRows } from '../houseScan.candidates.js'
import { logger } from '../logger.service.js'
import { HORIZONS, MIN_DAYS_TO_GRADE } from './scorecard.js'
import { weekStart } from '../house/companyLook.js'
import { CALLS, callRow } from '../house/grades.js'

const LOG = '[situation.companyGrades]'

const _deps = { db: () => situationDb(), engineDb: () => getEngineDb() }
export function _setDeps(d) { Object.assign(_deps, d) }

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

/**
 * The week's company calls from the parts' scores → call records, ONE a company a week (a company in two parts has one
 * score: companyParts.scoreParts), `_id` `<week>|<symbol>` so a rerun the same week replaces it. `scores` Map(part key →
 * rows), `baskets` Map(symbol → basket). Rows without a call are not frozen. Pure.
 */
export function callRecords(scores, baskets, asOf, head = null) {
    const week = weekStart(asOf), out = new Map()
    for (const [key, rows] of scores) for (const r of rows) {
        if (!r.call) continue
        const id = `${week}|${r.symbol}`
        if (out.has(id)) { out.get(id).parts.push(key); continue }
        out.set(id, { _id: id, week, as_of: asOf, symbol: r.symbol, basket: baskets.get(r.symbol) ?? null, call: r.call, p_win: r.p_win, p_lose: r.p_lose, parts: [key], head, m3: null, m6: null })
    }
    return [...out.values()]
}

/** A call record → its open rows in the one call table, one a horizon. Pure. */
export function callRowsOf(c) {
    return Object.keys(HORIZONS).map(k => callRow({
        id: `${c._id}|${k}`, writer: 'company', kind: 'company_call', symbol: c.symbol, made_on: c.as_of, side: c.call === 'win' ? 'long' : c.call === 'lose' ? 'short' : null,
        horizon: k, unit: 'return', status: 'open', benchmark: { name: c.basket ?? null, ret: null },
        detail: { call_id: c._id, week: c.week, as_of: c.as_of, call: c.call, basket: c.basket ?? null, p_win: c.p_win, p_lose: c.p_lose, parts: c.parts, head: c.head ?? null, measure: 'own' },
    }))
}

/** An open row graded (`g` gradeOne's) or lost → the row as stored. Pure. */
export function gradedRow(row, g, today) {
    if (!g) return { ...row, status: 'lost', graded_on: today }
    return { ...row, status: 'graded', ret: g.company, benchmark: { ...row.benchmark, ret: g.basket ?? null }, edge: g.edge, right: row.side ? g.edge > 0 : null, excess: g.excess, graded_on: today }
}

/** A line's return over `h` bars from the last bar on or before `asOf` → number, or null without the bars. Pure. */
export function retFrom(dates, levels, asOf, h) {
    let i = -1
    for (let k = 0; k < dates.length && dates[k] <= asOf; k++) i = k
    if (i < 0 || i + h >= dates.length || !(levels[i] > 0) || !(levels[i + h] > 0)) return null
    return levels[i + h] / levels[i] - 1
}

/**
 * One call graded at `h` bars → `{ company, basket, excess, edge }` or null (bars not there yet). `edge` on the call's
 * side (a WIN's, a LOSE's minus it): a call measured on its OWN price (`measure: 'own'`) its own return — its basket's
 * beside it, null when the basket has no line; an older call its excess over its basket. Pure.
 */
export function gradeOne(call, px, line, h) {
    if (!px) return null
    const c = retFrom(px.dates, px.close, call.as_of, h)
    if (c == null) return null
    const b = line ? retFrom(line.dates, line.levels, call.as_of, h) : null
    const side = (x) => (call.call === 'lose' ? -x : x)
    if (call.measure === 'own') return { company: c, basket: b, excess: b == null ? null : c - b, edge: side(c) }
    if (b == null) return null
    const excess = c - b
    return { company: c, basket: b, excess, edge: side(excess) }
}

/**
 * Grade every frozen call old enough and not yet graded at a horizon, and store the grades. A call whose bars rolled off
 * before it was graded is marked `lost` at that horizon (said, never silently missing). → `{ graded, lost }`. Never throws.
 */
export async function gradeCalls(today) {
    try {
        const db = await _deps.db(), edb = await _deps.engineDb()
        const due = await db.collection(CALLS).find({ writer: 'company', status: 'open', as_of: { $lte: addDays(today, -MIN_DAYS_TO_GRADE) } }).toArray()
        if (!due.length) return { graded: 0, lost: 0 }
        const pxs = new Map((await edb.collection('daily_prices_recent').find({ _id: { $in: [...new Set(due.map(c => c.symbol))] } }, { projection: { format: 1, dates: 1, close: 1 } }).toArray()).map(d => [d._id, dailyRows(d)]))
        const lines = new Map((await edb.collection('industry_index').find({ _id: { $in: [...new Set(due.map(c => c.basket).filter(Boolean))] } }, { projection: { dates: 1, levels: 1 } }).toArray()).map(d => [d._id, d]))
        let graded = 0, lost = 0
        for (const row of due) {
            const h = HORIZONS[row.horizon]
            if (!h) continue
            const g = gradeOne(row, pxs.get(row.symbol), lines.get(row.basket), h)
            if (g) { await db.collection(CALLS).replaceOne({ _id: row._id }, gradedRow(row, g, today)); graded++ }
            else if (pxs.get(row.symbol)?.dates?.[0] > row.as_of) { await db.collection(CALLS).replaceOne({ _id: row._id }, gradedRow(row, null, today)); lost++ }
        }
        return { graded, lost }
    } catch (err) {
        logger.warn(LOG, 'grading the company calls failed', { error: err.message })
        return { graded: 0, lost: 0, error: err.message }
    }
}
