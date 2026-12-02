// LONG-RUN EXPECTED RETURNS, by code (docs/design/atlas-on-network.md §3, §10 step 2; Roy, 2026-12-01). The strategic core
// of a long book is built from these, not from the network's 0–24 month view: over ten years the starting price matters
// most. Each asset class's return a year over TEN years, nominal, from numbers the house can re-read any day:
//
//   cash              today's 3-month bill (DTB3)
//   Treasuries        today's 10-year yield (DGS10) — a 10-year bond held to maturity returns about its yield
//   TIPS              10-year real yield (DFII10) + 10-year breakeven inflation (T10YIE)
//   investment grade  ICE BofA US corporate effective yield − IG_LOSS (the expected default loss, a stated assumption)
//   high yield        ICE BofA US high-yield effective yield − HY_LOSS (likewise)
//   US large caps     BUILDING BLOCKS (Grinold–Kroner, as the professional long-run estimates are built): the cash paid
//                     to holders (dividends + net buybacks, the 500 largest US companies' last four quarters — ours) +
//                     real earnings growth (REAL_GROWTH, stated) + inflation (the breakeven) + a VALUATION change: Shiller's
//                     CAPE moving REVERSION_SHARE of the way to its median since CAPE_NORMAL_SINCE over ten years
//                     (Roy: median since 1990, half the gap). The range with no reversion and with full reversion is
//                     given beside it. THE CHECK: the earnings yield + inflation — the simplest estimate; it ignores
//                     valuation, so it is compared with the no-reversion figure, and a gap past CHECK_GAP is said.
//   US small caps     the earnings yield of ranks 1001–3000 + inflation; no valuation term (Shiller's CAPE is the
//                     S&P 500's), LOW confidence — about a third of them lose money.
//
// THE HOUSE'S YIELDS are the engine's (aether-engine fundamentals/market_yields.py, nightly after the statements; Roy,
// 2026-12-01): reading ~16,000 quarters from here took ~30 s. The engine gates the statements' errors (unit errors such as
// Coherent's $384.7 BILLION quarter, unfilled quarters, implausible trailing revenue) and counts what each gate left out.
//
// Read only, no model. Kept KEEP_MS (one read in flight). Never throws: a piece that cannot be read is named in `gaps`
// and its row says so — never a guessed number.
import { fetchSeries } from '../providers/fred.provider.js'
import { getEngineDb } from './engineDb.js'
import { logger } from './logger.service.js'

const LOG = '[longRunReturns]'

/** The horizon the returns are a year over. */
export const HORIZON_YEARS = 10
/** Real growth of aggregate earnings, a year — a stated assumption: the long-run real growth of the US economy. */
export const REAL_GROWTH = 0.018
/** The "normal" CAPE is its median since this year (Roy, 2026-12-01: the modern market, not since 1871). */
export const CAPE_NORMAL_SINCE = 1990
/** How much of the gap to the normal CAPE closes over the horizon (Roy, 2026-12-01: half). */
export const REVERSION_SHARE = 0.5
/** Expected default losses a year — stated assumptions (long-run default rates × the loss given default). */
export const IG_LOSS = 0.002
export const HY_LOSS = 0.024
/** The check (earnings yield + inflation) and the no-reversion estimate further apart than this is said. */
export const CHECK_GAP = 0.02
/** How long a read is kept. */
export const KEEP_MS = 6 * 60 * 60 * 1000
/**
 * The ETF that holds each asset class in a CORE — placeable without the house's coverage (Roy, 2026-12-02: no analyst
 * covers a bond fund, so a core could never hold bonds; the Milestone A drive built a 10-year core of three stocks and
 * cash). One per class, broad and cheap; the only exemption from the coverage rule.
 */
export const CORE_ETFS = Object.freeze({ cash: 'BIL', treasuries: 'IEF', tips: 'TIP', ig: 'LQD', hy: 'HYG', us_large: 'VOO', us_small: 'IWM' })
/** …and a read with gaps (something not read) only this long. */
export const GAPS_KEEP_MS = 10 * 60 * 1000

const SERIES = Object.freeze({ bill: 'DTB3', t10: 'DGS10', real10: 'DFII10', breakeven10: 'T10YIE', ig: 'BAMLC0A0CMEY', hy: 'BAMLH0A0HYM2EY' })
export const VALUATION = 'market_valuation'

const _deps = {
    now: () => Date.now(),
    series: (id, from) => fetchSeries(id, { from }),
    engineDb: () => getEngineDb(),
}
export function _setDeps(d) { Object.assign(_deps, d) }
let _kept = null   // { at, promise }
export function _resetKept() { _kept = null }

const r4 = (x) => (Number.isFinite(x) ? Math.round(x * 10000) / 10000 : null)
const day = (ms) => new Date(ms).toISOString().slice(0, 10)

/** The house's yields older than this many days are said to be stale (the engine writes them nightly, Tue–Sat). */
export const YIELDS_STALE_DAYS = 7

/** The valuation term a year: the CAPE moving `share` of the way to `normal` over HORIZON_YEARS. Pure; null without both. */
export function valuationTerm(cape, normal, share = REVERSION_SHARE) {
    if (!(cape > 0) || !(normal > 0)) return null
    const target = cape + share * (normal - cape)
    return r4((target / cape) ** (1 / HORIZON_YEARS) - 1)
}

/**
 * US large caps' building blocks → `{ expected, parts, range, check, check_gap, flagged }`. `expected` is null without the
 * valuation (no Shiller data yet) — the blocks before it are still given. Pure.
 */
export function largeCapReturn({ cash_yield, inflation, earnings_yield, cape = null, normal = null }) {
    if (!Number.isFinite(cash_yield) || !Number.isFinite(inflation)) return null
    const before = cash_yield + REAL_GROWTH + inflation
    const valuation = valuationTerm(cape, normal), full = valuationTerm(cape, normal, 1)
    const check = Number.isFinite(earnings_yield) ? r4(earnings_yield + inflation) : null
    const gap = check !== null ? r4(check - before) : null
    return {
        expected: valuation !== null ? r4(before + valuation) : null,
        parts: { cash_yield: r4(cash_yield), real_growth: REAL_GROWTH, inflation: r4(inflation), valuation },
        range: { no_reversion: r4(before), full_reversion: full !== null ? r4(before + full) : null },
        check, check_gap: gap, flagged: gap !== null && Math.abs(gap) > CHECK_GAP,
    }
}

/** Every row from the read numbers. `fred`: `{ bill, t10, real10, breakeven10, ig, hy }` each `{ value (%), date }` or null. Pure. */
export function returnsFrom({ fred = {}, valuation = null, yields = null }) {
    const large = yields?.large ?? null, small = yields?.small ?? null
    const pct = (x) => (x && Number.isFinite(x.value) ? x.value / 100 : null)
    const infl = pct(fred.breakeven10)
    const row = (key, name, expected, how, as_of, extra = {}) => ({ key, name, expected: Number.isFinite(expected) ? r4(expected) : null, how, as_of: as_of ?? null, etf: CORE_ETFS[key] ?? null, ...extra })
    const bill = pct(fred.bill), t10 = pct(fred.t10), real10 = pct(fred.real10), ig = pct(fred.ig), hy = pct(fred.hy)
    const lc = large?.n ? largeCapReturn({ cash_yield: large.cash_yield, inflation: infl, earnings_yield: large.earnings_yield,
        cape: valuation?.cape ?? null, normal: valuation?.cape_medians?.[`since_${CAPE_NORMAL_SINCE}`] ?? null }) : null
    const rows = [
        row('cash', 'Cash (3-month bills)', bill, "today's 3-month bill yield", fred.bill?.date),
        row('treasuries', 'US Treasuries (10-year)', t10, "today's 10-year yield — held ten years, a bond returns about its yield", fred.t10?.date),
        row('tips', 'TIPS (10-year)', real10 !== null && infl !== null ? real10 + infl : null, '10-year real yield + 10-year breakeven inflation', fred.real10?.date),
        row('ig', 'Investment-grade corporate bonds', ig !== null ? ig - IG_LOSS : null, `effective yield − ${(IG_LOSS * 100).toFixed(1)}%/yr expected default loss (assumed)`, fred.ig?.date),
        row('hy', 'High-yield bonds', hy !== null ? hy - HY_LOSS : null, `effective yield − ${(HY_LOSS * 100).toFixed(1)}%/yr expected default loss (assumed)`, fred.hy?.date),
        row('us_large', 'US large caps (the 500 largest)', lc?.expected ?? null, 'cash paid to holders + real growth + inflation + valuation change', valuation?.as_of ?? null,
            { blocks: lc, set: large ? { n: large.n, left_out: large.left_out ?? {}, dividend_yield: large.dividend_yield, buyback_yield: large.buyback_yield, earnings_yield: large.earnings_yield, as_of: yields.as_of } : null }),
        row('us_small', 'US small caps (ranks 1001–3000)', small?.n && infl !== null ? small.earnings_yield + infl : null, 'earnings yield + inflation; no valuation term — LOW confidence', yields?.as_of ?? null,
            { set: small ? { n: small.n, left_out: small.left_out ?? {}, as_of: yields.as_of } : null, confidence: 'low' }),
    ]
    const large_row = rows.find(r => r.key === 'us_large')
    const erp = Number.isFinite(large_row.expected) && t10 !== null ? r4(large_row.expected - t10) : null
    return { rows, equity_premium: erp, inflation: infl !== null ? r4(infl) : null, valuation }
}

// ─── the reads ──────────────────────────────────────────────────────────────

async function _fred(gaps) {
    const from = day(_deps.now() - 30 * 864e5)
    const out = {}
    await Promise.all(Object.entries(SERIES).map(async ([k, id]) => {
        try {
            const s = await _deps.series(id, from)
            out[k] = s.length ? s.at(-1) : null
            if (!s.length) gaps.push(`FRED ${id}: no print in 30 days`)
        } catch (err) { out[k] = null; gaps.push(`FRED ${id}: ${err.message}`) }
    }))
    return out
}

async function _yields(edb, gaps) {
    try {
        const d = await edb.collection(VALUATION).find({ source: 'house_yields' }, { projection: { _id: 0 } }).sort({ as_of: -1 }).limit(1).next()
        if (!d) { gaps.push("the house's market yields: not computed yet (the engine's market-yields job, nightly Tue–Sat)"); return null }
        const age = Math.round((_deps.now() - Date.parse(`${d.as_of}T00:00:00Z`)) / 864e5)
        if (age > YIELDS_STALE_DAYS) gaps.push(`the house's market yields are ${age} days old (${d.as_of})`)
        return d
    } catch (err) { gaps.push(`the house's market yields: ${err.message}`); return null }
}

async function _valuation(edb, gaps) {
    try {
        const d = await edb.collection(VALUATION).find({ source: 'shiller' }, { projection: { _id: 0, source_url: 0 } }).sort({ as_of: -1 }).limit(1).next()
        if (!d) gaps.push("Shiller's valuation: not fetched yet (the engine's market-valuation job, the 5th and 20th)")
        return d ?? null
    } catch (err) { gaps.push(`Shiller's valuation: ${err.message}`); return null }
}

async function _read() {
    const gaps = []
    const fred = await _fred(gaps)
    let edb = null
    try { edb = await _deps.engineDb() } catch (err) { gaps.push(`the engine database: ${err.message}`) }
    const [yields, valuation] = edb ? await Promise.all([_yields(edb, gaps), _valuation(edb, gaps)]) : [null, null]
    return { as_of: day(_deps.now()), horizon_years: HORIZON_YEARS, ...returnsFrom({ fred, valuation, yields }), gaps }
}

/**
 * The long-run expected returns → `{ as_of, horizon_years, rows, equity_premium, inflation, valuation, gaps }`. Kept
 * KEEP_MS, one read in flight. Never throws (a failed read is all gaps, every row null).
 */
export async function longRunReturns({ fresh = false } = {}) {
    const now = _deps.now()
    if (fresh || !_kept || now - _kept.at > (_kept.keep ?? KEEP_MS)) {
        const promise = _read()
        const entry = { at: now, promise, keep: KEEP_MS }
        _kept = entry
        // A read with something NOT READ is kept only GAPS_KEEP_MS: the engine's data may land meanwhile (the Milestone A
        // drive served an empty equity row for hours after the jobs had run).
        promise.then(r => { if (r?.gaps?.length) entry.keep = GAPS_KEEP_MS }, () => { if (_kept === entry) _kept = null })
    }
    try {
        return await _kept.promise
    } catch (err) {
        logger.warn(LOG, 'the read failed', err.message)
        return { as_of: day(now), horizon_years: HORIZON_YEARS, rows: [], equity_premium: null, inflation: null, valuation: null, gaps: [err.message] }
    }
}
