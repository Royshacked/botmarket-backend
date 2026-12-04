// THE TIMING READ — MENTOR on the Swing and Long term lists (docs/design/forecast-view.md §6 2; Roy, 2026-11-28: Argus is
// dropped; "networks odds for industry and company and prometheus read — they decide if now or wait", "i want proteus
// chart insight as well"). Before 2026-11-28 Argus read each Buy against its chart (Roy, 2026-11-02, replacing "Ask
// Argus"); the table, the week and the row it lands on are unchanged.
//
// WHO DECIDES WHAT. Every name on a list is the analyst's Buy (Prometheus's read: the thesis and the target). Then:
//   1. CODE reads the situation network on the COMPANY and its INDUSTRY on the book's window (swing near, long term far;
//      the company's own call first, else its nearest scored basket — themes are not part of this read):
//        called to LOSE  → `against`, no model call;
//        no call yet     → `wait_odds`: wait for the network to call it — the odds now against the 60% mark;
//        called to WIN   → 2.
//   2. MENTOR reads the name — the analyst's thesis, target and what breaks it, the network's line, PROTEUS's measured
//      read on the book's scale (how it moves in its own σ, where it sits, the normal pullback), last night's chart and
//      levels, the next report — and answers `now`, or `wait` for a PRICE he names (a number, graded).
//
// GRADED (forecast-view.md §6 2). Every read is kept in `book_timing_history` beside the current one, with its price and
// SPY's on the read day. `now` and `against`: after GRADE_DAYS, the name's return against SPY's (now right when it beat
// SPY; against right when it lost to it). `wait` (a price): right when the price was touched within GRADE_DAYS — a better
// entry came — else right only if buying at the read lost to SPY anyway. `wait_odds`: graded the first week the network
// calls it (right when the price then is under the read's), or when the name leaves the lists (right when buying at the
// read would have lost to SPY by then). The record counts a name once per GRADE_DAYS (the weekly reads of one name
// overlap; the record says so).
//
// WHICH NAMES. The rows ON a list (houseBook: on the list, live, rated buy or strong buy). WEEKLY: a read belongs to its
// ET week (Monday's date), due when the name has none this week or Prometheus re-set the target since. The house's: one
// row per name for every user, the spend on the house ledger as monitor spend. Batched (BATCH names a call,
// BATCHES_PER_RUN calls a run) on the screener's monitor. BOOK_TIMING=false is the kill switch. Never throws.

import { getDb } from '../providers/mongodb.provider.js'
import { COLLECTION as COVERAGE } from '../api/analyst/coverage.service.js'
import { COLLECTION as STATS } from './dailyScreener.service.js'
import { techLine } from './screenerStats.format.js'
import { getHouseModels } from './houseModels.service.js'
import { oneShotText } from './oneShot.service.js'
import { DEFAULT_MODEL } from './llmModels.js'
import { calcCost, recordUsage } from './tokenUsage.service.js'
import { houseLedgerUserId } from '../api/user/user.model.js'
import { extractFirstJSON } from '../monitoring/parsers/llmReply.parser.js'
import { networkViews, viewLine, BOOK_WINDOW } from './situation/networkView.js'
import { CALL_AT } from './situation/industries.js'
import { profileFor } from './stockProfile.service.js'
import { scaleOf } from './stockProfile.engine.js'
import { rowLines } from './stockProfile.format.js'
import { getTickerAggregates } from '../providers/candles.provider.js'
import { config } from './config.js'
import { logger } from './logger.service.js'

const LOG = '[bookTiming]'
export const COLLECTION = 'book_timing_reads'
export const HISTORY = 'book_timing_history'
/** Mentor's answers. */
export const VERDICTS = Object.freeze(['now', 'wait'])
/** Every verdict a read can carry — Mentor's two and code's two. */
export const ALL_VERDICTS = Object.freeze(['now', 'wait', 'wait_odds', 'against'])
/** The ratings that get a timing read — the lists are the long side. */
export const BUY_RATINGS = Object.freeze(['strong_buy', 'buy'])
/** Names per call, and calls per run (a run is one monitor tick). */
export const BATCH = 15
export const BATCHES_PER_RUN = 2
/** A failed or skipped name is tried again after this long — not every tick. */
export const RETRY_MS = 6 * 60 * 60 * 1000
/** The run is looked at no more often than this (the monitor ticks every 5 minutes). */
export const CHECK_EVERY_MS = 30 * 60 * 1000
/** A read is graded this long after it was made (Roy, 2026-11-28: ~20 trading days). */
export const GRADE_DAYS = 28
/** Reads graded a run at most (each reads one name's daily bars). */
export const GRADES_PER_RUN = 20
const TEXT_CHARS = 240
const DAY_MS = 86_400_000

const _deps = {
    db:      () => getDb(),
    // Imported when used: houseBook reads these reads back (readsFor), so a static import would be a cycle.
    book:    async () => (await import('./houseBook.service.js')).houseBook(),
    // PROMETHEUS AS THE COMPANY LAYER (PROMETHEUS_LAYER; prometheus-company-layer.md §9.6): a list row is one of his BUYs —
    // his trade read the network already, so no gate; the thesis and what breaks it are his trade's.
    layer:   async () => (await import('./prometheus/layer.js')).layerOn(),
    trades:  async () => (await import('./prometheus/store.js')).liveTrades(),
    enabled: () => config.bookTiming,
    send:    (args) => oneShotText(args),
    model:   async () => { try { return (await getHouseModels()).chatModel || DEFAULT_MODEL } catch { return DEFAULT_MODEL } },
    costOf:  (model, usage) => calcCost(model, usage),
    ledger:  () => houseLedgerUserId(),
    record:  (userId, model, usage) => recordUsage(userId, model, usage, 'bookTiming', { monitor: true }),
    views:   (symbols) => networkViews(symbols),
    profile: (symbol, scale) => profileFor(symbol, { scales: [scale] }),
    bars:    (symbol, from, to) => getTickerAggregates(symbol, { timeSpan: 'day', multiplier: 1, from, to }),
    now:     () => Date.now(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

let _checkedAt = 0
let _active = false
const _triedAt = new Map()
/** Test seam. */
export function _reset() { _checkedAt = 0; _active = false; _triedAt.clear() }

const _r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null)
const _f = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '—')
const _pct = (p) => `${Math.round(p * 100)}%`
const _etDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

/** The ET week a moment belongs to → its Monday, YYYY-MM-DD. Pure. */
export function weekOf(ms) {
    const day = _etDay(ms)
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay()            // 0 Sunday … 6 Saturday
    return _etDay(Date.parse(`${day}T12:00:00Z`) - ((dow + 6) % 7) * DAY_MS)
}

/** The book rows a timing read is for: on a list, live, rated buy. Pure. `book` is houseBook()'s answer. */
export function readable(book) {
    // ONE READ A NAME (CR 2026-12-04): a name a BUY on both lists (his trade's swing and long-term horizons) is read once,
    // on the nearer list — the current read is kept by symbol, and two reads of it overwrote each other.
    const seen = new Set()
    return ['swing', 'long_term'].flatMap(b => (book?.[b] ?? [])
        .filter(r => r.list === 'on' && r.state === 'live' && BUY_RATINGS.includes(r.rating))
        .map(r => ({ ...r, book: b })))
        .filter(r => !seen.has(r.symbol) && seen.add(r.symbol))
}

/** The rows due a read this week: none stored for `week`, or the target re-set since the stored one. Pure. */
export function dueRows(rows, stored, week) {
    return rows.filter(r => {
        const s = stored.get(r.symbol)
        return !s || s.week !== week || (s.set_at ?? null) !== (r.set_at ?? null)
    })
}

// ─── 1. the network's gate (code) ───

/**
 * The network on the company and its industry for a book → `{ state: 'win' | 'lose' | 'none', on, name, p_win, p_lose }`.
 * The company's own call first; then — for a name the network SENT on a theme's call (`origin` `{ source: 'network',
 * kind: 'theme', code }`; Roy, 2026-11-28) — that theme; then the nearest scored basket with a call. Other themes are not
 * read. With no call anywhere, the odds of the first of those — what `wait_odds` waits on. No view → `{ state: 'none' }`.
 * Pure.
 */
export function networkGate(view, book, origin = null) {
    const w = BOOK_WINDOW[book] ?? 'near'
    if (!view) return { state: 'none', on: null, name: null, p_win: null, p_lose: null }
    const sentBy = origin?.source === 'network' && origin.kind === 'theme' && origin.code
        ? view.themes.find(t => String(t.code) === String(origin.code)) : null
    const rows = [
        ...(view.company ? [{ on: 'company', name: view.symbol, x: view.company[w] }] : []),
        ...(sentBy ? [{ on: 'theme', name: String(sentBy.name).replace(/ \(theme\)$/, ''), x: sentBy[w] }] : []),
        ...view.industries.map(r => ({ on: 'industry', name: r.name, x: r[w] })),
    ].filter(r => r.x)
    const pick = (r) => ({ on: r?.on ?? null, name: r?.name ?? null, p_win: r?.x.p_win ?? null, p_lose: r?.x.p_lose ?? null })
    const called = rows.find(r => r.x.call)
    if (called) return { state: called.x.call, ...pick(called) }
    return { state: 'none', ...pick(rows[0]) }
}

/** A code verdict's read (no model): `against` or `wait_odds`. Pure. */
export function gateRead(gate, book) {
    const window = book === 'long_term' ? 'far, 6–24 months' : 'near, 0–6 months'
    const what = gate.on === 'company' ? gate.name : gate.on === 'theme' ? `the theme ${gate.name}` : gate.name ? `its industry ${gate.name}` : 'it'
    if (gate.state === 'lose') {
        return { verdict: 'against', wait_for: null, wait_price: null, wrong_if: null,
            why: `The situation network calls ${what} to lose (${window}) — not a buy while it does.` }
    }
    const odds = Number.isFinite(gate.p_win)
        ? `${_pct(gate.p_win)} to win${Number.isFinite(gate.p_lose) ? `, ${_pct(gate.p_lose)} to lose` : ''} now; a call at ${_pct(CALL_AT)}` : 'no score on it yet'
    return { verdict: 'wait_odds', wait_for: `the situation network to call ${what} to win (${window}; ${odds})`, wait_price: null, wrong_if: null,
        why: 'The analyst\'s Buy stands; the network does not call it to win yet.' }
}

// ─── 2. Mentor's read (the model) ───

const _killText = (k) => (typeof k === 'string' ? k : k?.condition ?? k?.what ?? k?.note ?? null)
const _firstSentence = (t) => { const s = String(t ?? '').trim(); const m = s.match(/^.{20,300}?[.!?](\s|$)/); return (m ? m[0] : s.slice(0, 240)).trim() || null }

/** Proteus's read on the book's scale as one line, or null. Pure. */
export function proteusLine(entry, book) {
    const r = rowLines(entry, scaleOf(book === 'long_term' ? 'long term' : 'swing'))
    if (!r?.lines?.length) return null
    return r.lines.map(([k, v]) => `${k}: ${v}`).join(' — ')
}

/**
 * One name as Mentor reads it — the analyst's thesis in a line, the network's line, Proteus's read, the chart in a line,
 * its levels in dollars. Pure. `row` a book row, `cov` its coverage ({ thesis, kill_criteria }), `stats` its overnight
 * stats or null, `today` the ET date: a report before it is not shown — the stats' date can lag a report already out
 * (a name was told to "wait for the report on 2026-10-30" on 11-02, the second live run). `network` / `proteus` lines.
 */
export function nameText(row, cov, stats, { today = null, network = null, proteus = null } = {}) {
    const thesis = [
        `the analyst ${String(row.rating).replace('_', ' ')}${row.conviction?.level ? ` (${row.conviction.level} conviction)` : ''}`,
        Number.isFinite(row.target) ? `target ${_f(row.target)}${row.target_date ? ` by ${row.target_date}` : ''}` : null,
        Number.isFinite(row.upside_pct) ? `${row.upside_pct >= 0 ? '+' : ''}${_f(row.upside_pct, 1)}% from here` : null,
    ].filter(Boolean).join(', ')
    const why = _firstSentence(cov?.thesis) ?? (row.origin?.source === 'pythia' ? row.origin?.why : null)
    const kill = (Array.isArray(cov?.kill_criteria) ? cov.kill_criteria : []).map(_killText).find(Boolean) ?? row.origin?.caution ?? null
    const tech = techLine(stats)
    const levels = stats?.close ? [
        `close ${_f(stats.close)}`, `20d avg ${_f(stats.sma20)}`, `50d avg ${_f(stats.sma50)}`,
        `20d range ${_f(stats.low20)}–${_f(stats.high20)}`, `52w range ${_f(stats.low52w)}–${_f(stats.high52w)}`,
        Number.isFinite(stats.atr_pct) ? `ATR ${_f(stats.atr_pct, 1)}%` : null,
    ].filter(Boolean).join(' · ') : 'no chart today'
    const ahead = stats?.next_earnings && (!today || String(stats.next_earnings).slice(0, 10) >= today)
    const earnings = ahead ? ` | next report ${stats.next_earnings}` : ''
    return `${row.symbol}${row.name ? ` (${row.name})` : ''} — ${row.book === 'swing' ? 'SWING' : 'LONG TERM'} | ${thesis}`
        + `${why ? ` | thesis: ${why}` : ''}${kill ? ` | wrong if: ${kill}` : ''}`
        + `${network ? ` | the network: ${network}` : ''}`
        + `${proteus ? ` | how it moves (measured, its own σ): ${proteus}` : ''}`
        + ` | chart: ${tech ?? '—'} | levels: ${levels}${earnings}`
}

export const SYSTEM = `You are the trader. Each name below is the house's: the analyst has a BUY thesis and a price target on it (the house's Swing list — a trade over weeks to months — or its Long term list — a holding over years), and the house's situation network calls the company or its industry TO WIN on that list's window. Both stand; do not re-judge them. Your job is the one question they leave open: is NOW a good time to buy, or is it better to WAIT for a lower price — and which.

Each name: its book, the analyst's rating, target and the upside from here, his thesis in a line and what would break it; the network's line; HOW IT MOVES — the house's measured read, from its own candles in its own σ (the bottom line, the normal pullback, its runs and pullbacks, the trend's habit; a description, never a rule that beats holding); its CHART from last night's close — the trend against its 20- and 50-day averages, the 5- and 20-session return with relative strength against SPY, volume against its 50-day, where it sits in its 52-week range — its LEVELS in dollars, and its next report when one is scheduled.

THE DEFAULT IS NOW. The analyst found it worth buying at this price and the network calls it to win; waiting has a cost — the move can leave without you. Say WAIT only for a price you can name that a stock this volatile tags in ordinary trading: inside its 20-day range or a normal pullback away (the measured read), on a name stretched far above its averages after a vertical run, or with a report days away on a name that moves hard on reports. "Up a lot lately" or "near the 52-week high" is not a reason on its own: strength into a high is often the trade. A list where every name says wait tells the reader nothing — if you cannot name the price, the answer is now.

Read the chart against the horizon. A swing name is about the next weeks; a long-term name forgives more: wait only for a parabolic run or a report close by.

Answer for EVERY name:
- "verdict": "now" or "wait".
- "wait_price": when you say wait — the price you would buy at, a NUMBER in dollars (one of its levels or a normal pullback from the close). Null for now. It is graded: was it touched within four weeks?
- "wait_for": when you say wait — that price in words ("a pullback to the 50-day near 41.20"). Empty for now.
- "wrong_if": one sentence — what in the price would make your call wrong (for now: the level whose loss says you were early; for wait: the move that says the wait cost the trade).
- "why": one sentence — what in the chart and the measured read decides it.

No stops or targets of your own; the target is the analyst's. Output ONLY a JSON object, no prose:
{"reads":[{"symbol":"ABC","verdict":"wait","wait_price":41.2,"wait_for":"...","wrong_if":"...","why":"..."}]}`

/**
 * The model's reply held to the names asked: a known symbol, a verdict of VERDICTS, text trimmed; a wait needs a price
 * under `closes`' (the name's close) and above zero. → Map symbol → read. Pure.
 */
export function normalizeReads(raw, symbols, closes = new Map()) {
    const asked = new Set(symbols)
    const txt = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, TEXT_CHARS) : null)
    const out = new Map()
    for (const r of Array.isArray(raw?.reads) ? raw.reads : []) {
        const symbol = String(r?.symbol ?? '').toUpperCase()
        const verdict = String(r?.verdict ?? '').toLowerCase()
        if (!asked.has(symbol) || out.has(symbol) || !VERDICTS.includes(verdict)) continue
        let price = null
        if (verdict === 'wait') {
            price = Number(r.wait_price)
            const close = closes.get(symbol)
            // A wait is for a LOWER price, said as a number: one at or over the close, or none, is not a read the grade can use.
            if (!(price > 0) || (Number.isFinite(close) && price >= close)) continue
        }
        // It reads after "Wait — for", so a capital opening a sentence ("A pullback to…") is lowered; a name or ticker
        // ("SPY", "Q3") keeps its case.
        const said = verdict === 'wait' ? (txt(r.wait_for) ?? `a pullback to ${_f(price)}`) : null
        const waitFor = said && /^[A-Z](?=[a-z]|\s[a-z])/.test(said) ? said[0].toLowerCase() + said.slice(1) : said
        out.set(symbol, { verdict, wait_for: waitFor, wait_price: verdict === 'wait' ? _r2(price) : null, wrong_if: txt(r.wrong_if), why: txt(r.why) })
    }
    return out
}

async function _stored(db, symbols) {
    const docs = await db.collection(COLLECTION).find({ _id: { $in: symbols } }).toArray()
    return new Map(docs.map(d => [d._id, d]))
}

/** SPY's last close on the screener's day, or null. */
async function _spyClose(db, day) {
    if (!day) return null
    const s = await db.collection(STATS).findOne({ day, symbol: 'SPY' }, { projection: { _id: 0, close: 1 } }).catch(() => null)
    return s?.close ?? null
}

async function _readBatch(db, rows, { week, nowMs, deps }) {
    const symbols = rows.map(r => r.symbol)
    const layer = await Promise.resolve(deps.layer?.()).catch(() => false)
    const [covs, statsDay, views] = await Promise.all([
        layer ? (async () => { const { tradeCoverages } = await import('./prometheus/asCoverage.js'); return tradeCoverages((await deps.trades()).filter(t => symbols.includes(t.symbol))) })()
            : db.collection(COVERAGE).find({ symbol: { $in: symbols }, status: 'active' }, { projection: { _id: 0, symbol: 1, thesis: 1, kill_criteria: 1 } }).toArray(),
        db.collection(STATS).find({}, { projection: { _id: 0, day: 1 } }).sort({ day: -1 }).limit(1).next(),
        Promise.resolve(deps.views(symbols)).catch(() => ({})),
    ])
    const stats = statsDay?.day
        ? await db.collection(STATS).find({ day: statsDay.day, symbol: { $in: symbols } }, { projection: { _id: 0, closes20: 0 } }).toArray()
        : []
    // His trades give a coverage a list (asCoverage `book`): the row's own horizon's "what breaks it", not the other list's.
    const covBy = new Map(covs.map(c => [c.book ? `${c.symbol}|${c.book}` : c.symbol, c])), statsBy = new Map(stats.map(s => [s.symbol, s]))
    const covOf = (r) => covBy.get(`${r.symbol}|${r.book}`) ?? covBy.get(r.symbol)
    const spy = await _spyClose(db, statsDay?.day)
    for (const s of symbols) _triedAt.set(s, nowMs)
    // A name with no chart tonight (outside the screener's universe, or no bar) is not read: timing is a chart question
    // (the first live run, 2026-11-02). Tried again after RETRY_MS.
    rows = rows.filter(r => statsBy.get(r.symbol)?.close)
    if (!rows.length) return { read: 0, cost: 0, coded: 0 }
    // 1. The network's gate, by code.
    const reads = new Map(), toMentor = []
    for (const r of rows) {
        const gate = networkGate(views?.[r.symbol], r.book, r.origin)
        if (gate.state === 'win' || layer) toMentor.push({ r, gate })
        else reads.set(r.symbol, { ...gateRead(gate, r.book), by: 'code', odds: gate })
    }
    const coded = reads.size
    // 2. Mentor, on the names the network calls to win.
    let cost = 0
    const model = await deps.model()
    if (toMentor.length) {
        const proteus = await Promise.all(toMentor.map(({ r }) => Promise.resolve(deps.profile(r.symbol, scaleOf(r.book === 'long_term' ? 'long term' : 'swing'))).catch(() => null)))
        const today = _etDay(nowMs)
        const userText = `NAMES (${toMentor.length}):\n${toMentor.map(({ r }, i) => nameText(r, covOf(r), statsBy.get(r.symbol),
            { today, network: viewLine(views?.[r.symbol]) || null, proteus: proteusLine(proteus[i], r.book) })).join('\n')}`
        const ledger = await Promise.resolve(deps.ledger()).catch(() => null)
        const onUsage = (usage) => {
            cost += Number(deps.costOf(model, usage)) || 0
            if (ledger) Promise.resolve(deps.record(ledger, model, usage)).catch(() => {})
        }
        try {
            const text = await deps.send({ model, systemText: SYSTEM, userText, maxTokens: 6000, onUsage })
            const closes = new Map(toMentor.map(({ r }) => [r.symbol, statsBy.get(r.symbol)?.close]))
            const got = normalizeReads(extractFirstJSON(text), toMentor.map(({ r }) => r.symbol), closes)
            for (const { r, gate } of toMentor) if (got.has(r.symbol)) reads.set(r.symbol, { ...got.get(r.symbol), by: 'mentor', odds: gate })
        } catch (err) {
            logger.warn(LOG, `${toMentor.length} names not read by the trader — tried again in ${RETRY_MS / 3_600_000}h: ${err.message}`)
        }
    }
    const at = new Date(nowMs).toISOString()
    const doc = (r) => ({
        symbol: r.symbol, book: r.book, week, set_at: r.set_at ?? null, ...reads.get(r.symbol),
        price: _r2(statsBy.get(r.symbol)?.close ?? r.price ?? null), price_day: statsDay?.day ?? null, spy: _r2(spy), read_at: at, model: reads.get(r.symbol).by === 'mentor' ? model : null,
    })
    const done = rows.filter(r => reads.has(r.symbol))
    if (done.length) {
        // Every field set: one current read per symbol, this one replacing the last; and the read kept for its grade.
        await db.collection(COLLECTION).bulkWrite(done.map(r => ({ updateOne: { filter: { _id: r.symbol }, update: { $set: doc(r) }, upsert: true } })))
        await db.collection(HISTORY).bulkWrite(done.map(r => ({ updateOne: { filter: { _id: `${r.symbol}|${r.book}|${week}` }, update: { $set: doc(r) }, upsert: true } })))
    }
    if (done.length < rows.length) logger.warn(LOG, `${rows.length - done.length} of ${rows.length} names had no usable read — tried again in ${RETRY_MS / 3_600_000}h`)
    return { read: done.length, cost, coded }
}

// ─── the grades ───

/** Bars → `[{ day, low, close }]` ascending, ET days. Pure. */
export function dayBars(bars) {
    return (bars ?? []).filter(b => Number.isFinite(b?.close))
        .map(b => ({ day: _etDay(b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000), low: Number.isFinite(b.low) ? b.low : b.close, close: b.close }))
        .sort((a, b) => a.day.localeCompare(b.day))
}

/** The close on (or last before) a day → number or null. Pure. */
const _closeOn = (bars, day) => { let c = null; for (const b of bars) { if (b.day > day) break; c = b.close } return c }

/**
 * Grade one read → `{ result: 'right' | 'wrong', ret, spy_ret, touched?, at }` or null (not yet). `bars` / `spyBars` the
 * name's and SPY's dayBars from the read day; `now` the ET date; `call` — for a wait_odds: `{ day, price }`, the first
 * later read in which the network called it (or `{ left: day }` when the name left the lists). Pure.
 */
export function gradeRead(read, bars, spyBars, { now, call = null } = {}) {
    const end = _etDay(Date.parse(`${read.price_day}T12:00:00Z`) + GRADE_DAYS * DAY_MS)
    const ret = (day) => { const c = _closeOn(bars, day); return Number.isFinite(c) && read.price > 0 ? c / read.price - 1 : null }
    const spyRet = (day) => { const c = _closeOn(spyBars, day); return Number.isFinite(c) && read.spy > 0 ? c / read.spy - 1 : null }
    if (read.verdict === 'wait_odds') {
        if (call?.day && Number.isFinite(call.price)) {
            return { result: call.price < read.price ? 'right' : 'wrong', ret: _r4(call.price / read.price - 1), spy_ret: _r4(spyRet(call.day)), at: call.day, how: 'called' }
        }
        if (!call?.left) return null
        const r = ret(call.left), s = spyRet(call.left)
        if (r == null || s == null) return null
        return { result: r < s ? 'right' : 'wrong', ret: _r4(r), spy_ret: _r4(s), at: call.left, how: 'left' }
    }
    if (now < end) return null
    const r = ret(end), s = spyRet(end)
    if (r == null || s == null) return null
    if (read.verdict === 'now') return { result: r > s ? 'right' : 'wrong', ret: _r4(r), spy_ret: _r4(s), at: end }
    if (read.verdict === 'against') return { result: r < s ? 'right' : 'wrong', ret: _r4(r), spy_ret: _r4(s), at: end }
    // A wait for a price: touched inside the window (after the read day) → right; else right only if buying then lost.
    const touched = bars.some(b => b.day > read.price_day && b.day <= end && b.low <= read.wait_price)
    return { result: touched || r < s ? 'right' : 'wrong', ret: _r4(r), spy_ret: _r4(s), touched, at: end }
}
const _r4 = (v) => (Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null)

/**
 * Grade the reads that are due, GRADES_PER_RUN at most. `onList` the symbols on a list now (a wait_odds whose name left
 * is graded on leaving). → `{ graded }`. Never throws.
 */
export async function gradeReads(db, { nowMs, onList = new Set(), deps = _deps } = {}) {
    let graded = 0
    try {
        const today = _etDay(nowMs)
        // Read on or before this day: GRADE_DAYS old. (`$lt` the day after — the same as on-or-before.)
        const before = _etDay(nowMs - (GRADE_DAYS - 1) * DAY_MS)
        const open = await db.collection(HISTORY).find({ grade: null, price: { $gt: 0 }, spy: { $gt: 0 },
            $or: [{ verdict: 'wait_odds' }, { price_day: { $lt: before } }] }, { projection: { _id: 1, symbol: 1, book: 1, verdict: 1, price: 1, spy: 1, price_day: 1, wait_price: 1, week: 1 } })
            .sort({ price_day: 1 }).limit(GRADES_PER_RUN * 3).toArray()
        if (!open.length) return { graded }
        let spyBars = null
        for (const read of open) {
            if (graded >= GRADES_PER_RUN) break
            let call = null
            if (read.verdict === 'wait_odds') {
                // The first later read of the name on the same book that the network called (Mentor's, or against
                // never counts — only a call to win ends the wait).
                const later = await db.collection(HISTORY).find({ symbol: read.symbol, book: read.book, week: { $gt: read.week }, verdict: { $in: ['now', 'wait'] } },
                    { projection: { _id: 0, price_day: 1, price: 1 } }).sort({ week: 1 }).limit(1).next()
                if (later) call = { day: later.price_day, price: later.price }
                else if (!onList.has(read.symbol)) call = { left: today }
                else continue
            }
            const from = read.price_day, to = _etDay(Date.parse(`${from}T12:00:00Z`) + (GRADE_DAYS + 7) * DAY_MS)
            spyBars ??= dayBars(await deps.bars('SPY', open[0].price_day, today).catch(() => []))
            const bars = dayBars(await deps.bars(read.symbol, from, to < today ? to : today).catch(() => []))
            const g = gradeRead(read, bars, spyBars, { now: today, call })
            if (!g) continue
            await db.collection(HISTORY).updateOne({ _id: read._id }, { $set: { grade: g } })
            graded++
        }
    } catch (err) {
        logger.warn(LOG, `grades stopped: ${err.message}`)
    }
    return { graded }
}

/**
 * The timing record (forecast-view.md §6 2) from the graded reads: per verdict, right / graded and the median return
 * against SPY; a name counted once per GRADE_DAYS (the first read of each window). Pure.
 */
export function timingRecord(reads) {
    const kept = [], last = new Map()
    for (const r of [...(reads ?? [])].filter(x => x?.grade).sort((a, b) => String(a.price_day).localeCompare(String(b.price_day)))) {
        const k = `${r.symbol}|${r.book}`, prev = last.get(k)
        if (prev && Date.parse(`${r.price_day}T12:00:00Z`) - Date.parse(`${prev}T12:00:00Z`) < GRADE_DAYS * DAY_MS) continue
        last.set(k, r.price_day)
        kept.push(r)
    }
    const median = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
    const out = { counted: kept.length, graded: (reads ?? []).filter(x => x?.grade).length, note: `a name counted once per ${GRADE_DAYS} days — its weekly reads overlap` }
    for (const v of ALL_VERDICTS) {
        const xs = kept.filter(r => r.verdict === v)
        out[v] = { n: xs.length, right: xs.filter(r => r.grade.result === 'right').length,
            median_vs_spy: _r4(median(xs.map(r => (Number.isFinite(r.grade.ret) && Number.isFinite(r.grade.spy_ret) ? r.grade.ret - r.grade.spy_ret : NaN)))) }
    }
    return out
}

/** The record from the store. Never throws: null on a failed read. */
export async function readTimingRecord(deps = _deps) {
    try {
        const db = await deps.db()
        return timingRecord(await db.collection(HISTORY).find({ grade: { $ne: null } }, { projection: { _id: 0, symbol: 1, book: 1, verdict: 1, price_day: 1, grade: 1 } }).toArray())
    } catch (err) {
        logger.warn(LOG, `record not read: ${err.message}`)
        return null
    }
}

/**
 * The week's timing reads and the grades, as far as one run goes. → `{ outcome: 'off' | 'not_due' | 'busy' | 'done' |
 * 'error', ... }`. Due names in book order, BATCH a batch, BATCHES_PER_RUN batches; the rest wait for the next tick.
 * Never throws.
 */
export async function runTiming({ force = false, deps = _deps } = {}) {
    if (!deps.enabled()) return { outcome: 'off' }
    const nowMs = deps.now()
    if (!force && nowMs - _checkedAt < CHECK_EVERY_MS) return { outcome: 'not_due' }
    if (_active) return { outcome: 'busy' }
    _active = true
    _checkedAt = nowMs
    try {
        const db = await deps.db()
        const rows = readable(await deps.book())
        const week = weekOf(nowMs)
        const stored = await _stored(db, rows.map(r => r.symbol))
        const due = dueRows(rows, stored, week).filter(r => nowMs - (_triedAt.get(r.symbol) ?? 0) >= RETRY_MS)
        let read = 0, cost = 0, coded = 0
        for (let i = 0; i < BATCHES_PER_RUN && i * BATCH < due.length; i++) {
            const r = await _readBatch(db, due.slice(i * BATCH, (i + 1) * BATCH), { week, nowMs, deps })
            read += r.read
            cost += r.cost
            coded += r.coded
        }
        const { graded } = await gradeReads(db, { nowMs, onList: new Set(rows.map(r => r.symbol)), deps })
        if (due.length || graded) logger.info(LOG, `week ${week}: ${read} read (${coded} by the network's gate), ${Math.max(0, due.length - read)} still due, ${graded} graded, $${cost.toFixed(4)}`)
        return { outcome: 'done', week, due: due.length, read, coded, graded, cost: Math.round(cost * 1e4) / 1e4 }
    } catch (err) {
        logger.warn(LOG, `run failed: ${err.message}`)
        return { outcome: 'error', error: err.message }
    } finally {
        _active = false
    }
}

/** The stored reads for these symbols → Map symbol → `{ verdict, wait_for, wait_price, wrong_if, why, week, read_at, price, by }`. */
export async function readsFor(symbols, deps = _deps) {
    if (!symbols?.length) return new Map()
    const db = await deps.db()
    const docs = await db.collection(COLLECTION).find({ _id: { $in: symbols } },
        { projection: { _id: 0, symbol: 1, set_at: 1, verdict: 1, wait_for: 1, wait_price: 1, wrong_if: 1, why: 1, week: 1, read_at: 1, price: 1, by: 1 } }).toArray()
    return new Map(docs.map(d => [d.symbol, d]))
}

export const bookTimingService = { runTiming, readsFor, readTimingRecord }
