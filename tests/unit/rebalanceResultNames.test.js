import { test } from 'node:test'
import assert from 'node:assert/strict'

import { _nameResults } from '../../api/portfolio/portfolioRebalance.service.js'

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
