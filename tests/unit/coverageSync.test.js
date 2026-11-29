// THE COVERAGE BOOKS KEPT ALIGNED (services/coverageSync.service.js; Roy, 2026-11-29: a daily two-way sync): per symbol the
// later research wins and carries its calls; a remembered delete later than every version wins; once a UTC day, on a
// reader only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { planSync, syncBooks, dailySync, researchedOn, COVERAGE, CALLS, TOMBSTONES, SYNC_LOG, SYNC_STATE } from '../../services/coverageSync.service.js'

const cov = (symbol, at, over = {}) => ({ id: `cov_${symbol}_${at.slice(5, 10)}`, symbol, status: 'active', created_at: at, ...over })
const M = (...docs) => new Map(docs.map(d => [d.symbol, d]))

test('researchedOn: the latest of the re-model, the target, the update, the creation', () => {
    assert.equal(researchedOn({ created_at: '2026-10-01', updated_at: '2026-11-01', price_target: { set_at: '2026-10-15' }, monitor: { last_remodel_at: '2026-11-20' } }), '2026-11-20')
    assert.equal(researchedOn({}), '')
})

test('planSync: the later version goes where it is missing or older; the same doc on both moves nothing', () => {
    const shared = cov('JPM', '2026-11-01T00:00:00Z')
    const p = planSync({ a: M(cov('NVDA', '2026-11-20T00:00:00Z'), shared, cov('AMD', '2026-11-01T00:00:00Z')), b: M(cov('NVDA', '2026-11-10T00:00:00Z'), shared, cov('TSLA', '2026-11-05T00:00:00Z')) })
    assert.deepEqual(p.b.put.map(x => [x.symbol, Boolean(x.replaces)]), [['AMD', false], ['NVDA', true]])
    assert.deepEqual(p.a.put.map(x => [x.symbol, Boolean(x.replaces)]), [['TSLA', false]])
    assert.equal(p.b.put.find(x => x.symbol === 'NVDA').win.created_at, '2026-11-20T00:00:00Z')
})

test('planSync: a delete later than every version deletes it on the other side too; an older delete loses to newer research', () => {
    const t = (symbol, at) => ({ symbol, id: 'x', deleted_at: at })
    const p = planSync({ a: M(), b: M(cov('RKLB', '2026-11-01T00:00:00Z'), cov('IONQ', '2026-11-25T00:00:00Z')) }, { a: M(t('RKLB', '2026-11-10T00:00:00Z'), t('IONQ', '2026-11-10T00:00:00Z')), b: M() })
    assert.deepEqual(p.b.drop.map(d => d.symbol), ['RKLB'], 'deleted after its last research: never copied back')
    assert.deepEqual(p.b.tomb.map(x => x.symbol), ['RKLB'], 'the tombstone kept on both sides')
    assert.deepEqual(p.a.put.map(x => x.symbol), ['IONQ'], 'researched again after the delete: it lives')
})

test('syncBooks: writes the winners and their calls, supersedes the older thesis\'s open calls, logs what it replaced; dry plans only', async () => {
    const A = memDb().db, B = memDb().db
    const newer = cov('NVDA', '2026-11-20T00:00:00Z'), older = cov('NVDA', '2026-11-10T00:00:00Z')
    await A.collection(COVERAGE).insertOne({ ...newer })
    await B.collection(COVERAGE).insertOne({ ...older })
    await A.collection(CALLS).insertOne({ id: 'pc1', coverage_id: newer.id, symbol: 'NVDA', source: 'forward', made_at: '2026-11-20T00:00:00Z', superseded_at: null })
    await B.collection(CALLS).insertOne({ id: 'pc0', coverage_id: older.id, symbol: 'NVDA', source: 'forward', made_at: '2026-11-10T00:00:00Z', superseded_at: null })
    assert.deepEqual((await syncBooks({ a: A, b: B }, { dry: true })).b, { put: 1, replaced: 1, dropped: 0, calls: 0, superseded: 0 })
    assert.equal((await B.collection(COVERAGE).findOne({ symbol: 'NVDA' })).id, older.id, 'a dry run writes nothing')
    const out = await syncBooks({ a: A, b: B }, { log: B, now: new Date('2026-11-29T12:00:00Z') })
    assert.deepEqual(out.b, { put: 1, replaced: 1, dropped: 0, calls: 1, superseded: 1 })
    assert.equal((await B.collection(COVERAGE).findOne({ symbol: 'NVDA' })).id, newer.id)
    assert.equal((await B.collection(CALLS).findOne({ id: 'pc0' })).superseded_at, '2026-11-29T12:00:00.000Z')
    assert.ok(await B.collection(CALLS).findOne({ id: 'pc1' }))
    assert.equal((await B.collection(SYNC_LOG).find({}).toArray())[0].docs[0].id, older.id)
    assert.deepEqual((await syncBooks({ a: A, b: B }, { dry: true })).b.put, 0, 'aligned: nothing left')
})

test('syncBooks: a tombstoned coverage is deleted on the other side and its tombstone written there', async () => {
    const A = memDb().db, B = memDb().db
    await B.collection(COVERAGE).insertOne(cov('RKLB', '2026-11-01T00:00:00Z'))
    await A.collection(TOMBSTONES).insertOne({ symbol: 'RKLB', id: 'cov_RKLB_11-01', deleted_at: '2026-11-15T00:00:00Z' })
    await syncBooks({ a: A, b: B })
    assert.equal(await B.collection(COVERAGE).findOne({ symbol: 'RKLB' }), null)
    assert.equal((await B.collection(TOMBSTONES).findOne({ symbol: 'RKLB' })).deleted_at, '2026-11-15T00:00:00Z')
})

test('dailySync: off without a source; once a UTC day; an error is reported, not thrown', async () => {
    assert.deepEqual(await dailySync({ source: () => null }), { off: true })
    const own = memDb().db, src = memDb().db
    own.databaseName = 'test'
    await src.collection(COVERAGE).insertOne(cov('AMD', '2026-11-01T00:00:00Z'))
    let now = new Date('2026-11-29T10:00:00Z')
    const deps = { source: () => 'axl_dev', own: async () => own, sibling: async () => src, now: () => now }
    const first = await dailySync(deps)
    assert.deepEqual([first.did, first.test.put], ['sync', 1])
    assert.ok(await own.collection(COVERAGE).findOne({ symbol: 'AMD' }))
    assert.equal((await own.collection(SYNC_STATE).findOne({ _id: 'last' })).day, '2026-11-29')
    assert.deepEqual(await dailySync(deps), { did: 'nothing' })
    now = new Date('2026-11-30T01:00:00Z')
    assert.equal((await dailySync(deps)).did, 'sync')
    assert.equal((await dailySync({ ...deps, now: () => new Date('2026-12-01T00:00:00Z'), own: async () => { throw new Error('down') } })).did, 'error')
})
