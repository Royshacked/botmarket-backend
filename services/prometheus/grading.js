// HIS GRADES (docs/design/prometheus-company-layer.md §8; build step 8). Declared before the start, nothing tuned to the
// results:
//
//   his questions' odds   at resolution — Brier against equal odds and calibration per 20-point bucket (the network's own
//                         scorer, scorecard.nodeScores), on the odds the house PUBLISHED (`first_p`, calibrated) and on
//                         his RAW odds (`p_raw`, what the calibration learns from)
//   each horizon          at its end: the stock against SPY from the call (the first close at or after it was made) to the
//                         horizon's day, in the verdict's way (a BUY is right when it beats SPY, a SELL when it lags; a
//                         HOLD has no way — its move is kept); its PT reached AT THE END, or TOUCHED on the way
//
// A horizon is graded once (one row a trade state and horizon). The code's repricings (the light update, model `code`)
// are not graded: they are his trade moved by the odds, not a new call. The pass (gradePass) also refits his calibration
// (calibration.refitCalibration) — once a day, from the revision tick.
// ONE GRADING SYSTEM since one-source step 1 (one-source.md §2.8): his horizons are rows of the one call table
// (situation/grades.CALLS, writer `prometheus`, benchmark SPY — the PT columns his helper's); his questions are graded
// with every layer's (situation_forecasts, writer `prometheus`, when the company side answers them — companyParts).

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { COLLECTION as TRADES } from './store.js'
import { nodeScores, CALLS, FORECASTS, callRow, callSummary } from '../situation/grades.js'
import { refitCalibration, loadCalibration } from '../situation/calibration.js'
import { closeOn } from '../houseBook.service.js'
import { getTickerAggregates } from '../../providers/candles.provider.js'
import { splitFactor } from './split.js'
import { logger } from '../logger.service.js'
import { STOCK } from '../assets/index.js'

const LOG = '[prometheusGrades]'
/** His horizons' grades: the one call table (rows `prometheus|…`). The old name, kept for the rename script. */
export const GRADES = CALLS
/** A horizon still unpriced this many days after its end is closed `unpriced`. */
export const GIVE_UP_DAYS = 10
const DAY_MS = 86_400_000

const etDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const barDay = (b) => etDay(b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000)
const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 || 0 : null)
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)

/** The ET day whose close is the call's entry: the call's own day when made before the 16:00 close, else the next. Pure. */
export function entryDay(madeAt) {
    const ms = Date.parse(madeAt)
    const clock = new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour12: false })
    return clock < '16:00' ? etDay(ms) : etDay(ms + DAY_MS)
}

/**
 * ONE HORIZON's grade → the row, or null when it cannot be graded yet. `bars` the stock's daily bars and `spyBars` SPY's
 * (ascending, from the call to past the end); `today` ET. Pure.
 */
export function gradeHorizon(trade, h, bars, spyBars, today) {
    if (!(h.ends_on < today)) return null
    const side = h.verdict === 'buy' ? 'long' : h.verdict === 'sell' ? 'short' : null
    const common = (status, extra = {}) => callRow({ id: `${trade.id}|${h.ends_on}`, writer: 'prometheus', kind: 'trade_horizon', symbol: trade.symbol, made_on: String(trade.made_at ?? '').slice(0, 10) || null,
        side, horizon: h.ends_on, ends_on: h.ends_on, unit: 'return', status, graded_on: today, ...extra })
    const base = { ...common('unpriced'), trade: trade.id, symbol: trade.symbol, made_at: trade.made_at, ends_on: h.ends_on, verdict: h.verdict,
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
        ...base, ...common('graded', { ret: ret / 100, benchmark: { name: STOCK.BENCHMARK.name, ret: spyRet / 100 }, edge: way ? (vs * way) / 100 : null }), basis: 'priced', entry: { day: entry.day, price: r2(entry.price), spy: r2(entry.spy) }, end: { price: r2(px), spy: r2(spy) },
        return_pct: r2(ret), spy_return_pct: r2(spyRet), vs_spy: r2(vs), signed: way ? r2(vs * way) : null, right: way ? vs * way > 0 : null,
        pt_at_end: up === null ? null : up ? px >= pt : px <= pt, pt_touched: touched,
        ...(f !== 1 ? { split_factor: f, pt_split_adjusted: r2(pt) } : {}),
    }
}

/** His graded question rows (the one table) → the scorer's two inputs: the odds published (`p`) and his raw (`p_raw`). Pure. */
export function questionRows(rows) {
    return { said: rows.filter(r => typeof r.p === 'number'), raw: rows.filter(r => typeof r.p_raw === 'number').map(r => ({ ...r, p: r.p_raw })) }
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

const _deps = {
    read: () => situationDb(), write: () => situationWriteDb(),
    bars: (s, from, to) => getTickerAggregates(s, { timeSpan: 'day', multiplier: 1, from, to }).catch(() => null),
    refit: () => refitCalibration('prometheus'),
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
        const done = new Set((await wdb.collection(GRADES).find({ writer: 'prometheus' }, { projection: { _id: 1 } }).toArray()).map(r => String(r._id).replace(/^prometheus\|/, '')))
        const trades = await db.collection(TRADES).find({ model: { $ne: 'code' }, 'horizons.ends_on': { $lt: today } }, { projection: { _id: 0 } }).toArray()
        const spyCache = new Map()
        for (const t of trades) {
            const due = (t.horizons ?? []).filter(h => h.ends_on < today && !done.has(`${t.id}|${h.ends_on}`))
            if (!due.length) continue
            const from = String(t.made_at).slice(0, 10), to = due.map(h => h.ends_on).sort().at(-1)
            const end = new Date(Date.parse(`${to}T00:00:00Z`) + 5 * DAY_MS).toISOString().slice(0, 10)
            const bars = await deps.bars(t.symbol, from, end)
            const key = `${from}|${end}`
            if (!spyCache.has(key)) spyCache.set(key, await deps.bars(STOCK.BENCHMARK.symbol, from, end))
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
 * THE ADMIN'S READ → `{ questions: { said, raw }, horizons, by_verdict, calibration }`. Never throws: a part that
 * cannot be read is `{ error }`.
 */
export async function gradesCard(deps = _deps) {
    try {
        const db = await deps.read()
        const [qrows, rows, cal] = await Promise.all([
            db.collection(FORECASTS).find({ writer: 'prometheus', outcome: { $in: [0, 1] } }, { projection: { _id: 0 } }).toArray(),
            (await deps.write()).collection(GRADES).find({ writer: 'prometheus' }, { projection: { _id: 0 } }).toArray(),
            loadCalibration('prometheus').catch(() => null),
        ])
        const q = questionRows(qrows)
        return {
            questions: { said: nodeScores(q.said).all, raw: nodeScores(q.raw).all },
            calls: callSummary(rows).prometheus ?? null,
            horizons: horizonSummary(rows),
            by_verdict: Object.fromEntries(['buy', 'hold', 'sell'].map(v => [v, horizonSummary(rows.filter(r => r.verdict === v))])),
            calibration: cal,
        }
    } catch (err) {
        return { error: err.message }
    }
}
