import test from 'node:test'
import assert from 'node:assert/strict'
import { nowOn, bestPlan } from '../../services/house/now.js'

const trade = (...verdicts) => ({ horizons: verdicts.map((v, i) => ({ key: `h${i + 1}`, ends_on: `2027-0${i + 1}-15`, verdict: v })) })
const plan = (over = {}) => ({ entry: { kind: 'now', price: 100 }, when: { kind: 'now' }, rr: 2, odds: { fill: 1, win: 0.5, lose: 0.5 }, filled: null, ...over })
const sv = (ends_on, plans, setup = true) => ({ horizons: [{ ends_on, setup, scenarios: plans }] })

test('hold is hold; a BUY whose way in is open today is buy now', () => {
    assert.deepEqual(nowOn(trade('hold'), null, 'h1'), { act: 'hold' })
    assert.deepEqual(nowOn(trade('buy'), sv('2027-01-15', [plan()]), 'h1'), { act: 'buy' })
    assert.deepEqual(nowOn(trade('sell'), sv('2027-01-15', [plan()]), 'h1'), { act: 'sell' })
})

test('SPCX (Roy 2026-12-14): a BUY after HOLDs, with no setup, is a wait until the hold ends — never buy', () => {
    assert.deepEqual(nowOn(trade('hold', 'hold', 'buy'), null, 'h3'), { act: 'wait', for: 'horizon', until: '2027-02-15' })
    assert.deepEqual(nowOn(trade('buy'), null, 'h1'), { act: 'wait', for: 'entry' })
    assert.deepEqual(nowOn(trade('buy'), sv('2027-01-15', [], false), 'h1'), { act: 'wait', for: 'entry' })
})

test('a plan waiting for a price or a day is a wait; a filled one is in', () => {
    assert.deepEqual(nowOn(trade('buy'), sv('2027-01-15', [plan({ entry: { kind: 'limit', price: 90 } })]), 'h1'), { act: 'wait', for: 'price', price: 90 })
    assert.deepEqual(nowOn(trade('buy'), sv('2027-01-15', [plan({ when: { kind: 'date', on: '2027-01-02' } })]), 'h1'), { act: 'wait', for: 'day', until: '2027-01-02' })
    assert.deepEqual(nowOn(trade('buy'), sv('2027-01-15', [plan({ filled: { date: '2026-12-01', price: 99 } })]), 'h1'), { act: 'in' })
})

test('the plan read is the one worth most, as the page reads it', () => {
    const a = plan({ entry: { kind: 'limit', price: 90 }, odds: { fill: 0.5, win: 0.5, lose: 0.5 } }), b = plan({ rr: 3 })
    assert.equal(bestPlan([a, b]), b)
    assert.deepEqual(nowOn(trade('buy'), sv('2027-01-15', [a, b]), 'h1'), { act: 'buy' })
})
