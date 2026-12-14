import { test } from 'node:test'
import assert from 'node:assert/strict'

import { makeHandles } from '../../services/prometheus/handles.js'
import { questionsOf, stateText } from '../../services/prometheus/state.js'
import { runTrade, translateDraft, _resetBusy, RUN_MODEL } from '../../services/prometheus/run.js'
import { foundText } from '../../services/prometheus/tools.js'

// Roy, 2026-12-04: "fix but not plaster". His hand-ins were refused for two reasons the refusal could not tell apart:
// a node id copied wrong (PWR: one character too many) and an answer key he never saw (ASTS: "yes" — the state showed
// only the answer that moves a basket, never the other side). So he names questions N1, N2, … and sees every answer.

const UUID = 'node_8255ef09-73b5-418d-80f9-f6fdd744f3b3'

test('the handles: N1, N2 in the order first met; back to the id, any case; pq ids kept; a text said in handles', () => {
    const h = makeHandles()
    assert.equal(h.of(UUID), 'N1')
    assert.equal(h.of('node_other'), 'N2')
    assert.equal(h.of(UUID), 'N1', 'the same name every time')
    assert.equal(h.of('pq2'), 'pq2')
    assert.equal(h.id('n1'), UUID)
    assert.equal(h.id(' N2 '), 'node_other')
    assert.equal(h.id('N9'), null)
    assert.equal(h.id(UUID), null, 'an id is not a handle')
    assert.equal(h.speak(`question ${UUID} has no answer "yes"`), 'question N1 has no answer "yes"')
})

const FED = { node_id: UUID, question: 'Does the Fed cut by June 2027?', status: 'live', resolve_by: '2027-06-30',
    given: null, options: [{ key: 'cut', label: 'Cuts', p: 0.6, moves: 'up', size: 'small' }, { key: 'hold', label: 'Holds', p: 0.4, moves: 'none', size: 'none' }] }

test('every cited question once, with EVERY live answer — the side that moves nothing too', () => {
    const qs = questionsOf([{ node_id: UUID }, { node_id: UUID }, { node_id: 'gone' }], [FED, { node_id: 'gone', status: 'resolved', options: [] }])
    assert.equal(qs.length, 1)
    assert.deepEqual(qs[0].options.map(o => [o.key, o.label, o.p]), [['cut', 'Cuts', 0.6], ['hold', 'Holds', 0.4]])
    assert.equal(qs[0].decided_by, '2027-06-30')
})

const LINE = { node_id: UUID, option: 'cut', question: FED.question, answer: 'Cuts', p: 0.6, direction: 'up', size: 'small', window: 'near' }
const STATE = { symbol: 'ACME', name: 'Acme', as_of: '2026-12-04', price: 100, sigma: { swing: 0.1 }, illiquid: false, baskets: [], above: [LINE],
    company: { up: [], down: [], about: [] }, questions: questionsOf([LINE], [FED]),
    calendar: [], street: null, facts: null, past: { live: null, calls: [] }, gaps: [], network: null, input: { price: 100, paths: [], calendar: [] } }

test('the state in his names: no node id anywhere, and the question listed with both its answers', () => {
    const h = makeHandles()
    const text = stateText(STATE, { handle: (id) => h.of(id) })
    assert.ok(!text.includes(UUID), 'no node id for him to copy')
    assert.match(text, /\{N1 \/ cut\}/)
    assert.match(text, /- N1 "Does the Fed cut by June 2027\?" \(decided by 2027-06-30\): cut "Cuts" 60% · hold "Holds" 40%/)
    assert.match(stateText(STATE), new RegExp(`\\{${UUID} / cut\\}`), 'without handles (the sample report): the ids')
})

test('find_question names its questions by handle; a draft in handles is translated back, pq ids through idOf', () => {
    const h = makeHandles()
    const text = foundText('Fed cut', [FED], () => 0.5, (id) => h.of(id))
    assert.ok(!text.includes(UUID))
    assert.match(text, /- N1: Does the Fed cut/)
    const d = translateDraft({ questions: ['N1', 'pq1'], horizons: [{ scenarios: [{ answers: [{ node_id: 'n1', option: 'hold' }, { node_id: 'pq1', option: 'yes' }] }] }] }, new Map([['pq1', 'node_new1']]), h)
    assert.deepEqual(d.questions, [UUID, 'node_new1'])
    assert.deepEqual(d.horizons[0].scenarios[0].answers.map(a => a.node_id), [UUID, 'node_new1'])
})

test('what changed, written above the state, is said in the names the state gives', async () => {
    const { openingText } = await import('../../services/prometheus/run.js')
    const h = makeHandles()
    const text = openingText({ state: STATE, trigger: { kind: 'path_new', detail: `new on ${UUID}` }, changes: `- ${UUID} moved`, base: null, today: '2026-12-04', handles: h })
    assert.ok(!text.includes(UUID))
    assert.match(text, /new on N1/)
    assert.match(text, /- N1 moved/)
})

const BASE = { price: 100, fwd: { pe: 5, ev_sales: 1e10, ev_ebitda: null }, fwd_label: 'next 12 months', shares: 1e9, net_debt: 0 }
const draft = (downOption) => ({
    horizons: [{ ends_on: '2027-07-15', decided_by: 'the Fed in June', conviction: 'medium', breaks: 'the Fed holds', effects: [
        { node_id: 'N1', option: 'cut', on: 'eps', by: 10, why: 'cheaper debt' },
        { node_id: 'N1', option: downOption, on: 'eps', by: -20, why: 'dearer debt' }] }],
    questions: ['N1'], why: 'rates', story: 'Acme borrows.', searched: 'its filings and news',
})

test('a run in his names: a wrong key is refused in his names with the keys it has; the other side then rests and saves on the network id', async () => {
    _resetBusy()
    const saved = [], said = []
    let opening = ''
    const r = await runTrade('ACME', { trigger: { kind: 'named' } }, {
        state: async () => ({ ...STATE, nodes: [FED] }), base: async () => BASE,
        commit: async () => ({ ok: true, idOf: new Map(), nodes: [], dropped: [] }),
        worlds: async () => ({ week: '2026-12-04', questions: [{ id: UUID, by: '2027-06-30', after: null, answers: [{ key: 'cut', label: 'Cuts' }, { key: 'hold', label: 'Holds' }] }],
            odds: new Map([[UUID, { p: { cut: 0.6, hold: 0.4 } }]]), influences: [] }),
        save: async (t) => { saved.push(t); return { ok: true, value: t } },
        stream: async ({ toolHandlers, promptOrMessages }) => {
            opening = promptOrMessages[0].content
            said.push(await toolHandlers.submit_trade(draft('yes')))
            said.push(await toolHandlers.submit_trade(draft('hold')))
            return 'Done.'
        },
        system: () => 'system', payer: async () => null, record: async () => {}, now: () => new Date('2026-12-04T10:00:00Z'),
    })
    assert.equal(r.ok, true, r.reason)
    assert.ok(!opening.includes(UUID), 'his first message carries no node id')
    assert.match(opening, /- N1 .*hold "Holds"/)
    assert.equal(said[0], 'Refused: horizon 1 (2027-07-15): question N1 has no answer "yes" — its answers are "cut", "hold"')
    assert.match(said[1], /^Saved: ACME/)
    assert.deepEqual(saved[0].horizons[0].effects.map(e => [e.node_id, e.option]), [[UUID, 'cut'], [UUID, 'hold']])
    assert.deepEqual(saved[0].questions, [UUID])
    assert.equal(saved[0].model, RUN_MODEL)
})

test('"what breaks it" is saved in words: a run\'s name (N3, pq1) and the answer after it become the question and its answer', async () => {
    const { breaksText } = await import('../../services/prometheus/run.js')
    const h = { id: (x) => ({ N3: 'node_a' })[x] ?? null }
    const nodes = new Map([['node_a', { question: 'Will revenue beat?', options: [{ key: 'above_150', label: 'above $150M' }] }], ['node_new1', { question: 'Will the FDA approve?' }]])
    const d = translateDraft({ horizons: [{ breaks: 'N3 / above_150', scenarios: [] }, { breaks: 'pq1 lands no', scenarios: [] }, { breaks: 'a plain sentence', scenarios: [] }] }, new Map([['pq1', 'node_new1']]), h, (id) => nodes.get(id))
    assert.deepEqual(d.horizons.map(x => x.breaks), ['"Will revenue beat?" → above $150M', '"Will the FDA approve?" lands no', 'a plain sentence'])
    assert.equal(breaksText('N9 / x', () => null, () => null), 'N9 / x', 'an unknown name stays')
    assert.equal(translateDraft({ horizons: [{ breaks: 'N3', scenarios: [] }] }, new Map(), h).horizons[0].breaks, 'N3', 'no node lookup: left as it is')
})
