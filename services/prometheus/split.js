// HIS TRADES THROUGH A STOCK SPLIT (docs/design/prometheus-company-layer.md §11 step 5; Roy, 2026-12-05: "go 5"). The old
// coverage monitor restated coverage (coverage.service applySplit) and its scorecard; the split sweep restates every
// position (tradeSplit). Nothing restated his trades — an 8-for-1 left a BUY's $440 scenario over a $55 price, and the
// next light update would call it a STRONG BUY, the review a price far under its target.
//
//   the live trade   a NEW TRADE STATE (his store never rewrites one): `trigger: split`, model `code`, revising the live
//                    one — every per-share number ÷ the ratio (input.price, the Street's targets, each scenario's price
//                    and forward metric, each horizon's PT and band, a reprice's price), `split_through` the split's day.
//                    Verdicts, bands, odds, σ and implied moves are in percent: they do not move. His modelled day
//                    (`modeled_at`) stays — he set those horizons; code only restated them.
//   a re-model       the name goes in his queue: his story and his questions still speak in pre-split dollars.
//   the grades       his earlier trade states keep their numbers (they are what he said), each marked with the split
//                    (`splits: [{ date, ratio }]`) — the grades read the price history split-adjusted, so a horizon's PT
//                    is graded ÷ the splits after it was made (splitFactor).
//
// Once per split: `split_through` on the live trade (the store's stale guard refuses a second save that races it), the
// mark guarded by its date. Applies only to a trade whose numbers were set BEFORE the split's day (ET midnight).

import { perShare, splitEffect } from '../corporateActions.service.js'
import { splitDayMs } from '../tradeSplit.service.js'
import { newTradeId } from './model.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusSplit]'

const _ps = (v, ratio) => (v == null ? v : perShare(v, ratio))

/** Do this trade's numbers predate the split (and is it not through it already)? Pure. */
export function needsSplit(trade, split) {
    if (!trade || !(split?.ratio > 0) || !split?.date) return false
    if ((trade.split_through ?? '') >= split.date) return false
    const set = Date.parse(trade.modeled_at ?? trade.made_at ?? '')
    return Number.isFinite(set) && set < splitDayMs(split.date)
}

/**
 * One scenario through a split. Pure. Its forward metric moves only when it is PER SHARE — earnings on a P/E; revenue and
 * EBITDA (ev_sales / ev_ebitda, pricing.FWD_FIELD) are the company's totals, which a split leaves alone (CR 2026-12-05).
 */
function _scenario(s, ratio) {
    const perShareMetric = (s.method ?? 'pe') === 'pe'
    return {
        ...s,
        price: _ps(s.price, ratio),
        ...(perShareMetric ? { forward_metric: _ps(s.forward_metric, ratio) } : {}),
        ...(s.valued && perShareMetric ? { valued: { ...s.valued, forward_metric: _ps(s.valued.forward_metric, ratio) } } : {}),
    }
}

/** A horizon priced on the worlds (worlds.js) through a split: today's price and a per-share EPS ÷ the ratio (the multiple holds). */
function _worlds(w, ratio) {
    const perShare = (w.base?.method ?? 'pe') === 'pe'
    return { ...w, price: _ps(w.price, ratio), base: { ...w.base, ...(perShare ? { eps: _ps(w.base.eps, ratio) } : {}), bridge: w.base?.bridge?.shares ? { ...w.base.bridge, shares: w.base.bridge.shares * ratio } : w.base?.bridge ?? null } }
}

/** An effect through a split: a price it sets, or a per-share EPS it sets, ÷ the ratio; a % or a multiple holds. */
function _effect(e, method, ratio) {
    if (e.mode !== 'sets' || (e.on !== 'price' && !(e.on === 'eps' && method === 'pe'))) return e
    return { ...e, to: _ps(e.to, ratio) }
}

/** The live trade through a split → the new trade state to save, or null when it does not apply. `now` ISO. Pure. */
export function splitTrade(trade, split, now) {
    if (!needsSplit(trade, split)) return null
    const r = split.ratio
    const st = trade.input?.street
    const words = `${split.numerator ?? '?'}-for-${split.denominator ?? '?'}`
    return {
        ...trade, id: newTradeId(), made_at: now, modeled_at: trade.modeled_at ?? trade.made_at, model: 'code', prev: trade.id,
        status: 'live', superseded_at: null, split_through: split.date,
        trigger: { kind: 'split', detail: `${words} split on ${split.date}: every per-share number ÷ ${Math.round(r * 1000) / 1000}` },
        input: {
            ...trade.input,
            price: _ps(trade.input?.price, r),
            ...(st ? { street: { ...st, consensus: _ps(st.consensus, r), high: _ps(st.high, r), low: _ps(st.low, r), median: _ps(st.median, r) } } : {}),
        },
        // A light reprice saved after the split day read a post-split price already: not divided again (CR 2026-12-05;
        // its verdict, if the odds moved it in that hour, is set right by the re-model queued below).
        ...(trade.repriced ? { repriced: { ...trade.repriced, price: Date.parse(trade.repriced.at ?? '') >= splitDayMs(split.date) ? trade.repriced.price : _ps(trade.repriced.price, r) } } : {}),
        horizons: (trade.horizons ?? []).map(h => ({
            ...h, pt: _ps(h.pt, r), pt_low: _ps(h.pt_low, r), pt_high: _ps(h.pt_high, r),
            scenarios: (h.scenarios ?? []).map(s => _scenario(s, r)),
            ...(h.worlds ? { worlds: _worlds(h.worlds, r) } : {}),
            ...(h.effects ? { effects: h.effects.map(e => _effect(e, h.method ?? 'pe', r)) } : {}),
        })),
    }
}

/** The ÷ a trade state's per-share numbers take to be read in today's shares: the product of the splits marked on it. Pure. */
export function splitFactor(trade) {
    return (trade?.splits ?? []).reduce((f, s) => (s?.ratio > 0 ? f * s.ratio : f), 1)
}

const _deps = {
    live: async (s) => (await import('./store.js')).liveTrade(s),
    save: async (t) => (await import('./store.js')).saveTrade(t),
    mark: async (symbol, split, beforeIso) => {
        const { situationWriteDb } = await import('../house/sourceDb.js')
        const { COLLECTION } = await import('./store.js')
        const db = await situationWriteDb()
        const res = await db.collection(COLLECTION).updateMany(
            { symbol, made_at: { $lt: beforeIso }, 'splits.date': { $ne: split.date } },
            { $push: { splits: { date: split.date, ratio: split.ratio } } })
        return res.modifiedCount ?? 0
    },
    queue: async (s, context) => (await import('./layer.js')).queueName(s, context),
    now: () => new Date(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * Every split among `splits` on a name he has a live trade on → restated, his earlier states marked, the name queued.
 * → `[{ symbol, date, restated, marked, queued }]`. Never throws: one name's failure is logged and the rest go on.
 */
export async function restateHisTrades(splits, deps = _deps) {
    const out = []
    for (const split of splits ?? []) {
        const symbol = String(split?.symbol ?? '').toUpperCase()
        if (!symbol || !(split?.ratio > 0)) continue
        try {
            const t = await deps.live(symbol)
            if (!t) continue
            const beforeIso = new Date(splitDayMs(split.date)).toISOString()
            const next = splitTrade(t, split, deps.now().toISOString())
            let restated = false, queued = false
            if (next) {
                const res = await deps.save(next)
                restated = res?.ok === true
                if (!restated) logger.warn(LOG, `${symbol}: the restated trade was not saved`, { reason: res?.reason ?? null })
            }
            const marked = await deps.mark(symbol, split, beforeIso)
            if (restated) {
                const eff = splitEffect(split.ratio)
                const q = await Promise.resolve(deps.queue(symbol, `${symbol} split ${split.numerator}-for-${split.denominator} on ${split.date}${eff ? ` (${eff})` : ''}: your numbers were restated per share by code; your story and questions still speak in pre-split dollars — look again.`)).catch(() => null)
                queued = q?.ok === true
            }
            if (restated || marked) {
                logger.info(LOG, `${symbol} ${split.numerator}-for-${split.denominator} (${split.date})`, { restated, marked, queued })
                out.push({ symbol, date: split.date, restated, marked, queued })
            }
        } catch (err) {
            logger.warn(LOG, `${symbol}: split restate failed (next sweep tries again)`, err.message)
        }
    }
    return out
}
