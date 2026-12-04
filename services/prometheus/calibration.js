// HIS ODDS, CALIBRATED (docs/design/prometheus-company-layer.md §3, §10; state-chain.md §8.1). Code, arithmetic on his
// graded record — "his 70% came true 55%":
//
//   the record   every answer of his RESOLVED questions (the network's company records, `by: prometheus`): the RAW odds he
//                wrote (`p_raw`) and whether it happened (1 / 0);
//   the fit      PLATT SCALING — logit(true) = a · logit(his) + b — by weighted logistic regression, recent cases weighing
//                more (a half-life of HALF_LIFE_DAYS);
//   the shrink   toward no correction while the record is small: a, b pulled to 1, 0 by n / (n + SHRINK_N);
//   the gate     nothing applies under MIN_QUESTIONS resolved questions — until then his odds pass as he wrote them.
//
// Every fit is LOGGED (`prometheus_calibration`: the parameters, n, when, and the one before), SHOWN (the admin's read,
// grading.js) and REVERSIBLE (`off: true` on the document — the correction stops at the next run; Roy is told in the
// fitting log line). A question keeps both numbers: `p_raw` his, the node's `p` the calibrated one.

import { getDb } from '../../providers/mongodb.provider.js'
import { situationDb } from '../situation/sourceDb.js'
import { CNODES } from '../situation/companyNetDb.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusCalibration]'
export const COLLECTION = 'situation_prometheus_calibration'
const DOC_ID = 'questions'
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

let _params = null   // { a, b, n } in force, or null: none

/** The correction in force (tests; a run sets it from loadCalibration). */
export function _setParams(p) { _params = p }

/** One chance through the correction in force → a probability (his own when there is none). Pure but for the module's params. */
export function calibrate(p, params = _params) {
    if (!params || !(p > 0 && p < 1)) return p
    return Math.round(clamp(sigmoid(params.a * logit(clamp(p)) + params.b)) * 10000) / 10000
}

/**
 * His record → `[{ p, hit, w }]`, one row an answer of each resolved question of his: `p` his raw odds, `hit` 1 when it
 * happened, `w` the recency weight on `today`. Pure.
 */
export function recordRows(nodes, today) {
    const rows = []
    for (const n of nodes) {
        if (n.status !== 'resolved' || !n.resolved?.option || !n.p_raw) continue
        const age = Math.max(0, (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${n.resolved.on}T00:00:00Z`)) / DAY_MS)
        const w = 0.5 ** (age / HALF_LIFE_DAYS)
        for (const [key, p] of Object.entries(n.p_raw)) if (typeof p === 'number') rows.push({ p: clamp(p), hit: key === n.resolved.option ? 1 : 0, w })
    }
    return rows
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
export function fitCalibration(nodes, today) {
    const resolved = nodes.filter(n => n.status === 'resolved' && n.resolved?.option && n.p_raw)
    const rows = recordRows(resolved, today)
    const raw = plattFit(rows)
    const questions = resolved.length
    const k = questions / (questions + SHRINK_N)
    const a = raw ? 1 + (raw.a - 1) * k : 1, b = raw ? raw.b * k : 0
    return { a: Math.round(a * 1e4) / 1e4, b: Math.round(b * 1e4) / 1e4, n: rows.length, questions, applies: Boolean(raw) && questions >= MIN_QUESTIONS, raw }
}

const _deps = { own: () => getDb(), net: () => situationDb(), today: () => new Date().toISOString().slice(0, 10) }
export function _setDeps(d) { Object.assign(_deps, d) }

/** The correction in force, read once a run → sets it for calibrate() and returns it (null: none, off, or unread). Never throws. */
export async function loadCalibration(deps = _deps) {
    try {
        // From the NETWORK's database (a `situation_` collection — sourceDb): a reader runs with the source's correction.
        const doc = await (await deps.net()).collection(COLLECTION).findOne({ _id: DOC_ID })
        _params = doc && !doc.off && doc.applies ? { a: doc.a, b: doc.b, n: doc.n } : null
    } catch (err) {
        logger.warn(LOG, 'the correction could not be read: his odds pass as written this run', err.message)
        _params = null
    }
    return _params
}

/**
 * Refit from his record and store it (the grading pass, grading.js) → the stored fit. The one before is kept beside
 * (`prev`); `off` is left as Roy set it. Never throws (a failed refit keeps the last).
 */
export async function refitCalibration(deps = _deps) {
    try {
        const today = deps.today()
        const nodes = await (await deps.net()).collection(CNODES).find({ by: 'prometheus', status: 'resolved' }, { projection: { _id: 0, status: 1, resolved: 1, p_raw: 1 } }).toArray()
        const fit = fitCalibration(nodes, today)
        const coll = (await deps.own()).collection(COLLECTION)
        const prev = await coll.findOne({ _id: DOC_ID }, { projection: { _id: 0, prev: 0 } })
        const doc = { a: fit.a, b: fit.b, n: fit.n, questions: fit.questions, applies: fit.applies, fitted_on: today, raw: fit.raw }
        await coll.updateOne({ _id: DOC_ID }, { $set: { ...doc, prev: prev ?? null } }, { upsert: true })
        if (fit.applies && (!prev?.applies || Math.abs(prev.a - fit.a) > 0.05 || Math.abs(prev.b - fit.b) > 0.05)) {
            logger.info(LOG, `HIS ODDS ARE CORRECTED (Roy: set off: true on ${COLLECTION}/${DOC_ID} to stop it)`, { a: fit.a, b: fit.b, questions: fit.questions, e70: calibrate(0.7, fit) })
        }
        return doc
    } catch (err) {
        logger.warn(LOG, 'the refit failed: the last one stands', err.message)
        return null
    }
}
