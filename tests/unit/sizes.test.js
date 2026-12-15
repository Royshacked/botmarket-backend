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

test('sizeMoves: a kind sized by its move reads ¼σ / ½σ / 1σ; the rest, or no σ, words only (null)', () => {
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
    _setIO({ profile: async () => ({ scales: { swing: { sigma: 0.1 } } }) })
    const m = await windowMoves({ code: 'C_X', kind: 'company', facts: { symbol: 'X' } }, scored, '2026-12-12')
    assert.ok(m.near.large > 0.2 && m.near.large < 0.26, `6 months: ${m.near.large}`)
    assert.ok(m.far.large > m.near.large)
    assert.deepEqual(await windowMoves({ code: '45301020', kind: 'industry', facts: {} }, scored, '2026-12-12'), { near: null, far: null })
    _setIO({ profile: async () => null })
    assert.deepEqual(await windowMoves({ code: 'C_X', kind: 'company', facts: { symbol: 'X' } }, scored, '2026-12-12'), { near: null, far: null })
    _setIO({ profile: async () => { throw new Error('down') } })
    assert.deepEqual(await windowMoves({ code: 'C_X', kind: 'company', facts: { symbol: 'X' } }, scored, '2026-12-12'), { near: null, far: null })
})
