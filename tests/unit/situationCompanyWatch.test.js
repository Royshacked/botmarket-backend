// THE COMPANY LAYER ON THE SCHEDULE (services/situation/companyWatch.js): from Monday 06:00 UTC the look in pieces, then
// the flags, then the triage inside the builds' ceiling, then a daily piece for the gaps. Off unless SITUATION_COMPANY.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companyDue, companyTick, thisWeeks, _setIO, COMPANY_STATE_ID } from '../../services/situation/companyWatch.js'

const at = (iso) => new Date(iso)
/** A state whose day is already scored (the daily score goes first; the weekly chain's tests start after it). */
const scoredOn = (iso, st) => ({ ...(st ?? {}), scored_day: iso.slice(0, 10) })
const W = '2026-11-30' // a Monday

test('companyDue: waits until Monday 06:00 UTC, then look → flag → triage → parts → feed → a daily retry', () => {
    assert.equal(companyDue(at(`${W}T05:00:00Z`), null, null), 'wait')
    assert.equal(companyDue(at(`${W}T06:00:00Z`), scoredOn(`${W}T06:00:00Z`, null), null), 'look')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), scoredOn('2026-12-01T01:00:00Z', { week: W }), null), 'look', 'Tuesday: no hour to wait for')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), scoredOn('2026-12-01T01:00:00Z', { week: '2026-11-23', look_done: true }), null), 'look', 'last week\'s state is not this week\'s')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), scoredOn('2026-12-01T01:00:00Z', { week: W, look_done: true }), null), 'flag')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), scoredOn('2026-12-01T01:00:00Z', { week: W, look_done: true }), { _id: W }), 'triage')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), scoredOn('2026-12-01T01:00:00Z', { week: W, look_done: true, retry_day: '2026-12-01' }), { _id: W, triage: {} }), 'parts')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), scoredOn('2026-12-01T01:00:00Z', { week: W, look_done: true, parts_done: true, retry_day: '2026-12-01' }), { _id: W, triage: {} }), 'feed')
    assert.equal(companyDue(at('2026-12-01T01:00:00Z'), scoredOn('2026-12-01T01:00:00Z', { week: W, look_done: true, parts_done: true, feed_done: true, retry_day: '2026-12-01', scored_day: '2026-12-01' }), { _id: W, triage: {} }), 'nothing')
    assert.equal(companyDue(at('2026-12-02T01:00:00Z'), scoredOn('2026-12-02T01:00:00Z', { week: W, look_done: true, parts_done: true, feed_done: true, retry_day: '2026-12-01' }), { _id: W, triage: {} }), 'retry')
})

function harness({ state = null, flags = null, spent = 0, cap = Infinity, look = { looked: 200, left: 0 }, scored = true } = {}) {
    const saved = [], did = []
    // `scored`: today's daily score already done, so the tick goes on to the week's steps.
    const rec = scored ? { week: W, ...(state ?? {}), scored_day: '2026-12-01' } : state
    const coll = { findOne: async () => rec, updateOne: async (q, u) => { assert.equal(q._id, COMPANY_STATE_ID); saved.push(u.$set) } }
    _setIO({ on: () => true, now: () => at('2026-12-01T10:00:00Z'), db: async () => ({ collection: () => coll }), flags: async () => flags, moves: async () => { did.push('moves') },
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
    _setIO({ parts: async (o) => { got = o; return { ok: true, reviewed: [1], closed: [], gone: [], failed: [], cost_usd: 1.2 } } })
    const r = await companyTick()
    assert.deepEqual([r.did, r.reviewed, got.budget, got.asOf], ['parts', 1, 15, '2026-12-01'])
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

test('a new week starts clean: the first save clears last week\'s marks, so the parts run again (bug 2026-12-08)', async () => {
    // The record as dev had it: last week's parts and feed done.
    let rec = { _id: COMPANY_STATE_ID, week: '2026-11-23', look_done: true, parts_done: true, parts_at: '2026-11-28T06:19:10Z', parts_cost_usd: 1.85, feed_done: true, feed_at: '2026-11-28T17:22:31Z', feed_queued: 25, retry_day: '2026-11-29' }
    const apply = (u) => { rec = { ...rec, ...u.$set }; for (const k of Object.keys(u.$unset ?? {})) delete rec[k] }
    const coll = { findOne: async () => rec, updateOne: async (q, u) => apply(u) }
    _setIO({ on: () => true, now: () => at('2026-12-01T10:00:00Z'), db: async () => ({ collection: () => coll }), flags: async () => ({ _id: W, triage: {} }),
        look: async () => ({ looked: 10, left: 0 }), parts: async () => ({ ok: true, reviewed: [1], closed: [], gone: [], failed: [], cost_usd: 2 }),
        score: async () => ({ ok: true, parts: 1, companies: 5 }) })
    // The first tick is the day's score: its save moves the week on and clears last week's marks.
    assert.equal((await companyTick()).did, 'score')
    assert.equal(rec.week, W)
    assert.deepEqual([rec.parts_done, rec.feed_done, rec.parts_at, rec.look_done], [undefined, undefined, undefined, undefined], 'last week\'s marks are gone')
    assert.equal((await companyTick()).did, 'look')
    assert.equal(rec.look_done, true)
    assert.equal((await companyTick()).did, 'parts', 'the week\'s parts run')
    assert.equal(rec.parts_done, true)
    // Within the week, saves merge (nothing is cleared).
    assert.equal((await companyTick()).did, 'feed')
    assert.deepEqual([rec.look_done, rec.parts_done], [true, true])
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

test('a record already moved to this week with last week\'s marks: the parts run (dev\'s record, 2026-12-08)', async () => {
    const rec = { _id: COMPANY_STATE_ID, week: '2026-12-07', look_done: true, looked_at: '2026-12-07T08:13:34Z', retry_day: '2026-12-08',
        parts_done: true, parts_at: '2026-11-28T06:19:10Z', feed_done: true, feed_at: '2026-11-28T17:22:31Z' }
    const s = thisWeeks(rec, '2026-12-07')
    assert.deepEqual([s.look_done, s.parts_done, s.feed_done], [true, undefined, undefined])
    assert.equal(companyDue(at('2026-12-08T12:00:00Z'), scoredOn('2026-12-08T12:00:00Z', s), { _id: '2026-12-07', triage: {} }), 'parts')
    assert.equal(thisWeeks({ week: W, parts_done: true }, W).parts_done, true, 'a mark with no time is kept')
})

test('THE DAILY SCORE: first, once a day — never held by the week\'s steps; not on the day the weekly parts scored; marked done either way', async () => {
    const done = { week: W, look_done: true, parts_done: true, feed_done: true, retry_day: '2026-12-02' }
    assert.equal(companyDue(at('2026-12-02T10:00:00Z'), done, { _id: W, triage: {} }), 'score')
    assert.equal(companyDue(at(`${W}T06:00:00Z`), { week: W }, null), 'score', 'a Monday: before the look')
    assert.equal(companyDue(at('2026-12-02T10:00:00Z'), { week: W, look_done: true, scored_day: '2026-12-01' }, { _id: W, triage: {} }), 'score', 'the parts not run yet (a spent ceiling): scored anyway')
    assert.equal(companyDue(at('2026-12-02T10:00:00Z'), { ...done, scored_day: '2026-12-02' }, { _id: W, triage: {} }), 'nothing')
    assert.equal(companyDue(at('2026-12-02T10:00:00Z'), { ...done, parts_at: '2026-12-02T07:00:00Z' }, { _id: W, triage: {} }), 'nothing', 'the weekly scored today')
    // The harness's day is 2026-12-01: its retry first, then the score.
    const h = harness({ state: { ...done, retry_day: '2026-12-01' }, flags: { _id: W, triage: {} }, scored: false })
    _setIO({ score: async () => ({ ok: true, parts: 3, companies: 40 }) })
    let r = await companyTick()
    assert.deepEqual([r.did, r.parts, r.companies, h.saved[0].scored_day], ['score', 3, 40, '2026-12-01'])
    assert.deepEqual(h.did, ['moves'], 'the moves between the entities are measured with it')
    const h2 = harness({ state: { ...done, retry_day: '2026-12-01' }, flags: { _id: W, triage: {} }, scored: false })
    _setIO({ score: async () => ({ ok: false, reason: 'no network to score on' }) })
    r = await companyTick()
    assert.deepEqual([r.did, r.ok, h2.saved[0].scored_day], ['score', false, '2026-12-01'], 'nothing to score on: tomorrow')
})
