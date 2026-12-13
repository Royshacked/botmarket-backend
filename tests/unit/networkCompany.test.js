import { test } from 'node:test'
import assert from 'node:assert/strict'

import { companyCode, chanceOf, asNode, parentsOf, aboveOf, companyView, openNodes, networkNodes, _setIO, _forget, SNAP_MS } from '../../services/network/company.js'

// A company as the layers below read it (network/company.js — Prometheus now, Proteus next).

const ans = (key, moves = 'none', size = 'none') => ({ key, label: `${key} label`, moves, size, starts: moves === 'none' ? null : 'now', lasts: moves === 'none' ? null : 'quarters' })
const Q = (id, entity, answers, over = {}) => ({ id, entity, text: `Q ${id}?`, by: '2027-03-01', answers, as_today: answers.find(a => a.moves === 'none')?.key, after: null, event: id, status: 'open', asked_week: '2026-12-12', why: `why ${id}`, ...over })
const ENTITIES = [
    { code: '451020', kind: 'industry', name: 'Software', parents: ['S_45'], facts: {} },
    { code: 'T_ai', kind: 'theme', name: 'AI', parents: [], facts: { members: [{ symbol: 'ACME' }, { symbol: 'LONE' }] } },
    { code: 'C_ACME', kind: 'company', name: 'Acme', parents: ['451020', 'T_ai'], facts: { symbol: 'ACME' } },
]
const QUESTIONS = [
    Q('qi', '451020', [ans('boom', 'up', 'medium'), ans('same'), ans('bust', 'down', 'small')]),
    Q('qf', '451020', [ans('yes', 'up', 'large'), ans('no')], { after: { question: 'qi', answer: 'boom' }, event: 'qi' }),
    Q('qt', 'T_ai', [ans('wins', 'up', 'small'), ans('same')]),
    Q('qo', 'C_ACME', [ans('beat', 'up', 'medium'), ans('inline'), ans('miss', 'down', 'medium')]),
    Q('qx', 'S_10', [ans('spike', 'up', 'small'), ans('calm')]),
    Q('qa', '451020', [ans('a', 'up', 'small'), ans('b')], { status: 'answered', answered: { answer: 'a', on: '2026-12-10' } }),
]
const ODDS = [
    { question: 'qi', week: '2026-12-12', p: { boom: 0.5, same: 0.3, bust: 0.2 } },
    { question: 'qi', week: '2026-12-05', p: { boom: 0.1, same: 0.8, bust: 0.1 } },
    { question: 'qf', week: '2026-12-12', p: { yes: 0.6, no: 0.4 } },
    { question: 'qt', week: '2026-12-12', p: { wins: 0.4, same: 0.6 } },
    { question: 'qo', week: '2026-12-12', p: { beat: 0.3, inline: 0.5, miss: 0.2 } },
    { question: 'qx', week: '2026-12-12', p: { spike: 0.7, calm: 0.3 } },
]
// An influence from another entity's answer to the company, and one on the parent's own answer (company-specific: it wins).
const INFLUENCES = [
    { id: 'i1', from: { question: 'qx', answer: 'spike' }, to: { entity: 'C_ACME' }, direction: 'down', size: 'medium', starts: 'months', lasts: 'quarters', why: 'oil costs', ended: null },
    { id: 'i2', from: { question: 'qt', answer: 'wins' }, to: { entity: 'C_ACME' }, direction: 'up', size: 'large', starts: 'now', lasts: 'years', why: 'Acme is the AI winner', ended: null },
    { id: 'i3', from: { question: 'qx', answer: 'calm' }, to: { entity: 'C_OTHER' }, direction: 'up', size: 'small', starts: 'now', lasts: 'weeks', why: 'not Acme', ended: null },
]
const month = (call) => ({ by: '2027-01-12', call, win: [0.7, 0.3, 0.1], lose: [0.1, 0.05, 0] })
const STATES = [
    { entity: 'C_ACME', week: '2026-12-12', scored: { months: [month({ side: 'up', size: 'small' })] } },
    { entity: '451020', week: '2026-12-12', scored: { months: [month(null)] } },
    { entity: 'C_ACME', week: '2026-12-05', scored: { months: [] } },
]
const byId = new Map(QUESTIONS.map(q => [q.id, q]))
const odds = new Map(ODDS.filter(o => o.week === '2026-12-12').map(o => [o.question, o]))
const byCode = new Map(ENTITIES.map(e => [e.code, e]))

function io(over = {}) {
    const rows = { entity: ENTITIES, state: STATES, question: QUESTIONS, odds: ODDS, influence: INFLUENCES, ...over }
    return { read: async (kind, filter = {}) => rows[kind].filter(r => Object.entries(filter).every(([k, v]) => (v === null ? r[k] == null : r[k] === v))) }
}

test('a company\'s code; an answer\'s chance through every answer it hangs under', () => {
    assert.equal(companyCode(' acme '), 'C_ACME')
    assert.equal(chanceOf(byId.get('qi'), 'boom', byId, odds), 0.5)
    assert.equal(chanceOf(byId.get('qf'), 'yes', byId, odds), 0.3, '0.6 × 0.5')
    assert.equal(chanceOf(byId.get('qa'), 'a', byId, odds), null, 'no odds, no chance')
})

test('a question as a node: live / resolved, what it hangs under, each answer with its chance and how it moves', () => {
    const n = asNode(byId.get('qf'), byId, odds)
    assert.deepEqual([n.node_id, n.status, n.resolve_by, n.given], ['qf', 'live', '2027-03-01', { node_id: 'qi', option: 'boom' }])
    assert.deepEqual(n.options.map(o => [o.key, o.p, o.moves, o.size]), [['yes', 0.3, 'up', 'large'], ['no', 0.2, 'none', 'none']])
    assert.deepEqual(asNode(byId.get('qa'), byId, odds).resolved, { option: 'a', on: '2026-12-10' })
})

test('a company the network does not run: its GICS industry and the themes listing it', () => {
    assert.deepEqual(parentsOf('lone', '35202010', byCode), ['T_ai'], 'no industry entity on that code: its themes only')
    assert.deepEqual(parentsOf('NEW', '45102010', byCode), ['451020'], 'the industry its GICS code falls in')
})

test('from above: the parents\' moving answers and the influences to it; a company-specific influence beats the parent\'s own line', () => {
    const lines = aboveOf('C_ACME', ['451020', 'T_ai'], { questions: QUESTIONS, influences: INFLUENCES, byId, odds, byCode })
    const key = (l) => `${l.node_id}/${l.option}`
    assert.deepEqual(lines.map(key).sort(), ['qf/yes', 'qi/boom', 'qi/bust', 'qt/wins', 'qx/spike'], 'open questions only; nothing aimed elsewhere')
    const wins = lines.find(l => key(l) === 'qt/wins')
    assert.deepEqual([wins.via, wins.direction, wins.size, wins.why], ['influence', 'up', 'large', 'Acme is the AI winner'])
    assert.deepEqual(lines.find(l => key(l) === 'qx/spike').on, { level: null, code: 'S_10', name: 'S_10' })
    assert.deepEqual(lines.slice(0, 3).map(key), ['qx/spike', 'qt/wins', 'qi/boom'], 'likeliest × largest first (0.7 × medium, 0.4 × large, 0.5 × medium)')
})

test('from above: its parents\' parents too, up to the top — the sector\'s answers carried down through the industry', () => {
    const withSector = [...QUESTIONS, Q('qs', 'S_45', [ans('up', 'up', 'small'), ans('flat')])]
    const ents = new Map([...byCode, ['S_45', { code: 'S_45', kind: 'sector', name: 'IT', parents: [] }]])
    const odd = new Map([...odds, ['qs', { p: { up: 0.5, flat: 0.5 } }]])
    const line = aboveOf('C_ACME', ['451020', 'T_ai'], { questions: withSector, influences: [], byId: new Map(withSector.map(q => [q.id, q])), odds: odd, byCode: ents }).find(l => l.node_id === 'qs')
    assert.deepEqual([line.via, line.on.code, line.on.level], ['ratio', 'S_45', 'sector'])
})

test('the records are read once and shared for SNAP_MS; a write forgets them', async () => {
    let reads = 0, now = 0
    const base = io()
    _setIO({ read: async (...a) => { reads++; return base.read(...a) }, now: () => now })
    await companyView('ACME'); await companyView('ACME'); await openNodes()
    assert.equal(reads, 6, 'six collections, once')
    now = SNAP_MS + 1
    await companyView('ACME')
    assert.equal(reads, 12, 'read again after SNAP_MS')
    _forget(); await openNodes()
    assert.equal(reads, 18, 'and after a write')
})

test('companyView: its State, own questions, what reaches it, every named question as a node (with what it hangs under), its timeline', async () => {
    _setIO(io())
    const v = await companyView('acme')
    assert.equal(v.week, '2026-12-12')
    assert.deepEqual(v.own.map(q => q.id), ['qo'])
    assert.deepEqual(v.nodes.map(n => n.node_id).sort(), ['qf', 'qi', 'qo', 'qt', 'qx'])
    assert.equal(v.nodes.find(n => n.node_id === 'qi').options[0].p, 0.5, 'this week\'s odds, not last week\'s')
    assert.deepEqual(v.timeline, { on: 'C_ACME', months: STATES[0].scored.months, near: null, far: null })
    const lone = await companyView('LONE', { gics: '35202010' })
    assert.equal(lone.entity, null)
    assert.deepEqual(lone.parents, ['T_ai'])
    assert.equal(lone.timeline, null, 'its parent has no scored months')
})

test('every open question, and open + answered, as nodes', async () => {
    _setIO(io())
    assert.equal((await openNodes()).length, 5)
    assert.equal((await networkNodes()).find(n => n.node_id === 'qa').status, 'resolved')
})
