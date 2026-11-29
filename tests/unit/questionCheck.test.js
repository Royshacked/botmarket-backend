// DOES THE HOUSE ALREADY TRACK IT? (services/situation/questionCheck.js; forecast-questions.md §2, Roy 2026-11-29) and
// Axl's ask_forecast (services/tools/forecast.tools.js): the live questions as candidates, ranked by words; one judge
// call; the answer from a match, a near one, a company's read — or "the house does not track it".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveQuestions, rankCandidates, checkQuestion, checkPrompt, matchText, checkSchema, VERDICTS } from '../../services/situation/questionCheck.js'
import { askText, makeForecastHandlers } from '../../services/tools/forecast.tools.js'

const opt = (label, p, effects = []) => ({ key: label.toLowerCase(), label, p, effects })
const RUN = {
    run: { run_id: 'r1', as_of: '2026-11-28' },
    industries: [{ code: '40101010', name: 'Diversified Banks' }, { code: '60101010', name: 'Mortgage REITs' }],
    nodes: [
        { node_id: 'n1', status: 'live', kind: 'open', question: 'Does the Fed hike again at the January 2027 meeting?', resolve_by: '2027-01-28', reasoning: 'Core PCE at a three-year high.',
            options: [opt('Hikes', 0.4, [{ code: '40101010', direction: 'up' }, { code: '60101010', direction: 'down' }]), opt('Holds', 0.6)] },
        { node_id: 'n2', status: 'live', kind: 'open', question: 'Does OPEC+ cut output targets for 2027?', options: [opt('Cuts', 0.3), opt('No cut', 0.7)] },
        { node_id: 'n3', status: 'resolved', kind: 'open', question: 'Does the Fed hike in December?', options: [opt('Hikes', 1)] },
        { node_id: 'n4', status: 'live', kind: 'outside', question: 'An outside event', options: [] },
    ],
}
const CNODES = [{ node_id: 'c1', part: 'co:QUBT', part_name: 'QUBT (Quantum Computing Inc.)', status: 'live', question: 'Does QUBT report Q4 revenue above last year?', options: [opt('Above', 0.66), opt('At or below', 0.34)] }]

test('liveQuestions: live OPEN questions of the run and of the parts — answers with odds and what each moves, by name', () => {
    const qs = liveQuestions(RUN, CNODES, new Map(RUN.industries.map(r => [r.code, r.name])))
    assert.deepEqual(qs.map(q => q.ref), ['n:n1', 'n:n2', 'c:c1'])
    assert.deepEqual(qs[0].options[0].moves, ['Diversified Banks ↑', 'Mortgage REITs ↓'])
    assert.equal(qs[2].part, 'QUBT (Quantum Computing Inc.)')
})

test('rankCandidates: the nearest by the share of the user\'s words; the network\'s order on ties; no words → the first k', () => {
    const qs = liveQuestions(RUN, CNODES)
    assert.equal(rankCandidates('Will the Fed hike in January?', qs, 1)[0].ref, 'n:n1')
    assert.equal(rankCandidates('What does OPEC+ do with output?', qs, 1)[0].ref, 'n:n2')
    assert.equal(rankCandidates('QUBT revenue', qs, 1)[0].ref, 'c:c1')
    assert.deepEqual(rankCandidates('?!', qs, 2).map(q => q.ref), ['n:n1', 'n:n2'])
    assert.match(checkPrompt('Will the Fed hike?', qs.slice(0, 1)), /^THE USER'S QUESTION: Will the Fed hike\?[\s\S]*1\. Does the Fed hike again at the January 2027 meeting\? \(decided by 2027-01-28\) — Hikes \/ Holds$/)
    assert.deepEqual(checkSchema().properties.verdict.enum, [...VERDICTS])
})

const deps = (data, over = {}) => ({ latest: async () => ({ run_id: 'r1', as_of: '2026-11-28' }), read: async () => RUN, cnodes: async () => CNODES,
    call: async () => ({ data }), payer: async () => null, record: async () => {}, ...over })

test('a FOLLOW-UP carries the branch it hangs on (never plain odds); an industry its answers move finds it', () => {
    const run = { ...RUN, nodes: [...RUN.nodes, { node_id: 'n5', status: 'live', kind: 'open', question: 'Do mortgage rates top 7.5% by March?', given: { node_id: 'n1', option: 'hikes' },
        options: [opt('Above', 0.55, [{ code: '60101010', direction: 'down' }]), opt('Below', 0.45)] }] }
    const qs = liveQuestions(run, [], new Map(RUN.industries.map(r => [r.code, r.name])))
    const f = qs.find(q => q.ref === 'n:n5')
    assert.deepEqual(f.given, { question: 'Does the Fed hike again at the January 2027 meeting?', answer: 'Hikes' })
    assert.match(matchText(f), /ONLY IF "Does the Fed hike again at the January 2027 meeting\?" → Hikes: these odds hold on that branch alone/)
    assert.match(checkPrompt('x', [f]), /1\. \[only if "Does the Fed hike again/)
    assert.equal(qs.find(q => q.ref === 'n:n1').given, null)
    // An industry the answers move finds a question worded without it: "banks" is in no question, only in n1's moves.
    assert.equal(rankCandidates('What happens to banks?', qs, 1)[0].ref, 'n:n1')
    assert.equal(rankCandidates('Where do mortgage rates go?', qs, 1)[0].ref, 'n:n5')
})

test('checkQuestion: same / close point at a candidate (no candidate → new); company carries a clean ticker; never throws', async () => {
    const same = await checkQuestion('Will the Fed hike in January?', deps({ verdict: 'same', match: 1, differs: '', company: null, reason: 'same event' }))
    assert.deepEqual([same.ok, same.verdict, same.match.ref, same.as_of], [true, 'same', 'n:n1', '2026-11-28'])
    const close = await checkQuestion('Will the Fed hike by June?', deps({ verdict: 'close', match: 1, differs: 'January, not June', company: null, reason: 'x' }))
    assert.deepEqual([close.verdict, close.differs], ['close', 'January, not June'])
    assert.equal((await checkQuestion('Will the Fed hike by June?', deps({ verdict: 'same', match: 99, differs: '', company: null, reason: 'x' }))).verdict, 'new')
    const co = await checkQuestion('Is QUBT good for investment?', deps({ verdict: 'company', match: null, differs: '', company: ' qubt ', reason: 'one company' }))
    assert.deepEqual([co.verdict, co.company, co.match], ['company', 'QUBT', null])
    assert.equal((await checkQuestion('Is it good for investment?', deps({ verdict: 'company', match: null, differs: '', company: '', reason: 'x' }))).verdict, 'new')
    assert.equal((await checkQuestion('hi', deps({}))).reason, 'no question')
    assert.equal((await checkQuestion('Will the Fed hike in January?', deps({}, { latest: async () => null }))).reason, 'the house has no forecast yet')
    assert.equal((await checkQuestion('Will the Fed hike in January?', deps({}, { call: async () => { throw new Error('api') } }))).ok, false)
})

test('ask_forecast: the house\'s answer from a match, a near one with what differs, a company\'s read, or plainly not tracked', async () => {
    const m = liveQuestions(RUN, [], new Map(RUN.industries.map(r => [r.code, r.name])))[0]
    assert.match(matchText(m), /Does the Fed hike again at the January 2027 meeting\? — decided by 2027-01-28\n {2}• Hikes: 40% → moves Diversified Banks ↑, Mortgage REITs ↓\n {2}• Holds: 60%\n {2}why: Core PCE/)
    const base = { ok: true, as_of: '2026-11-28', match: m, differs: '', reason: 'r' }
    assert.match(askText({ ...base, verdict: 'same' }), /^THE HOUSE'S FORECAST \(as of 2026-11-28\)[\s\S]*The house tracks this:/)
    assert.match(askText({ ...base, verdict: 'close', differs: 'January, not June' }), /a NEAR question — January, not June:/)
    assert.match(askText({ ...base, verdict: 'new', match: null }), /does not track this question yet[\s\S]*never guess the odds/)
    assert.match(askText({ ...base, verdict: 'not_a_question' }), /never whether to buy or sell/)
    assert.match(askText({ ok: false, reason: 'down' }), /Could not check the question[\s\S]*\(down\)/)
    const h = makeForecastHandlers({ check: async () => ({ ...base, verdict: 'company', company: 'QUBT', match: null }), lists: async () => ({ swing: [], long_term: [] }),
        company: async (s) => ({ symbol: s, run: { as_of: '2026-11-28' }, lead: { near: { on: 'company', call: 'win', p: 0.7 }, far: null }, paths: { on: 'company', near: [], far: [] } }) })
    assert.match(await h.ask_forecast({ question: 'Is QUBT good for investment?' }), /^QUBT — the house's forecast as of 2026-11-28[\s\S]*called to WIN \(70%\) — on the company itself/)
    assert.match(await h.ask_forecast({}), /Pass `question`/)
})
