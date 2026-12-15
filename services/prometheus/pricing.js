// THE PRICE TARGET — from the valuation, moved by the odds (docs/design/prometheus-company-layer.md §5; build step 3).
//
//   scenario_i  = a path: the answers it needs + its multiple × its forward metric         (HIS — the judgment)
//   price_i     = the valuation of scenario_i                                              (code: valuation.engine)
//   odds_i      = his odds for the path, then MOVED by its answers' odds (the light update) (code)
//   PT(horizon) = Σ odds_i × price_i over the horizon's scenarios                          (code)
//   band        = PT ± the stock's σ over the horizon                                      (code)
//   verdict     = the PT's implied move against SPY, in the stock's σ (ratingBands.ratingBand; a low conviction is never "strong")
//
// A scenario names what it is priced on: its own multiple and / or forward metric; what it leaves out is TODAY'S — the
// forward metric the Street's next twelve months, the multiple the one the market pays today for it (so a scenario
// that gives only a forward metric is "the earnings move, the multiple holds", one that gives only a multiple is "a
// re-rating on today's earnings", and a `flat` one that gives neither is today's price — the rest of the world).
//
// THE LIGHT UPDATE (§7.1): a scenario keeps the joint chance its answers had when it was priced (`joint`). When the
// network re-odds them, its odds are scaled by joint_now / joint_then; the `flat` scenarios take up the rest (or, with
// none, all are renormalised) — and the PT, the band and the verdict are recomputed, no model call. His own odds stay
// beside (`p_his`).
//
// Everything here is pure but valuationBase (the I/O that reads today's forward metrics and the equity bridge).

import { computeValuation } from '../valuation.engine.js'
import { ratingBand, stickyBand, SIGMA_MARGIN } from '../ratingBands.js'
import { getAnalystEstimates, getFinancialSnapshot } from '../../providers/fmp.provider.js'
import { checkDraft, checkTrade, VERDICT_OF, newTradeId } from './model.js'
import { chances } from './view.js'
import { indexForward } from '../network/indexEarnings.js'
import { indexOfSymbol } from '../network/kinds.js'
import { planFor, priceWorlds, effectIds, sizeCheck } from './worlds.js'
/** A path side counts at 60% (absolute-odds.md §6) — his own rule, kept here since the old network's constant goes at the switch. */
export const CALL_AT = 0.6

/** The mean absolute move of a normal, per σ (√(2/π)): the S&P's typical move over a window. */
export const TYPICAL_MOVE = Math.sqrt(2 / Math.PI)

/**
 * The network's S&P for a horizon of `months` (`market`: state.network.market — its chances near / far and SPY's σ) →
 * `{ p_win, p_lose, exp }`, or null without a read. Near up to 6 months, else far. `exp` THE S&P'S EXPECTED PRICE MOVE
 * over the window, a fraction (Roy, 2026-12-09: "vs SPY's expected price rise, not odds"): (its chance to rise − its
 * chance to fall) × its typical move (TYPICAL_MOVE × SPY's σ over the window) — the direction from the network's
 * questions, only the size from SPY's own bars (no assumed drift); null without SPY's σ. Pure.
 */
export function marketWindow(market, months) {
    // AN INDEX IS JUDGED AGAINST ITSELF (Roy, 2026-12-14: "compare them to themselves"): no S&P bar — a BUY needs its own
    // paths up at 60%+, likelier than down, and an expected return above zero.
    if (market?.self) return { p_win: null, p_lose: null, exp: 0 }
    const w = (months <= 6 ? market?.near : market?.far) ?? null
    if (!w) return null
    const sig = horizonSigma(market?.sigma, months)
    return { ...w, exp: sig ? (w.p_win - w.p_lose) * TYPICAL_MOVE * sig : null }
}

/**
 * THE HOUSE'S RULE FOR A BUY / SELL (absolute-odds.md §6) → 'buy' | 'sell' | null. A BUY: his paths UP at CALL_AT (60%)
 * or more and likelier than his paths down (Roy, 2026-12-08), and his EXPECTED RETURN (the PT, Σ odds × price, over
 * today's price) above THE S&P'S EXPECTED MOVE in the window (Roy, 2026-12-09: "vs SPY price expected rise and not
 * odds" — the odds test, 10 points over the S&P's chance to rise, left 2 BUYs of 70 when the network read the S&P 79%
 * likely up); a SELL the mirror: down at 60%+, likelier than up, and its expected return below the S&P's. No market
 * read or no S&P size (`mw.exp` null): no BUY or SELL. Pure.
 */
export function houseSide({ pt, price, rise, fall, mw }) {
    if (!Number.isFinite(mw?.exp) || !(price > 0)) return null
    const ret = pt / price - 1
    if (ret > 0 && rise >= CALL_AT && rise > fall && ret > mw.exp) return 'buy'
    if (ret < 0 && fall >= CALL_AT && fall > rise && ret < mw.exp) return 'sell'
    return null
}

/** The forward-metric field per method (on a next-twelve-months row). */
export const FWD_FIELD = Object.freeze({ pe: 'eps', ev_sales: 'revenue', ev_ebitda: 'ebitda' })
const DAY_MS = 86_400_000
const DAYS_PER_MONTH = 365.25 / 12
/** The band's low end is never under this share of the PT (a σ of 100% over two years is not a price of zero). */
export const BAND_FLOOR = 0.05
const r2 = (x) => Math.round(x * 100) / 100
const r3 = (x) => Math.round(x * 1000) / 1000
const r4 = (x) => Math.round(x * 10000) / 10000
const ok = (value) => ({ ok: true, value })
const bad = (reason) => ({ ok: false, reason })

/** Months from `today` to `ends_on` (YYYY-MM-DD), fractional. Pure. */
export function monthsTo(today, ends_on) {
    return (Date.parse(`${ends_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS / DAYS_PER_MONTH
}

/**
 * The stock's σ over `months`, as a fraction → the swing scale's (a month) × √months, else the long scale's (a quarter)
 * × √(months / 3), else the day's × √(21 × months); null with none. `sigma` is state.sigmaOf's. Pure.
 */
export function horizonSigma(sigma, months) {
    if (!(months > 0)) return null
    if (sigma?.swing > 0) return sigma.swing * Math.sqrt(months)
    if (sigma?.long > 0) return sigma.long * Math.sqrt(months / 3)
    if (sigma?.day > 0) return sigma.day * Math.sqrt(21 * months)
    return null
}

/**
 * The multiple the market pays TODAY on a method's forward metric → a positive number or null: price ÷ EPS (pe), or
 * (price × shares + net debt) ÷ the metric (ev_*). `base` is valuationBase's. Pure.
 */
export function marketMultiple(method, base) {
    const fwd = base?.fwd?.[method]
    if (!(fwd > 0) || !(base?.price > 0)) return null
    if (method === 'pe') return base.price / fwd
    if (!(base.shares > 0)) return null
    const ev = base.price * base.shares + (base.net_debt ?? 0)
    return ev > 0 ? ev / fwd : null
}

/**
 * An ENTERPRISE multiple's leverage on the share price: EV ÷ equity at today's price — a 10% change in the multiple moves the
 * share price by this × 10%. Over LEVER_MAX an EV method is refused (ABR, 2026-12-08: a mortgage REIT whose net debt is
 * dozens of times its market value priced at $0.58 on 33.9× sales and $19.24 on 40×; its "down" path landed at 5× today's
 * price). → the leverage, or null when it cannot be read. Pure.
 */
export const LEVER_MAX = 4
export function evLeverage(base) {
    const cap = base?.price > 0 && base?.shares > 0 ? base.price * base.shares : null
    if (!cap || typeof base.net_debt !== 'number') return null
    return (cap + base.net_debt) / cap
}
const leveredWords = (lev) => `its net debt is so large against its market value that an enterprise multiple moves the share price about ${Math.round(lev)}× as much (a lender, a mortgage REIT, a heavily indebted firm) — value it on pe with the EPS you expect on this path`

/**
 * Price ONE scenario → `{ ok, value: { price, valued: { multiple, forward_metric } | null } }` or `{ ok: false, reason }`
 * (said to him, to fix). His multiple and forward metric, today's for what he leaves out (above); a `flat` scenario that
 * names neither is today's price. The arithmetic is valuation.engine's (one source of "our number"). Pure.
 */
export function priceScenario(s, base, where = `scenario "${s?.key}"`) {
    const method = s.method ?? 'pe'
    if (s.direction === 'flat' && s.multiple == null && s.forward_metric == null) {
        if (!(base?.price > 0)) return bad(`${where}: no price today to hold it at`)
        return ok({ price: r2(base.price), valued: null })
    }
    const lev = evLeverage(base)
    const levered = lev != null && lev > LEVER_MAX
    if (method !== 'pe' && levered) return bad(`${where}: not on ${method} — ${leveredWords(lev)}`)
    const fwd = s.forward_metric ?? base?.fwd?.[method] ?? null
    if (!(fwd > 0)) {
        // Never "value it on ev_sales" for a levered name: that advice is what sent ABR there.
        return bad(`${where}: ${s.forward_metric != null ? 'a forward metric of zero or less' : `no forward ${FWD_FIELD[method]} from the Street`} cannot be multiplied on ${method} — give a positive forward_metric${levered || method !== 'pe' ? ' (the EPS you expect on this path)' : ', or value it on ev_sales'}`)
    }
    // Today's multiple is read on the STREET's metric only: on his own it would price back at today's price, whatever he wrote.
    const multiple = s.multiple ?? marketMultiple(method, base)
    if (!(multiple > 0)) return bad(`${where}: no multiple — give one (today's cannot be read on ${method}${base?.fwd?.[method] > 0 ? '' : ': the Street has no forward number for it'})`)
    if (method !== 'pe' && !(base?.shares > 0)) return bad(`${where}: ${method} needs the share count, and none could be read — value it on pe`)
    const v = computeValuation({ method, multiple, forward_metric: fwd, shares_out: base?.shares, net_debt: base?.net_debt ?? 0 })
    const price = v.ok ? v.pt.base : null
    if (!(price > 0)) return bad(`${where}: it prices at ${price == null ? 'nothing' : price} a share (the debt is larger than the value) — check the multiple and the metric`)
    return ok({ price: r2(price), valued: { multiple: r3(multiple), forward_metric: fwd } })
}

/** The joint chance of a scenario's answers (independent) → a probability, or null when it has none or one is unknown. Pure. */
export function jointOdds(answers, oddsOf) {
    if (!answers?.length) return null
    let j = 1
    for (const a of answers) {
        const p = oddsOf(a.node_id, a.option)
        if (typeof p !== 'number' || !Number.isFinite(p)) return null
        j *= p
    }
    return j
}

/**
 * The scenarios' odds MOVED by their answers' (the light update) → the new `p` per scenario, summing to 1. A scenario
 * with a joint then > 0 and now known is scaled by now / then; `flat` scenarios take up what is left in proportion to
 * their odds (equally when all are 0); with no flat scenario, or the moved ones past 1, all are renormalised. Pure.
 */
export function movedOdds(scenarios, oddsOf) {
    const moved = scenarios.map(s => {
        if (s.direction === 'flat' || !(s.joint > 0)) return null
        const now = jointOdds(s.answers, oddsOf)
        return now == null ? null : Math.min(1, s.p * (now / s.joint))
    })
    const out = scenarios.map((s, i) => (moved[i] != null ? moved[i] : s.direction === 'flat' ? null : s.p))
    const fixed = out.reduce((t, p) => t + (p ?? 0), 0)
    const flats = scenarios.map((s, i) => (out[i] == null ? i : -1)).filter(i => i >= 0)
    if (flats.length && fixed <= 1) {
        const rest = 1 - fixed, weight = flats.reduce((t, i) => t + scenarios[i].p, 0)
        for (const i of flats) out[i] = weight > 0 ? rest * (scenarios[i].p / weight) : rest / flats.length
        return out.map(r4)
    }
    for (const i of flats) out[i] = scenarios[i].p
    const sum = out.reduce((t, p) => t + p, 0)
    return out.map(p => r4(sum > 0 ? p / sum : 1 / out.length))
}

/**
 * The horizon's numbers from its priced scenarios → `{ pt, pt_low, pt_high, sigma_pct, implied_pct, band, verdict }`.
 * `price` today's; `months` the horizon's length; `sigma` state.sigmaOf's. `prevBand` (a light update): the band held
 * while the excess is still near it (ratingBands.stickyBand) — σ and the price move every day, a verdict should not
 * flip on an edge. Pure.
 */
export function horizonNumbers(scenarios, { price, months, sigma, conviction, prevBand = null, market = null }) {
    const pt = r2(scenarios.reduce((t, s) => t + s.p * s.price, 0))
    const sig = horizonSigma(sigma, months)
    const sigma_pct = sig ? Math.round(sig * 1000) / 10 : null
    const pt_low = sig ? r2(pt * Math.max(BAND_FLOOR, 1 - sig)) : pt
    const pt_high = sig ? r2(pt * (1 + sig)) : pt
    const b = stickyBand(ratingBand({ target: pt, price, sigma_pct, conviction, months }), prevBand, { conviction })
    // AGAINST THE COMPANY'S OWN PRICE TOO (Roy, 2026-12-04, on the sample's COST: a SELL on a +1.3% target): the band is
    // judged against SPY, and a BUY must also see the stock RISE (PT above today's price), a SELL see it FALL — else HOLD.
    // AND ON ITS OWN ODDS (Roy, 2026-12-08, on QUBT: a BUY whose paths fall 40% and rise 25% — the average was carried by one
    // large up path): a BUY needs the paths up likelier than the paths down, a SELL the paths down likelier — else HOLD.
    // SINCE 2026-12-08 the verdict is THE HOUSE'S RULE on his odds (houseSide: the company itself, the network's S&P, the
    // 60% floor) — no fixed S&P return decides it; the σ band (ratingBand) says only whether it is STRONG.
    const { rise, fall } = chances(scenarios)
    const side = houseSide({ pt, price, rise, fall, mw: marketWindow(market, months) })
    const band = side === 'buy' ? (b?.rating === 'strong_buy' ? 'strong_buy' : 'buy') : side === 'sell' ? (b?.rating === 'strong_sell' ? 'strong_sell' : 'sell') : 'hold'
    return { pt, pt_low, pt_high, sigma_pct, implied_pct: b?.implied_pct ?? 0, band, verdict: VERDICT_OF[band], rise, fall }
}

/**
 * THE HOUSE'S RULE on a stored trade (Roy, 2026-12-08; absolute-odds.md §6) → the new trade state to save, or null when
 * no verdict changes: each open horizon's verdict by houseSide on its stored PT and odds, today's `price` and the
 * network's S&P (`market`, state.network.market) — a BUY or SELL that fails it becomes a HOLD, a HOLD that passes becomes
 * one; a strong band kept only on the same side. Nothing else is re-priced. No `market`, no SPY σ on it or no `price`:
 * null (never judged blind). `now` ISO. Pure.
 */
export function ruleRevision(trade, now, { market = null, price = null } = {}) {
    // No S&P size (SPY's σ) is no read either: every horizon would fall to HOLD on a missing profile. An index is judged
    // against itself (marketWindow).
    if (!market || (!market.sigma && !market.self) || !(price > 0)) return null
    const today = String(now).slice(0, 10), changed = []
    const horizons = (trade.horizons ?? []).map(h => {
        if (h.quiet || h.ends_on <= today || !h.scenarios?.length || !Number.isFinite(h.pt)) return h
        const { rise, fall } = chances(h.scenarios)
        const mw = marketWindow(market, monthsTo(today, h.ends_on))
        const side = houseSide({ pt: h.pt, price, rise, fall, mw }) ?? 'hold'
        if (side === h.verdict) return h
        const pc = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`
        changed.push(`${h.ends_on}: ${h.verdict} → ${side} (up ${Math.round(rise * 100)}%, down ${Math.round(fall * 100)}%; expected ${pc(h.pt / price - 1)} vs the S&P's ${Number.isFinite(mw?.exp) ? pc(mw.exp) : 'n/a'})`)
        const band = side === 'hold' ? 'hold' : VERDICT_OF[h.band] === side ? h.band : side
        return { ...h, band, verdict: side }
    })
    if (!changed.length) return null
    return {
        ...trade, id: newTradeId(), made_at: now, modeled_at: trade.modeled_at ?? trade.made_at, model: 'code', prev: trade.id, status: 'live', superseded_at: null,
        trigger: { kind: 'rule_changed', detail: `a BUY needs its paths up at 60%+, likelier than down, and its expected return above the S&P's expected move; a SELL the mirror — ${changed.join('; ')}` },
        horizons, has_trade: horizons.some(h => h.verdict !== 'hold'),
    }
}

export { chances }

/** A scenario's price against its direction → the reason, else null. Pure. */
export function againstDirection(direction, scenarioPrice, price) {
    const say = (x) => `$${x >= 10 ? Math.round(x * 100) / 100 : Math.round(x * 10000) / 10000}`
    if (direction === 'up' && !(scenarioPrice > price)) return `a path UP prices at ${say(scenarioPrice)}, not above today's ${say(price)} — check its multiple and metric, or it is not a path up`
    if (direction === 'down' && !(scenarioPrice < price)) return `a path DOWN prices at ${say(scenarioPrice)}, not below today's ${say(price)} — check its multiple and metric, or it is not a path down`
    return null
}

/**
 * THE HORIZONS PRICED ON THE WORLDS (prometheus-world-pricing.md) → `{ ok, value: Map(key → { scenarios, worlds }) }` or a
 * refusal said to him. Every effect's answer must be one he can rest on (`oddsOf`), and each horizon needs an answer decided
 * by its end. One draw for all horizons: the network's now (`ctx.worlds.inputs`, company.worldInputs') and his questions
 * not yet written (`ctx.worlds.pending`). Each horizon's base is today's valuation on its method (priceScenario's arithmetic).
 * Each effect is sized against the network's reading of its answer for this name (`ctx.readings`, worlds.sizeCheck). Pure.
 */
export function worldsFor(horizons, ctx) {
    const keyed = horizons.map((h, i) => ({ ...h, key: `h${i + 1}` })).filter(h => !h.quiet && h.effects?.length)
    if (!keyed.length) return ok(new Map())
    for (const h of keyed) for (const e of h.effects) {
        if (typeof ctx.oddsOf(e.node_id, e.option) === 'number') continue
        const keys = ctx.answersOf?.(e.node_id) ?? null
        return bad(keys
            ? `horizon ${h.key.slice(1)} (${h.ends_on}): question ${e.node_id} has no answer "${e.option}" — its answers are ${keys.map(k => `"${k}"`).join(', ')}`
            : `horizon ${h.key.slice(1)} (${h.ends_on}): there is no live question ${e.node_id} — name one from the state or find_question (N1, N2, …), or write it first (write_question) and use the pq id it gives`)
    }
    const plan = planFor(ctx.worlds?.inputs, effectIds(keyed), ctx.worlds?.pending ?? [])
    const set = []
    for (const h of keyed) {
        const at = `horizon ${h.key.slice(1)} (${h.ends_on})`
        const missing = h.effects.find(e => !plan.byId.has(e.node_id))
        if (missing) return bad(`${at}: question ${missing.node_id} has no odds in the network yet — rest on one it prices, or write it (write_question)`)
        if (!h.effects.some(e => plan.byId.get(e.node_id).by <= h.ends_on)) return bad(`${at}: none of its answers is decided by ${h.ends_on} — end it later, name an answer decided by then, or make it quiet`)
        const b = baseOn(h.method, ctx.base, at)
        if (!b.ok) return b
        const sized = sizeCheck(h.effects, { readings: ctx.readings, base: b.value.base, sigmaH: horizonSigma(ctx.state?.sigma, monthsTo(ctx.today, h.ends_on)), name: ctx.name })
        if (sized.refusal) return bad(`${at}: ${sized.refusal}`)
        const months = monthsTo(ctx.today, h.ends_on)
        set.push({ ...h, base: b.value.base, value: b.value.value, margin: pathMargin(ctx.state?.sigma, months), drift: driftOf(ctx.state?.network?.market ?? null, months) })
    }
    return ok(priceWorlds(set, { plan, price: ctx.price }))
}

/** The stored world-priced horizons drawn again on the network's odds now → Map(key → { scenarios, worlds }) (the light update). Pure. */
export function repriceWorlds(horizons, { inputs, price, sigma, today, market = null }) {
    const plan = planFor(inputs, effectIds(horizons))
    const set = horizons.filter(h => h.effects.some(e => plan.byId.has(e.node_id))).map(h => {
        const b = h.worlds.base
        const months = monthsTo(today, h.ends_on)
        return { ...h, base: b, value: valueOn(b.method, b.bridge ?? {}), margin: pathMargin(sigma, months), drift: driftOf(market, months) }
    })
    return set.length ? priceWorlds(set, { plan, price }) : new Map()
}

/** A path's margin on a horizon, as a fraction of today's price: SIGMA_MARGIN × the stock's σ over it (null: worlds.js's default). Pure. */
export const pathMargin = (sigma, months) => { const sg = horizonSigma(sigma, months); return sg ? SIGMA_MARGIN * sg : null }

/** The price of `multiple` × `metric` on a method — the valuation engine's arithmetic; `bridge` { shares, net_debt } for an EV method. Pure. */
export function valueOn(method, bridge) {
    return (multiple, metric) => {
        if (!(multiple > 0) || !(metric > 0)) return null
        const v = computeValuation({ method, multiple, forward_metric: metric, shares_out: bridge.shares, net_debt: bridge.net_debt ?? 0 })
        return v.ok && v.pt.base > 0 ? v.pt.base : null
    }
}

/** Today's base on a method → `{ base: { method, eps, multiple }, value }`, refused as priceScenario refuses (no metric, a levered EV). Pure. */
/**
 * THE NORMAL PATH IS THE MARKET'S (Roy, 2026-12-14): with no surprise a stock moves with the market as the network reads it
 * — the S&P's expected move over the window (marketWindow), not its earnings growth (today's price already pays for that:
 * the Street's growth at today's multiple sent SPCX +146%) and not a fixed rate (8% a year beat the S&P bar on its own and
 * made every quiet name a BUY). A world's value at a horizon's end is today's moved by the answers that land, × this; its
 * paths count up / down against the same path (worlds.summary), so a BUY is the news expected to beat the market. A price
 * SET outright (a deal's) is not moved. No market read: 1. An index fund (judged against itself): 1. Pure.
 */
export function driftOf(market, months) {
    const exp = marketWindow(market, months)?.exp
    return Number.isFinite(exp) ? Math.round((1 + exp) * 10000) / 10000 : 1
}

function baseOn(method = 'pe', base, at) {
    const probe = priceScenario({ key: 'base', direction: 'up', method }, base, `${at}`)
    if (!probe.ok) return probe
    const eps = base.fwd[method], multiple = marketMultiple(method, base)
    if (!(eps > 0) || !(multiple > 0)) return bad(`${at}: no forward ${method === 'pe' ? 'EPS' : 'metric'} and multiple to move — value it on another method`)
    const bridge = { shares: base.shares ?? null, net_debt: base.net_debt ?? 0 }
    return ok({ base: { method, eps, multiple, bridge }, value: valueOn(method, bridge) })
}

/**
 * HIS DRAFT completed by code → `{ ok: true, value: trade }` (checked by model.checkTrade) or `{ ok: false, reason }`
 * said back to him. Every scenario priced; every answer's odds read (`oddsOf(node_id, option)` → the network's
 * chance, or null when the question is unknown — refused: a scenario rests on questions the network asks, or on his own
 * written first); each horizon's PT, band and verdict; `has_trade`.
 *   ctx: { symbol, today, made_at, model, trigger: { kind, detail }, prev, state (companyState's), base (valuationBase's), oddsOf, id? }
 * Pure.
 */
export function completeTrade(draft, ctx) {
    const d = checkDraft(draft, { today: ctx.today })
    if (!d.ok) return d
    const price = ctx.base?.price ?? ctx.state?.price
    if (!(price > 0)) return bad('no price today: nothing can be priced')
    const w = worldsFor(d.value.horizons, { ...ctx, price })
    if (!w.ok) return w
    const horizons = []
    for (const [i, h] of d.value.horizons.entries()) {
        const key = `h${i + 1}`, at = `horizon ${i + 1} (${h.ends_on})`
        if (w.value.has(key)) {
            const { scenarios, worlds } = w.value.get(key)
            const months = monthsTo(ctx.today, h.ends_on)
            horizons.push({ key, ...h, scenarios, worlds, ...horizonNumbers(scenarios, { price, months, sigma: ctx.state?.sigma, conviction: h.conviction, market: ctx.state?.network?.market ?? null }) })
            continue
        }
        if (h.quiet) {
            horizons.push({ key, ...h, pt: null, pt_low: null, pt_high: null, sigma_pct: null, implied_pct: null, band: 'hold', verdict: 'hold' })
            continue
        }
        const scenarios = []
        for (const s of h.scenarios) {
            const answers = []
            for (const a of s.answers) {
                const p = ctx.oddsOf(a.node_id, a.option)
                if (typeof p !== 'number') {
                    // Which is wrong — the question or the answer — said apart, with the answers it has (ASTS, 2026-12-04:
                    // one message for both, and he could not tell which to fix).
                    const keys = ctx.answersOf?.(a.node_id) ?? null
                    return bad(keys
                        ? `${at}, scenario "${s.key}": question ${a.node_id} has no answer "${a.option}" — its answers are ${keys.map(k => `"${k}"`).join(', ')}`
                        : `${at}, scenario "${s.key}": there is no live question ${a.node_id} — name one from the state or find_question (N1, N2, …), or write it first (write_question) and use the pq id it gives`)
                }
                answers.push({ ...a, p: r4(p) })
            }
            const priced = priceScenario(s, ctx.base, `${at}, scenario "${s.key}"`)
            if (!priced.ok) return priced
            // A path UP ends above today's price, a path DOWN below (the flat "rest of the world" is today's): a down path
            // priced over today is a multiple or a metric gone wrong (13 of 154 live trades on 2026-12-08, ABR's +440%).
            const against = againstDirection(s.direction, priced.value.price, price)
            if (against) return bad(`${at}, scenario "${s.key}": ${against}`)
            const joint = answers.length ? r4(answers.reduce((t, a) => t * a.p, 1)) : null
            scenarios.push({ ...s, answers, price: priced.value.price, valued: priced.value.valued, joint, p_his: s.p })
        }
        const months = monthsTo(ctx.today, h.ends_on)
        horizons.push({ key, ...h, scenarios, ...horizonNumbers(scenarios, { price, months, sigma: ctx.state?.sigma, conviction: h.conviction, market: ctx.state?.network?.market ?? null }) })
    }
    const trade = {
        id: ctx.id ?? newTradeId(), symbol: ctx.symbol, made_at: ctx.made_at, model: ctx.model,
        trigger: ctx.trigger, prev: ctx.prev ?? null, status: 'live', superseded_at: null,
        illiquid: ctx.state?.illiquid === true, input: ctx.state?.input ?? { price },
        horizons, has_trade: horizons.some(h => h.verdict !== 'hold'),
        questions: d.value.questions, why: d.value.why, story: d.value.story, events: d.value.events, searched: d.value.searched,
    }
    return checkTrade(trade)
}

/**
 * THE LIGHT UPDATE (§7) on a stored trade → `{ horizons, changed: [{ key, ends_on, from, to }], moved: boolean }`: each
 * horizon's scenario odds moved by their answers' odds now (movedOdds), the PT, band and verdict recomputed at today's
 * `price` and `sigma`, the months counted from `today`. A horizon that has ENDED is left as it is (its grade reads it).
 * Nothing is saved here. Pure.
 */
export function lightUpdate(trade, { oddsOf, price, sigma, today, market = null, inputs = null }) {
    const changed = []
    let moved = false
    // Priced on the worlds: the worlds drawn again on the network's odds now, at today's price (no model).
    const open = trade.horizons.filter(h => h.effects?.length && h.worlds && !h.quiet && h.ends_on > today)
    const redrawn = open.length && inputs ? repriceWorlds(open, { inputs, price, sigma, today, market }) : new Map()
    const horizons = trade.horizons.map(h => {
        if (redrawn.has(h.key)) {
            const { scenarios, worlds } = redrawn.get(h.key)
            const n = horizonNumbers(scenarios, { price, months: monthsTo(today, h.ends_on), sigma, conviction: h.conviction, prevBand: h.band, market })
            if (n.pt !== h.pt) moved = true
            if (n.verdict !== h.verdict) changed.push({ key: h.key, ends_on: h.ends_on, from: h.verdict, to: n.verdict })
            return { ...h, scenarios, worlds, ...n }
        }
        if (h.effects?.length) return h
        if (h.quiet || h.ends_on <= today || !h.scenarios?.length) return h
        const ps = movedOdds(h.scenarios, oddsOf)
        // The scenario's answers and joint TODAY go with its new odds: the next update scales from them. Left at the
        // modelled joint, each saved light update applied the same move again (0.4 → 0.48 → 0.58 → 0.69 on unchanged
        // odds — the CR of 2026-12-04).
        const scenarios = h.scenarios.map((s, i) => {
            const answers = (s.answers ?? []).map(a => { const p = oddsOf(a.node_id, a.option); return typeof p === 'number' && Number.isFinite(p) ? { ...a, p: r4(p) } : a })
            const j = jointOdds(s.answers, oddsOf)
            return { ...s, answers, ...(j != null ? { joint: r4(j) } : {}), p: ps[i] }
        })
        const n = horizonNumbers(scenarios, { price, months: monthsTo(today, h.ends_on), sigma, conviction: h.conviction, prevBand: h.band, market })
        if (n.pt !== h.pt) moved = true
        if (n.verdict !== h.verdict) changed.push({ key: h.key, ends_on: h.ends_on, from: h.verdict, to: n.verdict })
        return { ...h, scenarios, ...n }
    })
    return { horizons, changed, moved }
}

/** The margin a verdict needs on a horizon, in % — what a reader is told ("a buy needs +x% over SPY"). Pure. */
export const marginPct = (sigma_pct) => (sigma_pct > 0 ? Math.round(SIGMA_MARGIN * sigma_pct * 10) / 10 : null)

/**
 * TODAY'S VALUATION BASE for a symbol → `{ price, fwd: { pe, ev_sales, ev_ebitda }, fwd_label, shares, net_debt }`: the
 * Street's next twelve months (getAnalystEstimates' ntm, else the year ending next) and the latest quarter's equity
 * bridge. A failed read is that piece null — priceScenario says what is missing. Never throws.
 */
export async function valuationBase(symbol, price, deps = { estimates: getAnalystEstimates, snapshot: getFinancialSnapshot, index: indexForward }) {
    // AN INDEX FUND (Roy, 2026-12-14): its forward EPS from its members' estimates (network/indexEarnings.js) — priced on a
    // P/E alone; no shares or net debt, so no enterprise multiple.
    if (indexOfSymbol(symbol)) {
        const ix = await Promise.resolve(deps.index?.(symbol, price)).catch(() => null)
        return { price: price > 0 ? price : null, fwd: { pe: ix?.eps ?? null, ev_sales: null, ev_ebitda: null },
            fwd_label: ix ? `next 12 months, its members' estimates (${Math.round(ix.coverage * 100)}% of ${ix.members} covered; today ${ix.pe}× forward)` : null, shares: null, net_debt: null }
    }
    const [est, snap] = await Promise.all([
        Promise.resolve(deps.estimates(symbol)).catch(() => null),
        Promise.resolve(deps.snapshot(symbol)).catch(() => null),
    ])
    const row = est?.ntm ?? est?.next ?? null
    const fwd = Object.fromEntries(Object.entries(FWD_FIELD).map(([m, f]) => [m, typeof row?.[f] === 'number' ? row[f] : null]))
    return {
        price: price > 0 ? price : null, fwd,
        fwd_label: est?.ntm?.fy1 ? `next 12 months (FY${est.ntm.fy0}/FY${est.ntm.fy1})` : est?.next?.fy ? `FY${est.next.fy}` : null,
        shares: snap?.shares_diluted > 0 ? snap.shares_diluted : null, net_debt: typeof snap?.net_debt === 'number' ? snap.net_debt : null,
    }
}
