// A COMPANY'S NUMBERS, by code (docs/design/network-architecture.md §9e; Roy, 2026-12-16: "the earning questions should come
// out from the last earning reports … is the growth going to continue … be more sophisticated" — the agent asks as an
// analyst would). The ground a company's questions stand on, read the same by the ask step, the odds step and the standard
// earnings set (one service: the pipe is shared, each step judges for itself):
//
//   - its last QUARTERS from its filings: revenue, its growth on the year and the quarter, gross and operating margin, EPS
//     against the Street's estimate;
//   - its NEXT REPORT: the day and what the Street expects (revenue, EPS);
//   - THE STREET'S PATH by fiscal year: revenue and EPS, and the growth each implies.
//
// Only what was known on the day it is read for (a filing after it, a report not yet out, is left out). A failed read is no
// sheet, logged — never a guess. Pure where it can be; the reads are in `_io`, kept a day in the process.

import { logger } from '../logger.service.js'

const LOG = '[network.factSheet]'
/** The quarters a sheet shows, newest first. */
export const QUARTERS = 8
/** The Street's fiscal years a sheet shows, from the one in progress. */
export const YEARS_AHEAD = 4
/** A report and a filing are the same quarter when their days are this close. */
const SAME_DAYS = 35
const DAY = 864e5
const TTL = DAY

const _io = {
    quarters: async (sym) => (await import('../../providers/fmp.price.provider.js')).fmpGet(`/income-statement?symbol=${sym}&period=quarter&limit=${QUARTERS + 5}`),
    estimates: async (sym) => (await import('../../providers/fmp.price.provider.js')).fmpGet(`/analyst-estimates?symbol=${sym}&period=annual&limit=10`),
    rows: async (sym) => (await import('../../providers/fmp.provider.js')).getEarningsRowsRaw(sym, 16),
    now: () => Date.now(),
}
const _cache = new Map()
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io); _cache.clear() }

const ms = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`)
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const growth = (a, b) => (num(a) != null && num(b) ? a / b - 1 : null)
const pct = (x, d = 0) => (x == null ? '?' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(d)}%`)
const money = (x) => (x == null ? '?' : Math.abs(x) >= 1e9 ? `$${(x / 1e9).toFixed(1)}B` : `$${(x / 1e6).toFixed(0)}M`)

/**
 * The sheet from its reads → `{ quarters, next, path }` (or null with no quarter known on `asOf`):
 *   quarters: newest first, `[{ end, filed, revenue, yoy, qoq, gross, operating, eps, estimate }]`;
 *   next: `{ on, revenue, eps, yoy }` (yoy: the growth the Street's revenue estimate implies on the year-ago quarter) or null;
 *   path: `[{ fy, revenue, eps, growth }]`, the fiscal years ending after `asOf`, growth on the year before's estimate. Pure.
 */
export function sheetOf({ quarters = [], rows = [], estimates = [], asOf }) {
    const qs = (Array.isArray(quarters) ? quarters : []).filter(q => q?.date && String(q.filingDate ?? q.date) <= asOf && num(q.revenue)).sort((a, b) => a.date.localeCompare(b.date))
    if (!qs.length) return null
    const reports = (Array.isArray(rows) ? rows : []).filter(r => r?.date)
    const reportOf = (q) => reports.find(r => r.date <= asOf && num(r.epsActual) != null && Math.abs(ms(r.date) - ms(q.filingDate ?? q.date)) <= SAME_DAYS * DAY)
    const out = qs.map((q, i) => {
        const r = reportOf(q)
        return { end: q.date, filed: String(q.filingDate ?? '').slice(0, 10) || null, revenue: q.revenue, yoy: i >= 4 ? growth(q.revenue, qs[i - 4].revenue) : null, qoq: i >= 1 ? growth(q.revenue, qs[i - 1].revenue) : null,
            gross: num(q.grossProfit) != null ? q.grossProfit / q.revenue : null, operating: num(q.operatingIncome) != null ? q.operatingIncome / q.revenue : null,
            eps: num(r?.epsActual) ?? num(q.epsDiluted), estimate: num(r?.epsEstimated) }
    }).reverse()
    const nextRow = reports.filter(r => r.date > asOf && num(r.epsActual) == null).sort((a, b) => a.date.localeCompare(b.date))[0]
    // The year-ago quarter of the next report: the next quarter ends about a quarter after the last one known, and the one
    // that ended about a year before that is its year-ago quarter (by the quarters' ends: filing dates wander).
    const nextEnd = ms(qs.at(-1).date) + 91 * DAY
    const ago = nextRow ? qs.find(q => Math.abs(ms(q.date) - (nextEnd - 365 * DAY)) <= 20 * DAY) : null
    const next = nextRow ? { on: nextRow.date, revenue: num(nextRow.revenueEstimated), eps: num(nextRow.epsEstimated), yoy: growth(nextRow.revenueEstimated, ago?.revenue) } : null
    const est = (Array.isArray(estimates) ? estimates : []).filter(e => e?.date && num(e.revenueAvg)).sort((a, b) => a.date.localeCompare(b.date))
    const path = est.map((e, i) => ({ fy: e.date, revenue: e.revenueAvg, eps: num(e.epsAvg), growth: i ? growth(e.revenueAvg, est[i - 1].revenueAvg) : null }))
        .filter(e => e.fy > asOf).slice(0, YEARS_AHEAD)
    return { quarters: out.slice(0, QUARTERS), next, path }
}

/** The Street's revenue growth for the report on `day` → the growth of the fiscal year its quarter falls in, or null. Pure. */
export function pathGrowthAt(sheet, day) {
    const quarterEnd = new Date(ms(day) - 30 * DAY).toISOString().slice(0, 10)
    return sheet?.path?.find(p => p.fy >= quarterEnd)?.growth ?? null
}

/** Its revenue growth on the year in its last reports, newest first → "+103%, +106%, +85%, +73%", or ''. Pure. */
export const trendLine = (sheet, n = 4) => (sheet?.quarters ?? []).filter(q => q.yoy != null).slice(0, n).map(q => pct(q.yoy)).join(', ')

/** The sheet as prompt lines (none: []). Pure. */
export function sheetLines(sheet) {
    if (!sheet) return []
    const beat = (q) => (q.eps == null || q.estimate == null ? '' : `; EPS $${q.eps} against the Street's $${q.estimate} (${q.eps > q.estimate ? 'beat' : q.eps < q.estimate ? 'miss' : 'met'})`)
    return ['ITS NUMBERS (code, from its filings and the Street\'s estimates — the ground for its questions):',
        ...sheet.quarters.map(q => `- Quarter ended ${q.end}${q.filed ? ` (filed ${q.filed})` : ''}: revenue ${money(q.revenue)}, ${pct(q.yoy)} on the year, ${pct(q.qoq)} on the quarter; gross margin ${q.gross == null ? '?' : `${(q.gross * 100).toFixed(1)}%`}, operating margin ${q.operating == null ? '?' : `${(q.operating * 100).toFixed(1)}%`}${beat(q)}.`),
        ...(sheet.next ? [`- Its next report: ${sheet.next.on}. The Street expects revenue ${money(sheet.next.revenue)}${sheet.next.yoy != null ? ` (${pct(sheet.next.yoy)} on the year)` : ''} and EPS ${sheet.next.eps == null ? '?' : `$${sheet.next.eps}`}.`] : []),
        ...(sheet.path.length ? [`- The Street's path by fiscal year: ${sheet.path.map(p => `the year ending ${p.fy}: revenue ${money(p.revenue)}${p.growth != null ? ` (${pct(p.growth)})` : ''}, EPS ${p.eps == null ? '?' : `$${p.eps.toFixed(2)}`}`).join('; ')}.`] : []),
        '']
}

/** A company's sheet on `asOf` → the sheet or null. Kept a day in the process. Never throws (a failed read: null, logged). */
export async function factSheet(symbol, asOf) {
    const sym = String(symbol ?? '').toUpperCase().trim(), key = `${sym}|${asOf}`
    if (!sym) return null
    const hit = _cache.get(key)
    if (hit && _io.now() - hit.at < TTL) return hit.sheet
    try {
        const [quarters, estimates, rows] = await Promise.all([_io.quarters(sym), _io.estimates(sym).catch(() => []), _io.rows(sym).catch(() => [])])
        const sheet = sheetOf({ quarters, rows, estimates, asOf })
        _cache.set(key, { at: _io.now(), sheet })
        return sheet
    } catch (err) {
        logger.warn(LOG, `${sym}: no numbers (its questions go on without them)`, err.message)
        return null
    }
}

/** Each company's sheet lines → Map(code → lines), for the entities whose kind reports (kinds.js `reports`). Never throws. */
export async function sheetLinesOf(entities, asOf, kinds) {
    const out = new Map()
    for (const e of entities) {
        const sym = kinds[e.kind]?.reports ? e.facts?.symbol : null
        if (!sym) continue
        const lines = sheetLines(await factSheet(sym, asOf))
        if (lines.length) out.set(e.code, lines)
    }
    return out
}
