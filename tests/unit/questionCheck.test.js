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

test('ask_forecast (the new network, 2026-12-13): the house\'s answer from a match, a near one with what differs, a company\'s page, a group\'s, or plainly not tracked', async () => {
    const { matchText: newMatch } = await import('../../services/network/userQuestion.js')
    const m = { text: 'Does the Fed cut at the January 2027 meeting?', by: '2027-01-28', date: 'set', entity_name: 'The economy', after: null,
        answers: [{ label: 'Cuts', p: 0.4, moves: 'up', size: 'small' }, { label: 'Holds', p: 0.6, moves: 'none', size: 'none' }] }
    assert.equal(newMatch(m), 'Does the Fed cut at the January 2027 meeting? — decided on 2027-01-28 (asked at The economy)\n  • Cuts: 40% → moves The economy up (small)\n  • Holds: 60%')
    const base = { ok: true, as_of: '2026-12-11', match: m, differs: '', reason: 'r' }
    assert.match(askText({ ...base, verdict: 'same' }, { match: 'M' }), /^THE HOUSE'S FORECAST \(the network of 2026-12-11\)[\s\S]*The house tracks this:\nM/)
    assert.match(askText({ ...base, verdict: 'close', differs: 'January, not June' }, { match: 'M' }), /a NEAR question — January, not June:\nM/)
    assert.match(askText({ ...base, verdict: 'new', match: null }), /does not track this question yet[\s\S]*never guess the odds/)
    assert.match(askText({ ...base, verdict: 'not_a_question' }), /never whether to buy or sell/)
    assert.match(askText({ ok: false, reason: 'down' }), /Could not check the question[\s\S]*\(down\)/)
    const uq = (c) => async () => ({ checkUserQuestion: async () => c, matchText: () => 'M' })
    const net = async () => ({ networkReads: { entity: async (code) => (code === 'C_QUBT' ? 'QUBT (company) page' : null) } })
    assert.equal(await makeForecastHandlers({ uq: uq({ ...base, verdict: 'company', company: 'QUBT', match: null }), net }).ask_forecast({ question: 'Is QUBT good?' }), 'QUBT (company) page')
    assert.match(await makeForecastHandlers({ uq: uq({ ...base, verdict: 'company', company: 'ZZZ', match: null }), net }).ask_forecast({ question: 'Is ZZZ good?' }), /does not follow ZZZ yet\. OFFER our analysis department/)
    assert.match(await makeForecastHandlers({ uq: uq({ ...base, verdict: 'same' }), net }).ask_forecast({ question: 'Does the Fed cut in January?' }), /The house tracks this:\nM/)
    assert.match(await makeForecastHandlers({}).ask_forecast({}), /Pass `question`/)
})

test('ask_forecast on a group the house does not follow: OFFERED (start_analysis on a yes), never added from Axl\'s turn (axl-analysis-offer.md §3, 2026-12-07)', async () => {
    let added = 0
    const h = makeForecastHandlers({ uq: async () => ({ checkUserQuestion: async () => ({ ok: true, as_of: 'w', verdict: 'group', group: { name: 'Cyber security', code: null, related: [] }, match: null }) }),
        net: async () => ({ groupRead: async (g, o) => { if (o.addTheme) added++; return { text: `${g.name} is not a group the house follows.` } } }), addTheme: async () => { added++ } })
    const t = await h.ask_forecast({ question: 'how is cyber security?' })
    assert.match(t, /NOT FOLLOWED AS A THEME[\s\S]*start_analysis with theme "Cyber security" on the user's yes/)
    assert.equal(added, 0)
})

test('the check: a GROUP — its name, the row that IS it (a code the house scores only), the nearest rows; nothing to read is new; the groups are in the prompt', async () => {
    const seen = []
    const call = (data) => async (a) => { seen.push(a.user); return { data } }
    const base = { verdict: 'group', match: null, differs: '', company: null, reason: 'a group' }
    const tracked = await checkQuestion('How will banks do next year?', deps(null, { call: call({ ...base, group: 'Banks', group_code: '40101010', related: ['60101010', 'NOPE', '40101010'] }) }))
    assert.deepEqual(tracked.group, { name: 'Banks', code: '40101010', related: ['60101010'] })
    assert.match(seen[0], /THE GROUPS THE HOUSE SCORES \(2: code, name\):\n40101010 Diversified Banks\n60101010 Mortgage REITs/)
    const untracked = await checkQuestion('Will nuclear power companies be interesting over time?', deps(null, { call: call({ ...base, group: 'Nuclear power', group_code: 'T_nuclear', related: ['60101010'] }) }))
    assert.deepEqual(untracked.group, { name: 'Nuclear power', code: null, related: ['60101010'] })
    const nothing = await checkQuestion('Will something be interesting?', deps(null, { call: call({ ...base, group: '', group_code: null, related: [] }) }))
    assert.deepEqual([nothing.verdict, nothing.group], ['new', null])
    assert.ok(VERDICTS.includes('group'))
})


test('a group text: IN SHORT first in plain words, then the detail; a theme just added and scored leads with its own read; tracked only when the read holds its own row; Axl says the real state before "being added"', async () => {
    const { groupText, houseGroupText, windowWords, inShort } = await import('../../services/tools/forecast.tools.js')
    const ipp = { code: '55105010', name: 'Independent Power Producers', near: { p_win: 0.76, p_lose: 0.14, call: 'win' }, far: { p_win: 0.16, p_lose: 0.31, call: null },
        tail: { near: { up: 0.54, down: 0.04 }, far: null }, flags: [{ kind: 'move', line: 'Power demand from data centres.' }] }
    assert.equal(windowWords(ipp.near, ipp.tail.near), 'favourable (called, 76%), with a 54% chance of a large rise')
    assert.equal(windowWords(ipp.far, null), 'leaning unfavourable')
    assert.equal(windowWords({ p_win: 0.3, p_lose: 0.25, call: null }, null), 'no clear view')
    assert.equal(inShort([]), null)
    const t = groupText({ name: 'Nuclear power', tracked: false, read: { as_of: '2026-11-30', rows: [ipp] }, added: { ok: true, live: false, reasons: ['the search found too little dated evidence that it is a real group now'] } })
    assert.match(t, /IN SHORT:\n- Independent Power Producers: the next 6 months favourable \(called, 76%\), with a 54% chance of a large rise; 6–24 months out leaning unfavourable\.\n\nIN DETAIL:\nThe house does not read Nuclear power as a group of its own yet\. Where its companies sit, it reads:\n- Independent Power Producers: next 6 months called to win, 76%, large fall 4%, large rise 54%; 6–24 months no call — up 16%, down 31%\.\n {2}Power demand from data centres\./)
    assert.match(t, /Nuclear power is proposed as a theme but not added: the search found too little/)
    // houseGroupRead on the NEW network since 2026-12-13 (network/story.groupRead): its own page, or the nearest groups'.
    const { groupRead } = await import('../../services/network/story.js')
    const near = { from: '2026-12-12', to: '2027-06-12', p_win: 0.6, p_lose: 0.2, call: { side: 'up', size: 'small' } }
    const pages = { T_nuclear_power: { code: 'T_nuclear_power', name: 'Nuclear power', kind: 'theme', week: 'w', near, far: null, parents: [] },
        55105010: { code: '55105010', name: 'Independent Power Producers', kind: 'industry', week: 'w', near, far: null, parents: [] } }
    let unscored = false
    const adds = []
    const d = { net: async () => ({ groupRead: (g, o) => groupRead(g, o, { page: async (c) => (unscored && c === 'T_nuclear_power' ? { ...pages[c], week: null, near: null } : pages[c] ?? null) }) }),
        addTheme: async (o) => { adds.push(o); return { ok: true, live: true, theme: { code: 'T_nuclear_power' } } } }
    const now = await houseGroupText({ group: { name: 'Nuclear power', code: null, related: ['55105010'] } }, { question: 'Q?', propose: true }, d)
    assert.deepEqual(adds, [{ name: 'Nuclear power', question: 'Q?' }])
    assert.match(now, /Nuclear power \(theme\)[\s\S]*Near \(swing, 2026-12-12 to 2027-06-12\): called UP small/)
    unscored = true
    const notYet = await houseGroupText({ group: { name: 'Old', code: 'T_nuclear_power', related: ['55105010'] } }, {}, d)
    assert.match(notYet, /Old: followed by the house, but not read yet[\s\S]*- Independent Power Producers \(industry\): near called UP small/)
    assert.equal(adds.length, 1, 'only the mode\'s own (propose: true) adds')
    const none = await houseGroupText({ group: { name: 'Shipping', code: null, related: [] } }, {}, d)
    assert.match(none, /Shipping is not a group the house follows/)
    assert.equal(askText({ ok: true, verdict: 'group', group: { name: 'Banks', code: '40101010' } }, { group: 'TEXT' }), 'THE HOUSE\'S FORECAST (the network of undefined) — a forecast in test, untested; not advice.\nTEXT')
    assert.match(askText({ ok: true, verdict: 'refused', reason: 'r' }), /It forecasts what could happen and what it would move/)
})

