// A user's pick (services/network/picks.js — mentor-house-setups.md flow B). No database, no network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickCompany, livePicks, _setIO, PICK_DAYS } from '../../services/network/picks.js'

const fakeDb = () => {
    const rows = new Map()
    return {
        rows,
        collection: () => ({
            updateOne: async (f, u) => { const r = rows.get(f.code) ?? { ...u.$setOnInsert, users: [] }; Object.assign(r, u.$set); for (const x of [].concat(u.$addToSet?.users ?? [])) if (!r.users.includes(x)) r.users.push(x); rows.set(f.code, r) },
            countDocuments: async () => 0,
            find: (f) => ({ toArray: async () => [...rows.values()].filter(r => r.at >= f.at.$gte) }),
        }),
    }
}
const flush = () => new Promise(r => setImmediate(r))

test('pickCompany: kept, run in the latest week, then queued for Prometheus with the waiting build', async () => {
    const db = fakeDb(), calls = []
    _setIO({ held: async () => [], db: async () => db, writeDb: async () => db, reader: () => false, now: () => new Date('2026-12-13T10:00:00Z'), entity: async (c) => (c === 'C_ACME' ? { code: c } : null), weeks: async () => ['2026-12-11', '2026-12-12'],
        runWeek: async (w, o) => { calls.push(['run', w, o.codes]); return { cost_usd: 0.08 } }, queue: async (s, ctx, who) => { calls.push(['queue', s, who.sessionId]); return { ok: true } } })
    assert.deepEqual(await pickCompany({ symbol: 'acme', user_id: 'u1', sessionId: 's1' }), { ok: true, code: 'C_ACME', week: '2026-12-12', status: 'running' })
    await flush(); await flush()
    assert.deepEqual(calls, [['run', '2026-12-12', ['C_ACME']], ['queue', 'ACME', 's1']])
    assert.deepEqual(db.rows.get('C_ACME').users, ['u1'])
    assert.deepEqual([...await livePicks(new Date('2026-12-20T00:00:00Z'))], ['C_ACME'])
    assert.equal((await livePicks(new Date(Date.parse('2026-12-13T10:00:00Z') + (PICK_DAYS + 1) * 86_400_000))).size, 0, 'it lapses unless picked again')
    assert.match((await pickCompany({ symbol: 'SPY' })).reason, /not in the house's network/)
    assert.equal((await pickCompany({ symbol: '' })).ok, false)
})

test('livePicks: a user\'s open setup on a house plan keeps its company live past the pick\'s days; a failed read leaves the picks', async () => {
    const db = fakeDb()
    _setIO({ db: async () => db, writeDb: async () => db, reader: () => false, held: async () => ['NSC'] })
    assert.deepEqual([...await livePicks(new Date('2027-06-01T00:00:00Z'))], ['C_NSC'])
    _setIO({ held: async () => { throw new Error('down') } })
    assert.deepEqual([...await livePicks(new Date('2027-06-01T00:00:00Z'))], [])
})

test('pickCompany with wait (the analysis department): the company is read before it returns, and nothing is queued — the caller runs Prometheus', async () => {
    const db = fakeDb(), calls = []
    _setIO({ held: async () => [], db: async () => db, writeDb: async () => db, reader: () => false, now: () => new Date('2026-12-13T10:00:00Z'), entity: async (c) => ({ code: c }), weeks: async () => ['2026-12-12'],
        runWeek: async (w, o) => { calls.push(['run', w, o.codes]); return { cost_usd: 0.08 } }, queue: async () => { calls.push(['queue']); return { ok: true } } })
    assert.deepEqual(await pickCompany({ symbol: 'ACME', user_id: 'u1', wait: true }), { ok: true, code: 'C_ACME', week: '2026-12-12', status: 'read' })
    await flush(); await flush()
    assert.deepEqual(calls, [['run', '2026-12-12', ['C_ACME']]])
})

test('pickCompany on a READER (prod on dev\'s network): the pick is kept on the source, nothing is run or queued', async () => {
    const db = fakeDb(), calls = []
    _setIO({ held: async () => [], db: async () => db, writeDb: async () => db, reader: () => true, now: () => new Date('2026-12-13T10:00:00Z'), entity: async (c) => ({ code: c }),
        weeks: async () => ['2026-12-11'], runWeek: async () => { calls.push('run') }, queue: async () => { calls.push('queue') } })
    assert.deepEqual(await pickCompany({ symbol: 'ACME', user_id: 'u1' }), { ok: true, code: 'C_ACME', week: '2026-12-11', status: 'kept' })
    assert.deepEqual(await pickCompany({ symbol: 'ACME', wait: true }), { ok: false, reason: 'the house reads it in its next weekly run' })
    await flush()
    assert.deepEqual([calls, db.rows.has('C_ACME')], [[], true])
    _setIO({ reader: () => false })
})

test('readThenAsk (code review 2026-12-13): a company already read is asked at once; a new one is read first; a reader asks at once; not in the network refuses', async () => {
    const { readThenAsk } = await import('../../services/network/picks.js')
    const db = fakeDb(), calls = []
    const io = (o) => _setIO({ held: async () => [], db: async () => db, writeDb: async () => db, reader: () => false, now: () => new Date('2026-12-13T10:00:00Z'),
        entity: async (c) => (c === 'C_GONE' ? null : { code: c }), weeks: async () => ['2026-12-11'], queue: async () => ({ ok: true }),
        runWeek: async (w, x) => { calls.push(['run', x.codes[0]]); return {} }, ask: async (s) => { calls.push(['ask', s]); return { ok: true, symbol: s } }, ...o })
    io({ read: async () => true })
    assert.deepEqual(await readThenAsk({ symbol: 'acme' }), { ok: true, symbol: 'ACME' })
    assert.deepEqual(calls, [['ask', 'ACME']], 'read before: no run first')
    calls.length = 0; io({ read: async () => false })
    await readThenAsk({ symbol: 'NEWCO' })
    assert.deepEqual(calls, [['run', 'C_NEWCO'], ['ask', 'NEWCO']])
    calls.length = 0; io({ read: async () => false, reader: () => true })
    await readThenAsk({ symbol: 'NEWCO' })
    assert.deepEqual(calls, [['ask', 'NEWCO']], 'a reader runs no network')
    assert.equal((await readThenAsk({ symbol: 'GONE' })).reason, 'not_in_network')
    calls.length = 0; io({ read: async () => false, runWeek: async () => { const e = new Error('the week is running'); e.code = 'week_running'; throw e } })
    await readThenAsk({ symbol: 'NEWCO' })
    assert.deepEqual(calls, [['ask', 'NEWCO']], 'a run the week refuses keeps the pick and asks')
    _setIO({ reader: () => false })
})
