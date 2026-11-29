// PROD READS DEV'S NETWORK (services/situation/sourceDb.js; Roy, 2026-11-29): with SITUATION_SOURCE_DB set, every
// `situation_*` collection opens on the source, read-only; everything else stays here; the network's loops stay off and
// the reader runs the feed into its OWN queue once the source's week is fed.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { situationDb, readOnly, sourceDbName, readsElsewhere, PREFIX } from '../../services/situation/sourceDb.js'
import { readerFeedTick, companyTick, _setIO, COMPANY_STATE_ID, READER_FEED } from '../../services/situation/companyWatch.js'
import { tick } from '../../services/situation/watch.js'
import { getDbName } from '../../providers/mongodb.provider.js'

const saved = process.env.SITUATION_SOURCE_DB
afterEach(() => { if (saved === undefined) delete process.env.SITUATION_SOURCE_DB; else process.env.SITUATION_SOURCE_DB = saved })

const fakeDb = (name) => ({ name, collection: (c) => ({ db: name, coll: c, find: () => `found in ${name}`, insertOne: () => 'written' }) })

test('sourceDbName: unset, blank or this process\'s own database → null (runs the network itself); another → that name', () => {
    delete process.env.SITUATION_SOURCE_DB
    assert.equal(sourceDbName(), null)
    process.env.SITUATION_SOURCE_DB = '  '
    assert.equal(readsElsewhere(), false)
    // This process's own name (no database is named under the test setup: then nothing to compare with).
    if (getDbName()) { process.env.SITUATION_SOURCE_DB = getDbName(); assert.equal(sourceDbName(), null) }
    process.env.SITUATION_SOURCE_DB = 'axl_dev_other'
    assert.equal(sourceDbName(), 'axl_dev_other')
    assert.equal(readsElsewhere(), true)
})

test('situationDb: no source → its own; a source → situation_* there, read-only, the rest here', async () => {
    const own = fakeDb('test'), src = fakeDb('axl_dev')
    assert.equal(await situationDb({ own: async () => own, sibling: async () => src, source: () => null }), own)
    const db = await situationDb({ own: async () => own, sibling: async (n) => (assert.equal(n, 'axl_dev'), src), source: () => 'axl_dev' })
    const runs = db.collection(`${PREFIX}runs`)
    assert.equal(runs.find(), 'found in axl_dev')
    assert.throws(() => runs.insertOne({}), /read-only here: it is read from axl_dev/)
    const gics = db.collection('gics_companies')
    assert.equal(gics.db, 'test')
    assert.equal(gics.insertOne(), 'written')
})

test('readOnly: every write refused, reads (and properties) pass through bound', () => {
    const coll = { n: 3, count() { return this.n }, updateOne: () => 'x', bulkWrite: () => 'x', findOneAndUpdate: () => 'x', createIndex: () => 'x' }
    const ro = readOnly(coll, 'axl_dev')
    assert.equal(ro.count(), 3)
    assert.equal(ro.n, 3)
    for (const m of ['updateOne', 'bulkWrite', 'findOneAndUpdate', 'createIndex']) assert.throws(() => ro[m](), /read-only/)
})

test('a reader runs neither the network nor its company layer, whatever SITUATION_NETWORK says', async () => {
    process.env.SITUATION_SOURCE_DB = 'axl_dev_other'
    const net = process.env.SITUATION_NETWORK
    process.env.SITUATION_NETWORK = 'true'
    try {
        assert.deepEqual(await tick(), { off: true })
    } finally { if (net === undefined) delete process.env.SITUATION_NETWORK; else process.env.SITUATION_NETWORK = net }
    _setIO({ on: () => false })
    assert.deepEqual(await companyTick(), { off: true })
})

test('readerFeedTick: off when not a reader; feeds once per source week into its own record; else the daily pick-up', async () => {
    const own = new Map(), calls = []
    let srcSlot = { _id: COMPANY_STATE_ID, week: '2026-11-23', feed_done: true }
    const ownColl = { findOne: async ({ _id }) => own.get(_id) ?? null, updateOne: async ({ _id }, { $set }) => { calls.push(['save', $set]); own.set(_id, { ...(own.get(_id) ?? {}), ...$set }) } }
    let ownName = null
    _setIO({
        reader: () => false, now: () => new Date('2026-11-29T10:00:00Z'),
        db: async () => ({ collection: (c) => ({ findOne: async () => (assert.equal(c, 'situation_watch'), srcSlot) }) }),
        ownDb: async () => ({ collection: (c) => { ownName = c; return ownColl } }),
        feed: async () => { calls.push(['feed']); return { ok: true, queued: [{ symbol: 'GEV' }] } },
        resumeFeed: async () => { calls.push(['resume']); return { outcome: 'nothing' } },
    })
    assert.deepEqual(await readerFeedTick(), { off: true })
    _setIO({ reader: () => true })
    assert.deepEqual(await readerFeedTick(), { did: 'feed', week: '2026-11-23', ok: true, queued: 1 })
    assert.equal(ownName, READER_FEED)
    assert.equal(own.get('reader').week, '2026-11-23')
    // The same week again: no second feed; the day's pick-up once.
    assert.deepEqual(await readerFeedTick(), { did: 'retry', feed_pickup: 'nothing' })
    assert.deepEqual(await readerFeedTick(), { did: 'nothing' })
    assert.equal(calls.filter(c => c[0] === 'feed').length, 1)
    // The source's next week, not yet fed there → wait; fed there → feed here.
    srcSlot = { _id: COMPANY_STATE_ID, week: '2026-11-30' }
    assert.deepEqual(await readerFeedTick(), { did: 'nothing' })
    srcSlot = { ...srcSlot, feed_done: true }
    assert.equal((await readerFeedTick()).did, 'feed')
    // A failed feed is not marked: the next tick tries again.
    srcSlot = { _id: COMPANY_STATE_ID, week: '2026-12-07', feed_done: true }
    _setIO({ feed: async () => ({ ok: false, reason: 'no run', queued: [] }) })
    assert.deepEqual(await readerFeedTick(), { did: 'feed', week: '2026-12-07', ok: false, reason: 'no run' })
    assert.equal(own.get('reader').week, '2026-11-30')
    _setIO({ db: async () => { throw new Error('down') } })
    assert.equal((await readerFeedTick()).did, 'error')
})

test('situationWriteDb (the Forecast mode\'s narrow write): situation_* on the source WRITABLE, the rest here; no source → its own', async () => {
    const { situationWriteDb } = await import('../../services/situation/sourceDb.js')
    const own = fakeDb('test'), src = fakeDb('axl_dev')
    assert.equal(await situationWriteDb({ own: async () => own, sibling: async () => src, source: () => null }), own)
    const db = await situationWriteDb({ own: async () => own, sibling: async () => src, source: () => 'axl_dev' })
    assert.equal(db.collection(`${PREFIX}runs`).insertOne(), 'written', 'writable on the source')
    assert.equal(db.collection(`${PREFIX}runs`).db, 'axl_dev')
    assert.equal(db.collection('forecast_questions').db, 'test')
})
