// A WRITER'S OWN ODDS, CALIBRATED — ONE STEP FOR EVERY WRITER (one-source.md §2.2, build step 6; first built for
// Prometheus: prometheus-company-layer.md §3, §10; state-chain.md §8.1). A writer who gives his OWN odds — Prometheus,
// Proteus (WRITERS) — has them corrected by his own graded record, "his 70% came true 55%"; the network's model odds
// (giveOdds) are not a writer's own and pass as given. Code, arithmetic:
//
//   the record   every answer of his RESOLVED questions — his rows of the ONE grading table (situation_forecasts, by
//                `writer`; one-source.md §2.8): the RAW odds he wrote (`p_raw`) and whether it happened (1 / 0);
//   the fit      PLATT SCALING — logit(true) = a · logit(his) + b — by weighted logistic regression, recent cases weighing
//                more (a half-life of HALF_LIFE_DAYS);
//   the shrink   toward no correction while the record is small: a, b pulled to 1, 0 by n / (n + SHRINK_N);
//   the gate     nothing applies under MIN_QUESTIONS resolved questions — until then his odds pass as he wrote them.
//
// Every fit is LOGGED (`situation_calibration`, one document a writer: the parameters, n, when, and the one before),
// SHOWN (each writer's admin read) and REVERSIBLE (`off: true` on his document — the correction stops at his next run;
// Roy is told in the fitting log line). A question keeps both numbers: `p_raw` his, the node's `p` the calibrated one.
// A question's answers are corrected each and summed back to 1 (calibrateAnswers).

import { getDb } from '../../providers/mongodb.provider.js'
import { situationDb } from './sourceDb.js'
import { FORECASTS } from './grades.js'
import { logger } from '../logger.service.js'

const LOG = '[calibration]'
export const COLLECTION = 'situation_calibration'
/** The writers whose own odds are corrected (one document each, `_id` the writer). */
export const WRITERS = Object.freeze(['prometheus', 'proteus'])
/** Resolved questions of his before a correction applies. */
export const MIN_QUESTIONS = 40
/** The shrink's weight: at SHRINK_N cases the fit counts half. */
export const SHRINK_N = 60
export const HALF_LIFE_DAYS = 180
/** A corrected chance stays inside these (never certain). */
const FLOOR = 0.01, CEIL = 0.99
const DAY_MS = 86_400_000

const logit = (p) => Math.log(p / (1 - p))
const sigmoid = (x) => 1 / (1 + Math.exp(-x))
const clamp = (p) => Math.min(CEIL, Math.max(FLOOR, p))

const _params = new Map()   // writer → { a, b, n } in force (none: his odds pass as written)

/** The correction in force for a writer (tests; a run sets it from loadCalibration). */
export function _setParams(writer, p) { if (p) _params.set(writer, p); else _params.delete(writer) }
/** The correction in force for a writer, or null. */
export const paramsOf = (writer) => _params.get(writer) ?? null

/** One chance through a correction (`params` { a, b }; null: none) → a probability. Pure. */
export function calibrate(p, params = null) {
    if (!params || !(p > 0 && p < 1)) return p
    return Math.round(clamp(sigmoid(params.a * logit(clamp(p)) + params.b)) * 10000) / 10000
}

/** A question's answers' chances through a correction, summed back to 1 (no correction: as written). Pure. */
export function calibrateAnswers(ps = [], params = null) {
    if (!params) return [...ps]
    const c = ps.map(p => calibrate(p, params))
    const sum = c.reduce((t, p) => t + p, 0)
    return sum > 0 ? c.map(p => Math.round((p / sum) * 10000) / 10000) : [...ps]
}

/** His graded rows that carry his raw odds. Pure. */
const withRaw = (rows) => rows.filter(r => typeof r.p_raw === 'number' && (r.outcome === 0 || r.outcome === 1) && !r.absent)

/**
 * His record → `[{ p, hit, w }]`, one row an answer of each resolved question of his (graded rows, grades.questionRows):
 * `p` his raw odds, `hit` 1 when it happened, `w` the recency weight on `today`. Pure.
 */
export function recordRows(rows, today) {
    return withRaw(rows).map(r => {
        const age = Math.max(0, (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.resolved_on}T00:00:00Z`)) / DAY_MS)
        return { p: clamp(r.p_raw), hit: r.outcome, w: Number.isFinite(age) ? 0.5 ** (age / HALF_LIFE_DAYS) : 1 }
    })
}

/**
 * Platt scaling by weighted Newton steps → `{ a, b }` (the fit as it stands, unshrunk), or null when it cannot be fitted
 * (no rows, or one outcome only). Pure.
 */
export function plattFit(rows, { steps = 50 } = {}) {
    if (!rows.length || rows.every(r => r.hit === rows[0].hit)) return null
    let a = 1, b = 0
    for (let i = 0; i < steps; i++) {
        let ga = 0, gb = 0, haa = 0, hab = 0, hbb = 0
        for (const r of rows) {
            const x = logit(r.p), q = sigmoid(a * x + b), d = r.w * (q - r.hit), v = r.w * q * (1 - q)
            ga += d * x; gb += d; haa += v * x * x; hab += v * x; hbb += v
        }
        // A tiny ridge keeps a perfectly separated record finite.
        haa += 1e-6; hbb += 1e-6
        const det = haa * hbb - hab * hab
        if (!(Math.abs(det) > 1e-12)) break
        const da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det
        a -= da; b -= db
        if (Math.abs(da) < 1e-7 && Math.abs(db) < 1e-7) break
    }
    return Number.isFinite(a) && Number.isFinite(b) ? { a, b } : null
}

/**
 * The correction from his record → `{ a, b, n, questions, applies, raw }`: the fit SHRUNK toward none by
 * questions / (questions + SHRINK_N); `applies` once MIN_QUESTIONS questions are resolved. Pure.
 */
export function fitCalibration(graded, today) {
    const rows = recordRows(graded, today)
    const raw = plattFit(rows)
    const questions = new Set(withRaw(graded).map(r => r.node_id)).size
    const k = questions / (questions + SHRINK_N)
    const a = raw ? 1 + (raw.a - 1) * k : 1, b = raw ? raw.b * k : 0
    return { a: Math.round(a * 1e4) / 1e4, b: Math.round(b * 1e4) / 1e4, n: rows.length, questions, applies: Boolean(raw) && questions >= MIN_QUESTIONS, raw }
}

const _deps = { own: () => getDb(), net: () => situationDb(), today: () => new Date().toISOString().slice(0, 10) }
export function _setDeps(d) { Object.assign(_deps, d) }

/** A writer's correction in force, read once a run → put in force (paramsOf) and returned (null: none, off, or unread). Never throws. */
export async function loadCalibration(writer, deps = _deps) {
    try {
        // From the NETWORK's database (a `situation_` collection — sourceDb): a reader runs with the source's correction.
        const doc = await (await deps.net()).collection(COLLECTION).findOne({ _id: writer })
        _setParams(writer, doc && !doc.off && doc.applies ? { a: doc.a, b: doc.b, n: doc.n } : null)
    } catch (err) {
        logger.warn(LOG, `${writer}: the correction could not be read — his odds pass as written this run`, err.message)
        _setParams(writer, null)
    }
    return paramsOf(writer)
}

/**
 * Refit a writer's correction from his record and store it (his grading pass) → the stored fit. The one before is kept
 * beside (`prev`); `off` is left as Roy set it. Never throws (a failed refit keeps the last).
 */
export async function refitCalibration(writer, deps = _deps) {
    try {
        if (!WRITERS.includes(writer)) throw new Error(`no such writer: ${writer}`)
        const today = deps.today()
        const graded = await (await deps.net()).collection(FORECASTS).find({ writer, outcome: { $in: [0, 1] } }, { projection: { _id: 0, node_id: 1, p_raw: 1, outcome: 1, resolved_on: 1, absent: 1 } }).toArray()
        const fit = fitCalibration(graded, today)
        const coll = (await deps.own()).collection(COLLECTION)
        const prev = await coll.findOne({ _id: writer }, { projection: { _id: 0, prev: 0 } })
        const doc = { writer, a: fit.a, b: fit.b, n: fit.n, questions: fit.questions, applies: fit.applies, fitted_on: today, raw: fit.raw }
        await coll.updateOne({ _id: writer }, { $set: { ...doc, prev: prev ?? null } }, { upsert: true })
        if (fit.applies && (!prev?.applies || Math.abs(prev.a - fit.a) > 0.05 || Math.abs(prev.b - fit.b) > 0.05)) {
            logger.info(LOG, `${writer.toUpperCase()}'S ODDS ARE CORRECTED (Roy: set off: true on ${COLLECTION}/${writer} to stop it)`, { a: fit.a, b: fit.b, questions: fit.questions, e70: calibrate(0.7, fit) })
        }
        return doc
    } catch (err) {
        logger.warn(LOG, `${writer}: the refit failed — the last one stands`, err.message)
        return null
    }
}
