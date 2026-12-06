import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitRatio, perShare, splitsAfter, splitsSince, _setCorporateActionsIO, LOOKBACK_DAYS } from '../../services/corporateActions.service.js'

// 2026-11-22 — a stock split caught on the coverage monitor's daily check (SNDK 8-for-1 on 2026-11-20).

const SNDK_SPLIT = { symbol: 'SNDK', date: '2026-11-20', numerator: 8, denominator: 1, splitType: 'stock-split' }

test('a split\'s ratio: 8-for-1 divides a per-share number by 8, a 1-for-5 reverse split by 0.2; junk is no split', () => {
    assert.equal(splitRatio(SNDK_SPLIT), 8)
    assert.equal(splitRatio({ numerator: 1, denominator: 5 }), 0.2)
    assert.equal(splitRatio({ numerator: 3, denominator: 3 }), null)
    assert.equal(splitRatio({ numerator: 0, denominator: 1 }), null)
    assert.equal(splitRatio(null), null)
    assert.equal(perShare(1710, 8), 213.75)
    assert.equal(perShare(10, 0.2), 50)
    assert.equal(perShare(null, 8), null)
    assert.equal(perShare('x', 8), 'x')
})

test('the splits of one name after a day, up to today, oldest first', () => {
    const rows = [SNDK_SPLIT, { ...SNDK_SPLIT, date: '2026-12-01' }, { ...SNDK_SPLIT, symbol: 'AAPL' },
        { ...SNDK_SPLIT, date: '2026-11-01', numerator: 2 }, { ...SNDK_SPLIT, date: '2026-11-10', numerator: 1, denominator: 1 }]
    const got = splitsAfter(rows, 'sndk', '2026-11-06', '2026-11-22')
    assert.deepEqual(got.map(s => [s.date, s.ratio]), [['2026-11-20', 8]], 'after the day only, not the future one, not a 1:1')
    assert.equal(splitsAfter(rows, 'SNDK', '2026-11-20', '2026-11-22').length, 0, 'the day itself is not "after"')
    assert.deepEqual(splitsAfter(rows, 'SNDK', null, '2026-11-22').map(s => s.date), ['2026-11-01', '2026-11-20'])
})

test('one calendar read serves every name; a failed read is no split, and is not retried by every name', async () => {
    let reads = 0, fail = false
    const now = Date.parse('2026-11-22T12:00:00Z')
    _setCorporateActionsIO({ now: () => now, calendar: async (from, to) => {
        reads++
        if (fail) throw new Error('fmp down')
        assert.equal(to, '2026-11-22')
        assert.equal(from, new Date(now - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10))
        return [SNDK_SPLIT]
    } })
    assert.equal((await splitsSince('SNDK', '2026-11-06')).length, 1)
    assert.equal((await splitsSince('AAPL', '2026-11-06')).length, 0)
    assert.equal(reads, 1, 'cached')
    _setCorporateActionsIO({})   // clears the cache
    fail = true
    assert.deepEqual(await splitsSince('SNDK', '2026-11-06'), [])
    assert.deepEqual(await splitsSince('SNDK', '2026-11-06'), [])
    assert.equal(reads, 2, 'one failed read, then the wait')
})
