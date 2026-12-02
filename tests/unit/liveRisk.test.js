import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
    stepTrack, fallFromPeak, fallTriggers, stopFor, coreBand, liveRows, industryOver, weeklyTriggers, FAR_STOP_FACTOR,
} from '../../services/liveRisk.service.js'
import { checkPlan, themeOver } from '../../services/allocationChecks.service.js'
import { _eventSig } from '../../monitoring/themis.monitor.service.js'

// LIVE RISK (atlas-on-network.md §8, step 8; Roy 2026-12-02: far stops √2 wider, the 5/25 band, stops fixed at entry).

// ── R1 ────────────────────────────────────────────────────────────────────────

test('R1: the index moves on each holding\'s own price — a tranche or a sale is never a gain or a loss', () => {
    const h = (id, price, value, side = 'long') => ({ id, price, value, side })
    let t = stepTrack(null, [h('a', 100, 5_000), h('b', 50, 5_000)], 1)
    assert.deepEqual([t.index, t.peak], [1, 1])
    t = stepTrack(t, [h('a', 110, 5_500), h('b', 55, 5_500)], 2)                        // +10% each
    assert.equal(t.index, 1.1)
    t = stepTrack(t, [h('a', 110, 11_000), h('b', 55, 11_000)], 3)                      // a tranche doubled both, prices flat
    assert.equal(t.index, 1.1, 'the new money did not count as a gain')
    t = stepTrack(t, [h('a', 88, 8_800), h('b', 44, 8_800)], 4)                         // −20%
    assert.equal(t.index, 0.88)
    assert.equal(t.peak, 1.1, 'the high-water mark stays')
    assert.equal(Math.round(fallFromPeak(t) * 100), 20)
    t = stepTrack(t, [h('a', 88, 8_800)], 5)                                            // b stopped out and left, a flat
    assert.equal(t.index, 0.88, 'a holding that left took its loss with it, day by day — its exit is not a gain')
    assert.deepEqual(Object.keys(t.prices), ['a'])
})

test('R1: a holding not read sits the step out and keeps its price; a short gains as it falls; an empty read leaves the track', () => {
    let t = stepTrack(null, [{ id: 'a', price: 100, value: 1_000, side: 'long' }, { id: 's', price: 50, value: 1_000, side: 'short' }], 1)
    t = stepTrack(t, [{ id: 'a', price: null, value: 0, side: 'long' }, { id: 's', price: 45, value: 900, side: 'short' }], 2)
    assert.equal(t.index, 1.1, 'the short gained 10%; the unread long is not a fall')
    assert.equal(t.prices.a, 100, 'its last price kept for the next read')
    assert.equal(stepTrack(t, [], 3), t)
    const legacy = { index: 0.95, peak: 1, value: 10, cost: 10 }                     // a record from before the per-holding step
    const next = stepTrack(legacy, [{ id: 'a', price: 100, value: 1_000, side: 'long' }], 4)
    assert.deepEqual([next.index, next.peak, next.prices], [0.95, 1, { a: 100 }], 'it carries on from where it was')
})

test('R1: the two lines against the mandate\'s limit — two-thirds says it, the limit de-risks; labels stable for the ratchet', () => {
    const at = (fall) => ({ index: 1 - fall, peak: 1 })
    assert.deepEqual(fallTriggers(at(0.10), 0.20), [])
    const warn = fallTriggers(at(0.14), 0.20)
    assert.equal(warn[0].severity, 'medium')
    assert.match(warn[0].label, /past two-thirds of the 20% it may fall/)
    const lim = fallTriggers(at(0.21), 0.20)
    assert.equal(lim[0].severity, 'high')
    assert.match(lim[0].label, /the tactical part first, the core last/)
    assert.equal(_eventSig(fallTriggers(at(0.15), 0.20)), _eventSig(fallTriggers(at(0.16), 0.20)), 'a deeper fall in the same band does not re-ring')
    assert.match(fallTriggers(at(0.16), 0.20)[0].detail, /16% below its peak/)
    assert.deepEqual(fallTriggers(at(0.5), null), [], 'no limit stated, nothing to measure')
})

// ── R2 ────────────────────────────────────────────────────────────────────────

test('R2: a tactical stop is the house\'s quarterly-scale stop, √2 wider on a far-window book; none without a profile', async () => {
    const levels = async () => ({ enough: true, stop: { pct: 0.1 } })
    assert.deepEqual(await stopFor('XYZ', 100, { window: 'near', deps: { levels } }), { price: 90, pct: 0.1 })
    const far = await stopFor('XYZ', 100, { window: 'far', deps: { levels } })
    assert.equal(far.pct, Math.round(0.1 * FAR_STOP_FACTOR * 10000) / 10000)
    assert.equal(far.price, 85.86)
    assert.equal(await stopFor('XYZ', 100, { deps: { levels: async () => ({ enough: false }) } }), null)
    assert.equal(await stopFor('XYZ', 0, { deps: { levels } }), null)
})

// ── R3 ────────────────────────────────────────────────────────────────────────

test('R3: the core\'s band is 5/25 — the tighter of ±5pt and a quarter of its target', () => {
    assert.equal(coreBand(0.5), 0.05)
    assert.equal(coreBand(0.1), 0.025)
    assert.equal(coreBand(0.8), 0.05)
})

test('R3: only holdings IN POSITION count, at their live weight, with their part and sleeve', () => {
    const rows = liveRows({ ideas: [
        { asset: 'VOO', status: 'long', actualWeight: 0.6, book: { part: 'core', sleeve: 'us_large' } },
        { asset: 'URA', status: 'long', actualWeight: 0.4, book: { part: 'tactical', sleeve: 'T_nuclear' } },
        { asset: 'NEW', status: 'waiting', actualWeight: null },
    ] })
    assert.deepEqual(rows.map(r => [r.asset, r.allocationRatio, r.book.part]), [['VOO', 0.6, 'core'], ['URA', 0.4, 'tactical']])
})

test('R3: an industry, or a theme through its members, past a third of the book', () => {
    const rows = [{ asset: 'CEG', weight: 0.2 }, { asset: 'VST', weight: 0.2 }, { asset: 'VOO', weight: 0.6 }]
    const over = industryOver(rows, { CEG: { code: '551', name: 'Electric Utilities' }, VST: { code: '551', name: 'Electric Utilities' } })
    assert.deepEqual(over.map(o => [o.industry, Math.round(o.weight * 100), o.assets]), [['Electric Utilities', 40, ['CEG', 'VST']]])
    const themes = themeOver([{ asset: 'URA', weight: 0.2, sleeve: 'T_nuclear' }, { asset: 'BWXT', weight: 0.15, sleeve: 'T_nuclear' }, { asset: 'VOO', weight: 0.65, sleeve: 'us_large' }])
    assert.deepEqual(themes.map(t => [t.sleeve, t.assets]), [['T_nuclear', ['URA', 'BWXT']]])
})

test('R3: the weekly triggers — a stress past the limit, a cap, a story, the core off its band; stable labels', () => {
    const checks = {
        stress: [{ id: '2020', label: 'the 2020 crash', fall: 0.24, worst: ['URA'] }, { id: '2022', label: 'the 2022 bear market', fall: 0.1, worst: [] }],
        themes: [{ sleeve: 'T_nuclear', weight: 0.4, assets: ['URA', 'BWXT'] }],
        stories: [{ question: 'Does a reactor start?', share: 0.5, assets: ['URA', 'PWR'] }],
        parts: { core: 0.4 }, split: { core: 0.5, tactical: 0.5 },
    }
    const t = weeklyTriggers({ checks, capped: [{ industry: 'Electric Utilities', weight: 0.4, assets: ['CEG'] }], maxFall: 0.2 })
    assert.deepEqual(t.map(x => x.kind), ['limits', 'limits', 'limits', 'limits', 'rebalance'])
    assert.match(t[0].label, /the 2020 crash, replayed on the live book, falls past the 20%/)
    assert.match(t[2].label, /the nuclear theme holds more than a third of the book through its members/)
    assert.match(t[4].label, /outside its band around 50%/)
    assert.deepEqual(weeklyTriggers({ checks: { ...checks, stress: [], themes: [], stories: [], parts: { core: 0.47 } }, maxFall: 0.2 }), [], 'inside the band: quiet')
    assert.deepEqual(weeklyTriggers({ checks: { ...checks, stress: [], themes: [], stories: [], parts: { core: 0 } }, maxFall: 0.2, marked: false }), [],
        'a book with holdings not marked core or tactical has no band to be outside of')
})

test('the build refuses a theme past a third of the book through its members (deferred from step 6)', () => {
    const out = checkPlan({ ideas: [
        { asset: 'URA', weight: 0.2, part: 'tactical', sleeve: 'T_nuclear_power_companies' },
        { asset: 'BWXT', weight: 0.2, part: 'tactical', sleeve: 'T_nuclear_power_companies' },
        { asset: 'VOO', weight: 0.6, part: 'core', sleeve: 'us_large' },
    ] })
    assert.ok(out.blocking.some(b => /The nuclear power companies theme holds 40% of the book through its members \(URA, BWXT\)/.test(b)), out.blocking.join(' | '))
    assert.deepEqual(out.themes.map(t => t.sleeve), ['T_nuclear_power_companies'])
})
