// Prometheus prices answers, code prices the worlds (docs/design/prometheus-world-pricing.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkEffects, planFor, priceWorlds, applyEffects } from '../../services/prometheus/worlds.js'
import { completeTrade, lightUpdate } from '../../services/prometheus/pricing.js'
import { checkTrade } from '../../services/prometheus/model.js'

const TODAY = '2026-12-04'
const SIGMA = { day: 0.02, swing: 0.1, long: 0.17 }
const MARKET = { near: { p_win: 0.5, p_lose: 0.3 }, far: { p_win: 0.5, p_lose: 0.3 }, sigma: { swing: 0.06, long: 0.1 } }
const BASE = { price: 100, fwd: { pe: 5 }, shares: 1e9, net_debt: 0 }

// Two independent questions, a follow-up under one, a link between two.
const q = (id, by, keys, after = null) => ({ id, by, after, answers: keys.map(k => ({ key: k, label: `${id} ${k}` })) })
const odds = (entries) => new Map(entries.map(([id, p]) => [id, { question: id, p }]))
const INPUTS = {
    week: '2026-12-04',
    questions: [
        q('fda', '2027-03-01', ['yes', 'no']),
        q('export', '2027-04-01', ['limits', 'none']),
        q('launch', '2027-05-01', ['on_time', 'late'], { question: 'fda', answer: 'yes' }),
        q('late', '2028-01-01', ['yes', 'no']),
    ],
    odds: odds([['fda', { yes: 0.5, no: 0.5 }], ['export', { limits: 0.5, none: 0.5 }], ['launch', { on_time: 0.8, late: 0.2 }], ['late', { yes: 0.5, no: 0.5 }]]),
    influences: [],
}
const fx = (node_id, option, on, by, over = {}) => ({ node_id, option, on, mode: 'adds', by, why: 'because', ...over })
const value = (multiple, eps) => multiple * eps
const H = (effects, over = {}) => ({ key: 'h1', ends_on: '2027-06-30', effects, base: { method: 'pe', eps: 5, multiple: 20 }, value, margin: 0.05, ...over })
const share = (r, key) => r.scenarios.find(s => s.key === key)?.p ?? 0

test('effects: what each answer does, both sides, one per answer', () => {
    assert.ok(checkEffects([fx('fda', 'yes', 'eps', 20), fx('fda', 'no', 'eps', -20)], 'h').ok)
    assert.match(checkEffects([fx('fda', 'yes', 'eps', 20)], 'h').reason, /2–16/)
    assert.match(checkEffects([fx('fda', 'yes', 'eps', 20), fx('export', 'none', 'eps', 5)], 'h').reason, /lifts the value and one that lowers/)
    assert.match(checkEffects([fx('fda', 'yes', 'eps', 20), fx('fda', 'yes', 'eps', -5)], 'h').reason, /one per answer/)
    assert.match(checkEffects([fx('fda', 'yes', 'eps', 120), fx('fda', 'no', 'eps', -5)], 'h').reason, /past ±80%/)
    assert.match(checkEffects([fx('fda', 'yes', 'price', 5), fx('fda', 'no', 'eps', -5)], 'h').reason, /only ever set/)
    assert.ok(checkEffects([fx('fda', 'yes', 'price', null, { mode: 'sets', to: 150 }), fx('fda', 'no', 'eps', -5)], 'h').ok)
})

test('adds combine (EPS multiplies, the multiple adds points); a set overrides', () => {
    const base = { eps: 5, multiple: 20 }
    assert.deepEqual(applyEffects([fx('a', 'x', 'eps', 10), fx('b', 'x', 'eps', 10), fx('c', 'x', 'multiple', -2)], base), { eps: 5 * 1.1 * 1.1, multiple: 18, price: null })
    assert.equal(applyEffects([fx('a', 'x', 'eps', 10), { ...fx('d', 'x', 'price', null), mode: 'sets', to: 42 }], base).price, 42)
})

test('AND, OR, NEITHER are counted, never multiplied by hand: two independent coin flips land together a quarter of the time', () => {
    const plan = planFor(INPUTS, ['fda', 'export'])
    const r = priceWorlds([H([fx('fda', 'yes', 'eps', 30), fx('export', 'limits', 'eps', -30)])], { plan, price: 100 }).get('h1')
    // yes+none +30% (large up, a quarter) · no+limits −30% (large down, a quarter) · yes+limits ≈ −9% (down, a quarter) · no+none flat (a quarter)
    for (const k of ['large_up', 'large_down', 'down', 'flat']) assert.ok(Math.abs(share(r, k) - 0.25) < 0.04, `${k} ${share(r, k)}`)
    const sum = r.scenarios.reduce((t, s) => t + s.p, 0)
    assert.ok(Math.abs(sum - 1) < 1e-3)
    assert.match(r.scenarios.find(s => s.key === 'large_up').label, /fda yes/)
    assert.equal(r.worlds.base.eps, 5)
})

test('an answer counts only once it is decided by the horizon\'s end', () => {
    const plan = planFor(INPUTS, ['fda', 'late'])
    const r = priceWorlds([H([fx('fda', 'yes', 'eps', 30), fx('late', 'yes', 'eps', -30)])], { plan, price: 100 }).get('h1')
    assert.equal(share(r, 'large_down'), 0, 'the late question is decided after the horizon ends')
    assert.ok(Math.abs(share(r, 'large_up') - 0.5) < 0.04)
})

test('a follow-up is drawn only under what it hangs on', () => {
    const plan = planFor(INPUTS, ['launch'])
    assert.ok(plan.byId.has('fda'), 'the parent comes with it')
    const r = priceWorlds([H([fx('launch', 'on_time', 'eps', 30), fx('launch', 'late', 'eps', -30)])], { plan, price: 100 }).get('h1')
    assert.ok(Math.abs(share(r, 'large_up') - 0.4) < 0.04)   // 0.5 × 0.8
    assert.ok(Math.abs(share(r, 'large_down') - 0.1) < 0.03)  // 0.5 × 0.2
    assert.ok(Math.abs(share(r, 'flat') - 0.5) < 0.04)        // no approval: no launch
})

test('a link between answers moves them together', () => {
    const linked = { ...INPUTS, influences: [{ from: { question: 'fda', answer: 'yes' }, to: { question: 'export', answer: 'limits' }, shift: 0.4 }] }
    const plan = planFor(linked, ['export'])
    assert.ok(plan.byId.has('fda'), 'the link\'s source is drawn too')
    const r = priceWorlds([H([fx('fda', 'yes', 'eps', 30), fx('export', 'limits', 'eps', -30)], { effects: [fx('fda', 'yes', 'eps', 30), fx('export', 'limits', 'eps', -30)] })], { plan: planFor(linked, ['fda', 'export']), price: 100 }).get('h1')
    // Together more often than a quarter: approval → limits at 0.9.
    assert.ok(share(r, 'down') > 0.4, `down ${share(r, 'down')}`)
})

test('the same plan and seed give the same worlds', () => {
    const plan = planFor(INPUTS, ['fda', 'export'])
    const a = priceWorlds([H([fx('fda', 'yes', 'eps', 30), fx('export', 'limits', 'eps', -30)])], { plan, price: 100 }).get('h1')
    const b = priceWorlds([H([fx('fda', 'yes', 'eps', 30), fx('export', 'limits', 'eps', -30)])], { plan, price: 100 }).get('h1')
    assert.deepEqual(a, b)
})

test('his pending question is drawn on its own odds', () => {
    const pending = [{ id: 'pq1', decided_by: '2027-02-01', under: null, options: [{ key: 'win', label: 'Wins', p: 0.7 }, { key: 'lose', label: 'Loses', p: 0.3 }] }]
    const plan = planFor(INPUTS, ['pq1'], pending)
    const r = priceWorlds([H([fx('pq1', 'win', 'eps', 30), fx('pq1', 'lose', 'eps', -30)])], { plan, price: 100 }).get('h1')
    assert.ok(Math.abs(share(r, 'large_up') - 0.7) < 0.04)
})

// The trade, end to end.
const oddsOf = (id, k) => { const o = INPUTS.odds.get(id)?.p?.[k]; return typeof o === 'number' ? o : null }
const draft = (effects, over = {}) => ({
    horizons: [{ ends_on: '2027-06-04', decided_by: 'the approval', conviction: 'medium', breaks: 'a rejection', effects, ...over }],
    questions: ['fda'], why: 'the approval is likelier than the price says', story: 'The story.', searched: 'its filings and news',
})
const ctx = (over = {}) => ({
    symbol: 'ACME', today: TODAY, made_at: `${TODAY}T10:00:00.000Z`, model: 'gpt-6-luna', trigger: { kind: 'named' },
    state: { price: 100, sigma: SIGMA, illiquid: false, input: { price: 100, paths: [], calendar: [] }, network: { market: MARKET } },
    base: BASE, oddsOf, worlds: { inputs: INPUTS }, ...over,
})

test('a trade priced on the worlds: the paths, the PT and the verdict are code\'s, and it stores', () => {
    const r = completeTrade(draft([fx('fda', 'yes', 'eps', 30), fx('fda', 'no', 'eps', -10)]), ctx())
    assert.ok(r.ok, r.reason)
    const h = r.value.horizons[0]
    assert.ok(h.worlds && h.effects.length === 2)
    const up = h.scenarios.filter(s => s.direction === 'up').reduce((t, s) => t + s.p, 0), down = h.scenarios.filter(s => s.direction === 'down').reduce((t, s) => t + s.p, 0)
    assert.ok(Math.abs(up - 0.5) < 0.04 && Math.abs(down - 0.5) < 0.04)
    assert.ok(h.pt / 110 > 1 && h.pt / 110 < 1.08, `pt ${h.pt}`)   // (½ × 130 + ½ × 90) on the normal path
    assert.equal(h.verdict, 'hold')                       // up 50%: under the 60% floor
    assert.ok(checkTrade(r.value).ok)
    const buy = completeTrade(draft([fx('fda', 'yes', 'eps', 30), fx('export', 'limits', 'eps', -5)]), ctx({ worlds: { inputs: { ...INPUTS, odds: odds([['fda', { yes: 0.8, no: 0.2 }], ['export', { limits: 0.1, none: 0.9 }]]) } }, oddsOf: () => 0.5 }))
    assert.ok(buy.ok, buy.reason)
    assert.equal(buy.value.horizons[0].verdict, 'buy')
})

test('refused: no scenarios of his own, an unknown answer, nothing decided by the end', () => {
    assert.match(completeTrade(draft([fx('fda', 'yes', 'eps', 30), fx('fda', 'no', 'eps', -10)], { scenarios: [{ key: 'x', label: 'x', direction: 'up', p: 1, answers: [] }] }), ctx()).reason, /no scenarios — write effects/)
    assert.match(completeTrade(draft([fx('nope', 'yes', 'eps', 30), fx('fda', 'no', 'eps', -10)]), ctx()).reason, /no live question nope/)
    assert.match(completeTrade(draft([fx('late', 'yes', 'eps', 30), fx('late', 'no', 'eps', -10)]), ctx()).reason, /none of its answers is decided by 2027-06-04/)
})

test('the light update draws the worlds again on the network\'s odds now', () => {
    const t = completeTrade(draft([fx('fda', 'yes', 'eps', 30), fx('fda', 'no', 'eps', -10)]), ctx()).value
    const now = { ...INPUTS, odds: odds([['fda', { yes: 0.9, no: 0.1 }], ['export', { limits: 0.5, none: 0.5 }]]) }
    const u = lightUpdate(t, { oddsOf, price: 100, sigma: SIGMA, today: '2026-12-11', market: MARKET, inputs: now })
    assert.ok(u.moved)
    assert.ok(Math.abs(u.horizons[0].rise - 0.9) < 0.04)
    assert.deepEqual(u.changed, [{ key: 'h1', ends_on: '2027-06-04', from: 'hold', to: 'buy' }])
    // No inputs: the world-priced horizon is left as it is.
    assert.equal(lightUpdate(t, { oddsOf, price: 100, sigma: SIGMA, today: '2026-12-11', market: MARKET }).moved, false)
})

test('a split carries a world-priced horizon: the base EPS and a set price ÷ the ratio, the multiple and a % hold', async () => {
    const { splitTrade } = await import('../../services/prometheus/split.js')
    const t = completeTrade(draft([fx('fda', 'yes', 'eps', 30), fx('fda', 'no', 'price', null, { mode: 'sets', to: 60 })]), ctx()).value
    const s = splitTrade(t, { ratio: 4, date: '2026-12-10', numerator: 4, denominator: 1 }, '2026-12-11T00:00:00.000Z')
    const h = s.horizons[0]
    assert.equal(h.worlds.base.eps, 1.25)
    assert.equal(h.worlds.base.multiple, 20)
    assert.equal(h.worlds.price, 25)
    assert.equal(h.effects.find(e => e.mode === 'sets').to, 15)
    assert.equal(h.effects.find(e => e.mode === 'adds').by, 30)
    assert.ok(checkTrade(s).ok, checkTrade(s).reason)
    // Redrawn at the new price: the same paths, a quarter of the price.
    const u = lightUpdate(s, { oddsOf, price: 25, sigma: SIGMA, today: '2026-12-11', market: MARKET, inputs: INPUTS })
    assert.ok(Math.abs(u.horizons[0].pt - t.horizons[0].pt / 4) < 0.5, `${u.horizons[0].pt} vs ${t.horizons[0].pt / 4}`)
})

test('an answer that landed lands in every world when the trade is redrawn', () => {
    const t = completeTrade(draft([fx('fda', 'yes', 'eps', 30), fx('fda', 'no', 'eps', -10)]), ctx()).value
    const after = { ...INPUTS, questions: INPUTS.questions.filter(x => x.id !== 'fda'),
        answered: [{ ...INPUTS.questions[0], answered: { answer: 'yes', on: '2026-12-10' } }] }
    const u = lightUpdate(t, { oddsOf, price: 100, sigma: SIGMA, today: '2026-12-11', market: MARKET, inputs: after })
    assert.equal(u.horizons[0].scenarios.length, 1)
    assert.equal(u.horizons[0].scenarios[0].key, 'large_up')
    assert.ok(u.horizons[0].pt / 130 > 1.02 && u.horizons[0].pt / 130 < 1.08, `pt ${u.horizons[0].pt}`)   // 130 on the normal path
})

test('sizing is anchored on the network\'s reading for the name: shown, and refused past twice its size', async () => {
    const { readingsOf, sizeCheck, effectMove } = await import('../../services/prometheus/worlds.js')
    const readings = readingsOf({ above: [{ node_id: 'fda', option: 'yes', direction: 'up', size: 'medium' }], company: { up: [], down: [{ node_id: 'fda', option: 'no', direction: 'down', size: 'small' }] } },
        [{ id: 'pq1', options: [{ key: 'win', moves: 'up', size: 'large' }, { key: 'same', moves: 'none' }] }])
    assert.deepEqual(readings.get('fda|yes'), { direction: 'up', size: 'medium' })
    assert.deepEqual(readings.get('pq1|same'), { direction: 'none', size: 'none' })
    const base = { eps: 5, multiple: 20 }
    assert.equal(effectMove(fx('x', 'y', 'multiple', -2), base), -0.1)
    // σ over the horizon 20%: medium ≈ ±10% (0.5σ), small ≈ ±5% (0.25σ) — the guide (sizes.js; the measured one archived 2026-12-16).
    const ok = sizeCheck([fx('fda', 'yes', 'eps', 15), fx('fda', 'no', 'eps', -8)], { readings, base, sigmaH: 0.2 })
    assert.equal(ok.refusal, null)
    assert.match(ok.lines[0], /fda \/ yes: \+15% of the price · the network reads it up, medium for this name: about ±10% \(0\.5σ\)/)
    const big = sizeCheck([fx('fda', 'yes', 'eps', 15), fx('fda', 'no', 'eps', -30)], { readings, base, sigmaH: 0.2 })
    assert.match(big.refusal, /fda \/ no moves the price −?-30% — past 2× the network's small reading/)
    assert.match(sizeCheck([fx('fda', 'yes', 'eps', -5), fx('fda', 'no', 'eps', -5)], { readings, base, sigmaH: 0.2 }).lines[0], /AGAINST the network, which reads it up/)
    // A set value is never sized; no reading, no guide.
    assert.equal(sizeCheck([{ ...fx('fda', 'no', 'price', null), mode: 'sets', to: 1 }, fx('other', 'x', 'eps', 70)], { readings, base, sigmaH: 0.2 }).refusal, null)
    // The hand-in refuses it.
    const r = completeTrade(draft([fx('fda', 'yes', 'eps', 60), fx('fda', 'no', 'eps', -10)]), ctx({ readings }))
    assert.match(r.reason, /fda \/ yes moves the price \+60%/)
})

test('the normal path is the market\'s (Roy 2026-12-14): a quiet world moves with the S&P\'s expected move; counted against it; a set price is not moved', async () => {
    const { driftOf, marketWindow } = await import('../../services/prometheus/pricing.js')
    const market = { near: { p_win: 0.5, p_lose: 0.3 }, far: { p_win: 0.55, p_lose: 0.3 }, sigma: { swing: 0.06, long: 0.1 } }
    assert.equal(driftOf(market, 6), Math.round((1 + marketWindow(market, 6).exp) * 10000) / 10000, 'the S&P\'s expected move over the window')
    assert.ok(driftOf(market, 6) > 1)
    assert.equal(driftOf(null, 6), 1); assert.equal(driftOf({ self: true }, 6), 1, 'an index: against itself')
    // A world on the path is flat: up and down count against the market's path, not today's price.
    const onPath = priceWorlds([H([fx('fda', 'yes', 'eps', 0.5), fx('fda', 'no', 'eps', -0.5)], { drift: 1.08 })], { plan: planFor(INPUTS, ['fda']), price: 100, samples: 200 }).get('h1')
    assert.equal(onPath.worlds.path, 108)
    assert.ok(onPath.scenarios.every(sc => sc.direction !== 'flat' || sc.p > 0) && Math.abs(onPath.scenarios.filter(sc => sc.direction === 'up').reduce((t, sc) => t + sc.p, 0) - 0.5) < 0.1, 'half beat the path, half miss it')
    const plan = planFor(INPUTS, ['fda'])
    const quiet = priceWorlds([H([fx('fda', 'yes', 'eps', 0.0001), fx('fda', 'no', 'eps', -0.0001)], { drift: 1.08 })], { plan, price: 100, samples: 200 }).get('h1')
    assert.ok(quiet.scenarios.every(sc => Math.abs(sc.price - 108) < 0.1), 'no surprise: 100 × 1.08')
    const deal = priceWorlds([H([fx('fda', 'yes', 'price', null, { mode: 'sets', to: 150 }), fx('fda', 'no', 'eps', -0.0001)], { drift: 1.08 })], { plan, price: 100, samples: 200 }).get('h1')
    assert.ok(deal.scenarios.some(sc => sc.price === 150), 'a deal\'s price stays its price')
})
