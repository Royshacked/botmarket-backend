// THE EVENT REGISTER (docs/design/state-chain.md §11.2, §11.6 2 — Roy, 2026-12-06: "every known event is questioned").
// Every dated event ahead that a source we hold names, and the live questions that ask about it:
//   a REPORT of a covered name (a live trade of Prometheus's — the house's coverage): its date and consensus from FMP's
//            calendar (split under its row cap — a wide Finnhub read came back cut, 12 of the covered names' reports),
//            its hour from Finnhub's (two-week windows; a missing hour is unknown, never a missing report); it wants TWO questions — EPS against the consensus (code's, companyEarnings) and its STORY (a
//            question of the name's, decided on the report's days — Prometheus's);
//   a MARKET event: the Fed's meetings and FRED's release calendar (fred.provider) — a network question on it (matched by
//            its words and its date);
//   a SPLIT of a covered name (FMP's calendar): certain, nothing to ask — listed, never a gap (code restates the trade).
// An event without its question is a GAP, named with its OWNER (code · prometheus · network). The register only reads;
// a gap's wake is its owner's (§11.5 step 2). Events a READER finds (a PDUFA, a court date, a vote) are questions by
// construction — Prometheus hands each in with its question.

import { situationDb } from './sourceDb.js'
import { fetchEarningsCalendarByDate } from '../../providers/finnhub.provider.js'
import { fetchFedEventsRange } from '../../providers/fred.provider.js'
import { getSplitsCalendarRaw, getEarningsCalendarRaw } from '../../providers/fmp.provider.js'
import { logger } from '../logger.service.js'

const LOG = '[situationEvents]'
/** How far ahead a report is registered (the EPS question's own window, companyEarnings.EPS_WINDOW_DAYS). */
export const REPORT_DAYS = 120
/** How far ahead market events are registered. */
export const MARKET_DAYS = 60
/** A report's story question is decided on the report's day or within this many days after it. */
export const STORY_DAYS = 10
/** A market question is matched to an event decided this many days before (a date written loosely) to after it. */
export const MATCH_BEFORE = 1, MATCH_AFTER = 5
/** The market events that must have a question; a low one (weekly claims, housing) is listed, not required. */
export const REQUIRED_IMPACT = Object.freeze(['high', 'medium'])

/** The words that tie a network question to a market event, by the event's short name. */
export const MARKET_WORDS = Object.freeze({
    FOMC: /\bFOMC\b|\bFed\b[^?]{0,60}\b(rate|raise|hike|cut|hold|decision|meeting)|rate decision/i,
    CPI: /\bCPI\b|consumer price/i,
    Jobs: /payroll|jobs report|unemployment rate|nonfarm/i,
    PCE: /\bPCE\b|personal consumption/i,
    GDP: /\bGDP\b/i,
    PPI: /\bPPI\b|producer price/i,
    JOLTS: /\bJOLTS\b|job openings/i,
    Retail: /retail sales/i,
    Housing: /housing starts|building permits/i,
    Claims: /jobless claims|initial claims/i,
})

const DAY = 864e5
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')
const within = (d, from, to) => isDay(d) && d >= from && d <= to

/**
 * A report's STORY questions (shared with Prometheus's hand-in check, run.js): the live questions of the name's — the
 * ids it names (`ids`: the trade's questions), its part's (`pro:SYM`), or any about it — decided on the report's day or
 * within STORY_DAYS after it; never its EPS question. `nodes` live questions `{ node_id, resolve_by, part, about,
 * earnings }`. → node ids. Pure.
 */
export function storyQuestions(symbol, reportOn, nodes = [], ids = []) {
    const sym = String(symbol).toUpperCase(), to = addDays(reportOn, STORY_DAYS), named = new Set(ids)
    const mine = (n) => named.has(n.node_id) || n.part === `pro:${sym}` || (n.about ?? []).map(s => String(s).toUpperCase()).includes(sym) || String(n.earnings?.symbol ?? '').toUpperCase() === sym
    return [...new Set(nodes.filter(n => n && (n.status ?? 'live') === 'live' && n.earnings?.kind !== 'eps' && mine(n) && within(String(n.resolve_by ?? '').slice(0, 10), reportOn, to)).map(n => n.node_id))]
}

/**
 * The register → `{ today, company: [...], market: [...], gaps: [...], counts }`. Pure.
 * @param {object} p
 * @param {Array} p.trades   live trades `{ symbol, id, questions: [node_id] }`
 * @param {Array} p.reports  Finnhub calendar rows `{ symbol, date, hour, epsEstimate }`
 * @param {Array} p.fed      fred events `{ date, event, short, impact, kind }`
 * @param {Array} p.splits   FMP split rows `{ symbol, date, numerator, denominator }`
 * @param {Array} p.nodes    live network questions `{ node_id, question, resolve_by }`
 * @param {Array} p.cnodes   live company-part questions `{ node_id, question, resolve_by, earnings }`
 */
export function eventRegister({ trades = [], reports = [], fed = [], splits = [], nodes = [], cnodes = [], today }) {
    const byId = new Map([...nodes, ...cnodes].map(n => [n.node_id, n]))
    const company = [], market = [], gaps = []
    const covered = new Map(trades.map(t => [String(t.symbol).toUpperCase(), t]))

    // A covered name's next report.
    const until = addDays(today, REPORT_DAYS)
    const nextOf = new Map()
    for (const r of reports) {
        const sym = String(r?.symbol ?? '').toUpperCase()
        if (!covered.has(sym) || !within(r.date, today, until)) continue
        if (!nextOf.has(sym) || r.date < nextOf.get(sym).date) nextOf.set(sym, r)
    }
    for (const [sym, r] of [...nextOf].sort((a, b) => a[1].date.localeCompare(b[1].date) || a[0].localeCompare(b[0]))) {
        const t = covered.get(sym)
        const eps = cnodes.filter(n => n.earnings?.kind === 'eps' && String(n.earnings.symbol).toUpperCase() === sym).map(n => n.node_id)
        // Its story: a question of the name's (his trade's, his part's, or about it) decided on the report's days.
        const story = storyQuestions(sym, r.date, [...byId.values()], t.questions ?? [])
        const estimate = typeof r.epsEstimate === 'number' ? r.epsEstimate : null
        const e = { symbol: sym, kind: 'report', date: r.date, hour: r.hour || null, estimate, questions: { eps, story }, gaps: [] }
        // The EPS question is CODE's (its shape, its band) and HIS to price (Roy, 2026-12-07: "wait" — it waits for his run,
        // never written unpriced): a gap of his. Without a consensus code cannot write it — the source's gap, no wake.
        // A report today is under way: too late to price (companyEarnings.nextReport writes none) — listed, no wake.
        if (!eps.length) e.gaps.push(estimate == null ? { want: 'eps', owner: 'source', note: 'no consensus EPS' } : r.date <= today ? { want: 'eps', owner: 'none', note: 'reports today' } : { want: 'eps', owner: 'prometheus' })
        if (!story.length) e.gaps.push({ want: 'story', owner: 'prometheus' })
        for (const g of e.gaps) gaps.push({ symbol: sym, kind: 'report', date: r.date, ...g })
        company.push(e)
    }
    // A covered name's split: certain — listed, nothing to ask.
    for (const s of splits) {
        const sym = String(s?.symbol ?? '').toUpperCase()
        if (!covered.has(sym) || !within(s.date, today, until)) continue
        company.push({ symbol: sym, kind: 'split', date: s.date, ratio: `${s.numerator}:${s.denominator}`, certain: true, questions: {}, gaps: [] })
    }
    company.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol))

    // The market's events.
    const mto = addDays(today, MARKET_DAYS)
    for (const f of fed) {
        if (!within(f.date, today, mto)) continue
        const words = MARKET_WORDS[f.short]
        const from = addDays(f.date, -MATCH_BEFORE), to = addDays(f.date, MATCH_AFTER)
        const asked = words ? nodes.filter(n => words.test(n.question ?? '') && within(String(n.resolve_by ?? '').slice(0, 10), from, to)).map(n => n.node_id) : []
        const required = REQUIRED_IMPACT.includes(f.impact)
        const e = { kind: f.kind === 'fomc' ? 'fomc' : 'release', short: f.short ?? null, what: f.event, date: f.date, impact: f.impact ?? null, required, questions: asked, gap: required && !asked.length }
        if (e.gap) gaps.push({ kind: e.kind, short: e.short, what: e.what, date: e.date, want: 'question', owner: 'network' })
        market.push(e)
    }

    const counts = {
        covered: covered.size, reports: company.filter(e => e.kind === 'report').length,
        reports_without_eps: company.filter(e => e.gaps.some(g => g.want === 'eps')).length,
        reports_without_story: company.filter(e => e.gaps.some(g => g.want === 'story')).length,
        splits: company.filter(e => e.kind === 'split').length,
        market: market.length, market_required: market.filter(e => e.required).length, market_gaps: market.filter(e => e.gap).length,
    }
    return { today, company, market, gaps, counts }
}

/** Finnhub's hours over [from, to] in HOUR_WINDOW_DAYS windows → Map `SYMBOL|date` → hour. Failures leave hours unknown. */
export const HOUR_WINDOW_DAYS = 14
async function hoursOf(from, to) {
    const out = new Map()
    for (let a = from; a <= to; a = addDays(a, HOUR_WINDOW_DAYS)) {
        const b = addDays(a, HOUR_WINDOW_DAYS - 1) < to ? addDays(a, HOUR_WINDOW_DAYS - 1) : to
        const r = await fetchEarningsCalendarByDate(a, b)
        for (const x of r?.earningsCalendar ?? []) if (x?.hour) out.set(`${String(x.symbol).toUpperCase()}|${x.date}`, x.hour)
    }
    return out
}

const _deps = {
    db: () => situationDb(),
    // The covered names' reports: FMP's dates and consensus, Finnhub's hour.
    reports: async (from, to, symbols) => {
        const rows = await getEarningsCalendarRaw(from, to, symbols)
        const hours = await hoursOf(from, to).catch(() => new Map())
        return rows.map(r => ({ symbol: r.symbol, date: String(r.date).slice(0, 10), hour: hours.get(`${String(r.symbol).toUpperCase()}|${String(r.date).slice(0, 10)}`) ?? null, epsEstimate: r.epsEstimated ?? null }))
    },
    fed: (from, to) => fetchFedEventsRange(from, to),
    splits: (from, to) => getSplitsCalendarRaw(from, to),
    now: () => new Date(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The register as of today, read from the house's data → the register + `sources` (each source's read: ok or its error).
 * A source that fails is named, never taken as "no events". Never throws.
 */
export async function readEvents(deps = _deps) {
    const today = deps.now().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    const sources = {}
    const read = async (name, fn, empty) => {
        try { const v = await fn(); sources[name] = 'ok'; return v ?? empty } catch (err) { sources[name] = `failed: ${err.message}`; logger.warn(LOG, `${name} not read`, err.message); return empty }
    }
    const db = await deps.db()
    const trades = await read('trades', () => db.collection('situation_trades').find({ status: 'live' }, { projection: { _id: 0, symbol: 1, id: 1, questions: 1 } }).toArray(), [])
    const [nodes, cnodes, reports, fed, splits] = await Promise.all([
        read('network', () => db.collection('situation_nodes').find({ status: 'live' }, { projection: { _id: 0, node_id: 1, question: 1, resolve_by: 1 } }).toArray(), []),
        read('company', () => db.collection('situation_company_nodes').find({ status: 'live', by: { $ne: 'proteus' } }, { projection: { _id: 0, node_id: 1, question: 1, resolve_by: 1, earnings: 1, part: 1, about: 1 } }).toArray(), []),
        read('reports', () => deps.reports(today, addDays(today, REPORT_DAYS), trades.map(t => t.symbol)), []),
        read('fed', () => deps.fed(today, addDays(today, MARKET_DAYS)), []),
        read('splits', () => deps.splits(today, addDays(today, REPORT_DAYS)), []),
    ])
    return { ...eventRegister({ trades, reports, fed, splits, nodes, cnodes, today }), sources }
}

/**
 * The register's gaps that are HIS (owner prometheus) → Map SYMBOL → `{ kind: 'event_unasked', detail }` — what wakes
 * his run (revision.js; Roy, 2026-12-07: "at once"). Pure.
 */
export function prometheusWakes(register) {
    const out = new Map()
    for (const e of register?.company ?? []) {
        const mine = (e.gaps ?? []).filter(g => g.owner === 'prometheus')
        if (!mine.length) continue
        const what = mine.map(g => (g.want === 'eps' ? 'its EPS question is not priced' : 'it has no story question')).join(' and ')
        out.set(e.symbol, { kind: 'event_unasked', detail: `the report on ${e.date}${e.hour ? ` (${e.hour})` : ''}: ${what}` })
    }
    return out
}
