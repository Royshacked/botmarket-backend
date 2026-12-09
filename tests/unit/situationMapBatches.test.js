// THE MAPPING IN BATCHES + THE COVERAGE CHECK (industries.askInBatches, testModel.mapBatch; 2026-12-09): Luna given 719
// branches in one call answered 229. Batches under the test model only (a switch); a branch left out is asked again once.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { askInBatches, mapBranches, _setIO } from '../../services/situation/industries.js'
import { mapBatch, MAP_BATCH_TEST, TEST_DB } from '../../services/situation/testModel.js'

const was = { m: process.env.SITUATION_TEST_MODEL, db: process.env.DB_NAME, b: process.env.SITUATION_MAP_BATCH }
const put = (k, v) => { if (v == null) delete process.env[k]; else process.env[k] = v }
afterEach(() => { put('SITUATION_TEST_MODEL', was.m); put('DB_NAME', was.db); put('SITUATION_MAP_BATCH', was.b) })

const fx = (code) => [{ code, direction: 'up', bucket: 'small', why: 'w' }]
const br = (n) => Array.from({ length: n }, (_, i) => ({ node_id: `n${i}`, option: 'yes' }))
// An answer that maps every branch of its chunk except those `skip` names (by node id).
const answer = (chunk, skip = new Set()) => ({ effects: new Map(chunk.filter(b => !skip.has(b.node_id)).map(b => [`${b.node_id}|${b.option}`, fx('X')])), dropped: 1 })

test('mapBatch: on under the test model only; the override wins both ways', () => {
    put('SITUATION_MAP_BATCH', null)
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB)
    assert.equal(mapBatch(), MAP_BATCH_TEST)
    put('SITUATION_TEST_MODEL', null)
    assert.equal(mapBatch(), Infinity)
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', 'test')   // never the test model off dev
    assert.equal(mapBatch(), Infinity)
    put('SITUATION_MAP_BATCH', '40')
    assert.equal(mapBatch(), 40)
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB)
    for (const off of ['off', 'OFF', '0']) { put('SITUATION_MAP_BATCH', off); assert.equal(mapBatch(), Infinity) }
    put('SITUATION_MAP_BATCH', 'junk')
    assert.equal(mapBatch(), MAP_BATCH_TEST)
})

test('askInBatches: split into batches, every answer merged; off = one call with every branch', async () => {
    const seen = []
    const r = await askInBatches(br(250), async (c) => { seen.push(c.length); return answer(c) }, { batch: 100 })
    assert.deepEqual(seen, [100, 100, 50])
    assert.deepEqual([r.effects.size, r.dropped, r.asked_again, r.missing], [250, 3, 0, 0])
    seen.length = 0
    await askInBatches(br(250), async (c) => { seen.push(c.length); return answer(c) }, { batch: Infinity })
    assert.deepEqual(seen, [250])
})

test('askInBatches: a branch left out is asked again once; one still missing is counted, never invented', async () => {
    const asked = []
    const r = await askInBatches(br(5), async (c) => {
        asked.push(c.map(b => b.node_id))
        return answer(c, asked.length === 1 ? new Set(['n1', 'n3']) : new Set(['n3']))
    }, { batch: 100 })
    assert.deepEqual(asked, [['n0', 'n1', 'n2', 'n3', 'n4'], ['n1', 'n3']])
    assert.deepEqual([r.asked_again, r.missing, r.effects.has('n1|yes'), r.effects.has('n3|yes')], [2, 1, true, false])
})

test('askInBatches: an answered-EMPTY branch is an answer, not a gap — nothing asked again', async () => {
    let calls = 0
    const r = await askInBatches(br(3), async (c) => { calls++; return { effects: new Map(c.map(b => [`${b.node_id}|yes`, []])), dropped: 0 } }, { batch: 100 })
    assert.deepEqual([calls, r.asked_again, r.missing], [1, 0, 0])
})

test('askInBatches: a batch that fails fails the run — half a mapping would read as "moves nothing"', async () => {
    let n = 0
    const r = await askInBatches(br(250), async (c) => (++n === 2 ? null : answer(c)), { batch: 100 })
    assert.equal(r, null)
})

test('askInBatches: the re-ask failing keeps the first answers, the rest counted missing', async () => {
    let n = 0
    const r = await askInBatches(br(4), async (c) => (++n === 1 ? answer(c, new Set(['n2'])) : null), { batch: 100 })
    assert.deepEqual([r.effects.size, r.missing], [3, 1])
})

test('mapBranches under the test model: batches numbered from 1 each, effects keyed back to their branches', async () => {
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB); put('SITUATION_MAP_BATCH', '2')
    const nodes = [{ node_id: 'a', status: 'live', question: 'A?', options: [{ key: 'y', label: 'Y', p: 0.5 }, { key: 'n', label: 'N', p: 0.5 }] },
        { node_id: 'b', status: 'live', question: 'B?', options: [{ key: 'y', label: 'Y', p: 0.4 }, { key: 'n', label: 'N', p: 0.6 }] }]
    const users = []
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => {
        users.push(a.user)
        const count = Number(/THE BRANCHES \((\d+)\)/.exec(a.user)[1])
        return { data: { branches: Array.from({ length: count }, (_, i) => ({ branch: i + 1, effects: [{ code: users.length === 1 ? 'I1' : 'I2', direction: 'up', bucket: 'small', starts: 'now', lasts: 'weeks', why: 'w' }] })) } }
    } })
    const r = await mapBranches(nodes, [{ code: 'I1', name: 'One' }, { code: 'I2', name: 'Two' }])
    assert.equal(r.ok, true, r.reason)
    assert.equal(users.length, 2)
    assert.match(users[0], /from 1 to 2 once/)
    assert.equal(r.effects.get('a|y')[0].code, 'I1')
    assert.equal(r.effects.get('b|n')[0].code, 'I2')
    assert.equal(r.missing, 0)
})
