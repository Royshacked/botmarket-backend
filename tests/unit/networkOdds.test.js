// Step 5, odds and influences (services/network/odds.js, influence.js; network-architecture.md §7, §8, §9). No network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { _setIO as _setCall } from '../../services/network/call.js'
import { readOdds, agreeOdds, chainOf, oddsPrompt, oddsEntity, oddsWeek, _setIO as _setOdds } from '../../services/network/odds.js'
import { readInfluences, agreeInfluences, influenceId, mapContext, influencePrompt, influenceSchema, toMap, influenceEntity, influenceWeek, mapInBatches, MAP_BATCH, _setIO as _setInf } from '../../services/network/influence.js'
import { outlookOf } from '../../services/network/outlook.js'
import { linkEntities } from '../../services/network/entities.js'
import { RECORDS } from '../../services/network/records.js'
import { runsFor } from '../../services/network/models.js'

_setCall({ payer: async () => null })
const WEEK = '2026-12-11'
const ENTITIES = linkEntities({ themes: [], covered: [], gics: new Map() }, [{ code: '453010', kind: 'industry', name: 'Semiconductors' }, { code: '451020', kind: 'industry', name: 'IT Services' }])
const by = new Map(ENTITIES.map(e => [e.code, e]))
const NOW = { happening: [{ text: 'x', as_of: '2026-12-08', tag: 'fact', sources: [] }], decides: [{ driver: 'd', today: 't', up_if: 'u', down_if: 'w', sources: [] }], undecided: [] }
const STATE = (entity) => ({ entity, week: WEEK, now: NOW, measured: [], parent_moves: [], nothing_new_since: null, model: 'm', run: 'r' })
const A = (key, moves, size) => ({ key, label: key, moves, size, starts: moves === 'none' ? null : 'now', lasts: moves === 'none' ? null : 'quarters', then: '' })
const Q = (id, entity, over = {}) => ({ id, entity, text: `Question ${id}`, by: '2027-03-01', asked_week: WEEK, date: 'set', timing: false, today: 't', decided_by: 'a release',
    answers: [A('up', 'up', 'medium'), A('same', 'none', 'none'), A('down', 'down', 'medium')], as_today: 'same', after: null, event: id, status: 'open', ...over })
const P = (up, same, down) => [{ answer: 'up', p: up }, { answer: 'same', p: same }, { answer: 'down', p: down }]

test('readOdds: one chance per answer, adding up to 1 (a little off is scaled), a base rate, every question', () => {
    const qs = [Q('a', 'S_45'), Q('b', 'S_45'), Q('c', 'S_45'), Q('d', 'S_45')]
    const r = readOdds({ odds: [{ question: 'Q1', base_rate: 'often', reasoning: '', p: P(0.2, 0.5, 0.32) }, { question: 'Q2', base_rate: 'x', reasoning: '', p: P(0.5, 0.5, 0.5) },
        { question: 'Q3', base_rate: ' ', reasoning: '', p: P(0.2, 0.6, 0.2) }] }, qs)
    assert.deepEqual(r.priced.get('a').p, { up: 0.196, same: 0.49, down: 0.314 })
    assert.equal(RECORDS.odds.check({ question: 'a', week: WEEK, p: r.priced.get('a').p, base_rate: 'often' }), null)
    for (const want of [/Q2.*add up to 1.5/, /Q3.*no base rate/, /Q4.*has no odds/]) assert.ok(r.refused.some(x => want.test(x)), String(want))
    assert.match(readOdds({ odds: [{ question: 'Q1', base_rate: 'x', reasoning: '', p: P(0.5, 0.5, null) }] }, [qs[0]]).refused[0], /"down"/)
    // A reference written with its text, and answers named by their labels, are read as meant.
    const loose = readOdds({ odds: [{ question: 'Q1. By 2027-03-01, Question a?', base_rate: 'b', reasoning: '', p: [{ answer: 'UP', p: 0.2 }, { answer: 'same', p: 0.6 }, { answer: 'down', p: 0.2 }] }] }, [qs[0]])
    assert.deepEqual([loose.priced.get('a')?.p.same, loose.refused], [0.6, []])
})

test('agreeOdds: the median of each answer across runs, scaled; too few runs leave a question out', () => {
    const run = (up, same, down) => new Map([['a', { p: { up, same, down }, base_rate: `b${up}` }]])
    const r = agreeOdds([run(0.2, 0.5, 0.3), run(0.4, 0.4, 0.2), run(0.3, 0.3, 0.4)], 2)
    assert.deepEqual(r.get('a').p, { up: 0.3, same: 0.4, down: 0.3 })
    assert.equal(r.get('a').runs, 3)
    assert.equal(agreeOdds([run(0.2, 0.5, 0.3), new Map()], 2).size, 0)
})

test('the odds prompt: a follow-up shows its chain, the days to its date; the circle guard keeps its own odds out', () => {
    const root = Q('r', 'S_45'), follow = Q('f', 'S_45', { after: { question: 'r', answer: 'up' }, event: 'r', by: '2027-06-01' })
    assert.deepEqual(chainOf(follow, new Map([['r', root]])).map(c => [c.q.id, c.answer.key]), [['r', 'up']])
    const p = oddsPrompt(by.get('S_45'), WEEK, { state: STATE('S_45'), questions: [root, follow], outlooks: [] })
    for (const want of ['Q2. by 2027-06-01 (172 days; date set: a release)', 'IF "Question r" → up', '- same: same [as today]']) assert.ok(p.includes(want), want)
    // What oddsWeek gives the step: its neighbours' outlooks, not its own.
    const records = { questions: [Q('mine', 'S_45'), Q('eco', 'macro')], odds: [{ question: 'mine', week: WEEK, p: { up: 0.9, same: 0.05, down: 0.05 } }], influences: [] }
    assert.equal(outlookOf('S_45', WEEK, records).questions[0].answers[0].p, 0.9)
})

test('oddsEntity: a run that breaks a rule is asked again once; what is still wrong is a gap', async () => {
    const qs = [Q('a', 'S_45'), Q('b', 'S_45')], calls = []
    _setOdds({ system: () => 'S', call: async (x) => { calls.push(x); return { data: { odds: calls.length === 1 ? [{ question: 'Q1', base_rate: 'b', reasoning: '', p: P(0.2, 0.6, 0.2) }]
        : [{ question: 'Q1', base_rate: 'b', reasoning: '', p: P(0.2, 0.6, 0.2) }, { question: 'Q2', base_rate: 'b', reasoning: '', p: P(0.1, 0.8, 0.1) }] } } } })
    const r = await oddsEntity(by.get('S_45'), WEEK, { state: STATE('S_45'), questions: qs })
    assert.deepEqual([r.ok, calls.length, r.odds.length, r.gaps], [true, runsFor('odds') + 1, 2, []], 'each run on its own; the one that broke a rule asked again')
    assert.ok(calls.some(c => /Q2 \("Question b"\) has no odds/.test(c.user)), 'the re-ask says what was broken')
    for (const o of r.odds) assert.equal(RECORDS.odds.check(o), null)
})

test('oddsWeek: the top first; each entity reads its neighbours\' odds, never its own; priced ones left unless redo', async () => {
    const stored = { entity: ENTITIES, state: ['macro', 'S_45', '453010'].map(STATE), question: [Q('m', 'macro'), Q('s', 'S_45'), Q('i', '453010')], influence: [], odds: [] }
    const seen = []
    _setOdds({ read: async (record, f = {}) => (record === 'odds' && f.week ? stored.odds.filter(o => o.week === f.week) : stored[record]), series: async () => ({ measured: new Map(), gaps: [] }),
        save: async (record, docs) => { stored.odds.push(...docs); return {} },
        call: async (x) => { seen.push(x.user.split(':')[0] + (x.user.includes('[up]') ? '' : '') + (x.user.match(/up: (\d+)%/) ? ' sees odds' : '')); return { data: { odds: [{ question: 'Q1', base_rate: 'b', reasoning: '', p: P(0.3, 0.4, 0.3) }] } } } })
    const r = await oddsWeek(WEEK, { codes: ['macro', 'S_45', '453010'] })
    assert.deepEqual([r.priced, r.questions], [3, 3])
    assert.equal(seen[0], 'ECONOMY', 'the top first')
    const again = await oddsWeek(WEEK, { codes: ['macro', 'S_45', '453010'] })
    assert.equal(again.priced, 0, 'priced this week already')
})

test('readInfluences: a verdict for every neighbour with a value; at least small; one measure; the ratio; links to later', () => {
    const qs = [Q('eco', 'macro'), Q('ind', '453010', { by: '2027-06-01' }), Q('wld', 'world')]
    const ctx = mapContext(by.get('S_45'), by, [Q('own', 'S_45'), ...qs], new Map([['453010', [{ with: 'S_45', ratio: 1 }]]]))
    assert.ok(!ctx.valued.some(n => ['macro', 'world'].includes(n.code)), 'the economy and the world have no value to reach')
    assert.ok(ctx.valued.some(n => n.code === '453010') && ctx.ratios.get('453010') === 1)
    const none = { effects: [], starts: null, lasts: null, one_sided: null, why: null }
    const V = (code, effects, over = {}) => [code, { effects, starts: 'now', lasts: 'years', one_sided: null, why: 'because', ...over }]
    const E = (answer, direction, size, channel = 'demand') => ({ answer, direction, size, channel })
    // One channel: "up" raises demand, "down" lowers it.
    const CH = [{ name: 'Demand', moves: [{ answer: 'up', direction: 'up' }, { answer: 'down', direction: 'down' }], asked_as: null, how: 'more → up' }]
    const answer = (verdicts, links = [], channels = CH) => readInfluences({ questions: { Q1: { channels, neighbours: { ...Object.fromEntries(ctx.valued.map(n => [n.code, none])), ...Object.fromEntries(verdicts) }, links } } }, ctx, 'S_45')
    // The schema asks every question for every neighbour, and names only answers that are not as today.
    const schema = influenceSchema(ctx).properties.questions.properties.Q1
    assert.deepEqual(schema.properties.neighbours.required, ctx.valued.map(n => n.code))
    assert.deepEqual(schema.properties.links.items.properties.answer.enum, ['up', 'down'])
    const peer = ctx.valued.find(n => n.code !== '453010').code
    const ok = answer([V(peer, [E('up', 'up', 'small'), E('down', 'down', 'small')])])
    assert.deepEqual([ok.influences.length, ok.refused], [2, []])
    assert.equal(RECORDS.influence.check({ ...ok.influences[0], id: influenceId(ok.influences[0]), event: 'own', week: WEEK, ended: null }), null)
    assert.match(readInfluences({ questions: { Q1: { neighbours: {}, links: [] } } }, ctx, 'S_45').refused[0], /no verdict for/)
    assert.match(answer([V(peer, [E('up', 'up', 'small')])]).refused[0], /equally far from today/)
    // The channels: every effect names one its answer moves, and goes one way along it.
    assert.match(answer([V(peer, [E('up', 'up', 'small', 'rates'), E('down', 'down', 'small', 'rates')])]).refused[0], /names no channel/)
    assert.equal(answer([V(peer, [E('up', 'up', 'small')])], [], []).influences.length, 0, 'no channels: nothing reaches')
    const crossedCh = [{ name: 'Demand', moves: [{ answer: 'up', direction: 'up' }, { answer: 'down', direction: 'up' }], asked_as: null, how: 'h' }]
    assert.match(answer([V(peer, [E('up', 'up', 'small'), E('down', 'down', 'small')])], [], crossedCh).refused[0], /opposite answers but move it the same way/)
    assert.match(answer([V(peer, [E('up', 'up', 'small'), E('down', 'up', 'small')])], [], CH).refused.join(' '), /one way|equally far/)
    assert.equal(ok.influences[0].channel, 'Demand')
    // A channel another question asks, decided later, is a link to it, not a direct effect.
    const later = `T${ctx.targets.findIndex(t => t.id === 'ind') + 1}`
    const askedCh = [{ ...CH[0], asked_as: later }]
    const both = [V(peer, [E('up', 'up', 'small'), E('down', 'down', 'small')])]
    assert.equal(answer(both, [], askedCh).influences.length, 2, 'not linked to it: the direct effect stands')
    const linkUp = { answer: 'up', to_question: later, to_answer: 'up', shift: 0.2, why: 'w' }
    const viaLink = answer(both, [linkUp], askedCh)
    assert.deepEqual(viaLink.influences.map(i => i.to.question ? 'link' : i.from.answer).sort(), ['down', 'link'], 'linked: the link carries "up", not a direct effect too')
    assert.equal(answer([V(peer, [E('up', 'up', 'small')], { one_sided: 'its lifting barely helps' })]).refused.length, 0)
    assert.match(answer([V(peer, [E('same', 'up', 'small')])]).refused[0], /as today/)
    // The ratio carries medium → medium down: the same effect is refused; a different one is kept.
    assert.match(answer([V('453010', [E('up', 'up', 'medium'), E('down', 'down', 'medium')])]).refused[0], /ratio already carries/)
    assert.equal(answer([V('453010', [E('up', 'up', 'large'), E('down', 'down', 'large')])]).influences.length, 2)
    const T = ctx.targets.findIndex(q => q.id === 'ind') + 1, early = ctx.targets.findIndex(q => q.id === 'eco') + 1
    const L = (to, shift) => ({ answer: 'up', to_question: to, to_answer: 'up', shift, why: 'w' })
    const links = answer([], [L(`T${T}`, 0.2), L(`T${early}`, 0.2), L(`T${T}`, 0.05)])
    assert.equal(links.influences.length, 1)
    assert.ok(links.refused.some(r => /not after this one/.test(r)) && links.refused.some(r => /shift/.test(r)))
    assert.match(influencePrompt(by.get('S_45'), WEEK, { state: STATE('S_45'), context: ctx }), /Semiconductors \(industry, under it; measured ratio 1: what passes down already — small here → small, medium → medium/)
})

test('agreeInfluences: each verdict the middle of the maps, one not named counting as nothing', () => {
    const i = (size, direction = 'up', starts = 'now') => ({ from: { question: 'q', answer: 'up' }, to: { entity: 'S_45' }, direction, size, starts, lasts: 'years', why: 'w' })
    const one = agreeInfluences([[i('small')], [i('large', 'up', 'months')], [i('medium', 'down')]])
    assert.deepEqual([one.length, one[0].size, one[0].direction, one[0].starts], [1, 'small', 'up', 'now'])
    assert.equal(agreeInfluences([[i('medium')], [i('small')], []])[0].size, 'small', 'two of three: the middle')
    assert.equal(agreeInfluences([[i('large')], [], []]).length, 0, 'one of three: nothing')
    assert.equal(agreeInfluences([[i('small')], []], 3).length, 0, 'a failed third map counts as nothing: one of two back never decides')
    assert.equal(agreeInfluences([[i('small')], [i('small')]], 3).length, 1)
    const l = (shift) => ({ from: { question: 'q', answer: 'up' }, to: { question: 'r', answer: 'a' }, shift, why: 'w' })
    assert.deepEqual(agreeInfluences([[l(0.3)], [l(0.2)], []]).map(x => x.shift), [0.2])
    assert.equal(agreeInfluences([[l(0.3)], [], []]).length, 0)
})

test('influenceWeek: an influence no longer named is ended, never deleted; an ended one reaches nothing', async () => {
    const old = { id: 'eco:up>S_10', from: { question: 'eco', answer: 'up' }, to: { entity: 'S_10' }, direction: 'up', size: 'small', starts: 'now', lasts: 'years', why: 'w', event: 'eco', week: '2026-12-04', ended: null, shift: null }
    const gone = { ...old, id: 'was:up>S_10', from: { question: 'was', answer: 'up' }, event: 'was' }
    const stored = { entity: ENTITIES, state: [STATE('macro')], question: [Q('eco', 'macro'), Q('sec', 'S_45'), Q('was', 'macro', { status: 'dropped' })], odds: [], influence: [old, gone] }, saved = []
    _setInf({ system: () => 'S', read: async (record, f = {}) => (record === 'question' && f.status ? stored.question.filter(q => q.status === f.status) : stored[record]), save: async (record, docs) => { saved.push([record, docs]); return {} },
        call: async (x) => ({ data: { questions: { Q1: { links: [], channels: [{ name: 'Demand', moves: [{ answer: 'up', direction: 'up' }, { answer: 'down', direction: 'down' }], asked_as: null, how: 'h' }], neighbours: Object.fromEntries(x.schema.properties.questions.properties.Q1.required.includes('neighbours') && x.schema.properties.questions.properties.Q1.properties.neighbours.required.map(code => [code, {
            effects: code === 'S_45' ? [{ answer: 'down', direction: 'down', size: 'medium', channel: 'Demand' }] : [], starts: code === 'S_45' ? 'now' : null, lasts: code === 'S_45' ? 'quarters' : null, one_sided: code === 'S_45' ? 'only the fall reaches it' : null, why: code === 'S_45' ? 'w' : null }])) } } } }) })
    const r = await influenceWeek(WEEK, { codes: ['macro'] })
    assert.deepEqual([r.mapped, r.influences, r.ended], [1, 1, 2], 'the one no longer named, and the one from a dropped question')
    const [, docs] = saved.find(([rec]) => rec === 'influence')
    assert.deepEqual(docs.map(d => [d.id, d.ended, d.event]), [['eco:down>S_45', null, 'eco'], ['eco:up>S_10', WEEK, 'eco'], ['was:up>S_10', WEEK, 'was']])
    assert.ok(saved.some(([rec, d]) => rec === 'state' && d[0].mapped), 'what it mapped is on its State')
    const o = outlookOf('S_10', WEEK, { questions: stored.question, odds: [], influences: [docs[1]] })
    assert.equal(o.reaching.length, 0)
    const fail = await influenceEntity(by.get('macro'), WEEK, { state: STATE('macro'), context: mapContext(by.get('macro'), by, stored.question) })
    assert.equal(fail.ok, true)
})

test('toMap: a new question, one whose odds moved 10 points, or all when the neighbours changed; the rest keep theirs', () => {
    const qs = [Q('a', 'S_45'), Q('b', 'S_45'), Q('c', 'S_45')], p = (up) => ({ p: { up, same: 0.5, down: 0.5 - up } })
    const odds = new Map([['a', p(0.2)], ['b', p(0.35)], ['c', p(0.1)]])
    const last = { questions: { a: p(0.15).p, b: p(0.2).p }, neighbours: ['453010', 'macro'] }
    assert.deepEqual([...toMap(qs, last, odds, ['macro', '453010'])], ['b', 'c'], 'a moved 5 points: kept; b moved 15; c is new')
    assert.equal(toMap(qs, last, odds, ['macro']).size, 3, 'a neighbour went: all')
    assert.equal(toMap(qs, null, odds, ['macro']).size, 3)
    assert.equal(toMap(qs, last, odds, ['macro', '453010'], true).size, 3)
})

test('influenceWeek, a second week: only the new question is mapped; the old one keeps its influences', async () => {
    const NEXT = '2026-12-18', mapped = { gaps: [], model: 'm', run: 'r', questions: { eco: { up: 0.3, same: 0.4, down: 0.3 } } }
    const kept = { id: 'eco:up>S_45', from: { question: 'eco', answer: 'up' }, to: { entity: 'S_45' }, direction: 'up', size: 'small', starts: 'now', lasts: 'years', why: 'w', event: 'eco', week: WEEK, ended: null, shift: null }
    const stored = { entity: ENTITIES, state: [{ ...STATE('macro'), mapped: { ...mapped, neighbours: null } }, { ...STATE('macro'), week: NEXT }],
        question: [Q('eco', 'macro'), Q('new', 'macro', { asked_week: NEXT, by: '2027-04-01' })], odds: [{ question: 'eco', week: NEXT, p: { up: 0.32, same: 0.38, down: 0.3 } }, { question: 'new', week: NEXT, p: { up: 0.3, same: 0.4, down: 0.3 } }], influence: [kept] }
    // The first week's record names its neighbours as they are.
    const { neighboursOf } = await import('../../services/network/entities.js')
    stored.state[0].mapped.neighbours = neighboursOf(by.get('macro'), by)
    const seen = [], saved = []
    _setInf({ system: () => 'S', read: async (record) => stored[record], save: async (record, docs) => { saved.push([record, docs]); return {} },
        call: async (x) => { seen.push(x.user); const q = x.schema.properties.questions.properties.Q1; return { data: { questions: { Q1: { links: [], neighbours: Object.fromEntries(q.properties.neighbours.required.map(c => [c, { effects: [], starts: null, lasts: null, one_sided: null, why: null }])) } } } } } })
    const r = await influenceWeek(NEXT, { codes: ['macro'] })
    assert.deepEqual([r.questions, r.kept, r.ended], [1, 1, 0])
    assert.ok(seen.every(u => /Q1\. by 2027-04-01: Question new/.test(u) && /T1\. \[The US economy\] by 2027-03-01: Question eco/.test(u)), 'only the new one is mapped; the old one is a link target')
    const st = saved.find(([rec]) => rec === 'state')[1][0]
    assert.deepEqual(Object.keys(st.mapped.questions).sort(), ['eco', 'new'])
    assert.deepEqual(st.mapped.questions.eco, mapped.questions.eco, 'the old one keeps the odds it was mapped at')
    assert.ok(Array.isArray(st.mapped.maps) && st.mapped.maps.length >= 1, 'each map as it came is kept')
})

test('influenceWeek, the same week: a question asked after the entity was mapped is mapped; one with nothing new costs nothing', async () => {
    const { neighboursOf } = await import('../../services/network/entities.js')
    const mapped = { gaps: [], model: 'm', run: 'r', questions: { eco: { up: 0.3, same: 0.4, down: 0.3 } }, neighbours: neighboursOf(by.get('macro'), by) }
    const stored = { entity: ENTITIES, state: [{ ...STATE('macro'), mapped }], question: [Q('eco', 'macro'), Q('late', 'macro', { by: '2027-04-01' })],
        odds: [{ question: 'eco', week: WEEK, p: { up: 0.3, same: 0.4, down: 0.3 } }, { question: 'late', week: WEEK, p: { up: 0.3, same: 0.4, down: 0.3 } }], influence: [] }
    const seen = [], saved = []
    _setInf({ system: () => 'S', read: async (record) => stored[record], save: async (record, docs) => { saved.push([record, docs]); return {} },
        call: async (x) => { seen.push(x.user); const q = x.schema.properties.questions.properties.Q1; return { data: { questions: { Q1: { links: [], neighbours: Object.fromEntries(q.properties.neighbours.required.map(c => [c, { effects: [], starts: null, lasts: null, one_sided: null, why: null }])) } } } } } })
    const r = await influenceWeek(WEEK, { codes: ['macro'] })
    assert.deepEqual([r.mapped, r.questions, r.kept, seen.length >= 1], [1, 1, 1, true], 'mapped already this week, the late one is still mapped')
    assert.ok(/Q1\. by 2027-04-01: Question late/.test(seen[0]))
    stored.question.pop(); seen.length = 0; saved.length = 0
    const quiet = await influenceWeek(WEEK, { codes: ['macro'] })
    assert.deepEqual([quiet.mapped, quiet.kept, seen.length, saved.length], [0, 1, 0, 0], 'nothing new: no call, nothing written')
})

test('influenceWeek: a child mapped later this week is shown with its latest measured ratio, from an earlier week', async () => {
    const before = '2026-12-04', seen = []
    const stored = { entity: ENTITIES, state: [STATE('S_45'), { ...STATE('453010'), week: before, parent_moves: [{ with: 'S_45', ratio: 1.2, fit: 0.5 }] }],
        question: [Q('q', 'S_45')], odds: [{ question: 'q', week: WEEK, p: { up: 0.3, same: 0.4, down: 0.3 } }], influence: [] }
    _setInf({ system: () => 'S', read: async (record) => stored[record], save: async () => ({}),
        call: async (x) => { seen.push(x.user); const q = x.schema.properties.questions.properties.Q1; return { data: { questions: { Q1: { links: [], neighbours: Object.fromEntries(q.properties.neighbours.required.map(c => [c, { effects: [], starts: null, lasts: null, one_sided: null, why: null }])) } } } } } })
    await influenceWeek(WEEK, { codes: ['S_45'], apply: false })
    assert.match(seen[0], /453010: Semiconductors[^\n]*measured ratio 1\.2/)
})

test('stepCall: a strict schema the provider refuses is asked once more not strict', async () => {
    const { stepCall } = await import('../../services/network/call.js')
    const held = []
    _setCall({ payer: async () => null })
    const r = await stepCall('influence', { system: 'S', user: 'U', schema: {}, strict: true,
        call: async (x) => { held.push(x.strict); if (x.strict) throw new Error('400 Invalid schema for response_format: too many enum values'); return { data: { ok: 1 } } } })
    assert.deepEqual([held, r.data], [[true, false], { ok: 1 }])
    await assert.rejects(stepCall('influence', { system: 'S', user: 'U', schema: {}, strict: true, call: async () => { throw new Error('timeout') } }), /timeout/)
})


test('mapInBatches: a big entity is mapped MAP_BATCH questions at a time, in date order, the rest link targets; the batches add up', async () => {
    const qs = Array.from({ length: MAP_BATCH + 2 }, (_, i) => Q(`q${i}`, 'S_45', { by: `2027-${String(12 - i).padStart(2, '0')}-01` }))
    const seen = [], users = []
    _setInf({ system: () => 'S', call: async (x) => { users.push(x.user); return { data: { questions: {} }, model: 'm' } } })
    const r = await mapInBatches(by.get('S_45'), WEEK, { state: STATE('S_45'), only: new Set(qs.map(q => q.id)), mine: qs, names: new Map(), odds: new Map(),
        contextOf: (ids) => { seen.push([...ids]); return mapContext(by.get('S_45'), by, qs, new Map(), ids) } })
    assert.deepEqual(seen.map(b => b.length), [MAP_BATCH, 2])
    assert.deepEqual(seen[1], ['q1', 'q0'], 'the latest-dated last')
    assert.equal(r.ok, true)
    assert.ok(users.some(u => u.includes('Question q1')) && users.some(u => u.includes('Question q9')), 'both batches asked')
})
