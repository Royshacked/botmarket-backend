// Financial Modeling Prep (FMP) fundamental & market-data provider.
//
// Grounds the portfolio agent (Atlas) in real data instead of model memory:
//  - get_fundamentals  → per-ticker fundamentals: sector, valuation, quality,
//    growth, AND (Starter plan) forward analyst consensus + valuation-plus
//    (EV/EBITDA, FCF yield) for stocks / sector look-through for ETFs.
//  - screen_candidates → cross-universe discovery (company-screener).
//  - get_macro_snapshot→ hard macro read: treasury curve, key economic
//    indicators, and today's sector rotation.
//  - getSectorSnapshot / getMarketMovers / getAnalystActions → the scanner's
//    (Argus) grounded discovery feeds: sector rotation, biggest gainers/losers/
//    most-active, and recent analyst upgrades/downgrades.
// Slow-moving data (fundamentals) is heavily cached; discovery/macro use short TTLs.
//
// PLAN NOTES (current key = Starter):
//  - Screener, analyst estimates/targets/grades, economic/treasury/sector data,
//    and ETF sector weightings are all unlocked (verified against the live key).
//  - Still Premium-locked (HTTP 402): full ETF constituent holdings, 13F
//    institutional ownership — don't build on those.
//  - Production use displaying this data to users needs FMP's Data Display &
//    Licensing agreement. Keep that in mind before shipping.

import { logger } from '../services/logger.service.js'
import { compactMoney } from '../services/format.util.js'
import { createTtlCache } from '../services/ttlCache.util.js'
import { makeMongoBackedCache } from '../services/mongoCache.util.js'
import { fmpGet as _fmpGet } from './fmp.price.provider.js'
import { normalizeSector } from '../services/entity/vocabulary.js'

const LOG = '[fmp]'

// ─── Fundamentals cache (in-process over Mongo — services/mongoCache.util) ───
// Fundamentals barely move (quarterly), so a long TTL is fine. The Mongo layer survives nodemon
// restarts so dev reloads don't re-burn the daily quota. Value shape: { asOf: ISO, text: string }.
const _fundamentals = makeMongoBackedCache({ collection: 'fmp_fundamentals_cache', ttlMs: 24 * 60 * 60 * 1000, max: 500, log: LOG })

// ─── Formatting helpers ─────────────────────────────────────────────────────
const num  = (v, d = 2) => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : null)
const pct  = (v, d = 1) => (Number.isFinite(Number(v)) ? `${(Number(v) * 100).toFixed(d)}%` : null)
const money = compactMoney
const line = (label, val) => (val != null ? `${label}: ${val}` : null)

/**
 * Top sector sleeves of an ETF as LLM-ready lines, e.g. "Technology 32.1%".
 * `weightPercentage` from FMP is ALREADY a percent number (e.g. 9.92), not a
 * ratio — display as-is. Pure — exported for testing.
 */
export function formatEtfSectorWeights(weights, topN = 6) {
    const rows = (Array.isArray(weights) ? weights : [])
        .map(w => ({ sector: w?.sector, pct: Number(w?.weightPercentage) }))
        .filter(w => w.sector && Number.isFinite(w.pct))
        .sort((a, b) => b.pct - a.pct)
        .slice(0, topN)
    if (!rows.length) return []
    return ['— Sector exposure (look-through) —', ...rows.map(r => `${r.sector}: ${r.pct.toFixed(1)}%`)]
}

function _formatEtf(symbol, p, sectorWeights = []) {
    // FMP's top-level sector/industry for funds is unreliable (e.g. SPY →
    // "Financial Services"), so we surface the real look-through weights instead.
    return [
        `${symbol} — ${p.companyName || 'ETF'} (ETF / fund)`,
        line('Exchange', p.exchange || p.exchangeFullName),
        line('AUM (market cap)', money(p.marketCap)),
        line('Beta', num(p.beta)),
        line('Price', money(p.price)),
        ...formatEtfSectorWeights(sectorWeights),
        'Note: ETFs have no company financial statements; this is exposure/profile data only.',
        p.description ? `About: ${String(p.description).slice(0, 280)}` : null,
    ].filter(Boolean).join('\n')
}

/**
 * Forward analyst view as LLM-ready lines: consensus price target (+ upside vs
 * the given price) and the buy/hold/sell rating split. Both inputs optional —
 * returns only the lines it can build. Pure — exported for testing.
 */
export function formatAnalystBlock(price, ptc, grades) {
    const out = []
    const tgt = Number(ptc?.targetConsensus)
    if (Number.isFinite(tgt) && tgt > 0) {
        const px = Number(price)
        const up = Number.isFinite(px) && px > 0 ? (tgt - px) / px : null
        out.push(`Price target (consensus): ${money(tgt)}${up != null ? ` (${up >= 0 ? '+' : ''}${(up * 100).toFixed(0)}% vs price)` : ''}`)
    }
    if (grades) {
        const buy  = (Number(grades.strongBuy) || 0) + (Number(grades.buy) || 0)
        const hold = Number(grades.hold) || 0
        const sell = (Number(grades.sell) || 0) + (Number(grades.strongSell) || 0)
        const total = buy + hold + sell
        if (total > 0) out.push(`Analyst ratings: ${grades.consensus || '—'} (${buy} buy / ${hold} hold / ${sell} sell, ${total} analysts)`)
    }
    return out.length ? ['— Analyst view (forward) —', ...out] : []
}

/**
 * Liquidity + float lines for the risk/sizing read (Phase 3). `freeFloat` from FMP
 * is a PERCENT number (95.9 = 95.9%), not a ratio. Returns an array of lines (may be
 * empty). Pure — exported for testing.
 */
export function formatLiquidityFloat(profile = {}, floatRow = null) {
    const px   = Number(profile?.price)
    const avgV = Number(profile?.averageVolume)
    const out  = []
    if (Number.isFinite(avgV) && avgV > 0) {
        out.push(line('Avg volume', avgV.toLocaleString('en-US')))
        if (Number.isFinite(px) && px > 0) out.push(line('Avg $ volume', money(px * avgV)))
    }
    const ff = Number(floatRow?.freeFloat)
    if (Number.isFinite(ff)) {
        out.push(line('Free float', `${ff.toFixed(1)}%${ff < 25 ? ' — LOW float, elevated squeeze/gap risk; size down' : ''}`))
    }
    const fs = Number(floatRow?.floatShares)
    if (Number.isFinite(fs) && fs > 0) {
        const compact = fs >= 1e9 ? `${(fs / 1e9).toFixed(1)}B` : fs >= 1e6 ? `${(fs / 1e6).toFixed(0)}M` : fs.toLocaleString('en-US')
        out.push(line('Float shares', compact))
    }
    return out.filter(Boolean)
}

function _formatStock(symbol, p, ratios = {}, growth = {}, km = {}, ptc = null, grades = null, floatRow = null) {
    // FMP stable has no direct ROE in ratios-ttm; derive it from per-share figures.
    const roe = (Number(ratios.netIncomePerShareTTM) > 0 && Number(ratios.bookValuePerShareTTM) > 0)
        ? Number(ratios.netIncomePerShareTTM) / Number(ratios.bookValuePerShareTTM)
        : null
    const liq = formatLiquidityFloat(p, floatRow)
    return [
        `${symbol} — ${p.companyName || symbol}`,
        line('Sector / industry', [p.sector, p.industry].filter(Boolean).join(' / ') || null),
        line('Exchange', p.exchange || p.exchangeFullName),
        line('Market cap', money(p.marketCap)),
        line('Beta', num(p.beta)),
        ...(liq.length ? ['— Liquidity & float (risk / sizing) —', ...liq] : []),
        '— Valuation (TTM) —',
        line('P/E', num(ratios.priceToEarningsRatioTTM)),
        line('Price/Book', num(ratios.priceToBookRatioTTM)),
        line('Price/Sales', num(ratios.priceToSalesRatioTTM)),
        line('Dividend yield', pct(ratios.dividendYieldTTM)),
        line('EV/EBITDA', num(km.evToEBITDATTM)),
        line('EV/Sales', num(km.evToSalesTTM)),
        line('FCF yield', pct(km.freeCashFlowYieldTTM)),
        line('Earnings yield', pct(km.earningsYieldTTM)),
        line('ROIC', pct(km.returnOnInvestedCapitalTTM)),
        line('Net debt/EBITDA', num(km.netDebtToEBITDATTM)),
        '— Quality (TTM) —',
        line('Gross margin', pct(ratios.grossProfitMarginTTM)),
        line('Operating margin', pct(ratios.operatingProfitMarginTTM)),
        line('Net margin', pct(ratios.netProfitMarginTTM)),
        line('ROE (derived)', pct(roe)),
        line('Debt/Equity', num(ratios.debtToEquityRatioTTM)),
        line('Current ratio', num(ratios.currentRatioTTM)),
        '— Growth —',
        line('Revenue growth (latest FY)', pct(growth.revenueGrowth)),
        line('EPS growth (latest FY)', pct(growth.epsgrowth)),
        line('Net income growth (latest FY)', pct(growth.netIncomeGrowth)),
        line('Revenue/share 3y', pct(growth.threeYRevenueGrowthPerShare)),
        line('Revenue/share 5y', pct(growth.fiveYRevenueGrowthPerShare)),
        ...formatAnalystBlock(p.price, ptc, grades),
        p.description ? `About: ${String(p.description).slice(0, 280)}` : null,
    ].filter(Boolean).join('\n')
}

// ─── Profile basics ─────────────────────────────────────────────────────────
// Lightweight profile cache keyed by symbol — the few fields callers want without re-fetching the
// full fundamentals blob: sector/industry (portfolioState.service groups positions by sector) and
// market cap (setup.ladder buckets a setup's default rungs by it). ONE fetch behind both, because
// they come off the same /profile row and two caches would mean two calls for one answer.
// Shares the same 24h TTL as fundamentals.
const SECTOR_TTL_MS = 24 * 60 * 60 * 1000
const _profileCache = createTtlCache({ ttlMs: SECTOR_TTL_MS }) // SYMBOL -> { sector, industry, marketCap }

/** The cached `/profile` basics for a symbol, or null. */
async function _profileBasics(ticker, { strict = false } = {}) {
    const symbol = String(ticker || '').toUpperCase().trim()
    if (!symbol) return null

    const hit = _profileCache.get(symbol)
    if (hit) return hit

    try {
        const arr = await _fmpGet(`/profile?symbol=${symbol}`)
        const p   = Array.isArray(arr) ? arr[0] : null
        if (!p) return null
        const cap   = Number(p.marketCap)
        const vol   = Number(p.averageVolume)
        const entry = {
            sector: p.sector || null,
            industry: p.industry || null,
            marketCap: Number.isFinite(cap) && cap > 0 ? cap : null,
            // Whether the listing is a live, liquid common stock — a sleeve sourced from the GICS table checks it
            // (sleeveSource: notes, preferreds and thin OTC lines of a real company sit in that table too).
            averageVolume: Number.isFinite(vol) && vol >= 0 ? vol : null,
            activelyTrading: p.isActivelyTrading !== false,
            fund: p.isEtf === true || p.isFund === true,
            // Echo's chain map (echo-desk.md §4): a link is kept only on an active US listing, named as FMP names it,
            // and the origin's own description goes into the map's prompt — the same /profile row, no second call.
            name: p.companyName || null,
            exchange: p.exchangeShortName || p.exchange || null,
            description: p.description ? String(p.description).slice(0, 1500) : null,
        }
        _profileCache.set(symbol, entry)
        return entry
    } catch (err) {
        // strict: a failed read is not "no such listing" (bookPicks refuses on the one, not the other).
        if (strict) throw err
        return null
    }
}

/**
 * A listing as Echo's map checks it — `{ name, exchange, activelyTrading, description, sector, industry }` — or null when
 * FMP has no profile for the symbol or could not be reached (the cached /profile row, one fetch shared with the sector and
 * listing facts). The sector is Step 3's "filed outside the theme" and Step 4's sector fund.
 */
export async function getListingProfile(ticker) {
    const p = await _profileBasics(ticker)
    return p ? { name: p.name, exchange: p.exchange, activelyTrading: p.activelyTrading, description: p.description, sector: p.sector ?? null, industry: p.industry ?? null, marketCap: p.marketCap ?? null } : null
}

/**
 * A listing's kind and size for the house's company rule (bookPicks.service) — `{ fund, cap }`, or null when FMP has no
 * profile for the symbol (crypto, FX, a foreign line). THROWS when FMP could not be read: unlike the readers above, its
 * caller must not take a failed read for "no such listing".
 */
export async function getProfileFacts(ticker) {
    const p = await _profileBasics(ticker, { strict: true })
    return p ? { fund: p.fund === true, cap: p.marketCap ?? null } : null
}

/** A listing's trading facts — `{ averageVolume, activelyTrading, fund }` — or null when the profile is unreachable. */
export async function getListingFacts(ticker) {
    const p = await _profileBasics(ticker)
    return p ? { averageVolume: p.averageVolume ?? null, activelyTrading: p.activelyTrading !== false, fund: p.fund === true } : null
}

/**
 * A symbol's market cap in USD, or null. Null is not an error — `ladderFor` reads it as "assume the
 * middle", because a setup does not fail to be authored because a profile fetch came back empty.
 */
export async function getMarketCap(ticker) {
    return (await _profileBasics(ticker))?.marketCap ?? null
}

/**
 * Sector and industry for a ticker as raw strings, cached 24h.
 * Returns { sector, industry } or null when the ticker is unknown / ETF / foreign.
 */
export async function getSectorRaw(ticker) {
    const p = await _profileBasics(ticker)
    return p ? { sector: p.sector, industry: p.industry } : null
}

// ─── Earnings calendar (forward-looking) ────────────────────────────────────
// Short-TTL cache keyed by the date window; the calendar shifts daily as
// estimates/actuals land. Free plan exposes this (verified): each row carries
// symbol, date, epsEstimated and revenueEstimated.
const CAL_TTL_MS = 6 * 60 * 60 * 1000
const _calCache = createTtlCache({ ttlMs: CAL_TTL_MS, max: 50 }) // "from|to" -> rows

/**
 * The row ceiling FMP puts on one calendar response — AND IT TRIMS FROM THE END OF THE WINDOW, not
 * the start.
 *
 * Measured, not guessed: `from=2026-09-27&to=2026-12-20` answers exactly 4000 rows whose EARLIEST
 * date is 2026-11-05. The next six weeks — the only part anyone asked about — are simply absent, and
 * nothing in the response says so. A caller reads that as "nothing reports before November", which is
 * the worst failure shape available: a confident negative from a source that did not answer. The
 * same ask at 30 days returns 1750 rows and is whole, so the hole only opens on a wide window, which
 * is exactly the one the tool description invites.
 */
const CAL_ROW_CAP = 4000

const _isoDay   = (iso, delta) => new Date(Date.parse(`${iso}T00:00:00Z`) + delta * 864e5).toISOString().slice(0, 10)
const _isoSpan  = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5)

/**
 * A window split into two DISJOINT halves, or null when it is already one day. PURE.
 *
 * Disjoint matters: FMP treats both ends as inclusive, so `[from, mid]` and `[mid, to]` would return
 * the middle day twice and double every name reporting on it.
 */
export function splitCalendarWindow(from, to) {
    const span = _isoSpan(from, to)
    if (!Number.isFinite(span) || span < 1) return null
    const mid = _isoDay(from, Math.floor(span / 2))
    return [[from, mid], [_isoDay(mid, 1), to]]
}

const _calIO = {
    get:   (f, t) => _fmpGet(`/earnings-calendar?from=${f}&to=${t}`),
    cache: _calCache,
}

/**
 * Every calendar row in a window, whole — the cap worked around rather than reported.
 *
 * ONE REQUEST WHENEVER ONE IS ENOUGH, which is almost always: the 30-day window every "upcoming
 * earnings" surface in the app shares is well inside the cap, and it costs exactly what it did
 * before. Only a window that actually comes back AT the ceiling pays for anything more, and it pays
 * by being halved and asked again — recursively, since a three-month ask in earnings season can be
 * over the cap in its first half too.
 *
 * DETECTED BY THE ROW COUNT, because that is the only signal there is. FMP sends no "truncated"
 * marker and no total, so `length >= CAL_ROW_CAP` is the whole of the evidence. A window that
 * legitimately holds exactly 4000 rows would be split for nothing, which costs two requests and
 * returns the same rows — the harmless direction of a guess that cannot be made precisely.
 *
 * A SINGLE DAY AT THE CEILING cannot be split further, and that is the one case this cannot fix. It
 * is logged as an error rather than passed on quietly: the busiest day measured carries ~360 rows, so
 * reaching 4000 in one day means the cap moved or the endpoint changed, and the next reader needs to
 * know which of those they are looking at.
 */
export async function readCalendarWindow(from, to, io = _calIO) {
    const key = `${from}|${to}`
    const hit = io.cache?.get(key)
    if (hit) return hit

    const arr = await io.get(from, to)
    let rows  = Array.isArray(arr) ? arr : []

    if (rows.length >= CAL_ROW_CAP) {
        const halves = splitCalendarWindow(from, to)
        if (!halves) {
            logger.error(LOG, `earnings calendar: ${from} alone fills the ${CAL_ROW_CAP}-row cap — this one day is incomplete`)
        } else {
            logger.info(LOG, `earnings calendar ${from}→${to} hit the ${CAL_ROW_CAP}-row cap — splitting`)
            // Sequential, not both at once: the second half is usually under the cap and the first is
            // usually the one that splits again, so a fan-out would only widen the burst on the branch
            // that is about to branch anyway. Two requests either way on the common path.
            rows = []
            for (const [a, b] of halves) rows = rows.concat(await readCalendarWindow(a, b, io))
        }
    }

    io.cache?.set(key, rows)
    return rows
}

/**
 * Upcoming earnings between `from` and `to` (YYYY-MM-DD, ~3-month window), as an LLM-ready string.
 * Optionally narrow to a set of symbols the agent is already considering. Returns the soonest-first
 * list, capped so the tool result stays small — and SAYS when that cap bit.
 *
 * The window is whole at any width now (readCalendarWindow), which it was not: a wide one used to
 * come back missing its nearest weeks entirely.
 */
export async function getEarningsCalendar(from, to, symbols = []) {
    const today = new Date().toISOString().slice(0, 10)
    const f = /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : today
    const t = /^\d{4}-\d{2}-\d{2}$/.test(to)   ? to   : new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)

    const rows = await readCalendarWindow(f, t)

    const wanted = new Set(symbols.map(s => String(s).toUpperCase()))
    const dated  = (wanted.size ? rows.filter(r => wanted.has(String(r.symbol).toUpperCase())) : rows)
        .filter(r => r.date)
        .sort((a, b) => a.date.localeCompare(b.date))
    const shown = dated.slice(0, wanted.size ? 50 : 40)

    if (!shown.length) {
        return wanted.size
            ? `No scheduled earnings for ${[...wanted].join(', ')} between ${f} and ${t}.`
            : `No earnings found between ${f} and ${t}.`
    }

    const lines = shown.map(r => {
        const eps = r.epsEstimated != null ? `est EPS ${num(r.epsEstimated)}` : null
        const rev = r.revenueEstimated != null ? `est rev ${money(r.revenueEstimated)}` : null
        const extra = [eps, rev].filter(Boolean).join(', ')
        return `  ${r.date}  ${r.symbol}${extra ? ` — ${extra}` : ''}`
    })
    // THE OUTPUT CAP SAYS SO WHEN IT BITES. The same silent-hole bug as the row cap, one layer up: a
    // market-wide ask returns thousands of rows, forty reach the model, and without this line the
    // fortieth date reads as the end of the calendar. Soonest-first, so what survives the slice is the
    // near end — which is the useful half, and worth saying rather than leaving to be inferred.
    const note = dated.length > shown.length
        ? ` — the ${shown.length} soonest of ${dated.length} in this window; narrow the dates or pass symbols to see further out`
        : ''
    return [`Earnings calendar ${f} → ${t}${wanted.size ? ` (filtered to ${wanted.size} symbols)` : ''}${note}:`, ...lines].join('\n')
}

/**
 * Raw upcoming earnings rows for programmatic use (not LLM-formatted).
 * Same window read (and so the same cache) as getEarningsCalendar — whole at any width.
 * Returns [{ symbol, date, epsEstimated, revenueEstimated }] filtered to the given symbols.
 */
export async function getEarningsCalendarRaw(from, to, symbols = []) {
    const today = new Date().toISOString().slice(0, 10)
    const f = /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : today
    const t = /^\d{4}-\d{2}-\d{2}$/.test(to)   ? to   : new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)

    const rows = await readCalendarWindow(f, t)

    const wanted = new Set(symbols.map(s => String(s).toUpperCase()))
    return (wanted.size ? rows.filter(r => wanted.has(String(r.symbol).toUpperCase())) : rows)
        .filter(r => r.date)
        .sort((a, b) => a.date.localeCompare(b.date))
}

// ─── News for several companies in one call (news.service's `basket` source) ──
// `/stable/news/stock?symbols=A,B,C` answers a whole list at once with a date window — one call for an
// industry's largest companies, where Finnhub's company feed costs one per ticker. Raw rows; the news
// service maps, caches and dedupes them (services/news.service.js). Press releases need a higher plan.

const _ymd = (d) => new Date(d).toISOString().slice(0, 10)

/** Raw FMP stock-news rows for `symbols` between `from` and `to` (ISO or Date), newest first. */
export async function fetchStockNews({ symbols = [], from, to, limit = 50 } = {}) {
    const syms = [...new Set(symbols.map(s => String(s).trim().toUpperCase()).filter(Boolean))]
    if (!syms.length) throw new Error('symbols are required')
    const f = _ymd(from || Date.now() - 30 * 86_400_000)
    const t = _ymd(to || Date.now())
    const data = await _fmpGet(`/news/stock?symbols=${encodeURIComponent(syms.join(','))}&from=${f}&to=${t}&limit=${limit}`)
    return Array.isArray(data) ? data : []
}

// ─── Per-ticker earnings (next date + recent actual-vs-estimate) ────────────
// `/stable/earnings?symbol=` returns upcoming rows (epsActual null) AND historical quarters
// (epsActual populated), newest first — so one call covers both halves the LLM string needs.
const EARN_ROW_TTL_MS = 6 * 60 * 60 * 1000
const _earnRowCache = createTtlCache({ ttlMs: EARN_ROW_TTL_MS, max: 300 }) // SYMBOL -> text

/** The raw earnings rows for one symbol (past actuals and the next date), newest first — [] on a miss. The run-up tool reads the dates. */
export async function getEarningsRowsRaw(ticker, limit = 12) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return []
    const arr = await _fmpGet(`/earnings?symbol=${sym}&limit=${limit}`)
    return Array.isArray(arr) ? arr : []
}

// ─── Earnings-call transcripts (Prometheus's read_filing, 2026-12-04) ────────
// `/stable/earning-call-transcript-dates?symbol=` lists the calls held ({ quarter, fiscalYear, date }), newest first;
// `/stable/earning-call-transcript?symbol&year&quarter` is one call's words ([{ content, date }]). Plan-gated at FMP:
// a refused read throws, and the caller says so.

/** A company's latest earnings call (or the one for `year` + `quarter`) → `{ year, quarter, date, text }`, or null. Throws on a failed read. */
export async function getEarningsCallTranscript(ticker, { year = null, quarter = null } = {}) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return null
    let y = year, q = quarter
    if (!y || !q) {
        const dates = await _fmpGet(`/earning-call-transcript-dates?symbol=${sym}`)
        const last = Array.isArray(dates) ? dates[0] : null
        if (!last) return null
        y = last.fiscalYear ?? last.year; q = last.quarter
    }
    const rows = await _fmpGet(`/earning-call-transcript?symbol=${sym}&year=${y}&quarter=${q}`)
    const row = Array.isArray(rows) ? rows[0] : null
    return row?.content ? { year: y, quarter: q, date: String(row.date ?? '').slice(0, 10) || null, text: String(row.content) } : null
}

// ─── Stock splits (2026-11-22 — services/corporateActions.service) ───────────
// `/stable/splits-calendar?from&to` → every split in the window, `{ symbol, date, numerator, denominator, splitType }`:
// 8-for-1 is numerator 8 / denominator 1, a 1-for-5 reverse split 1 / 5. One request covers every name.

/** The splits in a window (YYYY-MM-DD), every symbol — [] on a miss. */
export async function getSplitsCalendarRaw(from, to) {
    const arr = await _fmpGet(`/splits-calendar?from=${from}&to=${to}`)
    return Array.isArray(arr) ? arr : []
}

/** Earnings summary for a ticker (next date + last 4 quarters actual vs estimate), LLM-ready. */
export async function getEarnings(ticker) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return 'No ticker provided.'

    const hit = _earnRowCache.get(sym)
    if (hit) return hit

    let rows
    try {
        const arr = await _fmpGet(`/earnings?symbol=${sym}&limit=8`)
        rows = Array.isArray(arr) ? arr : []
    } catch (err) {
        return `No earnings data for ${sym}: ${err.message}`
    }
    if (!rows.length) return `No earnings data for ${sym}.`

    const today    = new Date().toISOString().slice(0, 10)
    const upcoming = rows.filter(r => r.date && r.date >= today && r.epsActual == null).sort((a, b) => a.date.localeCompare(b.date))
    const past     = rows.filter(r => r.epsActual != null).sort((a, b) => b.date.localeCompare(a.date))

    const lines = [`${sym} — earnings:`]
    const next  = upcoming[0]
    if (next) lines.push(`Next earnings: ${next.date}${next.epsEstimated != null ? ` (est EPS ${num(next.epsEstimated)})` : ''}`)
    if (past.length) {
        lines.push('Recent quarters (actual vs estimate):')
        for (const q of past.slice(0, 4)) {
            const a = num(q.epsActual), e = num(q.epsEstimated)
            const surp = (q.epsActual != null && q.epsEstimated != null && Number(q.epsEstimated) !== 0)
                ? ` (${(((q.epsActual - q.epsEstimated) / Math.abs(q.epsEstimated)) * 100).toFixed(1)}% surprise)`
                : ''
            lines.push(`  ${q.date}: actual ${a ?? 'n/a'} vs est ${e ?? 'n/a'}${surp}`)
        }
    }
    const text = lines.join('\n')
    _earnRowCache.set(sym, text)
    return text
}

/**
 * Fundamentals for a ticker as an LLM-ready string. Profile is fetched first and
 * its `isEtf`/`isFund` flag decides the shape: stocks get valuation/quality/
 * growth; ETFs get exposure/profile only (and skip the empty statement calls).
 * Result is cached (24h) keyed by symbol.
 */
export async function getFundamentals(ticker) {
    const symbol = String(ticker || '').toUpperCase().trim()
    if (!symbol) return 'No ticker provided.'

    const cached = await _fundamentals.read(symbol)
    if (cached) return _withSnapshot(symbol, cached.text)

    const profileArr = await _fmpGet(`/profile?symbol=${symbol}`)
    const p = Array.isArray(profileArr) ? profileArr[0] : null
    if (!p) return `No fundamentals found for ${symbol} (unknown or unsupported ticker on the FMP plan).`

    let text
    if (p.isEtf || p.isFund) {
        // Sector look-through is the useful extra for funds; tolerate its absence.
        const weightsArr = await _fmpGet(`/etf/sector-weightings?symbol=${symbol}`).catch(e => { logger.warn(LOG, `etf weights ${symbol}`, e.message); return [] })
        text = _formatEtf(symbol, p, Array.isArray(weightsArr) ? weightsArr : [])
    } else {
        // Extra calls only for company stocks; each tolerates partial failure so a
        // single locked/empty endpoint never sinks the whole fundamentals lookup.
        const [ratiosArr, growthArr, kmArr, ptcArr, gradesArr, floatArr] = await Promise.all([
            _fmpGet(`/ratios-ttm?symbol=${symbol}`).catch(e => { logger.warn(LOG, `ratios ${symbol}`, e.message); return [] }),
            _fmpGet(`/financial-growth?symbol=${symbol}&limit=1`).catch(e => { logger.warn(LOG, `growth ${symbol}`, e.message); return [] }),
            _fmpGet(`/key-metrics-ttm?symbol=${symbol}`).catch(e => { logger.warn(LOG, `keymetrics ${symbol}`, e.message); return [] }),
            _fmpGet(`/price-target-consensus?symbol=${symbol}`).catch(() => []),
            _fmpGet(`/grades-consensus?symbol=${symbol}`).catch(() => []),
            _fmpGet(`/shares-float?symbol=${symbol}`).catch(e => { logger.warn(LOG, `float ${symbol}`, e.message); return [] }),
        ])
        const first  = a => (Array.isArray(a) ? a[0] : a)
        text = _formatStock(symbol, p, first(ratiosArr) || {}, first(growthArr) || {}, first(kmArr) || {}, first(ptcArr) || null, first(gradesArr) || null, first(floatArr) || null)
    }

    const asOf = new Date().toISOString()
    await _fundamentals.write(symbol, { text, asOf })
    logger.info(LOG, 'fundamentals fetched', { symbol, isEtf: !!(p.isEtf || p.isFund) })
    return p.isEtf || p.isFund ? text : _withSnapshot(symbol, text)
}

// ─── The latest quarters and the balance sheet (Roy, 2026-12-03) ─────────────
// The analyst passed on QBTS because he "couldn't verify the latest year-to-date results, cash and diluted shares" — the
// fundamentals were ratios only. ONE fetch (three statements) serves the fundamentals' read and compute_valuation's
// equity bridge (shares and net debt), cached per symbol for half a day.
const SNAPSHOT_TTL_MS = 12 * 60 * 60 * 1000
const _snapCache = createTtlCache({ ttlMs: SNAPSHOT_TTL_MS, max: 300 })
const QUARTERS_SHOWN = 4

/**
 * The statements' rows → `{ as_of, quarters: [{ label, date, revenue, net_income }] (newest first), ytd: { fy, revenue,
 * net_income, quarters }, ttm: { revenue, net_income } | null, cash (cash + short-term investments), debt, net_debt
 * (debt − cash), shares_diluted, fcf_q }` or null with no quarter. Pure.
 */
export function financialSnapshot(income = [], balance = [], cashflow = []) {
    const q = (Array.isArray(income) ? income : []).filter(r => r?.date).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, QUARTERS_SHOWN)
    if (!q.length) return null
    const b = (Array.isArray(balance) ? balance : []).filter(r => r?.date).sort((x, y) => String(y.date).localeCompare(String(x.date)))[0] ?? null
    const c = (Array.isArray(cashflow) ? cashflow : []).filter(r => r?.date).sort((x, y) => String(y.date).localeCompare(String(x.date)))[0] ?? null
    const quarters = q.map(r => ({ label: `${r.period ?? 'Q?'} FY${r.fiscalYear ?? String(r.date).slice(0, 4)}`, date: r.date, revenue: _n(r.revenue), net_income: _n(r.netIncome) }))
    const fy = q[0].fiscalYear ?? String(q[0].date).slice(0, 4)
    const inFy = q.filter(r => String(r.fiscalYear ?? String(r.date).slice(0, 4)) === String(fy))
    const sum = (rows, k) => (rows.every(r => _n(r[k]) != null) ? rows.reduce((s, r) => s + _n(r[k]), 0) : null)
    const cash = b ? _n(b.cashAndShortTermInvestments) ?? _n(b.cashAndCashEquivalents) : null
    const debt = b ? _n(b.totalDebt) : null
    return {
        as_of: q[0].date, quarters,
        ytd: { fy: String(fy), revenue: sum(inFy, 'revenue'), net_income: sum(inFy, 'netIncome'), quarters: inFy.length },
        ttm: q.length === QUARTERS_SHOWN ? { revenue: sum(q, 'revenue'), net_income: sum(q, 'netIncome') } : null,
        cash, debt, net_debt: cash != null && debt != null ? debt - cash : null,
        shares_diluted: _n(q[0].weightedAverageShsOutDil), fcf_q: c ? _n(c.freeCashFlow) : null,
    }
}

/** The latest quarters and balance sheet for a company → financialSnapshot's object, or null (an ETF, no statements). Never throws. */
export async function getFinancialSnapshot(ticker) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return null
    const hit = _snapCache.get(sym)
    if (hit !== undefined) return hit
    const get = (path) => _fmpGet(path).catch(e => { logger.warn(LOG, `statements ${sym} ${path.split('?')[0]}`, e.message); return [] })
    const [inc, bal, cf] = await Promise.all([
        get(`/income-statement?symbol=${sym}&period=quarter&limit=${QUARTERS_SHOWN}`),
        get(`/balance-sheet-statement?symbol=${sym}&period=quarter&limit=1`),
        get(`/cash-flow-statement?symbol=${sym}&period=quarter&limit=1`),
    ])
    const snap = financialSnapshot(inc, bal, cf)
    _snapCache.set(sym, snap)
    return snap
}

/** The snapshot as the fundamentals' section, in plain lines. Pure. */
export function formatFinancialSnapshot(s) {
    if (!s) return ''
    const m = (v) => (v == null ? 'n/a' : compactMoney(v))
    return ['', `— Latest quarters (as of ${s.as_of}) —`,
        ...s.quarters.map(q => `${q.label} (${q.date}): revenue ${m(q.revenue)}, net income ${m(q.net_income)}`),
        `Year to date FY${s.ytd.fy} (${s.ytd.quarters} quarter${s.ytd.quarters === 1 ? '' : 's'}): revenue ${m(s.ytd.revenue)}, net income ${m(s.ytd.net_income)}`,
        s.ttm ? `Trailing 12 months: revenue ${m(s.ttm.revenue)}, net income ${m(s.ttm.net_income)}` : null,
        '— Balance sheet (latest quarter) —',
        `Cash + short-term investments: ${m(s.cash)} · Total debt: ${m(s.debt)} · Net debt: ${m(s.net_debt)}${s.net_debt != null && s.net_debt < 0 ? ' (net cash)' : ''}`,
        `Diluted shares: ${s.shares_diluted == null ? 'n/a' : `${(s.shares_diluted / 1e6).toFixed(1)}M`}${s.fcf_q != null ? ` · Free cash flow last quarter: ${m(s.fcf_q)}` : ''}`,
    ].filter(x => x !== null).join('\n')
}

async function _withSnapshot(symbol, text) {
    const s = await getFinancialSnapshot(symbol).catch(() => null)
    return s ? `${text}${formatFinancialSnapshot(s)}` : text
}

// ─── Screener (cross-universe discovery) ────────────────────────────────────
// company-screener: the agent's Phase-4 discovery leg — find names that fit the
// mandate's shape (sector, size, quality proxies) instead of recalling tickers
// from memory. Short TTL keyed by the normalized filter set; the same screen run
// twice in a construction session shouldn't re-burn a call.
const SCREEN_TTL_MS = 30 * 60 * 1000
// Raw rows are the canonical cache entry; screenCandidates formats from them on demand.
// Two callers — the LLM agent (formatted text) and the house scan (raw symbols) — share
// one fetch and one cache instead of maintaining separate caches for the same data.
const _screenRawCache = createTtlCache({ ttlMs: SCREEN_TTL_MS, max: 50 })

// Whitelisted screener params → their FMP query keys. Anything not here is
// ignored, so a hallucinated filter can't reach the API.
const SCREEN_PARAMS = {
    sector: 'sector', industry: 'industry', country: 'country', exchange: 'exchange',
    marketCapMoreThan: 'marketCapMoreThan', marketCapLowerThan: 'marketCapLowerThan',
    priceMoreThan: 'priceMoreThan', priceLowerThan: 'priceLowerThan',
    betaMoreThan: 'betaMoreThan', betaLowerThan: 'betaLowerThan',
    dividendMoreThan: 'dividendMoreThan', volumeMoreThan: 'volumeMoreThan',
    isEtf: 'isEtf',
}

/**
 * The filters in the screener's own spelling. A GICS sector ("Information Technology", "Health Care",
 * "Financials") matched NOTHING and came back as an empty pond with no error (Argus live replay, 2026-10-13:
 * Pythia's GICS names copied into the screen) — the one shared sector map (vocabulary.normalizeSector)
 * translates it. An unknown sector passes unchanged. Industries are not mapped: about half of GICS's have
 * no FMP twin. Pure.
 */
export function normalizeScreenFilters(filters) {
    const f = filters && typeof filters === 'object' ? filters : {}
    if (typeof f.sector !== 'string' || !f.sector.trim()) return f
    const sector = normalizeSector(f.sector) ?? f.sector
    return sector === f.sector ? f : { ...f, sector }
}

/** Build and sort the screener query string from whitelisted filters. */
function _buildScreenQs(f) {
    const parts = []
    for (const [k, apiKey] of Object.entries(SCREEN_PARAMS)) {
        const v = f[k]
        if (v == null || v === '') continue
        parts.push(`${apiKey}=${encodeURIComponent(v)}`)
    }
    const limit = Math.min(Math.max(parseInt(f.limit, 10) || 25, 1), 50)
    parts.push(`limit=${limit}`)
    parts.push('isActivelyTrading=true')
    return parts.sort().join('&')
}

/** One-line " (Technology, mcap>$10B)" suffix describing the applied filters. */
function _describeFilters(f) {
    const parts = []
    if (f.sector)   parts.push(f.sector)
    if (f.industry) parts.push(f.industry)
    if (f.country)  parts.push(f.country)
    if (f.marketCapMoreThan)  parts.push(`mcap>${money(f.marketCapMoreThan)}`)
    if (f.marketCapLowerThan) parts.push(`mcap<${money(f.marketCapLowerThan)}`)
    if (f.dividendMoreThan)   parts.push(`div>${f.dividendMoreThan}`)
    if (f.isEtf === true || f.isEtf === 'true') parts.push('ETFs')
    return parts.length ? ` (${parts.join(', ')})` : ''
}

/** Screener rows → LLM-ready list, one compact line per name. Pure — exported for testing. */
export function formatScreenerRows(rows, filters = {}) {
    const list = Array.isArray(rows) ? rows : []
    // An empty screen lands exactly where the model picks its next move, so it says what to DO. The
    // usual cause is a `industry` that isn't a taxonomy bucket at all — "AI", "the energy transition"
    // — which spans several industries and matches none. Left as a bare "no matches" the desk reports
    // an empty sleeve and the whole hand-off is wasted on a filter that could never have hit.
    if (!list.length) {
        const hint = filters?.industry
            ? ` If "${filters.industry}" is a THEME rather than a screener industry (Semiconductors, Software—Infrastructure, …), it matches nothing by construction — resolve it into the industries that carry it and screen those, or drop it and screen the sector.`
            : ' Loosen the narrowest filter and try again rather than reporting an empty pond.'
        return `No stocks matched the screen${_describeFilters(filters)}.${hint}`
    }
    const lines = list.map(r => {
        const kind = r.isEtf ? 'ETF' : r.isFund ? 'Fund' : null
        const si   = [r.sector, r.industry].filter(Boolean).join(' / ')
        const px   = Number(r.price)
        const dv   = Number(r.lastAnnualDividend)
        const bits = [
            `${String(r.symbol || '?').padEnd(6)} ${r.companyName || ''}`.trim(),
            kind || null,
            si || null,
            money(r.marketCap) ? `mcap ${money(r.marketCap)}` : null,
            Number.isFinite(Number(r.beta)) ? `β ${num(r.beta)}` : null,
            Number.isFinite(px) && px > 0 ? `$${num(px)}` : null,
            dv > 0 && px > 0 ? `div ${pct(dv / px)}` : null,
        ].filter(Boolean)
        return `  ${bits.join(' | ')}`
    })
    return [`Screen results${_describeFilters(filters)} — ${list.length} match${list.length === 1 ? '' : 'es'}:`, ...lines].join('\n')
}

/**
 * The whole liquid US common-stock universe, raw — DailyScreener's overnight pass (2026-10-21).
 *
 * NOT screenCandidatesRaw: that one is the agents' discovery leg, capped at 50 rows because a model
 * reads the result, and it cannot ask for funds to be left out. This reads every row the screener
 * holds (431 on 2026-10-21 at $5 / 1M shares), common stock only, on the three US exchanges. One
 * request. Uncached: it runs once a night.
 */
export const UNIVERSE_EXCHANGES = Object.freeze(['NYSE', 'NASDAQ', 'AMEX'])
export async function screenUniverseRaw({ priceMoreThan = 5, volumeMoreThan = 1_000_000, limit = 5000 } = {}) {
    const qs = new URLSearchParams({
        priceMoreThan: String(priceMoreThan), volumeMoreThan: String(volumeMoreThan),
        isEtf: 'false', isFund: 'false', isActivelyTrading: 'true', country: 'US', limit: String(limit),
    }).toString()
    const rows = await _fmpGet(`/company-screener?${qs}`)
    return (Array.isArray(rows) ? rows : [])
        .filter(r => r?.symbol && UNIVERSE_EXCHANGES.includes(r.exchangeShortName ?? r.exchange))
}

/**
 * Screen the US universe and return the raw rows array.
 * The canonical fetch — one cache entry serves both the LLM (screenCandidates)
 * and the house scan (screenCandidatesRaw).
 */
export async function screenCandidatesRaw(filters = {}) {
    const f  = normalizeScreenFilters(filters)
    const qs = _buildScreenQs(f)
    const hit = _screenRawCache.get(qs)
    if (hit) return hit
    const rows   = await _fmpGet(`/company-screener?${qs}`)
    const result = Array.isArray(rows) ? rows : []
    _screenRawCache.set(qs, result)
    logger.info(LOG, 'screen', { filters: _describeFilters(f).trim(), matches: result.length })
    return result
}

/**
 * Screen the US universe by the whitelisted filters and return an LLM-ready list.
 * `filters` may include any SCREEN_PARAMS key plus `limit` (1–50, default 25).
 * Discovery only — the agent still qualifies each hit with get_fundamentals.
 */
export async function screenCandidates(filters = {}) {
    const f    = normalizeScreenFilters(filters)
    const rows = await screenCandidatesRaw(f)
    return formatScreenerRows(rows, f)
}

// ─── Macro snapshot (hard regime data) ──────────────────────────────────────
// Bundles the treasury curve, key economic indicators, and today's sector
// rotation into one LLM-ready read for Phase 2. One tool call, one cache entry —
// this is context that barely moves intraday, so a 1h TTL is plenty.
const MACRO_TTL_MS = 60 * 60 * 1000
const _macroCache  = createTtlCache({ ttlMs: MACRO_TTL_MS, max: 4 })
// THE INDICATOR LEG MOVED TO FRED (2026-09-30). FMP's /economic-indicators returns two or three
// rows ending 2025-12-01 — nine months stale — and it is not a fetch bug on our side: the data is
// not there to take. Four desks read this block as current, and Pythia names the REGIME off it.
// See fred.provider's MACRO_SERIES. The treasury curve and the sector tape stay here, where both
// are current.

// The sector snapshot is pinned to a trading date; on weekends/holidays `date=today`
// returns 0 rows, so walk back up to a few days to the last day that actually has data.
// On a trading day back=0 hits immediately (one fetch); off-hours it finds Friday's close.
async function _fetchSectorSnapshot() {
    for (let back = 0; back <= 5; back++) {
        const d = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10)
        const arr = await _fmpGet(`/sector-performance-snapshot?date=${d}`).catch(e => { logger.warn(LOG, 'sector snapshot', e.message); return [] })
        if (Array.isArray(arr) && arr.length) return arr
    }
    return []
}

/** Assembled macro parts → LLM-ready snapshot. Pure — exported for testing. */
export function formatMacroSnapshot({ treasury = [], sectors = [], indicators = [] } = {}) {
    const sections = []

    const t = [...(Array.isArray(treasury) ? treasury : [])]
        .filter(r => r?.date)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]
    if (t) {
        const g = k => (Number.isFinite(Number(t[k])) ? Number(t[k]) : null)
        const y2 = g('year2'), y10 = g('year10')
        const spread = (y2 != null && y10 != null) ? y10 - y2 : null
        const curve = [
            g('month3') != null ? `3M ${g('month3').toFixed(2)}%` : null,
            y2  != null ? `2Y ${y2.toFixed(2)}%`   : null,
            y10 != null ? `10Y ${y10.toFixed(2)}%` : null,
            g('year30') != null ? `30Y ${g('year30').toFixed(2)}%` : null,
        ].filter(Boolean).join('  ')
        const spreadLine = spread != null
            ? `  | 2s10s ${spread >= 0 ? '+' : ''}${(spread * 100).toFixed(0)}bp${spread < 0 ? ' (INVERTED)' : ''}`
            : ''
        sections.push(`Treasury curve (${t.date}): ${curve}${spreadLine}`)
    }

    const inds = (Array.isArray(indicators) ? indicators : []).filter(x => x && x.label)
    if (inds.length) {
        const fmtVal = (label, v) => {
            const n = Number(v)
            if (!Number.isFinite(n)) return String(v)
            return /rate|inflation|unemployment|fed/i.test(label)
                ? `${n.toFixed(2)}%`
                : n.toLocaleString('en-US', { maximumFractionDigits: 1 })
        }
        sections.push(`Key indicators:\n${inds.map(x => `  ${x.label}: ${fmtVal(x.label, x.value)}${x.date ? ` (as of ${x.date})` : ''}`).join('\n')}`)
    }

    const secs = (Array.isArray(sectors) ? sectors : [])
        .filter(s => s?.sector && Number.isFinite(Number(s.averageChange)))
        .sort((a, b) => Number(b.averageChange) - Number(a.averageChange))
    if (secs.length) {
        const fmt = s => `${s.sector} ${Number(s.averageChange) >= 0 ? '+' : ''}${Number(s.averageChange).toFixed(2)}%`
        const when = secs[0]?.date || 'today'
        const exch = secs[0]?.exchange ? `${secs[0].exchange}, ${when}` : when
        sections.push(`Sector move (${exch}) — leaders: ${secs.slice(0, 3).map(fmt).join(', ')}; laggards: ${secs.slice(-3).reverse().map(fmt).join(', ')}`)
    }

    if (!sections.length) return 'Macro snapshot unavailable right now — fall back to web_search.'
    return ['MACRO SNAPSHOT (hard data — pair with web_search for the narrative):', ...sections].join('\n')
}

/**
 * Fetch + assemble the raw macro parts { treasury, sectors, indicators } once, cached 1h.
 * Both the LLM snapshot (getMacroSnapshot) and the structured read (getMacroRaw) format
 * from these same parts, so they share a single set of FMP round-trips.
 */
async function _macroParts() {
    const hit = _macroCache.get('parts')
    if (hit) return hit

    const today = new Date().toISOString().slice(0, 10)
    const from  = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10)
    // The snapshot is TWO providers now — see the note above ECON_INDICATORS. Imported lazily so
    // a caller that only wants a quote does not drag the FRED client in behind it.
    const { fetchMacroIndicators } = await import('./fred.provider.js')
    const [treasuryArr, sectorArr, indicators] = await Promise.all([
        _fmpGet(`/treasury-rates?from=${from}&to=${today}`).catch(e => { logger.warn(LOG, 'treasury', e.message); return [] }),
        _fetchSectorSnapshot(),
        fetchMacroIndicators().catch(e => { logger.warn(LOG, 'macro indicators', e.message); return [] }),
    ])

    const parts = {
        treasury:  Array.isArray(treasuryArr) ? treasuryArr : [],
        sectors:   Array.isArray(sectorArr)   ? sectorArr   : [],
        indicators: Array.isArray(indicators) ? indicators : [],
    }
    // Cache an ANSWER, never an outage. Every leg above swallows its own failure into [], so a
    // transient blip — one 429 on a busy minute — used to produce an all-empty parts object that
    // then sat in the cache for an hour: get_macro_snapshot, get_sector_snapshot and Pythia's macro
    // read all answered "unavailable" for sixty minutes over a one-second fault. A result with
    // nothing in it is served this once and asked again on the next call.
    if (_macroPartsUsable(parts)) _macroCache.set('parts', parts)
    else logger.warn(LOG, 'macro parts came back empty on every leg — not cached, will retry on the next read')
    logger.info(LOG, 'macro parts', { indicators: indicators.length, hasTreasury: parts.treasury.length > 0 })
    return parts
}

/** Anything at all came back. Pure — exported for tests. */
export function _macroPartsUsable(parts) {
    return (parts?.treasury?.length ?? 0) > 0 || (parts?.sectors?.length ?? 0) > 0 || (parts?.indicators?.length ?? 0) > 0
}

/** Treasury curve + key economic indicators + today's sector rotation, LLM-ready. Cached 1h. */
export async function getMacroSnapshot() {
    return formatMacroSnapshot(await _macroParts())
}

// ─── Sector snapshot (rotation discovery) ───────────────────────────────────
// Just today's sector rotation, leaders→laggards — the discovery read for the
// scanner's sector-rotation angle (screen inside the leading groups) and the
// sector leg of its relative-strength check. Reuses the macro parts cache, so it
// costs nothing extra when get_macro_snapshot already ran this hour.

/** Sector rows → leaders-first rotation list, LLM-ready. Pure — exported for testing. */
export function formatSectorSnapshot(sectors = []) {
    const secs = (Array.isArray(sectors) ? sectors : [])
        .filter(s => s?.sector && Number.isFinite(Number(s.averageChange)))
        .sort((a, b) => Number(b.averageChange) - Number(a.averageChange))
    if (!secs.length) return 'Sector snapshot unavailable right now — fall back to get_quotes on the sector ETFs (XLK/XLE/XLF/XLV/XLY…).'
    const fmt  = s => `  ${String(s.sector).padEnd(24)} ${Number(s.averageChange) >= 0 ? '+' : ''}${Number(s.averageChange).toFixed(2)}%`
    const when = secs[0]?.date || 'today'
    const exch = secs[0]?.exchange ? `${secs[0].exchange}, ${when}` : when
    return [`Sector rotation (${exch}) — leaders first; screen inside the groups aligned with your thesis:`, ...secs.map(fmt)].join('\n')
}

/** Today's sector rotation (all sectors, leaders→laggards), LLM-ready. Cached 1h (shares the macro parts cache). */
export async function getSectorSnapshot() {
    const { sectors } = await _macroParts()
    return formatSectorSnapshot(sectors)
}

// ─── Market movers (momentum discovery) ─────────────────────────────────────
// biggest-gainers / biggest-losers / most-actives — the momentum / gap / "what's
// moving" starting pool for the scanner's Phase-2 discovery. These shift through
// the session, so a short TTL; one cache entry per kind.
const MOVERS_TTL_MS = 5 * 60 * 1000
const _moversCache  = createTtlCache({ ttlMs: MOVERS_TTL_MS, max: 6 })
const MOVER_KINDS = {
    gainers: ['biggest-gainers', 'Top gainers'],
    losers:  ['biggest-losers',  'Top losers'],
    active:  ['most-actives',    'Most active'],
}

/** Mover rows → compact LLM-ready list. Pure — exported for testing. */
export function formatMovers(kind, rows, limit = 20) {
    const label = MOVER_KINDS[kind]?.[1] || 'Movers'
    const list  = (Array.isArray(rows) ? rows : []).slice(0, Math.max(1, limit))
    if (!list.length) return `No ${label.toLowerCase()} available right now.`
    const lines = list.map(r => {
        const px   = Number(r.price)
        const chgP = Number(r.changesPercentage)
        const bits = [
            `${String(r.symbol || '?').padEnd(6)} ${r.name || ''}`.trim(),
            r.exchange || null,
            Number.isFinite(px) && px > 0 ? `$${num(px)}` : null,
            Number.isFinite(chgP) ? `${chgP >= 0 ? '+' : ''}${chgP.toFixed(2)}%` : null,
        ].filter(Boolean)
        return `  ${bits.join(' | ')}`
    })
    return [`${label} (US, today) — top ${list.length}:`, ...lines].join('\n')
}

/**
 * Market movers for one kind ('gainers' | 'losers' | 'active'), LLM-ready. Cached 5m.
 * Discovery only — the raw momentum pool; the agent still qualifies each name.
 */
export async function getMarketMovers(kind = 'gainers', limit = 20) {
    const k = MOVER_KINDS[kind] ? kind : 'gainers'
    const n = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50)
    return formatMovers(k, await marketMoversRaw(k), n)
}

/**
 * The movers feed itself, raw — ONE cached read behind both the agents' formatted list above and
 * DailyScreener's checkpoint pool (2026-10-21). Regular-session only, and full of sub-$1 names: a
 * caller gates it.
 */
export async function marketMoversRaw(kind = 'gainers') {
    const k = MOVER_KINDS[kind] ? kind : 'gainers'
    let rows = _moversCache.get(k)
    if (!rows) {
        const arr = await _fmpGet(`/${MOVER_KINDS[k][0]}`)
        rows = Array.isArray(arr) ? arr : []
        _moversCache.set(k, rows)
    }
    return rows
}

// ─── Analyst actions (rating-change discovery) ──────────────────────────────
// Recent upgrades / downgrades — a catalyst pool beyond earnings. With no symbols,
// the market-wide latest-changes feed (grades-latest-news) for "who moved" discovery;
// with symbols, each name's recent actions (grades) to validate a shortlist. Short
// TTL — ratings land through the day.
const GRADES_TTL_MS = 30 * 60 * 1000
const _gradesCache  = createTtlCache({ ttlMs: GRADES_TTL_MS, max: 60 })
const _actionTag = a => {
    const s = String(a || '').toLowerCase()
    if (s.includes('up'))   return '▲ upgrade'
    if (s.includes('down')) return '▼ downgrade'
    if (s.includes('init') || s.includes('coverage')) return '＋ initiate'
    return a ? String(a) : 'maintain'
}
const _gradeMove = r => (r.previousGrade && r.newGrade) ? ` (${r.previousGrade}→${r.newGrade})` : (r.newGrade ? ` (→${r.newGrade})` : '')

/** Bulk recent rating changes (grades-latest-news) → LLM-ready. Pure — exported for testing. */
export function formatAnalystActionsBulk(rows, limit = 25) {
    const list = (Array.isArray(rows) ? rows : [])
        .filter(r => r?.symbol)
        .sort((a, b) => String(b.publishedDate || '').localeCompare(String(a.publishedDate || '')))
        .slice(0, Math.max(1, limit))
    if (!list.length) return 'No recent analyst rating changes available.'
    const lines = list.map(r => `  ${String(r.publishedDate || '').slice(0, 10)}  ${String(r.symbol).padEnd(6)} ${_actionTag(r.action)} by ${r.gradingCompany || '—'}${_gradeMove(r)}`)
    return ['Recent analyst rating changes (market-wide, newest first) — a catalyst pool; qualify each name before listing:', ...lines].join('\n')
}

/** Per-symbol recent rating actions (grades) → LLM-ready. Pure — exported for testing. */
export function formatAnalystActionsForSymbols(bySymbol = {}) {
    const entries = Object.entries(bySymbol).filter(([, rows]) => Array.isArray(rows) && rows.length)
    if (!entries.length) return 'No recent analyst rating actions for those symbols.'
    const blocks = entries.map(([sym, rows]) => {
        const recent = rows.slice(0, 4).map(r => `    ${r.date || '—'}  ${_actionTag(r.action)} by ${r.gradingCompany || '—'}${_gradeMove(r)}`)
        return [`  ${sym}:`, ...recent].join('\n')
    })
    return ['Analyst rating actions (recent, per name):', ...blocks].join('\n')
}

/**
 * One name's analyst rating actions, newest first (the last 20), as FMP's rows `{ date, action, gradingCompany,
 * previousGrade, newGrade }`. [] when unread. Cached 30m. Shared by the actions digest below and Echo's market check
 * (Step 4: "once revisions arrive, the link is no longer hidden").
 */
export async function getRatingActions(symbol, { strict = false } = {}) {
    const sym = String(symbol || '').toUpperCase().trim()
    if (!sym) return []
    let rows = _gradesCache.get(`sym:${sym}`)
    if (!rows) {
        // `strict` (Echo's market check): a failed read THROWS — "no analyst wrote" and "could not read" are not the same
        // answer. A failed read is not cached either way.
        let failed = false
        const arr = await _fmpGet(`/grades?symbol=${sym}`).catch((err) => { failed = true; if (strict) throw err; return [] })
        if (failed) return []
        rows = (Array.isArray(arr) ? arr : [])
            .filter(r => r?.date)
            .sort((a, b) => String(b.date).localeCompare(String(a.date)))
            .slice(0, 20)
        _gradesCache.set(`sym:${sym}`, rows)
    }
    return rows
}

/**
 * Recent analyst rating changes. No symbols → the market-wide latest-changes feed
 * (discovery). Symbols → each name's recent actions (validation), capped to 12 names.
 * Cached 30m per key.
 */
export async function getAnalystActions(symbols = [], limit = 25) {
    const wanted = (Array.isArray(symbols) ? symbols : [])
        .map(s => String(s).toUpperCase().trim()).filter(Boolean)

    if (wanted.length) {
        const bySymbol = {}
        await Promise.all(wanted.slice(0, 12).map(async sym => { bySymbol[sym] = await getRatingActions(sym) }))
        return formatAnalystActionsForSymbols(bySymbol)
    }

    const n = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 50)
    return formatAnalystActionsBulk(await latestGradesRaw(), n)
}

/**
 * The market-wide latest rating changes, raw — one cached read behind the agents' bulk list above
 * and DailyScreener's checkpoint pool (2026-10-21). Never throws: a failed read is an empty feed.
 */
export async function latestGradesRaw() {
    let rows = _gradesCache.get('bulk')
    if (!rows) {
        const arr = await _fmpGet('/grades-latest-news?page=0&limit=100').catch(() => [])
        rows = Array.isArray(arr) ? arr : []
        _gradesCache.set('bulk', rows)
    }
    return rows
}

// ─── Stock peers (the correlation-read peer set) ────────────────────────────
// FMP /stock-peers = the fundamental peer cohort (same sector / size). The value
// is the SYMBOL SET: the agent feeds the ones that matter into get_correlations
// to measure what the asset actually tracks — instead of guessing peers via search.
const PEERS_TTL_MS = 12 * 60 * 60 * 1000   // 12h — peer sets barely move
const _peersCache  = createTtlCache({ ttlMs: PEERS_TTL_MS, max: 300 })

/** Fundamental peer set for a ticker, LLM-ready. FMP /stock-peers. Cached 12h. */
export async function getStockPeers(ticker) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return 'No ticker provided.'

    const hit = _peersCache.get(sym)
    if (hit) return hit

    let rows
    try {
        const arr = await _fmpGet(`/stock-peers?symbol=${sym}`)
        rows = Array.isArray(arr) ? arr : []
    } catch (err) {
        return `No peer data for ${sym}: ${err.message}`
    }
    const text = formatPeers(sym, rows)
    _peersCache.set(sym, text)
    return text
}

/** Peer rows → one LLM-ready line (self excluded, capped). Pure — exported for testing. */
export function formatPeers(symbol, rows, topN = 10) {
    const sym   = String(symbol || '').toUpperCase().trim()
    const peers = (Array.isArray(rows) ? rows : [])
        .filter(r => r?.symbol && String(r.symbol).toUpperCase().trim() !== sym)
        .slice(0, topN)
    if (!peers.length) return `No fundamental peers found for ${sym}.`
    const list = peers.map(r => `${String(r.symbol).toUpperCase().trim()}${r.companyName ? ` (${r.companyName})` : ''}`).join(', ')
    return `${sym} fundamental peers (same sector/size cohort — feed the ones that matter into get_correlations to measure what it ACTUALLY tracks):\n${list}`
}

// ─── Analyst / valuation data (P2) ──────────────────────────────────────────
// Structured feeds for the research analyst: forward consensus estimates (the variant-perception
// anchor), consensus price target + rating (+ revision trend), and the stock's own historical
// multiple series (the re-rating anchor for compute_valuation). Slow-moving research data → 6h TTL.
const ANALYST_TTL_MS = 6 * 60 * 60 * 1000
const _estCache  = createTtlCache({ ttlMs: ANALYST_TTL_MS, max: 200 })
const _multCache = createTtlCache({ ttlMs: ANALYST_TTL_MS, max: 200 })
const _n = v => { const x = Number(v); return Number.isFinite(x) ? x : null }

/**
 * Forward annual consensus estimates. Returns { rows[], next } — rows ascending by fiscal-year end,
 * next = the earliest FORWARD fiscal year (the FY1 metric compute_valuation multiplies). Cached 6h.
 */
export async function getAnalystEstimates(ticker) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return { rows: [], next: null }
    const hit = _estCache.get(sym)
    if (hit) return hit

    const arr  = await _fmpGet(`/analyst-estimates?symbol=${sym}&period=annual&limit=6`).catch(e => { logger.warn(LOG, `estimates ${sym}`, e.message); return [] })
    const rows = (Array.isArray(arr) ? arr : [])
        .map(r => ({ fy: String(r.date || '').slice(0, 4), date: r.date, eps: _n(r.epsAvg), revenue: _n(r.revenueAvg), ebitda: _n(r.ebitdaAvg), net_income: _n(r.netIncomeAvg), num_analysts: _n(r.numAnalystsEps) }))
        .filter(r => r.date)
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    // Forward = the earliest fiscal period whose END is still in the FUTURE (rows are date-ascending).
    // Selecting on the date, not the year, avoids picking an already-ended off-calendar fiscal year.
    const today = new Date().toISOString().slice(0, 10)
    const next  = rows.find(r => r.date > today) ?? rows[rows.length - 1] ?? null
    const out   = { rows, next, ntm: ntmOf(rows, today) }
    _estCache.set(sym, out)
    return out
}

const NTM_FIELDS = ['eps', 'revenue', 'ebitda', 'net_income']
/**
 * THE NEXT TWELVE MONTHS from the annual estimates (Roy, 2026-12-03: on Dec 3 the "forward" year was FY2026, four weeks
 * left, and a 12-month target was valued on it) — the fiscal year ending next, weighted by the part of it still ahead, and
 * the one after for the rest → `{ fy0, fy1, w0, days_left, eps, revenue, ebitda, net_income }`, or the year ending next
 * alone when there is no year after it; null with none. Pure.
 */
export function ntmOf(rows = [], today = new Date().toISOString().slice(0, 10)) {
    const i = rows.findIndex(r => r.date > today)
    if (i < 0) return null
    const a = rows[i], b = rows[i + 1] ?? null
    const days = Math.max(0, Math.round((Date.parse(a.date) - Date.parse(today)) / 86400000))
    const w0 = b ? Math.min(1, days / 365) : 1
    const mix = (k) => (a[k] == null ? null : b?.[k] == null || w0 === 1 ? a[k] : a[k] * w0 + b[k] * (1 - w0))
    return { fy0: a.fy, fy1: b?.fy ?? null, w0: Math.round(w0 * 100) / 100, days_left: days, ...Object.fromEntries(NTM_FIELDS.map(k => [k, mix(k)])) }
}

// ─── Peer multiples (Roy, 2026-12-03) ────────────────────────────────────────
// An early-revenue company is valued on EV/Sales, and its own history (revenue from nearly nothing) is no anchor: the
// anchor is its peers'. FMP's own peer list, each peer's FORWARD multiple on the valuation's basis (the next twelve
// months), cached per symbol and method for half a day.
const PEERS_MAX = 8
const _peerCache = createTtlCache({ ttlMs: 12 * 60 * 60 * 1000, max: 300 })
const _PEER_FIELD = { pe: 'net_income', ev_sales: 'revenue', ev_ebitda: 'ebitda' }

/**
 * One peer's forward multiple → a positive number or null: EV ÷ NTM revenue / EBITDA, or market cap ÷ NTM net income for
 * pe (the same as price ÷ NTM EPS, without a share count). `km` its key-metrics-ttm row, `ntm` its ntmOf. Pure.
 */
export function peerMultipleOf(method, km, ntm) {
    const field = _PEER_FIELD[method] ?? _PEER_FIELD.pe
    const denom = _n(ntm?.[field])
    const num = method === 'pe' ? _n(km?.marketCap) : _n(km?.enterpriseValueTTM)
    if (!(denom > 0) || !(num > 0)) return null
    return Math.round((num / denom) * 100) / 100
}

/** A company's peers' forward multiples → `{ peers: [{ symbol, multiple }], method }` (peers with none left out). Never throws. */
export async function getPeerMultiples(ticker, method = 'pe') {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return { peers: [], method }
    const key = `${sym}:${method}`
    const hit = _peerCache.get(key)
    if (hit) return hit
    const list = await _fmpGet(`/stock-peers?symbol=${sym}`).catch(e => { logger.warn(LOG, `peers ${sym}`, e.message); return [] })
    const symbols = (Array.isArray(list) ? list : []).map(r => String(r?.symbol ?? r ?? '').toUpperCase()).filter(s => s && s !== sym).slice(0, PEERS_MAX)
    const rows = await Promise.all(symbols.map(async (s) => {
        const [km, est] = await Promise.all([
            _fmpGet(`/key-metrics-ttm?symbol=${s}`).then(a => (Array.isArray(a) ? a[0] : a)).catch(() => null),
            getAnalystEstimates(s).catch(() => null),
        ])
        return { symbol: s, multiple: peerMultipleOf(method, km, est?.ntm) }
    }))
    const out = { peers: rows.filter(r => r.multiple != null), method }
    _peerCache.set(key, out)
    return out
}

/** Consensus price target { consensus, high, low, median }, or null. */
export async function getPriceTargetConsensus(ticker) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return null
    const arr = await _fmpGet(`/price-target-consensus?symbol=${sym}`).catch(e => { logger.warn(LOG, `pt-consensus ${sym}`, e.message); return [] })
    const r   = Array.isArray(arr) ? arr[0] : null
    return r ? { consensus: _n(r.targetConsensus), high: _n(r.targetHigh), low: _n(r.targetLow), median: _n(r.targetMedian) } : null
}

/** Street rating consensus { rating, counts }, or null. */
export async function getGradesConsensus(ticker) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return null
    const arr = await _fmpGet(`/grades-consensus?symbol=${sym}`).catch(e => { logger.warn(LOG, `grades-consensus ${sym}`, e.message); return [] })
    const r   = Array.isArray(arr) ? arr[0] : null
    if (!r) return null
    return { rating: r.consensus ?? null, counts: { strong_buy: _n(r.strongBuy) ?? 0, buy: _n(r.buy) ?? 0, hold: _n(r.hold) ?? 0, sell: _n(r.sell) ?? 0, strong_sell: _n(r.strongSell) ?? 0 } }
}

/** Historical rating distribution (newest first) — the REVISION TREND. */
export async function getGradesHistorical(ticker, limit = 6) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return []
    const arr = await _fmpGet(`/grades-historical?symbol=${sym}&limit=${limit}`).catch(e => { logger.warn(LOG, `grades-hist ${sym}`, e.message); return [] })
    return (Array.isArray(arr) ? arr : []).map(r => ({
        date: r.date,
        strong_buy: _n(r.analystRatingsStrongBuy) ?? 0, buy: _n(r.analystRatingsBuy) ?? 0, hold: _n(r.analystRatingsHold) ?? 0, sell: _n(r.analystRatingsSell) ?? 0, strong_sell: _n(r.analystRatingsStrongSell) ?? 0,
    })).filter(r => r.date)
}

// Which endpoint + field is the historical multiple for each valuation method. ev_sales reads
// key-metrics.evToSales — a genuinely EV-based multiple — NOT ratios.priceToSalesRatio, which is an
// EQUITY (P/S) multiple and would double-count net debt through the engine's EV→equity bridge.
const _MULT_SRC = {
    pe:        { path: 'ratios',      field: 'priceToEarningsRatio' },
    ev_ebitda: { path: 'ratios',      field: 'enterpriseValueMultiple' },
    ev_sales:  { path: 'key-metrics', field: 'evToSales' },
}

/** The stock's own historical multiple series for a method (positive values only). Cached 6h. */
export async function getHistoricalMultiples(ticker, method = 'pe', years = 8) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return []
    const src = _MULT_SRC[method] || _MULT_SRC.pe
    const key = `${sym}:${src.path}:${src.field}:${years}`
    const hit = _multCache.get(key)
    if (hit) return hit

    const arr = await _fmpGet(`/${src.path}?symbol=${sym}&period=annual&limit=${years}`).catch(e => { logger.warn(LOG, `${src.path} ${sym}`, e.message); return [] })
    const out = (Array.isArray(arr) ? arr : []).map(r => _n(r[src.field])).filter(x => x !== null && x > 0)
    _multCache.set(key, out)
    return out
}

/**
 * Structured macro read for fingerprinting / trigger comparison (not LLM-formatted):
 * { asOf, spread2s10s, fedFunds, inflation, leaders[] }. Numbers are percent points;
 * leaders is today's top-3 sectors by move. Shares the getMacroSnapshot cache.
 */
export async function getMacroRaw() {
    const parts = await _macroParts()
    const t = [...parts.treasury].filter(r => r?.date).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]
    const g = k => (t && Number.isFinite(Number(t[k])) ? Number(t[k]) : null)
    const y2 = g('year2'), y10 = g('year10')
    // Look up by the DISPLAY LABEL, which is the one thing both providers agree on: FRED serves
    // these now (see fred.provider's MACRO_SERIES) and its series ids share nothing with FMP's
    // indicator names, so the label is the only stable key left.
    const ind = label => {
        const x = parts.indicators.find(i => i.label === label)
        return x && Number.isFinite(Number(x.value)) ? Number(x.value) : null
    }
    const leaders = [...parts.sectors]
        .filter(s => s?.sector && Number.isFinite(Number(s.averageChange)))
        .sort((a, b) => Number(b.averageChange) - Number(a.averageChange))
        .slice(0, 3).map(s => s.sector)
    return {
        asOf:        t?.date ?? null,
        spread2s10s: (y2 != null && y10 != null) ? Number((y10 - y2).toFixed(2)) : null,
        fedFunds:    ind('Fed funds rate'),
        inflation:   ind('Inflation (YoY)'),
        leaders,
    }
}
