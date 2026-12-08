import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { todayTick, _reset, MAX_FAILS_DAY } from '../../services/today/layer.js'

// Today's daily loop (docs/design/today-list.md §2).

const at = (iso) => () => new Date(iso)
function deps(o = {}) {
    const x = { runs: 0, saved: new Set() }
    x.d = {
        on: async () => true, listOf: async (d) => (x.saved.has(d) ? { date: d } : null), pending: () => 0,
        run: async () => { x.runs++; const list = { date: '2026-12-08', picks: [{ symbol: 'ACME' }] }; x.saved.add(list.date); return { ok: true, list } },
        now: at('2026-12-08T10:05:00Z'), ...o,
    }
    return x
}
beforeEach(() => _reset())

test('from 10:00 UTC on a trading day, once the setup layer is settled: run once', async () => {
    const x = deps()
    assert.deepEqual(await todayTick({ ...x.d, now: at('2026-12-08T09:55:00Z') }), { not_yet: 'before 10:00 UTC' })
    const r = await todayTick(x.d)
    assert.deepEqual([r.ok, r.picks], [true, ['ACME']])
    assert.deepEqual(await todayTick(x.d), { done: '2026-12-08' }, 'once a day')
    assert.equal(x.runs, 1)
})

test('waits while the setup layer has runs queued (or before its first tick); by 13:00 UTC runs anyway', async () => {
    const x = deps({ pending: () => 3 })
    assert.match((await todayTick(x.d)).waiting, /3 run\(s\) queued/)
    assert.match((await todayTick({ ...x.d, pending: () => null })).waiting, /unknown/)
    assert.equal((await todayTick({ ...x.d, now: at('2026-12-08T13:00:00Z') })).ok, true)
})

test('off on a reader; nothing on a weekend', async () => {
    assert.deepEqual(await todayTick(deps({ on: async () => false }).d), { off: true })
    assert.deepEqual(await todayTick(deps({ now: at('2026-12-12T11:00:00Z') }).d), { not_yet: 'a weekend' })
})

test('a failed run retries next tick; after MAX_FAILS_DAY it stops for the day', async () => {
    const x = deps({ run: async () => ({ ok: false, reason: 'timeout' }) })
    for (let i = 0; i < MAX_FAILS_DAY; i++) assert.equal((await todayTick(x.d)).ok, false)
    assert.match((await todayTick(x.d)).stopped, /failed runs today/)
})

// Review 2026-12-08: Thanksgiving ran on stale closes and pushed a card.
test('no list on a market holiday', async () => {
    const x = deps({ now: at('2026-11-26T11:00:00Z') })
    assert.match((await todayTick(x.d)).not_yet, /market holiday \(Thanksgiving Day\)/)
    assert.equal(x.runs, 0)
})
