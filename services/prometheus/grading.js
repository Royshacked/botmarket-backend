// HIS GRADES (docs/design/prometheus-company-layer.md §8; build step 8). Declared before the start, nothing tuned to the
// results:
//
//   his questions' odds   at resolution — Brier against equal odds and calibration per 20-point bucket (the network's own
//                         scorer, scorecard.nodeScores), on the odds the house PUBLISHED (`first_p`, calibrated) and on
//                         his RAW odds (`p_raw`, what the calibration learns from)
//   each horizon          at its end: the stock against SPY from the call (the first close at or after it was made) to the
//                         horizon's day, in the verdict's way (a BUY is right when it beats SPY, a SELL when it lags; a
//                         HOLD has no way — its move is kept); its PT reached AT THE END, or TOUCHED on the way
//   the baseline          today's coverage calls (prometheus_calls) on the same names — what he must beat
//
// A horizon is graded once, in `prometheus_trade_grades` (one row a trade state and horizon). The code's repricings (the
// light update, model `code`) are not graded: they are his trade moved by the odds, not a new call. The pass (gradePass)
// also refits his calibration (calibration.refitCalibration) — once a day, from the revision tick.

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { COLLECTION as TRADES } from './store.js'
import { CNODES } from '../situation/companyNetDb.js'
import { nodeScores } from '../situation/scorecard.js'
import { refitCalibration } from './calibration.js'
import { closeOn } from '../houseBook.service.js'
import { entryDay, COLLECTION as CALLS, GIVE_UP_DAYS } from '../prometheusCalls.service.js'
import { getTickerAggregates } from '../../providers/candles.provider.js'
import { splitFactor } from './split.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusGrades]'
export const GRADES = 'situation_prometheus_trade_grades'
/** A horizon still unpriced GIVE_UP_DAYS after its end is closed `unpriced` — the one rule the old calls were graded by. */
export { GIVE_UP_DAYS }
const DAY_MS = 86_400_000

const etDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const barDay = (b) => etDay(b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000)
const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 || 0 : null)
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)

/**
 * ONE HORIZON's grade → the row, or null when it cannot be graded yet. `bars` the stock's daily bars and `spyBars` SPY's
 * (ascending, from the call to past the end); `today` ET. Pure.
 */
export function gradeHorizon(trade, h, bars, spyBars, today) {
    if (!(h.ends_on < today)) return null
    const base = { _id: `${trade.id}|${h.ends_on}`, trade: trade.id, symbol: trade.symbol, made_at: trade.made_at, ends_on: h.ends_on, verdict: h.verdict,
        conviction: h.conviction ?? null, pt: h.pt ?? null, graded_on: today }
    const late = Date.parse(`${today}T12:00:00Z`) - Date.parse(`${h.ends_on}T12:00:00Z`) > GIVE_UP_DAYS * DAY_MS
    const from = entryDay(trade.made_at)
    const entryBar = (bars ?? []).find(b => barDay(b) >= from && ok(b.close))
    const lastDay = bars?.length ? barDay(bars.at(-1)) : null
    if (!entryBar || !lastDay || lastDay < h.ends_on) return late ? { ...base, basis: 'unpriced' } : null
    const entry = { day: barDay(entryBar), price: entryBar.close, spy: closeOn(spyBars, barDay(entryBar)) }
    const px = closeOn(bars, h.ends_on), spy = closeOn(spyBars, h.ends_on)
    if (!ok(entry.spy) || !ok(px) || !ok(spy)) return late ? { ...base, basis: 'unpriced' } : null
    const ret = (px / entry.price - 1) * 100, spyRet = (spy / entry.spy - 1) * 100, vs = ret - spyRet
    const way = h.verdict === 'buy' ? 1 : h.verdict === 'sell' ? -1 : 0
    // The PT in today's shares: the bars are split-adjusted, a trade state keeps what he said — ÷ the splits marked on it
    // since (prometheus/split.js; 2026-12-05).
    const f = splitFactor(trade)
    const pt = ok(h.pt) ? h.pt / f : null
    // The PT's way is its own against the entry (a HOLD's PT has one too).
    const up = pt !== null ? pt >= entry.price : null
    let touched = null
    if (up !== null) {
        for (const b of bars) {
            const d = barDay(b)
            if (d <= entry.day || d > h.ends_on) continue
            if (up ? Number(b.high) >= pt : Number(b.low) > 0 && Number(b.low) <= pt) { touched = d; break }
        }
    }
    return {
        ...base, basis: 'priced', entry: { day: entry.day, price: r2(entry.price), spy: r2(entry.spy) }, end: { price: r2(px), spy: r2(spy) },
        return_pct: r2(ret), spy_return_pct: r2(spyRet), vs_spy: r2(vs), signed: way ? r2(vs * way) : null, right: way ? vs * way > 0 : null,
        pt_at_end: up === null ? null : up ? px >= pt : px <= pt, pt_touched: touched,
        ...(f !== 1 ? { split_factor: f, pt_split_adjusted: r2(pt) } : {}),
    }
}

/** His resolved questions → the scorer's rows, on the odds published (`first_p`) and on his raw (`p_raw`). Pure. */
export function questionRows(nodes) {
    const said = [], raw = []
    for (const n of nodes) {
        if (n.status !== 'resolved' || !n.resolved?.option) continue
        for (const o of n.options ?? []) {
            const outcome = o.key === n.resolved.option ? 1 : 0
            const p = n.first_p?.[o.key]
            if (typeof p === 'number') said.push({ run_id: 'prometheus', node_id: n.node_id, option: o.key, p, set_by: 'llm', outcome })
            const q = n.p_raw?.[o.key]
            if (typeof q === 'number') raw.push({ run_id: 'prometheus', node_id: n.node_id, option: o.key, p: q, set_by: 'llm', outcome })
        }
    }
    return { said, raw }
}

/** The horizons' grades in numbers → `{ n, right, hit_rate, mean_signed, pt_at_end, pt_touched, holds }`. Pure. */
export function horizonSummary(rows) {
    const priced = rows.filter(r => r.basis === 'priced')
    const called = priced.filter(r => r.right !== null)
    return {
        n: priced.length, called: called.length, right: called.filter(r => r.right).length,
        hit_rate: called.length ? r2(called.filter(r => r.right).length / called.length) : null,
        mean_signed: r2(mean(called.map(r => r.signed))),
        pt_at_end: priced.filter(r => r.pt_at_end === true).length, pt_touched: priced.filter(r => r.pt_touched).length,
        holds: { n: priced.length - called.length, mean_abs_vs_spy: r2(mean(priced.filter(r => r.right === null).map(r => Math.abs(r.vs_spy)))) },
        unpriced: rows.length - priced.length,
    }
}

/**
 * The baseline: the coverage calls on the SAME names, graded at their marks (prometheus_calls) → `{ n, hit_rate,
 * mean_signed }` from each call's latest graded mark (its `signed` vs SPY). Pure.
 */
export function baselineOf(calls, symbols) {
    const names = new Set(symbols)
    const xs = calls.filter(c => names.has(c.symbol) && c.direction).map(c => Object.values(c.marks ?? {}).filter(m => typeof m.signed === 'number').at(-1)).filter(Boolean)
    return { n: xs.length, hit_rate: xs.length ? r2(xs.filter(m => m.signed > 0).length / xs.length) : null, mean_signed: r2(mean(xs.map(m => m.signed))) }
}

const _deps = {
    read: () => situationDb(), write: () => situationWriteDb(),
    calls: async () => (await (await import('../../providers/mongodb.provider.js')).getDb()).collection(CALLS).find({}, { projection: { _id: 0, symbol: 1, direction: 1, marks: 1 } }).toArray(),
    bars: (s, from, to) => getTickerAggregates(s, { timeSpan: 'day', multiplier: 1, from, to }).catch(() => null),
    refit: () => refitCalibration(),
    now: () => Date.now(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * THE PASS: every horizon of his (not code's) trade states whose day came and is not graded yet → graded and stored; then
 * his calibration refitted. → `{ ok, graded, waiting, calibration }`. Never throws.
 */
export async function gradePass(deps = _deps) {
    const out = { ok: true, graded: 0, waiting: 0, calibration: null }
    try {
        const today = etDay(deps.now())
        const db = await deps.read(), wdb = await deps.write()
        const done = new Set((await wdb.collection(GRADES).find({}, { projection: { _id: 1 } }).toArray()).map(r => String(r._id)))
        const trades = await db.collection(TRADES).find({ model: { $ne: 'code' }, 'horizons.ends_on': { $lt: today } }, { projection: { _id: 0 } }).toArray()
        const spyCache = new Map()
        for (const t of trades) {
            const due = (t.horizons ?? []).filter(h => h.ends_on < today && !done.has(`${t.id}|${h.ends_on}`))
            if (!due.length) continue
            const from = String(t.made_at).slice(0, 10), to = due.map(h => h.ends_on).sort().at(-1)
            const end = new Date(Date.parse(`${to}T00:00:00Z`) + 5 * DAY_MS).toISOString().slice(0, 10)
            const bars = await deps.bars(t.symbol, from, end)
            const key = `${from}|${end}`
            if (!spyCache.has(key)) spyCache.set(key, await deps.bars('SPY', from, end))
            for (const h of due) {
                const g = gradeHorizon(t, h, bars, spyCache.get(key), today)
                if (!g) { out.waiting++; continue }
                await wdb.collection(GRADES).replaceOne({ _id: g._id }, g, { upsert: true })
                out.graded++
            }
        }
        out.calibration = await Promise.resolve(deps.refit()).catch(err => ({ error: err.message }))
        if (out.graded) logger.info(LOG, 'grades', { graded: out.graded, waiting: out.waiting })
        return out
    } catch (err) {
        logger.warn(LOG, 'the grading pass failed', err.message)
        return { ...out, ok: false, reason: err.message }
    }
}

/**
 * THE ADMIN'S READ → `{ questions: { said, raw }, horizons, baseline, by_verdict, calibration }`. Never throws: a part that
 * cannot be read is `{ error }`.
 */
export async function gradesCard(deps = _deps) {
    try {
        const db = await deps.read()
        const [nodes, rows, calls, cal] = await Promise.all([
            db.collection(CNODES).find({ by: 'prometheus', status: 'resolved' }, { projection: { _id: 0, node_id: 1, status: 1, resolved: 1, options: 1, first_p: 1, p_raw: 1 } }).toArray(),
            (await deps.write()).collection(GRADES).find({}, { projection: { _id: 0 } }).toArray(),
            Promise.resolve(deps.calls()).catch(() => []),
            (await import('./calibration.js')).loadCalibration().catch(() => null),
        ])
        const q = questionRows(nodes)
        return {
            questions: { said: nodeScores(q.said).all, raw: nodeScores(q.raw).all },
            horizons: horizonSummary(rows),
            by_verdict: Object.fromEntries(['buy', 'hold', 'sell'].map(v => [v, horizonSummary(rows.filter(r => r.verdict === v))])),
            baseline: baselineOf(calls, [...new Set(rows.map(r => r.symbol))]),
            calibration: cal,
        }
    } catch (err) {
        return { error: err.message }
    }
}
