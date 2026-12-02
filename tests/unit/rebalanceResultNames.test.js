import { test } from 'node:test'
import assert from 'node:assert/strict'

import { _nameResults, _rearmExitsAfterAdd } from '../../api/portfolio/portfolioRebalance.service.js'

// applyRebalance returns its results NAMED, for every caller. The names used to be resolved inside the receipt card
// alone, so a caller reading `results` (a tranche's record — found by the tranche drive, 2026-12-02) got
// `asset: null` for every verb but add_item.

test('every verb is named — from the change for a new holding, else from its holding\'s doc', () => {
    const results = [
        { action: 'add_item', itemId: null, asset: 'URA', ok: true },
        { action: 'add_to_item', itemId: 'i1', asset: null, ok: true },
        { action: 'trim_item', itemId: 'i2', asset: null, ok: false, error: 'x' },
        { action: 'close_item', itemId: 'gone', asset: null, ok: true },
    ]
    const named = _nameResults(results, [{ id: 'i1', asset: 'VOO' }, { id: 'i2', asset: 'IEF' }])
    assert.deepEqual(named.map(r => r.asset), ['URA', 'VOO', 'IEF', null])
    assert.equal(results[1].asset, null, 'the input is not changed')
})

test('no docs, nothing to name from: results pass through', () => {
    assert.deepEqual(_nameResults([{ itemId: 'i1', asset: null }], null), [{ itemId: 'i1', asset: null }])
})

// ── the exits follow the size ─────────────────────────────────────────────────
// A tactical holding's stop rests at the broker (liveRisk R2), sized at its first fill. A later tranche grows it through
// add_to_item; the stop is re-placed at the new size, through the same route + arm an in-position stop edit uses.

function repoDb(item) {
    const patches = []
    return { patches, collection: () => ({ findOne: async () => item, updateOne: async (q, u) => { patches.push(u.$set); return { modifiedCount: 1 } } }) }
}

test('after an add, a holding with a stop at the broker has it re-placed at its new size', async () => {
    const item = { id: 'i1', quantity: 4, nativeExit: { stop: [{ level: 90, quantity: 2 }], tp: [] }, exitOrders: [{ status: 'working', orderId: 'o1' }], brokerOrders: [{ positionId: 'p1', quantity: 4 }] }
    const db = repoDb(item)
    const seen = []
    const out = await _rearmExitsAfterAdd(db, 'i1', {
        route: async (it) => ({ stop: { nativeOrders: [{ level: 90, quantity: it.quantity }] }, tp: { nativeOrders: [] } }),
        arm: async (it, r) => { seen.push(r.stop.nativeOrders); return { exitOrders: [{ status: 'cancelled', orderId: 'o1' }, { status: 'working', orderId: 'o2', quantity: 4 }] } },
    })
    assert.equal(out.rearmed, true)
    assert.deepEqual(seen, [[{ level: 90, quantity: 4 }]], 'routed off the holding\'s size now')
    assert.deepEqual(db.patches.at(-1).nativeExit.stop, [{ level: 90, quantity: 4 }])
    assert.equal(db.patches.at(-1).exitOrders.at(-1).quantity, 4)
})

test('a holding with nothing at the broker (a core holding) is left alone; a failure never undoes the add', async () => {
    let armed = 0
    const none = await _rearmExitsAfterAdd(repoDb({ id: 'i1', quantity: 4, nativeExit: { stop: [], tp: [] }, exitOrders: [] }), 'i1', { arm: async () => { armed++; return { exitOrders: [] } } })
    assert.deepEqual([none.rearmed, armed], [false, 0])
    const bad = await _rearmExitsAfterAdd(repoDb({ id: 'i1', quantity: 4, nativeExit: { stop: [{ level: 1, quantity: 1 }] } }), 'i1', { route: async () => { throw new Error('no candles') } })
    assert.deepEqual([bad.rearmed, bad.error], [false, 'no candles'])
})
