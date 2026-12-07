// THE QUESTIONS' DOORS (services/situation/questionStore.js; one-source.md §2.9, step 8 move 1): one query builder for
// the company side, the reads and writes through it. The equivalence check: each door builds EXACTLY the query its caller
// sent before the move (no reader gets a different list).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companyQuery, readCompany, readCompanyNode, readNode, insertCompany, replaceCompany, updateCompany, HEAVY, CNODES } from '../../services/situation/questionStore.js'

const NOT_PROTEUS = { by: { $ne: 'proteus' } }

test('companyQuery: each caller\'s query as it was before the move', () => {
    const keys = ['co:A', 'ind:x'], ids = ['n1', 'n2']
    const same = (filter, before) => assert.deepEqual(companyQuery(filter), before)
    // Prometheus's commit, the user's question: every live company question but Proteus's.
    same({ proteus: false }, { status: 'live', ...NOT_PROTEUS })
    // Prometheus's run and revision: live and answered, not Proteus's.
    same({ status: ['live', 'resolved'], proteus: false }, { status: { $in: ['live', 'resolved'] }, ...NOT_PROTEUS })
    // Prometheus's state, the forecast, the question check: a name's parts, live, not Proteus's.
    same({ parts: keys, proteus: false }, { part: { $in: keys }, status: 'live', ...NOT_PROTEUS })
    // The weekly company run, the parts list, the scenario, the joined net: the parts' live and answered.
    same({ parts: keys, status: ['live', 'resolved'] }, { part: { $in: keys }, status: { $in: ['live', 'resolved'] } })
    // Proteus's own on a name; his run's whole live read.
    same({ parts: ['pro:A'], by: 'proteus' }, { status: 'live', part: { $in: ['pro:A'] }, by: 'proteus' })
    same({}, { status: 'live' })
    // Proteus's layer: the docs' questions, any status.
    same({ status: null, ids }, { node_id: { $in: ids } })
    // The scorecard: the single companies' questions, any status.
    same({ status: null, partMatch: /^co:/ }, { part: /^co:/ })
    // The register: the live ones and the events' questions whatever their status, not Proteus's; Proteus's own.
    same({ orIds: ids, proteus: false }, { $or: [{ status: 'live' }, { node_id: { $in: ids } }], ...NOT_PROTEUS })
    same({ orIds: [], proteus: false }, { status: 'live', ...NOT_PROTEUS })
    same({ proteus: 'only' }, { status: 'live', by: 'proteus' })
})

function fakeDb() {
    const calls = []
    const coll = (name) => ({
        find: (q, o) => { calls.push(['find', name, q, o]); return { toArray: async () => [{ node_id: 'n1' }] } },
        findOne: async (q, o) => { calls.push(['findOne', name, q, o]); return q.node_id === 'n1' ? { node_id: 'n1' } : null },
        insertMany: async (docs) => { calls.push(['insertMany', name, docs]) },
        replaceOne: async (q, d, o) => { calls.push(['replaceOne', name, q, d, o]); return { matchedCount: 1 } },
        updateOne: async (q, u, o) => { calls.push(['updateOne', name, q, u, o]); return { matchedCount: 1 } },
        updateMany: async (q, u) => { calls.push(['updateMany', name, q, u]); return { matchedCount: 2 } },
    })
    return { db: { collection: coll }, calls }
}

test('the doors: reads by the one query with the caller\'s projection; writes guarded as asked; nothing to insert, no write', async () => {
    const { db, calls } = fakeDb()
    assert.deepEqual(await readCompany({ proteus: false }, { db, projection: HEAVY }), [{ node_id: 'n1' }])
    assert.deepEqual(calls[0], ['find', CNODES, { status: 'live', ...NOT_PROTEUS }, { projection: { _id: 0, anchor: 0, review: 0 } }])
    assert.deepEqual(await readCompanyNode('n1', { db, projection: { status: 1 } }), { node_id: 'n1' })
    assert.deepEqual(calls[1], ['findOne', CNODES, { node_id: 'n1' }, { projection: { _id: 0, status: 1 } }])
    assert.deepEqual(await readNode('n1', { db }), { node_id: 'n1' }, 'found on the company side: the head is not read')
    assert.deepEqual(await insertCompany([], { db }), { inserted: 0 })
    assert.equal(calls.filter(c => c[0] === 'insertMany').length, 0)
    await insertCompany([{ node_id: 'a' }], { db })
    await replaceCompany({ node_id: 'b', status: 'live' }, { db })
    await updateCompany({ node_id: 'c', status: 'live' }, { status: 'dropped' }, { db })
    await updateCompany({ node_id: 'd' }, { x: 1 }, { db, upsert: true })
    await updateCompany({ by: 'proteus' }, { status: 'dropped' }, { db, many: true })
    assert.deepEqual(calls.slice(3).map(c => c.slice(0, 1).concat(c.slice(2))), [
        ['insertMany', [{ node_id: 'a' }]],
        ['replaceOne', { node_id: 'b' }, { node_id: 'b', status: 'live' }, { upsert: true }],
        ['updateOne', { node_id: 'c', status: 'live' }, { $set: { status: 'dropped' } }, {}],
        ['updateOne', { node_id: 'd' }, { $set: { x: 1 } }, { upsert: true }],
        ['updateMany', { by: 'proteus' }, { $set: { status: 'dropped' } }],
    ])
})
