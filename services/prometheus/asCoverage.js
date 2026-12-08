// HIS TRADE WHERE COVERAGE WAS READ (docs/design/prometheus-company-layer.md §9.6; Roy, 2026-12-04: "Go"). Since
// 2026-12-05 (§11: the old coverage ended) his trades ARE the house's coverage: the Book (houseBook: the Swing / Long term
// lists, Covered), the trader (mentorReads, bookSeed) and the watchlist read them through this one adapter — so their rows, prices, marks, timing reads
// and hand-offs stay as they are. Pure.
//
//   a horizon ending within SWING_MONTHS of the day he set it is the SWING book's, a later one the LONG TERM book's;
//   one row a name a book: the first horizon in that book that is not a HOLD, else its first;
//   the row reads like a coverage: rating = the horizon's band, target = its PT on its day, thesis = his story, what
//   breaks it = its `breaks`, set_at = when he last modelled it (a light update moves the PT, not the day it was set).

import { monthsTo } from './pricing.js'
import { VERDICT_OF } from './model.js'
import { tradeOdds } from './view.js'

/** A horizon ending within this many months of the day he set it is a swing. */
export const SWING_MONTHS = 6.5
/** The target horizons each book takes (coverage.service VIEW_HORIZONS) — the nearest is the row's label. */
const LABELS = Object.freeze({ swing: [3, 6], long_term: [12, 18, 24] })

const dayOf = (iso) => String(iso ?? '').slice(0, 10)
const setOf = (t) => t.modeled_at ?? t.made_at

/** The book a horizon of `trade` sits in. Pure. */
export function bookOfHorizon(trade, h) {
    return monthsTo(dayOf(setOf(trade)), h.ends_on) <= SWING_MONTHS ? 'swing' : 'long_term'
}

/** The coverage-style horizon label ('3m' … '24m') nearest a horizon's length, inside its book. Pure. */
export function horizonLabel(trade, h, book = bookOfHorizon(trade, h)) {
    const m = monthsTo(dayOf(setOf(trade)), h.ends_on)
    return `${LABELS[book].reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a))}m`
}

/** The horizon a trade shows on `book` (the first not a HOLD, else the first), or null. Pure. */
export function horizonOn(trade, book) {
    const in_ = (trade?.horizons ?? []).filter(h => bookOfHorizon(trade, h) === book)
    return in_.find(h => VERDICT_OF[h.band] !== 'hold') ?? in_[0] ?? null
}

/** One horizon as a coverage document (the fields houseBook, bookTiming and mentorReads read). Pure. */
export function coverageOfHorizon(trade, h, book = bookOfHorizon(trade, h)) {
    return {
        symbol: trade.symbol, book, sector: null, industry: null,
        rating: h.band ?? 'hold', status: 'active', conviction: h.conviction ? { level: h.conviction } : null,
        // The trade's odds on this horizon (its scenarios on its side) — the company tables' trade cell (Roy, 2026-12-08).
        odds: tradeOdds(h),
        price_target: { value: h.pt ?? null, horizon: horizonLabel(trade, h, book), set_at: setOf(trade), target_date: h.ends_on },
        thesis: trade.story ?? trade.why ?? null, kill_criteria: h.breaks ? [h.breaks] : [],
        created_at: setOf(trade), source: 'prometheus', trade_id: trade.id, illiquid: trade.illiquid === true, why: trade.why ?? null,
    }
}

/** Every live trade as the Book's coverage rows: one a name a book. Pure. */
export function tradeCoverages(trades = []) {
    const out = []
    for (const t of trades) {
        for (const book of ['swing', 'long_term']) {
            const h = horizonOn(t, book)
            if (h) out.push(coverageOfHorizon(t, h, book))
        }
    }
    return out
}

/**
 * The trade as ONE coverage for a reader that wants one per name (Mentor's deciding read, get-by-symbol): the first
 * horizon not a HOLD, else the first. → a coverage, or null (no trade, no horizon). Pure.
 */
export function coverageOfTrade(trade) {
    const h = _mainHorizon(trade)
    return h ? coverageOfHorizon(trade, h) : null
}

const _mainHorizon = (trade) => { const hs = trade?.horizons ?? []; return hs.find(x => VERDICT_OF[x.band] !== 'hold') ?? hs[0] ?? null }

/**
 * The trade as the PORTFOLIO MANAGER's coverage row (prometheus-company-layer.md §11 step 3; Roy, 2026-12-05): its main
 * horizon (coverageOfTrade) with what his weighting reads —
 *   conviction.score  the summed odds of his UP scenarios on that horizon (0–1, measured, never the manager's guess);
 *                     the level beside it is his;
 *   gap               his target against the Street's consensus (the run's own read, `input.street`): pct and the PT.
 * No `schools`: the manager judges the mandate's school himself from the fundamentals (Roy, 2026-12-05). → a row, or
 * null. Pure.
 */
export function atlasCoverage(trade) {
    const h = _mainHorizon(trade)
    if (!h) return null
    const c = coverageOfHorizon(trade, h)
    const ups = (h.scenarios ?? []).filter(s => s?.direction === 'up' && Number.isFinite(s.p))
    const score = (h.scenarios ?? []).length ? Math.round(Math.min(1, ups.reduce((a, s) => a + s.p, 0)) * 100) / 100 : null
    const street = Number(trade.input?.street?.consensus)
    const gap = Number.isFinite(street) && street > 0 && Number.isFinite(h.pt) ? { pct: Math.round((h.pt / street - 1) * 1000) / 10, consensus_pt: street } : null
    return { ...c, id: trade.id, conviction: { level: h.conviction ?? null, score }, ...(gap ? { gap } : {}) }
}
