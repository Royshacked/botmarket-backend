// Steps 2, 7–8 and the week (services/network/answered.js, score.js, week.js; network-architecture.md §9, §10, §15). No
// network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { _setIO as _setCall } from '../../services/network/call.js'
import { planOf, drawWorld, movesOf, simulate, callOf, drawOrder, readingAt, liveQuestions, rng, scoreWeek, actsOf, windowsOf, actsIn, _setIO as _setScore } from '../../services/network/score.js'
import { monthOf } from '../../services/network/windows.js'
import { readAnswers, agreeAnswers, settle, answerWeek, _setIO as _setAnswer } from '../../services/network/answered.js'
import { runWeek, _setIO as _setWeek } from '../../services/network/week.js'
import { linkEntities } from '../../services/network/entities.js'
import { RECORDS } from '../../services/network/records.js'

_setCall({ payer: async () => null })
const WEEK = '2026-12-11'
const ENTITIES = linkEntities({ themes: [], covered: [], gics: new Map() }, [{ code: '453010', kind: 'industry', name: 'Semiconductors' }])
const A = (key, moves, size, starts = 'now') => ({ key, label: key, moves, size, starts: moves === 'none' ? null : starts, lasts: moves === 'none' ? null : 'years' })
const Q = (id, entity, over = {}) => ({ id, entity, text: `Q ${id}`, by: '2027-03-01', asked_week: WEEK, answers: [A('up', 'up', 'medium'), A('same', 'none', 'none'), A('down', 'down', 'medium')],
    as_today: 'same', after: null, event: id, status: 'open', ...over })
const sure = (key, keys = ['up', 'same', 'down']) => ({ p: Object.fromEntries(keys.map(k => [k, k === key ? 1 : 0])) })
const plan = (questions, odds, influences = [], ratios = new Map()) => planOf(WEEK, { entities: ENTITIES, questions, odds: new Map(Object.entries(odds)), influences, ratios })
const once = (p) => movesOf(p, drawWorld(p, rng(1)))
// An entity's move by a month of the timeline (every part known by then); with no month, all of it.
const by = (m, code, month = Infinity) => [...(m.get(code)?.values() ?? [])].flat().filter(x => x.m <= month).reduce((a, x) => a + x.v, 0)
const INF = (from, answer, to, over = {}) => ({ id: `${from}:${answer}>${to}`, from: { question: from, answer }, to: { entity: to }, direction: 'up', size: 'small', starts: 'now', lasts: 'years', event: from, week: WEEK, ended: null, ...over })
const RATIO = new Map([['453010', [{ with: 'S_45', ratio: 2 }]]])

test('an "as today" answer moves nothing; a moving one moves its own entity by its size', () => {
    assert.equal(by(once(plan([Q('a', 'S_45')], { a: sure('same') })), 'S_45'), 0)
    assert.equal(by(once(plan([Q('a', 'S_45')], { a: sure('down') })), 'S_45'), -2)
})

test('a parent\'s move reaches the one under it by the measured ratio; an answer moves the value on its day, whatever its `starts`', () => {
    // Answered 2027-03-01: month 3 of the timeline. `next_year` describes the business effect; the value moves on the day.
    const m = once(plan([Q('a', 'S_45', { answers: [A('up', 'up', 'small', 'next_year'), A('same', 'none', 'none'), A('down', 'down', 'small')] })], { a: sure('up') }, [], RATIO))
    assert.equal(monthOf(WEEK, '2027-03-01'), 3)
    assert.deepEqual([by(m, 'S_45', 2), by(m, 'S_45', 3), by(m, '453010', 2), by(m, '453010', 3)], [0, 1, 0, 2])
    const late = once(plan([Q('b', 'S_45', { by: '2031-03-01' })], { b: sure('up') }))
    assert.deepEqual([by(late, 'S_45', 24), by(late, 'S_45')], [0, 2], 'no limit on how far ahead: it lands in its own month')
})

test('one event by two routes counts once: its own question first, then a direct influence, then a parent\'s move', () => {
    // The economy's answer reaches the sector by an influence and, through it, the industry by the ratio; an influence straight
    // to the industry on the same event replaces the ratio's route.
    const qs = [Q('e', 'macro')], odds = { e: sure('up') }
    const viaRatio = once(plan(qs, odds, [INF('e', 'up', 'S_45')], RATIO))
    assert.equal(by(viaRatio, '453010'), 2)
    const direct = once(plan(qs, odds, [INF('e', 'up', 'S_45'), INF('e', 'up', '453010', { direction: 'down' })], RATIO))
    assert.equal(by(direct, '453010'), -1)
})

test('nothing sent up comes back down: an entity\'s own answer sent up to its parent never returns through the ratio', () => {
    // The industry's own answer is sent up to its sector by an influence; the sector's move must not bring it back by the ratio.
    const q = Q('i', '453010', { answers: [A('up', 'up', 'small'), A('same', 'none', 'none'), A('down', 'down', 'small')] })
    const m = once(plan([q], { i: sure('up') }, [INF('i', 'up', 'S_45')], RATIO))
    assert.deepEqual([by(m, 'S_45'), by(m, '453010')], [1, 1])
})

test('a follow-up is drawn only when what it hangs under was; a link shifts its target but keeps its odds over all worlds', () => {
    const root = Q('r', 'S_45'), follow = Q('f', 'S_45', { after: { question: 'r', answer: 'up' }, event: 'r', by: '2027-05-01' })
    assert.equal(drawWorld(plan([root, follow], { r: sure('down'), f: sure('up') }), rng(1)).has('f'), false)
    const a = Q('a', 'S_45'), b = Q('b', 'S_45'), half = { p: { up: 0.5, same: 0, down: 0.5 } }
    const link = { id: 'l', from: { question: 'a', answer: 'up' }, to: { question: 'b', answer: 'up' }, shift: 0.4, event: 'a', week: WEEK, ended: null }
    const p = plan([a, b], { a: half, b: half }, [link]), rand = rng(7)
    let both = 0, bUp = 0
    for (let s = 0; s < 4000; s++) { const d = drawWorld(p, rand); if (d.get('b') === 'up') { bUp++; if (d.get('a') === 'up') both++ } }
    assert.ok(Math.abs(bUp / 4000 - 0.5) < 0.04, 'b keeps its odds')
    assert.ok(both / 4000 > 0.33, 'and moves with a')
})

test('a world always ends: a loop of follow-ups or links is cut, and links order the draws where they can', () => {
    const x = Q('x', 'S_45', { after: { question: 'y', answer: 'up' } }), y = Q('y', 'S_45', { after: { question: 'x', answer: 'up' } })
    assert.deepEqual(drawOrder([x, y, Q('z', 'S_45')]).map(q => q.id), ['z'])
    const late = Q('late', 'S_45', { by: '2027-05-01' }), early = Q('early', 'S_45', { by: '2027-02-01' })
    assert.deepEqual(drawOrder([late, early], [['late', 'early']]).map(q => q.id), ['late', 'early'])
    assert.equal(drawOrder([late, early], [['late', 'early'], ['early', 'late']]).length, 2)
})

test('the call: one side above 60% or 40 points ahead (the settings), at the largest size that holds; the same seed, the same score', () => {
    const AND = { at: 0.6, lead: 0.4, rule: 'and' }, OR = { ...AND, rule: 'or' }
    assert.deepEqual(callOf([0.9, 0.7, 0.3], [0.05, 0.02, 0], AND), { side: 'up', size: 'medium' })
    assert.equal(callOf([0.62, 0.3, 0.1], [0.3, 0.1, 0], AND), null, 'and: above 60% but only 32 ahead')
    assert.deepEqual(callOf([0.62, 0.3, 0.1], [0.3, 0.1, 0], OR), { side: 'up', size: 'small' }, 'or: above 60% is enough')
    assert.deepEqual(callOf([0.45, 0.2, 0.1], [0.04, 0.02, 0], OR), { side: 'up', size: 'small' }, 'or: 41 points ahead is enough')
    assert.deepEqual(callOf([0.1, 0, 0], [0.55, 0.3, 0.1], OR), { side: 'down', size: 'small' })
    assert.equal(callOf([0.5, 0.3, 0.1], [0.2, 0.1, 0], OR), null, 'neither')
    assert.deepEqual(callOf([0.62, 0.3, 0.1], [0.3, 0.1, 0]), { side: 'up', size: 'small' }, 'the default is or (Roy, 2026-12-12)')
    const p = plan([Q('a', 'S_45')], { a: { p: { up: 0.7, same: 0.2, down: 0.1 } } }, [], RATIO)
    const s = simulate(p, { samples: 2000, seed: 3, entities: ENTITIES })
    assert.deepEqual(s, simulate(p, { samples: 2000, seed: 3, entities: ENTITIES }))
    assert.equal(s.has('macro'), false, 'the economy makes no call')
    const t = s.get('S_45').months
    assert.equal(t.length, 3, 'the timeline runs to the last answer\'s month')
    assert.deepEqual([t[1].win[1], t[1].call], [0, null], 'nothing is known before 2027-03-01')
    assert.ok(Math.abs(t[2].win[1] - 0.7) < 0.04)
    assert.deepEqual(t[2].call, { side: 'up', size: 'medium' })
    assert.deepEqual(readingAt(s.get('S_45'), WEEK, '2030-01-01'), t[2], 'read past its end: the last month, nothing more is decided')
    assert.deepEqual(readingAt(s.get('S_45'), WEEK, '2027-01-20'), t[1])
})

test('scoreWeek: the score is saved on the entity\'s State and holds the record\'s rules', async () => {
    const state = { entity: 'S_45', week: WEEK, now: { happening: [], decides: [], undecided: [] }, measured: [], parent_moves: [], nothing_new_since: null, model: 'm', run: 'r' }
    const stored = { entity: ENTITIES, state: [state], question: [Q('a', 'S_45')], odds: [{ question: 'a', week: WEEK, ...sure('up') }], influence: [] }, saved = []
    _setScore({ read: async (r) => stored[r], save: async (r, docs) => { saved.push(...docs); return {} } })
    const r = await scoreWeek(WEEK, { samples: 200 })
    assert.deepEqual([r.scored, r.saved], [1, 1])
    assert.equal(RECORDS.state.check(saved[0]), null)
    assert.deepEqual(saved[0].scored.months.at(-1).call, { side: 'up', size: 'medium' })
})

test('did it happen: two checks must agree; an answer settles its follow-ups under other answers', async () => {
    const qs = [Q('a', 'S_45', { asked_week: '2026-12-04', by: WEEK }), Q('b', 'S_45', { asked_week: '2026-12-04' })]
    const r = readAnswers({ answers: [{ question: 'Q1. Q a', answer: 'down', on: '2026-12-10', source: 'BLS, 2026-12-10' }, { question: 'Q2', answer: 'up', on: '2027-01-01', source: 's' }] }, qs, WEEK)
    assert.deepEqual([...r.keys()], ['a'], 'a day after the week is no answer')
    const other = new Map([['a', { answer: 'up', on: '2026-12-10', source: 's' }]])
    assert.equal(agreeAnswers([r, r]).size, 1)
    assert.equal(agreeAnswers([r, other]).size, 0)
    const under = Q('u', 'S_45', { after: { question: 'a', answer: 'up' }, event: 'a', asked_week: '2026-12-04' }), deeper = Q('d', 'S_45', { after: { question: 'u', answer: 'up' }, event: 'a', asked_week: '2026-12-04' })
    const docs = settle(r, [...qs, under, deeper], WEEK)
    assert.deepEqual(docs.map(d => [d.id, d.status]), [['a', 'answered'], ['u', 'dropped'], ['d', 'dropped']])
    for (const d of docs) assert.equal(RECORDS.question.check(d), null)
    const calls = []
    _setAnswer({ system: () => 'S', read: async (rec) => (rec === 'entity' ? ENTITIES : qs), save: async () => ({}),
        call: async (x) => { calls.push(x); return { data: { answers: [{ question: 'Q1', answer: 'down', on: '2026-12-10', source: 'BLS' }] } } } })
    const w = await answerWeek(WEEK, { apply: false })
    assert.deepEqual([w.checked, w.answered, calls.length], [1, 1, 2], 'one entity, checked twice')
    assert.match(calls[0].user, /Q1\. by 2026-12-11 DUE/)
    // A save the records refuse is a failure of the week's answers, not a thrown run.
    _setAnswer({ system: () => 'S', read: async (rec) => (rec === 'entity' ? ENTITIES : qs), save: async () => { throw new Error('answered with no answer or day') },
        call: async () => ({ data: { answers: [{ question: 'Q1', answer: 'down', on: '2026-12-10', source: 'BLS' }] } }) })
    const bad = await answerWeek(WEEK)
    assert.match(bad.failed[0].reason, /not saved/)
})

test('runWeek: steps 1–6 for one round before the next round starts, then the score once', async () => {
    // The asking step runs twice: its questions, and after the odds those off their middle asked again (one this time, then priced again).
    const order = [], step = (name) => async (week, { codes, recentre }) => { order.push(`${recentre ? 'recentre' : name}:${codes.join(',')}`); return { cost_usd: 0, questions: recentre && codes[0] === 'S_45' ? 1 : 0 } }
    _setWeek({ runRow: async () => null, find: async () => ({ areas: {}, cost_usd: 0 }), storyWeek: async () => ({ written: 0, cost_usd: 0 }), refresh: async () => ({}), read: async (r) => (r === 'entity' ? ENTITIES.filter(e => ['macro', 'S_45', '453010'].includes(e.code)) : []),
        readWeek: async (es) => { order.push(`read:${es.map(e => e.code).join(',')}`); return { read: new Map(), cost_usd: 0 } },
        answerWeek: step('answered'), stateWeek: step('state'), askWeek: step('ask'), oddsWeek: step('odds'), influenceWeek: step('influences'),
        scoreWeek: async () => { order.push('score'); return {} }, controlWeek: async () => { order.push('control'); return { cost_usd: 0 } }, gradeDue: async () => { order.push('grade'); return {} },
        ripple: async () => { order.push('ripple'); return { cost_usd: 0 } }, memory: async () => ({ cost_usd: 0 }) })
    await runWeek(WEEK)
    assert.deepEqual(order, ['read:macro', 'answered:macro', 'state:macro', 'ask:macro', 'odds:macro', 'recentre:macro', 'influences:macro',
        'read:S_45', 'answered:S_45', 'state:S_45', 'ask:S_45', 'odds:S_45', 'recentre:S_45', 'odds:S_45', 'influences:S_45',
        'read:453010', 'answered:453010', 'state:453010', 'ask:453010', 'odds:453010', 'recentre:453010', 'influences:453010', 'ripple', 'score', 'control', 'grade'], 'the ripple settles the week before its final score (§9a)')
})

test('liveQuestions: an outcome whose event happened is a root; one under an answer that did not come is left out', () => {
    const t = { id: 't', answered: { answer: 'happens' } }
    const out = liveQuestions([{ id: 'o', after: { question: 't', answer: 'happens' } }, { id: 'x', after: { question: 't', answer: 'not' } }, { id: 'r', after: null }, { id: 'f', after: { question: 'r', answer: 'up' } }], [t])
    assert.deepEqual(out.map(q => [q.id, q.after?.question ?? null]), [['o', null], ['r', null], ['f', 'r']])
})

test('the timeline: a question past its day and still open lands in month 1', () => {
    assert.equal(monthOf(WEEK, '2026-12-01'), 1)
    const m = once(plan([Q('o', 'S_45', { by: '2026-12-01' })], { o: sure('up') }))
    assert.equal(by(m, 'S_45', 1), 2)
})

test('settle and the State: an answer carries the week it was recorded; a follow-up asked this week under another answer is dropped', () => {
    const q = (id, over = {}) => ({ id, entity: 'macro', text: `Question ${id}`, status: 'open', asked_week: '2026-12-04', after: null, ...over })
    const docs = settle(new Map([['a', { answer: 'hold', on: '2026-12-01', source: 's' }]]), [q('a'), q('f', { asked_week: WEEK, after: { question: 'a', answer: 'cut' } })], WEEK)
    assert.deepEqual(docs.map(d => [d.id, d.status]), [['a', 'answered'], ['f', 'dropped']])
    assert.equal(docs[0].answered.week, WEEK)
})

test('scoreWeek in a frozen week: a State with a final score keeps it; one not final (the gate\'s, mid-run) is written over, and the end of the run is final', async () => {
    const W = '2026-12-18', st = (entity, final) => ({ entity, week: W, now: { happening: [], decides: [], undecided: [] }, measured: [], parent_moves: [], nothing_new_since: null, model: 'm', scored: { final, months: [] } })
    const stored = { entity: ENTITIES, state: [st('S_45', true), st('S_10', false)], question: [Q('a', 'S_45'), Q('b', 'S_10')],
        odds: [{ question: 'a', week: WEEK, ...sure('up') }, { question: 'b', week: WEEK, ...sure('up') }], influence: [] }, saved = []
    _setScore({ read: async (r) => stored[r], save: async (r, docs) => { saved.push(...docs); return {} } })
    const r = await scoreWeek(W, { samples: 100, final: true })
    assert.deepEqual(r.kept, ['S_45'])
    assert.deepEqual(saved.map(s => [s.entity, s.scored.final]), [['S_10', true]])
})

// NEAR / FAR (Roy, 2026-12-13): the story starts at the first effect; an effect counts only while it acts.
const TIMING = { starts: { now: 0, months: 3, next_year: 12 }, lasts: { weeks: 1, quarters: 3, years: Infinity } }
const W = { near: 6, end: 24 }
const timed = (id, entity, by, starts, lasts) => Q(id, entity, { by, answers: [{ ...A('up', 'up', 'medium', starts), lasts }, A('same', 'none', 'none'), { ...A('down', 'down', 'medium', starts), lasts }] })
const nf = (questions, odds) => simulate(planOf(WEEK, { entities: ENTITIES, questions, odds: new Map(Object.entries(odds)), influences: [], timing: TIMING }), { samples: 500, seed: 1, entities: ENTITIES, windows: W })

test('actsOf / windowsOf / actsIn: timing in months; no timing acts in its own month; the windows start at the first effect', () => {
    assert.deepEqual(actsOf({ starts: 'months', lasts: 'quarters' }, TIMING), { s: 3, L: 3 })
    assert.deepEqual(actsOf({}, TIMING), { s: 0, L: 1 })
    assert.deepEqual(windowsOf(8, W), { near: [8, 13], far: [14, 24] }); assert.deepEqual(windowsOf(22, W), { near: [22, 27], far: [28, 28] }, 'far: one month at least, never past its end otherwise')
    assert.equal(actsIn(6, 3, [1, 6], 24), true); assert.equal(actsIn(6, 3, [7, 24], 24), true, 'months 6–8 reach past month 6')
    assert.equal(actsIn(2, 3, [7, 24], 24), false, 'a quarter from month 2 ends in month 4')
    assert.equal(actsIn(2, Infinity, [7, 24], 24), true, 'years: to the end'); assert.equal(actsIn(30, Infinity, [30, 35]), true, 'starting past month 24 still acts in its own window')
})

test('near / far: a short effect is near only (far not clear); a lasting one is in both; the clock starts at the first effect', () => {
    // Answered 2027-03-01 (month 3), lasting a quarter: months 3–5 — the story starts in month 3, near is months 3–8.
    const short = nf([timed('a', 'S_45', '2027-03-01', 'now', 'quarters')], { a: sure('up') }).get('S_45')
    assert.deepEqual(short.near.win, [1, 1, 0]); assert.deepEqual(short.near.call, { side: 'up', size: 'medium' })
    assert.equal(short.far, null, 'nothing acts after its first six months: not clear')
    assert.equal(short.near.from, '2027-02-10', 'month 3 starts on day 61')
    const lasting = nf([timed('b', 'S_45', '2027-03-01', 'now', 'years')], { b: sure('down') }).get('S_45')
    assert.deepEqual([lasting.near.call, lasting.far.call], [{ side: 'down', size: 'medium' }, { side: 'down', size: 'medium' }])
    // A story that starts late is still a swing: answered in month 10, a quarter — near, far not clear.
    const late = nf([timed('c', 'S_45', '2027-10-01', 'now', 'quarters')], { c: sure('up') }).get('S_45')
    assert.equal(late.near.call.side, 'up'); assert.equal(late.far, null)
    // Two events: one now-ish lasting weeks, one 9 months later lasting a quarter — the second is far (after month 1 + 6).
    const two = nf([timed('d', 'S_45', '2027-01-01', 'now', 'weeks'), timed('e', 'S_45', '2027-10-01', 'now', 'quarters')], { d: sure('up'), e: sure('down') }).get('S_45')
    assert.equal(two.near.call.side, 'up'); assert.equal(two.far.call.side, 'down')
    // Each window names its own movers (Roy, 2026-12-14, SPCX's warnings): d in near only, e in far only.
    assert.deepEqual([two.near.events.map(e => e.event), two.far.events.map(e => e.event)], [['d'], ['e']])
    assert.deepEqual(two.events.map(e => e.event).sort(), ['d', 'e'], 'the whole horizon keeps both')
})

test('the parent route passes the CORRELATION (Roy, 2026-12-15): sizes are in each entity\'s own σ', async () => {
    const { passOf } = await import('../../services/network/score.js')
    assert.equal(passOf({ ratio: 0.57, fit: 0.2304 }), 0.48, 'Disney ← Movies & Entertainment: √0.2304')
    assert.equal(passOf({ ratio: -0.8, fit: 0.25 }), -0.5, 'the sign of the ratio')
    assert.equal(passOf({ ratio: 0.3, fit: null }), 0.3, 'no fit (a weight): the ratio as it is')
    assert.equal(passOf({ ratio: 1, fit: 1.2 }), 1, 'never past 1')
})
