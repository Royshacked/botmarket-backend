import { test } from 'node:test'
import assert from 'node:assert/strict'

import { needsSplit, splitTrade, splitFactor, restateHisTrades } from '../../services/prometheus/split.js'
import { completeTrade } from '../../services/prometheus/pricing.js'
import { checkTrade } from '../../services/prometheus/model.js'
import { gradeHorizon } from '../../services/prometheus/grading.js'
import { tradeText } from '../../services/prometheus/view.js'

// His trades through a stock split (prometheus-company-layer.md §11 step 5).

const TODAY = '2026-12-04'
const SIGMA = { swing: 0.1 }
const oddsOf = (id, o) => ({ 'n_print|beat': 0.6, 'n_print|miss': 0.4 })[`${id}|${o}`] ?? null
const INPUT = { run_id: 'run_1', network_call: null, street: { consensus: 120, high: 160, low: 80, median: 118 }, price: 100, sigma: SIGMA,
    paths: [{ node_id: 'n_print', option: 'beat', p: 0.6, effect: 2 }, { node_id: 'n_print', option: 'miss', p: 0.4, effect: -2 }],
    calendar: [{ date: '2027-03-01', kind: 'question', what: 'Does the print beat?', node_id: 'n_print' }] }
function trade() {
    const r = completeTrade({ horizons: [{ ends_on: '2027-06-04', decided_by: 'the Q2 print', conviction: 'medium', breaks: 'a miss', scenarios: [
        { key: 'beat', label: 'beat', direction: 'up', p: 0.6, answers: [{ node_id: 'n_print', option: 'beat' }], forward_metric: 6, multiple: 22 },
        { key: 'miss', label: 'miss', direction: 'down', p: 0.3, answers: [{ node_id: 'n_print', option: 'miss' }], forward_metric: 4, multiple: 16 },
        { key: 'rest', label: 'rest', direction: 'flat', p: 0.1, answers: [] }] }], questions: ['n_print'], why: 'w', story: 's', searched: 'its filings and news' },
    { symbol: 'ACME', today: TODAY, made_at: `${TODAY}T10:00:00.000Z`, model: 'gpt-6-luna', trigger: { kind: 'named' }, state: { price: 100, sigma: SIGMA, input: INPUT }, base: { price: 100, fwd: { pe: 5 } }, oddsOf })
    assert.equal(r.ok, true, r.reason)
    return { ...r.value, id: 'trd_00000000-0000-4000-8000-000000000001', status: 'live' }
}
const SPLIT = { symbol: 'ACME', date: '2026-12-10', ratio: 4, numerator: 4, denominator: 1 }
const NOW = '2026-12-10T15:00:00.000Z'

test('a split restates every per-share number ÷ the ratio as a new trade state; verdicts, odds and σ stay; the store accepts it', () => {
    const t = trade()
    const n = splitTrade(t, SPLIT, NOW)
    assert.equal(n.prev, t.id)
    assert.notEqual(n.id, t.id)
    assert.deepEqual([n.model, n.trigger.kind, n.split_through, n.made_at, n.modeled_at], ['code', 'split', '2026-12-10', NOW, t.made_at])
    assert.equal(n.input.price, 25)
    assert.deepEqual(n.input.street, { consensus: 30, high: 40, low: 20, median: 29.5 })
    const [h0, h1] = [t.horizons[0], n.horizons[0]]
    assert.equal(h1.pt, Math.round(h0.pt / 4 * 100) / 100)
    assert.ok(h1.pt_low <= h1.pt && h1.pt <= h1.pt_high)
    assert.deepEqual([h1.verdict, h1.band, h1.implied_pct, h1.sigma_pct], [h0.verdict, h0.band, h0.implied_pct, h0.sigma_pct])
    assert.equal(h1.scenarios[0].price, Math.round(h0.scenarios[0].price / 4 * 100) / 100)
    assert.equal(h1.scenarios[0].forward_metric, 1.5)
    assert.equal(h1.scenarios[0].p, h0.scenarios[0].p)
    const c = checkTrade(n)
    assert.equal(c.ok, true, c.reason)
    assert.equal(c.value.split_through, '2026-12-10', 'the store keeps the mark')
    assert.match(tradeText(c.value), /restated 2026-12-10 for a stock split/)
})

test('once per split, and only for numbers set before the split day', () => {
    const t = trade()
    assert.equal(needsSplit(t, SPLIT), true)
    assert.equal(splitTrade({ ...t, split_through: '2026-12-10' }, SPLIT, NOW), null, 'through it already')
    assert.equal(splitTrade({ ...t, made_at: '2026-12-11T10:00:00.000Z', modeled_at: '2026-12-11T10:00:00.000Z' }, SPLIT, NOW), null, 'modelled after: post-split numbers')
    // A code reprice saved after the split on a model from before it is still pre-split: modeled_at decides.
    assert.equal(needsSplit({ ...t, made_at: '2026-12-11T10:00:00.000Z', modeled_at: t.made_at }, SPLIT), true)
    assert.equal(needsSplit(t, { ...SPLIT, ratio: 0 }), false)
    // A reverse split (1-for-10) multiplies.
    assert.equal(splitTrade(t, { ...SPLIT, ratio: 0.1, numerator: 1, denominator: 10 }, NOW).input.price, 1000)
})

test('the grades: a PT said before a split is read in today\'s shares (the bars are split-adjusted)', () => {
    assert.equal(splitFactor({}), 1)
    assert.equal(splitFactor({ splits: [{ date: '2026-12-10', ratio: 4 }, { date: '2027-03-01', ratio: 2 }] }), 8)
    const day = (d, c) => ({ timestamp: Date.parse(`${d}T20:00:00Z`), close: c, high: c, low: c })
    const stock = [day('2027-01-04', 25), day('2027-01-05', 26), day('2027-01-06', 28), day('2027-01-07', 27)]
    const spy = [day('2027-01-04', 400), day('2027-01-05', 400), day('2027-01-06', 400), day('2027-01-07', 400)]
    const T = { id: 'trd_a', symbol: 'ACME', made_at: '2027-01-04T15:00:00.000Z', splits: [{ date: '2027-01-02', ratio: 4 }] }
    const g = gradeHorizon(T, { ends_on: '2027-01-06', verdict: 'buy', pt: 108 }, stock, spy, '2027-01-08')
    assert.deepEqual([g.pt, g.pt_split_adjusted, g.split_factor, g.pt_touched, g.pt_at_end], [108, 27, 4, '2027-01-06', true])
    assert.equal(gradeHorizon({ ...T, splits: [] }, { ends_on: '2027-01-06', verdict: 'buy', pt: 108 }, stock, spy, '2027-01-08').pt_touched, null, 'unadjusted it would never touch')
})

test('restateHisTrades: saves the restated state, marks his earlier states, queues a re-model; a failure is one name\'s', async () => {
    const t = trade()
    const saved = [], marked = [], queued = []
    const deps = {
        live: async (s) => (s === 'ACME' ? t : s === 'BOOM' ? (() => { throw new Error('db down') })() : null),
        save: async (x) => { saved.push(x); return { ok: true } },
        mark: async (s, sp, before) => { marked.push([s, sp.date, before]); return 2 },
        queue: async (s, c) => { queued.push([s, c]); return { ok: true } },
        now: () => new Date(NOW),
    }
    const out = await restateHisTrades([SPLIT, { ...SPLIT, symbol: 'NONE' }, { ...SPLIT, symbol: 'BOOM' }, { symbol: 'BAD', ratio: 0 }], deps)
    assert.deepEqual(out, [{ symbol: 'ACME', date: '2026-12-10', restated: true, marked: 2, queued: true }])
    assert.equal(saved[0].input.price, 25)
    assert.equal(marked[0][0], 'ACME')
    assert.match(queued[0][1], /ACME split 4-for-1 on 2026-12-10 .*pre-split dollars/)
    // Already through: no save, no queue; an earlier state still unmarked gets its mark.
    const again = await restateHisTrades([SPLIT], { ...deps, live: async () => ({ ...t, split_through: '2026-12-10' }), mark: async () => 0 })
    assert.deepEqual(again, [])
    // A refused save (a racing run): nothing queued.
    const raced = await restateHisTrades([SPLIT], { ...deps, save: async () => ({ ok: false, reason: 'stale' }), mark: async () => 0 })
    assert.deepEqual(raced, [])
})

test('revenue and EBITDA are company totals: only a P/E scenario\'s forward metric moves; a reprice read after the split is not divided again (CR 2026-12-05)', () => {
    const t = trade()
    const h0 = t.horizons[0]
    const ev = { ...t, horizons: [{ ...h0, scenarios: h0.scenarios.map((s, i) => (i === 0 ? { ...s, method: 'ev_sales', forward_metric: 5000, valued: { multiple: 3, forward_metric: 5000 } } : s)) }] }
    const n = splitTrade(ev, SPLIT, NOW)
    assert.deepEqual([n.horizons[0].scenarios[0].forward_metric, n.horizons[0].scenarios[0].valued.forward_metric], [5000, 5000])
    assert.equal(n.horizons[0].scenarios[0].price, Math.round(h0.scenarios[0].price / 4 * 100) / 100, 'its price still moves')
    assert.equal(n.horizons[0].scenarios[1].forward_metric, 1, 'a P/E one (4 → 1)')
    const before = splitTrade({ ...t, repriced: { at: '2026-12-08T10:00:00.000Z', price: 104 } }, SPLIT, NOW)
    const after = splitTrade({ ...t, repriced: { at: '2026-12-10T12:00:00.000Z', price: 26 } }, SPLIT, NOW)
    assert.deepEqual([before.repriced.price, after.repriced.price], [26, 26])
})

test('the Book\'s set-day marks from before a split: restated once; one read after the split day is stamped, not divided (CR 2026-12-05)', async () => {
    const { restateMarksForSplit } = await import('../../services/houseBook.service.js')
    const rows = [
        { key: 'ACME|a', symbol: 'ACME', day: '2026-11-02', price: 400, tried_at: Date.parse('2026-11-03T00:00:00Z') },
        { key: 'ACME|b', symbol: 'ACME', day: '2026-11-20', price: 100, tried_at: Date.parse('2026-12-11T00:00:00Z') },   // read after: adjusted
        { key: 'ACME|c', symbol: 'ACME', day: '2026-12-11', price: 26, tried_at: Date.parse('2026-12-11T00:00:00Z') },    // after the split
        { key: 'ACME|d', symbol: 'ACME', day: '2026-10-01', price: null, tried_at: 0 },                                  // a miss
    ]
    const match = (r, q) => Object.entries(q).every(([k, v]) => k === '$or' ? v.some(o => match(r, o))
        : v && typeof v === 'object' ? ('$lt' in v ? r[k] < v.$lt : '$exists' in v ? (r[k] !== undefined) === v.$exists : false) : r[k] === v)
    const db = { collection: () => ({
        find: (q) => ({ toArray: async () => rows.filter(r => match(r, q)).map(r => ({ ...r })) }),
        updateOne: async (q, { $set }) => { const r = rows.find(x => match(x, q)); if (r) Object.assign(r, $set); return { matchedCount: r ? 1 : 0 } },
    }) }
    assert.equal(await restateMarksForSplit(SPLIT, db), 1)
    assert.deepEqual(rows.map(r => [r.price, r.split_through ?? null]), [[100, '2026-12-10'], [100, '2026-12-10'], [26, null], [null, '2026-12-10']])
    assert.equal(await restateMarksForSplit(SPLIT, db), 0, 'once')
    assert.equal(rows[0].price, 100)
})
