// THE EVENT REGISTER (docs/design/state-chain.md §11.2, §11.6 2 — Roy, 2026-12-06: "every known event is questioned").
// Every dated event ahead that a source we hold names, and the live questions that ask about it:
//   a REPORT of a covered name (a live trade of Prometheus's — the house's coverage): its date and consensus from FMP's
//            calendar (split under its row cap — a wide Finnhub read came back cut, 12 of the covered names' reports),
//            its hour from Finnhub's (two-week windows; a missing hour is unknown, never a missing report); it wants TWO questions — EPS against the consensus (code's, companyEarnings) and its STORY (a
//            question of the name's, decided on the report's days — Prometheus's);
//   a MARKET event: the Fed's meetings and FRED's release calendar (fred.provider) — a network question on it (matched by
//            its words and its date);
//   a SPLIT of a covered name (FMP's calendar): certain, nothing to ask — listed, never a gap (code restates the trade).
//   a COMPANY EVENT of a covered name (one-source.md §3.1; Roy, 2026-12-07: "any known event of the company — reports,
//            merge, FDA approval, contract etc."): the events his trade names (`events`: an FDA date, a vote, a deal, a
//            court date, a contract…), each with its day (`on`) or its deadline (`by`) and the question that asks it;
//   PROTEUS's REACTION (one-source.md §3.2): each event of a name he sets up (a BUY / SELL horizon), within his horizons,
//            needs his reaction question hanging off its question (`proteus.event`) — the report's off its EPS question.
//   an OPEN BRANCH of Prometheus's or Proteus's questions (one-source.md §2.6 — the one follow-up rule, followups.js): an
//            answer at 20%+ with no follow-up under it and no `ends` — its owner's gap (`follow`), a wake inside his caps.
// An event without its question is a GAP, named with its OWNER (code · prometheus · network · proteus). The register only reads;
// a gap's wake is its owner's (§11.5 step 2). Events a READER finds (a PDUFA, a court date, a vote) are questions by
// construction — Prometheus hands each in with its question.

import { situationDb } from './sourceDb.js'
import { latestRun, readRunKept } from './store.js'
import { epsFor } from './companyEarnings.js'
import { eventDay } from '../proteus/model.js'
import { openBranches } from './followups.js'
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
export function eventRegister({ trades = [], reports = [], fed = [], splits = [], nodes = [], cnodes = [], mine = [], today }) {
    const byId = new Map([...nodes, ...cnodes].map(n => [n.node_id, n]))
    const isLive = (id) => (byId.get(id)?.status ?? null) === 'live'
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
        // THIS report's EPS question (its report date), never last quarter's still open.
        const eps = epsFor(cnodes, sym, r.date)
        // Its story: a question of the name's (his trade's, his part's, or about it) decided on the report's days.
        // The ids his trade names: its questions and the ones its scenarios rest on (as the hand-in's check reads them).
        const named = [...(t.questions ?? []), ...(t.horizons ?? []).flatMap(h => (h.scenarios ?? []).flatMap(s => (s.answers ?? []).map(a => a.node_id)))]
        const story = storyQuestions(sym, r.date, [...byId.values()], named)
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
    // A covered name's own events (his trade's `events`): each with its question, live. One resolved is over (it happened);
    // one gone (dropped, never written) is his gap.
    for (const t of trades) {
        const sym = String(t.symbol).toUpperCase()
        for (const ev of t.events ?? []) {
            const date = ev.on ?? ev.by
            if (!isDay(date) || date < today) continue
            const st = byId.get(ev.question)?.status ?? null
            if (st && st !== 'live') continue
            const e = { symbol: sym, kind: 'event', event_kind: ev.kind, what: ev.what, date, dated: Boolean(ev.on), questions: { event: st ? [ev.question] : [] }, gaps: [] }
            if (!st) e.gaps.push({ want: 'question', owner: 'prometheus' })
            for (const g of e.gaps) gaps.push({ symbol: sym, kind: 'event', what: ev.what, date, ...g })
            company.push(e)
        }
    }
    // Proteus's reactions (one-source.md §3.2): a name he sets up — a BUY / SELL horizon still running — each event within
    // his horizons whose question is live (else the house's gap first) needs his reaction hanging off that question.
    for (const t of trades) {
        const sym = String(t.symbol).toUpperCase()
        const ends = (t.horizons ?? []).filter(h => ['buy', 'sell'].includes(h.verdict) && (!h.ends_on || h.ends_on > today)).map(h => h.ends_on).filter(isDay).sort().at(-1)
        if (!ends) continue
        const his = mine.filter(n => n.status === 'live' && n.proteus?.kind === 'reaction' && String(n.part ?? '').toUpperCase() === `PRO:${sym}`)
        // His own rule for "within his horizons" (proteus/model.eventDue: the day the reaction is read) — else a borderline
        // event the register wants and his check does not would wake him every day.
        const readOn = (e) => eventDay(e.kind === 'report' ? { kind: 'report', on: e.date } : { kind: e.event_kind, on: e.dated ? e.date : null, by: e.dated ? null : e.date }, e.kind === 'report' ? { date: e.date, hour: e.hour } : null)
        for (const e of company.filter(x => (x.kind === 'report' || x.kind === 'event') && x.symbol === sym && readOn(x) > today && readOn(x) <= ends)) {
            const houseQ = e.kind === 'report' ? e.questions.eps?.[0] : e.kind === 'event' ? e.questions.event?.[0] : null
            if (!houseQ || !isLive(houseQ)) continue
            const asked = his.some(n => n.proteus.event === houseQ || (e.kind === 'report' && n.proteus.report && n.proteus.on >= e.date))
            if (asked) continue
            const g = { want: 'reaction', owner: 'proteus', question: houseQ }
            e.gaps.push(g)
            gaps.push({ symbol: sym, kind: e.kind, what: e.what ?? 'the report', date: e.date, ...g })
        }
    }
    // Open branches of the owners who are woken by them (the one follow-up rule): Prometheus's and Proteus's, by name.
    const follow = []
    const children = [...cnodes, ...mine]
    for (const owner of ['prometheus', 'proteus']) {
        const theirs = (owner === 'proteus' ? mine : cnodes).filter(n => n.by === owner && n.status === 'live' && /^pro:/i.test(String(n.part ?? '')))
        for (const b of openBranches(theirs, { all: children, by: owner })) {
            const n = theirs.find(x => x.node_id === b.node_id)
            const symbol = String(n.part).slice(4).toUpperCase()
            if (!covered.has(symbol)) continue
            follow.push({ symbol, owner, node_id: b.node_id, option: b.option, label: b.label, question: n.question ?? null })
            gaps.push({ symbol, kind: 'follow_up', want: 'follow_up', owner, node_id: b.node_id, option: b.option })
        }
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
        events: company.filter(e => e.kind === 'event').length, events_without_question: company.filter(e => e.kind === 'event' && e.gaps.some(g => g.want === 'question')).length,
        without_reaction: company.filter(e => e.gaps.some(g => g.want === 'reaction')).length,
        open_branches: { prometheus: follow.filter(f => f.owner === 'prometheus').length, proteus: follow.filter(f => f.owner === 'proteus').length },
        splits: company.filter(e => e.kind === 'split').length,
        market: market.length, market_required: market.filter(e => e.required).length, market_gaps: market.filter(e => e.gap).length,
    }
    return { today, company, market, follow, gaps, counts }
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

/** Today in New York (the register's, the runs' and the market's day). */
export const etToday = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

/**
 * THE NEXT REPORT OF ONE NAME — the register's own source and rule, so the run that fills a gap asks about the report the
 * register sees (review 2026-12-07: the run read FMP's rows, the register FMP's calendar — a disagreement woke a name every
 * day): FMP's calendar over REPORT_DAYS, the first AFTER today (a report today is under way) → `{ date, estimate }`
 * (estimate null without a consensus) | null. Uses the calendar's cache (one window a day for every name).
 */
export async function nextReportOf(symbol, today) {
    const sym = String(symbol).toUpperCase()
    const rows = await getEarningsCalendarRaw(today, addDays(today, REPORT_DAYS), [sym])
    const r = rows.map(x => ({ date: String(x.date).slice(0, 10), estimate: typeof x.epsEstimated === 'number' ? x.epsEstimated : null })).filter(x => x.date > today).sort((a, b) => a.date.localeCompare(b.date))[0]
    return r ?? null
}

const _deps = {
    db: () => situationDb(),
    // The network's questions: the LATEST run's (review 2026-12-07: every run's "live" ones counted old runs' questions).
    network: async () => { const h = await latestRun(); const run = h ? await readRunKept(h.run_id) : null; return (run?.nodes ?? []).filter(n => n.status === 'live') },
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
    const today = etToday(deps.now())
    const sources = {}
    const read = async (name, fn, empty) => {
        try { const v = await fn(); sources[name] = 'ok'; return v ?? empty } catch (err) { sources[name] = `failed: ${err.message}`; logger.warn(LOG, `${name} not read`, err.message); return empty }
    }
    const db = await deps.db()
    const trades = await read('trades', () => db.collection('situation_trades').find({ status: 'live' }, { projection: { _id: 0, symbol: 1, id: 1, questions: 1, events: 1, 'horizons.ends_on': 1, 'horizons.verdict': 1, 'horizons.scenarios.answers': 1 } }).toArray(), [])
    const [nodes, cnodes, mine, reports, fed, splits] = await Promise.all([
        read('network', () => (deps.network ? deps.network() : db.collection('situation_nodes').find({ status: 'live' }, { projection: { _id: 0, node_id: 1, question: 1, resolve_by: 1, about: 1, part: 1 } }).toArray()), []),
        // The live ones, and the events' questions answered (an event over is no gap).
        read('company', () => db.collection('situation_company_nodes').find({ $or: [{ status: 'live' }, { node_id: { $in: trades.flatMap(t => (t.events ?? []).map(e => e.question)) } }], by: { $ne: 'proteus' } }, { projection: { _id: 0, node_id: 1, status: 1, question: 1, resolve_by: 1, earnings: 1, part: 1, about: 1, by: 1, given: 1, 'options.key': 1, 'options.label': 1, 'options.p': 1, 'options.ends': 1, 'options.dormant': 1 } }).toArray(), []),
        read('proteus', () => db.collection('situation_company_nodes').find({ status: 'live', by: 'proteus' }, { projection: { _id: 0, node_id: 1, status: 1, part: 1, proteus: 1, by: 1, question: 1, given: 1, 'options.key': 1, 'options.label': 1, 'options.p': 1, 'options.ends': 1, 'options.dormant': 1 } }).toArray(), []),
        read('reports', () => deps.reports(today, addDays(today, REPORT_DAYS), trades.map(t => t.symbol)), []),
        read('fed', () => deps.fed(today, addDays(today, MARKET_DAYS)), []),
        read('splits', () => deps.splits(today, addDays(today, REPORT_DAYS)), []),
    ])
    return { ...eventRegister({ trades, reports, fed, splits, nodes, cnodes, mine, today }), sources }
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
        if (out.has(e.symbol)) continue
        if (e.kind === 'event') { out.set(e.symbol, { kind: 'event_unasked', event_on: e.date, detail: `${e.what} (${e.dated ? 'on' : 'by'} ${e.date}): its question is gone — ask it again` }); continue }
        const what = mine.map(g => (g.want === 'eps' ? 'its EPS question is not priced' : 'it has no story question')).join(' and ')
        out.set(e.symbol, { kind: 'event_unasked', report_on: e.date, detail: `the report on ${e.date}${e.hour ? ` (${e.hour})` : ''}: ${what}` })
    }
    // His open branches (the one follow-up rule) — a name with no event gap only: an unasked event goes first.
    for (const f of (register?.follow ?? []).filter(f => f.owner === 'prometheus')) {
        const w = out.get(f.symbol)
        if (w && w.kind !== 'follow_up_gap') continue
        const line = `"${String(f.question ?? f.node_id).slice(0, 90)}" → ${f.label}`
        // `branch` (its first open one) keys its tries: a new branch left open is a new wake.
        out.set(f.symbol, { kind: 'follow_up_gap', branch: w?.branch ?? `${f.node_id}|${f.option}`, detail: w ? `${w.detail}; ${line}` : `no follow-up and no end under: ${line}` })
    }
    return out
}

/**
 * The register's gaps that are PROTEUS's (owner proteus: an event of a name he sets up without his reaction) → Map
 * SYMBOL → `{ kind: 'event_unasked', detail }` — what wakes his run (proteus/layer.js; one-source.md §3.2). Pure.
 */
export function proteusWakes(register) {
    const out = new Map()
    for (const e of register?.company ?? []) {
        if (!(e.gaps ?? []).some(g => g.owner === 'proteus')) continue
        const line = `${e.kind === 'report' ? 'the report' : e.what} (${e.kind === 'event' && !e.dated ? 'by' : 'on'} ${e.date})`
        const w = out.get(e.symbol)
        out.set(e.symbol, { kind: 'event_unasked', detail: w ? `${w.detail}; ${line}` : `no reaction of yours on: ${line}` })
    }
    for (const f of (register?.follow ?? []).filter(f => f.owner === 'proteus')) {
        const w = out.get(f.symbol)
        if (w && w.kind !== 'follow_up_gap') continue
        const line = `"${String(f.question ?? f.node_id).slice(0, 90)}" → ${f.label}`
        out.set(f.symbol, { kind: 'follow_up_gap', detail: w ? `${w.detail}; ${line}` : `no follow-up and no end under: ${line}` })
    }
    return out
}
