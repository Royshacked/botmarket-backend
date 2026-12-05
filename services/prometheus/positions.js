// POSITIONS READ HIS TRADES (docs/design/prometheus-company-layer.md §11 step 4; Roy, 2026-12-05: "portfolio — when
// building and revising — looks at the new coverage from now"; the stamp on his MAIN horizon, old stamps RE-STAMPED once).
//
//   the stamp       a position opened (a broker fill, a manual fill) freezes the house's target it was opened on:
//                   `research_basis = { source: 'prometheus', tradeId, coveragePt, band, ends_on, at }` — his trade's main
//                   horizon (asCoverage.coverageOfTrade, the row the portfolio manager built from). `coveragePt` keeps
//                   its name: the split restatement and the review read it. A name he does not cover is QUEUED to him
//                   (a user holding it is a user asking — it enters the network by his run), and the stamp is null.
//   the review      each held name against his live trade (reviewRows → computeReviewTriggers): his main horizon's
//                   target now, his verdict on it, the day it ends, against the stamp and what was paid. A HOLD is about
//                   the market, never "keep it": a holding flags only on a CHANGE of his view since the stamp (Roy,
//                   2026-12-05) — a BUY gone to HOLD is the edge gone; a HOLD held from the start is quiet.
//   the re-stamp    a position stamped on the OLD coverage (`coverageId`) is stamped once from his trade, the old stamp
//                   kept beside it (`research_basis_prev`) — so "target cut since entry" measures his moves, never the
//                   gap between two analysts (scripts/restamp-research-basis.mjs).

import { coverageOfTrade, coverageOfHorizon } from './asCoverage.js'
import { VERDICT_OF } from './model.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheus.positions]'
const _n = (x) => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null)

/** A ticker shaped like a listed company's (not a pair, an index, a coin). Pure. */
export const isStockSymbol = (s) => /^[A-Z]{1,5}([.-][A-Z])?$/.test(String(s ?? ''))

/**
 * Is `symbol` a company of his to cover → true / false. A stock-shaped ticker that is not a FUND (an ETF is a basket —
 * the listing's own flag, FMP). An unreadable listing is NOT queued (a held name stays uncovered till the next fill rather
 * than spending a run on a fund). The seed and a fill's stamp share it (CR 2026-12-05).
 */
export async function isCompanyToCover(symbol, deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!isStockSymbol(sym)) return false
    const f = await Promise.resolve().then(() => deps.listing(sym)).catch(() => null)
    return !!f && f.fund !== true
}

const _deps = {
    listing: async (s) => (await import('../../providers/fmp.provider.js')).getListingFacts(s),
    trade: async (s) => (await import('./store.js')).liveTrade(s),
    queue: async (s, context) => (await import('./layer.js')).queueName(s, context),
    now: () => new Date(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/** His trade → the stamp a position freezes (its band too: the baseline a change is read against), or null. Pure. */
export function basisOfTrade(trade, at) {
    const c = coverageOfTrade(trade)
    const pt = _n(c?.price_target?.value)
    if (!c || pt === null) return null
    return { source: 'prometheus', tradeId: trade.id, coveragePt: pt, band: c.rating ?? null, ends_on: c.price_target.target_date ?? null, at }
}

/** Is a stamp his (a re-stamp or a new one), not the old coverage's? Pure. */
export const isHisBasis = (b) => b?.source === 'prometheus'

/**
 * The stamp for a position opened now on `symbol` → his basis, or null. With no trade of his the name is queued to
 * him. Never throws (a failed read stamps nothing — the caller's placement is never held up by it).
 */
export async function captureResearchBasis({ symbol } = {}, deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return null
    try {
        const t = await deps.trade(sym)
        if (t) return basisOfTrade(t, deps.now().toISOString())
        if (!(await isCompanyToCover(sym, deps))) return null   // a fund, a pair, an index: not his
        const q = await Promise.resolve(deps.queue(sym, 'A user opened a position in this company: the house covers it from now.')).catch(() => null)
        if (!q?.ok) logger.warn(LOG, 'an uncovered holding was not queued', { symbol: sym, reason: q?.reason ?? null })
        return null
    } catch (err) {
        logger.warn(LOG, 'research basis not captured (the placement is unaffected)', { symbol: sym, error: err.message })
        return null
    }
}

/**
 * The review's row for one held name from his trade → `{ symbol, status, currentPt, basisPt, entryPrice, currentPrice,
 * endsOn }`, or null (no trade of his). `status`: 'sell' (his verdict on the main horizon is a sell), 'edge_gone' (a
 * BUY at the stamp, a HOLD now), 'ended' (the main horizon's day has passed), else 'active'. A steady HOLD is 'active'.
 * The stamp counts only when it is his (`basisPt` null, no 'edge_gone', for an old one not yet re-stamped). Pure.
 */
export function reviewRow(trade, holding, today) {
    // The horizon the position was STAMPED on, by its day (a horizon's key is its place, not its identity) — so a BUY that
    // went HOLD is read as that, though an earlier horizon became the main one; the main one when a re-model dropped it
    // (CR 2026-12-05).
    const b = isHisBasis(holding?.researchBasis) ? holding.researchBasis : null
    const stamped = b?.ends_on ? (trade?.horizons ?? []).find(h => h.ends_on === b.ends_on) : null
    const c = stamped ? coverageOfHorizon(trade, stamped) : coverageOfTrade(trade)
    if (!c) return null
    const endsOn = c.price_target?.target_date ?? null
    const his = isHisBasis(holding?.researchBasis)
    const now = VERDICT_OF[c.rating] ?? 'hold'
    const then = his ? VERDICT_OF[holding.researchBasis.band] ?? null : null
    const status = now === 'sell' ? 'sell'
        : then === 'buy' && now === 'hold' ? 'edge_gone'
        : endsOn && String(endsOn).slice(0, 10) < today ? 'ended'
        : 'active'
    return {
        symbol: trade.symbol, status, endsOn,
        currentPt: _n(c.price_target?.value),
        basisPt: his ? _n(holding.researchBasis.coveragePt) : null,
        basisBand: his ? holding.researchBasis.band ?? null : null, band: c.rating ?? null,
        direction: holding?.direction ?? null,
        entryPrice: _n(holding?.entryPrice),
        currentPrice: _n(holding?.currentPrice),
    }
}

/** Every held name's review row (`holdings`: symbol → the state's holding). Never throws: a failed read is no row. */
export async function reviewRows(holdings, deps = _deps) {
    const today = deps.now().toISOString().slice(0, 10)
    const rows = await Promise.all([...holdings].map(async ([sym, h]) => {
        const t = await Promise.resolve().then(() => deps.trade(sym)).catch(() => null)
        return t ? reviewRow(t, h, today) : null
    }))
    return rows.filter(Boolean)
}

/**
 * The RE-STAMP of one position (§11 step 4, Roy: "a") → the `$set` for it, or null (already his, or no trade to stamp
 * from). The old stamp rides beside it, untouched. Pure.
 */
export function restampOf(entity, trade, at) {
    if (isHisBasis(entity?.research_basis)) return null
    const basis = trade ? basisOfTrade(trade, at) : null
    if (!basis) return null
    return { research_basis: { ...basis, restamped: true }, ...(entity?.research_basis ? { research_basis_prev: entity.research_basis } : {}) }
}
