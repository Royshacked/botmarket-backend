import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ratingBand, bandsText, MARKET_PA, MARGIN_PA, SIGMA_MARGIN, RERATE_KIND, horizonSigmaPct, horizonSigmaPctFromDaily, stickyBand, HYSTERESIS } from '../../services/ratingBands.js'
import { callBand, refPriceFromCalls } from '../../services/prometheusCalls.service.js'

// The house's rating bands (Roy, 2026-10-28: "relative to SPY, build it"): a rating is the band of the target's implied
// return against SPY's over the horizon — not a direction Prometheus picks (his holds ran −30% … +37% at the call).

test('12 months: SPY ~+8%; buy from +16%, strong buy from +24%; sell at 0% or under, strong sell at −8%; hold between', () => {
    assert.equal(MARKET_PA, 8); assert.equal(MARGIN_PA, 8)
    const at = (pct) => ratingBand({ target: 100 * (1 + pct / 100), price: 100, horizon: '12m' }).rating
    assert.equal(at(30), 'strong_buy'); assert.equal(at(24), 'strong_buy')
    assert.equal(at(20), 'buy'); assert.equal(at(16), 'buy')
    assert.equal(at(15), 'hold'); assert.equal(at(3), 'hold'); assert.equal(at(1), 'hold')
    assert.equal(at(0), 'sell'); assert.equal(at(-5), 'sell')
    assert.equal(at(-8), 'strong_sell'); assert.equal(at(-30), 'strong_sell')
})

test('the bands scale with the horizon — a 3-month target needs a quarter of it', () => {
    const b = ratingBand({ target: 104.5, price: 100, horizon: '3m' })
    assert.deepEqual(b, { rating: 'buy', implied_pct: 4.5, market_pct: 2, excess_pct: 2.5, margin_pct: 2, basis: 'flat', sigma_pct: null, capped: false, horizon: '3m' })
    assert.equal(ratingBand({ target: 104.5, price: 100, horizon: '12m' }).rating, 'hold', 'the same +4.5% over a year is a hold')
    assert.equal(ratingBand({ target: 140, price: 100, horizon: '24m' }).rating, 'buy', '+40% over two years: SPY ~+16%, buy from +32%')
    assert.equal(ratingBand({ target: 110, price: 100 }).horizon, '12m', 'no horizon: the house convention')
    assert.match(bandsText('6m'), /^6m: SPY ~\+4% — strong buy from \+12%, buy from \+8%, sell at \+0% or under/)
})

// Roy, 2026-11-21 (263 open calls on prod): the margin in the stock's own σ over the horizon, 0.25σ / 0.5σ.
test('σ bands: the margin is 0.25σ over the horizon, strong at 0.5σ — the same % is a buy on a quiet name, a hold on a wild one', () => {
    assert.equal(SIGMA_MARGIN, 0.25)
    const b = ratingBand({ target: 110, price: 100, horizon: '3m', sigma_pct: 18 })
    assert.deepEqual(b, { rating: 'buy', implied_pct: 10, market_pct: 2, excess_pct: 8, margin_pct: 4.5, basis: 'sigma', sigma_pct: 18, capped: false, horizon: '3m' })
    assert.equal(ratingBand({ target: 110, price: 100, horizon: '3m', sigma_pct: 40 }).rating, 'hold', '+8% over SPY inside a 40% σ is noise')
    assert.equal(ratingBand({ target: 110, price: 100, horizon: '3m', sigma_pct: 10 }).rating, 'strong_buy')
    // The old flat 3m bands made −2% a strong sell; in an 18% σ it is a hold.
    assert.equal(ratingBand({ target: 98, price: 100, horizon: '3m' }).rating, 'strong_sell')
    assert.equal(ratingBand({ target: 98, price: 100, horizon: '3m', sigma_pct: 18 }).rating, 'hold')
    assert.equal(ratingBand({ target: 88, price: 100, horizon: '3m', sigma_pct: 18 }).rating, 'strong_sell', '−14% over SPY ≥ 0.5σ')
    // No usable σ → the flat margin, said so.
    for (const s of [null, 0, -5, NaN, 'x']) assert.equal(ratingBand({ target: 104.5, price: 100, horizon: '3m', sigma_pct: s }).basis, 'flat', String(s))
})

test('a LOW conviction is never strong — capped at buy / sell; medium and high are not', () => {
    const at = (target, conviction) => ratingBand({ target, price: 100, horizon: '12m', sigma_pct: 40, conviction })
    assert.deepEqual([at(140, 'low').rating, at(140, 'low').capped], ['buy', true])
    assert.deepEqual([at(60, 'low').rating, at(60, 'low').capped], ['sell', true])
    assert.equal(at(140, 'medium').rating, 'strong_buy'); assert.equal(at(140, 'high').rating, 'strong_buy'); assert.equal(at(140, null).rating, 'strong_buy')
    assert.deepEqual([at(120, 'low').rating, at(120, 'low').capped], ['buy', false], 'a buy is not capped')
})

test('σ over a horizon: a month\'s σ × √months, in %; a day\'s × √(21 × months)', () => {
    assert.equal(horizonSigmaPct(0.1, '3m'), 17.3)
    assert.equal(horizonSigmaPct(0.1, '12m'), 34.6)
    assert.equal(horizonSigmaPct(0.1, null), 34.6, 'no horizon: 12m')
    assert.equal(horizonSigmaPctFromDaily(0.02, '3m'), 15.9)
    for (const s of [null, 0, -0.1, NaN]) assert.equal(horizonSigmaPct(s, '3m'), null)
})

test('no target or no price → no band (his rating stands; market data never blocks research)', () => {
    assert.equal(ratingBand({ target: null, price: 100 }), null)
    assert.equal(ratingBand({ target: 120, price: 0 }), null)
    assert.equal(ratingBand({}), null)
})


// 2026-10-28: 84% of the book sat on 12m and nothing told a chosen 12m from a default.
// Roy, 2026-10-28: the bands apply on a save, so live coverage kept its old rating until its next re-model.
test('the scorecard\'s seed undoes a relabel but never makes a call of it', async () => {
    const { callsFromTrail } = await import('../../services/prometheusCalls.backfill.js')
    const cov = { id: 'c', symbol: 'X', created_at: '2026-08-01T00:00:00.000Z', rating: 'strong_buy',
        price_target: { value: 130, horizon: '12m', set_at: '2026-08-01T00:00:00.000Z' },
        revisions: [{ at: '2026-10-28T00:00:00.000Z', kind: RERATE_KIND, changed: { rating: { from: 'hold', to: 'strong_buy' } } }] }
    const calls = callsFromTrail(cov)
    assert.deepEqual(calls.map(c => c.state.rating), ['hold'], 'his one call, as he made it')
})

// 2026-11-21 — a save reads the σ and the conviction, and the target keeps the price and σ it was set against.
// 2026-11-22 — the flip-flop guard: a label following the price leaves its band only once clearly past the edge.
test('the guard holds a label within 0.2 × the margin past its edge, and lets it go beyond', () => {
    // 12m flat: SPY +8, margin 8 — buy from excess 8, the guard 1.6 either side.
    const at = (target) => ratingBand({ target, price: 100, horizon: '12m' })
    assert.equal(HYSTERESIS, 0.2)
    assert.deepEqual([stickyBand(at(117), 'hold').rating, stickyBand(at(117), 'hold').held], ['hold', true], 'excess 9 < 9.6: still a hold')
    assert.equal(stickyBand(at(118), 'hold').rating, 'buy', 'excess 10 is past the guard')
    assert.equal(stickyBand(at(115), 'buy').rating, 'buy', 'excess 7 > 6.4: still a buy')
    assert.equal(stickyBand(at(114), 'buy').rating, 'hold', 'excess 6 is past it')
    assert.equal(stickyBand(at(130), 'hold').rating, 'strong_buy', 'two bands away is never held')
    assert.equal(stickyBand(at(117), 'buy').held, undefined, 'the same band is just the band')
    assert.equal(stickyBand(at(117), null).rating, 'buy', 'no label yet → the band')
    // LOW conviction: a buy is held all the way up (its strong side is capped onto it); a strong label is never held.
    const low = (target) => ratingBand({ target, price: 100, horizon: '12m', conviction: 'low' })
    assert.equal(stickyBand(low(140), 'buy', { conviction: 'low' }).rating, 'buy')
    assert.equal(stickyBand(ratingBand({ target: 123, price: 100, horizon: '12m', conviction: 'low' }), 'strong_buy', { conviction: 'low' }).rating, 'buy')
    // In σ: a 20% σ → margin 5; a hold is held to excess < 6.
    assert.equal(stickyBand(ratingBand({ target: 113.5, price: 100, horizon: '12m', sigma_pct: 20 }), 'hold').rating, 'hold')
})

test('the backfill takes a target\'s set-price from the call that froze it — same coverage, same value, nearest its set_at', () => {
    const cov = { id: 'c1', symbol: 'X', price_target: { value: 130, set_at: '2026-10-01T15:00:00.000Z' } }
    const calls = [
        { coverage_id: 'c1', pt: 120, made_at: '2026-10-01T15:00:00.000Z', entry: { price: 90 } },      // another target
        { coverage_id: 'c1', pt: 130, made_at: '2026-09-01T15:00:00.000Z', entry: { price: 95 } },      // same value, earlier
        { coverage_id: 'c1', pt: 130, made_at: '2026-10-01T15:00:01.000Z', entry: { price: 101.5 } },   // the one
        { coverage_id: 'c2', pt: 130, made_at: '2026-10-01T15:00:00.000Z', entry: { price: 70 } },      // another coverage
        { coverage_id: 'c1', pt: 130, made_at: '2026-10-01T15:00:00.000Z', entry: null },               // not entered yet
    ]
    assert.equal(refPriceFromCalls(cov, calls), 101.5)
    assert.equal(refPriceFromCalls(cov, calls.slice(0, 1)), null, 'no call of this target → left')
    assert.equal(refPriceFromCalls({ ...cov, price_target: { value: null } }, calls), null)
    assert.equal(refPriceFromCalls(cov, undefined), null)
})

test('the scorecard reads a call in the band it was made in — its σ and its conviction', () => {
    const call = { pt: 114, entry: { price: 100 }, horizon: '3m' }
    assert.equal(callBand(call), 'strong_buy', 'no σ recorded: the flat bands')
    assert.equal(callBand({ ...call, sigma_pct: 20 }), 'strong_buy')
    assert.equal(callBand({ ...call, sigma_pct: 20, conviction: 'low' }), 'buy')
    assert.equal(callBand({ ...call, sigma_pct: 60 }), 'hold')
})
