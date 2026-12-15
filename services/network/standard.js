// STANDARD QUESTIONS — the ones CODE writes for an entity (Roy, 2026-12-14: "build it": the company layer asked about
// earnings thinly — 62 of 341 company questions, mostly the next report, nothing on guidance — so a long horizon's worlds
// had no report in them at all).
//
// A plug-in list: each standard set says which entities it applies to and builds its questions from data (dates, the
// Street's estimate, the company's own record) — never from a model. Its questions are ordinary network questions on the
// entity (records.js's shape), priced by the network's odds step like any other, so his effects can rest on them and the
// weekly run carries them on. One written per real thing: a question already open for that report is not written again.
//
// First set — EARNINGS: for every report the company gives inside SPAN_MONTHS, (1) does its EPS beat, match or miss the
// Street's (within MATCH_BAND), and (2) does it raise, keep or cut its guidance in it. Known dates come from the earnings
// calendar (FMP /earnings: the next date set, `date: 'set'`); the reports after it are a quarter apart (`date: 'assessed'`).
// The company's record against the Street (its last reports, counted by code) is said as the question's "today" — the
// base rate the odds step starts from.

import { randomUUID } from 'crypto'
import { logger } from '../logger.service.js'
import { read, save } from './store.js'
import { entityCode, _forget } from './company.js'
import { oddsEntity } from './odds.js'
import { getEarningsRowsRaw } from '../../providers/fmp.provider.js'

const LOG = '[networkStandard]'
/** How far ahead the standard questions reach — the longest horizon a trade takes (24 months). */
export const SPAN_MONTHS = 24
/** A report "matches" the Street when its EPS is within this share of the estimate (or a cent). */
export const MATCH_BAND = 0.02
/** A quarter apart, for the reports after the next known one. */
const QUARTER_DAYS = 91
/** A known report and a question about it are the same report when their days are this close. */
const SAME_REPORT_DAYS = 30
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

/** The earnings set's questions for one company → network question records (no ids, odds or week yet). Pure. */
export function earningsQuestions(symbol, rows, { today, span = SPAN_MONTHS }) {
    const sym = String(symbol).toUpperCase(), record = surpriseRecord(rows), line = recordLine(record)
    const out = []
    for (const r of reportDates(rows, { today, until: addMonths(today, span) })) {
        const when = r.set ? `on ${r.on}` : `around ${r.on} (a quarter after the one before; the date is not set)`
        const by = r.set ? addDays(r.on, 1) : addDays(r.on, 14)
        const street = r.estimate != null ? ` (the Street expects $${r.estimate})` : ''
        out.push({
            text: `In the results ${sym} reports ${when}, will its EPS beat, match or miss the Street's estimate${street}?`,
            driver: `standard:earnings:eps:${r.on}`, today: line, by, date: r.set ? 'set' : 'assessed', asks: 'measure', timing: false,
            decided_by: `${sym}'s results release`,
            answers: [
                { key: 'beat', label: `Beats the Street's EPS by more than ${Math.round(MATCH_BAND * 100)}%`, moves: 'up', size: 'small', starts: 'now', lasts: 'quarters', then: '' },
                { key: 'match', label: `Within ${Math.round(MATCH_BAND * 100)}% of the Street's EPS`, moves: 'none', size: 'none', starts: null, lasts: null, then: '' },
                { key: 'miss', label: `Misses the Street's EPS by more than ${Math.round(MATCH_BAND * 100)}%`, moves: 'down', size: 'small', starts: 'now', lasts: 'quarters', then: '' },
            ],
            as_today: 'match', one_sided: '', after: null, why: 'A standard question (code): every report inside the house\'s horizons is asked.', report: r.on,
        })
        out.push({
            text: `In the results ${sym} reports ${when}, will it raise, keep or cut its guidance for the year?`,
            driver: `standard:earnings:guidance:${r.on}`, today: `What it guided last stands until then. ${line}`, by, date: r.set ? 'set' : 'assessed', asks: 'event', timing: false,
            decided_by: `${sym}'s results release`,
            answers: [
                { key: 'raise', label: 'Raises its guidance', moves: 'up', size: 'medium', starts: 'now', lasts: 'quarters', then: '' },
                { key: 'keep', label: 'Keeps its guidance, or gives none', moves: 'none', size: 'none', starts: null, lasts: null, then: '' },
                { key: 'cut', label: 'Cuts its guidance', moves: 'down', size: 'medium', starts: 'now', lasts: 'quarters', then: '' },
            ],
            as_today: 'keep', one_sided: '', after: null, why: 'A standard question (code): every report inside the house\'s horizons is asked.', report: r.on,
        })
    }
    return out
}

/** The plug-in list: which entities a set applies to, and how it builds. Add a set here. */
export const STANDARD = Object.freeze([
    { key: 'earnings', applies: (entity) => entity?.kind === 'company', build: async (entity, { today, deps }) => earningsQuestions(entity.code.slice(2), await deps.rows(entity.code.slice(2)), { today }) },
])

const _deps = {
    read, save, oddsEntity, rows: (sym) => getEarningsRowsRaw(sym, 16),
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
        const fresh = []
        for (const set of STANDARD) {
            if (!set.applies(entity)) continue
            for (const q of await set.build(entity, { today, deps })) {
                const kind = q.driver.split(':').slice(0, 3).join(':')
                const dup = have.some(h => String(h.driver).startsWith(kind) && daysApart(String(h.driver).split(':')[3] ?? h.by, q.report) <= SAME_REPORT_DAYS)
                if (dup || q.by <= week) continue
                const { report, ...rest } = q
                const id = `q_${randomUUID()}`
                fresh.push({ ...rest, id, entity: code, asked_week: week, status: 'open', answered: null, event: id, by_writer: 'standard' })
            }
        }
        if (!fresh.length) return { ok: true, written: 0, priced: 0, cost_usd: 0 }
        const all = await deps.read('entity', { active_until: null })
        const priced = await deps.oddsEntity(entity, week, { state, questions: fresh, names: new Map(all.map(e => [e.code, e.name])), byId: new Map([...open, ...fresh].map(q => [q.id, q])) })
        if (!priced.ok) return { ok: false, reason: `not priced: ${priced.reason}`, written: 0, priced: 0, cost_usd: priced.cost_usd ?? 0 }
        const pricedIds = new Set(priced.odds.map(o => o.question)), keep = fresh.filter(q => pricedIds.has(q.id))
        if (apply && keep.length) {
            await deps.save('question', keep, { why: 'standard questions (code): every report inside the house\'s horizons' })
            await deps.save('odds', priced.odds.filter(o => pricedIds.has(o.question)), { why: 'the network\'s odds on the standard questions' })
            _forget()
        }
        logger.info(LOG, 'standard questions', { code, written: keep.length, unpriced: fresh.length - keep.length })
        return { ok: true, written: keep.length, priced: keep.length, cost_usd: priced.cost_usd ?? 0 }
    } catch (err) {
        logger.warn(LOG, 'standard questions failed', { code, error: err.message })
        return { ok: false, reason: err.message, written: 0, priced: 0, cost_usd: 0 }
    }
}
