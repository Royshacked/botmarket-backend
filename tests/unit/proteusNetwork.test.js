import { test } from 'node:test'
import assert from 'node:assert/strict'

import { housePicture, houseText, oddsNow, sameKey, questionKey, OF_SHIFT } from '../../services/proteus/network.js'

// His questions and the network (proteus/network.js; Roy, 2026-12-13, option (a)): the setup's, tied ONE WAY to the
// house's answers by the network's link rule.

const node = (node_id, over = {}) => ({ node_id, status: 'live', question: `Q ${node_id}?`, resolve_by: '2027-03-01', entity: 'C_ACME', options: [{ key: 'yes', label: 'yes', p: 0.6 }, { key: 'no', label: 'no', p: 0.4 }], ...over })
const REPORT = { date: '2027-01-20', hour: 'amc' }

test('the house\'s picture: the report\'s question (answered on its day, the company\'s own first) is EV1; the trade\'s events EV…; the rest H…', () => {
    const nodes = [
        node('q_ind_day', { entity: '451020', resolve_by: '2027-01-20' }),
        node('q_res', { resolve_by: '2027-01-20' }),
        node('q_fda', { resolve_by: '2027-02-01' }),
        node('q_rest', { resolve_by: '2027-06-30' }),
        node('q_gone', { status: 'resolved' }),
        node('q_other', { resolve_by: '2027-09-30' }),
    ]
    const trade = { symbol: 'ACME', events: [{ question: 'q_fda', what: 'the FDA decision', kind: 'fda', on: '2027-02-01' }], questions: ['q_rest', 'q_gone', 'q_res'] }
    const p = housePicture(trade, nodes, { report: REPORT })
    assert.deepEqual(p.map(h => [h.handle, h.node_id]), [['EV1', 'q_res'], ['H1', 'q_ind_day'], ['EV2', 'q_fda'], ['H2', 'q_rest']], 'live only, once each; a question the trade does not rest on is left out')
    assert.deepEqual(p[0].event, { kind: 'report', what: 'the report', on: '2027-01-20', by: null })
    assert.deepEqual(p[0].options, [{ key: 'yes', label: 'yes', p: 0.6 }, { key: 'no', label: 'no', p: 0.4 }])
    assert.deepEqual(housePicture(trade, nodes).map(h => [h.handle, h.node_id]), [['EV1', 'q_fda'], ['H1', 'q_rest'], ['H2', 'q_res']], 'no report known: no report event; its question is one the trade rests on')
    // Two calendars a day apart (the network's FMP, his Finnhub): the company's own nearest question is still the report's.
    const late = housePicture(trade, [node('q_res', { resolve_by: '2027-01-21' }), node('q_far', { resolve_by: '2027-01-25' })], { report: REPORT })
    assert.deepEqual(late.map(h => [h.handle, h.node_id]), [['EV1', 'q_res']], 'a day after the report, within the window; the one four days out is the nearest\'s rival, not shown')
})

test('houseText: the events and questions by name, with their chance now; none — his stand alone', () => {
    const t = houseText(housePicture({ symbol: 'ACME', questions: ['q1'] }, [node('q1')]))
    assert.match(t, /- H1 \(the trade rests on it; decided by 2027-03-01\): "Q q1\?" — yes 60% · no 40%/)
    assert.match(houseText([]), /none live: your questions stand alone/)
})

test('oddsNow: one way, by the network\'s link rule — shift × (p1 − p0) ÷ (1 − p0); his other answers make room in proportion', () => {
    const q = { answers: [{ id: 'up', odds: 0.5 }, { id: 'within', odds: 0.3 }, { id: 'down', odds: 0.2 }],
        of: [{ node_id: 'h', option: 'yes', answer: 'up', direction: 'raises', strength: 'medium', p0: 0.6 }] }
    // yes 0.6 → 0.8: up + 0.2 × 0.2 ÷ 0.4 = +0.1 → 0.6; within and down share 0.4 as 3 : 2.
    assert.deepEqual(oddsNow(q, new Map([['h', node('h', { options: [{ key: 'yes', p: 0.8 }, { key: 'no', p: 0.2 }] })]])), { up: 0.6, within: 0.24, down: 0.16 })
    assert.deepEqual(oddsNow(q, new Map([['h', node('h')]])), { up: 0.5, within: 0.3, down: 0.2 }, 'nothing moved')
    // Answered: yes → 1; up + 0.2 × 0.4 ÷ 0.4 = +0.2.
    assert.equal(oddsNow(q, new Map([['h', node('h', { status: 'resolved', resolved: { option: 'yes' } })]])).up, 0.7)
    // Lowers: the other way.
    assert.equal(oddsNow({ ...q, of: [{ ...q.of[0], direction: 'lowers' }] }, new Map([['h', node('h', { options: [{ key: 'yes', p: 0.8 }, { key: 'no', p: 0.2 }] })]])).up, 0.4)
    assert.deepEqual(oddsNow(q, new Map()), { up: 0.5, within: 0.3, down: 0.2 }, 'the house question gone: no move')
    assert.equal(oddsNow({ ...q, of: [{ ...q.of[0], p0: null }] }, new Map([['h', node('h', { options: [{ key: 'yes', p: 0.9 }] })]])).up, 0.5, 'no chance then: no move')
    assert.equal(OF_SHIFT.small, 0.1, 'the smallest link the network maps')
})

test('oddsNow: never under 0 or over 1, and always adding up to 1', () => {
    const q = { answers: [{ id: 'up', odds: 0.9 }, { id: 'down', odds: 0.1 }],
        of: [{ node_id: 'h', option: 'yes', answer: 'up', direction: 'raises', strength: 'large', p0: 0.2 }, { node_id: 'h', option: 'yes', answer: 'down', direction: 'raises', strength: 'large', p0: 0.2 }] }
    const o = oddsNow(q, new Map([['h', node('h', { status: 'resolved', resolved: { option: 'yes' } })]]))
    assert.ok(Object.values(o).every(p => p >= 0 && p <= 1))
    assert.equal(Math.round((o.up + o.down) * 1000) / 1000, 1)
})

test('one question across his docs: the same kind and day (a first\'s levels too) is one key; a follow-up carries the answer it hangs under', () => {
    assert.equal(sameKey({ kind: 'reaction', on: '2027-01-21' }), 'reaction|2027-01-21')
    assert.equal(sameKey({ kind: 'reaction', upon: 'q_deal' }), 'reaction|upon:q_deal')
    assert.equal(sameKey({ kind: 'calm', by: '2027-03-01' }), 'calm|2027-03-01')
    assert.equal(sameKey({ kind: 'first', by: '2027-03-01', answers: [{ chart: 'day', dir: 'under', level: 90 }, { chart: 'day', dir: 'over', level: 110 }, { none: true }] }), 'first|2027-03-01|day:over:110,day:under:90')
    const qs = [{ id: 'q1', kind: 'calm', by: '2027-03-01' }, { id: 'q2', kind: 'reaction', on: '2027-03-05', under: { q: 'q1', option: 'yes' } }]
    assert.equal(questionKey('acme', qs[0], qs), 'proteus|ACME|calm|2027-03-01')
    assert.equal(questionKey('acme', qs[1], qs), 'proteus|ACME|reaction|2027-03-05|under:proteus|ACME|calm|2027-03-01.yes')
})
