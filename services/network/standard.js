// STANDARD QUESTIONS — the ones CODE writes for an entity (Roy, 2026-12-14: "build it": the company layer asked about
// earnings thinly — 62 of 341 company questions, mostly the next report, nothing on guidance — so a long horizon's worlds
// had no report in them at all).
//
// A plug-in list: each standard set says which entities it applies to and builds its questions from data (dates, the
// Street's estimate, the company's own record) — never from a model. Its questions are ordinary network questions on the
// entity (records.js's shape), priced by the network's odds step like any other, so his effects can rest on them and the
// weekly run carries them on. One written per real thing: a question already open for that report is not written again.
//
// First set — EARNINGS (§9e; Roy, 2026-12-16: "the earning questions should come out from the last earning reports … is
// the growth going to continue"; the far ones near even, not eight times "does it beat"):
//   - EVERY report inside SPAN_MONTHS: does its revenue grow faster than the Street's path, about on it, or slower — the
//     next report on the Street's estimate for it, a later one on the Street's growth for its fiscal year (factSheet.js);
//     its "today" is its growth in its last reports and the path, so the odds step reads the trend;
//   - THE NEXT report only: does its EPS beat, match or miss the Street's (within MATCH_BAND), and does it raise, keep or cut
//     its guidance. Further out nothing is known of either, so they are not asked.
// Known dates come from the earnings calendar (FMP /earnings, `date: 'set'`); the reports after it are a quarter apart
// (`date: 'assessed'`). A report with no Street path is not asked about its growth. A standard question this set no longer
// writes (an earlier set's) is dropped when the set runs again, unless its day has come.

import { randomUUID } from 'crypto'
import { logger } from '../logger.service.js'
import { read, save } from './store.js'
import { entityCode, _forget } from './company.js'
import { oddsEntity } from './odds.js'
import { getEarningsRowsRaw } from '../../providers/fmp.provider.js'
import { factSheet, pathGrowthAt, trendLine } from './factSheet.js'

const LOG = '[networkStandard]'
/** How far ahead the standard questions reach — the longest horizon a trade takes (24 months). */
export const SPAN_MONTHS = 24
/** A report "matches" the Street when its EPS is within this share of the estimate (or a cent). */
export const MATCH_BAND = 0.02
/** A quarter apart, for the reports after the next known one. */
const QUARTER_DAYS = 91
/** A known report and a question about it are the same report when their days are this close. */
const SAME_REPORT_DAYS = 30
/** "About on the Street's path": within this many points of its growth, or this share of it, whichever is wider. */
export const PATH_BAND = Object.freeze({ points: 0.03, share: 0.15 })
/** The reports counted for the base rate. */
const HISTORY = 12
const DAY_MS = 86_400_000

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const addMonths = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10) }
const daysApart = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** The company's record against the Street's EPS over its last reports (newest first rows) → `{ beat, match, miss, n }`. Pure. */
export function surpriseRecord(rows = []) {
    const past = rows.filter(r => num(r.epsActual) != null && num(r.epsEstimated) != null).slice(0, HISTORY)
    const out = { beat: 0, match: 0, miss: 0, n: past.length }
    for (const r of past) {
        const band = Math.max(MATCH_BAND * Math.abs(r.epsEstimated), 0.01)
        out[r.epsActual - r.epsEstimated > band ? 'beat' : r.epsEstimated - r.epsActual > band ? 'miss' : 'match']++
    }
    return out
}

/**
 * The reports inside the span → `[{ on, set, estimate }]`: the known upcoming ones (no actual yet), then one a quarter apart
 * after the last known (or after the last past one) up to `until`. Pure.
 */
export function reportDates(rows = [], { today, until }) {
    const known = rows.filter(r => r.date > today && num(r.epsActual) == null && r.date <= until)
        .map(r => ({ on: r.date, set: true, estimate: num(r.epsEstimated) })).sort((a, b) => a.on.localeCompare(b.on))
    const last = known.at(-1)?.on ?? rows.filter(r => num(r.epsActual) != null).map(r => r.date).sort().at(-1) ?? null
    if (!last) return known
    const out = [...known]
    for (let d = addDays(last, QUARTER_DAYS); d <= until; d = addDays(d, QUARTER_DAYS)) if (d > today) out.push({ on: d, set: false, estimate: null })
    return out
}

const recordLine = (r) => (r.n ? `In its last ${r.n} reports it beat the Street's EPS ${r.beat} times, matched it ${r.match} and missed it ${r.miss} (within ${Math.round(MATCH_BAND * 100)}% or a cent is a match).` : 'No record against the Street yet.')

const pc = (x) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(0)}%`

/** The band around the Street's growth `g` → `[low, high]`. Pure. */
export const pathBand = (g) => { const w = Math.max(PATH_BAND.points, Math.abs(g) * PATH_BAND.share); return [g - w, g + w] }

/**
 * The earnings set's questions for one company → network question records (no ids, odds or week yet). `sheet`: its numbers
 * (factSheet.js; null: no growth questions). Pure.
 */
export function earningsQuestions(symbol, rows, { today, span = SPAN_MONTHS, sheet = null }) {
    const sym = String(symbol).toUpperCase(), line = recordLine(surpriseRecord(rows)), trend = trendLine(sheet)
    const out = []
    const why = 'A standard question (code): every report inside the house\'s horizons is asked about its growth; the next one also about its EPS and guidance.'
    reportDates(rows, { today, until: addMonths(today, span) }).forEach((r, n) => {
        const when = r.set ? `on ${r.on}` : `around ${r.on} (a quarter after the one before; the date is not set)`
        const by = r.set ? addDays(r.on, 1) : addDays(r.on, 14)
        const common = { by, date: r.set ? 'set' : 'assessed', timing: false, decided_by: `${sym}'s results release`, one_sided: '', after: null, why, report: r.on }
        // Its growth against the Street's path: the next report on its own estimate, a later one on its fiscal year's.
        const own = n === 0 && sheet?.next?.yoy != null && daysApart(sheet.next.on, r.on) <= SAME_REPORT_DAYS
        const g = own ? sheet.next.yoy : pathGrowthAt(sheet, r.on)
        if (g != null) {
            const [lo, hi] = pathBand(g), whose = own ? 'the Street\'s estimate for this report' : 'the Street\'s path for its fiscal year'
            out.push({
                ...common,
                text: `In the results ${sym} reports ${when}, will its revenue grow on the year faster than ${pc(hi)}, between ${pc(lo)} and ${pc(hi)} (about ${whose}, ${pc(g)}), or slower than ${pc(lo)}?`,
                driver: `standard:earnings:growth:${r.on}`, asks: 'measure',
                today: `${trend ? `Its revenue grew ${trend} on the year in its last reports (newest first). ` : ''}${whose[0].toUpperCase()}${whose.slice(1)}: ${pc(g)}.`,
                answers: [
                    { key: 'faster', label: `Faster than ${pc(hi)}`, moves: 'up', size: 'medium', starts: 'now', lasts: 'quarters', then: '' },
                    { key: 'on_path', label: `Between ${pc(lo)} and ${pc(hi)}`, moves: 'none', size: 'none', starts: null, lasts: null, then: '' },
                    { key: 'slower', label: `Slower than ${pc(lo)}`, moves: 'down', size: 'medium', starts: 'now', lasts: 'quarters', then: '' },
                ],
                as_today: 'on_path',
            })
        }
        if (n > 0) return
        out.push({
            ...common,
            text: `In the results ${sym} reports ${when}, will its EPS beat, match or miss the Street's estimate${r.estimate != null ? ` (the Street expects $${r.estimate})` : ''}?`,
            driver: `standard:earnings:eps:${r.on}`, today: line, asks: 'measure',
            answers: [
                { key: 'beat', label: `Beats the Street's EPS by more than ${Math.round(MATCH_BAND * 100)}%`, moves: 'up', size: 'small', starts: 'now', lasts: 'quarters', then: '' },
                { key: 'match', label: `Within ${Math.round(MATCH_BAND * 100)}% of the Street's EPS`, moves: 'none', size: 'none', starts: null, lasts: null, then: '' },
                { key: 'miss', label: `Misses the Street's EPS by more than ${Math.round(MATCH_BAND * 100)}%`, moves: 'down', size: 'small', starts: 'now', lasts: 'quarters', then: '' },
            ],
            as_today: 'match',
        })
        out.push({
            ...common,
            text: `In the results ${sym} reports ${when}, will it raise, keep or cut its guidance for the year?`,
            driver: `standard:earnings:guidance:${r.on}`, today: `What it guided last stands until then. ${line}`, asks: 'event',
            answers: [
                { key: 'raise', label: 'Raises its guidance', moves: 'up', size: 'medium', starts: 'now', lasts: 'quarters', then: '' },
                { key: 'keep', label: 'Keeps its guidance, or gives none', moves: 'none', size: 'none', starts: null, lasts: null, then: '' },
                { key: 'cut', label: 'Cuts its guidance', moves: 'down', size: 'medium', starts: 'now', lasts: 'quarters', then: '' },
            ],
            as_today: 'keep',
        })
    })
    return out
}

/** The plug-in list: which entities a set applies to, and how it builds. Add a set here. */
export const STANDARD = Object.freeze([
    { key: 'earnings', prefix: 'standard:earnings:', applies: (entity) => entity?.kind === 'company',
        build: async (entity, { today, deps }) => earningsQuestions(entity.code.slice(2), await deps.rows(entity.code.slice(2)), { today, sheet: await deps.sheet(entity.code.slice(2), today) }) },
])

const _deps = {
    read, save, oddsEntity, rows: (sym) => getEarningsRowsRaw(sym, 16), sheet: (sym, asOf) => factSheet(sym, asOf),
    now: () => new Date(),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * Write the standard questions an entity lacks and price them on the network's odds step → `{ ok, written, priced,
 * cost_usd }`. A report already asked (an open standard question on it, within SAME_REPORT_DAYS) is not asked again.
 * `apply: false` writes nothing. Never throws.
 */
export async function ensureStandard(symbolOrCode, { apply = true } = {}, deps = _deps) {
    const code = String(symbolOrCode).startsWith('C_') || String(symbolOrCode).startsWith('M_') ? String(symbolOrCode) : entityCode(symbolOrCode)
    try {
        const [entity] = await deps.read('entity', { code, active_until: null })
        if (!entity) return { ok: false, reason: 'the network does not run it', written: 0, priced: 0, cost_usd: 0 }
        const states = await deps.read('state', { entity: code })
        const state = states.sort((a, b) => String(a.week).localeCompare(String(b.week))).at(-1)
        if (!state) return { ok: false, reason: 'no state yet', written: 0, priced: 0, cost_usd: 0 }
        const week = state.week, today = deps.now().toISOString().slice(0, 10)
        const open = (await deps.read('question', { status: 'open' })).filter(q => q.entity === code)
        const have = open.filter(q => String(q.driver ?? '').startsWith('standard:'))
        const fresh = [], built = []
        for (const set of STANDARD) {
            if (!set.applies(entity)) continue
            const qs = await set.build(entity, { today, deps })
            built.push({ set, qs })
            for (const q of qs) {
                const kind = q.driver.split(':').slice(0, 3).join(':')
                const dup = have.some(h => String(h.driver).startsWith(kind) && daysApart(String(h.driver).split(':')[3] ?? h.by, q.report) <= SAME_REPORT_DAYS)
                if (dup || q.by <= week) continue
                const { report, ...rest } = q
                const id = `q_${randomUUID()}`
                fresh.push({ ...rest, id, entity: code, asked_week: week, status: 'open', answered: null, event: id, by_writer: 'standard' })
            }
        }
        // RETIRED: an open question of a set that the set no longer writes (an earlier set's), its day not yet come.
        const kindOf = (driver) => String(driver).split(':').slice(0, 3).join(':')
        // Only a kind the set still writes this time: a kind it wrote none of (its numbers not read just now) keeps its own.
        const retired = have.filter(h => h.by > today && built.some(({ set, qs }) => String(h.driver).startsWith(set.prefix)
            && qs.some(q => kindOf(q.driver) === kindOf(h.driver))
            && !qs.some(q => kindOf(q.driver) === kindOf(h.driver) && daysApart(String(h.driver).split(':')[3] ?? h.by, q.report) <= SAME_REPORT_DAYS)))
        if (retired.length && apply) { await deps.save('question', retired.map(q => ({ ...q, status: 'dropped' })), { why: 'standard questions no longer written (the set changed)' }); _forget() }
        if (!fresh.length) return { ok: true, written: 0, priced: 0, retired: retired.length, cost_usd: 0 }
        const all = await deps.read('entity', { active_until: null })
        const priced = await deps.oddsEntity(entity, week, { state, questions: fresh, names: new Map(all.map(e => [e.code, e.name])), byId: new Map([...open, ...fresh].map(q => [q.id, q])) })
        if (!priced.ok) return { ok: false, reason: `not priced: ${priced.reason}`, written: 0, priced: 0, cost_usd: priced.cost_usd ?? 0 }
        const pricedIds = new Set(priced.odds.map(o => o.question)), keep = fresh.filter(q => pricedIds.has(q.id))
        if (apply && keep.length) {
            await deps.save('question', keep, { why: 'standard questions (code): every report inside the house\'s horizons' })
            await deps.save('odds', priced.odds.filter(o => pricedIds.has(o.question)), { why: 'the network\'s odds on the standard questions' })
            _forget()
        }
        logger.info(LOG, 'standard questions', { code, written: keep.length, unpriced: fresh.length - keep.length, retired: retired.length })
        return { ok: true, written: keep.length, priced: keep.length, retired: retired.length, cost_usd: priced.cost_usd ?? 0 }
    } catch (err) {
        logger.warn(LOG, 'standard questions failed', { code, error: err.message })
        return { ok: false, reason: err.message, written: 0, priced: 0, cost_usd: 0 }
    }
}

/**
 * THE WEEKLY RUN WRITES THE SETS (state-chain.md §13, Roy 2026-12-16: earnings questions are COMPANY questions): each code of
 * a round whose entity a set applies to gets its standard questions written, priced and refreshed — every week, not only
 * when Prometheus judges it. One at a time (each reads the open questions); a failure is that entity's, logged. → `{ entities,
 * written, retired, cost_usd }`.
 */
export async function standardWeek(codes, { apply = true } = {}, deps = _deps) {
    const out = { entities: 0, written: 0, retired: 0, cost_usd: 0 }
    try {
        const ents = await deps.read('entity', { code: { $in: codes }, active_until: null })
        for (const e of ents) {
            if (!STANDARD.some(set => set.applies(e))) continue
            const r = await ensureStandard(e.code, { apply }, deps)
            out.entities++; out.written += r.written ?? 0; out.retired += r.retired ?? 0; out.cost_usd += r.cost_usd ?? 0
        }
    } catch (err) {
        logger.warn(LOG, 'the week\'s standard questions failed', err.message)
    }
    return out
}
