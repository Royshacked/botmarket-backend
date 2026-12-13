import { test } from 'node:test'
import assert from 'node:assert/strict'

import { toUserSetups, splitSize, HORIZON_OF } from '../../services/setup.fromHouse.js'
import { combineSetups } from '../../services/proteus/combine.js'
import { setupReadiness, normalizeSetup } from '../../services/setup.schema.js'
import { sizePlan } from '../../services/mentorSummary.util.js'

// The house's setup → the user's (setup.fromHouse.js; mentor-house-setups.md §3).

const sc = (id, entry, stop, target, over = {}) => ({ id, label: over.label ?? null, entry: { kind: 'limit', price: entry, ...(over.entry ?? {}) }, stop: { price: stop, chart: 'day' }, targets: [{ price: target, rr: 2 }], when: over.when ?? { kind: 'now' }, valid_until: over.valid_until ?? '2027-06-30', ev: over.ev ?? 0.5 })
const H = (key, side, scale, ends_on, scenarios, over = {}) => ({ key, side, scale, ends_on, time_exit: ends_on, setup: true, why: 'the house view', scenarios, ...over })
const doc = (horizons) => ({ id: 'setup_1', symbol: 'ACME', trade_id: 't1', as_of: '2026-12-04', made_at: '2026-12-05T10:00:00Z', horizons })
const ready = (s, size = { unit: 'risk_cash', value: 500 }) => setupReadiness(normalizeSetup(sizePlan(s, size, { balance: 100000 }).plan), true)

test('a limit plan: a resting entry, its stop and target legs, the range his tracker kills it on, his dates; ready once sized', () => {
    const r = toUserSetups(doc([H('h1', 'long', 'long', '2027-06-30', [sc('A', 95, 90, 110, { label: 'a pullback' })])]), 'h1')
    assert.equal(r.ok, true)
    const s = r.setups[0]
    assert.deepEqual([s.asset, s.direction, s.type, s.entry_mode, s.trade_mode], ['ACME', 'long', 'long term', 'limit', 'thesis'])
    const x = s.scenarios[0]
    assert.deepEqual([x.name, x.entry_legs[0].price, x.stop_legs[0].price, x.target_legs[0].price], ['a pullback', 95, 90, 110])
    assert.deepEqual([x.validity.lower, x.validity.upper, x.validity.on_break, x.validity.on_away], [90, 110, 'close', 'pass'], 'through the stop: dead; through the target before a fill: it ran')
    assert.equal(s.time_exit, '2027-06-30T20:00:00.000Z')
    assert.deepEqual(s.house, { setup_id: 'setup_1', trade_id: 't1', horizon: 'h1', made_at: '2026-12-05T10:00:00Z' })
    assert.equal(r.group, null)
    assert.deepEqual(ready(s).missing, [])
})

test('a break is a trigger on its close (at market, `about` the line), judged as a condition; a short mirrors', () => {
    const s = toUserSetups(doc([H('h1', 'short', 'swing', '2027-03-31', [sc('A', 30.65, 34.8, 27.02, { entry: { kind: 'break', chart: 'week' } })])]), 'h1').setups[0]
    const leg = s.scenarios[0].entry_legs[0]
    assert.deepEqual([leg.trigger, leg.timeframe, leg.about, leg.price], ['a weekly close below 30.65', 'week', 30.65, null])
    assert.equal(s.entry_mode, 'conditional')
    assert.equal(s.scenarios[0].conditions[0].text, 'a weekly close below 30.65')
    assert.deepEqual([s.scenarios[0].validity.lower, s.scenarios[0].validity.upper], [27.02, 34.8])
    assert.equal(s.type, 'swing')
    assert.deepEqual(ready(s).missing, [])
})

test('when: a date is a live check; a close past a level latches, with its level and his stop as the arming floor', () => {
    const d = doc([H('h1', 'long', 'year', '2027-12-31', [
        sc('A', 95, 90, 110, { when: { kind: 'date', on: '2027-02-08', why: 'after the report' } }),
        sc('B', 105, 99, 125, { when: { kind: 'close', level: 104, dir: 'over', chart: 'day', why: 'a break first' } }),
    ])])
    const s = toUserSetups(d, 'h1').setups[0]
    assert.deepEqual(s.scenarios.map(x => x.conditions.map(c => [c.text, c.persistence])), [
        [['not before the 2027-02-08 session (after the report)', 'live']],
        [['only after a daily close above 104 (a break first)', 'latching']],
    ])
    assert.deepEqual([s.scenarios[1].arm_close, s.scenarios[1].arm_floor], [104, 99])
    assert.equal(s.entry_mode, 'conditional')
    assert.equal(s.scenarios.length, 2, 'his alternatives, as they are: the user confirms none')
    assert.deepEqual(ready(s).missing, [])
})

test('the combined plan: one setup a part, each its own stop, target and time exit, linked; the size split equally', () => {
    const d = doc([H('h2', 'long', 'long', '2027-09-30', [sc('A', 322.95, 307.24, 346.51)]), H('h3', 'long', 'year', '2028-02-15', [sc('A', 321.86, 307.24, 365.43)])])
    Object.assign(d, combineSetups(d))
    const r = toUserSetups(d, 'combined')
    assert.equal(r.ok, true)
    assert.deepEqual(r.group, { id: 'setup_1|combined', parts: 2 })
    assert.deepEqual(r.setups.map(s => [s.group.part, s.scenarios[0].entry_legs[0].price, s.scenarios[0].target_legs[0].price, s.time_exit]), [
        ['h2', 322.95, 346.51, '2027-09-30T20:00:00.000Z'], ['h3', 322.95, 365.43, '2028-02-15T20:00:00.000Z']])
    assert.deepEqual(splitSize({ unit: 'risk_cash', value: 500 }, 2), { unit: 'risk_cash', value: 250 })
    assert.deepEqual(splitSize({ unit: 'shares', value: 101 }, 2), { unit: 'shares', value: 50 })
    assert.deepEqual(splitSize({ unit: 'risk_pct', value: 1 }, 1), { unit: 'risk_pct', value: 1 })
    for (const s of r.setups) assert.deepEqual(ready(s, splitSize({ unit: 'risk_cash', value: 500 }, 2)).missing, [])
})

test('refusals: no horizon, no setup on it (his reason), no combined plan, a conflict', () => {
    const d = doc([H('h1', 'long', 'long', '2027-06-30', [], { setup: false, why: 'the fall is still heavy' })])
    assert.match(toUserSetups(d, 'h1').reason, /no setup on this horizon: the fall is still heavy/)
    assert.match(toUserSetups(d, 'h9').reason, /no horizon h9/)
    assert.match(toUserSetups(d, 'combined').reason, /no combined plan/)
    assert.match(toUserSetups({ ...d, conflict: [{}] }, 'combined').reason, /both ways/)
    assert.equal(toUserSetups(null, 'h1').ok, false)
    assert.equal(HORIZON_OF.short, 'short term swing')
})

import { houseSetupsFor, _setIO } from '../../services/setup.fromHouse.js'

test('houseSetupsFor: only the live setup on the live trade; sized (a combined plan\'s parts an equal share), the house link kept through the contract', async () => {
    const d = doc([H('h2', 'long', 'long', '2027-09-30', [sc('A', 322.95, 307.24, 346.51)]), H('h3', 'long', 'year', '2028-02-15', [sc('A', 321.86, 307.24, 365.43)])])
    Object.assign(d, combineSetups(d))
    _setIO({ setups: async () => d, trade: async () => ({ id: 't1' }) })
    const r = await houseSetupsFor('acme', 'combined', { sizing: { unit: 'risk_cash', value: 500 }, balance: 100000, hasAccount: true })
    assert.equal(r.ok, true)
    // risk 250 a part over a 15.71 risk a share → 15 shares each.
    assert.deepEqual(r.setups.map(s => s.scenarios[0].quantity), [15, 15])
    assert.deepEqual(r.readiness.map(x => x.missing), [[], []])
    const kept = normalizeSetup(r.setups[0])
    assert.deepEqual(kept.house, { setup_id: 'setup_1', trade_id: 't1', horizon: 'h2', made_at: '2026-12-05T10:00:00Z' })
    assert.deepEqual(kept.group, { id: 'setup_1|combined', parts: 2, part: 'h2' })
    assert.equal(normalizeSetup({ asset: 'X' }).house, null, 'a setup of the user\'s own carries none')
    _setIO({ setups: async () => d, trade: async () => ({ id: 't2' }) })
    assert.match((await houseSetupsFor('ACME', 'h2')).reason, /no house setup on this name now/, 'a setup on a superseded trade is not offered')
    _setIO({ setups: async () => null, trade: async () => null })
    assert.equal((await houseSetupsFor('ACME', 'h2')).ok, false)
})

import { askHouseSetup } from '../../services/setup.fromHouse.js'
import { gatedTrade } from '../../services/proteus/model.js'
import { askedLines } from '../../services/proteus/run.js'

test('askHouseSetup (flow C): a live horizon on a side → the ask kept, his run started; refused: no horizon, ended, a bad side, one he already draws', async () => {
    const asks = [], runs = []
    const trade = { id: 't1', horizons: [{ key: 'h1', verdict: 'hold', ends_on: '2099-06-30' }, { key: 'h2', verdict: 'buy', ends_on: '2099-12-31' }, { key: 'h3', verdict: 'buy', ends_on: '2000-01-01' }] }
    _setIO({ trade: async () => trade, setups: async () => ({ trade_id: 't1', horizons: [{ key: 'h2' }] }), ask: async (a) => { asks.push(a); return { ok: true } }, run: async (s, o) => { runs.push([s, o.trigger.kind, o.trigger.detail]) } })
    assert.deepEqual(await askHouseSetup({ symbol: 'acme', horizon: 'h1', side: 'long', user_id: 'u1' }), { ok: true, status: 'building' })
    assert.deepEqual(asks, [{ symbol: 'ACME', key: 'h1', side: 'long', user_id: 'u1', ends_on: '2099-06-30' }])
    assert.deepEqual(runs, [['ACME', 'asked', 'a user asked for h1 on the long side (the house: HOLD)']])
    assert.match((await askHouseSetup({ symbol: 'ACME', horizon: 'h9', side: 'long' })).reason, /no such horizon/)
    assert.match((await askHouseSetup({ symbol: 'ACME', horizon: 'h3', side: 'long' })).reason, /ended/)
    assert.match((await askHouseSetup({ symbol: 'ACME', horizon: 'h1', side: 'up' })).reason, /a side/)
    assert.match((await askHouseSetup({ symbol: 'ACME', horizon: 'h2', side: 'long' })).reason, /already draws/)
    assert.equal((await askHouseSetup({ symbol: 'ACME', horizon: 'h2', side: 'short' })).ok, true, 'against the house\'s BUY')
})

test('his opening names a horizon asked by a user, and the house\'s verdict on it', () => {
    const trade = gatedTrade({ symbol: 'ACME', horizons: [{ key: 'h1', verdict: 'hold', ends_on: '2027-06-30' }, { key: 'h2', verdict: 'buy' }] }, ['buy'], [{ key: 'h1', side: 'long' }])
    const lines = askedLines(trade)
    assert.equal(lines.length, 1)
    assert.match(lines[0], /ASKED BY A USER: h1 on the long side — the house's verdict on it is HOLD/)
})
