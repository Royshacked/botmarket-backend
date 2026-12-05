import { test } from 'node:test'
import assert from 'node:assert/strict'

import { makeHouseArtifactRepo } from '../../services/houseArtifact.repo.js'

// The write pipe under coverage and the tilt. Both services used to read the doc, rebuild `revisions`
// as a whole array and `$set` it back beside EVERY field of the merged document — so two writers in
// one window lost a revision or resurrected a field the other had just moved. The repo makes the
// trail append-only in the database ($push at position 0) and each service's `_updateSet` writes only
// what the patch named.

function fakeDb() {
    const calls = []
    const db = { collection: () => ({ updateOne: async (filter, update) => { calls.push({ filter, update }); return { matchedCount: 1 } } }) }
    return { calls, getDb: async () => db }
}

// ── the repo ─────────────────────────────────────────────────────────────────

test('revise: one update — the patched fields set, the revision PREPENDED, never the whole trail', async () => {
    const f = fakeDb()
    const repo = makeHouseArtifactRepo({ collection: 'x', getDb: f.getDb })
    const rev  = { at: '2026-09-16T00:00:00.000Z', kind: 'update', note: null, changed: null }
    const res  = await repo.revise('cov_1', { rating: 'buy', updated_at: 'now' }, rev)
    assert.deepEqual(res, { ok: true })
    assert.equal(f.calls.length, 1)
    assert.deepEqual(f.calls[0].filter, { id: 'cov_1' })
    assert.deepEqual(f.calls[0].update, {
        $set:  { rating: 'buy', updated_at: 'now' },
        $push: { revisions: { $each: [rev], $position: 0 } },   // newest first — reviewAnchorMs .find()s the latest
    })
})

test('revise refuses a $set that carries the trail — the trail is appended, never overwritten', async () => {
    const repo = makeHouseArtifactRepo({ collection: 'x', getDb: fakeDb().getDb })
    await assert.rejects(() => repo.revise('id', { revisions: [] }, { kind: 'x' }), /appended, never set/)
    await assert.rejects(() => repo.revise('id', {}, null), /revision is required/)
})

test('revise with nothing to set sends only the $push — an empty $set is a rejected update on older Mongo', async () => {
    const f = fakeDb()
    const repo = makeHouseArtifactRepo({ collection: 'x', getDb: f.getDb })
    await repo.revise('id', {}, { kind: 'reaffirm' })
    assert.deepEqual(Object.keys(f.calls[0].update), ['$push'])
})

test('revise reports a miss as ok:false, from matchedCount', async () => {
    const db = { collection: () => ({ updateOne: async () => ({ matchedCount: 0 }) }) }
    const repo = makeHouseArtifactRepo({ collection: 'x', getDb: async () => db })
    assert.deepEqual(await repo.revise('gone', {}, { kind: 'x' }), { ok: false })
})

test('recordMonitorState: a flat $set, $inc only when given, no revision', async () => {
    const f = fakeDb()
    const repo = makeHouseArtifactRepo({ collection: 'x', getDb: f.getDb })
    await repo.recordMonitorState('id', { set: { 'monitor.checks_at': 't' } })
    await repo.recordMonitorState('id', { set: { 'monitor.next_check_at': 't' }, inc: { 'monitor.checks': 1 } })
    assert.deepEqual(f.calls[0].update, { $set: { 'monitor.checks_at': 't' } })
    assert.deepEqual(f.calls[1].update, { $set: { 'monitor.next_check_at': 't' }, $inc: { 'monitor.checks': 1 } })
    assert.ok(f.calls.every(c => !('$push' in c.update)), 'bookkeeping never touches the trail')
})

test('a collection name is required', () => {
    assert.throws(() => makeHouseArtifactRepo({}), /collection is required/)
})
