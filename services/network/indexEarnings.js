// AN INDEX'S FORWARD EARNINGS (Roy, 2026-12-14: "approximate from our own data and note for the future — when we make
// money we will have the full FMP plan"). FMP's member lists and fund holdings are not on our plan, and an index fund has
// no EPS of its own there, so:
//
//   members   each index's rule (kinds.INDICES `members`) over FMP's screener of US common stocks, by market cap — the S&P
//             500 the largest 500, the Nasdaq-100 the largest 100 on Nasdaq outside finance (its foreign members missed),
//             the Russell 2000 ranks 1,001 to 3,000, the Dow its 30 by name, weighted by price
//   earnings  each member's next twelve months from the engine's analyst estimate snapshots (signal_estimate_snapshots:
//             the two fiscal years around today, blended by the time left in the first)
//   the fund  its forward EPS = its price × the index's forward earnings yield: Σ earnings ÷ Σ market cap over the members
//             covered (weighted by size), or Σ EPS ÷ Σ price (the Dow, weighted by price)
//
// Prometheus prices an index's scenarios on it as he prices a company's: a P/E × forward EPS (pricing.valuationBase).
// `coverage` the members' share (by weight) whose estimates were read. Cached for CACHE_MS. Never throws.

import { INDICES, indexOfSymbol } from './kinds.js'
import { screenUniverseRaw } from '../../providers/fmp.provider.js'
import { getEngineDb } from '../engineDb.js'
import { logger } from '../logger.service.js'

const LOG = '[network.indexEarnings]'
/** How long one read of the members and their estimates is used. */
export const CACHE_MS = 12 * 3600 * 1000
/** Under this share of its members covered (by weight), an index has no forward EPS. */
export const MIN_COVERAGE = 0.8
const DAY_MS = 86_400_000

const _deps = {
    screen: () => screenUniverseRaw({ priceMoreThan: 1, volumeMoreThan: 10_000, limit: 10_000 }),
    snapshots: async () => (await (await getEngineDb()).collection('signal_estimate_snapshots')
        .aggregate([{ $sort: { asof: -1 } }, { $group: { _id: '$symbol', years: { $first: '$years' }, asof: { $first: '$asof' } } }]).toArray()),
    now: () => Date.now(),
}
let _cache = null
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d); _cache = null }

/** The index's members from the screener's rows (`rows` US common stocks) → `[{ symbol, cap, price }]`. Pure. */
export function membersOf(rule, rows) {
    const all = (rows ?? []).filter(r => r?.symbol && r.marketCap > 0).sort((a, b) => b.marketCap - a.marketCap)
    const pick = rule.rule === 'list' ? all.filter(r => rule.symbols.includes(r.symbol))
        : rule.rule === 'rank' ? all.slice(rule.from, rule.to)
            : all.filter(r => (!rule.exchange || (r.exchangeShortName ?? r.exchange) === rule.exchange) && !(rule.without ?? []).includes(r.sector)).slice(0, rule.n)
    return pick.map(r => ({ symbol: r.symbol, cap: r.marketCap, price: r.price ?? null }))
}

/**
 * The next twelve months of an estimate snapshot's `years` as of `today` → `{ ni, eps }` (each null when not read): the
 * first fiscal year ending after today and the one after, blended by the share of the first still ahead. Pure.
 */
export function ntmOf(years, today) {
    const ys = (years ?? []).filter(y => y.fy_end > today).sort((a, b) => a.fy_end.localeCompare(b.fy_end))
    if (!ys.length) return { ni: null, eps: null }
    const f = Math.min(1, Math.max(0, (Date.parse(`${ys[0].fy_end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / (365 * DAY_MS)))
    const blend = (k) => (typeof ys[0][k] !== 'number' ? null : typeof ys[1]?.[k] === 'number' ? ys[0][k] * f + ys[1][k] * (1 - f) : ys[0][k])
    return { ni: blend('net_income_avg'), eps: blend('eps_avg') }
}

/**
 * An index's forward earnings yield from its members → `{ yield, coverage, members }`: weighted by size Σ ni ÷ Σ cap, by
 * price Σ eps ÷ Σ price, over the members whose estimates were read; `coverage` their share of the whole weight. Pure.
 */
export function earningsYield(members, ntm, { weight = 'cap' } = {}) {
    let all = 0, wt = 0, earned = 0
    for (const m of members) {
        const w = weight === 'price' ? m.price : m.cap
        if (!(w > 0)) continue
        all += w
        const e = ntm.get(m.symbol)?.[weight === 'price' ? 'eps' : 'ni']
        if (typeof e !== 'number') continue
        wt += w; earned += e
    }
    return { yield: wt > 0 ? earned / wt : null, coverage: all > 0 ? wt / all : 0, members: members.length }
}

/** Every index's earnings → Map(code → { yield, coverage, members, as_of }), read once per CACHE_MS. */
async function readAll() {
    if (_cache && _deps.now() - _cache.at < CACHE_MS) return _cache.value
    const today = new Date(_deps.now()).toISOString().slice(0, 10)
    const [rows, snaps] = await Promise.all([_deps.screen(), _deps.snapshots()])
    const ntm = new Map(snaps.map(s => [s._id, ntmOf(s.years, today)]))
    const value = new Map(INDICES.map(i => [i.code, { ...earningsYield(membersOf(i.members, rows), ntm, { weight: i.members.weight ?? 'cap' }), as_of: today }]))
    _cache = { at: _deps.now(), value }
    return value
}

/**
 * An index fund's FORWARD EPS at `price` (`symbol` SPY, QQQ, IWM or DIA) → `{ eps, pe, coverage, members, as_of }`, or null:
 * not an index, the members not read, or under MIN_COVERAGE of them covered. Never throws.
 */
export async function indexForward(symbol, price) {
    const ix = indexOfSymbol(symbol)
    if (!ix || !(price > 0)) return null
    try {
        const e = (await readAll()).get(ix.code)
        if (!e || !(e.yield > 0) || e.coverage < MIN_COVERAGE) return null
        return { eps: Math.round(price * e.yield * 100) / 100, pe: Math.round((1 / e.yield) * 10) / 10, coverage: Math.round(e.coverage * 1000) / 1000, members: e.members, as_of: e.as_of }
    } catch (err) {
        logger.warn(LOG, 'an index\'s earnings were not read', { symbol, error: err.message })
        return null
    }
}
