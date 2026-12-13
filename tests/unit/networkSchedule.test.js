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

test('decide (code review 2026-12-13): a run another process started and never finished was cut off; the same process\'s is running', async () => {
    const { decide, BOOT } = await import('../../services/network/schedule.js')
    const row = { week: 'W', started_at: '2026-12-18T22:30:00Z', tries: 1, error: null }
    const now = new Date('2026-12-18T23:00:00Z')
    assert.equal(decide({ ...row, boot: BOOT }, now), 'running')
    assert.equal(decide({ ...row, boot: 'gone' }, now), 'run')
    assert.equal(decide(row, now), 'running', 'a row from before the boot mark keeps the old rule')
})

test('networkTick: a week that gave up posts Roy one card', async () => {
    const { networkTick, _setIO, MAX_TRIES } = await import('../../services/network/schedule.js')
    const rows = new Map([['2026-12-18', { week: '2026-12-18', started_at: '2026-12-18T22:30:00Z', tries: MAX_TRIES, error: 'boom' }]])
    const coll = { findOne: async ({ week }) => rows.get(week) ?? null, updateOne: async ({ week }, { $set }) => { rows.set(week, { ...rows.get(week), ...$set }) } }
    const cards = []
    _setIO({ on: async () => true, db: async () => ({ collection: () => coll }), now: () => new Date('2026-12-19T10:00:00Z'), tellRoy: async (c) => cards.push(c) })
    assert.deepEqual(await networkTick(), { week: '2026-12-18', gave_up: true })
    await networkTick()
    assert.equal(cards.length, 1)
    assert.match(cards[0], /gave up after 3 tries: boom/)
})
