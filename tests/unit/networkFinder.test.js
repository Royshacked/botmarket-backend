import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readPossibilities, possibilityId, entityLines, findWeek, donePossibilities, AREAS, FOCUSES, _setDeps } from '../../services/network/finder.js'
import { RECORDS } from '../../services/network/records.js'

const RESULTS = [{ url: 'https://news.example.com/openai-ipo' }, { url: 'https://news.example.com/blockade' }]
const CODES = new Set(['T_ai_software', 'C_MSFT', 'S_45', 'world'])
const ANSWER = `Here they are.
POSSIBILITY | OpenAI initial public offering
WHAT | OpenAI may list its shares, reported for late 2027.
DATE | assessed
EVIDENCE | 2026-12-01 | https://news.example.com/openai-ipo | Example | OpenAI hired banks for a listing.
EVIDENCE | 2026-12-02 | https://made.up/url | Example | Not a search result.
TOUCHES | T_ai_software | A listed rival would reprice the group.
TOUCHES | C_MSFT | Its stake would be priced.
TOUCHES | C_NOPE | Not in the network.
POSSIBILITY | A vote on chip export rules
WHAT | Congress votes on the chip export bill.
DATE | set | 2027-02-10
EVIDENCE | 2026-11-30 | https://news.example.com/blockade | Example | The bill passed committee.
TOUCHES | S_45 | Chip sales abroad.`

test('the finder\'s answer (Roy, 2026-12-14): possibilities with a set or assessed date, evidence from the searches only, touches of the network only', () => {
    const [ipo, vote] = readPossibilities(ANSWER, RESULTS, '2026-08-01', '2026-12-14', CODES)
    assert.equal(ipo.name, 'OpenAI initial public offering')
    assert.deepEqual([ipo.date, ipo.on], ['assessed', null])
    assert.equal(ipo.evidence.length, 1, 'a URL the searches did not return is thrown away')
    assert.deepEqual(ipo.touches.map(t => t.entity), ['T_ai_software', 'C_MSFT'])
    assert.ok(ipo.refused.some(r => /C_NOPE/.test(r)) && ipo.refused.some(r => /1 not from the searches/.test(r)))
    assert.deepEqual([vote.date, vote.on], ['set', '2027-02-10'])
    assert.equal(possibilityId('OpenAI initial public offering'), 'p_openai_initial_public_offering')
    const set = readPossibilities('POSSIBILITY | X\nDATE | set | 2026-12-01\nTOUCHES | S_45 | y', [], '2026-08-01', '2026-12-14', CODES)[0]
    assert.equal(set.date, 'assessed', 'a "set" day already past is not a set date')
})

test('the possibility record: a set date has its day, an assessed one none; it moves an entity; evidence is dated', () => {
    const p = { id: 'p_x', name: 'X', what: 'y', date: 'assessed', on: null, touches: [{ entity: 'S_45', why: 'z' }], evidence: [{ date: '2026-12-01', url: 'u', text: 't' }], found_week: '2026-12-14', status: 'open' }
    assert.equal(RECORDS.possibility.check(p), null)
    assert.match(RECORDS.possibility.check({ ...p, date: 'set' }), /date/)
    assert.match(RECORDS.possibility.check({ ...p, touches: [] }), /moves no entity/)
})

test('findWeek: every area in turn; possibilities saved once, never twice; a failing area is a gap and the others go on', async () => {
    const saved = []
    const ents = [{ code: 'S_45', kind: 'sector', name: 'IT' }, { code: 'C_MSFT', kind: 'company', name: 'Microsoft' }, { code: 'T_ai_software', kind: 'theme', name: 'AI software' }, { code: 'world', kind: 'world', name: 'The world' }]
    let user = '', calls = 0
    _setDeps({ read: async (r) => (r === 'entity' ? ents : r === 'possibility' ? [{ id: 'p_a_vote_on_chip_export_rules', name: 'A vote on chip export rules', status: 'open' }] : []),
        save: async (r, rows) => saved.push(...rows), payer: async () => null, system: () => 'S',
        call: async (a) => { user = a.user; calls++; return { text: ANSWER, results: RESULTS } },
        findThemes: async () => { throw new Error('search down') }, liveFound: async () => ({ live: [], held: [] }) })
    const r = await findWeek('2026-12-14')
    assert.match(r.areas.themes.gaps[0], /themes failed: search down/)
    assert.deepEqual(saved.map(p => p.id), ['p_openai_initial_public_offering'], 'the vote is on the list already; found once across the passes')
    assert.equal(calls, FOCUSES.length, 'one search pass a focus')
    assert.match(user, /ALREADY ON THE LIST.*OpenAI initial public offering/, 'a later pass is shown what an earlier one found')
    assert.ok(r.areas.possibilities.gaps.some(g => /already on the list/.test(g)))
    assert.match(user, /ALREADY ON THE LIST.*A vote on chip export rules/)
    assert.match(user, /C_MSFT \| company \| Microsoft/)
    assert.deepEqual(Object.keys(AREAS), ['themes', 'possibilities'])
    // Since 2026-12-14 an index asks its own index events (a big listing joining it): a possibility may name it.
    assert.equal(entityLines([{ code: 'M_SPY', kind: 'index', name: 'S&P' }]).length, 1)
})

test('donePossibilities: closed when its asker rules it out, or its question is answered or dropped; the latest accounting counts', () => {
    const P = (id) => ({ id, name: id, what: 'w', date: 'assessed', on: null, touches: [{ entity: 'S_45', why: 'y' }], evidence: [], found_week: '2026-12-11', status: 'open' })
    const states = [
        { entity: 'S_45', week: '2026-12-11', asked: { possibilities: [{ possibility: 'p_a', answer: 'none', why: 'too small' }] } },
        { entity: 'S_45', week: '2026-12-18', asked: { possibilities: [{ possibility: 'p_a', answer: 'new', question: 'q1' }, { possibility: 'p_b', answer: 'existing', question: 'q2' }, { possibility: 'p_c', answer: 'none', why: 'not this sector' }] } },
    ]
    const questions = [{ id: 'q1', status: 'open' }, { id: 'q2', status: 'answered' }]
    const done = donePossibilities([P('p_a'), P('p_b'), P('p_c'), P('p_d'), { ...P('p_e'), status: 'closed' }], states, questions, '2026-12-25')
    assert.deepEqual(done.map(p => [p.id, p.closed.why]), [['p_b', 'its question is answered'], ['p_c', 'S_45: it would not move its value (not this sector)']],
        'p_a is asked again later (open question), p_d never accounted, p_e already closed')
    assert.ok(done.every(p => p.status === 'closed' && p.closed.week === '2026-12-25' && RECORDS.possibility.check(p) === null))
})
