// Part 8 (services/network/grade.js, control.js; the freeze in windows.js, store.js, score.js). No network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FORWARD_FROM, frozen, refuseRedo, levelOn, returnOf, oddsRows, callRows, networkCalls, controlCalls, gradeDue, _setIO as _setGrade } from '../../services/network/grade.js'
import { readControl, controlPrompt, controlWeek, _setIO as _setControl } from '../../services/network/control.js'
import { save, _setDeps as _setStore } from '../../services/network/store.js'
import { askWeek } from '../../services/network/ask.js'

const W0 = '2026-12-12', W1 = FORWARD_FROM
const LINE = { dates: ['2026-12-17', '2026-12-18', '2027-01-15', '2027-01-18', '2027-02-17'], levels: [99, 100, 110, 108, 90] }
const SPY = { dates: LINE.dates, levels: [100, 100, 102, 102, 101] }
const E = (code, kind = 'industry', facts = {}) => ({ code, kind, name: code, about: 'a thing', facts, sources: { price: { group: true } } })

test('the freeze: from the forward test on, no step runs a week again', async () => {
    assert.equal(frozen(W0), false)
    assert.equal(frozen(W1), true)
    assert.doesNotThrow(() => refuseRedo(W0, true))
    assert.doesNotThrow(() => refuseRedo(W1, false))
    assert.throws(() => refuseRedo(W1, true), /frozen/)
    await assert.rejects(() => askWeek(W1, { redo: true }), /frozen/, 'a step refuses before it reads anything')
})

test('the freeze in the store: a frozen week\'s final score and control are written once; an open week\'s may change', async () => {
    const docs = new Map(), events = []
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === 'network_states' ? q._id.$in.map(id => docs.get(id)).filter(Boolean) : []) }),
        replaceOne: async (f, d) => { docs.set(f._id, d) },
        insertMany: async (es) => { events.push(...es) },
    })
    _setStore({ db: async () => ({ collection: coll }), now: () => '2026-12-20T00:00:00.000Z' })
    const st = (week, scored, final = true) => ({ entity: 'X', week, now: { happening: [], decides: [], undecided: [] }, measured: [], parent_moves: [], nothing_new_since: null, model: null,
        scored: { final, months: [{ by: '2027-01-18', win: scored, lose: [0, 0, 0] }] } })
    await save('state', [st(W1, [0.5, 0, 0], false)], { why: 't' })
    await save('state', [st(W1, [0.7, 0, 0])], { why: 't' })
    assert.equal(docs.get(`X|${W1}`).scored.months[0].win[0], 0.7, 'a score that is not final (the gate\'s, mid-run) is written over')
    await assert.rejects(() => save('state', [st(W1, [0.2, 0, 0])], { why: 't' }), /frozen/)
    await save('state', [st(W0, [0.7, 0, 0])], { why: 't' })
    await save('state', [st(W0, [0.2, 0, 0])], { why: 't' })
    assert.equal(docs.get(`X|${W0}`).scored.months[0].win[0], 0.2, 'an open week is rewritten')
    assert.equal(docs.get(`X|${W1}`).scored.months[0].win[0], 0.7, 'a frozen week keeps its first score')
})

test('lines: the level on a day is the last close on or before it; a return between two days', () => {
    assert.equal(levelOn(LINE, '2027-01-16'), 110)
    assert.equal(levelOn(LINE, '2026-12-01'), null)
    assert.ok(Math.abs(returnOf(LINE, W1, '2027-01-18') - 0.08) < 1e-9)
    assert.equal(returnOf(LINE, '2026-01-01', '2027-01-18'), null)
})

test('odds: an answered question is graded on the odds it had the last week before its answer, only when that week is frozen', () => {
    const byCode = new Map([['X', E('X', 'company', { symbol: 'XX' })]])
    const q = (id, on) => ({ id, entity: 'X', status: 'answered', answered: { answer: 'up', on }, asks: 'event', by: on })
    const odds = [{ question: 'a', week: W1, p: { up: 0.7, same: 0.3 } }, { question: 'a', week: '2027-01-01', p: { up: 0.9, same: 0.1 } },
        { question: 'b', week: W0, p: { up: 0.6, same: 0.4 } }]
    const rows = oddsRows([q('a', '2027-01-01'), q('b', '2026-12-20'), { id: 'c', status: 'open' }], odds, byCode)
    assert.deepEqual(rows.map(r => [r.run_id, r.option, r.p, r.outcome]), [['q|a', 'up', 0.7, 1], ['q|a', 'same', 0.3, 0]], 'the week before the answer, not its own; b was priced before the freeze')
    assert.equal(rows[0].writer, 'forecast')
    assert.equal(rows[0].layer, 'company')
    assert.equal(rows[0].symbol, 'XX')
})

test('calls: a frozen week\'s near and far calls, each at its window\'s end once its day has come, against its own price; the S&P beside', () => {
    const byCode = new Map([['X', E('X')], ['Y', E('Y')], ['macro', E('macro', 'economy')]])
    const lines = new Map([['X', LINE], ['Y', LINE], ['M_SPY', SPY]])
    const nf = (side) => ({ near: { from: W1, to: '2027-01-18', call: { side, size: 'small' } }, far: { from: '2027-01-18', to: '2027-02-17', call: { side, size: 'medium' } } })
    const states = [{ entity: 'X', week: W1, scored: nf('up') }, { entity: 'Y', week: W1, scored: nf('down') },
        { entity: 'X', week: W0, scored: nf('up') }, { entity: 'macro', week: W1, scored: nf('up') },
        { entity: 'X', week: W1, scored: { near: { to: '2027-03-18', call: { side: 'up', size: 'small' } }, far: null } }]
    const rows = callRows(states, { writer: 'forecast', calls: networkCalls, lines, byCode, today: '2027-03-20' })
    assert.deepEqual(rows.map(r => [r._id, r.side, Math.round(r.ret * 100), r.right]), [
        [`forecast|X|${W1}|2027-01-18`, 'long', 8, true], [`forecast|X|${W1}|2027-02-17`, 'long', -10, false],
        [`forecast|Y|${W1}|2027-01-18`, 'short', 8, false], [`forecast|Y|${W1}|2027-02-17`, 'short', -10, true],
    ], 'March has no close yet; the open week and the economy are not graded')
    assert.equal(rows[0].benchmark.name, 'SPY')
    assert.ok(Math.abs(rows[0].benchmark.ret - 0.02) < 1e-9)
    assert.equal(rows[0].made_on, W1)
    assert.equal(rows[0].size, 'small')
    assert.equal(rows[0].window, 'near'); assert.equal(rows[1].window, 'far')
})

test('the control: one chance per day; its call by the same rule; graded like the network', () => {
    const days = ['2027-01-18', '2027-02-17']
    assert.equal(readControl({ why: 'w', days: [{ by: days[0], p_up: 0.7 }] }, days), null, 'a day missing')
    const c = readControl({ why: 'w', days: [{ by: days[0], p_up: 0.75 }, { by: days[1], p_up: 0.5 }] }, days)
    assert.deepEqual(c.months.map(m => m.call), [{ side: 'up', size: 'small' }, null])
    assert.match(controlPrompt(E('X', 'company', { symbol: 'XX' }), W1, days), /XX[\s\S]*TODAY: 2026-12-18[\s\S]*2027-01-18, 2027-02-17/)
    const rows = callRows([{ entity: 'X', week: W1, control: c }], { writer: 'forecast_control', calls: controlCalls, lines: new Map([['X', LINE]]), byCode: new Map([['X', E('X')]]), today: '2027-03-01' })
    assert.deepEqual(rows.map(r => [r._id, r.right]), [[`forecast_control|X|${W1}|2027-01-18`, true]])
})

test('controlWeek: asks only a frozen week\'s called entities without a control, and keeps the answer on the State', async () => {
    const saved = []
    const st = (entity, called, control = null) => ({ entity, week: W1, control, scored: { near: { from: W1, to: '2027-01-18', call: called ? { side: 'up', size: 'small' } : null }, far: null } })
    _setControl({ read: async (r) => (r === 'entity' ? [E('A'), E('B'), E('C'), { ...E('macro', 'economy'), sources: { price: null } }] : [st('A', true), st('B', false), st('C', true, { months: [] }), st('macro', true)]),
        save: async (r, docs) => { saved.push(...docs) },
        call: async (a) => { a.onUsage?.(null); return { data: { why: 'w', days: [{ by: '2027-01-18', p_up: 0.4 }] } } }, system: () => 'S' })
    const r = await controlWeek(W1)
    assert.equal(r.asked, 1)
    assert.deepEqual(saved.map(s => [s.entity, s.control.months[0].p_up]), [['A', 0.4]], 'B has no call, C has its control, the economy has no price')
    assert.equal((await controlWeek(W0)).skipped, 'not a frozen week')
})

test('gradeDue: rows from the frozen weeks, through the shared writers; a failure is reported, not thrown', async () => {
    const put = { q: [], c: [] }
    _setGrade({ read: async (r) => (r === 'state' ? [{ entity: 'X', week: W1, scored: { near: { from: W1, to: '2027-01-18', call: { side: 'up', size: 'small' } }, far: null } }] : []),
        lines: async () => ({ byCode: new Map([['X', E('X')]]), lines: new Map([['X', LINE]]), today: '2027-02-01' }),
        putQuestions: async (rows) => { put.q.push(...rows); return rows.length }, putCalls: async (rows) => { put.c.push(...rows); return rows.length } })
    const r = await gradeDue()
    assert.deepEqual([r.questions, r.calls, r.control], [0, 1, 0])
    _setGrade({ lines: async () => { throw new Error('no engine') } })
    assert.equal((await gradeDue()).error, 'no engine')
})
