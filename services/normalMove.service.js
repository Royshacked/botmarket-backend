// THE LONG-RUN NORMAL MOVE (docs/design/network-architecture.md §9c step 2, 2026-12-15). A stock's σ a month over two years
// of daily returns, each return capped at its median ± 5 robust deviations (MAD × 1.4826) so a crash or a squeeze does not
// set the normal move for years after. Read beside the recent σ (stockProfile's swing scale, 60 daily returns) and blended by
// horizon in sizes.js (blendedMonthSigma). Kept 7 days in `normal_moves`; fewer than MIN_DAYS of returns (a new listing):
// null, and the recent σ alone is used. Never throws.
//
// THE MARKET PART (§9c step 4, 2026-12-15): the stock's ratio with the S&P — how much of the market's move it takes — is the
// one the network measures (network/moves.js, its `M_SPY` move; the history reads the same one): not measured again here.
// Its NORMAL RETURN is that ratio × the market's normal climb (policy().market.annual, the S&P's long-run PRICE return: our
// targets are prices). The market part only: a stock's own past average is never its normal — it holds its events, which
// the memory counts (§9c: "it would count them twice"); and the climb, never the market's news, which the network's reading
// already carries through the ripple.

import { getFmpCandles } from '../providers/fmp.price.provider.js'
import { makeMongoBackedCache } from './mongoCache.util.js'
import { logger } from './logger.service.js'

const LOG = '[normalMove]'
const DAY = 864e5
/** Two years of daily returns. */
export const YEARS = 2
/** Fewer returns than this: no long-run measure. */
export const MIN_DAYS = 250
/** A return past median ± CAP robust deviations is capped there. */
export const CAP = 5

const _cache = makeMongoBackedCache({ collection: 'normal_moves', ttlMs: 7 * DAY, max: 1000, log: LOG })
/** The network's ratio with the S&P for a company (moves.js), or null. The moves are read once an hour. */
let _moves = null
async function spyRatio(sym) {
    if (!_moves || _io.now() - _moves.at > 3600e3) {
        const { readMoves } = await import('./network/moves.js')
        _moves = { at: _io.now(), map: await readMoves() }
    }
    const m = _moves.map.get(`C_${sym}`)?.moves?.find(x => x.with === 'M_SPY')
    return Number.isFinite(m?.ratio) ? m.ratio : null
}
const _io = { bars: (sym, o) => getFmpCandles(sym, o), now: () => Date.now(), cache: _cache, ratio: spyRatio }
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

/** The market the beta is measured on. */
export const MARKET = 'SPY'

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** Daily closes, oldest first → σ a month of the capped daily log returns, or null under MIN_DAYS. Pure. */
export function longRunSigma(closes) {
    const r = []
    for (let i = 1; i < (closes ?? []).length; i++) { const x = Math.log(closes[i] / closes[i - 1]); if (Number.isFinite(x)) r.push(x) }
    if (r.length < MIN_DAYS) return null
    const m = median(r), mad = median(r.map(x => Math.abs(x - m))) * 1.4826
    const capped = mad > 0 ? r.map(x => Math.min(m + CAP * mad, Math.max(m - CAP * mad, x))) : r
    const mean = capped.reduce((a, b) => a + b, 0) / capped.length
    const sd = Math.sqrt(capped.reduce((a, b) => a + (b - mean) ** 2, 0) / (capped.length - 1))
    return sd > 0 ? sd * Math.sqrt(21) : null
}

// A bar's timestamp is epoch SECONDS from FMP, ms from others: both read.
const dayOf = (t) => new Date(t < 1e12 ? t * 1000 : t).toISOString().slice(0, 10)
/** Bars → `{ days, close }`, oldest first. Pure. */
export const seriesOf = (bars) => { const b = [...(bars ?? [])].sort((x, y) => x.timestamp - y.timestamp); return { days: b.map(x => dayOf(x.timestamp)), close: b.map(x => x.close) } }

/** The normal return over `months`: the ratio × the market's normal climb, compounded from `annual`. Null without a beta. Pure. */
export function normalReturn(beta, months, annual) {
    if (!Number.isFinite(beta) || !Number.isFinite(months) || months <= 0 || !Number.isFinite(annual)) return null
    return beta * ((1 + annual) ** (months / 12) - 1)
}

/** A symbol's two-year measures (cached 7 days) → `{ long_run, days }`, long_run null when it cannot be measured. */
async function measures(sym) {
    const hit = await _io.cache.read(sym)
    if (hit && 'long_run' in hit) return hit
    const now = _io.now(), s = seriesOf((await _io.bars(sym, { timeSpan: 'day', from: now - YEARS * 365 * DAY, to: now })) ?? [])
    const out = { long_run: longRunSigma(s.close), days: Math.max(s.close.length - 1, 0) }
    await _io.cache.write(sym, out)
    return out
}

/** A symbol's long-run σ a month (cached 7 days), or null. */
export async function normalMove(symbol) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return null
    try { return (await measures(sym)).long_run } catch (err) {
        logger.warn(LOG, `${sym}: the long-run normal move could not be measured`, err.message)
        return null
    }
}

/** A symbol's market part → `{ beta, annual }` (beta: the network's ratio with the S&P, 1 for the S&P itself; annual: its
 *  normal return a year, beta × the market's climb), or null when the network has no ratio for it. Never throws. */
export async function marketPart(symbol, { annual } = {}) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return null
    try {
        const beta = sym === MARKET ? 1 : await _io.ratio(sym)
        if (!Number.isFinite(beta)) return null
        const climb = annual ?? (await import('./network/policy.js')).policy().market.annual
        return { beta, annual: normalReturn(beta, 12, climb) }
    } catch (err) {
        logger.warn(LOG, `${sym}: the market part could not be measured`, err.message)
        return null
    }
}
