// The shared size mechanism (services/sizes.js; docs/design/network-architecture.md §9b).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SIZE_SIGMA, BIG_AT, horizonSigma, sizeMoves, ladderOf, sigmaOfProfile } from '../../services/sizes.js'
import { SIZE_SIGMA as PROMETHEUS_SIZE_SIGMA } from '../../services/prometheus/worlds.js'
import { horizonSigma as prometheusSigma } from '../../services/prometheus/pricing.js'
import { sigmaOf } from '../../services/prometheus/state.js'
import { KINDS } from '../../services/network/kinds.js'
import { windowMoves, _setIO } from '../../services/network/view.js'

test('one guide: Prometheus reads the shared size guide, σ over a horizon and a profile\'s σ', () => {
    assert.equal(PROMETHEUS_SIZE_SIGMA, SIZE_SIGMA)
    assert.equal(prometheusSigma, horizonSigma)
    const profile = { scales: { swing: { sigma: 0.1 }, long: { sigma: 0.2 }, day: { sigma: 0 } } }
    assert.deepEqual(sigmaOf(profile), sigmaOfProfile(profile))
    assert.deepEqual(sigmaOfProfile(profile), { day: null, swing: 0.1, long: 0.2 })
    assert.equal(sigmaOfProfile({}), null)
})

test('σ over a horizon: the month scale × √months, else the quarter\'s, else the day\'s; none → null', () => {
    assert.equal(horizonSigma({ swing: 0.1 }, 4), 0.2)
    assert.ok(Math.abs(horizonSigma({ long: 0.2 }, 12) - 0.4) < 1e-9)
    assert.ok(Math.abs(horizonSigma({ day: 0.01 }, 1) - 0.01 * Math.sqrt(21)) < 1e-9)
    assert.equal(horizonSigma({ swing: 0.1 }, 0), null)
    assert.equal(horizonSigma(null, 6), null)
})

test('sizeMoves: a kind sized by its move reads the guide (¼σ / ½σ / 1σ; the history\'s measured one archived, 2026-12-16); the rest, or no σ, words only (null)', () => {
    assert.deepEqual(sizeMoves({ byMove: true, sigma: { swing: 0.1 }, months: 4 }), { small: 0.05, medium: 0.1, large: 0.2 })
    assert.equal(sizeMoves({ byMove: false, sigma: { swing: 0.1 }, months: 4 }), null)
    assert.equal(sizeMoves({ byMove: true, sigma: null, months: 4 }), null)
    assert.equal(KINDS.company.sizedByMove, true)
    assert.equal(KINDS.index.sizedByMove, true)
    for (const k of ['economy', 'world', 'sector', 'industry', 'theme']) if (KINDS[k]) assert.ok(!KINDS[k].sizedByMove, `${k}: words only for now (Roy, 2026-12-15)`)
})

test('the ladder: semiconductors near (55/50/44 up) is a big move likely; a mild drift is not; in percent with moves', () => {
    const semis = ladderOf({ win: [0.547, 0.495, 0.437], lose: [0.354, 0.301, 0.254] })
    assert.equal(semis.big, true)
    assert.equal(semis.line, '55% up (50% by a medium move, 44% by a large move) · 35% down (30% by a medium move, 25% by a large move)')
    const mild = ladderOf({ win: [0.55, 0.2, 0.05], lose: [0.3, 0.1, 0.02] })
    assert.equal(mild.big, false)
    assert.ok(BIG_AT > 0.05 && BIG_AT <= 0.437)
    const priced = ladderOf({ win: [0.55, 0.2, 0.05], lose: [0.3, 0.1, 0.02] }, { small: 0.05, medium: 0.1, large: 0.2 })
    assert.equal(priced.line, '55% up (20% by 10%+, 5% by 20%+) · 30% down (10% by 10%+, 2% by 20%+)')
    assert.equal(ladderOf(null), null)
})

test('windowMoves: a company reads its stored σ over each window; an industry, a missing profile or a failed read is words only', async () => {
    const scored = { near: { to: '2027-06-12' }, far: { to: '2028-12-12' } }
    _setIO({ profile: async () => ({ scales: { swing: { sigma: 0.1 } } }), normal: async () => null })
    const m = await windowMoves({ code: 'C_X', kind: 'company', facts: { symbol: 'X' } }, scored, '2026-12-12')
    assert.ok(m.near.large > 0.22 && m.near.large < 0.29, `6 months: ${m.near.large}`)
    assert.ok(m.far.large > m.near.large)
    assert.deepEqual(await windowMoves({ code: '45301020', kind: 'industry', facts: {} }, scored, '2026-12-12'), { near: null, far: null })
    _setIO({ profile: async () => null })
    assert.deepEqual(await windowMoves({ code: 'C_X', kind: 'company', facts: { symbol: 'X' } }, scored, '2026-12-12'), { near: null, far: null })
    _setIO({ profile: async () => { throw new Error('down') } })
    assert.deepEqual(await windowMoves({ code: 'C_X', kind: 'company', facts: { symbol: 'X' } }, scored, '2026-12-12'), { near: null, far: null })
})

test('the normal move blends the recent σ into the long-run one by horizon (§9c step 2)', async () => {
    const { blendedMonthSigma, NORMAL_HALF_LIFE } = await import('../../services/sizes.js')
    // NVDA on 2026-12-15: 24.5% a month recent (a spike), 13.0% over two years capped.
    const near = blendedMonthSigma(0.245, 0.13, 6), far = blendedMonthSigma(0.245, 0.13, 24)
    assert.ok(near < 0.245 && near > 0.13 && far < near && far > 0.13, 'the spike fades toward the long run, more over longer horizons')
    assert.ok(Math.abs(blendedMonthSigma(0.245, 0.13, 0.01) - 0.245) < 0.002, 'the next days read the recent σ')
    assert.equal(blendedMonthSigma(0.1, null, 6), 0.1, 'no long run: the recent alone')
    assert.equal(blendedMonthSigma(null, 0.1, 6), 0.1)
    assert.equal(NORMAL_HALF_LIFE, 2)
    assert.ok(Math.abs(horizonSigma({ swing: 0.245, long_run: 0.13 }, 6) - near * Math.sqrt(6)) < 1e-12, 'horizonSigma blends when long_run is there')
    assert.equal(horizonSigma({ swing: 0.1 }, 4), 0.1 * 2, 'without it, unchanged')
    assert.deepEqual(sigmaOfProfile({ scales: { swing: { sigma: 0.2 } } }, 0.12), { day: null, swing: 0.2, long: null, long_run: 0.12 })
})

test('longRunSigma: two years of daily returns, spikes capped; normalMove caches and never throws', async () => {
    const { longRunSigma, normalMove, _setIO: setNormal, MIN_DAYS } = await import('../../services/normalMove.service.js')
    // A steady ±1% a day, one 40% crash: the crash is capped, so the measure stays near the steady one.
    const closes = [100]
    for (let i = 0; i < 400; i++) closes.push(closes.at(-1) * (i === 200 ? 0.6 : i % 2 ? 1.01 : 0.99))
    const calm = [100]
    for (let i = 0; i < 400; i++) calm.push(calm.at(-1) * (i % 2 ? 1.01 : 0.99))
    const steady = longRunSigma(calm)
    const withCrash = longRunSigma(closes)
    assert.ok(withCrash < 0.1, `the crash is capped (${withCrash})`)
    assert.ok(Math.abs(withCrash - steady) < 0.01, 'about the same as without the crash')
    assert.equal(longRunSigma(closes.slice(0, MIN_DAYS - 1)), null, 'too few days')
    const store = new Map()
    let fetched = 0
    setNormal({ now: () => 1e12, cache: { read: async (k) => store.get(k) ?? null, write: async (k, v) => { store.set(k, v) } },
        bars: async () => { fetched++; return closes.map((c, i) => ({ timestamp: i, close: c })) } })
    const a = await normalMove('nvda'), b = await normalMove('NVDA')
    assert.equal(a, withCrash); assert.equal(b, a); assert.equal(fetched, 1, 'the stock once, kept, not fetched again (no market fetch)')
    setNormal({ cache: { read: async () => null, write: async () => {} }, bars: async () => { throw new Error('fmp') } })
    assert.equal(await normalMove('X'), null)
})

test('the market part (§9c step 4): the network\'s ratio with the S&P (moves.js), the normal return = ratio × the market\'s climb', async () => {
    const { normalReturn, marketPart, _setIO: setNormal } = await import('../../services/normalMove.service.js')
    const asked = []
    assert.ok(Math.abs(normalReturn(1.5, 12, 0.07) - 0.105) < 1e-9, 'a year: 1.5 × 7%')
    assert.ok(Math.abs(normalReturn(1, 6, 0.07) - (Math.sqrt(1.07) - 1)) < 1e-9, 'half a year, compounded')
    assert.equal(normalReturn(null, 6, 0.07), null)
    assert.equal(normalReturn(1, 0, 0.07), null)
    setNormal({ ratio: async (sym) => { asked.push(sym); return sym === 'DIS' ? 0.609 : null }, bars: async () => { throw new Error('no prices are fetched') } })
    const p = await marketPart('dis', { annual: 0.07 })
    assert.equal(p.beta, 0.609, 'Disney\'s M_SPY ratio')
    assert.ok(Math.abs(p.annual - 0.609 * 0.07) < 1e-9)
    assert.equal((await marketPart('SPY', { annual: 0.07 })).beta, 1, 'the market is its own market')
    assert.deepEqual(asked, ['DIS'], 'the S&P is not looked up')
    assert.equal(await marketPart('NEW', { annual: 0.07 }), null, 'no ratio in the network: none')
    setNormal({ ratio: async () => { throw new Error('db') } })
    assert.equal(await marketPart('X', { annual: 0.07 }), null, 'never throws')
})
