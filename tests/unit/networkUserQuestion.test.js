import { test } from 'node:test'
import assert from 'node:assert/strict'
import { _setIO as _setCall } from '../../services/network/call.js'
import { readCheck, rankCandidates, candidateOf, entityOf, previewMoves, buildSummary, frameSchema, checkUserQuestion, buildUserQuestion,
    saveUserQuestion, runNewTheme, _setIO } from '../../services/network/userQuestion.js'
import { touching } from '../../services/network/entities.js'

// A user's question on the new network (the Forecast mode — services/network/userQuestion.js).
_setCall({ payer: async () => null })

const ENTITIES = [{ code: 'macro', kind: 'economy', name: 'The US economy', parents: [], under: ['S_40'] },
    { code: 'S_40', kind: 'sector', name: 'Financials', parents: ['macro'], under: ['40101010'] },
    { code: '40101010', kind: 'industry', name: 'Diversified Banks', parents: ['S_40'], under: [] }]
const FED = { id: 'q1', entity: 'macro', text: 'Does the Fed cut its rate at the January 2027 meeting?', by: '2027-01-28', date: 'set', asked_week: '2026-12-11', status: 'open', after: null,
    answers: [{ key: 'cut', label: 'Cuts', moves: 'up', size: 'small' }, { key: 'hold', label: 'Holds', moves: 'none', size: 'none' }] }

test('readCheck: what the answer points at that does not exist is dropped; a group keeps only codes the house scores', () => {
    const cands = [{ id: 'q1', text: 'x' }], known = new Set(['40101010', 'S_40'])
    assert.equal(readCheck({ verdict: 'same', match: 1 }, cands, known).match.id, 'q1')
    assert.equal(readCheck({ verdict: 'same', match: 5 }, cands, known).verdict, 'new')
    assert.equal(readCheck({ verdict: 'company', company: ' qubt ' }, cands, known).company, 'QUBT')
    assert.equal(readCheck({ verdict: 'company', company: '' }, cands, known).verdict, 'new')
    const g = readCheck({ verdict: 'group', group: 'Banks', group_code: 'NOPE', related: ['S_40', 'X', 'S_40'] }, cands, known)
    assert.deepEqual(g.group, { name: 'Banks', code: null, related: ['S_40'] })
    assert.equal(readCheck({ verdict: 'weird' }, cands, known).verdict, 'new')
})

test('rankCandidates / candidateOf: the question\'s own words first, a follow-up after one that stands alone, its odds and its entity named', () => {
    const names = new Map(ENTITIES.map(e => [e.code, e.name]))
    const odds = new Map([['q1', { p: { cut: 0.4, hold: 0.6 } }]])
    const c = candidateOf(FED, { names, odds, byId: new Map([['q1', FED]]) })
    assert.deepEqual([c.entity_name, c.answers[0].p, c.date], ['The US economy', 0.4, 'set'])
    const other = { ...c, id: 'q2', text: 'Does OPEC cut output?', entity_name: 'The world' }
    assert.deepEqual(rankCandidates('will the fed cut rates in january', [other, c]).map(x => x.id), ['q1', 'q2'])
})

test('entityOf: a code, a company by its ticker in any case; unknown → null', () => {
    const byCode = new Map([...ENTITIES, { code: 'C_JPM', kind: 'company', name: 'JPMorgan' }].map(e => [e.code, e]))
    assert.equal(entityOf('S_40', byCode).name, 'Financials')
    assert.equal(entityOf('c_jpm', byCode).name, 'JPMorgan')
    assert.equal(entityOf('NOPE', byCode), null)
    const s = frameSchema()
    assert.ok(!('after' in s.properties.question.properties) && !s.properties.question.required.includes('because'))
})

const score = (win, lose, call = null) => ({ near: { win: [win], lose: [lose], call }, far: { win: [win], lose: [lose], call } })

test('previewMoves / buildSummary: a changed call or a side moved 5 points is named, the biggest first; nothing changed says so', () => {
    const names = new Map(ENTITIES.map(e => [e.code, e.name]))
    const before = new Map([['S_40', score(0.5, 0.3)], ['40101010', score(0.55, 0.1)]])
    const after = new Map([['S_40', score(0.52, 0.3)], ['40101010', score(0.66, 0.1, { side: 'up', size: 'small' })]])
    const moves = previewMoves(before, after, names)
    assert.deepEqual(moves.map(m => [m.code, m.window]), [['40101010', 'near'], ['40101010', 'far']])
    const t = buildSummary({ ...FED, answers: FED.answers }, 'The US economy', { p: { cut: 0.4, hold: 0.6 } }, moves)
    assert.match(t, /on The US economy, decided on 2027-01-28/)
    assert.match(t, /- Cuts: 40% — moves The US economy up \(small\)\n- Holds: 60% — as today/)
    assert.match(t, /- Diversified Banks, near term \(swing\): no call → UP small \(up 55% → 66%, down 10% → 10%\)/)
    assert.match(buildSummary(FED, 'X', null, []), /It changes no call in the forecast/)
})

/** A network in memory: the records the module reads, and what it saves. */
function network({ open = [FED], odds = [], saved = [] } = {}) {
    const records = { entity: ENTITIES, question: open, odds, influence: [], state: [{ entity: 'macro', week: '2026-12-11', now: { happening: [], decides: [], undecided: [] } }] }
    return {
        saved,
        read: async (record, filter = {}) => (records[record] ?? []).filter(r => Object.entries(filter).every(([k, v]) => (v === null ? r[k] == null : typeof v === 'object' ? true : r[k] === v))),
        save: async (record, rows, meta) => { saved.push({ record, rows, why: meta?.why }) },
    }
}

test('checkUserQuestion: the candidates and the groups go to ONE call; its answer read', async () => {
    const net = network(), seen = []
    _setIO({ read: net.read, call: async (a) => { seen.push(a.user); return { data: { verdict: 'same', match: 1, differs: '', company: null, group: null, group_code: null, related: [], reason: 'r' } } } })
    const r = await checkUserQuestion('Will the Fed cut rates in January?')
    assert.deepEqual([r.ok, r.verdict, r.match.id, r.as_of], [true, 'same', 'q1', '2026-12-11'])
    assert.match(seen[0], /THE GROUPS THE HOUSE SCORES \(2[^]*S_40 Financials[^]*1\. Does the Fed cut its rate at the January 2027 meeting\? \(decided on 2027-01-28\) \[asked at The US economy\] — Cuts \/ Holds/)
    assert.deepEqual(await checkUserQuestion('short'), { ok: false, reason: 'no question' })
})

const FRAMED = { entity: 'S_40', refused: null, question: { text: 'Do US bank capital rules ease by June 30, 2027?', driver: 'capital rules', today: 'Basel endgame proposed', by: '2027-06-30', date: 'assessed', asks: 'event',
    timing: false, decided_by: 'the final rule', one_sided: '', why: 'w', as_today: 'no',
    answers: [{ key: 'ease', label: 'Eased', moves: 'up', size: 'medium', starts: 'now', lasts: 'years', then: '' }, { key: 'no', label: 'Unchanged', moves: 'none', size: 'none', starts: null, lasts: null, then: '' },
        { key: 'tight', label: 'Tightened', moves: 'down', size: 'small', starts: 'now', lasts: 'years', then: '' }] } }

test('buildUserQuestion: framed and held to the rules (asked again once), priced and mapped alone, previewed; nothing saved', async () => {
    const net = network(), calls = [], priced = [], mapped = []
    let turn = 0
    _setIO({ read: net.read, save: net.save, id: () => 'q_new',
        call: async (a) => { calls.push(a.user); turn++; return { data: turn === 1 ? { ...FRAMED, entity: 'NOPE' } : FRAMED } },
        odds: async (e, week, o) => { priced.push([e.code, week, o.questions.map(q => q.id)]); return { ok: true, odds: [{ question: 'q_new', week, p: { ease: 0.3, no: 0.5, tight: 0.2 }, base_rate: 'b' }], cost_usd: 0.01 } },
        map: async (e, week, o) => { mapped.push([e.code, [...o.only]]); return { ok: true, influences: [{ id: 'i1' }], cost_usd: 0.02 } },
        preview: async (week, extra) => new Map([['S_40', extra.questions ? score(0.7, 0.1, { side: 'up', size: 'small' }) : score(0.5, 0.2)]]) })
    const r = await buildUserQuestion({ question: 'Will bank capital rules ease next year?' })
    assert.equal(r.ok, true, r.reason)
    assert.match(calls[1], /YOUR LAST ANSWER BROKE THESE RULES[^]*"NOPE" is no entity/)
    assert.deepEqual(priced, [['S_40', '2026-12-11', ['q_new']]])
    assert.deepEqual(mapped, [['S_40', ['q_new']]])
    assert.deepEqual([r.draft.kind, r.draft.entity, r.draft.question.asked_week, r.draft.question.by_writer, r.draft.question.event], ['question', 'S_40', '2026-12-11', 'user', 'q_new'])
    assert.match(r.summary, /Financials, near term \(swing\): no call → UP small/)
    assert.equal(net.saved.length, 0)
    // The rules refuse what the asking step refuses: "does a sector rise" is the network's own answer.
    _setIO({ call: async () => ({ data: { ...FRAMED, refused: 'it asks whether banks rise' } }) })
    assert.deepEqual(await buildUserQuestion({ question: 'Do banks rise?' }).then(x => [x.ok, x.reason]), [false, 'it asks whether banks rise'])
})

test('saveUserQuestion: the question, its odds and influences saved — every part again on a second Confirm (the store writes only what changed); an entity gone refuses; no draft → nothing', async () => {
    const net = network()
    _setIO({ read: net.read, save: net.save })
    const draft = { kind: 'question', entity: 'S_40', question: { id: 'q_new' }, odds: [{ question: 'q_new' }], influences: [{ id: 'i1' }] }
    assert.deepEqual(await saveUserQuestion(draft), { ok: true, question: 'q_new', entity: 'S_40' })
    assert.deepEqual(net.saved.map(s => s.record), ['question', 'odds', 'influence'])
    const again = network({ open: [{ ...FED, id: 'q_new' }] })
    _setIO({ read: again.read, save: again.save })
    await saveUserQuestion(draft)
    assert.deepEqual(again.saved.map(s => s.record), ['question', 'odds', 'influence'], 'a half-saved Confirm is finished by the next')
    assert.deepEqual(await saveUserQuestion({ ...draft, entity: 'GONE' }), { ok: false, reason: 'head_moved' })
    assert.deepEqual(await saveUserQuestion({ kind: 'answer' }), { ok: false, reason: 'nothing_to_commit' })
})

test('runNewTheme: that theme\'s rows alone recorded, then its week run; touching keeps the rest out', async () => {
    const net = network(), done = []
    _setIO({ read: net.read })
    const r = await runNewTheme('T_x', { refresh: async (o) => done.push(['refresh', o.only, o.apply]), runWeek: async (w, o) => { done.push(['run', w, o.codes]); return { cost_usd: 0.4 } } })
    assert.deepEqual(r, { ok: true, code: 'T_x', week: '2026-12-11', cost_usd: 0.4 })
    assert.deepEqual(done, [['refresh', 'T_x', true], ['run', '2026-12-11', ['T_x']]])
    const rows = [{ code: 'T_x', parents: ['S_45'] }, { code: 'C_A', parents: ['T_x', '45301020'] }, { code: 'S_45', parents: ['macro'] }, { code: '45301020', parents: ['S_45'] }, { code: 'C_Z', parents: ['S_10'] }]
    assert.deepEqual(touching(rows, 'T_x').map(r => r.code), ['T_x', 'C_A', 'S_45', '45301020'])
})

test('runNewTheme on a READER (prod on dev\'s network): nothing is refreshed or run; the theme waits for the next weekly run', async () => {
    const { runNewTheme } = await import('../../services/network/userQuestion.js')
    const calls = []
    const r = await runNewTheme('T_x', { reader: () => true, refresh: async () => calls.push('refresh'), runWeek: async () => calls.push('run') })
    assert.deepEqual([r.ok, r.cost_usd, calls], [false, 0, []])
    assert.match(r.reason, /next weekly run/)
})
