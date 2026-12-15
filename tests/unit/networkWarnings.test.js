import { test } from 'node:test'
import assert from 'node:assert/strict'
import { warningsOf, latestWarnings } from '../../services/network/warnings.js'
import { storyPrompt, storyWeek, _setIO } from '../../services/network/stories.js'

const W = (win, lose) => ({ from: '2026-12-12', to: '2027-06-12', win, lose, call: null })
const SET = { at: 0.25, rise: 0.1, from: 0.15 }
// The settings' own defaults (0.5) warn rarely; these tests set a low level through .env, as Roy can.
process.env.NETWORK_WARN_AT = '0.25'; process.env.NETWORK_WARN_RISE = '0.1'; process.env.NETWORK_WARN_RISE_FROM = '0.15'

test('warnings (Roy, 2026-12-14): a large fall or rise at the threshold, or up enough in a week, with what carries it', () => {
    const now = { near: W([0.5, 0.3, 0.1], [0.4, 0.3, 0.27]), far: W([0.6, 0.4, 0.2], [0.2, 0.1, 0.05]), events: [{ event: 'qa', v: -1.2 }, { event: 'qb', v: 0.8 }, { event: 'qc', v: -0.3 }] }
    const before = { near: W([0.5, 0.3, 0.1], [0.4, 0.3, 0.2]), far: W([0.5, 0.3, 0.08], [0.2, 0.1, 0.05]) }
    const w = warningsOf(now, before, SET)
    assert.deepEqual(w.map(x => [x.kind, x.window, x.p]), [['crisis', 'near', 0.27], ['upside', 'far', 0.2]], 'near past the threshold; far up 12 points in a week')
    assert.deepEqual(w[0].carried_by, ['qa', 'qc'], 'only what pushes that way, strongest first')
    assert.equal(w[1].rise, 0.12)
    assert.deepEqual(warningsOf(now, null, { at: 0.5, rise: 0.1 }), [], 'no week before: the threshold alone')
    assert.deepEqual(warningsOf(now, before, { at: 0.5, rise: 0.1, from: 0.35 }), [], 'a jump below the floor warns of nothing')
    assert.deepEqual(warningsOf({ near: null, far: null }, null, SET), [], 'a window not clear warns of nothing')
    assert.equal(latestWarnings([{ week: '2026-12-05', scored: { ...before, final: true } }, { week: '2026-12-12', scored: now }, { week: '2026-12-19' }]).length, 2, 'the latest scored week against the one a whole run closed before it')
    assert.equal(latestWarnings([{ week: '2026-12-05', scored: before }, { week: '2026-12-12', scored: now }]).length, 1, 'a week no whole run closed is no base for a jump')
})

test('the weekly story: its NOW, near / far, warnings and what moves it, from above too; saved on its State', async () => {
    const entity = { code: 'S_25', kind: 'sector', name: 'Consumer Discretionary' }
    const state = { entity: 'S_25', week: '2026-12-12', now: { happening: [{ text: 'Holiday sales slowed.', as_of: '2026-12-10' }], decides: [], undecided: [] },
        scored: { near: W([0.3, 0.2, 0.1], [0.6, 0.5, 0.3]), far: null, events: [{ event: 'q1', v: -0.9 }] } }
    const questions = new Map([['q1', { id: 'q1', entity: 'macro', text: 'Will the Fed cut in March?', by: '2027-03-18', date: 'set', answers: [{ key: 'cut', label: 'a cut', moves: 'up' }, { key: 'hold', label: 'held', moves: 'none' }] }]])
    const text = storyPrompt(entity, state, { questions, names: new Map([['macro', 'The US economy']]), odds: new Map([['q1', { p: { cut: 0.4 } }]]) })
    assert.match(text, /Holiday sales slowed/)
    assert.match(text, /Far: not clear/)
    assert.match(text, /a large FALL near: 30%/)
    assert.match(text, /Will the Fed cut in March\? — hurts \(asked at The US economy\); decided on 2027-03-18; a cut 40%/)
    const saved = []
    _setIO({ read: async (r) => (r === 'entity' ? [entity, { code: 'macro', kind: 'economy', name: 'The US economy' }] : r === 'state' ? [state] : r === 'question' ? [...questions.values()] : []),
        call: async () => ({ data: { text: '  Likely to fall near.  ' }, model: 'm', cost_usd: 0.01 }), save: async (r, rows) => saved.push(...rows), system: () => 'S' })
    const r = await storyWeek('2026-12-12')
    assert.deepEqual([r.written, r.failed.length], [1, 0], 'the economy has no value of its own: no story')
    assert.deepEqual(saved[0].story, { text: 'Likely to fall near.', week: '2026-12-12', model: 'm' })
})

test('the economy\'s story (Roy, 2026-12-14): its questions by day with odds, what it pushes on each sector, the sectors\' warnings', async () => {
    const { macroPrompt } = await import('../../services/network/stories.js')
    const economy = { code: 'macro', kind: 'economy', name: 'The US economy' }
    const state = { entity: 'macro', week: '2026-12-12', now: { happening: [{ text: 'Payrolls slowed.', as_of: '2026-12-05' }], decides: [], undecided: [] } }
    const questions = new Map([
        ['q2', { id: 'q2', entity: 'macro', status: 'open', text: 'Q1 GDP growth?', by: '2027-04-29', answers: [{ key: 'low', label: 'below 1%', moves: 'down' }, { key: 'mid', label: '1% to 3%', moves: 'none' }] }],
        ['q1', { id: 'q1', entity: 'macro', status: 'open', text: 'Fed rate after May 5?', by: '2027-05-05', answers: [{ key: 'cut', label: 'below 3.9%', moves: 'up' }, { key: 'hold', label: 'held', moves: 'none' }] }],
        ['qx', { id: 'qx', entity: 'S_25', status: 'open', text: 'Not the economy\'s', by: '2027-01-01', answers: [] }]])
    const odds = new Map([['q1', { p: { cut: 0.4, hold: 0.6 } }], ['q2', { p: { low: 0.5, mid: 0.5 } }]])
    const influences = [{ from: { question: 'q1', answer: 'cut' }, to: { entity: 'S_25' }, direction: 'up', size: 'medium' },
        { from: { question: 'q2', answer: 'low' }, to: { entity: 'S_25' }, direction: 'down', size: 'large' },
        { from: { question: 'q2', answer: 'low' }, to: { entity: 'S_40' }, direction: 'down', size: 'small' },
        { from: { question: 'qx', answer: 'a' }, to: { entity: 'S_40' }, direction: 'up', size: 'large' }]
    const sectors = [{ code: 'S_25', name: 'Consumer Discretionary', states: [] },
        { code: 'S_40', name: 'Financials', states: [{ week: '2026-12-12', scored: { near: null, far: { win: [0.2, 0.1, 0.05], lose: [0.7, 0.6, 0.55] }, events: [] } }] }]
    const text = macroPrompt(economy, state, { questions, odds, influences, sectors })
    assert.match(text, /Payrolls slowed/)
    assert.ok(text.indexOf('Q1 GDP growth?') < text.indexOf('Fed rate after May 5?'), 'its questions by the day decided')
    assert.ok(!text.includes('Not the economy\'s'))
    assert.match(text, /below 3.9% 40% \/ held 60% \(as today\)/)
    assert.match(text, /Consumer Discretionary: weighs on \(-0.7\)[\s\S]*Financials: weighs on \(-0.5\)/, '0.4×2 − 0.5×3; only its own questions push')
    assert.match(text, /Financials: a large FALL long term, 55%/)
})

test('SPCX (Roy 2026-12-14): a warning names its OWN window\'s movers — near and far differ; an older score falls back to the whole horizon\'s', async () => {
    const { warningsOf } = await import('../../services/network/warnings.js')
    const w = (events) => ({ win: [0.7, 0.6, 0.55], lose: [0.1, 0.05, 0.02], events })
    const latest = { near: w([{ event: 'launch', v: 0.4 }, { event: 'bill', v: 0.2 }]), far: w([{ event: 'phones', v: 0.5 }]), events: [{ event: 'phones', v: 0.5 }, { event: 'launch', v: 0.4 }] }
    const out = warningsOf(latest, null, { at: 0.5, rise: 0.15, from: 0.35 })
    assert.deepEqual(out.map(x => [x.window, x.carried_by]), [['near', ['launch', 'bill']], ['far', ['phones']]])
    const old = warningsOf({ near: w(undefined), events: [{ event: 'phones', v: 0.5 }] }, null, { at: 0.5, rise: 0.15, from: 0.35 })
    assert.deepEqual(old[0].carried_by, ['phones'])
})
