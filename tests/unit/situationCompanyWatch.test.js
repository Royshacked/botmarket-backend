// THE COMPANY LAYER ON THE SCHEDULE (services/situation/companyWatch.js): from Monday 06:00 UTC the look in pieces, then
// the flags, then the triage inside the builds' ceiling, then a daily piece for the gaps. Off unless SITUATION_COMPANY.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companyDue, companyTick, _setIO, COMPANY_STATE_ID } from '../../services/situation/companyWatch.js'

const at = (iso) => new Date(iso)
const W = '2026-11-30' // a Monday

test('companyDue: waits until Monday 06:00 UTC, then look → flag → triage → a daily retry', () => {
    assert.equal(companyDue(at(`${W}T05:00:00Z`), null, null), 'wait')
    assert.equal(companyDue(at(`${W}T06:00:00Z`), null, null), 'look')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W }, null), 'look', 'Tuesday: no hour to wait for')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: '2026-11-23', look_done: true }, null), 'look', 'last week\'s state is not this week\'s')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true }, null), 'flag')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true }, { _id: W }), 'triage')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), { week: W, look_done: true, retry_day: '2026-12-01' }, { _id: W, triage: {} }), 'nothing')
    assert.equal(companyDue(at('2026-12-02T01:00:00Z'), { week: W, look_done: true, retry_day: '2026-12-01' }, { _id: W, triage: {} }), 'retry')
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

test("spentThisWeek counts the company triage on the builds' side only", async () => {
    const { spentThisWeek } = await import('../../services/situation/watch.js')
    const rows = { situation_company_flags: [{ triage: { cost_usd: 0.15 } }] }
    const db = { collection: (n) => ({ find: () => ({ toArray: async () => rows[n] ?? [] }), findOne: async () => null }) }
    assert.equal(await spentThisWeek(db, at('2026-12-01T10:00:00Z'), 'builds'), 0.15)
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
