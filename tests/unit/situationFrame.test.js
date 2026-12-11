// WHERE THINGS STAND (services/situation/frame.js; network-architecture.md step 4): the answer that is today moves nothing; a topic's
// questions count once and move together; a question without a frame scores as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shapeFrames, agreeFrames, frameDue, frameNodes, framePrompt, frameFacts, _setIO, FRAME_DAYS, TOPICS } from '../../services/situation/frame.js'
import { scoreIndustries, normalCdf } from '../../services/situation/industries.js'
import { runsFor } from '../../services/situation/models.js'

const asOf = '2026-12-10', CODE = '60101010'
const IND = [{ code: CODE, name: 'REITs', level: 'sub_industry' }]
const opt = (key, p, direction = null) => ({ key, label: key, p, effects: direction ? [{ code: CODE, direction, bucket: 'small' }] : [] })
const q = (id, options, extra = {}) => ({ node_id: id, tree: id, status: 'live', kind: 'open', question: `${id}?`, options, ...extra })
const frame = (o = {}) => ({ now: '5.08%', today: null, topic: null, sides: null, keys: ['high', 'low'], on: asOf, ...o })
const fx = (nodes) => new Map(nodes.flatMap(n => n.options.map(o => [`${n.node_id}|${o.key}`, o.effects])))
const score = (nodes, opts = {}) => scoreIndustries(nodes, [], fx(nodes), IND, { samples: 4000, frames: true, ...opts })[0]
const rates = (id, p = 0.5, f = {}) => q(id, [opt('high', p, 'down'), opt('low', 1 - p, 'up')], { frame: frame({ topic: 'rates', sides: { high: 1, low: -1 }, ...f }) })

test('the answer that is today moves nothing; the real change keeps its full size', () => {
    const r = score([rates('a', 0.8, { topic: null, sides: null, today: 'high' })])
    assert.equal(r.p_lose, 0, '"stays high" is today')
    assert.ok(Math.abs(r.p_win - 0.2) < 0.03)
})

test('a topic counts once across stories, and its questions move together', () => {
    const apart = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(id => rates(id, 0.35)), one = score([apart[0]])
    const loose = score(apart, { frames: false }), tied = score(apart)
    assert.ok(loose.p_win > 0.8, `drawn apart, nine readings look like proof: ${loose.p_win}`)
    assert.ok(tied.p_win < loose.p_win - 0.05, `together they do not: ${tied.p_win}`)
    assert.ok(Math.abs(tied.expected - one.expected) < 0.06, 'the topic pushes as much as one question, not nine')
    assert.ok(Math.abs(loose.expected - 9 * one.expected) < 0.4)
})

test('the joint draw keeps every answer at its own odds', () => {
    for (const p of [0.1, 0.35, 0.8]) {
        const r = score([rates('a', p)])
        assert.ok(Math.abs(r.p_lose - p) < 0.03, `${p}: ${r.p_lose}`)
    }
    assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-6 && Math.abs(normalCdf(1.96) - 0.975) < 1e-4 && Math.abs(normalCdf(-1.96) - 0.025) < 1e-4)
})

test('without frames a network scores exactly as before, and a framed question does not move the others\' draws', () => {
    const plain = [q('a', [opt('high', 0.4, 'down'), opt('low', 0.6, 'up')]), q('b', [opt('high', 0.3, 'down'), opt('low', 0.7, 'up')])]
    assert.deepEqual(score(plain), score(plain, { frames: false }))
    assert.deepEqual(score(plain.map(n => ({ ...n, frame: frame() }))), score(plain), 'a frame that says nothing changes nothing')
})

test('shapeFrames: numbers to keys; unknown levels are null; a topic that orders nothing is dropped', () => {
    const batch = [rates('a'), rates('b'), rates('c')]
    const m = shapeFrames({ questions: [
        { question: 1, now: '10-year 5.08%', today: 1, topic: 'rates', sides: ['more', 'less'] },
        { question: 2, now: 'ISM reading: unknown', today: 0, topic: 'rates', sides: ['same', 'same'] },
        { question: 3, now: 'x', today: 9, topic: 'own', sides: ['same'] },
        { question: 7, now: 'x', today: 1, topic: 'rates', sides: [] },
    ] }, batch)
    assert.deepEqual(m.get('a'), { now: '10-year 5.08%', today: 'high', topic: 'rates', sides: { high: 1, low: -1 } })
    assert.deepEqual(m.get('b'), { now: null, today: null, topic: null, sides: null })
    assert.deepEqual([m.get('c').today, m.get('c').topic, m.size], [null, null, 3])
})

test('agreeFrames: today and topic only where the runs agree', () => {
    const a = { now: 'x', today: 'high', topic: 'rates', sides: { high: 1, low: -1 } }
    assert.deepEqual(agreeFrames([a, a]), a)
    assert.deepEqual(agreeFrames([a, { ...a, today: 'low', topic: 'credit' }]), { now: 'x', today: null, topic: null, sides: null })
    assert.equal(agreeFrames([null, null]), null)
})

test('frameDue: no frame, a changed question, or a week old; never an answered question', () => {
    const n = rates('a')
    assert.equal(frameDue(n, asOf), false)
    assert.equal(frameDue({ ...n, frame: null }, asOf), true)
    assert.equal(frameDue({ ...n, options: [...n.options, opt('new', 0)] }, asOf), true)
    assert.equal(frameDue({ ...n, frame: frame({ on: new Date(Date.parse(asOf) - FRAME_DAYS * 86400000).toISOString().slice(0, 10) }) }, asOf), true)
    assert.equal(frameDue({ ...n, frame: null, status: 'resolved' }, asOf), false)
})

test('frameNodes: asks only what is due, as often as the table says; a failed call keeps what was there', async () => {
    const asked = [], nodes = [rates('a'), { ...rates('b'), frame: null }]
    _setIO({ payer: async () => null, system: () => 'S', series: async (id) => { if (id !== 'ICSA') throw new Error('none'); return [{ date: '2026-12-05', value: 214000 }, { date: '2026-12-12', value: 1 }] }, call: async (a) => { asked.push(a.user); return { data: { questions: [{ question: 1, now: '7.3%', today: 1, topic: 'rates', sides: ['more', 'less'] }] } } } })
    const r = await frameNodes(nodes, { facts: 'F', asOf })
    assert.equal(asked.length, runsFor('where_it_stands'))
    assert.ok(/Weekly jobless claims: 214,?000/.test(asked[0]), 'the latest level, never one after the date; the series that failed are left out')
    assert.ok(!asked[0].includes('"a?"') && asked[0].includes('"b?"'))
    assert.deepEqual([r.framed, r.missing, r.nodes[1].frame.today, r.nodes[1].frame.on], [1, 0, 'high', asOf])
    assert.equal(r.nodes[0], nodes[0])
    _setIO({ call: async () => { throw new Error('down') } })
    const f = await frameNodes(nodes, { asOf, only: 'all' })
    assert.deepEqual([f.framed, f.missing, f.nodes[0].frame.topic, f.nodes[1].frame], [0, 2, 'rates', null])
})

test('the prompt carries the facts and every topic; no state, no facts', () => {
    const p = framePrompt('FACTS HERE', [rates('a')], [rates('a')])
    assert.ok(p.includes('FACTS HERE') && Object.keys(TOPICS).every(k => p.includes(`\`${k}\``)))
    assert.equal(frameFacts(null), '')
})
