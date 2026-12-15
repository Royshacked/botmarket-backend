// THE WEEK IS AN UPDATE (docs/design/network-architecture.md §9a): anchors, carry-forward, the dead band, and the ripple.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toPrice, settle, carried, anchorOf, snapOf, seenOf, readOdds, agreeOdds, oddsPrompt, DEAD_BAND, TIME_DAYS } from '../../services/network/odds.js'
import { movedAround, seenByEntity, ripple, RECHECK, MAX_ROUNDS, _setIO as _setRipple } from '../../services/network/ripple.js'

const WEEK = '2026-12-18'
const Q = (id, extra = {}) => ({ id, entity: 'S_45', text: `Will ${id}?`, by: '2027-06-30', answers: [{ key: 'y', label: 'Yes' }, { key: 'n', label: 'No' }], ...extra })
const LAST = (q, p, extra = {}) => ({ question: q, week: '2026-12-12', p, base_rate: 'often', model: 'm', ...extra })

test('toPrice: carried unless there is a reason — new, redo, rechecked, its date close, or news after its anchor', () => {
    const prior = new Map([['a', LAST('a', { y: 0.4, n: 0.6 })], ['b', LAST('b', { y: 0.4, n: 0.6 })], ['c', LAST('c', { y: 0.4, n: 0.6 }, { anchor_week: '2026-12-05' })]])
    const quiet = { now: { happening: [{ text: 'old', as_of: '2026-12-10' }] } }
    const qs = [Q('a'), Q('b', { by: '2027-01-05' }), Q('c'), Q('new')]
    const r = toPrice(qs, { prior, state: quiet, week: WEEK })
    assert.deepEqual(r.price.map(q => q.id), ['b', 'c', 'new'], 'b: within TIME_DAYS; c: news after its anchor (12-05); new: no odds')
    assert.deepEqual(r.carry.map(q => q.id), ['a'])
    assert.ok(TIME_DAYS >= 14)
    const news = { now: { happening: [{ text: 'fresh', as_of: '2026-12-15' }] } }
    assert.deepEqual(toPrice([Q('a')], { prior, state: news, week: WEEK }).price.map(q => q.id), ['a'], 'a dated item after the anchor')
    assert.deepEqual(toPrice([Q('a')], { prior, state: quiet, week: WEEK, recheck: true }).price.map(q => q.id), ['a'], 'a neighbour moved')
    assert.deepEqual(toPrice([Q('a')], { prior, state: quiet, week: WEEK, redo: true }).price.map(q => q.id), ['a'])
})

test('settle: a move inside the dead band, or with no reason, keeps the anchor; a real move is anchored this week', () => {
    const last = LAST('a', { y: 0.4, n: 0.6 }, { anchor_week: '2026-12-05' })
    const seen = { S_10: [0.5, 0.3, 0.4, 0.4] }
    const small = settle({ question: 'a', week: WEEK, p: { y: 0.42, n: 0.58 }, base_rate: 'x', changed: 'a little news' }, last, WEEK, seen)
    assert.deepEqual([small.p, small.anchor_week, small.kept, small.seen], [{ y: 0.4, n: 0.6 }, '2026-12-05', true, seen])
    const noWhy = settle({ question: 'a', week: WEEK, p: { y: 0.6, n: 0.4 }, base_rate: 'x', changed: '  ' }, last, WEEK)
    assert.deepEqual([noWhy.p, noWhy.kept, noWhy.changed], [{ y: 0.4, n: 0.6 }, true, ''], 'a move with no reason is refused: the last odds stand')
    const real = settle({ question: 'a', week: WEEK, p: { y: 0.6, n: 0.4 }, base_rate: 'x', changed: 'the deal was approved on 2026-12-16' }, last, WEEK)
    assert.deepEqual([real.p, real.anchor_week, real.kept], [{ y: 0.6, n: 0.4 }, WEEK, undefined])
    assert.equal(settle({ question: 'n', week: WEEK, p: { y: 0.5, n: 0.5 }, base_rate: 'x', changed: '' }, null, WEEK).anchor_week, WEEK, 'a first pricing is its anchor')
    assert.ok(DEAD_BAND > 0.01 && DEAD_BAND <= 0.05)
})

test('carried: last week\'s numbers, anchor and what it saw, no model call; anchorOf reads a record\'s anchor', () => {
    const last = LAST('a', { y: 0.4, n: 0.6 }, { seen: { X: [0.1, 0.2, 0.3, 0.4] } })
    const c = carried(last, WEEK, 'run_1')
    assert.deepEqual([c.week, c.p, c.anchor_week, c.seen, c.carried, c.runs], [WEEK, { y: 0.4, n: 0.6 }, '2026-12-12', { X: [0.1, 0.2, 0.3, 0.4] }, true, 0])
    assert.equal(anchorOf(c), '2026-12-12')
    assert.equal(anchorOf(null), null)
})

test('the odds step sees its last odds and must say what changed', () => {
    const q = Q('a')
    const text = oddsPrompt({ kind: 'sector', name: 'IT' }, WEEK, { state: { week: WEEK, now: { happening: [], decides: [], undecided: [] }, measured: [], parent_moves: [] }, questions: [q],
        last: new Map([['a', LAST('a', { y: 0.4, n: 0.6 })]]), moved: ['Semiconductors: near win 40% → 55%'] })
    assert.match(text, /LAST ODDS \(set 2026-12-12\): y 40% · n 60%/)
    assert.match(text, /WHAT MOVED AROUND IT SINCE ITS ODDS WERE SET[\s\S]*Semiconductors: near win 40% → 55%/)
    const read = readOdds({ odds: [{ question: 'Q1', base_rate: 'often', reasoning: 'r', changed: 'the chip rule passed on 2026-12-16', p: [{ answer: 'y', p: 0.6 }, { answer: 'n', p: 0.4 }] }] }, [q])
    assert.equal(read.priced.get('a').changed, 'the chip rule passed on 2026-12-16')
    const agreed = agreeOdds([read.priced, read.priced], 1)
    assert.equal(agreed.get('a').changed, 'the chip rule passed on 2026-12-16', 'the reason of the run nearest the median')
})

test('snapOf / seenOf: an entity\'s near and far at the smallest size, for each neighbour', () => {
    assert.deepEqual(snapOf({ near: { win: [0.55, 0.5, 0.4], lose: [0.3, 0.2, 0.1] }, far: null }), [0.55, 0.3, null, null])
    assert.equal(snapOf(null), null)
    const byCode = new Map([['S_45', { code: 'S_45', kind: 'sector', layer: 1, parents: [], under: ['45301020'] }], ['45301020', { code: '45301020', kind: 'industry', layer: 2, parents: ['S_45'], under: [] }]])
    const seen = seenOf(byCode.get('45301020'), byCode, new Map([['S_45', { near: { win: [0.6, 0, 0], lose: [0.2, 0, 0] } }]]))
    assert.deepEqual(seen, { S_45: [0.6, 0.2, null, null] })
})

test('movedAround: a neighbour moved by RECHECK or more since it was seen; small moves and unknowns are not', () => {
    const seenBy = new Map([['A', { N: [0.4, 0.3, 0.5, 0.2], M: [0.4, 0.3, null, null], U: null }], ['B', { N: [0.42, 0.3, 0.5, 0.2] }]])
    const scored = new Map([['N', { near: { win: [0.46, 0, 0], lose: [0.3, 0, 0] }, far: { win: [0.5, 0, 0], lose: [0.2, 0, 0] } }], ['M', { near: { win: [0.42, 0, 0], lose: [0.3, 0, 0] } }]])
    const r = movedAround(seenBy, scored, new Map([['N', 'Neighbour']]))
    assert.deepEqual([...r.keys()], ['A'], 'B saw N at 42%: a 4-point move is under RECHECK')
    assert.deepEqual(r.get('A'), ['Neighbour: near win 40% → 46%'])
    assert.ok(RECHECK >= 0.03 && RECHECK <= 0.1)
})

test('seenByEntity: what each entity saw, from its latest odds', () => {
    const qs = [{ id: 'a', entity: 'A' }, { id: 'b', entity: 'A' }, { id: 'c', entity: 'B' }]
    const odds = new Map([['a', { seen: { N: [1, 0, null, null] } }], ['c', {}]])
    assert.deepEqual([...seenByEntity(qs, odds)], [['A', { N: [1, 0, null, null] }]])
})

test('ripple: scores, re-prices who saw a neighbour move, repeats until nothing moves; the round guard stops a loop', async () => {
    const calls = []
    let near = 0.4
    const state = (week) => [{ entity: 'A', week, scored: { near: { win: [0.5, 0, 0], lose: [0.2, 0, 0] } } }, { entity: 'N', week, scored: { near: { win: [near, 0, 0], lose: [0.2, 0, 0] } } }]
    let seenA = { N: [0.4, 0.2, null, null] }
    _setRipple({
        read: async (r) => (r === 'entity' ? [{ code: 'A', name: 'A' }, { code: 'N', name: 'N' }] : r === 'state' ? state(WEEK)
            : r === 'question' ? [{ id: 'a', entity: 'A', asked_week: '2026-12-12', status: 'open' }] : [{ question: 'a', week: WEEK, seen: seenA }]),
        score: async () => { calls.push('score') },
        odds: async (week, o) => { calls.push(`odds:${[...o.recheck.keys()].join(',')}`); seenA = { N: [near, 0.2, null, null] }; return { moved: 1, cost_usd: 0.01 } },
        influences: async () => { calls.push('map'); return { questions: 0, cost_usd: 0 } },
    })
    near = 0.5   // N moved 10 points since A was priced
    const r = await ripple(WEEK)
    assert.deepEqual(calls, ['score', 'odds:A', 'map', 'score'], 'rechecked once, then settled: A now saw N where it is')
    assert.deepEqual([r.rounds, r.rechecked, r.settled], [1, 1, true])
    // A loop that never settles stops at the guard, logged, scored.
    calls.length = 0
    seenA = { N: [0.1, 0.2, null, null] }   // A never catches up: N keeps moving away from what it saw
    _setRipple({ odds: async () => { calls.push('odds'); return { moved: 1, cost_usd: 0 } } })
    const loop = await ripple(WEEK, { rounds: 3 })
    assert.deepEqual([loop.rounds, loop.settled], [3, false])
    assert.equal(calls.filter(c => c === 'odds').length, 3)
    assert.equal(calls.at(-1), 'score', 'scored after the guard stops it')
    assert.ok(MAX_ROUNDS >= 3)
    // Nothing moved past its dead band: settled after one round.
    calls.length = 0
    _setRipple({ odds: async () => { calls.push('odds'); return { moved: 0, cost_usd: 0 } } })
    const still = await ripple(WEEK)
    assert.deepEqual([still.rounds, still.settled], [1, true])
    // apply: false touches nothing; an error stops it, logged.
    assert.deepEqual((await ripple(WEEK, { apply: false })).settled, true)
    _setRipple({ score: async () => { throw new Error('db') } })
    assert.equal((await ripple(WEEK)).settled, false)
})
