import { test } from 'node:test'
import assert from 'node:assert/strict'

import { weekOf, decide, networkTick, _setIO, MAX_TRIES } from '../../services/network/schedule.js'

// The new network's weekly job (services/network/schedule.js): Friday after the close, once, tried again up to MAX_TRIES.

test('weekOf: the Friday a moment belongs to; Friday before 22:30 UTC is the week before', () => {
    assert.equal(weekOf(new Date('2026-12-18T22:30:00Z')).week, '2026-12-18')
    assert.equal(weekOf(new Date('2026-12-18T22:29:00Z')).week, '2026-12-11')
    assert.equal(weekOf(new Date('2026-12-20T09:00:00Z')).week, '2026-12-18', 'a Sunday')
    assert.equal(weekOf(new Date('2026-12-24T12:00:00Z')).week, '2026-12-18', 'the Thursday after')
    assert.equal(weekOf(new Date('2027-01-01T23:00:00Z')).week, '2027-01-01', 'across the year')
})

test('decide: run once; a finished week is done; a fresh start is running; a cut-off or failed run is tried again, up to MAX_TRIES', () => {
    const now = new Date('2026-12-18T23:00:00Z')
    assert.equal(decide(null, now), 'run')
    assert.equal(decide({ finished_at: 'x' }, now), 'done')
    assert.equal(decide({ started_at: '2026-12-18T22:40:00Z', tries: 1 }, now), 'running')
    assert.equal(decide({ started_at: '2026-12-18T05:00:00Z', tries: 1 }, new Date('2026-12-19T06:00:00Z')), 'run', 'cut off by a restart')
    assert.equal(decide({ started_at: '2026-12-18T22:40:00Z', tries: 1, error: 'boom' }, now), 'run')
    assert.equal(decide({ started_at: '2026-12-18T22:40:00Z', tries: MAX_TRIES, error: 'boom' }, now), 'gave_up')
})

const fakeColl = () => {
    const rows = new Map()
    return {
        rows,
        findOne: async (f) => rows.get(f.week) ?? null,
        updateOne: async (f, u) => { rows.set(f.week, { ...(rows.get(f.week) ?? {}), ...u.$set }) },
    }
}

test('networkTick: off does nothing; due runs the week and logs it; a second tick finds it done; a failure is logged for a retry', async () => {
    const coll = fakeColl(), ran = []
    let on = false, fail = false
    _setIO({ db: async () => ({ collection: () => coll }), on: async () => on, now: () => new Date('2026-12-18T23:00:00Z'),
        runWeek: async (w) => { ran.push(w); if (fail) throw new Error('boom'); return { cost_usd: 12.5, closed: ['a'] } } })
    assert.deepEqual(await networkTick(), { off: true })
    on = true
    fail = true
    assert.deepEqual(await networkTick(), { week: '2026-12-18', failed: true })
    assert.equal(coll.rows.get('2026-12-18').error, 'boom')
    fail = false
    assert.deepEqual(await networkTick(), { week: '2026-12-18', ran: true, cost_usd: 12.5 })
    assert.equal(coll.rows.get('2026-12-18').tries, 2)
    assert.ok(coll.rows.get('2026-12-18').finished_at)
    assert.deepEqual(await networkTick(), { week: '2026-12-18', done: true })
    assert.deepEqual(ran, ['2026-12-18', '2026-12-18'])
})
