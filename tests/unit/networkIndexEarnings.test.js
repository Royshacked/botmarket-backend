import { test } from 'node:test'
import assert from 'node:assert/strict'
import { membersOf, ntmOf, earningsYield, indexForward, _setDeps } from '../../services/network/indexEarnings.js'
import { INDICES, indexOfSymbol } from '../../services/network/kinds.js'
import { marketWindow, houseSide, valuationBase } from '../../services/prometheus/pricing.js'

const ROWS = [
    { symbol: 'BIG', marketCap: 300, price: 30, exchangeShortName: 'NASDAQ', sector: 'Technology' },
    { symbol: 'BANK', marketCap: 200, price: 200, exchangeShortName: 'NASDAQ', sector: 'Financial Services' },
    { symbol: 'MID', marketCap: 100, price: 10, exchangeShortName: 'NYSE', sector: 'Industrials' },
    { symbol: 'SMALL', marketCap: 50, price: 5, exchangeShortName: 'NASDAQ', sector: 'Healthcare' },
]

test('membersOf (Roy, 2026-12-14: approximated from our own data): the largest, by exchange and sector, a rank, a list', () => {
    assert.deepEqual(membersOf({ rule: 'top', n: 2 }, ROWS).map(m => m.symbol), ['BIG', 'BANK'])
    assert.deepEqual(membersOf({ rule: 'top', n: 2, exchange: 'NASDAQ', without: ['Financial Services'] }, ROWS).map(m => m.symbol), ['BIG', 'SMALL'])
    assert.deepEqual(membersOf({ rule: 'rank', from: 1, to: 3 }, ROWS).map(m => m.symbol), ['BANK', 'MID'])
    assert.deepEqual(membersOf({ rule: 'list', symbols: ['MID', 'BIG', 'GONE'] }, ROWS).map(m => m.symbol), ['BIG', 'MID'])
    assert.deepEqual(INDICES.map(i => i.symbol), ['SPY', 'QQQ', 'IWM', 'DIA'])
    assert.equal(INDICES.find(i => i.symbol === 'DIA').members.symbols.length, 30)
    assert.equal(indexOfSymbol('spy').code, 'M_SPY')
    assert.equal(indexOfSymbol('AAPL'), null)
})

test('ntmOf: the next twelve months, the two fiscal years blended by the time left in the first', () => {
    const years = [{ fy_end: '2026-06-30', net_income_avg: 1, eps_avg: 1 }, { fy_end: '2027-06-14', net_income_avg: 100, eps_avg: 10 }, { fy_end: '2028-06-14', net_income_avg: 200, eps_avg: 20 }]
    const n = ntmOf(years, '2026-12-14')
    assert.ok(Math.abs(n.ni - 150) < 1, 'half of the first year left: half each')
    assert.deepEqual(ntmOf([], '2026-12-14'), { ni: null, eps: null })
})

test('earningsYield: by size Σ earnings ÷ Σ cap over the covered; by price Σ EPS ÷ Σ price; the coverage', () => {
    const members = membersOf({ rule: 'top', n: 3 }, ROWS)
    const ntm = new Map([['BIG', { ni: 15, eps: 1.5 }], ['BANK', { ni: 10, eps: 10 }]])
    assert.deepEqual(earningsYield(members, ntm), { yield: 25 / 500, coverage: 500 / 600, members: 3 })
    assert.deepEqual(earningsYield(members, ntm, { weight: 'price' }), { yield: 11.5 / 230, coverage: 230 / 240, members: 3 })
})

test('indexForward and the valuation base: an index fund priced on a P/E of its members; too little covered is none', async () => {
    _setDeps({ screen: async () => ROWS, snapshots: async () => [{ _id: 'BIG', years: [{ fy_end: '2027-12-14', net_income_avg: 15, eps_avg: 1.5 }] }, { _id: 'BANK', years: [{ fy_end: '2027-12-14', net_income_avg: 10, eps_avg: 10 }] }, { _id: 'MID', years: [{ fy_end: '2027-12-14', net_income_avg: 5, eps_avg: 0.5 }] }, { _id: 'SMALL', years: [{ fy_end: '2027-12-14', net_income_avg: 1, eps_avg: 0.1 }] }],
        now: () => Date.parse('2026-12-14T12:00:00Z') })
    const spy = await indexForward('SPY', 100)
    assert.equal(spy.pe, Math.round((650 / 31) * 10) / 10)
    assert.equal(spy.eps, Math.round(100 * (31 / 650) * 100) / 100)
    assert.equal(await indexForward('AAPL', 100), null)
    const base = await valuationBase('SPY', 100, { index: async () => ({ eps: 5, pe: 20, coverage: 0.99, members: 500 }) })
    assert.deepEqual([base.fwd.pe, base.fwd.ev_sales, base.shares], [5, null, null])
    assert.match(base.fwd_label, /members' estimates/)
    _setDeps({ snapshots: async () => [] })
    assert.equal(await indexForward('SPY', 100), null, 'nothing covered: no forward EPS')
})

test('an index is judged against itself (Roy, 2026-12-14: "compare them to themselves")', () => {
    const mw = marketWindow({ self: true }, 12)
    assert.deepEqual(mw, { p_win: null, p_lose: null, exp: 0 })
    assert.equal(houseSide({ pt: 105, price: 100, rise: 0.65, fall: 0.3, mw }), 'buy')
    assert.equal(houseSide({ pt: 99, price: 100, rise: 0.65, fall: 0.3, mw }), null, 'a target under today\'s price is no BUY')
    assert.equal(houseSide({ pt: 95, price: 100, rise: 0.3, fall: 0.62, mw }), 'sell')
})

test('planNames: every index the network scored this week goes to Prometheus, ungated, first (Roy, 2026-12-14)', async () => {
    const { planNames } = await import('../../services/prometheus/layer.js')
    const entities = [{ code: 'M_SPY', kind: 'index', name: 'S&P 500', parents: ['S_45'], facts: { symbol: 'SPY' } }, { code: 'M_QQQ', kind: 'index', name: 'Nasdaq-100', parents: [], facts: { symbol: 'QQQ' } }]
    const states = [{ entity: 'M_SPY', week: '2026-12-12', scored: { near: null, far: null } }]
    const names = planNames(entities, states, { gate: ['up'], windows: ['near', 'far'] })
    assert.deepEqual(names.map(n => [n.symbol, n.from]), [['SPY', 'M_SPY']], 'scored this week only')
})
