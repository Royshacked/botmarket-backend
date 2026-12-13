// The card when the house's plan behind a user's setup changes (services/houseChange.service.js — network-ui.md 9, 14).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeOf, cardText, onHouseSetups, answerChange, _setIO } from '../../services/houseChange.service.js'
import { toUserSetups } from '../../services/setup.fromHouse.js'

const sc = (id, entry, stop, target) => ({ id, label: null, entry: { kind: 'limit', price: entry }, stop: { price: stop, chart: 'day' }, targets: [{ price: target, rr: 2 }], when: { kind: 'now' }, valid_until: '2027-06-30', ev: 0.5 })
const H = (key, scenarios) => ({ key, side: 'long', scale: 'long', ends_on: '2027-06-30', time_exit: '2027-06-30', setup: true, why: 'x', scenarios })
const doc = (id, horizons) => ({ id, symbol: 'ACME', trade_id: 't1', made_at: '2026-12-05T10:00:00Z', horizons })
const userSetup = (status = 'looking', over = {}) => {
    const s = toUserSetups(doc('d1', [H('h1', [sc('A', 95, 90, 110)])]), 'h1').setups[0]
    s.scenarios[0].quantity = 100
    return { ...s, id: 'u_s1', userId: 'u1', status, ...over }
}

test('changeOf: the same plan — none; a new one — a redraw (its stop and targets); none on the horizon — retired; in a position or not', () => {
    const same = doc('d2', [H('h1', [sc('A', 95, 90, 110)])])
    assert.equal(changeOf(userSetup(), same), null)
    const moved = changeOf(userSetup('long'), doc('d2', [H('h1', [sc('A', 95, 92, 115)])]))
    assert.deepEqual([moved.kind, moved.in_position, moved.stop, moved.targets], ['redraw', true, 92, [115]])
    assert.deepEqual([changeOf(userSetup(), null).kind, changeOf(userSetup(), doc('d2', [H('h2', [sc('A', 1, 0.5, 2)])])).kind], ['retired', 'retired'])
    assert.match(cardText({ asset: 'ACME' }, { kind: 'retired', in_position: true }), /go out now/)
    assert.match(cardText({ asset: 'ACME' }, moved), /stop 92, targets 115/)
})

const fakeColl = (rows) => ({
    rows,
    find: () => ({ toArray: async () => rows.filter(r => !r.closed) }),
    findOne: async (f) => rows.find(r => r.id === f.id) ?? null,
    updateOne: async (f, u) => { const r = rows.find(x => x.id === f.id); for (const [k, v] of Object.entries(u.$set ?? {})) { if (k.includes('.')) { const [a, b] = k.split('.'); r[a] = { ...(r[a] ?? {}), [b]: v } } else r[k] = v } for (const k of Object.keys(u.$unset ?? {})) delete r[k] },
})

test('onHouseSetups: a card a changed setup, the same one only relinked; the change waits on the setup', async () => {
    const a = userSetup(), b = { ...userSetup(), id: 'u_s2', userId: 'u2' }
    b.scenarios = [{ ...b.scenarios[0] }]
    const coll = fakeColl([a, b]), cards = []
    _setIO({ coll: async () => coll, post: async (c) => { cards.push(c); return {} }, now: () => '2026-12-13T00:00:00Z' })
    const r = await onHouseSetups({ before: { id: 'd1' }, after: doc('d2', [H('h1', [sc('A', 96, 91, 112)])]) })
    assert.deepEqual(r, { carded: 2, same: 0 })
    assert.equal(a.house.setup_id, 'd2', 'linked to the new doc')
    assert.equal(a.house_change.kind, 'redraw')
    assert.deepEqual([cards[0].actions.primary.label, cards[0].actions.dismiss], ['Confirm', true])
    assert.equal(cards[0].payload.setupId, 'u_s1')
    assert.deepEqual(await onHouseSetups({ before: null }), { carded: 0, same: 0 })
})

test('answerChange: dismiss keeps it; retired — closes, or exits a position; a redraw re-sized to the same risk, the stop moved through Talos in a position', async () => {
    const calls = []
    const io = (rows) => ({ coll: async () => fakeColl(rows), close: async (id) => { calls.push(['close', id]); return { ok: true } }, manage: async (id, u, v) => { calls.push(['manage', v]); return { ok: true } },
        commit: async (s, o) => { calls.push(['commit', s.scenarios[0].quantity, o.updateId]); return { ok: true } }, now: () => 'now' })
    const r1 = [{ ...userSetup(), house_change: { kind: 'retired', in_position: false } }]
    _setIO(io(r1))
    assert.deepEqual(await answerChange('u_s1', 'u1', 'dismiss'), { ok: true, done: 'kept' })
    assert.equal(r1[0].house_change, undefined)
    const r2 = [{ ...userSetup(), house_change: { kind: 'retired', in_position: false } }]
    _setIO(io(r2)); assert.equal((await answerChange('u_s1', 'u1', 'confirm')).done, 'closed')
    const r3 = [{ ...userSetup('long'), house_change: { kind: 'retired', in_position: true } }]
    _setIO(io(r3)); assert.equal((await answerChange('u_s1', 'u1', 'confirm')).done, 'exited')
    const to = toUserSetups(doc('d2', [H('h1', [sc('A', 95, 85, 120)])]), 'h1').setups[0]
    const r4 = [{ ...userSetup('long'), house_change: { kind: 'redraw', in_position: true, to, stop: 85, targets: [120] } }]
    _setIO(io(r4)); calls.length = 0
    assert.equal((await answerChange('u_s1', 'u1', 'confirm', { accounts: [{ id: 'a1' }] })).done, 'moved')
    // risk 5 × 100 = 500 → over the new 10 a share → 50 shares; then the stop moved.
    assert.deepEqual(calls, [['commit', 50, 'u_s1'], ['manage', 'move_stop']])
    assert.equal(r4[0].position_state.pending_action.proposal.stop, 85)
    assert.equal((await answerChange('u_s1', 'u2', 'confirm')).reason, 'not_found', 'not theirs')
    assert.equal((await answerChange('u_s1', 'u1', 'maybe')).reason, 'bad_action')
})

test('answerChange: a resting entry (hit) is pulled before the redraw, then armed again', async () => {
    const calls = []
    const to = toUserSetups(doc('d2', [H('h1', [sc('A', 94, 89, 110)])]), 'h1').setups[0]
    const rows = [{ ...userSetup('hit'), house_change: { kind: 'redraw', in_position: false, to } }]
    _setIO({ coll: async () => fakeColl(rows), disarm: async () => { calls.push('disarm'); return { ok: true } }, arm: async () => { calls.push('arm'); return { ok: true } },
        commit: async () => { calls.push('commit'); return { ok: true } }, manage: async () => { calls.push('manage'); return { ok: true } } })
    assert.equal((await answerChange('u_s1', 'u1', 'confirm', { accounts: [{ id: 'a1' }] })).done, 'redrawn')
    assert.deepEqual(calls, ['disarm', 'commit', 'arm'])
})

test('answerChange: a redraw without accounts takes the setup\'s own', async () => {
    const seen = []
    const to = toUserSetups(doc('d2', [H('h1', [sc('A', 94, 89, 110)])]), 'h1').setups[0]
    const rows = [{ ...userSetup(), accounts: [{ id: 'acc9' }], house_change: { kind: 'redraw', in_position: false, to } }]
    _setIO({ coll: async () => fakeColl(rows), commit: async (_s, o) => { seen.push(o.accounts); return { ok: true } } })
    assert.equal((await answerChange('u_s1', 'u1', 'confirm')).done, 'redrawn')
    assert.deepEqual(seen, [[{ id: 'acc9' }]])
    rows[0].accounts = []; rows[0].house_change = { kind: 'redraw', in_position: false, to }
    assert.equal((await answerChange('u_s1', 'u1', 'confirm')).reason, 'no_venue')
})
