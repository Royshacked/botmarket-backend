// THE EARNINGS QUESTION OF A COMPANY PART (Roy, 2026-11-29): every OPEN part keeps at least one live question on what a
// company's next report shows. Two kinds:
//   `eps`   — EPS against the consensus, WRITTEN BY CODE (the number from FMP's earnings rows, in the question) and
//             ANSWERED BY CODE from the same rows once the report is out: no model reads it, none may resolve it;
//   `story` — what else the report shows that the company's story turns on (a segment, a margin, guidance, orders),
//             written by the model (the reading, the weekly grow) and answered by the part's weekly review like any other.
// The `eps` question sits beside the part's own limit (MAX_QUESTIONS), never in it, so it never crowds the part out; it
// never keeps a single-company part open by itself (companyParts.closeVerdict counts the part's own questions).

import { getEarningsRowsRaw } from '../../providers/fmp.provider.js'
import { realDate } from './model.js'
import { STOCK } from '../assets/index.js'

/** A report this many days ahead at most gets an EPS question (about one quarter and a margin). */
export const EPS_WINDOW_DAYS = 120
/** The band around the consensus: 5% of it, and never under 2 cents (a small EPS would make any cent a "beat"). */
export const EPS_BAND = 0.05, EPS_MIN_BAND = 0.02
/** Days after the report date the question is due by; the actual is looked for until this many days after it. */
export const EPS_DUE_DAYS = 7, EPS_LOOK_DAYS = 45
// The report's answers are the STOCK's (assets/stock.js — one-source.md §4).
export const EPS_KEYS = STOCK.EVENTS.report.answers

const _deps = { rows: (symbol) => getEarningsRowsRaw(symbol, 8) }
export function _setDeps(d) { Object.assign(_deps, d) }

const DAY = 864e5
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const money = (x) => `${x < 0 ? '-' : ''}$${Math.abs(x).toFixed(2)}`
const day = (r) => String(r?.date ?? '').slice(0, 10)

/** Is this node the part's code-written EPS question? Pure. */
export const isEps = (n) => n?.earnings?.kind === 'eps'
/** Is this node one of the part's earnings questions (either kind)? Pure. */
export const isEarnings = (n) => Boolean(n?.earnings?.kind)

/** The next report in FMP's rows after `asOf`, inside the window, with a consensus EPS → `{ date, estimate }` | null. Pure. */
export function nextReport(rows, asOf, windowDays = EPS_WINDOW_DAYS) {
    const until = addDays(asOf, windowDays)
    return (rows ?? []).filter(r => realDate(day(r)) && day(r) > asOf && day(r) <= until && typeof r.epsEstimated === 'number' && r.epsActual == null)
        .sort((a, b) => day(a).localeCompare(day(b))).map(r => ({ date: day(r), estimate: r.epsEstimated }))[0] ?? null
}

/** The band's edges around a consensus → `{ lo, hi }`, rounded to cents. Pure. */
export function epsBand(estimate) {
    const band = Math.max(Math.abs(estimate) * EPS_BAND, EPS_MIN_BAND)
    return { lo: Math.round((estimate - band) * 100) / 100, hi: Math.round((estimate + band) * 100) / 100 }
}

/**
 * The EPS question in the writer's shape (odds.giveOdds / toNodes take it), standing alone: three answers around the
 * consensus, `earnings` naming the report, the number and the band. `layer` the part's. Pure.
 */
export function epsQuestion(part, { symbol, name }, report, layer, asOf) {
    const { lo, hi } = epsBand(report.estimate)
    const who = `${symbol}${name ? ` (${String(name).slice(0, 60)})` : ''}`
    const months = Math.max(0, Math.round((Date.parse(`${report.date}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / (30.4 * DAY)))
    return {
        id: `${part.key}#eps`, question: `What EPS does ${who} report in its results due about ${report.date}, against the ${money(report.estimate)} consensus (EPS as FMP reports it)?`,
        tree: String(part.key).replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase().slice(0, 40), layer, impact: 'medium', uncertainty: 'medium',
        why: 'The part\'s earnings question: what the next report shows against what the Street expects.', months, about: [symbol], industries: [`C_${symbol}`],
        options: [
            { key: 'beats', label: `Above ${money(hi)} (beats by more than the band)`, rough: 34, ends: null },
            { key: 'in_line', label: `${money(lo)} to ${money(hi)} (within the band)`, rough: 33, ends: null },
            { key: 'misses', label: `Below ${money(lo)} (misses by more than the band)`, rough: 33, ends: null },
        ],
        given: null, role: null, role_of: null, answered: null,
        earnings: { kind: 'eps', symbol, report_on: report.date, estimate: report.estimate, lo, hi },
    }
}

/**
 * The EPS question a part needs this week → `{ question | null, gap | null }`: none when it has a live one; else the first
 * of `candidates` (`[{ symbol, name }]`, most exposed first) with a report inside the window and a consensus, skipping a
 * company in `taken` (its EPS question lives in another part: one report is asked once, or the company's score counts
 * it twice). The company written is added to `taken`. Never throws.
 */
export async function neededEps(part, nodes, candidates, layer, asOf, taken = new Set()) {
    if (nodes.some(n => n.part === part.key && n.status === 'live' && isEps(n))) return { question: null, gap: null }
    const fails = []
    const skipped = candidates.filter(c => taken.has(c.symbol)).map(c => c.symbol)
    for (const c of candidates.filter(x => !taken.has(x.symbol))) {
        let rows
        try { rows = await _deps.rows(c.symbol) } catch (err) { fails.push(`${c.symbol}: ${err.message}`); continue }
        const report = nextReport(rows, asOf)
        if (report) { taken.add(c.symbol); return { question: epsQuestion(part, c, report, layer, asOf), gap: null } }
    }
    return { question: null, gap: `${part.key}: no EPS question — no picked company reports within ${EPS_WINDOW_DAYS} days with a consensus${skipped.length ? ` (${skipped.join(', ')}: asked in another part)` : ''}${fails.length ? ` (${fails.join('; ')})` : ''}` }
}

/** Days a live EPS question's report date may differ from the calendar's and still be THAT report's question. */
export const EPS_MATCH_DAYS = 7
/**
 * The live EPS questions of `symbol` for the report on `reportOn` (review 2026-12-07: last quarter's, still open until
 * code answers it, passed for the next one) → node ids. Pure.
 */
export function epsFor(nodes, symbol, reportOn) {
    const sym = String(symbol).toUpperCase(), at = Date.parse(`${reportOn}T00:00:00Z`)
    return nodes.filter(n => n && (n.status ?? 'live') === 'live' && isEps(n) && String(n.earnings.symbol).toUpperCase() === sym
        && Math.abs(Date.parse(`${n.earnings.report_on}T00:00:00Z`) - at) <= EPS_MATCH_DAYS * DAY).map(n => n.node_id)
}

/** The companies with a live EPS question in any part (one a report: a company's score never counts it twice). Pure. */
export const epsTaken = (nodes) => new Set(nodes.filter(n => n.status === 'live' && isEps(n)).map(n => n.earnings.symbol))

/** The option an actual EPS falls in against the question's band. Pure. */
export const epsOption = (actual, { lo, hi }) => (actual > hi ? 'beats' : actual < lo ? 'misses' : 'in_line')

/** The reported quarter in FMP's rows for a question's report date (an actual within its look window) → row | null. Pure. */
export function reportedRow(rows, reportOn) {
    const from = addDays(reportOn, -20), to = addDays(reportOn, EPS_LOOK_DAYS)
    return (rows ?? []).filter(r => typeof r.epsActual === 'number' && day(r) >= from && day(r) <= to)
        .sort((a, b) => Math.abs(Date.parse(day(a)) - Date.parse(reportOn)) - Math.abs(Date.parse(day(b)) - Date.parse(reportOn)))[0] ?? null
}

/**
 * THE CODE ANSWER: every live EPS question whose report date has come → resolved from FMP's actual, by code
 * (`resolve`: propagate.resolve, passed in). One whose actual is still missing waits; past its look window it is DROPPED
 * (never graded, named in `dropped` and a gap) and the next week writes the next report's. → `{ nodes, resolved:
 * [{ node_id, option, evidence }], dropped: [node_id], gaps }`. Never throws.
 */
export async function resolveEps(nodes, asOf, resolve) {
    let cur = nodes
    const resolved = [], dropped = [], gaps = []
    for (const n of nodes.filter(x => x.status === 'live' && isEps(x) && x.earnings.report_on <= asOf)) {
        let rows
        try { rows = await _deps.rows(n.earnings.symbol) } catch (err) { gaps.push(`${n.earnings.symbol} EPS: ${err.message}`); continue }
        const r = reportedRow(rows, n.earnings.report_on)
        if (!r) {
            if (asOf > addDays(n.earnings.report_on, EPS_LOOK_DAYS)) {
                const why = `no reported EPS ${EPS_LOOK_DAYS} days after ${n.earnings.report_on}`
                cur = cur.map(x => (x.node_id === n.node_id ? { ...x, status: 'dropped', dropped_on: asOf, dropped_why: why } : x))
                dropped.push(n.node_id)
                gaps.push(`${n.earnings.symbol}: ${why}; its EPS question dropped`)
            }
            continue
        }
        const option = epsOption(r.epsActual, n.earnings)
        const evidence = `${n.earnings.symbol} reported EPS ${money(r.epsActual)} on ${day(r)} against the ${money(n.earnings.estimate)} consensus in the question (FMP earnings).`
        cur = resolve(cur, n.node_id, option, { evidence, on: asOf, by: 'code' })
        resolved.push({ node_id: n.node_id, option, evidence })
    }
    return { nodes: cur, resolved, dropped, gaps }
}

/** The node's due date: a few days after its report (the odds' own date is not used). Pure. */
export const epsDue = (reportOn) => addDays(reportOn, EPS_DUE_DAYS)

/** A company's past surprises in one line, for the odds (its own base rate). Pure. */
export function surpriseLine(doc) {
    // An old look keeps undated history as bare numbers (companyLook's `undated`): only dated entries are read.
    const h = [...(doc?.eps?.last ? [{ date: doc.eps.last.date, surprise: doc.eps.last.surprise }] : []), ...(doc?.eps?.history ?? [])]
        .filter(x => x && typeof x === 'object' && Number.isFinite(x.surprise)).slice(0, 8)
    if (!h.length) return null
    const beats = h.filter(x => x.surprise > EPS_BAND).length, misses = h.filter(x => x.surprise < -EPS_BAND).length
    return `${doc.symbol}'s last ${h.length} reports against the consensus: ${h.map(x => (Math.abs(x.surprise) > 1 ? (x.surprise > 0 ? 'over +100%' : 'under -100%') : `${x.surprise >= 0 ? '+' : ''}${(x.surprise * 100).toFixed(0)}%`)).join(', ')} (${beats} beat by more than 5%, ${misses} missed by more than 5%)`
}
