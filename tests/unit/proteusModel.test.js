import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sameKey } from '../../services/proteus/network.js'

import { gatedTrade, checkSetups, checkHorizon, checkQuestions, checkOf, checkUnder, openOfMine, bindEvent, eventDay, evOf, levelVocabulary, firstCloseAfter, nextWeekday, MIN_EV, HOUSE_CONFIDENT } from '../../services/proteus/model.js'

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
    { id: 'a', chart: 'day', dir: 'over', level: 346.06, odds: 0.4, ends: 'the trade runs to its target' }, { id: 'b', chart: 'day', dir: 'under', level: 278, odds: 0.25, ends: 'the stop is hit' }, { id: 'c', none: true, odds: 0.35, ends: 'the horizon ends' }] }
const A = { id: 'A', label: 'the dip', entry: 'E1', stop: 'S1', targets: ['T1'], valid_until: '2027-03-31', answer: 'q1.c', odds: { fill: 0.4, target_first: 0.5, stop_first: 0.5 } }
const setup = (over = {}) => ({ key: 'h1', setup: true, why: 'a plan', scale: 'long', questions: [Q], scenarios: [A], ...over })
// His questions are the hand-in's, once a name (state-chain.md §11.3): a horizon written with its own is lifted to the top.
const lift = (d) => {
    const qs = new Map()
    for (const h of d.horizons ?? []) for (const q of h.questions ?? []) qs.set(q.id, q)
    return { questions: [...(d.questions ?? []), ...qs.values()], horizons: (d.horizons ?? []).map(({ questions, ...h }) => h) }
}
const check = (h) => checkSetups(lift({ horizons: [h] }), { cands: CANDS, trade: TRADE, today: TODAY })

test('a valid setup is completed: ids into prices, reward : risk, the EV, the trade\'s event and time exits', () => {
    const r = check(setup())
    assert.equal(r.ok, true, r.reason)
    const h = r.value.horizons[0]
    const s = h.scenarios[0]
    assert.equal(s.entry.price, 296.39)
    assert.equal(s.stop.price, 273.77)
    assert.equal(s.targets[0].rr, 3)
    assert.equal(s.ev, evOf(0.5, 3, 0.5))
    assert.equal(s.worth, Math.round(s.ev * s.odds.fill * 100) / 100, 'the worth: the value with the fill counted')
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
    assert.match(checkSetups(lift({ horizons: [] }), { cands: CANDS, trade: TRADE, today: TODAY }).reason, /missing: h1/)
    assert.match(checkSetups(lift({ horizons: [setup(), { key: 'h2', setup: false, why: 'x' }] }), { cands: CANDS, trade: TRADE, today: TODAY }).reason, /no such BUY \/ SELL horizon: h2/)
    assert.match(checkSetups(lift({ horizons: [setup(), setup()] }), { cands: CANDS, trade: TRADE, today: TODAY }).reason, /h1 twice/)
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
    const brk = { ...A, id: 'B', entry: 'E2', stop: 'S2', targets: ['T2'], target_why: 'the break runs past the analyst', when: { kind: 'close', chart: 'day', dir: 'over', level: 346.06, why: 'the break' }, answer: 'q1.a', odds: { fill: 0.5, target_first: 0.6, stop_first: 0.4 } }
    const r = check(setup({ scenarios: [brk] }))
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.value.horizons[0].scenarios[0].stop.assumed, true)
    assert.match(check(setup({ scenarios: [{ ...brk, targets: ['T1'] }] })).reason, /target T1 \(364\.25\) is not over the entry \(346\.06\)|expected value/)
})

test('several scenarios say how they relate; ids are their own', () => {
    const B = { ...A, id: 'B', entry: 'now', odds: { fill: 1, target_first: 0.7, stop_first: 0.3 } }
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
    const react = { id: 'q2', kind: 'reaction', text: 'the report', by: '2026-12-12', on: '2026-12-12', answers: [{ id: 'up', odds: 0.3, ends: 'e' }, { id: 'within', odds: 0.4, ends: 'e' }, { id: 'down', odds: 0.3, ends: 'e' }] }
    assert.equal(check(setup({ questions: [Q, react] })).ok, true)
    assert.match(check(setup({ questions: [Q, { ...react, answers: [{ id: 'up', odds: 0.5, ends: 'e' }, { id: 'down', odds: 0.5, ends: 'e' }] }] })).reason, /exactly up \/ within \/ down/)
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
    const react = { id: 'q2', kind: 'reaction', text: 'the report', by: '2026-12-31', report: true, answers: [{ id: 'up', odds: 0.3, ends: 'e' }, { id: 'within', odds: 0.4, ends: 'e' }, { id: 'down', odds: 0.3, ends: 'e' }] }
    const draft = { horizons: [setup({ questions: [Q, react] })] }
    const r = checkSetups(lift(draft), { cands: CANDS, trade: TRADE, today: TODAY, report })
    assert.equal(r.ok, true, r.reason)
    const q = r.value.questions[1]
    assert.equal(q.on, '2026-12-11')
    assert.equal(q.report, true)
    assert.equal(draft.horizons[0].questions[1].on, undefined, 'his draft is not changed')
    const wrong = checkSetups(lift({ horizons: [setup({ questions: [Q, { ...react, report: undefined, on: '2026-12-10' }] })] }), { cands: CANDS, trade: TRADE, today: TODAY, report })
    assert.match(wrong.reason, /the report comes after the close on 2026-12-10 — that day's close does not hold it; its first close is 2026-12-11\. Set report: true/)
    assert.equal(checkSetups(lift({ horizons: [setup({ questions: [Q, { ...react, report: undefined, on: '2026-12-11' }] })] }), { cands: CANDS, trade: TRADE, today: TODAY, report }).ok, true)
    assert.match(checkSetups(lift(draft), { cands: CANDS, trade: TRADE, today: TODAY }).reason, /no report date is known/)
})

test('a wait already true at today\'s close is refused; a break entry carries its chart', () => {
    const r = check(setup({ scenarios: [{ ...A, when: { kind: 'close', chart: 'day', dir: 'under', level: 346.06, why: 'x' } }] }))
    assert.match(r.reason, /a close under 346\.06 is already true at today's close \(317\.18\)/)
    const H2 = { ...H1, entries: H1.entries.map(e => (e.kind === 'break' ? { ...e, chart: 'week' } : e)) }
    const brk = { ...A, id: 'B', entry: 'E2', stop: 'S2', targets: ['T2'], target_why: 'the break runs past the analyst', when: { kind: 'close', chart: 'week', dir: 'over', level: 346.06, why: 'the break' }, answer: 'q1.a', odds: { fill: 0.5, target_first: 0.6, stop_first: 0.4 } }
    const ok = checkSetups(lift({ horizons: [setup({ scenarios: [brk] })] }), { cands: { ...CANDS, horizons: [H2] }, trade: TRADE, today: TODAY })
    assert.equal(ok.value.horizons[0].scenarios[0].entry.chart, 'week')
})

test('a weekly close-wait is refused only on a closed week', () => {
    const w = { ...A, when: { kind: 'close', chart: 'week', dir: 'under', level: 346.06, why: 'x' } }
    const midweek = checkSetups(lift({ horizons: [setup({ scenarios: [w] })] }), { cands: { ...CANDS, as_of: '2026-12-02' }, trade: TRADE, today: TODAY })
    assert.doesNotMatch(midweek.reason ?? '', /already true/)
    const friday = checkSetups(lift({ horizons: [setup({ scenarios: [w] })] }), { cands: { ...CANDS, as_of: '2026-12-04' }, trade: TRADE, today: TODAY })
    assert.match(friday.reason, /already true/)
})

// ─── state-chain.md §11.3: once a name, hanging off the house's ───
const HOUSE = [
    { handle: 'H1', node_id: 'n_eps', what: "the report's EPS (2026-12-10)", options: [{ key: 'beats', p: 0.9 }, { key: 'in_line', p: 0.06 }, { key: 'misses', p: 0.04 }] },
    { handle: 'H2', node_id: 'n_ai', what: 'the trade rests on it', options: [{ key: 'yes', p: 0.5 }, { key: 'no', p: 0.5 }] },
]
const REPORT = { date: '2026-12-10', hour: 'amc' }
const REACT = { id: 'q2', kind: 'reaction', text: 'the report', by: '2026-12-31', report: true, answers: [{ id: 'up', odds: 0.55, ends: 'e' }, { id: 'within', odds: 0.3, ends: 'e' }, { id: 'down', odds: 0.15, ends: 'e' }],
    of: [{ node: 'H1', option: 'beats', answer: 'up', direction: 'raises', strength: 'medium', why: 'a beat lifts it' }] }

test('questions once a name: at the top, never per horizon; the same reaction day twice refused', () => {
    assert.match(checkSetups({ horizons: [setup()] }, { cands: CANDS, trade: TRADE, today: TODAY }).reason, /ONCE, at the top/)
    const r = checkSetups({ questions: [Q], horizons: [{ ...setup(), questions: undefined }] }, { cands: CANDS, trade: TRADE, today: TODAY })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.value.horizons[0].questions, undefined)
    assert.equal(r.value.horizons[0].scenarios[0].rests_on.question, 'q1')
    const two = { ...REACT, id: 'q3' }
    assert.match(checkSetups({ questions: [REACT, two], horizons: [{ key: 'h1', setup: false, why: 'x' }] }, { cands: CANDS, trade: TRADE, today: TODAY, report: REPORT, house: HOUSE }).reason, /q3: you ask that already/)
})

test('of: the house\'s answer by name, raising or lowering his; a report reaction hangs off its EPS question', () => {
    const r = checkSetups({ questions: [REACT], horizons: [{ key: 'h1', setup: false, why: 'x' }] }, { cands: CANDS, trade: TRADE, today: TODAY, report: REPORT, house: HOUSE })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.value.questions[0].of, [{ node_id: 'n_eps', handle: 'H1', option: 'beats', answer: 'up', direction: 'raises', strength: 'medium', why: 'a beat lifts it', p0: 0.9 }], "the house answer's chance as he wrote it: what his tie moves from")
    const bare = { ...REACT, of: [] }
    assert.match(checkOf(bare, HOUSE, { eps: HOUSE[0] }).reason, /hangs off its EPS question — of: H1 \(beats 90%/)
    assert.match(checkOf({ ...REACT, of: [{ ...REACT.of[0], node: 'H9' }] }, HOUSE).reason, /H9 is not one of the house's questions \(H1, H2\)/)
    assert.match(checkOf({ ...REACT, of: [{ ...REACT.of[0], option: 'huge' }] }, HOUSE).reason, /H1 has no answer huge/)
    assert.match(checkOf({ ...REACT, of: [{ ...REACT.of[0], answer: 'a' }] }, HOUSE).reason, /a is not one of its answers/)
    assert.match(checkOf({ ...REACT, of: [{ ...REACT.of[0], strength: 'huge' }] }, HOUSE).reason, /strength small \/ medium \/ large/)
    assert.equal(checkOf({ ...Q, of: [] }, HOUSE).ok, true, 'a first question may stand alone')
    assert.match(checkOf({ ...REACT, of: [REACT.of[0], REACT.of[0]] }, HOUSE).reason, /H1 beats → up given twice/, 'a repeated pair would double its pull')
})

test(`flat reaction odds against a confident house (${HOUSE_CONFIDENT * 100}%+) are refused without his reason`, () => {
    const flat = { ...REACT, answers: [{ id: 'up', odds: 0.35, ends: 'e' }, { id: 'within', odds: 0.35, ends: 'e' }, { id: 'down', odds: 0.3, ends: 'e' }] }
    assert.match(checkOf(flat, HOUSE, { eps: HOUSE[0] }).reason, /flat \(35 \/ 35 \/ 30\) while the house is 90% on beats/)
    assert.equal(checkOf({ ...flat, house_why: 'the beat is priced in: the stock ran 20% into it' }, HOUSE, { eps: HOUSE[0] }).ok, true)
    const unsure = [{ ...HOUSE[0], options: [{ key: 'beats', p: 0.5 }, { key: 'in_line', p: 0.3 }, { key: 'misses', p: 0.2 }] }]
    assert.equal(checkOf(flat, unsure, { eps: unsure[0] }).ok, true, 'an unsure house: flat is fine')
})

test("an answer id the network's one check would refuse is said at hand-in (one-source.md §2.1)", () => {
    const q = { id: 'q1', kind: 'calm', text: 'Is the range back to normal?', by: '2026-12-20', answers: [{ id: 'YES', odds: 0.5 }, { id: 'no', odds: 0.5, ends: 'e' }] }
    const r = checkQuestions([q], { cands: CANDS, today: TODAY })
    assert.equal(r.ok, false)
    assert.match(r.reason, /lower_snake/)
})

// ─── one-source step 4: a reaction to every known event of the company within his horizons (one-source.md §3.2) ───
const EV_HOUSE = [
    { handle: 'H1', node_id: 'n_eps', what: "the report's EPS (2026-12-10)", event: { kind: 'report', what: 'the report', on: '2026-12-10', by: null }, options: [{ key: 'beats', p: 0.6 }, { key: 'in_line', p: 0.25 }, { key: 'misses', p: 0.15 }] },
    { handle: 'H2', node_id: 'n_fda', what: 'the event: the FDA decision — on 2027-01-15', event: { kind: 'fda', what: 'the FDA decision', on: '2027-01-15', by: null }, options: [{ key: 'approved', p: 0.7 }, { key: 'rejected', p: 0.3 }] },
    { handle: 'H3', node_id: 'n_deal', what: 'the event: the deal closes — no day set, by 2027-03-01', event: { kind: 'deal', what: 'the deal closes', on: null, by: '2027-03-01' }, options: [{ key: 'closes', p: 0.8 }, { key: 'fails', p: 0.2 }] },
    { handle: 'H4', node_id: 'n_late', what: 'the event: a vote — on 2027-09-01', event: { kind: 'vote', what: 'a vote', on: '2027-09-01', by: null }, options: [{ key: 'yes', p: 0.5 }, { key: 'no', p: 0.5 }] },
]
const ANS = [{ id: 'up', odds: 0.5, ends: 'e' }, { id: 'within', odds: 0.3, ends: 'e' }, { id: 'down', odds: 0.2, ends: 'e' }]
const react = (id, over) => ({ id, kind: 'reaction', text: `reaction ${id}`, answers: ANS, ...over })
const ofH = (h, opt) => [{ node: h, option: opt, answer: 'up', direction: 'raises', strength: 'medium' }]
// The run-ups every dated event within his horizons now needs (the timing step): the report and the FDA decision.
const RUNS = [{ id: 'r1', kind: 'runup', text: 'into the report', report: true, answers: ANS }, { id: 'r2', kind: 'runup', text: 'into the FDA decision', event: 'H2', answers: ANS }]

test('bindEvent: a dated event read on its first close (by at least that day); one with no day on the day it is answered; the report as before', () => {
    const d = react('q1', { event: 'H2', by: '2027-01-05' })
    assert.equal(bindEvent(d, EV_HOUSE), null)
    assert.deepEqual([d.on, d.by, d.event_node, d.event, d.upon], ['2027-01-18', '2027-01-18', 'n_fda', undefined, undefined], 'Friday the 15th: an hour not known, the next session (Monday)')
    const o = react('q2', { event: 'H3', on: '2027-02-01', by: '2027-02-01' })
    assert.equal(bindEvent(o, EV_HOUSE), null)
    assert.deepEqual([o.on, o.upon, o.by], [undefined, 'n_deal', '2027-03-01'])
    const r = react('q3', { event: 'H1', by: '2026-12-31' })
    assert.equal(bindEvent(r, EV_HOUSE), null)
    assert.deepEqual([r.report, r.event_node], [true, 'n_eps'])
    const legacy = react('q4', { report: true })
    bindEvent(legacy, EV_HOUSE, { eps: EV_HOUSE[0] })
    assert.equal(legacy.event_node, 'n_eps', 'report: true is the report event')
    assert.match(bindEvent(react('q5', { event: 'H9' }), EV_HOUSE), /H9 is not one of the events \(H1 the report, H2 the FDA decision/)
    assert.match(bindEvent({ id: 'q6', kind: 'calm', event: 'H2' }, EV_HOUSE), /only a reaction or a run-up question names an event/)
    // A plain question named as the event (49 of 156 refused hand-ins before 2026-12-08): told what it is.
    const withPlain = [...EV_HOUSE, { handle: 'H7', node_id: 'n_ai', what: 'the trade rests on it', options: [{ key: 'yes', p: 0.5 }, { key: 'no', p: 0.5 }] }]
    assert.match(bindEvent(react('q7', { event: 'H7' }), withPlain), /H7 is a question, not an event — hang off it with `of`, and react to an EV… or the report \(report: true\)/)
    assert.equal(eventDay({ kind: 'report', on: '2026-12-10' }, REPORT), '2026-12-11', 'the report by its hour (after the close)')
})

test('every known event within his horizons needs his reaction, hanging off its question; one past his horizons does not', () => {
    const ctx = { cands: CANDS, today: TODAY, report: REPORT, house: EV_HOUSE }
    const all = [
        react('q1', { report: true, by: '2026-12-31', of: ofH('H1', 'beats') }),
        react('q2', { event: 'H2', of: ofH('H2', 'approved') }),
        react('q3', { event: 'H3', of: ofH('H3', 'closes') }),
    ]
    const r = checkQuestions([...all, ...RUNS], ctx)
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.value.slice(0, 3).map(q => [q.event, q.on ?? null, q.upon ?? null]), [['n_eps', '2026-12-11', null], ['n_fda', '2027-01-18', null], ['n_deal', null, 'n_deal']])
    assert.equal(r.value[1].of[0].node_id, 'n_fda', 'the reaction hangs off its event\'s question')
    assert.match(checkQuestions(all.slice(0, 2), ctx).reason, /missing: H3 \(the deal closes\)/)
    assert.match(checkQuestions(all.slice(1), ctx).reason, /missing: H1 \(the report\)/)
    assert.match(checkQuestions([all[0], react('q2', { event: 'H2', of: ofH('H3', 'closes') }), all[2]], ctx).reason, /reaction to "the FDA decision" hangs off its question — of: H2/)
    assert.match(checkQuestions([...all, react('q4', { event: 'H3', of: ofH('H3', 'closes') })], ctx).reason, /q4: you ask that already/)
    // The timing step: the dated ones need a run-up too; the deal (no day set) does not.
    assert.match(checkQuestions(all, ctx).reason, /needs your run-up question too .* missing: H1 \(the report\), H2 \(the FDA decision\)/)
    assert.match(checkQuestions([...all, RUNS[0]], ctx).reason, /missing: H2 \(the FDA decision\)$/)
})

test('follow-ups (one-source.md §2.6): under his own answer written before it, 4 levels at most; every answer at 20%+ followed or ended', () => {
    const calm = (id, under, ends = 'e') => ({ id, kind: 'calm', text: `calm ${id}?`, by: id === 'q1' ? '2027-03-01' : '2027-02-15', ...(under ? { under } : {}), answers: [{ id: 'yes', odds: 0.6, ends }, { id: 'no', odds: 0.4, ends: 'e' }] })
    const out = [{ id: 'q1', answers: [{ id: 'yes' }, { id: 'no' }] }]
    assert.deepEqual(checkUnder({ id: 'q2', under: 'q1.yes' }, out), { under: { q: 'q1', option: 'yes' } })
    assert.deepEqual(checkUnder({ id: 'q2' }, out), { under: null })
    assert.match(checkUnder({ id: 'q2', under: 'q9.yes' }, out).reason, /names no question of yours written before it/)
    assert.match(checkUnder({ id: 'q2', under: 'q1.maybe' }, out).reason, /q1 has no answer maybe/)
    const deep = [{ id: 'a', answers: [{ id: 'y' }] }, { id: 'b', under: { q: 'a', option: 'y' }, answers: [{ id: 'y' }] }, { id: 'c', under: { q: 'b', option: 'y' }, answers: [{ id: 'y' }] }, { id: 'd', under: { q: 'c', option: 'y' }, answers: [{ id: 'y' }] }]
    assert.match(checkUnder({ id: 'e', under: 'd.y' }, deep).reason, /4 levels is the deepest/)
    assert.deepEqual(openOfMine([{ id: 'q1', answers: [{ id: 'yes', odds: 0.6 }, { id: 'no', odds: 0.4, ends: 'e' }] }]), [{ q: 'q1', answer: 'yes', odds: 0.6 }])
    const r = checkQuestions([calm('q1', null, null)], { cands: CANDS, today: TODAY })
    assert.match(r.reason, /needs a follow-up question under it \(under: "q1\.up"\) or its `ends`.*open: q1\.yes \(60%\)$/)
    const ok = checkQuestions([calm('q1', null, null), calm('q2', 'q1.yes')], { cands: CANDS, today: TODAY })
    assert.equal(ok.ok, true, ok.reason)
    assert.deepEqual(ok.value[1].under, { q: 'q1', option: 'yes' })
    assert.equal(ok.value[1].answers[0].ends, 'e')
    assert.match(checkQuestions([calm('q2', 'q1.yes'), calm('q1')], { cands: CANDS, today: TODAY }).reason, /a follow-up comes after its question/)
})

// 2026-12-08 (Roy): his reason for a wide stop, a near-sure far fill, a target past the trade's; one plan, one scenario.
const SIG = { ...CANDS, sigma: { long: 0.1, year: 0.3 } }
const checkS = (h) => checkSetups(lift({ horizons: [h] }), { cands: SIG, trade: TRADE, today: TODAY })

test('a stop wider than the scale normally gives (the profile stop × σ) needs stop_why; within it, none', () => {
    // long: 0.94 × 10% = 9.4% of the price; A: E1 296.39 → S1 273.77 = 7.6% — within.
    assert.equal(checkS(setup()).ok, true, checkS(setup()).reason)
    // On a σ of 5% the long scale gives 4.7% — 7.6% is wider: refused with both numbers, kept with his reason.
    const tight = (h) => checkSetups(lift({ horizons: [h] }), { cands: { ...CANDS, sigma: { long: 0.05 } }, trade: TRADE, today: TODAY })
    assert.match(tight(setup()).reason, /stop S1 is 7\.63% from the entry — wider than the long scale normally gives \(4\.7%\)\. Say why/)
    const r = tight(setup({ scenarios: [{ ...A, stop_why: 'the report can gap it; the November low is the line' }] }))
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.value.horizons[0].scenarios[0].stop_why, 'the report can gap it; the November low is the line')
})

test('a near-sure fill on an entry far over its wait needs fill_why; a modest chance, or a near entry, does not', () => {
    const far = { ...A, entry: 'E2', stop: 'S2', targets: ['T2'], target_why: 'past it', stop_why: 'the break needs room', when: { kind: 'close', chart: 'day', dir: 'over', level: 346.06, why: 'the break' }, valid_until: '2027-01-15', odds: { fill: 0.95, target_first: 0.6, stop_first: 0.4 } }
    // 317.18 → 346.06 is ln 1.091 = 8.7%; on a 10% σ over ~28 of 63 sessions that is ~1.3σ.
    assert.match(checkS(setup({ scenarios: [far] })).reason, /fill 0\.95 on entry E2 \(346\.06\), [\d.]+σ from the close over its wait on the long scale — say why it is that sure \(fill_why\)/)
    assert.equal(checkS(setup({ scenarios: [{ ...far, fill_why: 'it closed over it twice this month' }] })).ok, true)
    assert.equal(checkS(setup({ scenarios: [{ ...far, odds: { ...far.odds, fill: 0.5 } }] })).ok, true, 'a modest chance needs no reason')
    assert.equal(checkSetups(lift({ horizons: [setup({ scenarios: [far] })] }), { cands: CANDS, trade: TRADE, today: TODAY }).ok, true, 'no σ: nothing to measure against')
})

test('a first target past the trade price target needs target_why; two scenarios on the same levels are refused', () => {
    const past = { ...A, targets: ['T2'], odds: { fill: 0.4, target_first: 0.5, stop_first: 0.5 } }
    assert.match(check(setup({ scenarios: [past] })).reason, /first target T2 \(386\.48\) is past the trade's price target \(364\.25\) — say why \(target_why\)/)
    assert.equal(check(setup({ scenarios: [{ ...past, target_why: 'the measured move runs past it' }] })).ok, true)
    // An entry already past the price target (the break at 346.06 over a target of 340): the whole plan runs beyond it.
    const beyond = checkSetups(lift({ horizons: [setup({ scenarios: [{ ...A, entry: 'E2', stop: 'S2', targets: ['T2'], stop_why: 'room', when: { kind: 'close', chart: 'day', dir: 'over', level: 346.06, why: 'the break' }, odds: { fill: 0.5, target_first: 0.6, stop_first: 0.4 } }] })] }),
        { cands: { ...CANDS, horizons: [{ ...H1, pt: 340 }] }, trade: TRADE, today: TODAY })
    assert.match(beyond.reason, /its entry E2 \(346\.06\) is already past the trade's price target \(340\) — the whole plan runs beyond the analyst's view/)
    const twin = { ...A, id: 'B', answer: 'q1.a' }
    assert.match(check(setup({ scenarios: [A, twin], relation: 'alternatives', relation_why: 'x' })).reason, /scenario B: the same entry, stop and first target as scenario A — one plan is one scenario/)
})

test('gatedTrade: the BUY horizons for now (a setting); a horizon a user asked for, on their side, whatever the house says', () => {
    const t = { id: 't1', horizons: [{ key: 'h1', verdict: 'buy' }, { key: 'h2', verdict: 'sell' }, { key: 'h3', verdict: 'hold' }] }
    assert.deepEqual(gatedTrade(t).horizons.map(h => h.key), ['h1'])
    assert.deepEqual(gatedTrade(t, ['buy', 'sell']).horizons.map(h => h.key), ['h1', 'h2'])
    const asked = gatedTrade(t, ['buy'], [{ key: 'h3', side: 'long' }, { key: 'h2', side: 'long' }, { key: 'h1', side: 'sideways' }])
    assert.deepEqual(asked.horizons.map(h => [h.key, h.verdict, h.house_verdict ?? null, h.asked_by_user ?? false]), [['h1', 'buy', null, false], ['h2', 'buy', 'sell', true], ['h3', 'buy', 'hold', true]])
    assert.equal(gatedTrade(null), null)
})

test('gatedTrade: an ask is matched on the horizon\'s key AND its end (a revision\'s h2 can end elsewhere)', () => {
    const t = { horizons: [{ key: 'h2', verdict: 'hold', ends_on: '2027-09-30' }] }
    assert.equal(gatedTrade(t, ['buy'], [{ key: 'h2', side: 'long', ends_on: '2027-09-30' }]).horizons.length, 1)
    assert.equal(gatedTrade(t, ['buy'], [{ key: 'h2', side: 'long', ends_on: '2027-03-31' }]).horizons.length, 0)
    assert.equal(gatedTrade(t, ['buy'], [{ key: 'h2', side: 'long' }]).horizons.length, 1, 'an ask with no end: the key alone')
})

// ─── the timing step (Roy, 2026-12-13): a run-up question; an order for an event lapses before it ───
test('a run-up question: to a dated event (its day code\'s), never to one with no day; its key one per event day', () => {
    const ctx = { cands: CANDS, today: TODAY, report: REPORT, house: EV_HOUSE }
    const base = [react('q1', { report: true, by: '2026-12-31', of: ofH('H1', 'beats') }), react('q2', { event: 'H2', of: ofH('H2', 'approved') }), react('q3', { event: 'H3', of: ofH('H3', 'closes') })]
    const run = (over) => ({ id: 'q4', kind: 'runup', text: 'into the FDA decision', answers: ANS, ...over })
    const r = checkQuestions([...base, RUNS[0], run({ event: 'H2' })], ctx)
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual([r.value[4].on, r.value[4].by, r.value[4].event_what], ['2027-01-18', '2027-01-18', 'the FDA decision'])
    assert.match(checkQuestions([...base, run({ event: 'H3' })], ctx).reason, /H3 has no day set — a run-up is to a dated event/)
    assert.match(checkQuestions([...base, run({})], ctx).reason, /a run-up is to a DATED event/)
    const rep = checkQuestions([...base, RUNS[1], run({ report: true })], ctx)
    assert.equal(rep.ok, true, rep.reason)
    assert.deepEqual([rep.value[4].on, rep.value[4].event_what], ['2026-12-11', 'the results'])
    assert.match(checkQuestions([...base, RUNS[0], run({ event: 'H2' }), run({ id: 'q5', event: 'H2' })], ctx).reason, /q5: you ask that already/)
    assert.equal(sameKey({ kind: 'runup', on: '2027-01-18' }), 'runup|2027-01-18')
})

test('an order for an event lapses before it; one armed on the event\'s day gets in after it; a plan on no event is free', () => {
    const qs = [react('q1', { report: true, by: '2026-12-31', of: ofH('H1', 'beats') }), react('q2', { event: 'H2', of: ofH('H2', 'approved') }), react('q3', { event: 'H3', of: ofH('H3', 'closes') }), ...RUNS]
    const sc = (over) => ({ id: 'A', label: 'the dip', entry: 'E1', stop: 'S1', targets: ['T1'], valid_until: '2027-03-31', answer: 'q2.up', odds: { fill: 0.4, target_first: 0.5, stop_first: 0.5 }, ...over })
    const run = (s) => checkSetups({ questions: qs, horizons: [{ key: 'h1', setup: true, why: 'a plan', scale: 'long', scenarios: [s] }] }, { cands: CANDS, trade: TRADE, today: TODAY, report: REPORT, house: EV_HOUSE })
    assert.match(run(sc()).reason, /rests on q2 \(the FDA decision, read on 2027-01-18\) and gets in before it — .*valid_until earlier than 2027-01-18/)
    const ok = run(sc({ valid_until: '2027-01-15' }))
    assert.equal(ok.ok, true, ok.reason)
    assert.deepEqual(ok.value.horizons[0].scenarios[0].before, { on: '2027-01-18', what: 'the FDA decision' })
    const after = run(sc({ when: { kind: 'date', on: '2027-01-18', why: 'after the decision' } }))
    assert.equal(after.ok, true, after.reason)
    assert.equal(after.value.horizons[0].scenarios[0].before, undefined)
    const free = run(sc({ answer: 'q3.up' }))
    assert.equal(free.ok, true, free.reason)
    assert.equal(free.value.horizons[0].scenarios[0].before, undefined, 'an event with no day set: no lapse')
})
