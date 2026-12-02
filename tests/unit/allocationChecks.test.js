// A BOOK'S ALLOCATION CHECKS (services/allocationChecks.service.js; atlas-on-network.md §10 step 6): hard limits go back to
// Atlas (the go step refuses), the story limit and a crisis flag are said; each holding carries its part, sleeve, story and
// the call at entry.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { checkPlan, maxFallOf, bookFields, runChecks, callAtEntry, _setDeps, MIN_POSITION, SPLIT_TOLERANCE, STRESSES, windowReturn, ownBeta, stressMoves, REPLAY_SLACK_DAYS, cashShareOf } from '../../services/allocationChecks.service.js'
import { leadCall } from '../../services/situation/networkView.js'
import { bookOfIdea } from '../../api/trade-ideas/tradeIdeas.service.js'
import { _sizePlan } from '../../services/agents/portfolio.agent.service.js'

const SPLIT = { core: 0.8, tactical: 0.2, window: 'far' }
const idea = (asset, weight, part, sleeve = null) => ({ asset, weight, part, sleeve })

test('maxFallOf: the mandate\'s drawdown in its own words; none is null', () => {
    assert.equal(maxFallOf({ riskTolerance: 'can handle 20% drawdown' }), 0.2)
    assert.equal(maxFallOf({ drawdown: '30%' }), 0.3)
    assert.equal(maxFallOf({ riskTolerance: 'moderate' }), null)
    assert.equal(maxFallOf(null), null)
    assert.equal(maxFallOf({ riskTolerance: '150%' }), null)
})

test('bookFields: part, sleeve, story as written; anything malformed is null', () => {
    assert.deepEqual(bookFields({ book: { part: 'Tactical ', sleeve: ' 45301020 ', story: '  rides capex  ' } }), { part: 'tactical', sleeve: '45301020', story: 'rides capex' })
    assert.deepEqual(bookFields({ book: { part: 'satellite', sleeve: 7 } }), { part: null, sleeve: null, story: null })
    assert.deepEqual(bookFields({}), { part: null, sleeve: null, story: null })
})

test('a clean book: no blocking, the stress said with the limit', () => {
    const moves = { VTI: { 2020: { ret: -0.34, how: 'replay' }, 2022: { ret: -0.2, how: 'replay' } }, SMH: { 2020: { ret: -0.3, how: 'replay' }, 2022: { ret: -0.4, how: 'replay' } } }
    const r = checkPlan({ ideas: [idea('VTI', 0.8, 'core'), idea('SMH', 0.2, 'tactical', '45301020')], split: SPLIT, moves, maxFall: 0.4 })
    assert.deepEqual(r.blocking, [])
    assert.deepEqual(r.parts, { core: 0.8, tactical: 0.2 })
    assert.match(r.notes[0], /Stressed on each holding's own prices: the 2020 crash −33%, the 2022 bear market −24%, inside the 40% the mandate allows\.$/)
    assert.deepEqual(r.stress.map(x => x.fall), [0.332, 0.24])
    assert.equal(r.notes.length, 1, 'all replayed: nothing more to say')
})

test('HARD: an unmarked part, the split missed past the tolerance, a holding under 2%, a stress past the limit', () => {
    const unmarked = checkPlan({ ideas: [idea('VTI', 0.8, 'core'), idea('SMH', 0.2, null)], split: SPLIT })
    assert.match(unmarked.blocking[0], /Mark every holding's part — "core" or "tactical" — on the plan \(missing: SMH\)/)
    const off = checkPlan({ ideas: [idea('VTI', 0.6, 'core'), idea('SMH', 0.4, 'tactical')], split: SPLIT })
    assert.match(off.blocking[0], /Of the money in holdings, the core is 60% and the tactical part 40%; THE BOOK'S SPLIT is core 80% \/ tactical 20% \(cash sits outside it\)/)
    const within = checkPlan({ ideas: [idea('VTI', 0.8 - SPLIT_TOLERANCE + 0.01, 'core'), idea('SMH', 0.2 + SPLIT_TOLERANCE - 0.01, 'tactical')], split: SPLIT })
    assert.equal(within.blocking.length, 0, 'inside the tolerance')
    const small = checkPlan({ ideas: [idea('VTI', 0.985, 'core'), idea('X', 0.015, 'core')] })
    assert.match(small.blocking[0], /X 1\.5% of the book — under the 2% minimum/)
    assert.ok(MIN_POSITION === 0.02)
    const risky = checkPlan({ ideas: [idea('TSLA', 0.7, 'tactical'), idea('BND', 0.3, 'core')], moves: { TSLA: { 2020: { ret: -0.6, how: 'replay' }, 2022: { ret: -0.68, how: 'replay' } }, BND: { 2020: { ret: 0.01, how: 'replay' }, 2022: { ret: -0.17, how: 'replay' } } }, maxFall: 0.2 })
    assert.match(risky.blocking[0], /The 2022 bear market, replayed on each holding's own prices, takes the book down about 53% — past the 20% the mandate allows \(most of it: TSLA, BND\)/)
    assert.deepEqual(risky.stress[0].worst, ['TSLA'], 'a holding that rose is not among what fell')
    assert.equal(risky.stress.length, STRESSES.length)
})

test('weights are read as shares of the book whatever they sum to; a holding stressed by its beta or as the market is said', () => {
    const r = checkPlan({ ideas: [idea('A', 4, 'core'), idea('B', 1, 'tactical'), idea('C', 1, 'tactical')], split: { core: 0.67, tactical: 0.33 },
        moves: { A: { 2020: { ret: -0.3, how: 'replay' }, 2022: { ret: -0.2, how: 'replay' } }, C: { 2020: { ret: -0.51, how: 'beta', beta: 1.5 }, 2022: { ret: -0.375, how: 'beta', beta: 1.5 } } } })
    assert.deepEqual(r.parts, { core: 0.667, tactical: 0.333 })
    assert.ok(r.notes.includes('Not trading then — stressed through its own beta to the market: C (1.50).'))
    assert.ok(r.notes.includes('Too little history for B — stressed as the market.'))
    assert.ok(r.notes.some(n => /the mandate names no limit/.test(n)))
})

test('windowReturn: the first close from the start to the last by the end; a holding that did not trade then is null', () => {
    const rows = [{ date: '2020-02-18', close: 90 }, { date: '2020-02-19', close: 100 }, { date: '2020-03-20', close: 70 }, { date: '2020-03-24', close: 75 }]
    assert.equal(windowReturn(rows, '2020-02-19', '2020-03-23'), 70 / 100 - 1)
    assert.equal(windowReturn(rows.slice(2), '2020-02-19', '2020-03-23'), null, 'listed after the start (past the slack)')
    assert.equal(windowReturn([{ date: '2020-02-25', close: 100 }, { date: '2020-03-23', close: 80 }], '2020-02-19', '2020-03-23').toFixed(6), '-0.200000', `within ${REPLAY_SLACK_DAYS} days`)
    assert.equal(windowReturn([], '2020-02-19', '2020-03-23'), null)
})

// Weekly closes from returns (one row a week suffices: weekly() keeps each week's last).
const series = (rets, start = '2024-01-05') => {
    let v = 100
    const out = [{ date: start, close: v }]
    rets.forEach((r, k) => { v *= 1 + r; out.push({ date: new Date(Date.parse(`${start}T00:00:00Z`) + (k + 1) * 7 * 864e5).toISOString().slice(0, 10), close: v }) })
    return out
}
const market = Array.from({ length: 60 }, (_, k) => 0.02 * Math.sin(k * 1.7))

test('ownBeta: the weekly regression on SPY; too few weeks is null', () => {
    assert.ok(Math.abs(ownBeta(series(market.map(r => 1.5 * r)), series(market)) - 1.5) < 1e-9)
    assert.equal(ownBeta(series(market.slice(0, 20)), series(market)), null)
})

test('stressMoves: the replay when it traded then, else our beta × the fall, else the market', () => {
    const young = stressMoves(series(market.map(r => 0.5 * r)), series(market))
    assert.equal(young['2020'].how, 'beta')
    assert.ok(Math.abs(young['2020'].ret - -0.5 * STRESSES[0].fall) < 1e-9)
    assert.deepEqual(stressMoves(null, null)['2022'], { ret: -STRESSES[1].fall, how: 'market' })
    const old = [{ date: '2020-02-19', close: 100 }, { date: '2020-03-23', close: 98 }, { date: '2022-01-03', close: 110 }, { date: '2022-10-12', close: 88 }]
    const r = stressMoves(old, null)
    assert.deepEqual([r['2020'].how, r['2022'].how], ['replay', 'replay'])
    assert.ok(Math.abs(r['2022'].ret - -0.2) < 1e-9)
})

test('STATED: one story past a third of the tactical part is said, never blocking; a crisis flag is said', () => {
    const stories = { 55101010: [{ node_id: 'fed', question: 'Fed cuts by June?' }], T_nuc: [{ node_id: 'fed', question: 'Fed cuts by June?' }, { node_id: 'smr', question: 'An SMR ordered?' }], 20104010: [{ node_id: 'capex', question: 'Capex up?' }] }
    const r = checkPlan({
        ideas: [idea('VTI', 0.8, 'core'), idea('NEE', 0.08, 'tactical', '55101010'), idea('CCJ', 0.08, 'tactical', 'T_nuc'), idea('ETN', 0.04, 'tactical', '20104010')],
        split: SPLIT, storiesBySleeve: stories, crisis: ['Russell 2000, next 6 months: a 69% chance of a large fall.'],
    })
    assert.deepEqual(r.blocking, [])
    assert.equal(r.stories[0].node_id, 'fed')
    assert.equal(r.stories[0].share, 0.8)
    assert.deepEqual(r.stories[0].assets, ['NEE', 'CCJ'])
    assert.ok(r.notes.some(n => /One story carries 80% of the tactical part — "Fed cuts by June\?" \(NEE, CCJ\)\. The house's limit is about a third/.test(n)))
    assert.ok(!r.notes.some(n => /An SMR ordered/.test(n)), "one sleeve's own driver is not a shared story, however big (CCJ alone is 40%)")
    assert.equal(r.stories.length, 1, 'only the story behind two sleeves')
    assert.equal(r.stories[0].sleeves, 2)
    assert.ok(!r.notes.some(n => /Capex up/.test(n)), 'a story under the limit (20%) is not said')
    assert.ok(r.notes.some(n => /^Crisis flag: Russell 2000/.test(n)))
})

test('the cash held back does not fall: the plan\'s cashShare scales the stress; a malformed share is no cash', () => {
    const moves = { TSLA: { 2020: { ret: -0.5, how: 'replay' }, 2022: { ret: -0.5, how: 'replay' } } }
    const all = checkPlan({ ideas: [idea('TSLA', 1, 'tactical')], moves, maxFall: 0.3 })
    assert.match(all.blocking[0], /takes the book down about 50% — past the 30%/)
    const half = checkPlan({ ideas: [idea('TSLA', 1, 'tactical')], moves, maxFall: 0.3, cashShare: 0.5 })
    assert.deepEqual(half.blocking, [])
    assert.deepEqual(half.stress.map(x => x.fall), [0.25, 0.25])
    assert.match(half.notes[0], /inside the 30% the mandate allows \(with 50% of the book in cash\)\.$/)
    const tight = checkPlan({ ideas: [idea('TSLA', 1, 'tactical')], moves, maxFall: 0.2, cashShare: 0.5 })
    assert.match(tight.blocking[0], /about 25% \(with 50% of the book in cash\) — past the 20%/)
    assert.match(tight.blocking[0], /Resize the holdings first, keeping THE BOOK'S SPLIT: inside each part, less in what fell most .* Only when resizing cannot bring it inside, hold more of the book in cash \(`cashShare` — outside the split\), and say why/)
    for (const bad of ['lots', 1, -0.1, null, undefined, NaN]) assert.equal(cashShareOf(bad), 0, String(bad))
    assert.equal(cashShareOf('0.1'), 0.1)
})

test('cash sits OUTSIDE the split; the cash the industry cap left (ratios under 1) does not fall, and counts in the 2% floor', () => {
    const moves = { A: { 2020: { ret: -0.34, how: 'replay' }, 2022: { ret: -0.25, how: 'replay' } }, B: { 2020: { ret: -0.34, how: 'replay' }, 2022: { ret: -0.25, how: 'replay' } } }
    // The cap left a third in cash: A and B a third each — the book falls about 23%, not 34%.
    const capped = checkPlan({ ideas: [idea('A', 1 / 3, 'core'), idea('B', 1 / 3, 'tactical')], split: { core: 0.5, tactical: 0.5 }, moves, maxFall: 0.25 })
    assert.deepEqual(capped.blocking, [], 'inside 25% once the cap\'s cash counts')
    assert.equal(capped.stress[0].fall, 0.227)
    assert.deepEqual(capped.parts, { core: 0.5, tactical: 0.5 }, 'the split is of the money in holdings')
    assert.match(capped.notes[0], /\(with 33% of the book in cash\)/)
    // A cashShare of 20% with core 80% / tactical 20% of the holdings: the split holds (it does not count the cash).
    const held = checkPlan({ ideas: [idea('A', 0.8, 'core'), idea('B', 0.2, 'tactical')], split: SPLIT, moves, cashShare: 0.2 })
    assert.deepEqual(held.parts, { core: 0.8, tactical: 0.2 })
    assert.ok(!held.blocking.some(b => /SPLIT/.test(b)))
    // The 2% floor is of the WHOLE book: 2.4% of the holdings with half the book in cash is 1.2%.
    const tiny = checkPlan({ ideas: [idea('A', 0.976, 'core'), idea('X', 0.024, 'core')], cashShare: 0.5 })
    assert.match(tiny.blocking[0], /X 1\.2% of the book — under the 2% minimum/)
})

afterEach(() => _setDeps({ split: async () => null, history: async () => null, views: async () => ({}), book: async () => null }))

test('runChecks: reads the split, betas, the forecast; stamps each holding\'s book with its call at entry', async () => {
    const view = { symbol: 'NEE', as_of: '2026-12-01', company: null, themes: [], industries: [{ level: 'sub_industry', code: '55101010', name: 'Electric Utilities', near: null, far: { p_win: 0.66, p_lose: 0.1, call: 'win' } }] }
    _setDeps({
        split: async () => SPLIT, history: async (s) => (s === 'NEE' ? [{ date: '2020-02-19', close: 100 }, { date: '2020-03-23', close: 70 }, { date: '2022-01-03', close: 100 }, { date: '2022-10-12', close: 95 }] : null),
        views: async () => ({ NEE: view }),
        book: async (w) => { assert.equal(w, 'far'); return { win: [{ code: '55101010', paths: [{ node_id: 'fed', question: 'Fed cuts?' }] }], lose: [], market: [] } },
    })
    const plan = { ideas: [{ asset: 'VTI', allocationRatio: 0.8, book: { part: 'core', sleeve: 'S_core', story: 'the market' } }, { asset: 'NEE', allocationRatio: 0.2, book: { part: 'tactical', sleeve: '55101010', story: 'rates down' } }] }
    const r = await runChecks(plan, { mandate: { horizon: '10 years or more', riskTolerance: '40%' } })
    assert.deepEqual(r.blocking, [])
    assert.deepEqual(r.split, { core: 0.8, tactical: 0.2, window: 'far' })
    assert.deepEqual(plan.ideas[1].book, { part: 'tactical', sleeve: '55101010', story: 'rates down', call_at_entry: { on: 'industry', name: 'Electric Utilities', call: 'win', p: 0.66, window: 'far', as_of: '2026-12-01' } })
    assert.equal(plan.ideas[0].book.call_at_entry, null, 'no view, no call')
    assert.deepEqual(r.stories, [], 'one tactical sleeve has no shared story')
    assert.deepEqual(r.stress.map(x => x.fall), [0.332, 0.21], 'NEE replayed (−30%, −5%), VTI as the market (−34%, −25%)')
    assert.ok(r.notes.includes('Too little history for VTI — stressed as the market.'))
    plan.cashShare = 0.5
    assert.deepEqual((await runChecks(plan, { mandate: { riskTolerance: '40%' } })).stress.map(x => x.fall), [0.166, 0.105], "the plan's cashShare is read")
})

test('runChecks: a read that fails leaves its check out and says so; never throws', async () => {
    _setDeps({ split: async () => { throw new Error('x') }, history: async () => { throw new Error('fmp') }, views: async () => { throw new Error('y') }, book: async () => { throw new Error('z') } })
    const r = await runChecks({ ideas: [{ asset: 'VTI', allocationRatio: 1, book: { part: 'core' } }] }, { mandate: null })
    assert.deepEqual(r.blocking, [])
    assert.ok(r.notes.some(n => /^Not checked: the split, SPY's prices \(for the betas\), VTI's prices, the house's forecast on the names, the house's forecast for the book could not be read\./.test(n)))
    assert.equal(r.split, null)
    assert.equal(await runChecks({ ideas: [] }), null)
    assert.equal(callAtEntry(null, 'far', leadCall), null)
})

test('_sizePlan carries the checks on the plan: blocking and parts for the go step, the stated notes under the plan', async () => {
    const plan = await _sizePlan({ ideas: [{ asset: 'A', allocationRatio: 0.5 }, { asset: 'B', allocationRatio: 0.5 }] }, {
        _runChecks: async () => ({ blocking: ['fix it'], notes: ['said'], parts: { core: 1, tactical: 0 }, stress: [], stories: [], split: null }),
    })
    assert.deepEqual(plan.checks.blocking, ['fix it'])
    assert.ok(plan.limits.notes.includes('said'))
})

test('the holding keeps its book, cleaned; a holding without a part or sleeve keeps none', () => {
    const b = bookOfIdea({ part: 'tactical', sleeve: '55101010', story: 'x'.repeat(300), call_at_entry: { on: 'industry', name: 'EU', call: 'win', p: 0.66, window: 'far', as_of: '2026-12-01', junk: 1 }, junk: 2 })
    assert.deepEqual(Object.keys(b), ['part', 'sleeve', 'story', 'call_at_entry'])
    assert.equal(b.story.length, 240)
    assert.deepEqual(b.call_at_entry, { on: 'industry', name: 'EU', call: 'win', p: 0.66, window: 'far', as_of: '2026-12-01' })
    assert.equal(bookOfIdea({ part: 'core', sleeve: 'S', call_at_entry: { call: 'maybe' } }).call_at_entry, null)
    // Bounded: the batch route hands a client's plan here (the Milestone A review).
    const odd = bookOfIdea({ part: 'core', sleeve: 'S', call_at_entry: { on: 'x'.repeat(500), call: 'win', p: 7, as_of: { $gt: '' } } }).call_at_entry
    assert.equal(odd.on.length, 20)
    assert.equal(odd.p, 1)
    assert.equal(odd.as_of, null, 'only a date string')
    assert.equal(bookOfIdea({ story: 'only' }), undefined)
    assert.equal(bookOfIdea(null), undefined)
})
