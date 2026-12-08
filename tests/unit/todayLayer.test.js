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

// Heating up · Cooling down (heating-cooling.md §4): run first, the list reads it; a failure never blocks the list for good.
test('the heat runs before the list, once a day', async () => {
    const order = [], heats = new Set()
    const x = deps({ heatOf: async (d) => (heats.has(d) ? { date: d } : null), heat: async () => { order.push('heat'); heats.add('2026-12-08'); return { ok: true } } })
    const run = x.d.run
    x.d.run = async () => { order.push('list'); return run() }
    assert.equal((await todayTick(x.d)).ok, true)
    assert.deepEqual(order, ['heat', 'list'])
})

test('a failed heat retries next tick without the list; after MAX_FAILS_DAY the list runs without it', async () => {
    let heats = 0
    const x = deps({ heatOf: async () => null, heat: async () => { heats++; return { ok: false, reason: 'down' } } })
    for (let i = 0; i < MAX_FAILS_DAY - 1; i++) assert.deepEqual(await todayTick(x.d), { ran: 'heat', ok: false, reason: 'down' })
    assert.equal((await todayTick(x.d)).ok, true, 'the last failure lets the list run')
    assert.deepEqual([heats, x.runs], [MAX_FAILS_DAY, 1])
})
