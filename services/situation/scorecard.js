// THE FORWARD TEST'S SCORECARD (docs/design/situation-network.md §9, §11.5; plan step 11). Declared before the start;
// nothing here is tuned to results.
//
// NODES: every graded forecast (store.gradeForecasts) → the Brier score against EQUAL ODDS (1/k for a k-option node),
// calibration per 20-point bucket, by group: the model's numbers Roy let stand, the model's numbers he overrode, his
// overrides. A question counts once however many times its numbers were logged.
// INDUSTRIES: at each run, "long" = chance it wins ≥ 60%, "short" = chance it loses ≥ 60%; long minus short, each
// against the equal-weight average of every industry_index basket, at 63 and 126 trading days (3 and 6 months).
// FAR (horizons §5): the far window's calls, graded from month 6 on — to month 12 (an early read) and to month 24.
// Each side against the average on its own. Reported beside, never in the verdict: the first full far grade comes 24 months in.
// CONTROL: the same model asked weekly, with no network, which industries win over six months (control.js), scored the
// same way.
// PASS when ALL hold: (1) Brier better than equal odds on ≥ 100 resolved questions; (2) calibration within 10 points in
// every bucket with ≥ 15; (3) industry long − short positive at 6 months with t ≥ 2; (4) the same sign in both halves;
// (5) 12 months since the start at least. The control is reported beside it.

import { situationDb } from './sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { COLLECTIONS } from './store.js'
import { realDate } from './model.js'

import { CALL_AT, callSide } from './industries.js'
import { themeIndex } from './themes.js'
import { marketIndex, sectorIndex } from './market.js'
export { CALL_AT }
export const HORIZONS = Object.freeze({ m3: 63, m6: 126 })
/** The far window's grades, `{ from, to }` in trading days after the call: month 6 to 12, and month 6 to 24. */
export const FAR_HORIZONS = Object.freeze({ m12: { from: 126, to: 252 }, m24: { from: 126, to: 504 } })
/** How far out a question was when its numbers were set, in days to its resolve-by date. */
export const DISTANCES = Object.freeze([['under_6m', 0, 183], ['6_to_12m', 184, 366], ['over_12m', 367, Infinity]])
export const BUCKET_EDGES = Object.freeze([0, 0.2, 0.4, 0.6, 0.8, 1.0001])
export const PASS = Object.freeze({ minQuestions: 100, calibrationPts: 0.10, minPerBucket: 15, tMin: 2, minMonths: 12 })
export const CONTROL = 'situation_control'
/** The company calls, frozen weekly and graded against their own basket (companyGrades.js; layers §8.6 7). */
export const COMPANY_CALLS = 'situation_company_calls'
/** The triage's hit (layers §8.6 7): a part it opened with a question that moved this much, or was answered. */
export const TRIAGE_HIT_MOVE = 0.15

const _io = { start: () => process.env.SITUATION_TEST_START ?? null, db: () => situationDb(), engineDb: () => getEngineDb(), now: () => new Date(), themeIndex: () => themeIndex(), marketIndex: (from) => marketIndex(from), sectorIndex: (from) => sectorIndex(from) }
export function _setIO(io) { Object.assign(_io, io); _index = null; _themes = null; _market = null; _sectors = null }

/** 63 trading days is about 90 calendar days: before that no call has a 3-month result. */
export const MIN_DAYS_TO_GRADE = 88
export const INDEX_TTL_MS = 6 * 60 * 60 * 1000
let _sectors = null  // { at, from, lines, gaps }
async function _sectorLines(from) {
    if (_sectors && _sectors.from <= from && Date.now() - _sectors.at < INDEX_TTL_MS) return _sectors
    _sectors = { at: Date.now(), from, ...(await _io.sectorIndex(from)) }
    return _sectors
}
let _index = null   // { at, lines }
let _themes = null  // { at, lines, gaps }
async function _themeLines() {
    if (_themes && Date.now() - _themes.at < INDEX_TTL_MS) return _themes
    _themes = { at: Date.now(), ...(await _io.themeIndex()) }
    return _themes
}
let _market = null  // { at, from, lines, gaps }
async function _marketLines(from) {
    if (_market && _market.from <= from && Date.now() - _market.at < INDEX_TTL_MS) return _market
    _market = { at: Date.now(), from, ...(await _io.marketIndex(from)) }
    return _market
}
async function _indexLines(edb) {
    if (_index && Date.now() - _index.at < INDEX_TTL_MS) return _index.lines
    const lines = await edb.collection('industry_index').find({}, { projection: { dates: 1, levels: 1 } }).toArray()
    _index = { at: Date.now(), lines }
    return lines
}

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
const tstat = (xs) => {
    if (xs.length < 3) return null
    const m = mean(xs), sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
    return sd > 0 ? m / (sd / Math.sqrt(xs.length)) : null
}

/**
 * Graded forecast rows → Brier vs equal odds, calibration and the question count, per group. A row: `{ run_id, node_id,
 * option, p, set_by, llm_p, outcome }`. Pure.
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
        return { questions: new Set(xs.map(r => r.node_id)).size, rows: xs.length, brier, equal_odds: eq, calibration }
    }
    return { accepted: score(groups.accepted), overridden: score(groups.overridden), roy: score(groups.roy), all: score(graded.map(r => ({ ...r, use: r.p }))) }
}

/**
 * Starting questions apart from FOLLOW-UPS (trees §7): a follow-up's odds were conditional on its branch, and it is graded
 * only when that branch happened. A row from before the trees is a starting question. Pure.
 */
export function scoresByKind(rows) {
    return { starts: nodeScores(rows.filter(f => f.follow_up !== true)).all, follow_ups: nodeScores(rows.filter(f => f.follow_up === true)).all }
}

/**
 * Each scored date's long-minus-short against the equal-weight average of all baskets, from `from` bars after the call
 * (0: the call itself) to `h` bars after it. `calls` is
 * `[{ as_of, long: [basket], short: [basket] }]`; `index` the industry_index docs. A date without `h` bars after it is
 * skipped. → `[{ as_of, spread }]`. Pure.
 */
export function spreads(calls, index, h, from = 0) {
    return sides(calls.filter(c => c.long.length && c.short.length), index, h, from)
        .filter(x => x.long != null && x.short != null).map(x => ({ as_of: x.as_of, spread: x.long + x.short }))
}

/**
 * Each scored date's two sides apart, each against the equal-weight average of all baskets: `long` is how much its long
 * calls beat it, `short` how much its short calls trailed it (null: no call that side). `legIndex` (THEMES, layers §8.4):
 * the calls' own lines when they are not industry baskets — the average stays the industries'. Pure.
 */
export function sides(calls, index, h, from = 0, legIndex = null) {
    const out = []
    for (const c of calls) {
        if (!c.long.length && !c.short.length) continue
        const rets = retsAt(index, c.as_of, h, from)
        if (rets.size < 10) continue
        const avg = mean([...rets.values()])
        const legRets = legIndex ? retsAt(legIndex, c.as_of, h, from) : rets
        const leg = (xs) => mean(xs.map(b => legRets.get(b)).filter(v => typeof v === 'number'))
        const L = leg(c.long), S = leg(c.short)
        if (L == null && S == null) continue
        out.push({ as_of: c.as_of, long: L == null ? null : L - avg, short: S == null ? null : avg - S })
    }
    return out
}

/** Each line's return from `from` to `h` bars after the close on or before `as_of` (a line without them left out). Pure. */
function retsAt(lines, as_of, h, from) {
    const rets = new Map()
    for (const d of lines) {
        const i = (d.dates ?? []).findIndex(x => x > as_of)
        if (i < 1 || i - 1 + h >= d.dates.length) continue
        rets.set(d._id, d.levels[i - 1 + h] / d.levels[i - 1 + from] - 1)
    }
    return rets
}

/**
 * One side at a time (the FAR calls: there is rarely both a long and a short, Roy 2026-11-25): `long` and `short`
 * summarised apart, and together as each date's average over the sides it has. Pure.
 */
export function sideSummary(xs) {
    const pick = (k) => spreadSummary(xs.filter(x => x[k] != null).map(x => ({ spread: x[k] })))
    return { ...spreadSummary(xs.map(x => ({ spread: mean([x.long, x.short].filter(v => v != null)) }))), long: pick('long'), short: pick('short') }
}

/** A list of spreads → its mean, t and the two halves' signs. Pure. */
export function spreadSummary(xs) {
    const v = xs.map(x => x.spread)
    const half = Math.floor(v.length / 2)
    return { n: v.length, mean: mean(v), t: tstat(v), first_half: mean(v.slice(0, half)), second_half: mean(v.slice(half)) }
}

/** The ISO week (Monday-based) of a date, `YYYY-Www`. Pure. */
export function isoWeek(iso) {
    const d = new Date(`${iso}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3)
    const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4))
    const w = 1 + Math.round(((d - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7)
    return `${d.getUTCFullYear()}-W${String(w).padStart(2, '0')}`
}

/** The last item of each ISO week (items oldest first, each with `as_of`). Pure. */
export function onePerWeek(items) {
    const m = new Map()
    for (const x of items) m.set(isoWeek(x.as_of), x)
    return [...m.values()]
}

/**
 * THE START (Roy, 2026-11-25): SITUATION_TEST_START, a date. Only runs (and control answers) from it count; with none, the
 * test has not started and everything shown is the trial. Set it to the day of a fresh BUILD: an update logs only the
 * numbers it set, so a question carried over unmoved would have no forecast in the test. Pure.
 */
export function testScope(runs, control, start) {
    if (!realDate(start)) return { started_on: null, runs, control }
    return { started_on: start, runs: runs.filter(r => r.as_of >= start), control: control.filter(c => c.as_of >= start) }
}

/** One run's rows → its long and short baskets at CALL_AT; `pick` reads the score of a row (null: no score there). Pure. */
export function callsOf(rows, as_of, pick = (r) => r) {
    // A call needs it to hold on what is still undecided (industries.callSide); a score from before the marks is as it was.
    // THEMES are their own series (layers §8.4): never in the industry baskets the pass rule grades.
    // ...and neither is the MARKET (layers §8.7 1): its own series, against cash; nor a SECTOR (coverage §5): its own series.
    const side = (k) => rows.filter(r => r.level !== 'theme' && r.level !== 'market' && r.level !== 'sector' && callSide(pick(r), CALL_AT) === k).map(r => `${r.level}:${r.code}`)
    return { as_of, long: side('win'), short: side('lose') }
}

/** One run's MARKET rows → its long and short index targets at CALL_AT, as `market:<code>` (market.marketIndex's ids). Pure. */
export function marketCallsOf(rows, as_of) {
    const side = (k) => rows.filter(r => r.level === 'market' && callSide(r, CALL_AT) === k).map(r => `market:${r.code}`)
    return { as_of, long: side('win'), short: side('lose') }
}

/**
 * Each scored date's calls against CASH (layers §8.7, Roy 2026-11-28): `long` the mean return of its win calls' lines,
 * `short` minus the mean return of its lose calls' (null: no call that side) — the calls' own returns, nothing
 * subtracted. `lines` the calls' own lines (industry_index, the theme or market lines). Pure.
 */
export function cashSides(calls, lines, h, from = 0) {
    const out = []
    for (const c of calls) {
        if (!c.long.length && !c.short.length) continue
        const rets = retsAt(lines, c.as_of, h, from)
        const leg = (xs) => mean(xs.map(b => rets.get(b)).filter(v => typeof v === 'number'))
        const L = leg(c.long), S = leg(c.short)
        if (L == null && S == null) continue
        out.push({ as_of: c.as_of, long: L, short: S == null ? null : -S })
    }
    return out
}

/** One run's SECTOR rows → its long and short sectors at CALL_AT, as `sector:<code>` (market.sectorIndex's ids). Pure. */
export function sectorCallsOf(rows, as_of) {
    const side = (k) => rows.filter(r => r.level === 'sector' && callSide(r, CALL_AT) === k).map(r => `sector:${r.code}`)
    return { as_of, long: side('win'), short: side('lose') }
}

/** One run's THEME rows → its long and short themes at CALL_AT, as `theme:<code>` (themes.themeIndex's ids). Pure. */
export function themeCallsOf(rows, as_of) {
    const side = (k) => rows.filter(r => r.level === 'theme' && callSide(r, CALL_AT) === k).map(r => `theme:${r.code}`)
    return { as_of, long: side('win'), short: side('lose') }
}

/** Forecasts by how far out their question was when they were set (`setOn`: run_id → as_of); undated ones left out. Pure. */
export function byDistance(rows, setOn) {
    const days = (r) => (r.resolve_by && setOn.get(r.run_id) ? Math.round((Date.parse(r.resolve_by) - Date.parse(setOn.get(r.run_id))) / 864e5) : null)
    return Object.fromEntries(DISTANCES.map(([k, lo, hi]) => [k, nodeScores(rows.filter(r => { const d = days(r); return d != null && Math.max(0, d) >= lo && d <= hi })).all]))
}

/** Graded rows → `{ questions, of }`: how many resolved questions were won by an option a forecast lacked. Pure. */
export function unforeseenCount(rows) {
    return { questions: new Set(rows.filter(r => r.absent).map(r => r.node_id)).size, of: new Set(rows.map(r => r.node_id)).size }
}

/**
 * THE COMPANIES' series (layers §8.6 7): graded company calls → per horizon, each WEEK's mean edge over its own basket
 * (a WIN call's excess, a LOSE call's minus it), summarised like the industries' spread (one number a week, so a week of
 * many calls does not inflate t); `win` and `lose` apart; `calls` and `lost` counted. Beside the verdict, never in it. Pure.
 */
export function companySeries(calls) {
    const out = {}
    for (const k of Object.keys(HORIZONS)) {
        const graded = calls.filter(c => c[k] && !c[k].lost)
        const weekly = (xs) => {
            const m = new Map()
            for (const c of xs) { if (!m.has(c.week)) m.set(c.week, []); m.get(c.week).push(c[k].edge) }
            return [...m.keys()].sort().map(w => ({ spread: mean(m.get(w)) }))
        }
        // CASH (Roy, 2026-11-28): the company's own return on the call's side, nothing subtracted.
        const cashWeekly = () => {
            const m = new Map()
            for (const c of graded) { if (!m.has(c.week)) m.set(c.week, []); m.get(c.week).push(c.call === 'lose' ? -c[k].company : c[k].company) }
            return [...m.keys()].sort().map(w => ({ spread: mean(m.get(w)) }))
        }
        out[k] = { ...spreadSummary(weekly(graded)), calls: graded.length, lost: calls.filter(c => c[k]?.lost).length,
            win: spreadSummary(weekly(graded.filter(c => c.call === 'win'))), lose: spreadSummary(weekly(graded.filter(c => c.call === 'lose'))),
            cash: spreadSummary(cashWeekly()) }
    }
    return { ...out, frozen: calls.length }
}

/**
 * THE TRIAGE'S HIT RATE (layers §8.6 7): of the single-company parts, by what opened them (`surprise` = a triage pass,
 * `big` = a big event, for comparison), how many had a question that MOVED ≥ TRIAGE_HIT_MOVE from its first odds or was
 * answered. `passed`: every pass the triage made (most never get a place). Pure.
 */
export function triageHits(parts, cnodes, passed = 0) {
    const moved = (n) => n.status === 'resolved' || n.options.some(o => n.first_p?.[o.key] != null && Math.abs(o.p - n.first_p[o.key]) >= TRIAGE_HIT_MOVE)
    const by = (source) => {
        const ps = parts.filter(p => p.kind === 'co' && p.source === source)
        // The code-written EPS question (companyEarnings.js) is answered after every report: it says nothing of the triage.
        const hits = ps.filter(p => cnodes.some(n => n.part === p.key && n.status !== 'dropped' && n.earnings?.kind !== 'eps' && moved(n))).length
        return { parts: ps.length, hits, rate: ps.length ? hits / ps.length : null }
    }
    return { passed, surprise: by('surprise'), big: by('big') }
}

export const SCORED_KINDS = Object.freeze(['build', 'rebuild', 'weekly', 'sectors'])
/** The runs the industry test scores: per ISO week, the latest scheduled run (runs oldest first). Pure. */
export function scoredRuns(runs) {
    return onePerWeek(runs.filter(r => SCORED_KINDS.includes(r.kind)))
}

/** The declared pass rule on the numbers. Pure. */
export function verdict(nodes, m6, startedOn, today) {
    const months = startedOn ? (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${startedOn}T00:00:00Z`)) / (30.44 * 864e5) : 0
    const a = nodes.all
    const checks = {
        '1_brier_beats_equal_odds': a.questions >= PASS.minQuestions && a.brier != null && a.brier < a.equal_odds,
        '2_calibrated': a.calibration.filter(b => b.n >= PASS.minPerBucket).every(b => Math.abs(b.said - b.happened) <= PASS.calibrationPts) && a.calibration.some(b => b.n >= PASS.minPerBucket),
        '3_long_short_positive_t2': m6.n > 0 && m6.mean > 0 && (m6.t ?? 0) >= PASS.tMin,
        '4_same_sign_both_halves': m6.first_half != null && m6.second_half != null && m6.first_half > 0 && m6.second_half > 0,
        '5_twelve_months': months >= PASS.minMonths,
    }
    return { checks, pass: Object.values(checks).every(Boolean), months: Math.round(months * 10) / 10, questions: a.questions }
}

/** The whole scorecard, read from the database. */
export async function buildScorecard() {
    const db = await _io.db(), edb = await _io.engineDb()
    const today = _io.now().toISOString().slice(0, 10)
    const P = { projection: { _id: 0 } }
    const [forecasts, allRuns, allControl] = await Promise.all([
        db.collection(COLLECTIONS.forecasts).find({ outcome: { $in: [0, 1] } }, P).toArray(),
        db.collection(COLLECTIONS.runs).find({ complete: true }, P).sort({ as_of: 1, finished_at: 1 }).toArray(),
        db.collection(CONTROL).find({}, P).sort({ as_of: 1 }).toArray(),
    ])
    const { started_on: startedOn, runs, control } = testScope(allRuns, allControl, _io.start())
    // The basket lines are ~3 MB (28 s over the M0 link, the 2026-11-23 drive): read only once a call is old enough to
    // grade (3 months), and kept for INDEX_TTL_MS.
    const oldest = [runs[0]?.as_of, control[0]?.as_of].filter(Boolean).sort()[0] ?? null
    const gradable = oldest && (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${oldest}T00:00:00Z`)) / 864e5 >= MIN_DAYS_TO_GRADE
    const index = gradable ? await _indexLines(edb) : []
    // THE THEMES' own lines (layers §8.4), only when there is something to grade; unreadable → no theme grades, said.
    let themeLines = [], themeGaps = []
    // ONE scored run per ISO week: its latest SCHEDULED run (build, rebuild, weekly) — never an event update or an
    // override, which would add near-identical, overlapping 6-month windows and inflate the t-stat (code review
    // 2026-11-23). The control likewise, one per week.
    const weekly = scoredRuns(runs)
    const inds = await db.collection(COLLECTIONS.industries).find({ run_id: { $in: weekly.map(r => r.run_id) } }, { projection: { _id: 0, run_id: 1, level: 1, code: 1, p_win: 1, p_lose: 1, open: 1, held: 1, macro: 1, 'far.p_win': 1, 'far.p_lose': 1 } }).toArray()
    const byRun = new Map()
    for (const i of inds) { if (!byRun.has(i.run_id)) byRun.set(i.run_id, []); byRun.get(i.run_id).push(i) }
    const calls = weekly.map(r => callsOf(byRun.get(r.run_id) ?? [], r.as_of))
    // The macro layer ALONE (situation-network-layers.md §6): its own chances where the run kept them; a run from before
    // the sector layer WAS the macro layer.
    const macroCalls = weekly.map(r => callsOf((byRun.get(r.run_id) ?? []).map(i => (i.macro ? { ...i, ...i.macro } : i)), r.as_of))
    const ctrl = onePerWeek(control).map(c => callsOf(c.rows ?? [], c.as_of))
    const farCalls = weekly.map(r => callsOf(byRun.get(r.run_id) ?? [], r.as_of, i => i.far))
    const themeCalls = weekly.map(r => themeCallsOf(byRun.get(r.run_id) ?? [], r.as_of))
    if (gradable && themeCalls.some(c => c.long.length || c.short.length)) {
        try { ({ lines: themeLines, gaps: themeGaps } = await _themeLines()) } catch (err) { themeGaps = [`the theme lines could not be built: ${err.message}`] }
    }
    const farCtrl = onePerWeek(control).map(c => callsOf(c.rows ?? [], c.as_of, i => i.far))
    // Only forecasts logged by a run that was SAVED whole count (a save that failed part-way leaves rows behind).
    const complete = new Set(runs.map(r => r.run_id))
    const counted = forecasts.filter(f => complete.has(f.run_id))
    const nodes = nodeScores(counted)
    // Brier per layer: the macro questions, and every sector's together (a row from before the layers is macro).
    const layers = { macro: nodeScores(counted.filter(f => (f.layer ?? 'macro') === 'macro')).all, sectors: nodeScores(counted.filter(f => (f.layer ?? 'macro') !== 'macro')).all }
    const kinds = scoresByKind(counted)
    // UNFORESEEN (situation-network-outcomes.md §4): resolved questions won by an outcome some forecast of theirs did not have
    // as an option (the grading's `absent` rows). The missing-outcomes review works if this share falls.
    const unforeseen = unforeseenCount(counted)
    const distance = byDistance(counted, new Map(runs.map(r => [r.run_id, r.as_of])))
    const farOf = (xs) => Object.fromEntries(Object.entries(FAR_HORIZONS).map(([k, { from, to }]) => [k, sideSummary(sides(xs, index, to, from))]))
    const far = { ...farOf(farCalls), control: farOf(farCtrl) }
    const net = { m3: spreadSummary(spreads(calls, index, HORIZONS.m3)), m6: spreadSummary(spreads(calls, index, HORIZONS.m6)) }
    const macroOnly = { m3: spreadSummary(spreads(macroCalls, index, HORIZONS.m3)), m6: spreadSummary(spreads(macroCalls, index, HORIZONS.m6)) }
    // THEMES: their own series, each side against the industries' average — reported beside, never in the verdict.
    const themes = { m3: sideSummary(sides(themeCalls, index, HORIZONS.m3, 0, themeLines)), m6: sideSummary(sides(themeCalls, index, HORIZONS.m6, 0, themeLines)), gaps: themeGaps }
    const plain = { m3: spreadSummary(spreads(ctrl, index, HORIZONS.m3)), m6: spreadSummary(spreads(ctrl, index, HORIZONS.m6)) }
    // THE MARKET (layers §8.7 1): its calls against CASH, its own series beside the verdict; its lines read only when
    // there is something to grade.
    const marketCalls = weekly.map(r => marketCallsOf(byRun.get(r.run_id) ?? [], r.as_of))
    let marketLines = [], marketGaps = []
    if (gradable && marketCalls.some(c => c.long.length || c.short.length)) {
        try { ({ lines: marketLines, gaps: marketGaps } = await _marketLines(addDays(oldest, -7))) } catch (err) { marketGaps = [`the market lines could not be read: ${err.message}`] }
    }
    const market = { m3: sideSummary(cashSides(marketCalls, marketLines, HORIZONS.m3)), m6: sideSummary(cashSides(marketCalls, marketLines, HORIZONS.m6)), gaps: marketGaps }
    // THE SECTORS (coverage §5): their ETFs' calls, each side against the industries' average as a theme's — their own
    // series beside the verdict; their lines read only when there is something to grade.
    const sectorCalls = weekly.map(r => sectorCallsOf(byRun.get(r.run_id) ?? [], r.as_of))
    let sectorLines = [], sectorGaps = []
    if (gradable && sectorCalls.some(c => c.long.length || c.short.length)) {
        try { ({ lines: sectorLines, gaps: sectorGaps } = await _sectorLines(addDays(oldest, -7))) } catch (err) { sectorGaps = [`the sector lines could not be read: ${err.message}`] }
    }
    const sectors = { m3: sideSummary(sides(sectorCalls, index, HORIZONS.m3, 0, sectorLines)), m6: sideSummary(sides(sectorCalls, index, HORIZONS.m6, 0, sectorLines)), gaps: sectorGaps }
    // THE CASH GRADE beside every relative one (Roy, 2026-11-28): the calls' own returns — "did following them make
    // money?". The relative grades stay the test.
    const cash = {
        industries: { m3: sideSummary(cashSides(calls, index, HORIZONS.m3)), m6: sideSummary(cashSides(calls, index, HORIZONS.m6)) },
        themes: { m3: sideSummary(cashSides(themeCalls, themeLines, HORIZONS.m3)), m6: sideSummary(cashSides(themeCalls, themeLines, HORIZONS.m6)) },
        sectors: { m3: sideSummary(cashSides(sectorCalls, sectorLines, HORIZONS.m3)), m6: sideSummary(cashSides(sectorCalls, sectorLines, HORIZONS.m6)) },
    }
    const companies = await companiesCard(db, startedOn)
    return { as_of: today, started_on: startedOn, runs: runs.length, nodes, layers, kinds, distance, unforeseen, industries: net, far, macro_only: macroOnly, themes, market, sectors, cash, companies, control: plain, verdict: verdict(nodes, net.m6, startedOn, today) }
}

/**
 * The company layer's part of the scorecard (layers §8.6 7): the company calls' series (graded and stored by
 * companyGrades.js; from the test's start when it has one) and the triage's hit rate. Unreadable → `{ error }`, said.
 */
export async function companiesCard(db, startedOn) {
    try {
        // Imported here: companyParts → companyGrades → this module, so a static import would be a cycle.
        const [{ PARTS, CNODES }, { FLAGS }] = await Promise.all([import('./companyParts.js'), import('./companyFlags.js')])
        const P = { projection: { _id: 0 } }
        const [calls, parts, cnodes, flags] = await Promise.all([
            db.collection(COMPANY_CALLS).find(startedOn ? { as_of: { $gte: startedOn } } : {}, P).toArray(),
            db.collection(PARTS).find({ kind: 'co' }, { projection: { _id: 0, key: 1, kind: 1, source: 1 } }).toArray(),
            db.collection(CNODES).find({ part: /^co:/ }, { projection: { _id: 0, part: 1, status: 1, options: 1, first_p: 1, earnings: 1 } }).toArray(),
            db.collection(FLAGS).find({ triage: { $exists: true } }, { projection: { 'triage.verdicts.pass': 1 } }).toArray(),
        ])
        const passed = flags.reduce((s, f) => s + (f.triage?.verdicts ?? []).filter(v => v.pass).length, 0)
        return { calls: companySeries(calls), triage: triageHits(parts, cnodes, passed) }
    } catch (err) { return { error: err.message } }
}
