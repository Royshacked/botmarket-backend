import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkSetups, checkHorizon, evOf, levelVocabulary, firstCloseAfter, nextWeekday, MIN_EV } from '../../services/proteus/model.js'

// Code's check of Proteus's setups (docs/design/proteus-setup-layer.md §4–§6; build step 4).

const TODAY = '2026-12-06'
const H1 = {
    key: 'h1', ends_on: '2027-03-31', sessions: 83, default_scale: 'long', side: 'long', verdict: 'buy', pt: 364.25,
    stops: [{ id: 'S1', chart: 'day', price: 273.77 }, { id: 'S2', chart: 'day', price: 310.06, assumed: true }],
    targets: [{ id: 'T1', price: 364.25 }, { id: 'T2', price: 386.48 }],
    entries: [{ id: 'now', kind: 'now', price: 317.18 }, { id: 'E1', kind: 'limit', price: 296.39 }, { id: 'E2', kind: 'break', price: 346.06 }],
}
const CANDS = { close: 317.18, charts: { day: { last_swing_low: { price: 278 }, last_swing_high: { price: 346.06 }, fall: { from: { price: 380.84 }, low: { price: 278 } } } }, horizons: [H1] }
const TRADE = { id: 't1', horizons: [{ key: 'h1', pt: 364.25, breaks: 'cloud buyers cut 2027 spend' }, { key: 'h2', verdict: 'hold' }] }
const Q = { id: 'q1', kind: 'first', text: 'which first', by: '2027-03-31', answers: [
    { id: 'a', chart: 'day', dir: 'over', level: 346.06, odds: 0.4 }, { id: 'b', chart: 'day', dir: 'under', level: 278, odds: 0.25 }, { id: 'c', none: true, odds: 0.35 }] }
const A = { id: 'A', label: 'the dip', entry: 'E1', stop: 'S1', targets: ['T1'], valid_until: '2027-03-31', answer: 'q1.c', odds: { fill: 0.4, target_first: 0.5, stop_first: 0.5 } }
const setup = (over = {}) => ({ key: 'h1', setup: true, why: 'a plan', scale: 'long', questions: [Q], scenarios: [A], ...over })
const check = (h) => checkSetups({ horizons: [h] }, { cands: CANDS, trade: TRADE, today: TODAY })

test('a valid setup is completed: ids into prices, reward : risk, the EV, the trade\'s event and time exits', () => {
    const r = check(setup())
    assert.equal(r.ok, true, r.reason)
    const h = r.value.horizons[0]
    const s = h.scenarios[0]
    assert.equal(s.entry.price, 296.39)
    assert.equal(s.stop.price, 273.77)
    assert.equal(s.targets[0].rr, 3)
    assert.equal(s.ev, evOf(0.5, 3, 0.5))
    assert.deepEqual(s.rests_on, { question: 'q1', answer: 'c' })
    assert.deepEqual(s.when, { kind: 'now' })
    assert.equal(h.event_exit, 'cloud buyers cut 2027 spend')
    assert.equal(h.time_exit, '2027-03-31')
    assert.equal(h.pt, 364.25)
})

test('no setup is an answer with a reason', () => {
    const r = check({ key: 'h1', setup: false, why: 'nothing worth the risk' })
    assert.equal(r.ok, true)
    assert.deepEqual(r.value.horizons[0].scenarios, [])
    assert.match(check({ key: 'h1', setup: false }).reason, /say why/)
})

test('every BUY / SELL horizon answered once; a HOLD or unknown one refused', () => {
    assert.match(checkSetups({ horizons: [] }, { cands: CANDS, trade: TRADE, today: TODAY }).reason, /missing: h1/)
    assert.match(checkSetups({ horizons: [setup(), { key: 'h2', setup: false, why: 'x' }] }, { cands: CANDS, trade: TRADE, today: TODAY }).reason, /no such BUY \/ SELL horizon: h2/)
    assert.match(checkSetups({ horizons: [setup(), setup()] }, { cands: CANDS, trade: TRADE, today: TODAY }).reason, /h1 twice/)
})

test('never another number: an id outside the candidates, a level no candidate names', () => {
    assert.match(check(setup({ scenarios: [{ ...A, stop: 'S9' }] })).reason, /stop S9 is not one of the candidates'/)
    assert.match(check(setup({ scenarios: [{ ...A, entry: '305' }] })).reason, /entry 305 is not/)
    assert.match(check(setup({ scenarios: [{ ...A, targets: ['T7'] }] })).reason, /target T7/)
    const q = { ...Q, answers: [{ ...Q.answers[0], level: 350 }, Q.answers[1], Q.answers[2]] }
    assert.match(check(setup({ questions: [q] })).reason, /level 350 is not a price the candidates name/)
})

test('the expected value: under +0.2R on his own odds is refused, with the numbers', () => {
    const r = check(setup({ scenarios: [{ ...A, odds: { fill: 0.5, target_first: 0.25, stop_first: 0.75 } }] }))
    assert.equal(r.ok, false)
    assert.match(r.reason, /its expected value is 0R \(0\.25 × 3 : 1 to T1 − 0\.75\) — under \+0\.2R/)
    assert.equal(evOf(0.3, 3, 0.7), MIN_EV)
    assert.match(check(setup({ scenarios: [{ ...A, odds: { fill: 0.5, target_first: 0.7, stop_first: 0.5 } }] })).reason, /at most 1 together/)
})

test('the sides: a stop over the entry, a target under it; the break\'s assumed stop under its line', () => {
    assert.match(check(setup({ scenarios: [{ ...A, entry: 'E1', stop: 'S2' }] })).reason, /stop S2 \(310\.06\) is not under entry E1/)
    const brk = { ...A, id: 'B', entry: 'E2', stop: 'S2', targets: ['T2'], when: { kind: 'close', chart: 'day', dir: 'over', level: 346.06, why: 'the break' }, answer: 'q1.a', odds: { fill: 0.5, target_first: 0.6, stop_first: 0.4 } }
    const r = check(setup({ scenarios: [brk] }))
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.value.horizons[0].scenarios[0].stop.assumed, true)
    assert.match(check(setup({ scenarios: [{ ...brk, targets: ['T1'] }] })).reason, /target T1 \(364\.25\) is not over the entry \(346\.06\)|expected value/)
})

test('several scenarios say how they relate; ids are their own', () => {
    const B = { ...A, id: 'B' }
    assert.match(check(setup({ scenarios: [A, B] })).reason, /say how they relate/)
    assert.equal(check(setup({ scenarios: [A, B], relation: 'alternatives', relation_why: 'one or the other' })).ok, true)
    assert.match(check(setup({ scenarios: [A, A], relation: 'together', relation_why: 'x' })).reason, /its own id/)
})

test('when and valid_until: dates inside the horizon; "now" never waits; a wait says why', () => {
    assert.match(check(setup({ scenarios: [{ ...A, valid_until: '2027-05-01' }] })).reason, /valid_until/)
    assert.match(check(setup({ scenarios: [{ ...A, when: { kind: 'date', on: '2026-12-10' } }] })).reason, /say why it waits/)
    assert.equal(check(setup({ scenarios: [{ ...A, when: { kind: 'date', on: '2026-12-10', why: 'after the report' } }] })).ok, true)
    assert.match(check(setup({ scenarios: [{ ...A, when: { kind: 'date', on: '2026-12-01', why: 'x' } }] })).reason, /when\.on/)
    assert.match(check(setup({ scenarios: [{ ...A, entry: 'now', when: { kind: 'date', on: '2026-12-10', why: 'x' } }] })).reason, /"now" is today's close/)
    assert.match(check(setup({ scenarios: [{ ...A, when: { kind: 'close', chart: 'day', dir: 'over', level: 333, why: 'x' } }] })).reason, /a level the candidates name/)
})

test('questions: odds add up; fixed answers for reaction / calm; one "none" in a first; dates by the horizon\'s end', () => {
    assert.match(check(setup({ questions: [{ ...Q, answers: Q.answers.map(a => ({ ...a, odds: 0.5 })) }] })).reason, /adding up to 1/)
    assert.match(check(setup({ questions: [{ ...Q, answers: [Q.answers[0], { ...Q.answers[1], odds: 0.6 }] }] })).reason, /exactly one answer with none: true/)
    const react = { id: 'q2', kind: 'reaction', text: 'the report', by: '2026-12-12', on: '2026-12-12', answers: [{ id: 'up', odds: 0.3 }, { id: 'within', odds: 0.4 }, { id: 'down', odds: 0.3 }] }
    assert.equal(check(setup({ questions: [Q, react] })).ok, true)
    assert.match(check(setup({ questions: [Q, { ...react, answers: [{ id: 'up', odds: 0.5 }, { id: 'down', odds: 0.5 }] }] })).reason, /exactly up \/ within \/ down/)
    assert.match(check(setup({ questions: [Q, { ...react, on: null }] })).reason, /needs `on`/)
    assert.match(check(setup({ questions: [{ ...Q, by: '2027-06-01' }] })).reason, /no later than the horizon's end/)
    assert.match(check(setup({ scenarios: [{ ...A, answer: 'q9.a' }] })).reason, /answer q9\.a is not one of your questions'/)
})

test('the scale: another than the default needs its reason; a short needs its own', () => {
    assert.match(check(setup({ scale: 'year' })).reason, /say why \(scale_why\)/)
    assert.equal(check(setup({ scale: 'year', scale_why: 'the fall was weekly' })).ok, true)
    const short = { ...H1, side: 'short', verdict: 'sell' }
    const r = checkHorizon({ key: 'h1', setup: true, why: 'x', scale: 'long', scenarios: [] }, short, { cands: { ...CANDS, horizons: [short] }, today: TODAY })
    assert.match(r.reason, /short_why/)
})

test('levelVocabulary: the candidates\' prices, the swing points and the fall\'s ends', () => {
    const v = levelVocabulary(CANDS, H1)
    for (const x of [317.18, 273.77, 364.25, 296.39, 346.06, 278, 380.84]) assert.ok(v.includes(x), String(x))
})

test('the report\'s first close: its own day before the open or during the session; the next session after the close or unknown', () => {
    assert.equal(firstCloseAfter({ date: '2026-12-10', hour: 'bmo' }), '2026-12-10')
    assert.equal(firstCloseAfter({ date: '2026-12-10', hour: 'dmh' }), '2026-12-10')
    assert.equal(firstCloseAfter({ date: '2026-12-10', hour: 'amc' }), '2026-12-11')
    assert.equal(firstCloseAfter({ date: '2026-12-11', hour: 'amc' }), '2026-12-14', 'a Friday report after the close is read Monday')
    assert.equal(firstCloseAfter({ date: '2026-12-10', hour: null }), '2026-12-11')
    assert.equal(firstCloseAfter(null), null)
    assert.equal(nextWeekday('2026-12-12'), '2026-12-14')
})

test('a reaction to the report: code sets its day (report: true); the report\'s own day after the close is refused', () => {
    const report = { date: '2026-12-10', hour: 'amc' }
    const react = { id: 'q2', kind: 'reaction', text: 'the report', by: '2026-12-31', report: true, answers: [{ id: 'up', odds: 0.3 }, { id: 'within', odds: 0.4 }, { id: 'down', odds: 0.3 }] }
    const draft = { horizons: [setup({ questions: [Q, react] })] }
    const r = checkSetups(draft, { cands: CANDS, trade: TRADE, today: TODAY, report })
    assert.equal(r.ok, true, r.reason)
    const q = r.value.horizons[0].questions[1]
    assert.equal(q.on, '2026-12-11')
    assert.equal(q.report, true)
    assert.equal(draft.horizons[0].questions[1].on, undefined, 'his draft is not changed')
    const wrong = checkSetups({ horizons: [setup({ questions: [Q, { ...react, report: undefined, on: '2026-12-10' }] })] }, { cands: CANDS, trade: TRADE, today: TODAY, report })
    assert.match(wrong.reason, /the report comes after the close on 2026-12-10 — that day's close does not hold it; its first close is 2026-12-11\. Set report: true/)
    assert.equal(checkSetups({ horizons: [setup({ questions: [Q, { ...react, report: undefined, on: '2026-12-11' }] })] }, { cands: CANDS, trade: TRADE, today: TODAY, report }).ok, true)
    assert.match(checkSetups(draft, { cands: CANDS, trade: TRADE, today: TODAY }).reason, /no report date is known/)
})

test('a wait already true at today\'s close is refused; a break entry carries its chart', () => {
    const r = check(setup({ scenarios: [{ ...A, when: { kind: 'close', chart: 'day', dir: 'under', level: 346.06, why: 'x' } }] }))
    assert.match(r.reason, /a close under 346\.06 is already true at today's close \(317\.18\)/)
    const H2 = { ...H1, entries: H1.entries.map(e => (e.kind === 'break' ? { ...e, chart: 'week' } : e)) }
    const brk = { ...A, id: 'B', entry: 'E2', stop: 'S2', targets: ['T2'], when: { kind: 'close', chart: 'week', dir: 'over', level: 346.06, why: 'the break' }, answer: 'q1.a', odds: { fill: 0.5, target_first: 0.6, stop_first: 0.4 } }
    const ok = checkSetups({ horizons: [setup({ scenarios: [brk] })] }, { cands: { ...CANDS, horizons: [H2] }, trade: TRADE, today: TODAY })
    assert.equal(ok.value.horizons[0].scenarios[0].entry.chart, 'week')
})

test('a weekly close-wait is refused only on a closed week', () => {
    const w = { ...A, when: { kind: 'close', chart: 'week', dir: 'under', level: 346.06, why: 'x' } }
    const midweek = checkSetups({ horizons: [setup({ scenarios: [w] })] }, { cands: { ...CANDS, as_of: '2026-12-02' }, trade: TRADE, today: TODAY })
    assert.doesNotMatch(midweek.reason ?? '', /already true/)
    const friday = checkSetups({ horizons: [setup({ scenarios: [w] })] }, { cands: { ...CANDS, as_of: '2026-12-04' }, trade: TRADE, today: TODAY })
    assert.match(friday.reason, /already true/)
})
