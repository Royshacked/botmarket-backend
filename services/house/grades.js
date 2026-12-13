// ONE GRADING SYSTEM (docs/design/one-source.md §2.8, §6 answer 5; build step 1). Roy, 2026-12-07: "same system for all
// with helpers for special cases". Every layer's grades go through here; what is special to a layer stays its helper.
//
//   QUESTIONS  every question of every layer, when answered, is rows in ONE table (`situation_forecasts`): one row an option
//              — the odds it had, whether it happened (outcome 1 / 0), WHO wrote it (`writer`) and its layer. The main
//              network logs a row each time a run SETS its odds (store.saveRun, graded by store.gradeForecasts); the
//              company side's questions (company, Prometheus, Proteus) are graded here once answered, on their FIRST
//              odds as published (`first_p`; Proteus: his hand-in's), their writer's raw odds beside (`p_raw`). A
//              writer's helper column rides on the row (Proteus's blind base rate: `base`). ONE scorer: nodeScores —
//              Brier against equal odds, calibration per 20-point bucket, and against the base rate where a row has one.
//   CALLS      every graded CALL, in ONE table (`situation_call_grades`), one row a call and horizon, in one shape:
//              `{ writer, kind, symbol, made_on, side, horizon, unit, status, ret, benchmark: { name, ret }, edge, right }`
//              — `edge` is the call's result against ITS benchmark on its own side (a helper per writer: a company call
//              against its basket, Prometheus's trade against SPY, Proteus's setup in R against his blind setup). ONE
//              summary (callSummary): hit rate, mean edge, its t and both halves, per writer (units never mixed).
// A row is written once; a pass that runs again skips it.

import { situationDb, situationWriteDb } from './sourceDb.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.grades]'
export const FORECASTS = 'situation_forecasts'
export const CALLS = 'situation_call_grades'
/** Who writes a question or a call. A main-network row from before step 1 has none: the network's. */
// `forecast` the network of docs/design/network-architecture.md (services/network/), `forecast_control` its control (§11);
// `network` the old situation network's rows, kept as they are.
export const WRITERS = Object.freeze(['network', 'user', 'company', 'prometheus', 'proteus', 'forecast', 'forecast_control'])
export const BUCKET_EDGES = Object.freeze([0, 0.2, 0.4, 0.6, 0.8, 1.0001])

export const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
export const tstat = (xs) => {
    if (xs.length < 3) return null
    const m = mean(xs), sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
    return sd > 0 ? m / (sd / Math.sqrt(xs.length)) : null
}
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null)

/** A row's writer (a main-network row from before step 1 has none). Pure. */
export const writerOf = (row) => row?.writer ?? 'network'

// ─── QUESTIONS ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * THE ONE SCORER. Graded forecast rows → Brier vs equal odds, calibration and the question count, per group (`accepted`:
 * the model's numbers that stood, `overridden`: the model's numbers Roy replaced, `roy`: his, `all`). A row:
 * `{ run_id, node_id, option, p, set_by, llm_p, outcome, base? }`; a question counts once however many times its numbers
 * were logged. Rows with a `base` (a writer's base rate for that option) are also scored against it (`base`). Pure.
 */
export function nodeScores(rows) {
    const graded = rows.filter(r => r.outcome === 0 || r.outcome === 1)
    const k = new Map()
    for (const r of graded) { const key = `${r.run_id}|${r.node_id}`; k.set(key, (k.get(key) ?? 0) + 1) }
    const groups = {
        accepted: graded.filter(r => r.set_by === 'llm').map(r => ({ ...r, use: r.p })),
        overridden: graded.filter(r => r.set_by === 'roy' && typeof r.llm_p === 'number').map(r => ({ ...r, use: r.llm_p })),
        roy: graded.filter(r => r.set_by === 'roy').map(r => ({ ...r, use: r.p })),
    }
    const score = (xs) => {
        if (!xs.length) return { questions: 0, rows: 0, brier: null, equal_odds: null, calibration: [] }
        const brier = mean(xs.map(r => (r.use - r.outcome) ** 2))
        const eq = mean(xs.map(r => (1 / (k.get(`${r.run_id}|${r.node_id}`) ?? 2) - r.outcome) ** 2))
        const calibration = []
        for (let i = 0; i < BUCKET_EDGES.length - 1; i++) {
            const lo = BUCKET_EDGES[i], hi = BUCKET_EDGES[i + 1]
            const b = xs.filter(r => r.use >= lo && r.use < hi)
            calibration.push({ from: lo, to: Math.min(1, hi), n: b.length, said: mean(b.map(r => r.use)), happened: mean(b.map(r => r.outcome)) })
        }
        const out = { questions: new Set(xs.map(r => r.node_id)).size, rows: xs.length, brier, equal_odds: eq, calibration }
        // A writer's base rate (a helper column): the same rows, his odds against it.
        const wb = xs.filter(r => typeof r.base === 'number')
        if (wb.length) out.base = { questions: new Set(wb.map(r => r.node_id)).size, rows: wb.length, brier: mean(wb.map(r => (r.use - r.outcome) ** 2)), brier_base: mean(wb.map(r => (r.base - r.outcome) ** 2)) }
        return out
    }
    return { accepted: score(groups.accepted), overridden: score(groups.overridden), roy: score(groups.roy), all: score(graded.map(r => ({ ...r, use: r.p }))) }
}

/**
 * ONE ANSWERED QUESTION → its graded rows, one an option (pure). `key` identifies the question for good (its node id; an
 * old Proteus question without a node, his doc's key); `odds` `{ option: p }` the odds graded (first as published);
 * `raw` the writer's own beside (or null); `base` a base rate `{ option: p }` (or null); `option` what happened. An answer
 * the odds lacked is one row more at 0 (`absent`), as the main network grades it.
 */
export function questionRows({ key, node_id = null, writer, layer = 'company', kind = null, odds, raw = null, base = null, option, on, set_by = 'llm', resolve_by = null, symbol = null }) {
    if (!key || !option || !odds || !WRITERS.includes(writer)) return []
    const id = node_id ?? key
    const row = (o, p, extra = {}) => ({
        forecast_id: `q|${key}|${o}`, run_id: `q|${key}`, node_id: id, option: o, p, set_by, llm_p: null, reviewed: false,
        resolve_by, outcome: o === option ? 1 : 0, resolved_on: on, brier: (p - (o === option ? 1 : 0)) ** 2, layer, writer, kind, symbol,
        p_raw: typeof raw?.[o] === 'number' ? raw[o] : null, base: typeof base?.[o] === 'number' ? base[o] : null, ...extra,
    })
    const rows = Object.entries(odds).filter(([, p]) => typeof p === 'number').map(([o, p]) => row(o, p))
    if (rows.length && !(option in odds)) rows.push(row(option, 0, { absent: true }))
    return rows
}

/** A company-side question (company, Prometheus, Proteus; `situation_company_nodes`) answered → its rows; `base` a writer's base rate per option, beside. Pure. */
export function nodeRows(n, { base = null } = {}) {
    if (n?.status !== 'resolved' || !n.resolved?.option) return []
    const odds = n.first_p ?? Object.fromEntries((n.options ?? []).map(o => [o.key, o.p]))
    const writer = WRITERS.includes(n.by) ? n.by : 'company'
    return questionRows({ key: n.node_id, node_id: n.node_id, writer, layer: 'company', kind: n.earnings?.kind ?? n.proteus?.kind ?? null, odds, raw: n.p_raw ?? null, base,
        option: n.resolved.option, on: n.resolved.on ?? null, set_by: n.set_by === 'roy' ? 'roy' : 'llm', resolve_by: n.resolve_by ?? null, symbol: n.earnings?.symbol ?? n.about?.[0] ?? null })
}

const _deps = { read: () => situationDb(), write: () => situationWriteDb() }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/** Rows stored, each once (a row already there is left as it is). → how many were new. Throws on a failed write. */
export async function putQuestionRows(rows, deps = _deps) {
    if (!rows.length) return 0
    const coll = (await deps.write()).collection(FORECASTS)
    let n = 0
    for (const r of rows) {
        const w = await coll.updateOne({ forecast_id: r.forecast_id }, { $setOnInsert: r }, { upsert: true })
        if (w?.upsertedCount) n++
    }
    return n
}

/** Call rows stored, each once (a row already there is left as it is: a graded call is never graded again). → how many were new. Throws on a failed write. */
export async function putCallRows(rows, deps = _deps) {
    if (!rows.length) return 0
    const coll = (await deps.write()).collection(CALLS)
    let n = 0
    for (const r of rows) {
        const w = await coll.updateOne({ _id: r._id }, { $setOnInsert: r }, { upsert: true })
        if (w?.upsertedCount) n++
    }
    return n
}

/** The company side's questions just answered → graded (`base` Map node id → a base rate). → how many rows were new. Never throws. */
export async function gradeNodes(nodes, deps = _deps, { base = null } = {}) {
    try {
        return await putQuestionRows(nodes.flatMap(n => nodeRows(n, { base: base?.get(n.node_id) ?? null })), deps)
    } catch (err) {
        logger.warn(LOG, 'questions not graded', err.message)
        return 0
    }
}

/** Graded rows → the scorer's card: all, per writer and per layer. Pure. */
export function questionCard(rows) {
    const by = (f) => { const m = {}; for (const r of rows) { const k = f(r); (m[k] ??= []).push(r) } return Object.fromEntries(Object.entries(m).map(([k, xs]) => [k, nodeScores(xs).all])) }
    return { all: nodeScores(rows).all, by_writer: by(writerOf), by_layer: by(r => r.layer ?? 'macro') }
}

// ─── CALLS ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The two ways a call can face (a HOLD faces neither: graded, never right or wrong). */
export const SIDES = Object.freeze(['long', 'short'])

/**
 * One call's row in the common shape (pure). `edge` the call's result against its benchmark on its own side, a fraction (unit `return`) or R (unit `R`) (a long's
 * excess, a short's minus it; in R for a setup); `right` edge > 0 for a call with a side. `detail` the writer's own fields.
 */
export function callRow({ id, writer, kind, symbol, made_on, side = null, horizon, ends_on = null, unit = 'return', status = 'graded', ret = null, benchmark = null, edge = null, graded_on = null, detail = {} }) {
    return {
        _id: `${writer}|${id}`, writer, kind, symbol: symbol ?? null, made_on: made_on ?? null, side: SIDES.includes(side) ? side : null, horizon, ends_on, unit, status,
        ret: Number.isFinite(ret) ? ret : null, benchmark: benchmark ?? null, edge: Number.isFinite(edge) ? edge : null,
        right: SIDES.includes(side) && Number.isFinite(edge) ? edge > 0 : null, graded_on, ...detail,
    }
}

/** A list of edges, oldest first → its mean, t and the two halves (spreadSummary's shape). Pure. */
export function edgeSummary(xs) {
    const half = Math.floor(xs.length / 2)
    return { n: xs.length, mean: mean(xs), t: tstat(xs), first_half: mean(xs.slice(0, half)), second_half: mean(xs.slice(half)) }
}

/**
 * THE ONE CALL SUMMARY: graded rows (status `graded`) → per writer: `{ unit, n, called, right, hit_rate, edge (mean, t,
 * halves), long, short, holds, open, lost }`. Each writer apart (a percent and an R are never averaged together). Pure.
 */
export function callSummary(rows) {
    const out = {}
    const byWriter = new Map()
    for (const r of rows) { const w = r.writer ?? 'unknown'; if (!byWriter.has(w)) byWriter.set(w, []); byWriter.get(w).push(r) }
    for (const [w, xs] of byWriter) {
        const graded = xs.filter(r => r.status === 'graded').sort((a, b) => String(a.made_on).localeCompare(String(b.made_on)))
        const sided = graded.filter(r => r.side && r.edge != null)
        const part = (ys) => ({ n: ys.length, right: ys.filter(r => r.right).length, hit_rate: ys.length ? r3(ys.filter(r => r.right).length / ys.length) : null, edge: edgeSummary(ys.map(r => r.edge)) })
        out[w] = {
            ...part(sided), unit: graded[0]?.unit ?? xs[0]?.unit ?? null, n: graded.length, called: sided.length,
            long: part(sided.filter(r => r.side === 'long')), short: part(sided.filter(r => r.side === 'short')),
            holds: graded.length - sided.length, open: xs.filter(r => r.status === 'open').length, lost: xs.filter(r => ['lost', 'unpriced'].includes(r.status)).length,
        }
    }
    return out
}

/** A writer's call rows (`filter` more). */
export async function readCallRows(writer, filter = {}, deps = _deps) {
    return (await deps.write()).collection(CALLS).find({ ...(writer ? { writer } : {}), ...filter }).toArray()
}

/**
 * THE ONE CARD (admin): every writer's questions and calls → `{ questions: questionCard, calls: callSummary }`. Never
 * throws: a part that cannot be read is `{ error }`.
 */
export async function gradesCard(deps = _deps) {
    const out = {}
    try { out.questions = questionCard(await (await deps.read()).collection(FORECASTS).find({ outcome: { $in: [0, 1] } }, { projection: { _id: 0 } }).toArray()) } catch (err) { out.questions = { error: err.message } }
    try { out.calls = callSummary(await readCallRows(null, {}, deps)) } catch (err) { out.calls = { error: err.message } }
    return out
}
