// THE LABS' SHARED STATS (services/labStats.util.js — moved out of hotlistBacktest.service when the Hotlist was deleted,
// 2026-11-29). The cases moved with them from hotlistBacktest.test.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { beatSurprise, BEAT_MIN, distribution, groupStats } from '../../services/labStats.util.js'

test('beatSurprise: an EPS beat of 5% (and a cent), revenue not missed', () => {
    assert.equal(BEAT_MIN, 0.05)
    assert.deepEqual(beatSurprise({ epsActual: 1.1, epsEstimated: 1, revenueActual: 105, revenueEstimated: 100 }), { surprise: 0.10000000000000009, revenueMissed: false })
    assert.equal(beatSurprise({ epsActual: 1.04, epsEstimated: 1 }), null, 'a 4% beat is no surprise')
    assert.equal(beatSurprise({ epsActual: 0.105, epsEstimated: 0.1 }), null, 'a 5% beat under a cent is noise')
    assert.ok(beatSurprise({ epsActual: -0.1, epsEstimated: -0.3 }), 'a smaller loss than expected is a beat')
    assert.equal(beatSurprise({ epsActual: 1.2, epsEstimated: 1, revenueActual: 95, revenueEstimated: 100 }).revenueMissed, true)
    assert.equal(beatSurprise({ epsActual: 1.2, epsEstimated: 1, revenueActual: null, revenueEstimated: 100 }).revenueMissed, false, 'revenue unknown: EPS decides')
    assert.equal(beatSurprise({ epsActual: 1.2, epsEstimated: null }), null, 'no estimate, no surprise')
    assert.equal(beatSurprise({ epsActual: null, epsEstimated: 1 }), null, 'not reported yet')
    assert.equal(beatSurprise(undefined), null)
})

// Roy, 2026-10-24: "do you have a distribution of the percent profit?"
test('the distribution: percentiles, buckets, and a confidence range that counts each session once', () => {
    const o = (day, ret) => ({ day, outcome: { ret_pct: ret, reached: null, mfe_pct: 1 } })
    const xs = [o('a', -12), o('a', -1), o('a', 1), o('b', 3), o('b', 6), o('b', 11), o('c', 0), o('c', 0.5)]
    const d = distribution(xs)
    assert.deepEqual(d.buckets.map(b => b.n), [1, 0, 0, 1, 3, 1, 1, 1], '≤−10 · −10…−5 · −5…−2 · −2…0 · 0…2 · 2…5 · 5…10 · ≥10 (0 counts up)')
    assert.deepEqual([d.buckets[0].from, d.buckets[0].to, d.buckets.at(-1).from, d.buckets.at(-1).to], [null, -10, 10, null])
    assert.equal(d.buckets.reduce((s, b) => s + b.n, 0), 8)
    assert.equal(d.pcts.p50, 0.75)
    assert.equal(d.sessions, 3)
    // Session means: a −4, b +6.67, c +0.25 → their mean +0.97; the range spans the sessions, not the eight names.
    assert.equal(d.session_mean, 0.97)
    assert.ok(d.ci95[0] < 0 && d.ci95[1] > 5, 'three sessions far apart: a wide range')
    assert.equal(distribution([]), null)
    assert.equal(distribution([o('a', 1)]).ci95, null, 'one session: no range')
    assert.ok(groupStats(xs).dist.pcts.p95 > 6)
    assert.equal(groupStats([]).dist, null)
    assert.deepEqual([groupStats(xs).n, groupStats(xs).up_rate], [8, 62.5])
})
