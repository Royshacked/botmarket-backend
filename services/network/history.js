// ARCHIVED (Roy, 2026-12-16): the history is disconnected from the network — no step reads it, the week does not keep it up.
// Code and the `network_history` collection are kept for the long-history and learning project, after the network works
// (docs/design/state-chain.md §13, future-projects.md). Nothing in services/ imports this module.
//
// THE MEMORY (docs/design/network-architecture.md §9c; Roy, 2026-12-15: "our system ... behaves like market began to trade
// the moment the network went live"; "we will not start from zero"). What happened to an entity, each event as it was known ON
// ITS DAY, and — where the entity has a price line — what each did to the price beyond the market.
//
//   earningsEvents(symbol)   CODE: a company's reports over EARNINGS_YEARS (FMP): the result against the Street's estimate
//                            AS IT STOOD, its direction and a size label from the surprise. No model, no hindsight.
//   pastEvents(entity)       THE MODEL: web searches over its past (prompts/network_history_news.md) — a half-year each
//                            (a quarter each for the economy and the world: too busy for 25 items a half-year), one more over
//                            the current year (Roy, 2026-12-15: "a last event check at 1.1.2026" — where what still acts
//                            comes from), and one more for each quarter no search found anything in; an item is kept only
//                            when its URL is one the searches returned. Then one call turns the items into dated events
//                            written as on their day (prompts/network_history.md).
//   eventStudy(events, …)    CODE: the event study (MacKinlay 1997). The move beyond the market after each event: the
//                            entity's return from the close before it minus its ratio with the S&P × the S&P's, at AFTER
//                            trading days. The ratio is moves.js's (one measure of how a name moves with the market).
//   buildHistory(entity)     all three for one entity → `{ events, beta, cost_usd, gaps }`; saved (`apply`) to
//                            `network_history` IN PLACE of its earlier memory, apart from the live network (read by memory.js,
//                            §9d).
// Never throws; a failed part is a gap.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { createHash } from 'crypto'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { stepCall } from './call.js'
import { searchWeb, articleLines, isNoise } from './news.js'
import { KINDS } from './kinds.js'

const LOG = '[network.history]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _news = makePromptLoader(join(__dirname, '../../prompts/network_history_news.md'), LOG)
const _system = makePromptLoader(join(__dirname, '../../prompts/network_history.md'), LOG)
const DAY = 864e5

/** How far back the model-built memory reaches (§9c: the far window). */
export const YEARS = 2
/** How far back a company's earnings reach (code, free: 20 reports to tune the earnings reaction on). */
export const EARNINGS_YEARS = 5
/** The reports a company's memory keeps. */
export const QUARTERS = 20
/** The trading days after an event the study measures (1 the day after; 2 catches a report after the close). */
export const AFTER = Object.freeze([1, 2, 5, 21, 63, 126])
/** An earnings surprise's size label from |actual − estimate| / |estimate|: under `small` none, then small, medium, large. */
export const SURPRISE = Object.freeze({ small: 0.02, medium: 0.1, large: 0.25 })
export const KINDS_OF_EVENT = Object.freeze(['earnings', 'guidance', 'policy', 'regulation', 'court', 'deal', 'product', 'supply', 'demand', 'macro', 'geopolitics', 'other'])
/** Was it expected before it happened (what was expected then). */
export const EXPECTED = Object.freeze(['expected', 'partly', 'surprise'])
/** Kinds searched a quarter at a time (busy: monthly data, central-bank meetings, wars). */
export const BUSY_KINDS = Object.freeze(['economy', 'world'])
export const COLLECTION = 'network_history'
const MARKET = 'M_SPY'

const _io = {
    earnings: async (sym) => (await import('../../providers/fmp.provider.js')).getEarningsRowsRaw(sym, QUARTERS + 4),
    // The candle router — the same pipe moves.js reads a fund's closes through.
    bars: async (sym, from, to) => {
        const { getTickerAggregates } = await import('../../providers/candles.provider.js')
        const b = await getTickerAggregates(sym, { timeSpan: 'day', multiplier: 1, from, to })
        return lineOf(b)
    },
    search: (args) => searchWeb(args),
    step: (step, args) => stepCall(step, args),
    db: async () => (await import('../house/sourceDb.js')).situationWriteDb(),
    now: () => Date.now(),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

const day = (ms) => new Date(ms).toISOString().slice(0, 10)
const ms = (d) => Date.parse(`${d}T00:00:00Z`)
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const idOf = (code, e) => createHash('sha1').update(`${code}|${e.date}|${e.kind}|${e.what}`).digest('hex').slice(0, 16)

/** Bars (timestamps in seconds from FMP, ms elsewhere) → a line `{ dates, levels }`, oldest first. Pure. */
export function lineOf(bars) {
    const b = [...(bars ?? [])].filter(x => x?.close > 0).sort((x, y) => x.timestamp - y.timestamp)
    return { dates: b.map(x => day(x.timestamp < 1e12 ? x.timestamp * 1000 : x.timestamp)), levels: b.map(x => x.close) }
}

/** The window the memory reads → `{ from, until }`, `years` back from `today`. Pure. */
export const historyWindow = (today, years = YEARS) => ({ from: day(ms(today) - years * 365 * DAY), until: today })

/** The window cut into `months`-long pieces, oldest first. Pure. */
export function piecesOf({ from, until }, months) {
    const out = []
    for (let a = from; a < until;) {
        const d = new Date(`${a}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months)
        const b = day(Math.min(d.getTime(), ms(until)))
        out.push({ from: a, until: b }); a = b
    }
    return out
}

/** The searches an entity gets → its pieces (a quarter for the busy kinds, a half-year else) + the current year's check. Pure. */
export function searchesOf(kind, window) {
    const pieces = piecesOf(window, BUSY_KINDS.includes(kind) ? 3 : 6)
    const year = `${window.until.slice(0, 4)}-01-01`
    return year > window.from ? [...pieces, { from: year, until: window.until, check: true }] : pieces
}

/** The quarters of the window no article falls in → `[{ from, until }]`. Pure. */
export function emptyQuarters(window, articles) {
    const days = (articles ?? []).map(a => String(a.published_at ?? '').slice(0, 10)).filter(isDay)
    return piecesOf(window, 3).filter(q => !days.some(d => d >= q.from && d <= q.until))
}

/** An earnings surprise → its size label (or null: as expected). Pure. */
export function surpriseSize(actual, estimate) {
    if (!Number.isFinite(actual) || !Number.isFinite(estimate) || estimate === 0) return null
    const s = Math.abs(actual - estimate) / Math.abs(estimate)
    return s >= SURPRISE.large ? 'large' : s >= SURPRISE.medium ? 'medium' : s >= SURPRISE.small ? 'small' : null
}

/** FMP's earnings rows → the reported quarters as events, newest QUARTERS inside the window. Pure. */
export function earningsFromRows(rows, { from, until }) {
    const out = []
    for (const r of rows ?? []) {
        if (r.epsActual == null && r.eps == null) continue
        const actual = Number(r.epsActual ?? r.eps), est = Number(r.epsEstimated ?? r.epsEstimate)
        if (!isDay(r.date) || r.date < from || r.date > until || !Number.isFinite(actual) || !Number.isFinite(est)) continue
        const size = surpriseSize(actual, est), surprise = est !== 0 ? (actual - est) / Math.abs(est) : null
        const rev = Number(r.revenueActual), revEst = Number(r.revenueEstimated)
        out.push({ date: r.date, kind: 'earnings', by: 'code', direction: size ? (actual > est ? 'up' : 'down') : 'none', size: size ?? 'none', lasts_months: 3,
            expected: size ? 'surprise' : 'expected',
            what: `EPS ${actual} against the Street's ${est}${surprise != null ? ` (${surprise >= 0 ? '+' : ''}${(surprise * 100).toFixed(1)}%)` : ''}${Number.isFinite(rev) && Number.isFinite(revEst) && revEst > 0 ? `; revenue ${(rev / 1e9).toFixed(2)}B against ${(revEst / 1e9).toFixed(2)}B` : ''}.`,
            surprise })
    }
    return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, QUARTERS)
}

/** A company's reported quarters (code). Never throws. */
export async function earningsEvents(symbol, window) {
    try { return { events: earningsFromRows(await _io.earnings(symbol), window), gaps: [] } } catch (err) { return { events: [], gaps: [`earnings: ${err.message}`] } }
}

/** The message of one past search. Pure. */
export function pastPrompt(entity, { from, until }) {
    const src = KINDS[entity.kind]?.sources?.(entity)?.news ?? [entity.name]
    const group = entity.kind !== 'company'
    return [`${KINDS[entity.kind]?.word?.toUpperCase() ?? 'ENTITY'}: ${entity.name}.`, entity.about ? `WHAT IT IS: ${entity.about}` : null,
        src.length ? `ITS TOPICS: ${src.join('; ')}.` : null, `THE WINDOW: ${from} to ${until}, both included.`,
        group ? 'A GROUP: only events that reach MOST of it — not one member\'s contract, launch or small deal.' : null,
        '', 'Search, then list the events.'].filter(Boolean).join('\n')
}

export const historySchema = () => ({ type: 'object', additionalProperties: false, required: ['events'], properties: { events: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['date', 'what', 'kind', 'direction', 'size', 'lasts_months', 'expected', 'item'], properties: {
        date: { type: 'string' }, what: { type: 'string' }, kind: { type: 'string', enum: [...KINDS_OF_EVENT] }, direction: { type: 'string', enum: ['up', 'down'] },
        size: { type: 'string', enum: ['small', 'medium', 'large'] }, lasts_months: { type: 'number' }, expected: { type: 'string', enum: [...EXPECTED] },
        item: { type: 'integer' } } } } } })

/** The model's events → the ones kept: a real item, a date in the window, one event per kind, day and direction. Pure. */
export function readEvents(data, articles, { from, until }) {
    const kept = [], refused = []
    for (const e of data?.events ?? []) {
        const a = articles[(e.item ?? 0) - 1]
        if (!a) { refused.push('no such item'); continue }
        if (!isDay(e.date) || e.date < from || e.date > until) { refused.push('date outside the window'); continue }
        if (!String(e.what ?? '').trim()) { refused.push('nothing said'); continue }
        const lasts = Math.min(Math.max(Number(e.lasts_months) || 1, 0.25), 24)
        const ev = { date: e.date, kind: e.kind, by: 'model', direction: e.direction, size: e.size, lasts_months: lasts, expected: EXPECTED.includes(e.expected) ? e.expected : null,
            what: String(e.what).trim().slice(0, 400), source: { url: a.url, title: a.title } }
        if (kept.some(k => k.date === ev.date && k.kind === ev.kind && k.direction === ev.direction)) { refused.push('the same event twice'); continue }
        kept.push(ev)
    }
    return { events: kept.sort((a, b) => a.date.localeCompare(b.date)), refused }
}

/** What happened to an entity in the window (the model) → `{ events, cost_usd, gaps, refused, searches }`. Never throws. */
export async function pastEvents(entity, window) {
    let cost = 0, searches = 0
    const gaps = [], articles = []
    const search = async (w) => {
        const r = await _io.search({ name: `${entity.name} (memory ${w.from}…${w.until})`, system: _news(), user: pastPrompt(entity, w), from: w.from, until: w.until })
        searches++
        cost += r.cost_usd ?? 0
        gaps.push(...(r.gaps ?? []))
        for (const a of r.articles ?? []) if (!isNoise(a.title) && !articles.some(x => x.url === a.url)) articles.push(a)
    }
    for (const w of searchesOf(entity.kind, window)) await search(w)
    for (const q of emptyQuarters(window, articles)) await search(q)
    if (!articles.length) return { events: [], cost_usd: cost, gaps, refused: [], searches }
    articles.sort((a, b) => String(a.published_at ?? '').localeCompare(String(b.published_at ?? '')))
    try {
        const r = await _io.step('history', { system: _system(), schema: historySchema(),
            user: `${KINDS[entity.kind]?.word?.toUpperCase() ?? 'ENTITY'}: ${entity.name}.${entity.about ? ` ${entity.about}` : ''}${entity.kind !== 'company' ? '\nA GROUP: only events that reach most of it.' : ''}\nTHE WINDOW: ${window.from} to ${window.until}.\n\nTHE ITEMS:\n${articleLines(articles)}` })
        cost += r.cost_usd ?? 0
        const read = readEvents(r.data, articles, window)
        return { events: read.events, cost_usd: cost, gaps, refused: read.refused, searches }
    } catch (err) {
        cost += err.cost_usd ?? 0
        logger.warn(LOG, `${entity.name}: the events could not be read`, err.message)
        return { events: [], cost_usd: cost, gaps: [...gaps, `events: ${err.message}`], refused: [], searches }
    }
}

/**
 * The move beyond the market after each event: from the close BEFORE its day, at each of AFTER trading days → `abnormal:
 * { '1': x, '2': x, … }` (null past the data). `beta`: its ratio with the S&P (moves.js); 0 for the market itself; null: no
 * study. Lines are `{ dates, levels }`. Pure.
 */
export function eventStudy(events, line, market, beta) {
    const mAt = new Map((market?.dates ?? []).map((d, i) => [d, market.levels[i]]))
    return events.map(e => {
        if (!line?.dates?.length || !Number.isFinite(beta)) return { ...e, abnormal: null }
        const i0 = line.dates.findIndex(d => d >= e.date) - 1
        if (i0 < 0) return { ...e, abnormal: null }
        const base = line.levels[i0], mBase = mAt.get(line.dates[i0])
        const abnormal = {}
        for (const k of AFTER) {
            const i = i0 + k
            if (i >= line.levels.length) { abnormal[k] = null; continue }
            const r = line.levels[i] / base - 1
            const mr = beta === 0 ? 0 : mBase > 0 && mAt.get(line.dates[i]) > 0 ? mAt.get(line.dates[i]) / mBase - 1 : null
            abnormal[k] = mr == null ? null : r - beta * mr
        }
        return { ...e, abnormal }
    })
}

/**
 * One entity's memory → `{ code, events, beta, cost_usd, searches, gaps, refused }`. `today` the window's end; `events: false`
 * skips the model (code only). `line`: a group's member line (moves.js readLines) — an entity with its own symbol reads its
 * own over the whole window; `market`: the S&P's line; `beta`: its ratio with the S&P (moves.js). `apply` replaces its memory
 * in COLLECTION. Never throws.
 */
export async function buildHistory(entity, { today = day(_io.now()), events = true, apply = false, line = null, market = null, beta = null } = {}) {
    const window = historyWindow(today), gaps = []
    const symbol = KINDS[entity.kind]?.sources?.(entity)?.price?.symbol ?? null
    let all = [], cost = 0, refused = [], searches = 0
    const isCompany = entity.kind === 'company' && symbol
    if (isCompany) { const r = await earningsEvents(symbol, historyWindow(today, EARNINGS_YEARS)); all.push(...r.events); gaps.push(...r.gaps) }
    if (events) {
        const r = await pastEvents(entity, window)
        cost += r.cost_usd; gaps.push(...r.gaps); refused = r.refused; searches = r.searches
        // The model's earnings are the code's when the code has the quarter (the same day ± 3): the code's are exact.
        all.push(...r.events.filter(e => !(e.kind === 'earnings' && all.some(c => c.by === 'code' && Math.abs(ms(c.date) - ms(e.date)) <= 3 * DAY))))
    }
    const b = entity.code === MARKET ? 0 : beta
    let own = line
    if (symbol && all.length) {
        try { own = await _io.bars(symbol, ms(today) - ((isCompany ? EARNINGS_YEARS : YEARS) * 365 + 10) * DAY, ms(today) + DAY) } catch (err) { gaps.push(`prices: ${err.message}`) }
    }
    if (all.length) all = eventStudy(all, own, market, b)
    all = all.map(e => ({ id: idOf(entity.code, e), entity: entity.code, ...e }))
    if (apply) {
        try {
            const coll = (await _io.db()).collection(COLLECTION), at = new Date()
            await coll.deleteMany({ entity: entity.code })
            if (all.length) await coll.insertMany(all.map(e => ({ ...e, beta: b, built_at: at })))
        } catch (err) { gaps.push(`not saved: ${err.message}`) }
    }
    logger.info(LOG, `${entity.name}: the memory`, { events: all.length, searches, cost_usd: cost.toFixed(3), gaps: gaps.length })
    return { code: entity.code, events: all, beta: b, cost_usd: cost, searches, gaps, refused }
}
