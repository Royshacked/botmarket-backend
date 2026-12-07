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
// ONE GRADING SYSTEM since one-source step 1 (one-source.md §2.8): a horizon is a row of the one call table
// (situation/grades.CALLS, writer `proteus`, unit R, benchmark his blind setup — `edge` = added); a question is rows of
// the one question table (situation_forecasts, writer `proteus`, his odds, the blind base rate the helper column `base`),
// scored by the one scorer. Each written once. Daily, from his tick. Never throws.
// His questions since state-chain.md §11.3 are the DOC's (once a name, `doc.questions`; a horizon's own on older docs):
// a question's answer also RESOLVES its node in the network (by code, from the bars — situation/answers.answerStored), first.

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { COLLECTION as SETUPS } from './store.js'
import { trackScenario, rowsOf, weekClosed, cancelAlternatives, closedOnly } from './track.js'
import { firstCloseAfter, nextWeekday } from './model.js'
import { atrSeries } from './facts.js'
import { fmpDaily } from '../stockProfile.service.js'
import { fetchEarningsCalendarByDate } from '../../providers/finnhub.provider.js'
import { CALLS, FORECASTS, callRow, questionRows, putQuestionRows, nodeScores } from '../situation/grades.js'
import { answerStored, dropStored } from '../situation/answers.js'
import { CNODES } from '../situation/companyNetDb.js'
import { latestRun, readRunKept } from '../situation/store.js'
import { logger } from '../logger.service.js'
import { refitCalibration } from '../situation/calibration.js'

const LOG = '[proteusGrades]'
/** His horizons' grades: the one call table (rows `proteus|…`). */
export const GRADES = CALLS
export const REPLAY_YEARS = 5, REPLAY_STEP = 5, MIN_REPLAYS = 20
/** A reaction to an event with no day (`upon`) whose question is not answered this many days past its deadline is void. */
export const UPON_GRACE_DAYS = 10
/** The ATR ratio a `calm` question counts as calm. */
export const CALM_X = 1.1
const FINAL = ['closed', 'died', 'expired', 'cancelled']
const DAY_MS = 86_400_000
const etDate = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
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
 * under MIN_REPLAYS. `reports` — past reports `{ date, hour }` (a report reaction is read on each one's first close). Pure.
 */
export function baseRate(q, rows, as_of, { reports = [] } = {}) {
    const iNow = rows.findLastIndex(b => b.date <= as_of)
    if (iNow < 1) return null
    const counts = Object.fromEntries(q.answers.map(a => [a.id, 0]))
    let n = 0
    // The question's whole length, whatever is known yet (review 2026-12-06: an early answer shortened the replay).
    const len = Math.max(1, sessions(as_of, q.by))
    const from = Math.max(1, iNow - REPLAY_YEARS * 252)
    if (q.kind === 'reaction') {
        const atr = atrSeries(rows)
        // A report reaction: each past report read on ITS first close, by its hour — as the live question is read
        // (review 2026-12-06: the larger of two days leaned the base away from "within").
        const days = q.report ? reports.filter(r => r?.date && r.date < as_of).map(r => firstCloseAfter(r)) : null
        const idx = days ? days.map(d => rows.findIndex(b => b.date >= d)).filter(i => i > 15 && i <= iNow) : rows.map((_, i) => i).filter(i => i >= Math.max(15, from) && i <= iNow)
        for (const i of idx) {
            const a = reactionOf(rows, i, atr)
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

/**
 * A scenario tracked, cut at the doc's supersession: unfilled by then → cancelled. `close` — the day the trade's
 * revision ended this horizon (the doc's `closed_at`): a fill still open then exits at that day's close, why 'revised'
 * (the spec's event exit). Pure.
 */
export function trackCut(s, rows, { as_of, side, time_exit, cut = null, close = null }) {
    const t = trackScenario(s, rows, { as_of, side, time_exit })
    if (close && t.filled && t.filled.date <= close && (t.state === 'open' || (t.exit && t.exit.date > close))) {
        const row = rows.filter(b => b.date <= close).at(-1)
        if (row) {
            const sg = side === 'short' ? -1 : 1, risk = Math.abs(t.filled.price - s.stop.price)
            return { ...t, state: 'closed', exit: { date: row.date, price: row.close, why: 'revised' }, r: risk > 0 ? r2(sg * (row.close - t.filled.price) / risk) : 0 }
        }
    }
    if (!cut) return t
    // Filled, or over, by the day the doc was superseded: it stands. Otherwise its order was withdrawn that day.
    if ((t.filled && t.filled.date <= cut) || (['died', 'expired'].includes(t.state) && t.died.date <= cut)) return t
    return { ...t, state: 'cancelled', filled: null, exit: null, r: null, died: { date: cut, why: 'superseded' } }
}

/**
 * One horizon of one doc graded → the row, or null while a scenario (or the blind) is still going. Pure.
 */
export function gradeHorizon(doc, h, rows, today) {
    // The cut in ET — the bars' dates (review 2026-12-06: a UTC date cut an evening's supersession a day late).
    const cut = doc.status === 'superseded' && doc.superseded_at ? etDate(doc.superseded_at) : null
    const opts = { as_of: h.as_of ?? doc.as_of, side: h.side, time_exit: h.time_exit ?? h.ends_on }
    const close = doc.closed_at?.[h.key] ? etDate(doc.closed_at[h.key]) : null
    const tracks = cancelAlternatives(Object.fromEntries((h.scenarios ?? []).map(s => [s.id, trackCut(s, rows, { ...opts, cut, close })])), h.relation, (h.scenarios ?? []).map(s => s.id))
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
    const common = callRow({ id: `${doc.id}|${h.key}`, writer: 'proteus', kind: 'setup', symbol: doc.symbol, made_on: String(doc.made_at ?? doc.as_of ?? '').slice(0, 10) || null,
        side: h.setup ? h.side : null, horizon: h.key, ends_on: h.time_exit ?? h.ends_on ?? null, unit: 'R', status: 'graded', ret: r2(his),
        benchmark: { name: 'blind', ret: r2(blindR) }, edge: blindR == null ? null : r2(his - blindR), graded_on: today })
    return {
        ...common, type: 'horizon', setup_id: doc.id, symbol: doc.symbol, made_at: doc.made_at, key: h.key, side: h.side,
        scale: h.scale ?? null, setup: h.setup, relation: h.relation ?? null, graded_on: today,
        his_r: r2(his), blind_r: r2(blindR), added: blindR == null ? null : r2(his - blindR),
        scenarios: Object.fromEntries(Object.entries(tracks).map(([id, t]) => {
            const s = h.scenarios.find(x => x.id === id)
            return [id, { state: t.state, filled: t.filled, exit: t.exit, died: t.died, r: t.r, odds: s.odds, ev: s.ev, target_first: t.exit ? t.exit.why === 'target' : null }]
        })),
        blind: blind ? { state: blind.state, exit: blind.exit, r: blind.r } : null,
    }
}

/**
 * A reaction to an event with no day set (`upon`) against its house question as it stands (`node`) → `{ q }` the question
 * with its day (`on`: the day the answer was given — a weekend's, the next session), `{ wait: true }`, or `{ void: why }`
 * (the question gone, or not answered UPON_GRACE_DAYS past its deadline). Pure.
 */
export function uponDay(q, node, today) {
    if (node?.status === 'resolved' && /^\d{4}-\d{2}-\d{2}$/.test(String(node.resolved?.on ?? '').slice(0, 10))) {
        const d = String(node.resolved.on).slice(0, 10)
        return { q: { ...q, on: [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) ? nextWeekday(d) : d } }
    }
    if (!node || !['live', 'resolved'].includes(node.status)) return { void: "its event's question is gone" }
    const late = new Date(Date.parse(`${q.by}T00:00:00Z`) + UPON_GRACE_DAYS * DAY_MS).toISOString().slice(0, 10)
    return today > late ? { void: `its event was not answered by ${q.by}` } : { wait: true }
}

/**
 * A FOLLOW-UP of his (`under`: his own answer above it) against that question's node as it stands → `{ go: true }` (its
 * answer happened: graded as any), `{ wait: true }` (not answered yet), or `{ drop: why }` — answered another way, or gone:
 * THE MAIN NETWORK'S RULE (one-source.md §2.6; propagate.dropOrphans) — never graded. Pure.
 */
export function underState(q, parent) {
    if (!q.under) return { go: true }
    if (!parent || !['live', 'resolved'].includes(parent.status)) return { drop: 'the question it hung under is gone' }
    if (parent.status === 'live') return { wait: true }
    return parent.resolved?.option === q.under.option ? { go: true } : { drop: `the question it hung under was answered ${parent.resolved?.option}, not ${q.under.option}` }
}

/** The doc's own questions (once a name) graded as a horizon-less one: no key, side or scale. */
export const DOC_LEVEL = Object.freeze({ key: null, side: null, scale: null })

/** A doc question's key in the one question table: its node, or (an old one without) the doc's. Pure. */
export const questionKey = (doc, h, q) => q.node_id ?? `${doc.id}|${h.key ?? 'q'}|${q.id}`

/**
 * A question's grade, or null while open. `h` its horizon (an old doc's), or DOC_LEVEL. `rows` (on the result) are its
 * rows of the one question table — his odds, the blind base rate beside (`base`). Pure.
 */
export function gradeQuestion(doc, h, q, rows, today, reports) {
    const got = resolveQuestion(q, rows, h.as_of ?? doc.as_of, today)
    if (got == null) return null
    const his = Object.fromEntries(q.answers.map(a => [a.id, a.odds]))
    const base = baseRate(q, rows, h.as_of ?? doc.as_of, { reports })
    return {
        _id: `${doc.id}|${h.key ?? 'q'}|${q.id}`, type: 'question', setup_id: doc.id, node_id: q.node_id ?? null, symbol: doc.symbol, key: h.key, side: h.side, scale: h.scale ?? null,
        kind: q.kind, text: q.text, by: q.by, answer: got, his, base: base?.p ?? null, base_n: base?.n ?? null, base_on: base?.on ?? null,
        graded_on: today,
        rows: questionRows({ key: questionKey(doc, h, q), node_id: q.node_id ?? null, writer: 'proteus', layer: 'company', kind: q.kind, odds: his, base: base?.p ?? null,
            option: got, on: today, set_by: 'llm', resolve_by: q.by ?? null, symbol: doc.symbol }),
    }
}

/**
 * The grades in numbers: `rows` his horizon rows (the call table), `qrows` his question rows (the question table) on the
 * one scorer — his odds, and against the blind base rate where it was computed. Pure.
 */
export function summary(rows, qrows = []) {
    const hz = rows.filter(r => r.type === 'horizon')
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
    const kinds = [...new Set(qrows.map(r => r.kind).filter(Boolean))]
    return {
        horizons: { all: sum(hz), long: sum(hz.filter(r => r.side === 'long')), short: sum(hz.filter(r => r.side === 'short')),
            by_scale: Object.fromEntries(['short', 'swing', 'long', 'year'].map(s => [s, sum(hz.filter(r => r.scale === s))])) },
        questions: { ...nodeScores(qrows).all, by_kind: Object.fromEntries(kinds.map(k => [k, nodeScores(qrows.filter(r => r.kind === k)).all])) },
    }
}

const _deps = {
    read: () => situationDb(), write: () => situationWriteDb(),
    bars: async (s, from, to) => {
        const raw = await fmpDaily(s, { timeSpan: 'day', multiplier: 1, from, to })
        return (raw ?? []).map(b => ({ ...b, timestamp: b.timestamp > 1e12 ? Math.floor(b.timestamp / 1000) : b.timestamp }))
    },
    // Past reports with their hour (Finnhub's calendar, the shared fetch) — read as a live reaction question is.
    reports: async (s, now) => {
        const from = new Date(now - (REPLAY_YEARS + 1) * 365 * DAY_MS).toISOString().slice(0, 10), to = new Date(now).toISOString().slice(0, 10)
        const cal = await fetchEarningsCalendarByDate(from, to, { symbol: s })
        return (cal?.earningsCalendar ?? []).filter(r => String(r?.symbol ?? '').toUpperCase() === s && /^\d{4}-\d{2}-\d{2}$/.test(r.date ?? '')).map(r => ({ date: r.date, hour: r.hour || null }))
    },
    // His node answered in the network, by code, through THE ONE ANSWER PATH (situation/answers.js; one-source.md §2.7):
    // saved over the node as read (still live: a node two docs asked is answered once), then graded there.
    answer: (id, option, ctx) => answerStored(id, option, ctx),
    // His questions' rows, into the one question table (each once).
    putRows: (rows) => putQuestionRows(rows),
    // His correction refitted on his graded rows (situation/calibration.js — the one step for every writer).
    refit: () => refitCalibration('proteus'),
    // A house question as it stands (the parts', else the head's) — the day an event with no day was answered.
    node: async (id) => {
        const c = await (await situationDb()).collection(CNODES).findOne({ node_id: id }, { projection: { _id: 0, node_id: 1, status: 1, resolved: 1 } })
        if (c) return c
        const h = await latestRun()
        return (h ? (await readRunKept(h.run_id))?.nodes ?? [] : []).find(n => n.node_id === id) ?? null
    },
    drop: (id, ctx) => dropStored(id, ctx),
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
        const done = new Set((await wdb.collection(GRADES).find({ writer: 'proteus' }, { projection: { _id: 1 } }).toArray()).map(r => String(r._id).replace(/^proteus\|/, '')))
        const asked = new Set((await wdb.collection(FORECASTS).find({ writer: 'proteus' }, { projection: { _id: 0, run_id: 1 } }).toArray()).map(r => String(r.run_id).replace(/^q\|/, '')))
        const docs = await db.collection(SETUPS).find({ as_of: { $lt: today } }, { projection: { _id: 0 } }).toArray()
        const cache = new Map()
        for (const d of docs) {
            // A horizon carried into a later doc (held — a fill open) is graded once, on the doc that made it.
            const pending = (d.horizons ?? []).filter(h => !h.carried).filter(h => !done.has(`${d.id}|${h.key}`) || (h.questions ?? []).some(q => !asked.has(questionKey(d, h, q))))
            const docQs = (d.questions ?? []).filter(q => !asked.has(questionKey(d, DOC_LEVEL, q)))
            if (!pending.length && !docQs.length) continue
            if (!cache.has(d.symbol)) {
                const from = Date.parse(`${d.as_of}T00:00:00Z`) - (REPLAY_YEARS + 1.5) * 365 * DAY_MS
                cache.set(d.symbol, {
                    rows: rowsOf(closedOnly(await deps.bars(d.symbol, from, now.getTime()).catch(() => []), now.getTime())),
                    reports: await Promise.resolve(deps.reports(d.symbol, now.getTime())).catch(() => []),
                })
            }
            const { rows, reports } = cache.get(d.symbol)
            if (!rows.length) { out.waiting++; continue }
            for (const h of pending) {
                const g = done.has(`${d.id}|${h.key}`) ? null : gradeHorizon(d, h, rows, today)
                if (g) { await wdb.collection(GRADES).replaceOne({ _id: g._id }, g, { upsert: true }); out.graded++ } else if (!done.has(`${d.id}|${h.key}`)) out.waiting++
                for (const q of h.questions ?? []) {
                    if (asked.has(questionKey(d, h, q))) continue
                    const gq = gradeQuestion(d, h, q, rows, today, reports)
                    if (gq) { await deps.putRows(gq.rows); asked.add(questionKey(d, h, q)); out.graded++ } else out.waiting++
                }
            }
            for (const q0 of docQs) {
                // An event with no day: read on the day its question was answered; void when it never was.
                let q = q0
                if (q0.upon) {
                    // A failed read waits (never taken as a question gone).
                    const node = await Promise.resolve().then(() => deps.node(q0.upon)).then(n => ({ n }), () => null)
                    if (!node) { out.waiting++; continue }
                    const u = uponDay(q0, node.n, today)
                    if (u.wait) { out.waiting++; continue }
                    if (u.void) {
                        if (q0.node_id) await Promise.resolve(deps.drop?.(q0.node_id, { on: today, why: u.void })).catch(err => logger.warn(LOG, 'a void question not dropped', { node_id: q0.node_id, error: err.message }))
                        asked.add(questionKey(d, DOC_LEVEL, q0))
                        continue
                    }
                    q = u.q
                }
                // A follow-up waits for the question above it; under an answer that did not happen it is dropped.
                if (q0.under) {
                    const pid = (d.questions ?? []).find(x => x.id === q0.under.q)?.node_id
                    const node = pid ? await Promise.resolve().then(() => deps.node(pid)).then(n => ({ n }), () => null) : { n: null }
                    if (!node) { out.waiting++; continue }
                    const s = underState(q0, node.n)
                    if (s.wait) { out.waiting++; continue }
                    if (s.drop) {
                        if (q0.node_id) await Promise.resolve(deps.drop?.(q0.node_id, { on: today, why: s.drop })).catch(err => logger.warn(LOG, 'a follow-up not dropped', { node_id: q0.node_id, error: err.message }))
                        asked.add(questionKey(d, DOC_LEVEL, q0))
                        continue
                    }
                }
                const gq = gradeQuestion(d, DOC_LEVEL, q, rows, today, reports)
                if (!gq) { out.waiting++; continue }
                // The network's node answered through the one path, which grades it (his first odds, the base rate beside);
                // a failed write leaves the question ungraded, tried again tomorrow. A node no longer live (withdrawn,
                // answered already) — or none — is graded here, on the doc's odds.
                let answered = false
                if (q.node_id) {
                    try {
                        const r = await deps.answer(q.node_id, gq.answer, { on: today, by: 'code', evidence: `${d.symbol}: ${q.text} — answered ${gq.answer} on the closes (code).`, base: gq.base })
                        if (!r.ok) logger.warn(LOG, 'a node not answered', { node_id: q.node_id, reason: r.reason })
                        answered = r.answered === true
                    } catch (err) { logger.warn(LOG, 'a node not answered', { node_id: q.node_id, error: err.message }); out.waiting++; continue }
                }
                if (!answered) await deps.putRows(gq.rows)
                asked.add(questionKey(d, DOC_LEVEL, q))
                out.graded++
            }
        }
        if (out.graded) logger.info(LOG, 'grades', out)
        if (deps.refit) out.calibration = await Promise.resolve().then(() => deps.refit()).catch(err => ({ error: err.message })) ?? null
        return out
    } catch (err) {
        logger.warn(LOG, 'the grading pass failed', err.message)
        return { ...out, ok: false, reason: err.message }
    }
}

/** THE ADMIN'S READ → summary(rows) + the latest rows. Never throws. */
export async function gradesCard(deps = _deps) {
    try {
        const wdb = await deps.write()
        const [rows, qrows] = await Promise.all([
            wdb.collection(GRADES).find({ writer: 'proteus' }, { projection: { _id: 0 } }).toArray(),
            wdb.collection(FORECASTS).find({ writer: 'proteus', outcome: { $in: [0, 1] } }, { projection: { _id: 0 } }).toArray(),
        ])
        return { ...summary(rows, qrows), latest: rows.sort((a, b) => String(b.graded_on).localeCompare(String(a.graded_on))).slice(0, 30) }
    } catch (err) {
        return { error: err.message }
    }
}
