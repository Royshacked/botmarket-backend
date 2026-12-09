import { test } from 'node:test'
import assert from 'node:assert/strict'

import { monthsTo, horizonSigma, marketMultiple, priceScenario, jointOdds, movedOdds, horizonNumbers, completeTrade, lightUpdate, valuationBase, evLeverage, LEVER_MAX, againstDirection, ruleRevision, chances, marketWindow } from '../../services/prometheus/pricing.js'
import { ratingBand } from '../../services/ratingBands.js'

// The price target from the valuation, moved by the odds (prometheus-company-layer.md §5; step 3) — fixed numbers.

const TODAY = '2026-12-04'
// $100 a share, Street EPS 5 (20× today), revenue $10B, 1B shares, $2B net debt.
const BASE = { price: 100, fwd: { pe: 5, ev_sales: 10e9, ev_ebitda: 2e9 }, shares: 1e9, net_debt: 2e9 }
const SIGMA = { day: 0.02, swing: 0.1, long: 0.17 }
const ODDS = { 'n_print|beat': 0.6, 'n_print|miss': 0.4, 'n_fda|yes': 0.5, 'n_fda|no': 0.5 }
const oddsOf = (id, o) => ODDS[`${id}|${o}`] ?? null
// The network's S&P (state.network.market) with SPY's σ: a BUY needs up ≥ 60%, above down (Roy, 2026-12-08), and an
// expected return above the S&P's expected move (Roy, 2026-12-09) — here (0.5 − 0.3) × √(2/π) × 6% × √months: +2.3% at 6.
const SPY_SIGMA = { swing: 0.06, long: 0.1 }
const mkt = (near, far = near, sigma = SPY_SIGMA) => ({ near, far, sigma })
const MARKET = mkt({ p_win: 0.5, p_lose: 0.3 })

const sc = (key, direction, p, over = {}) => ({ key, label: `${key} path`, direction, p, answers: [], ...over })
const horizon = (over = {}) => ({
    ends_on: '2027-06-04', decided_by: 'the Q2 print', conviction: 'medium', breaks: 'a miss',
    scenarios: [
        sc('beat', 'up', 0.5, { answers: [{ node_id: 'n_print', option: 'beat' }], forward_metric: 6, multiple: 22 }),
        sc('miss', 'down', 0.3, { answers: [{ node_id: 'n_print', option: 'miss' }], forward_metric: 4, multiple: 16 }),
        sc('rest', 'flat', 0.2),
    ],
    ...over,
})
const draft = (over = {}) => ({ horizons: [horizon()], questions: ['n_print'], why: 'a beat is likelier than the price says', story: 'The story.', searched: 'its filings and news', ...over })
const ctx = (over = {}) => ({
    symbol: 'ACME', today: TODAY, made_at: `${TODAY}T10:00:00.000Z`, model: 'gpt-6-luna', trigger: { kind: 'named' },
    state: { price: 100, sigma: SIGMA, illiquid: false, input: { price: 100, paths: [], calendar: [] }, network: { market: MARKET } }, base: BASE, oddsOf, ...over,
})

test('months and σ over a horizon: the swing scale × √months, else the long, else the day', () => {
    assert.ok(Math.abs(monthsTo(TODAY, '2027-06-04') - 6) < 0.05)
    assert.ok(Math.abs(horizonSigma(SIGMA, 4) - 0.2) < 1e-9)
    assert.ok(Math.abs(horizonSigma({ long: 0.2 }, 12) - 0.4) < 1e-9)
    assert.ok(Math.abs(horizonSigma({ day: 0.01 }, 1) - 0.01 * Math.sqrt(21)) < 1e-9)
    assert.equal(horizonSigma(null, 6), null)
    assert.equal(horizonSigma(SIGMA, 0), null)
})

test("today's multiple: price ÷ EPS, or EV ÷ the metric", () => {
    assert.equal(marketMultiple('pe', BASE), 20)
    assert.equal(marketMultiple('ev_sales', BASE), (100 * 1e9 + 2e9) / 10e9)
    assert.equal(marketMultiple('ev_sales', { ...BASE, shares: null }), null)
    assert.equal(marketMultiple('pe', { ...BASE, fwd: { pe: -1 } }), null)
})

test('a scenario is priced on his inputs, today\'s for what he leaves out; a bare flat one is today\'s price', () => {
    assert.equal(priceScenario(sc('a', 'up', 1, { multiple: 22, forward_metric: 6 }), BASE).value.price, 132)
    // Earnings move, the multiple holds (20×).
    assert.equal(priceScenario(sc('a', 'up', 1, { forward_metric: 6 }), BASE).value.price, 120)
    // A re-rating on today's earnings.
    assert.equal(priceScenario(sc('a', 'down', 1, { multiple: 15 }), BASE).value.price, 75)
    const flat = priceScenario(sc('r', 'flat', 1), BASE)
    assert.deepEqual(flat.value, { price: 100, valued: null })
    // EV/sales: (3 × 10B − 2B) / 1B = 28.
    assert.equal(priceScenario(sc('a', 'up', 1, { method: 'ev_sales', multiple: 3 }), BASE).value.price, 28)
})

test('a scenario that cannot be priced says why, to fix', () => {
    assert.match(priceScenario(sc('a', 'up', 1, { forward_metric: -2 }), BASE).reason, /zero or less/)
    assert.match(priceScenario(sc('a', 'up', 1), { ...BASE, fwd: { pe: null } }).reason, /no forward eps/)
    assert.match(priceScenario(sc('a', 'down', 1, { method: 'ev_sales', multiple: 0.1 }), BASE).reason, /debt is larger/)
    assert.match(priceScenario(sc('a', 'up', 1, { method: 'ev_sales', multiple: 3 }), { ...BASE, shares: null }).reason, /share count/)
    // His forward metric with no Street number: today's multiple cannot be read — he gives one.
    assert.match(priceScenario(sc('a', 'up', 1, { forward_metric: 6 }), { ...BASE, fwd: { pe: null } }).reason, /no multiple.*no forward number/)
})

test('joint odds: the product of the answers\', null when none or one unknown', () => {
    assert.equal(jointOdds([{ node_id: 'n_print', option: 'beat' }, { node_id: 'n_fda', option: 'yes' }], oddsOf), 0.3)
    assert.equal(jointOdds([], oddsOf), null)
    assert.equal(jointOdds([{ node_id: 'x', option: 'y' }], oddsOf), null)
})

test('the horizon: PT = Σ odds × price, its σ band; the verdict by the house rule, its strength by the σ band', () => {
    const s = [{ p: 0.5, price: 132 }, { p: 0.3, price: 64 }, { p: 0.2, price: 100 }]
    const n = horizonNumbers(s, { price: 100, months: 6, sigma: SIGMA, conviction: 'medium', market: MARKET })
    assert.equal(n.pt, 105.2)
    assert.equal(n.sigma_pct, 24.5)
    assert.equal(n.pt_low, Math.round(105.2 * (1 - 0.1 * Math.sqrt(6)) * 100) / 100)
    assert.equal(n.pt_high, Math.round(105.2 * (1 + 0.1 * Math.sqrt(6)) * 100) / 100)
    // No path up or down: no odds either way → hold.
    assert.equal(n.verdict, 'hold')
    const up = horizonNumbers([{ p: 1, price: 125, direction: 'up' }], { price: 100, months: 6, sigma: SIGMA, conviction: 'low', market: MARKET })
    assert.equal(up.band, 'buy', 'a strong buy on low conviction is capped')
    const strong = horizonNumbers([{ p: 1, price: 125, direction: 'up' }], { price: 100, months: 6, sigma: SIGMA, conviction: 'high', market: MARKET })
    assert.equal(strong.band, 'strong_buy', 'the σ band says only how strong')
    const down = horizonNumbers([{ p: 1, price: 85, direction: 'down' }], { price: 100, months: 6, sigma: SIGMA, conviction: 'high', market: MARKET })
    assert.equal(down.verdict, 'sell')
    // No fixed S&P return decides it any more: the network's S&P expected move does (+3.0% over 10 months here) — +1% is
    // under it: HOLD (the old σ band read it as a SELL against SPY's fixed +6.7%); +5% over it: a BUY; below today's price a SELL.
    const lagging = { price: 100, months: 10, sigma: { swing: 0.174 / Math.sqrt(10) }, conviction: 'low', market: MARKET }
    assert.equal(ratingBand({ target: 101, price: 100, sigma_pct: 17.4, conviction: 'low', months: 10 }).rating, 'sell')
    assert.equal(horizonNumbers([{ p: 1, price: 101, direction: 'up' }], lagging).verdict, 'hold')
    assert.deepEqual([horizonNumbers([{ p: 1, price: 105, direction: 'up' }], lagging).band, horizonNumbers([{ p: 1, price: 105, direction: 'up' }], lagging).verdict], ['buy', 'buy'])
    assert.equal(horizonNumbers([{ p: 1, price: 99, direction: 'down' }], lagging).verdict, 'sell')
    // No market read, or no SPY σ to size the S&P's move: no BUY or SELL.
    assert.equal(horizonNumbers([{ p: 1, price: 125, direction: 'up' }], { price: 100, months: 6, sigma: SIGMA, conviction: 'high' }).verdict, 'hold')
    assert.equal(horizonNumbers([{ p: 1, price: 125, direction: 'up' }], { price: 100, months: 6, sigma: SIGMA, conviction: 'high', market: mkt({ p_win: 0.5, p_lose: 0.3 }, undefined, null) }).verdict, 'hold')
    const flat = horizonNumbers([{ p: 1, price: 100 }], { price: 100, months: 6, sigma: null, conviction: 'high' })
    assert.equal(flat.sigma_pct, null)
    assert.equal(flat.pt_low, 100)
})

test("ratingBand takes a horizon's own months (the market and the flat margin pro rata)", () => {
    assert.equal(ratingBand({ target: 110, price: 100, months: 6 }).market_pct, 4)
    assert.equal(ratingBand({ target: 110, price: 100, horizon: '12m' }).market_pct, 8)
})

test('the draft completed: priced, odds read, PT and verdict per horizon, a stored trade that checks', () => {
    const r = completeTrade(draft(), ctx())
    assert.equal(r.ok, true, r.reason)
    const t = r.value
    const h = t.horizons[0]
    assert.equal(h.key, 'h1')
    assert.deepEqual(h.scenarios.map(s => s.price), [132, 64, 100])
    assert.equal(h.pt, 105.2)
    assert.deepEqual(h.scenarios[0].answers, [{ node_id: 'n_print', option: 'beat', p: 0.6 }])
    assert.equal(h.scenarios[0].joint, 0.6)
    assert.equal(h.scenarios[2].joint, null)
    assert.deepEqual(h.scenarios[0].valued, { multiple: 22, forward_metric: 6 })
    assert.equal(h.scenarios[0].p_his, 0.5)
    assert.equal(t.has_trade, false)
    assert.equal(t.status, 'live')
    assert.match(t.id, /^trd_/)
})

test('a scenario on a question the network does not ask is refused, with the way to fix it', () => {
    const d = draft({ horizons: [horizon({ scenarios: [sc('a', 'up', 0.5, { answers: [{ node_id: 'n_new', option: 'yes' }] }), sc('b', 'down', 0.5, { answers: [{ node_id: 'n_print', option: 'miss' }] })] })] })
    const r = completeTrade(d, ctx())
    assert.equal(r.ok, false)
    assert.match(r.reason, /no live question n_new.*write_question/)
})

test('a WRONG ANSWER on a question it does ask is said apart, with the answers that question has (ASTS, 2026-12-04)', () => {
    const d = draft({ horizons: [horizon({ scenarios: [sc('a', 'up', 0.5, { answers: [{ node_id: 'n_print', option: 'yes' }] }), sc('b', 'down', 0.5, { answers: [{ node_id: 'n_print', option: 'miss' }] })] })] })
    const r = completeTrade(d, ctx({ answersOf: (id) => (id === 'n_print' ? ['beat', 'miss'] : null) }))
    assert.equal(r.ok, false)
    assert.match(r.reason, /question n_print has no answer "yes" — its answers are "beat", "miss"/)
})

test('a quiet horizon is a hold with no PT; a draft that fails its own check is said back', () => {
    const q = completeTrade(draft({ horizons: [{ ends_on: '2027-03-01', decided_by: 'nothing dated', quiet: 'no event in reach' }] }), ctx())
    assert.equal(q.ok, true, q.reason)
    assert.equal(q.value.horizons[0].verdict, 'hold')
    assert.equal(q.value.horizons[0].pt, null)
    const bad = completeTrade(draft({ why: '' }), ctx())
    assert.match(bad.reason, /why/)
    assert.match(completeTrade(draft(), ctx({ base: { ...BASE, price: null }, state: { ...ctx().state, price: null } })).reason, /no price/)
})

test('a BUY when his odds up pass the house rule (60%+, above down, 10 points over the network\'s S&P)', () => {
    const d = draft({ horizons: [horizon({ scenarios: [
        sc('beat', 'up', 0.8, { answers: [{ node_id: 'n_print', option: 'beat' }], forward_metric: 6, multiple: 22 }),
        sc('miss', 'down', 0.2, { answers: [{ node_id: 'n_print', option: 'miss' }], forward_metric: 4.5 }),
    ] })] })
    const r = completeTrade(d, ctx())
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.value.horizons[0].pt, 123.6)   // 0.8 × 132 + 0.2 × 90
    assert.equal(r.value.horizons[0].verdict, 'buy')
    assert.equal(r.value.has_trade, true)
})

test('moved odds: scaled by joint now / then; flat takes up the rest; no flat → renormalised', () => {
    const scenarios = [
        { direction: 'up', p: 0.5, joint: 0.6, answers: [{ node_id: 'n_print', option: 'beat' }] },
        { direction: 'down', p: 0.3, joint: 0.4, answers: [{ node_id: 'n_print', option: 'miss' }] },
        { direction: 'flat', p: 0.2, joint: null, answers: [] },
    ]
    // beat 0.6 → 0.72, miss 0.4 → 0.28: up 0.6, down 0.21, flat the rest 0.19.
    const now = (id, o) => ({ 'n_print|beat': 0.72, 'n_print|miss': 0.28 })[`${id}|${o}`]
    assert.deepEqual(movedOdds(scenarios, now), [0.6, 0.21, 0.19])
    // Unchanged odds: unchanged.
    assert.deepEqual(movedOdds(scenarios, oddsOf), [0.5, 0.3, 0.2])
    // An answer gone (unknown): that scenario keeps its odds.
    assert.deepEqual(movedOdds(scenarios, (id, o) => (o === 'beat' ? 0.72 : null)), [0.6, 0.3, 0.1])
    // No flat: renormalised.
    const two = scenarios.slice(0, 2)
    const r = movedOdds(two, now)
    assert.ok(Math.abs(r[0] + r[1] - 1) < 1e-3)
    assert.ok(r[0] > 0.5 / 0.8)
    // Past 1 with a flat: renormalised, the flat at its own.
    const big = movedOdds(scenarios, () => 1)
    assert.ok(Math.abs(big.reduce((t, p) => t + p, 0) - 1) < 1e-3)
})

test('the light update: odds move → PT and verdict recomputed; a verdict that changes is named; an ended horizon is left', () => {
    const t = completeTrade(draft(), ctx()).value
    const same = lightUpdate(t, { oddsOf, price: 100, sigma: SIGMA, today: TODAY, market: MARKET })
    assert.equal(same.moved, false)
    assert.deepEqual(same.changed, [])
    // The beat becomes near-certain: up 0.5 × 0.99/0.6 = 0.825, down 0.3 × 0.01/0.4 = 0.0075, flat the rest.
    const sure = (id, o) => ({ 'n_print|beat': 0.99, 'n_print|miss': 0.01 })[`${id}|${o}`]
    const u = lightUpdate(t, { oddsOf: sure, price: 100, sigma: SIGMA, today: TODAY, market: MARKET })
    assert.equal(u.moved, true)
    assert.ok(u.horizons[0].pt > 120)
    assert.deepEqual(u.changed, [{ key: 'h1', ends_on: '2027-06-04', from: 'hold', to: 'buy' }])
    assert.equal(u.horizons[0].scenarios[0].p_his, 0.5, 'his own odds stay beside')
    const ended = lightUpdate(t, { oddsOf: sure, price: 100, sigma: SIGMA, today: '2027-06-04', market: MARKET })
    assert.equal(ended.moved, false)
})

test('a light update APPLIED AGAIN on unchanged odds moves nothing: the scenarios carry today\'s joint (CR 2026-12-04: 0.4 → 0.48 → 0.58 → 0.69)', () => {
    const t = completeTrade(draft(), ctx()).value
    const moved = (id, o) => ({ 'n_print|beat': 0.75, 'n_print|miss': 0.25 })[`${id}|${o}`]
    const once = lightUpdate(t, { oddsOf: moved, price: 100, sigma: SIGMA, today: TODAY })
    assert.equal(once.moved, true)
    const s0 = once.horizons[0].scenarios[0]
    assert.equal(s0.joint, 0.75, 'the base the next update scales from')
    assert.equal(s0.answers[0].p, 0.75)
    // Saved, then the next pass on the same odds: nothing moves, the PT stays.
    const again = lightUpdate({ ...t, horizons: once.horizons }, { oddsOf: moved, price: 100, sigma: SIGMA, today: TODAY })
    assert.equal(again.moved, false)
    assert.deepEqual(again.horizons[0].scenarios.map(s => s.p), once.horizons[0].scenarios.map(s => s.p))
    assert.equal(again.horizons[0].pt, once.horizons[0].pt)
})

test('the valuation base: the next twelve months and the equity bridge; a failed read is null', async () => {
    const b = await valuationBase('ACME', 100, {
        estimates: async () => ({ ntm: { fy0: '2026', fy1: '2027', eps: 5, revenue: 10e9, ebitda: 2e9 }, next: { fy: '2026' } }),
        snapshot: async () => ({ shares_diluted: 1e9, net_debt: 2e9 }),
    })
    assert.deepEqual(b.fwd, { pe: 5, ev_sales: 10e9, ev_ebitda: 2e9 })
    assert.equal(b.shares, 1e9)
    assert.match(b.fwd_label, /FY2026\/FY2027/)
    const none = await valuationBase('ACME', 100, { estimates: async () => { throw new Error('down') }, snapshot: async () => null })
    assert.deepEqual(none.fwd, { pe: null, ev_sales: null, ev_ebitda: null })
    assert.equal(none.shares, null)
})

test('ABR (2026-12-08): an EV method on a name whose debt dwarfs its equity is refused, with pe as the way', () => {
    // $1 a share, 100M shares ($100M cap), $7.3B net debt → EV is 74× the equity.
    const levered = { price: 1, fwd: { pe: 0.1, ev_sales: 330e6 }, shares: 100e6, net_debt: 7.3e9 }
    assert.equal(Math.round(evLeverage(levered)), 74)
    assert.equal(evLeverage(BASE), 1.02)
    assert.equal(evLeverage({ ...BASE, net_debt: null }), null)
    const r = priceScenario(sc('a', 'down', 1, { method: 'ev_sales', multiple: 35 }), levered)
    assert.match(r.reason, /not on ev_sales.*74×.*value it on pe/)
    assert.equal(priceScenario(sc('a', 'down', 1, { forward_metric: 0.05, multiple: 8 }), levered).value.price, 0.4)
    // The "or value it on ev_sales" advice is not given to a levered name with no EPS.
    assert.doesNotMatch(priceScenario(sc('a', 'up', 1), { ...levered, fwd: { pe: null } }).reason, /ev_sales/)
    assert.ok(LEVER_MAX >= 3, 'ordinary debt (IREN 2.2× on 2026-12-08) is not refused')
    assert.equal(priceScenario(sc('a', 'up', 1, { method: 'ev_sales', multiple: 3 }), { ...BASE, net_debt: 2e9 }).ok, true)
})

test('a path up prices above today, a path down below — else refused, to fix', () => {
    assert.equal(againstDirection('up', 101, 100), null)
    assert.equal(againstDirection('down', 99, 100), null)
    assert.equal(againstDirection('flat', 140, 100), null)
    assert.match(againstDirection('down', 4.74, 0.8718), /path DOWN prices at \$4\.74, not below today's \$0\.8718/)
    assert.match(againstDirection('up', 100, 100), /path UP/)
    const d = draft({ horizons: [horizon({ scenarios: [
        sc('beat', 'up', 0.5, { answers: [{ node_id: 'n_print', option: 'beat' }], forward_metric: 6, multiple: 22 }),
        sc('miss', 'down', 0.3, { answers: [{ node_id: 'n_print', option: 'miss' }], forward_metric: 6, multiple: 18 }),
        sc('rest', 'flat', 0.2),
    ] })] })
    const r = completeTrade(d, ctx())
    assert.equal(r.ok, false)
    assert.match(r.reason, /scenario "miss": a path DOWN prices at \$108/)
})

test('THE HOUSE RULE (Roy, 2026-12-08/09): a BUY needs its paths up at 60%+, likelier than down, its expected return over the S&P\'s expected move; a SELL the mirror — else HOLD', () => {
    // QUBT's June horizon: up 25% to $12, down 40% to $5, flat 35% at $5.63 — the average +23% carried by one long shot.
    const qubt = [{ direction: 'up', p: 0.25, price: 12 }, { direction: 'down', p: 0.4, price: 5 }, { direction: 'flat', p: 0.35, price: 5.63 }]
    const n = horizonNumbers(qubt, { price: 5.63, months: 6.7, sigma: SIGMA, conviction: 'low', market: MARKET })
    assert.ok(n.pt > 5.63 * 1.2)
    assert.deepEqual([n.verdict, n.rise, n.fall], ['hold', 0.25, 0.4])
    const o = { price: 100, months: 6, sigma: SIGMA, conviction: 'high', market: MARKET }
    // Up 60%, likelier than down, expected +16% over the S&P's +2.3%: a BUY.
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.6, price: 130 }, { direction: 'down', p: 0.4, price: 95 }], o).verdict, 'buy')
    // Up 55%: likelier than down, but under the floor: HOLD.
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.55, price: 130 }, { direction: 'down', p: 0.45, price: 95 }], o).verdict, 'hold')
    // Expected +17.8% while the S&P is expected +33% (a big σ, likely up): not worth picking over the market: HOLD.
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.65, price: 130 }, { direction: 'down', p: 0.35, price: 95 }], { ...o, market: mkt({ p_win: 0.9, p_lose: 0.05 }, undefined, { swing: 0.2 }) }).verdict, 'hold')
    // THE CASE THAT CHANGED THE RULE (2026-12-09, SYK): the S&P 79% likely up — the odds test asked 89% — but expected only
    // +6.9% over 6 months on SPY's real σ; up 80% to $125, expected +19%: a BUY.
    const spy = mkt({ p_win: 0.79, p_lose: 0.19 }, undefined, { swing: 0.059 })
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.8, price: 125 }, { direction: 'down', p: 0.2, price: 95 }], { ...o, market: spy }).verdict, 'buy')
    // Roy's question: the market likely down (expected −4.7%), the company less so (−4.5%) — no BUY, and no SELL either:
    // it falls less than the market.
    const down = mkt({ p_win: 0.25, p_lose: 0.65 })
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.35, price: 110 }, { direction: 'down', p: 0.6, price: 95 }], { ...o, market: down }).verdict, 'hold')
    // ...falling more than it (−6.3%): a SELL.
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.3, price: 105 }, { direction: 'down', p: 0.65, price: 88 }, { direction: 'flat', p: 0.05, price: 100 }], { ...o, market: down }).verdict, 'sell')
    // A SELL whose paths rise likelier: HOLD.
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.55, price: 102 }, { direction: 'down', p: 0.45, price: 60 }], o).verdict, 'hold')
    // The far window for a horizon past 6 months: the near one (expected +28%) would block it, the far one (0%) does not.
    assert.equal(horizonNumbers([{ direction: 'up', p: 0.62, price: 130 }, { direction: 'down', p: 0.38, price: 95 }], { ...o, months: 12, market: mkt({ p_win: 1, p_lose: 0 }, { p_win: 0.4, p_lose: 0.4 }, { swing: 0.1 }) }).verdict, 'buy')
    // The S&P's expected move: the direction from its chances, the size from SPY's σ.
    assert.ok(Math.abs(marketWindow(MARKET, 6).exp - 0.2 * Math.sqrt(2 / Math.PI) * 0.06 * Math.sqrt(6)) < 1e-12)
    assert.equal(marketWindow(mkt({ p_win: 0.5, p_lose: 0.3 }, undefined, null), 6).exp, null)
    assert.equal(marketWindow(null, 6), null)
    assert.deepEqual(chances([{ direction: 'up', p: 0.2 }, { direction: 'up', p: 0.1 }, { direction: 'flat', p: 0.7 }]), { rise: 0.3, fall: 0 })
})

test('the house rule on a STORED trade: only the horizons it changes, either way, a new code version, nothing re-priced; never judged blind', () => {
    const h = (key, ends_on, verdict, sc) => ({ key, ends_on, verdict, band: verdict, pt: 10, scenarios: sc })
    const trade = { id: 'trd_old', symbol: 'QUBT', made_at: '2026-12-07T10:00:00Z', model: 'gpt-6-luna', status: 'live', input: { price: 5.63 },
        horizons: [h('h1', '2027-03-08', 'hold', []), h('h2', '2027-06-30', 'buy', [{ direction: 'up', p: 0.25 }, { direction: 'down', p: 0.4 }, { direction: 'flat', p: 0.35 }]),
            h('h3', '2027-09-30', 'buy', [{ direction: 'up', p: 0.6 }, { direction: 'down', p: 0.4 }]), h('h0', '2026-12-01', 'buy', [{ direction: 'down', p: 1 }])],
        has_trade: true }
    const r = ruleRevision(trade, '2026-12-08T12:00:00.000Z', { market: MARKET, price: 5.63 })
    assert.deepEqual(r.horizons.map(x => x.verdict), ['hold', 'hold', 'buy', 'buy'], 'h2 held; h3 stands; an ended horizon is left')
    assert.equal(r.horizons[1].pt, 10, 'nothing re-priced')
    assert.deepEqual([r.prev, r.model, r.trigger.kind, r.modeled_at, r.has_trade], ['trd_old', 'code', 'rule_changed', '2026-12-07T10:00:00Z', true])
    assert.match(r.trigger.detail, /2027-06-30: buy → hold \(up 25%, down 40%; expected \+77\.6% vs the S&P's \+\d\.\d%\)/)
    assert.equal(ruleRevision({ ...trade, horizons: [trade.horizons[2]] }, '2026-12-08T12:00:00.000Z', { market: MARKET, price: 5.63 }), null, 'nothing to change')
    // A HOLD that passes becomes a BUY.
    const up = ruleRevision({ ...trade, horizons: [h('h4', '2027-06-30', 'hold', [{ direction: 'up', p: 0.7 }, { direction: 'down', p: 0.3 }])] }, '2026-12-08T12:00:00.000Z', { market: MARKET, price: 5.63 })
    assert.deepEqual([up.horizons[0].verdict, up.has_trade], ['buy', true])
    assert.match(up.trigger.detail, /hold → buy/)
    // No market or no price: never judged.
    assert.equal(ruleRevision(trade, '2026-12-08T12:00:00.000Z', { price: 5.63 }), null)
    assert.equal(ruleRevision(trade, '2026-12-08T12:00:00.000Z', { market: MARKET }), null)
    // ...nor without SPY's σ: every horizon would fall to HOLD on a missing profile.
    assert.equal(ruleRevision(trade, '2026-12-08T12:00:00.000Z', { market: mkt({ p_win: 0.5, p_lose: 0.3 }, undefined, null), price: 5.63 }), null)
})
