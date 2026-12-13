// THE CHEAP LOOK (situation-network-layers.md §8.3, §8.5; Roy, 2026-11-27): every company in the engine's liquid universe,
// every week, CODE ONLY — no model. What it counts:
//   · the price against its own industry basket: this week's 5-day return minus the basket's, and how far that is from
//     the company's own weeks (z);
//   · the latest earnings surprise (FMP: actual vs estimate) and its past ones (the company's usual);
//   · guidance raised or cut, read from the earnings release the SEC holds (guidance8k: stated in about 2 in 5 releases);
//   · its 8-K item types for 5 years (EDGAR) — the first look is the BACKFILL, later looks add the new ones;
//   · insider purchases (FMP, open-market buys of $10k or more): a company's own history on its first look, then FMP's one
//     purchase feed for everyone (a few calls a piece).
// One document per company in `situation_company_look`. Signals decide where to LOOK, never what will happen (§8.2): the
// flags (§8.5 3–5) read these documents; nothing here forecasts.
//
// It runs in PIECES (lookPiece, the stalest companies first): ~2,800 companies, a few calls each, at the SEC's 10 a
// second, would block the server for many minutes in one go.

import { situationDb, readsElsewhere } from './sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { get8kFilings, filingIndex, filingText } from '../../providers/sec.provider.js'
import { getEarningsRowsRaw } from '../../providers/fmp.provider.js'
import { fmpGet } from '../../providers/fmp.price.provider.js'
import { pickExhibit, guidanceText, guidanceDirection } from '../guidance8k.service.js'
import { logger } from '../logger.service.js'
import { realDate } from './dates.js'
import { dailyRows } from '../houseScan.candidates.js'
import { MIN_CAP, MIN_DOLLAR_VOLUME, DOLLAR_VOLUME_DAYS, isCommon, dollarVolume } from '../network/universe.js'
/** The company's field holding the code of each GICS level (the engine's answering node's level). */
const LEVEL_FIELD = Object.freeze({ sector: 'sector_code', industry_group: 'group_code', industry: 'industry_code', sub_industry: 'sub_code' })

const LOG = '[situation.companyLook]'
export const LOOK = 'situation_company_look'
// Which companies count is the new network's (network/universe.js), one for both until the switch.
export { MIN_CAP, MIN_DOLLAR_VOLUME, DOLLAR_VOLUME_DAYS, isCommon, dollarVolume }
export const HISTORY_YEARS = 5
export const PIECE = 200
export const WORKERS = 5
export const MIN_BUY_USD = 10_000
export const FEED_DAYS = 90, FEED_PAGE = 1000, FEED_MAX_PAGES = 25
/** The 8-K items the look keeps (layers §8.5 2), with what each is. 2.02 (results) is kept to find the release. */
export const ITEMS = Object.freeze({
    '1.01': 'material agreement', '1.02': 'agreement ended', '1.03': 'bankruptcy', '2.01': 'acquisition or disposal done',
    '2.02': 'results', '2.04': 'default triggered', '2.05': 'layoffs or exit costs', '2.06': 'impairment',
    // 3.01 is a listing NOTICE, a delisting, OR a voluntary TRANSFER to another exchange (Roy, 2026-12-03: labelled "delisting
    // notice", QBTS's move from the NYSE to Nasdaq became "regain NYSE compliance" in the network). Read, it says which
    // (listingRead); unread, it claims nothing.
    '3.01': 'listing notice or transfer', '4.01': 'auditor change', '4.02': 'restatement', '5.02': 'officer or director change',
})

// THE LOOK'S FMP PACE (the 2026-11-27 backfill: ~380 companies lost their earnings and insiders to FMP 429s at five
// workers, whose quick retries land in the same minute): one FMP call every FMP_GAP_MS, whatever the workers. 300 ms still
// met bursts of 429s on the re-look of every company (the key is shared); 450 ms met almost none.
export const FMP_GAP_MS = 450
let _fmpNext = 0
async function fmpPace() {
    const now = Date.now(), at = Math.max(now, _fmpNext)
    _fmpNext = at + _deps.fmpGap
    if (at > now) await new Promise(r => setTimeout(r, at - now))
}

const _deps = {
    fmpGap: FMP_GAP_MS,
    db: () => situationDb(), engineDb: () => getEngineDb(), now: () => new Date(),
    k8: (symbol, since) => get8kFilings(symbol, { since }),
    earnings: async (symbol) => { await fmpPace(); return getEarningsRowsRaw(symbol, 24) },
    // THE FEED (Roy, 2026-11-27, look bug 1): every open-market purchase FILED since `from`, newest first, by FMP's
    // purchase-only search — a few pages for everyone, where one call a company was ~2,800 a week.
    purchases: async (from) => {
        const rows = []
        for (let page = 0; page < FEED_MAX_PAGES; page++) {
            await fmpPace()
            const batch = await fmpGet(`/insider-trading/search?transactionType=P-Purchase&page=${page}&limit=${FEED_PAGE}`, { label: `FMP insider feed p${page}` })
            if (!Array.isArray(batch) || !batch.length) break
            rows.push(...batch.filter(r => String(r.filingDate ?? '').slice(0, 10) >= from))
            if (batch.length < FEED_PAGE || batch.some(r => String(r.filingDate ?? '9999').slice(0, 10) < from)) break
        }
        return rows
    },
    // A company's OWN history (100 purchases): its first look only, for "the first buying in 2+ years" (§8.5 5).
    insiders: async (symbol) => { await fmpPace(); return fmpGet(`/insider-trading/search?symbol=${encodeURIComponent(symbol)}&transactionType=P-Purchase&page=0&limit=100`, { label: `FMP insiders ${symbol}` }) },
    // A filing's own text (the listing item is in the 8-K itself, not an exhibit).
    filing: (docUrl) => filingText(docUrl),
    release: async (docUrl) => {
        const { base, items } = await filingIndex(docUrl)
        const name = pickExhibit(items, docUrl.split('/').pop())
        return name ? filingText(`${base}/${name}`) : null
    },
}
export function _setDeps(d) { Object.assign(_deps, d) }
let _indexed = false

const DAY = 86400000
const iso = (ms) => new Date(ms).toISOString().slice(0, 10)
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
const sd = (xs) => { const m = mean(xs); return xs.length > 1 ? Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1)) : null }
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null }

// ─── the universe ───

/**
 * The companies looked at → `[{ symbol, name, cap, basket }]`: not stale, not a duplicate, market cap ≥ MIN_CAP, and in a
 * sub-industry the engine answers; `basket` is the answering node (`level:code`, industry_index's id). `answering`:
 * `Map(sub code → { level, code })`. Pure.
 */
export function universeOf(companies, answering) {
    const out = []
    for (const c of companies) {
        if (c.stale === true || c.duplicate_of || !((c.market_cap ?? 0) >= MIN_CAP) || !isCommon(c)) continue
        const a = answering.get(c.sub_code)
        if (!a || !LEVEL_FIELD[a.level] || c[LEVEL_FIELD[a.level]] !== a.code) continue
        out.push({ symbol: c.symbol, name: c.name ?? c.symbol, cap: c.market_cap, basket: `${a.level}:${a.code}` })
    }
    return out
}

// ─── the signals (pure) ───

/**
 * The price against its basket, by 5-bar steps back from the last bar on or before `asOf` → `{ rel5, z, weeks,
 * dollar_volume }`: `rel5` this step's return minus the basket's, `z` against the company's own earlier steps (null with
 * fewer than 26), `dollar_volume` the median of close × volume over the last DOLLAR_VOLUME_DAYS. Null without prices.
 * `px` `{ dates, close, volume }` (daily_prices_recent's columns); `line` `{ dates, levels }` (industry_index). Pure.
 */
export function priceSignal(px, line, asOf) {
    const dates = px?.dates ?? []
    let end = dates.length - 1
    while (end >= 0 && dates[end] > asOf) end--
    if (end < 5) return null
    const at = new Map((line?.dates ?? []).map((d, i) => [d, line.levels[i]]))
    const rels = []
    for (let i = end; i - 5 >= 0; i -= 5) {
        const a = px.close[i - 5], b = px.close[i], la = at.get(dates[i - 5]), lb = at.get(dates[i])
        if (!(a > 0 && b > 0 && la > 0 && lb > 0)) { if (i === end) return null; continue }
        rels.push(b / a - 1 - (lb / la - 1))
    }
    if (!rels.length) return null
    const past = rels.slice(1), s = sd(past)
    const dv = []
    for (let i = Math.max(0, end - DOLLAR_VOLUME_DAYS + 1); i <= end; i++) if (px.close[i] > 0 && px.volume?.[i] > 0) dv.push(px.close[i] * px.volume[i])
    return { on: dates[end], rel5: rels[0], z: past.length >= 26 && s > 0 ? (rels[0] - mean(past)) / s : null, weeks: rels.length, dollar_volume: median(dv) }
}

/**
 * FMP's earnings rows → `{ last: { date, actual, estimate, surprise } | null, history: [{ date, surprise }], next }`, newest
 * first. The past ones carry their DATES: the flags line up "this quarter" across an industry's companies (§8.5 3). Pure.
 */
export function earningsSignal(rows, asOf) {
    const done = (rows ?? []).filter(r => realDate(String(r.date ?? '').slice(0, 10)) && r.date <= asOf && typeof r.epsActual === 'number' && typeof r.epsEstimated === 'number')
        .sort((a, b) => b.date.localeCompare(a.date))
    const surprise = (r) => (r.epsActual - r.epsEstimated) / Math.max(Math.abs(r.epsEstimated), 0.01)
    const next = (rows ?? []).map(r => String(r.date ?? '').slice(0, 10)).filter(d => realDate(d) && d > asOf).sort()[0] ?? null
    return { last: done[0] ? { date: done[0].date, actual: done[0].epsActual, estimate: done[0].epsEstimated, surprise: surprise(done[0]) } : null, history: done.slice(1, 21).map(r => ({ date: r.date.slice(0, 10), surprise: surprise(r) })), next }
}

/** The items whose filing is READ (its address kept): the results release (guidance) and the listing item (listingRead). */
export const READ_ITEMS = Object.freeze(['2.02', '3.01'])
/** EDGAR's 8-Ks → `[{ day, items: [code], url? }]` with the kept items only (ITEMS), oldest first; an 8-K with none is left out. Pure. */
export function itemsOf(filings) {
    return (filings ?? []).map(f => ({ day: f.day, items: [...new Set(String(f.items ?? '').split(',').map(s => s.trim()).filter(c => ITEMS[c]))], url: f.url ?? null }))
        .filter(f => f.items.length).map(({ day, items, url }) => ({ day, items, ...(items.some(c => READ_ITEMS.includes(c)) && url ? { url } : {}) }))
}

const EXCHANGES = [['NYSE American', /NYSE American|NYSE MKT/i], ['Nasdaq', /Nasdaq/i], ['NYSE', /New York Stock Exchange|\bNYSE\b/i], ['Cboe', /Cboe/i]]
const exchangeOf = (s) => EXCHANGES.find(([, re]) => re.test(String(s ?? '')))?.[0] ?? null
/**
 * WHAT A 3.01 FILING SAYS (Roy, 2026-12-03), read from the text AFTER the item's heading (the heading names every case) →
 * `{ kind, from, to }`: `transfer` (a voluntary move, `from` → `to`), `notice` (fails a continued-listing standard, `from`
 * the exchange that sent it), `delisted` (suspended or removed), or `unclear`. Pure.
 */
export function listingRead(text) {
    const t = String(text ?? '').replace(/\s+/g, ' ')
    const at = t.search(/Item\s*3\.01/i)
    if (at < 0) return { kind: 'unclear', from: null, to: null }
    let body = t.slice(at).replace(/^Item\s*3\.01\.?\s*Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard;?\s*(Transfer of Listing\.?)?/i, '')
    const next = body.search(/Item\s*\d\.\d\d/i)
    if (next > 0) body = body.slice(0, next)
    if (/transfer (?:of )?(?:its |the )?listing|voluntar(?:y|ily) (?:withdraw|delist|transfer)|transfer the listing/i.test(body)) {
        // "…withdraw the listing … from the NYSE and transfer the listing to The Nasdaq Stock Market…"
        // Named exchanges, not "up to the next full stop" — a filing's "$0.0001 per share" holds one.
        const X = '(New York Stock Exchange|NYSE American|NYSE|Nasdaq|Cboe)'
        const from = body.match(new RegExp(`(?:withdraw|delist|remove)[\\s\\S]{0,220}?\\bfrom (?:the )?${X}`, 'i'))?.[1]
        const to = body.match(new RegExp(`(?:transfer|move)(?: of)? (?:the |its )?listing[\\s\\S]{0,120}?\\bto (?:the )?${X}`, 'i'))?.[1]
            ?? body.match(new RegExp(`(?:begin|commence) (?:trading )?on (?:the )?${X}`, 'i'))?.[1]
        return { kind: 'transfer', from: exchangeOf(from), to: exchangeOf(to) }
    }
    if (/not in compliance|not compliant|non-?compliant|no longer (?:in )?compl|deficiency|fail(?:s|ed|ure)? to (?:satisfy|meet|comply)|below the (?:minimum|\$1)|minimum bid price|notice of non-?compliance/i.test(body)) {
        return { kind: 'notice', from: exchangeOf(body), to: null }
    }
    if (/(?:has been|will be|was) (?:suspended|delisted)|suspend(?:ed)? trading|removed from listing|determined to (?:delist|commence delisting)/i.test(body)) {
        return { kind: 'delisted', from: exchangeOf(body), to: null }
    }
    return { kind: 'unclear', from: null, to: null }
}
/** How a kept 8-K item is said in the facts: a READ 3.01 by what it is; anything else by ITEMS. Pure. */
export function itemLabel(code, filing = null) {
    const l = code === '3.01' ? filing?.listing : null
    if (!l || l.kind === 'unclear') return ITEMS[code]
    if (l.kind === 'transfer') return `listing transfer${l.from ? ` from ${l.from}` : ''}${l.to ? ` to ${l.to}` : ''} (voluntary — not a compliance problem)`
    if (l.kind === 'notice') return `listing notice${l.from ? ` from ${l.from}` : ''} (fails a continued-listing standard)`
    return `delisted or suspended${l.from ? ` from ${l.from}` : ''}`
}
/** The 3.01 filings read within this many days (older ones say nothing about today's listing). */
export const LISTING_READ_DAYS = 730

/**
 * FMP's purchase rows → `{ last_buy, last_before, buys_90d, value_90d, buys_week }`, open-market buys of MIN_BUY_USD or more;
 * `last_before` the last one BEFORE this week (the flags' "first buying in 2+ years", §8.5 5). Pure.
 */
export function insiderSignal(rows, asOf) {
    const buys = (rows ?? []).filter(r => r.transactionType === 'P-Purchase' && (r.acquisitionOrDisposition ?? 'A') === 'A')
        .map(r => ({ day: String(r.transactionDate ?? '').slice(0, 10), value: Number(r.price) * Number(r.securitiesTransacted) }))
        .filter(b => realDate(b.day) && b.day <= asOf && b.value >= MIN_BUY_USD)
    const from = (days) => iso(Date.parse(`${asOf}T00:00:00Z`) - days * DAY)
    const in90 = buys.filter(b => b.day > from(90)), inWeek = buys.filter(b => b.day > from(7))
    const days = buys.map(b => b.day).sort()
    return { last_buy: days.at(-1) ?? null, last_before: days.filter(d => d <= from(7)).at(-1) ?? null, buys_90d: in90.length, value_90d: Math.round(in90.reduce((s, b) => s + b.value, 0)), buys_week: inWeek.length }
}

/**
 * The feed's reading joined to last week's → the company's insider signal: the latest buy ever seen; the last before this
 * week from the feed or from what was held (a buy held from earlier THIS week, with no `last_before` on file, is taken as
 * the last before — so an old document can never make a "first buy in 2 years" by mistake). Pure.
 */
export function joinInsider(now, prev, asOf) {
    const weekFrom = iso(Date.parse(`${asOf}T00:00:00Z`) - 7 * DAY)
    const held = prev.last_buy && prev.last_buy <= weekFrom ? prev.last_buy : (prev.last_before !== undefined ? prev.last_before : prev.last_buy)
    const latest = (...xs) => xs.filter(Boolean).sort().at(-1) ?? null
    return { ...now, last_buy: latest(now.last_buy, prev.last_buy), last_before: latest(now.last_before, held) }
}

// ─── one company ───
/**
 * Look at one company → its document. A failed source is a gap in it, never a failed look. The 8-Ks: the whole 5 years
 * the first time (the backfill), from the last one held after. Guidance: read once per new earnings release.
 */
export async function lookOne(co, { asOf, prev = null, px = null, line = null, feed = null }) {
    const gaps = []
    const guard = async (name, fn) => { try { return await fn() } catch (err) { gaps.push(`${name}: ${err.message}`); return undefined } }
    const since = prev?.k8?.length ? prev.k8.at(-1).day : iso(Date.parse(`${asOf}T00:00:00Z`) - HISTORY_YEARS * 365 * DAY)
    const fresh = await guard('8-K filings', async () => itemsOf((await _deps.k8(co.symbol, since))?.filings ?? []))
    const seen = new Set((prev?.k8 ?? []).map(f => `${f.day}|${f.items.join(',')}`))
    let k8 = [...(prev?.k8 ?? []), ...(fresh ?? []).filter(f => !seen.has(`${f.day}|${f.items.join(',')}`))]
        .filter(f => f.day >= iso(Date.parse(`${asOf}T00:00:00Z`) - HISTORY_YEARS * 365 * DAY) && f.day <= asOf)
    // THE LISTING ITEMS READ, once each (listingRead): a 3.01 of the last LISTING_READ_DAYS with no reading yet. One held from
    // before its address was kept is found again in EDGAR once (from its day).
    const recent = iso(Date.parse(`${asOf}T00:00:00Z`) - LISTING_READ_DAYS * DAY)
    const unread = k8.filter(f => f.items.includes('3.01') && !f.listing && f.day >= recent)
    if (unread.length) {
        const missing = unread.filter(f => !f.url)
        const found = missing.length ? (await guard('8-K filings (listing)', async () => itemsOf((await _deps.k8(co.symbol, missing[0].day))?.filings ?? []))) ?? [] : []
        const urlOf = new Map(found.filter(f => f.items.includes('3.01') && f.url).map(f => [f.day, f.url]))
        const read = new Map()
        for (const f of unread) {
            const url = f.url ?? urlOf.get(f.day)
            if (!url) continue
            const text = await guard(`the listing filing of ${f.day}`, () => _deps.filing(url))
            if (text !== undefined) read.set(f, { url, listing: listingRead(text) })
        }
        k8 = k8.map(f => (read.has(f) ? { ...f, url: read.get(f).url, listing: read.get(f).listing } : f))
    }
    // Earnings: asked again only once the next date held has come (or never asked, or held without the past ones' dates).
    const undated = typeof prev?.eps?.history?.[0] === 'number'
    const askEarnings = !prev?.eps || !prev.eps.next || prev.eps.next <= asOf || undated
    const eps = askEarnings ? (await guard('earnings', async () => earningsSignal(await _deps.earnings(co.symbol), asOf))) ?? prev?.eps ?? null : prev.eps
    // Insiders: its own history on the first look; after, the shared feed (`feed`: Map symbol → rows, the last FEED_DAYS),
    // keeping the latest buy ever seen. No feed (it failed) → last week's, said.
    let insider
    if (!prev?.insider) insider = (await guard('insiders', async () => insiderSignal(await _deps.insiders(co.symbol), asOf))) ?? null
    else if (feed) insider = joinInsider(insiderSignal(feed.get(co.symbol) ?? [], asOf), prev.insider, asOf)
    else { insider = prev.insider; gaps.push("insiders: the feed was not read, last week's kept") }
    // Guidance from the newest release, once: a release already read keeps its reading.
    const release = [...k8].reverse().find(f => f.items.includes('2.02') && f.url)
    let guidance = prev?.guidance ?? null
    if (release && guidance?.release !== release.day) {
        const text = await guard('the earnings release', () => _deps.release(release.url))
        if (text !== undefined) guidance = { release: release.day, direction: text ? guidanceDirection(guidanceText(text)) : 'none' }
    }
    return { symbol: co.symbol, name: co.name, cap: co.cap, basket: co.basket, looked_on: asOf, price: priceSignal(px, line, asOf), eps, guidance, insider, k8, gaps }
}

// ─── a piece of the weekly look ───
/** The Monday of `asOf`'s week: a company looked at on or after it is fresh this week. Pure. */
export function weekStart(asOf) {
    const d = new Date(`${asOf}T00:00:00Z`)
    return iso(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY)
}

/** Every GICS basket's name from the companies' rows (`level:code` → name, the four levels). Pure. */
export function basketNamesOf(companies) {
    const out = new Map()
    const put = (level, code, name) => { if (code && name && !out.has(`${level}:${code}`)) out.set(`${level}:${code}`, name) }
    for (const c of companies) {
        put('sub_industry', c.sub_code, c.sub_industry); put('industry', c.industry_code, c.industry)
        put('industry_group', c.group_code, c.industry_group); put('sector', c.sector_code, c.sector)
    }
    return out
}

let _names = null   // { at, map }
/** The basket names, read once from the engine's companies (kept 6 hours). Never throws: an empty map on a failure. */
export async function readBasketNames() {
    if (_names && Date.now() - _names.at < 6 * 36e5) return _names.map
    try {
        const edb = await _deps.engineDb()
        const rows = await edb.collection('gics_companies').find({ stale: { $ne: true } }, { projection: { _id: 0, sub_code: 1, sub_industry: 1, industry_code: 1, industry: 1, group_code: 1, industry_group: 1, sector_code: 1, sector: 1 } }).toArray()
        _names = { at: Date.now(), map: basketNamesOf(rows) }
        return _names.map
    } catch { return new Map() }
}

/** The universe, read from the engine: the latest complete metrics run's answering nodes, the companies. */
export async function readUniverse(edb) {
    const run = await edb.collection('industry_metrics_runs').findOne({ complete: true }, { sort: { asof: -1 } })
    if (!run) throw new Error('no complete industry_metrics run')
    const subs = await edb.collection('industry_metrics').find({ asof: run.asof, level: 'sub_industry', answered_at: { $ne: null } }, { projection: { code: 1, answered_at: 1 } }).toArray()
    const answering = new Map(subs.map(s => [s.code, s.answered_at]))
    const companies = await edb.collection('gics_companies').find({ stale: { $ne: true }, duplicate_of: null }, { projection: { _id: 0, symbol: 1, name: 1, market_cap: 1, sub_code: 1, industry_code: 1, group_code: 1, sector_code: 1, stale: 1, duplicate_of: 1 } }).toArray()
    return universeOf(companies, answering)
}

/**
 * Look at up to `limit` companies not yet looked at this week, those never looked at first, then the stalest. A company
 * under the dollar-volume floor is kept with `illiquid: true` (the flags skip it). → `{ looked, left, failed, gaps }`.
 */
export async function lookPiece({ asOf = null, limit = PIECE, symbols = null } = {}) {
    const today = asOf ?? iso(_deps.now().getTime())
    const db = await _deps.db(), edb = await _deps.engineDb()
    const all = await readUniverse(edb)
    const store = db.collection(LOOK)
    if (!_indexed) { await store.createIndex({ symbol: 1 }, { unique: true }); _indexed = true }
    const docs = await store.find({}, { projection: { _id: 0, symbol: 1, looked_on: 1, gaps: 1 } }).toArray()
    const held = new Map(docs.map(d => [d.symbol, d.looked_on]))
    // A company with a GAP (a source failed) is looked at again the next day, not next week.
    const retry = new Set(docs.filter(d => d.gaps?.length && d.looked_on < today).map(d => d.symbol))
    const from = weekStart(today)
    // `symbols`: these companies again, fresh or not (a check, an admin's look).
    const want = symbols ? new Set(symbols.map(s => String(s).toUpperCase())) : null
    const due = all.filter(c => (want ? want.has(c.symbol) : !(held.get(c.symbol) >= from) || retry.has(c.symbol))).sort((a, b) => String(held.get(a.symbol) ?? '').localeCompare(String(held.get(b.symbol) ?? '')))
    const piece = due.slice(0, limit)
    // Packed or plain (the engine's DAILY_PRICES_FORMAT), read by the one shared reader.
    const pxs = new Map((await edb.collection('daily_prices_recent').find({ _id: { $in: piece.map(c => c.symbol) } }, { projection: { format: 1, dates: 1, close: 1, volume: 1 } }).toArray()).map(d => [d._id, dailyRows(d)]))
    const lines = new Map((await edb.collection('industry_index').find({ _id: { $in: [...new Set(piece.map(c => c.basket))] } }, { projection: { dates: 1, levels: 1 } }).toArray()).map(d => [d._id, d]))
    // The insider feed, read once for the piece (only when a company here has been looked at before).
    let feed = null
    if (piece.some(c => held.has(c.symbol))) {
        try {
            const rows = await _deps.purchases(iso(Date.parse(`${today}T00:00:00Z`) - FEED_DAYS * DAY))
            feed = new Map()
            for (const r of rows) { const k = String(r.symbol ?? '').toUpperCase(); if (k) feed.set(k, [...(feed.get(k) ?? []), r]) }
        } catch (err) { logger.warn(LOG, "the insider feed failed: last week's insiders kept", { error: err.message }) }
    }
    const prevs = new Map((await store.find({ symbol: { $in: piece.map(c => c.symbol) } }, { projection: { _id: 0 } }).toArray()).map(d => [d.symbol, d]))
    let looked = 0, failed = 0
    // WORKERS companies at once: the SEC calls share the provider's one pace (10 a second), so more workers never ask faster.
    const queue = [...piece]
    await Promise.all(Array.from({ length: Math.min(WORKERS, queue.length) }, async () => {
        for (let co = queue.shift(); co; co = queue.shift()) {
            try {
                const doc = await lookOne(co, { asOf: today, prev: prevs.get(co.symbol) ?? null, px: pxs.get(co.symbol), line: lines.get(co.basket), feed })
                // How much it trades, kept on the look (the analyst's state reads it) — from its own bars, as the mark.
                doc.dollar_volume = dollarVolume(pxs.get(co.symbol), today)
                doc.illiquid = !(doc.dollar_volume >= MIN_DOLLAR_VOLUME)
                await store.updateOne({ symbol: co.symbol }, { $set: doc }, { upsert: true })
                looked++
            } catch (err) {
                failed++; logger.warn(LOG, `${co.symbol}: the look failed`, { error: err.message })
                // Marked looked today with a gap (its last facts kept): it is tried again tomorrow, and a company that keeps
                // failing no longer holds the week's look open (code review 2026-12-13).
                await store.updateOne({ symbol: co.symbol }, { $set: { symbol: co.symbol, looked_on: today, gaps: ['look'] } }, { upsert: true }).catch(() => {})
            }
        }
    }))
    const left = due.length - piece.length
    logger.info(LOG, 'a piece of the look', { looked, failed, left, universe: all.length, feed: feed ? [...feed.values()].reduce((s, r) => s + r.length, 0) : null })
    return { looked, failed, left, universe: all.length }
}

// ─── on the house's loop (houseLayers.monitor, since 2026-12-13) ───

const START_HOUR_UTC = 6   // Monday, after the engine's Sunday refresh of its daily bars
let _quietDay = null       // a day the look found nothing due: the next tick looks again tomorrow
/** Test seam. */
export function _resetLook() { _quietDay = null }

/**
 * THE WEEKLY COMPANY FACTS on the house's loop: one piece a tick (lookPiece) from Monday START_HOUR_UTC until every company
 * is fresh this week; a company whose look had a gap is looked at again the next day. On with the house's layers
 * (network/policy.layersOn), never on a reader. Never throws.
 */
export async function lookTick(deps = { on: async () => !readsElsewhere() && (await import('../network/policy.js')).layersOn(), now: () => _deps.now(), piece: (o) => lookPiece(o) }) {
    try {
        if (!(await deps.on())) return { off: true }
        const now = deps.now(), today = iso(now.getTime())
        if (now.getUTCDay() === 1 && now.getUTCHours() < START_HOUR_UTC) return { waiting: true }
        if (_quietDay === today) return { quiet: true }
        const r = await deps.piece({ asOf: today })
        if (!r.looked && !r.left) _quietDay = today
        return r
    } catch (err) {
        logger.warn(LOG, 'the look tick failed', { error: err.message })
        return { ok: false, error: err.message }
    }
}
