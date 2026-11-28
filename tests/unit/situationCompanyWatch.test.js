// THE COMPANY LAYER ON THE SCHEDULE (services/situation/companyWatch.js): from Monday 06:00 UTC the look in pieces, then
// the flags, then the triage inside the builds' ceiling, then a daily piece for the gaps. Off unless SITUATION_COMPANY.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companyDue, companyTick, _setIO, COMPANY_STATE_ID } from '../../services/situation/companyWatch.js'

const at = (iso) => new Date(iso)
const W = '2026-11-30' // a Monday

test('companyDue: waits until Monday 06:00 UTC, then look → flag → triage → parts → feed → a daily retry', () => {
    assert.equal(companyDue(at(`${W}T05:00:00Z`), null, null), 'wait')
    assert.equal(companyDue(at(`${W}T06:00:00Z`), null, null), 'look')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W }, null), 'look', 'Tuesday: no hour to wait for')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: '2026-11-23', look_done: true }, null), 'look', 'last week\'s state is not this week\'s')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true }, null), 'flag')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true }, { _id: W }), 'triage')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true, retry_day: '2026-12-01' }, { _id: W, triage: {} }), 'parts')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true, parts_done: true, retry_day: '2026-12-01' }, { _id: W, triage: {} }), 'feed')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true, parts_done: true, feed_done: true, retry_day: '2026-12-01' }, { _id: W, triage: {} }), 'nothing')
    assert.equal(companyDue(at('2026-12-02T01:00:00Z'), { week: W, look_done: true, parts_done: true, feed_done: true, retry_day: '2026-12-01' }, { _id: W, triage: {} }), 'retry')
})

function harness({ state = null, flags = null, spent = 0, cap = Infinity, look = { looked: 200, left: 0 } } = {}) {
    const saved = [], did = []
    const coll = { findOne: async () => state, updateOne: async (q, u) => { assert.equal(q._id, COMPANY_STATE_ID); saved.push(u.$set) } }
    _setIO({ on: () => true, now: () => at('2026-12-01T10:00:00Z'), db: async () => ({ collection: () => coll }), flags: async () => flags,
        look: async () => { did.push('look'); return look }, flag: async () => { did.push('flag'); return { ok: true, from_below: [1], big: [], surprising: [1, 2] } },
        triage: async () => { did.push('triage'); return { ok: true, read: 2, passed: 1, cost_usd: 0.15 } }, spent: async () => spent, buildBudget: () => cap })
    return { saved, did }
}

test('companyTick: one look piece a tick, marked done when nothing is left; then the flags; then the triage', async () => {
    let h = harness({ look: { looked: 200, left: 900 } })
    let r = await companyTick()
    assert.deepEqual([r.did, h.saved[0].look_done], ['look', false])
    h = harness({ state: { week: W }, look: { looked: 45, left: 0 } })
    await companyTick()
    assert.equal(h.saved[0].look_done, true)
    h = harness({ state: { week: W, look_done: true } })
    r = await companyTick()
    assert.deepEqual([r.did, r.surprising, h.did], ['flag', 2, ['flag']])
    h = harness({ state: { week: W, look_done: true }, flags: { _id: W } })
    r = await companyTick()
    assert.deepEqual([r.did, r.passed, h.did], ['triage', 1, ['triage']])
})

test('companyTick: the parts after the triage, given what is left of the builds\' ceiling; done for the week, their cost kept', async () => {
    let got = null
    const h = harness({ state: { week: W, look_done: true }, flags: { _id: W, triage: {} }, spent: 10, cap: 25 })
    _setIO({ parts: async (o) => { got = o; return { ok: true, reviewed: [1], closed: [], gone: [], opened: [1, 2], failed: [], cost_usd: 1.2 } } })
    const r = await companyTick()
    assert.deepEqual([r.did, r.opened, got.budget, got.asOf], ['parts', 2, 15, '2026-12-01'])
    assert.deepEqual([h.saved[0].parts_done, h.saved[0].parts_cost_usd], [true, 1.2])
    const h2 = harness({ state: { week: W, look_done: true }, flags: { _id: W, triage: {} } })
    _setIO({ parts: async () => ({ ok: false, reason: 'no network to hang the parts on' }) })
    const r2 = await companyTick()
    assert.deepEqual([r2.ok, h2.saved.length], [false, 0], 'not done: the next tick tries again')
})

test('companyTick: the feed after the parts, done for the week when it ran; the daily retry picks up waiting names', async () => {
    let h = harness({ state: { week: W, look_done: true, parts_done: true }, flags: { _id: W, triage: {} } })
    _setIO({ feed: async () => ({ ok: true, queued: [{ symbol: 'A' }, { symbol: 'B' }], skipped_full: 0, research: { outcome: 'started' } }) })
    let r = await companyTick()
    assert.deepEqual([r.did, r.queued, r.research, h.saved[0].feed_done, h.saved[0].feed_queued], ['feed', 2, 'started', true, 2])
    h = harness({ state: { week: W, look_done: true, parts_done: true }, flags: { _id: W, triage: {} } })
    _setIO({ feed: async () => ({ ok: false, reason: 'no run', queued: [] }) })
    r = await companyTick()
    assert.deepEqual([r.ok, h.saved.length], [false, 0], 'not done: the next tick tries again')
    h = harness({ state: { week: W, look_done: true, parts_done: true, feed_done: true, retry_day: '2026-11-30' }, flags: { _id: W, triage: {} }, look: { looked: 3, left: 0 } })
    _setIO({ resumeFeed: async () => ({ outcome: 'busy' }) })
    r = await companyTick()
    assert.deepEqual([r.did, r.looked, r.feed_pickup, h.saved[0].retry_day], ['retry', 3, 'busy', '2026-12-01'])
})

test("spentThisWeek counts the company triage on the builds' side only", async () => {
    const { spentThisWeek } = await import('../../services/situation/watch.js')
    const rows = { situation_company_flags: [{ triage: { cost_usd: 0.15 } }] }
    let company = null
    const db = { collection: (n) => ({ find: () => ({ toArray: async () => rows[n] ?? [] }), findOne: async (q) => (q._id === 'company' ? company : null) }) }
    assert.equal(await spentThisWeek(db, at('2026-12-01T10:00:00Z'), 'builds'), 0.15)
    company = { parts_at: '2026-11-30T07:00:00Z', parts_cost_usd: 1.5 }
    assert.equal(await spentThisWeek(db, at('2026-12-01T10:00:00Z'), 'builds'), 1.65, 'the parts\' week too')
    company = { parts_at: '2026-11-20T07:00:00Z', parts_cost_usd: 1.5 }
    assert.equal(await spentThisWeek(db, at('2026-12-01T10:00:00Z'), 'builds'), 0.15, 'not a week before')
    assert.equal(await spentThisWeek(db, at('2026-12-01T10:00:00Z'), 'events'), 0)
})

test('companyTick: the triage waits when the builds\' ceiling is spent; off unless SITUATION_COMPANY; never throws', async () => {
    let h = harness({ state: { week: W, look_done: true }, flags: { _id: W }, spent: 25, cap: 25 })
    let r = await companyTick()
    assert.match(r.waiting, /ceiling/)
    assert.deepEqual(h.did, [])
    _setIO({ on: () => false })
    assert.deepEqual(await companyTick(), { off: true })
    h = harness()
    _setIO({ look: async () => { throw new Error('engine down') } })
    r = await companyTick()
    assert.deepEqual([r.did, r.reason], ['error', 'engine down'])
})
