// ONE MEANING OF A WIN (services/situation/value.js; network-architecture.md §5, step 4): influences on own value, the answer
// that means as today pushes nothing, a call has its size, an answered question is part of today.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { oddsOwn, ownNodes, influenceAll, scoreValue, callOf, splitOf, SIZES } from '../../services/situation/value.js'
import { branchList, mapPrompt, mapBranches, scoreIndustries, _setIO as setMapIO } from '../../services/situation/industries.js'
import { runsFor } from '../../services/situation/models.js'
import { saveOdds, _setDeps as setStore, _resetIndexes, OWN_QUESTIONS, EVENT_LOG } from '../../services/situation/groupStore.js'

const asOf = '2026-12-11', BANKS = '40101015', SPY = 'M_SPY'
const TARGETS = [{ code: BANKS, name: 'Regional Banks', level: 'sub_industry' }, { code: SPY, name: 'S&P 500', level: 'market' }]
const own = (o = {}) => ({ question_id: 'own_1', entity: BANKS, question: 'Will deposit costs fall by June?', today: 'they fall 5bp a quarter', as_today: 'same', resolve_by: '2027-03-31', why: 'margins',
    options: [{ key: 'faster', label: 'Faster', moves: 'up', size: 'medium' }, { key: 'same', label: 'As now', moves: 'none', size: 'none' }, { key: 'rise', label: 'They rise', moves: 'down', size: 'small' }],
    odds: { p: { faster: 0.65, same: 0.15, rise: 0.2 } }, ...o })
const node = (id, options, extra = {}) => ({ node_id: id, tree: id, layer: 'macro', status: 'live', kind: 'open', question: `${id}?`, resolve_by: '2027-02-01', given: null, options, ...extra })
const opt = (key, p, effects = []) => ({ key, label: key, p, effects })
const on = (direction, bucket = 'medium', code = BANKS) => ({ code, direction, bucket, why: 'w', starts: 'now', lasts: 'quarters' })

test('oddsOwn: the group\'s state and each question\'s today go to the odds step; the odds come back by the answers\' keys', async () => {
    let seen
    const state = { as_of: asOf, now: [{ as_of: asOf, tag: 'fact', text: 'Margins widened.' }], decides: [], undecided: [], with_sector: '' }
    const give = async (o) => { seen = o; return { ok: true, odds: new Map([['own_1', { p: [0.6, 0.3, 0.1], confidence: 'high', reasoning: 'r', base_rate: null }]]), gaps: [], cost_usd: 0.01 } }
    const r = await oddsOwn({ word: 'industry', name: 'Regional Banks' }, asOf, state, [own()], give)
    assert.deepEqual(r.odds.get('own_1').p, { faster: 0.6, same: 0.3, rise: 0.1 })
    assert.ok(seen.text.includes('Margins widened.') && seen.questions[0].question.includes('they fall 5bp a quarter'))
    assert.ok(!/65%|0\.65/.test(seen.text + seen.questions[0].question), 'its own odds are never shown back (the circle guard)')
    assert.deepEqual([(await oddsOwn({}, asOf, state, [], give)).odds.size, (await oddsOwn({ word: 'x', name: 'x' }, asOf, state, [own()], async () => ({ ok: false, reason: 'down' }))).ok], [0, false])
})

test('ownNodes: an answer moves its group as the question says; as today moves nothing; no odds, no node', () => {
    const [n, ...rest] = ownNodes([own(), own({ question_id: 'own_2', odds: null })])
    assert.equal(rest.length, 0)
    assert.deepEqual(n.options.map(o => [o.p, o.effects.map(e => [e.code, e.direction, e.bucket])]), [[0.65, [[BANKS, 'up', 'medium']]], [0.15, []], [0.2, [[BANKS, 'down', 'small']]]])
    assert.deepEqual([n.frame.today, n.layer], ['same', BANKS])
})

test('scoreValue: as today pushes nothing even when an old effect sits on it; each size has its own odds; an answered question is part of today', () => {
    const held = node('rates', [opt('stay', 0.9, [on('down')]), opt('cut', 0.1, [on('up')])], { frame: { now: '5.08%', today: 'stay', topic: null, sides: null } })
    const row = (nodes, mine = [], o = {}) => scoreValue(nodes, [], mine, TARGETS, { asOf, samples: 4000, ...o }).find(r => r.code === BANKS)
    assert.equal(row([held]).p_lose, 0)
    assert.ok(Math.abs(row([held]).p_win - 0.1) < 0.03)
    const r = row([], ownNodes([own()]))
    assert.ok(Math.abs(r.sizes.medium.p_win - 0.65) < 0.03 && r.sizes.medium.p_lose === 0, 'the small loss is no medium one')
    assert.ok(Math.abs(r.p_lose - 0.2) < 0.03 && r.sizes.small.p_lose === r.p_lose && r.sizes.large.p_win === 0)
    assert.deepEqual([r.call, r.size, r.far.call, r.far.size], ['win', 'medium', null, null])
    assert.equal(row([node('done', [opt('yes', 1, [on('down', 'large')]), opt('no', 0)], { status: 'resolved', resolved: { option: 'yes', on: '2026-12-01' } })]), undefined)
    const under = node('then', [opt('a', 1, [on('up')]), opt('b', 0)], { given: { node_id: 'done', option: 'yes' } })
    const done = node('done', [opt('yes', 1), opt('no', 0)], { status: 'resolved', resolved: { option: 'yes', on: '2026-12-01' } })
    assert.equal(row([done, under]).p_win, 1, 'what hangs under an answered question is still reached')
})

test('the live scores stay: no minimum move and no frames unless asked', () => {
    const nodes = [node('a', [opt('x', 0.7, [on('down', 'small')]), opt('y', 0.3)], { frame: { now: null, today: 'x', topic: null, sides: null } })]
    const r = scoreIndustries(nodes, [], new Map(nodes.flatMap(n => n.options.map(o => [`${n.node_id}|${o.key}`, o.effects]))), TARGETS, { samples: 3000 })[0]
    assert.ok(Math.abs(r.p_lose - 0.7) < 0.03)
})

test('the influences: the as-today answer is never asked, the others show where things stand, on the own-value prompt', async () => {
    const n = node('rates', [opt('stay', 0.9), opt('cut', 0.06), opt('hike', 0.04)], { frame: { now: '10-year 5.08%', today: 'stay', topic: 'rates', sides: null } })
    const list = branchList([n])
    assert.deepEqual(list.map(b => b.option), ['cut', 'hike'])
    assert.ok(mapPrompt(list, []).includes('[today: 10-year 5.08%; the answer "stay" is as today]'))
    assert.equal(mapPrompt(branchList([node('a', [opt('x', 0.5), opt('y', 0.5)])]), []).includes('[today'), false, 'a question without a frame reads as before')
    const systems = []
    let asked = 0
    setMapIO({ payer: async () => null, system: () => 'RELATIVE', valueSystem: () => 'OWN', call: async (a) => { systems.push(a.systemPrompt); asked++; return { data: { branches: [{ branch: 1, effects: [on('down')] }, { branch: 2, effects: [on('down')] }] } } } })
    const r = await influenceAll([n, node('done', [opt('yes', 1, [on('up')]), opt('no', 0)], { status: 'resolved' })], TARGETS)
    assert.ok(systems.every(s => s === 'OWN'))
    assert.equal(asked, runsFor('influences'), 'both changes bad is an answer: not asked again as one way')
    assert.deepEqual(r.nodes[0].options.map(o => o.effects.length), [0, 1, 1])
    assert.deepEqual(r.nodes[1].options.map(o => o.effects.length), [0, 0])
    systems.length = 0
    await mapBranches([n], TARGETS)
    assert.ok(systems.every(s => s === 'RELATIVE'))
    setMapIO({ call: async () => { throw new Error('down') } })
    assert.equal((await influenceAll([n], TARGETS)).ok, false)
})

test('callOf: the largest size that still passes the rule, no smaller one skipped', () => {
    const of = (...odds) => { const c = callOf(SIZES.map(([s], i) => [s, { p_win: odds[i][0], p_lose: odds[i][1] }])); return [c.call, c.size] }
    assert.deepEqual(SIZES.map(([s]) => s), ['small', 'medium', 'large'])
    assert.deepEqual(of([0.8, 0.1], [0.7, 0.1], [0.65, 0]), ['win', 'large'])
    assert.deepEqual(of([0.1, 0.8], [0.1, 0.7], [0, 0.3]), ['lose', 'medium'])
    assert.deepEqual(of([0.8, 0.1], [0.4, 0.1], [0.1, 0]), ['win', 'small'])
    assert.deepEqual(of([0.64, 0.3], [0.62, 0.1], [0.1, 0]), [null, null], 'no small call, no call')
})

test('splitOf: the calls of each window by size, the indexes left out', () => {
    const none = { call: null, size: null }, row = (code, near, far) => ({ code, ...near, far })
    assert.deepEqual(splitOf([row(BANKS, { call: 'win', size: 'small' }, { call: 'lose', size: 'large' }), row('40101010', none, null), row(SPY, { call: 'win', size: 'large' }, null)]),
        { near: { win: { small: 1, medium: 0, large: 0 }, lose: { small: 0, medium: 0, large: 0 }, none: 1 }, far: { win: { small: 0, medium: 0, large: 0 }, lose: { small: 0, medium: 0, large: 1 }, none: 1 } })
})

test('saveOdds: kept on the question and logged; the first odds stay', async () => {
    const updates = [], logs = []
    _resetIndexes()
    setStore({ now: () => 'T', db: async () => ({ collection: (name) => ({ createIndex: async () => {}, insertOne: async (d) => logs.push([name, d]),
        findOneAndUpdate: async (f, u) => { updates.push([name, f, u]); return { entity: BANKS } } }) }) })
    await saveOdds(new Map([['own_1', { p: { a: 1 }, reasoning: 'r' }]]), asOf)
    assert.deepEqual([updates[0][0], updates[0][1]], [OWN_QUESTIONS, { _id: 'own_1' }])
    assert.deepEqual(updates[0][2][0].$set.first_odds.$ifNull[0], '$first_odds')
    assert.deepEqual([logs[0][0], logs[0][1].what, logs[0][1].entity], [EVENT_LOG, 'odds', BANKS])
})
