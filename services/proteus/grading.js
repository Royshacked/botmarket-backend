// HIS GRADES (docs/design/proteus-setup-layer.md §6 7; build step 6). Declared before the start, nothing tuned to results:
//
//   his QUESTIONS   resolved by code on the bars (resolveQuestion); his odds scored (Brier) against THE BLIND BASE RATE —
//                   the same question replayed on the stock's own past (the same levels in % of the close, the same length
//                   in sessions, starts every REPLAY_STEP sessions over the REPLAY_YEARS before; a report reaction on its
//                   past reports) — computed here, stored with the grade, never shown to him (§3 6);
//   his SETUPS      each horizon of each setup doc (live or superseded) as paper trades (track.js), once every scenario
//                   is over: his result in R — `alternatives`: the first to fill (the rest cancelled), `together`: the
//                   mean of all (each a part of the risk; an unfilled one 0R), no setup or no fill: 0R — against THE
//                   BLIND SETUP stored on the doc (code's levels, in at once): `added` = his − the blind's. A superseded
//                   doc's scenarios unfilled by then are cancelled; a filled one runs to its exits;
//   apart           longs and shorts, each scale, and apart from Prometheus's grades.
// One row a question and one a horizon, in `situation_proteus_grades`, written once. Daily, from his tick. Never throws.

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { COLLECTION as SETUPS } from './store.js'
import { trackScenario, rowsOf, weekClosed } from './track.js'
import { atrSeries } from './facts.js'
import { fmpDaily } from '../stockProfile.service.js'
import { getEarningsRowsRaw } from '../../providers/fmp.provider.js'
import { logger } from '../logger.service.js'

const LOG = '[proteusGrades]'
export const GRADES = 'situation_proteus_grades'
export const REPLAY_YEARS = 5, REPLAY_STEP = 5, MIN_REPLAYS = 20
/** The ATR ratio a `calm` question counts as calm. */
export const CALM_X = 1.1
const FINAL = ['closed', 'died', 'expired', 'cancelled']
const DAY_MS = 86_400_000
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null)
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null)
const mean = (xs) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null)
const median = (xs) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null }
const past = (x, level, dir) => (dir === 'over' ? x > level : x < level)

/** The ATR ratio at every row: ATR(14) ÷ its median over the 252 before. Pure. */
export function atrRatios(rows) {
    const a = atrSeries(rows)
    return a.map((v, i) => { const m = median(a.slice(Math.max(0, i - 252), i)); return Number.isFinite(v) && m > 0 ? v / m : null })
}

/** The answer a `first` question got on rows[from..to] (indexes), the levels as given → answer id; `none`'s if neither. */
function firstAnswer(q, rows, from, to, scale = 1) {
    for (let i = from; i <= to && i < rows.length; i++) {
        for (const a of q.answers) {
            if (a.none) continue
            if ((a.chart !== 'week' || weekClosed(rows, i)) && past(rows[i].close, a.level * scale, a.dir)) return a.id
        }
    }
    return q.answers.find(a => a.none)?.id ?? null
}
const reactionOf = (rows, i, atr) => {
    const ch = rows[i].close / rows[i - 1].close - 1, lim = atr[i - 1]
    if (!Number.isFinite(lim)) return null
    return ch > lim ? 'up' : ch < -lim ? 'down' : 'within'
}

/**
 * A question resolved on `rows` (rowsOf, reaching back a year before `as_of` for the ATR) → the answer id, or null while
 * it is open. `today` ET. Pure.
 */
export function resolveQuestion(q, rows, as_of, today) {
    const i0 = rows.findIndex(b => b.date > as_of)
    if (i0 < 0) return null
    const iBy = rows.findLastIndex(b => b.date <= q.by)
    if (q.kind === 'first') {
        const got = firstAnswer(q, rows, i0, iBy)
        const none = q.answers.find(a => a.none)?.id
        if (got !== none) return got
        return rows.at(-1).date >= q.by || today > q.by ? none : null
    }
    if (q.kind === 'reaction') {
        const i = rows.findIndex(b => b.date >= q.on)
        if (i < 1) return null
        return reactionOf(rows, i, atrSeries(rows))
    }
    if (q.kind === 'calm') {
        const ratio = atrRatios(rows)
        for (let i = i0; i <= iBy; i++) if (ratio[i] != null && ratio[i] <= CALM_X) return 'yes'
        return rows.at(-1).date >= q.by || today > q.by ? 'no' : null
    }
    return null
}

/**
 * THE BLIND BASE RATE: the same question on the stock's own past before `as_of` → `{ [answer]: share }` with `n`, or null
 * under MIN_REPLAYS. `reports` — past report dates (a report reaction is read on them: the larger move of the report's
 * day and the next, the hour unknown). Pure.
 */
export function baseRate(q, rows, as_of, { reports = [] } = {}) {
    const iNow = rows.findLastIndex(b => b.date <= as_of)
    if (iNow < 1) return null
    const counts = Object.fromEntries(q.answers.map(a => [a.id, 0]))
    let n = 0
    const len = Math.max(1, rows.filter(b => b.date > as_of && b.date <= q.by).length || sessions(as_of, q.by))
    const from = Math.max(1, iNow - REPLAY_YEARS * 252)
    if (q.kind === 'reaction') {
        const atr = atrSeries(rows)
        const days = q.report ? reports.filter(d => d < as_of) : null
        const idx = days ? days.map(d => rows.findIndex(b => b.date >= d)).filter(i => i > 15 && i < iNow) : rows.map((_, i) => i).filter(i => i >= Math.max(15, from) && i <= iNow)
        for (const i of idx) {
            let a = reactionOf(rows, i, atr)
            if (days && i + 1 <= iNow) {
                const b = reactionOf(rows, i + 1, atr)
                if (Math.abs(rows[i + 1].close / rows[i].close - 1) > Math.abs(rows[i].close / rows[i - 1].close - 1)) a = b
            }
            if (a && a in counts) { counts[a]++; n++ }
        }
        return n >= (days ? 4 : MIN_REPLAYS) ? { ...shares(counts, n), n, on: days ? 'past reports' : 'all sessions' } : null
    }
    const ratio = q.kind === 'calm' ? atrRatios(rows) : null
    const now = ratio?.[iNow]
    for (let s = from; s + len <= iNow; s += REPLAY_STEP) {
        if (q.kind === 'first') {
            const got = firstAnswer(q, rows, s + 1, s + len, rows[s].close / rows[iNow].close)
            if (got != null) { counts[got]++; n++ }
        } else if (q.kind === 'calm') {
            // Starts as wide as now (within a fifth): calm from where it is.
            if (!(ratio[s] != null && now != null && Math.abs(ratio[s] / now - 1) <= 0.2)) continue
            let yes = false
            for (let i = s + 1; i <= s + len; i++) if (ratio[i] != null && ratio[i] <= CALM_X) { yes = true; break }
            counts[yes ? 'yes' : 'no']++; n++
        }
    }
    return n >= MIN_REPLAYS ? { ...shares(counts, n), n, on: 'replays' } : null
}
const shares = (c, n) => ({ p: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, r3(v / n)])) })
function sessions(a, b) { let n = 0; for (let t = Date.parse(`${a}T12:00:00Z`) + DAY_MS; t <= Date.parse(`${b}T12:00:00Z`); t += DAY_MS) if (![0, 6].includes(new Date(t).getUTCDay())) n++; return n }
/** Brier over a question's answers. Pure. */
export const brier = (p, got) => r3(Object.entries(p).reduce((a, [k, v]) => a + ((v ?? 0) - (k === got ? 1 : 0)) ** 2, 0))

/** A scenario tracked, cut at the doc's supersession: unfilled by then → cancelled. Pure. */
export function trackCut(s, rows, { as_of, side, time_exit, cut = null }) {
    const t = trackScenario(s, rows, { as_of, side, time_exit })
    if (!cut) return t
    // Filled, or over, by the day the doc was superseded: it stands. Otherwise its order was withdrawn that day.
    if ((t.filled && t.filled.date <= cut) || (['died', 'expired'].includes(t.state) && t.died.date <= cut)) return t
    return { ...t, state: 'cancelled', filled: null, exit: null, r: null, died: { date: cut, why: 'superseded' } }
}

/**
 * One horizon of one doc graded → the row, or null while a scenario (or the blind) is still going. Pure.
 */
export function gradeHorizon(doc, h, rows, today) {
    const cut = doc.status === 'superseded' ? String(doc.superseded_at ?? '').slice(0, 10) || null : null
    const opts = { as_of: doc.as_of, side: h.side, time_exit: h.time_exit ?? h.ends_on }
    const tracks = Object.fromEntries((h.scenarios ?? []).map(s => [s.id, trackCut(s, rows, { ...opts, cut })]))
    const blind = h.blind ? trackScenario(h.blind, rows, opts) : null
    const over = (t) => FINAL.includes(t.state)
    const horizonEnded = today > (h.time_exit ?? h.ends_on)
    if (!Object.values(tracks).every(over) && !horizonEnded) return null
    if (blind && !over(blind) && !horizonEnded) return null
    let his = 0
    const filled = Object.entries(tracks).filter(([, t]) => t.filled && t.state === 'closed')
    if (h.setup && filled.length) {
        if (h.relation === 'together') his = Object.values(tracks).reduce((a, t) => a + (t.state === 'closed' ? t.r : 0), 0) / Object.keys(tracks).length
        else his = filled.sort(([, a], [, b]) => a.filled.date.localeCompare(b.filled.date))[0][1].r
    }
    const blindR = blind?.state === 'closed' ? blind.r : null
    return {
        _id: `${doc.id}|${h.key}`, type: 'horizon', setup_id: doc.id, symbol: doc.symbol, made_at: doc.made_at, key: h.key, side: h.side,
        scale: h.scale ?? null, setup: h.setup, relation: h.relation ?? null, graded_on: today,
        his_r: r2(his), blind_r: r2(blindR), added: blindR == null ? null : r2(his - blindR),
        scenarios: Object.fromEntries(Object.entries(tracks).map(([id, t]) => {
            const s = h.scenarios.find(x => x.id === id)
            return [id, { state: t.state, filled: t.filled, exit: t.exit, died: t.died, r: t.r, odds: s.odds, ev: s.ev, target_first: t.exit ? t.exit.why === 'target' : null }]
        })),
        blind: blind ? { state: blind.state, exit: blind.exit, r: blind.r } : null,
    }
}

/** A question's row, or null while open. Pure. */
export function gradeQuestion(doc, h, q, rows, today, reports) {
    const got = resolveQuestion(q, rows, doc.as_of, today)
    if (got == null) return null
    const his = Object.fromEntries(q.answers.map(a => [a.id, a.odds]))
    const base = baseRate(q, rows, doc.as_of, { reports })
    return {
        _id: `${doc.id}|${h.key}|${q.id}`, type: 'question', setup_id: doc.id, symbol: doc.symbol, key: h.key, side: h.side, scale: h.scale ?? null,
        kind: q.kind, text: q.text, by: q.by, answer: got, his, base: base?.p ?? null, base_n: base?.n ?? null, base_on: base?.on ?? null,
        brier: brier(his, got), brier_base: base ? brier(base.p, got) : null, graded_on: today,
    }
}

/** The grades in numbers. Pure. */
export function summary(rows) {
    const hz = rows.filter(r => r.type === 'horizon'), qs = rows.filter(r => r.type === 'question')
    const sum = (xs) => {
        const withBlind = xs.filter(r => r.added != null)
        const sc = xs.flatMap(r => Object.values(r.scenarios ?? {}))
        const filled = sc.filter(s => s.state === 'closed')
        return {
            n: xs.length, setups: xs.filter(r => r.setup).length, his_r: r2(mean(xs.map(r => r.his_r))), blind_r: r2(mean(withBlind.map(r => r.blind_r))),
            added: r2(mean(withBlind.map(r => r.added))),
            scenarios: { n: sc.length, filled: filled.length, said_fill: r2(mean(sc.map(s => s.odds?.fill).filter(Number.isFinite))),
                target_first: filled.length ? r2(filled.filter(s => s.target_first).length / filled.length) : null,
                said_target_first: r2(mean(filled.map(s => s.odds?.target_first).filter(Number.isFinite))), mean_r: r2(mean(filled.map(s => s.r))) },
        }
    }
    const qBase = qs.filter(r => r.brier_base != null)
    return {
        horizons: { all: sum(hz), long: sum(hz.filter(r => r.side === 'long')), short: sum(hz.filter(r => r.side === 'short')),
            by_scale: Object.fromEntries(['short', 'swing', 'long', 'year'].map(s => [s, sum(hz.filter(r => r.scale === s))])) },
        questions: { n: qs.length, brier: r3(mean(qs.map(r => r.brier))), with_base: qBase.length, brier_his: r3(mean(qBase.map(r => r.brier))), brier_base: r3(mean(qBase.map(r => r.brier_base))),
            by_kind: Object.fromEntries(['first', 'reaction', 'calm'].map(k => { const x = qBase.filter(r => r.kind === k); return [k, { n: x.length, his: r3(mean(x.map(r => r.brier))), base: r3(mean(x.map(r => r.brier_base))) }] })) },
    }
}

const _deps = {
    read: () => situationDb(), write: () => situationWriteDb(),
    bars: async (s, from, to) => {
        const raw = await fmpDaily(s, { timeSpan: 'day', multiplier: 1, from, to })
        return (raw ?? []).map(b => ({ ...b, timestamp: b.timestamp > 1e12 ? Math.floor(b.timestamp / 1000) : b.timestamp }))
    },
    reports: async (s) => (await getEarningsRowsRaw(s, 40)).map(r => String(r.date ?? '').slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    now: () => new Date(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/** THE PASS → `{ ok, graded, waiting }`. Never throws. */
export async function gradePass(deps = _deps) {
    const out = { ok: true, graded: 0, waiting: 0 }
    try {
        const now = deps.now(), today = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
        const db = await deps.read(), wdb = await deps.write()
        const done = new Set((await wdb.collection(GRADES).find({}, { projection: { _id: 1 } }).toArray()).map(r => String(r._id)))
        const docs = await db.collection(SETUPS).find({ as_of: { $lt: today } }, { projection: { _id: 0 } }).toArray()
        const cache = new Map()
        for (const d of docs) {
            const pending = (d.horizons ?? []).filter(h => !done.has(`${d.id}|${h.key}`) || (h.questions ?? []).some(q => !done.has(`${d.id}|${h.key}|${q.id}`)))
            if (!pending.length) continue
            if (!cache.has(d.symbol)) {
                const from = Date.parse(`${d.as_of}T00:00:00Z`) - (REPLAY_YEARS + 1.5) * 365 * DAY_MS
                cache.set(d.symbol, {
                    rows: rowsOf(await deps.bars(d.symbol, from, now.getTime()).catch(() => [])),
                    reports: await Promise.resolve(deps.reports(d.symbol)).catch(() => []),
                })
            }
            const { rows, reports } = cache.get(d.symbol)
            if (!rows.length) { out.waiting++; continue }
            for (const h of pending) {
                const g = done.has(`${d.id}|${h.key}`) ? null : gradeHorizon(d, h, rows, today)
                if (g) { await wdb.collection(GRADES).replaceOne({ _id: g._id }, g, { upsert: true }); out.graded++ } else if (!done.has(`${d.id}|${h.key}`)) out.waiting++
                for (const q of h.questions ?? []) {
                    if (done.has(`${d.id}|${h.key}|${q.id}`)) continue
                    const gq = gradeQuestion(d, h, q, rows, today, reports)
                    if (gq) { await wdb.collection(GRADES).replaceOne({ _id: gq._id }, gq, { upsert: true }); out.graded++ } else out.waiting++
                }
            }
        }
        if (out.graded) logger.info(LOG, 'grades', out)
        return out
    } catch (err) {
        logger.warn(LOG, 'the grading pass failed', err.message)
        return { ...out, ok: false, reason: err.message }
    }
}

/** THE ADMIN'S READ → summary(rows) + the latest rows. Never throws. */
export async function gradesCard(deps = _deps) {
    try {
        const rows = await (await deps.write()).collection(GRADES).find({}, { projection: { _id: 0 } }).toArray()
        return { ...summary(rows), latest: rows.sort((a, b) => String(b.graded_on).localeCompare(String(a.graded_on))).slice(0, 30) }
    } catch (err) {
        return { error: err.message }
    }
}
