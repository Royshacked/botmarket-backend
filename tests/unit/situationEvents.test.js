import { test } from 'node:test'
import assert from 'node:assert/strict'

import { eventRegister, readEvents, storyQuestions, prometheusWakes, proteusWakes, REPORT_DAYS } from '../../services/situation/events.js'

// The event register (docs/design/state-chain.md §11.2; Roy, 2026-12-06: "every known event is questioned").

const TODAY = '2026-12-06'
const trades = [{ symbol: 'AVGO', id: 't1', questions: ['n_story', 'n_far'] }, { symbol: 'LEN', id: 't2', questions: [] }, { symbol: 'QUBT', id: 't3', questions: [] }]
const nodes = [
    { node_id: 'n_story', question: 'Does the Dec 9 report show custom chips growing faster?', resolve_by: '2026-12-09' },
    { node_id: 'n_far', question: 'By June, does the guide hold?', resolve_by: '2027-06-30' },
    { node_id: 'n_fomc', question: 'How much does the Fed raise rates at the 9 December FOMC?', resolve_by: '2026-12-09' },
    { node_id: 'n_cpi', question: 'What does November CPI, released on 10 December, show?', resolve_by: '2026-12-10' },
    { node_id: 'n_cpi_far', question: 'Is CPI under 3% by June?', resolve_by: '2027-06-30' },
]
const cnodes = [
    { node_id: 'q_eps', question: 'What EPS does QUBT report?', resolve_by: '2027-03-08', earnings: { kind: 'eps', symbol: 'QUBT', report_on: '2027-03-01' } },
    { node_id: 'q_story', question: 'What else does the report show?', resolve_by: '2027-03-08', earnings: { kind: 'story', symbol: 'QUBT' } },
]
const reports = [
    { symbol: 'AVGO', date: '2026-12-09', hour: 'amc', epsEstimate: 1.9 },
    { symbol: 'AVGO', date: '2027-03-10', hour: null },
    { symbol: 'LEN', date: '2026-12-16', hour: null },
    { symbol: 'QUBT', date: '2027-03-01', hour: 'bmo' },
    { symbol: 'ZZZ', date: '2026-12-08', hour: 'amc' },
    { symbol: 'LEN', date: '2027-09-01' },
]
const fed = [
    { date: '2026-12-09', event: 'FOMC Rate Decision', short: 'FOMC', impact: 'high', kind: 'fomc' },
    { date: '2026-12-10', event: 'CPI (Inflation)', short: 'CPI', impact: 'high', kind: 'data' },
    { date: '2026-12-15', event: 'PPI', short: 'PPI', impact: 'medium', kind: 'data' },
    { date: '2026-12-10', event: 'Jobless Claims', short: 'Claims', impact: 'low', kind: 'data' },
    { date: '2027-06-01', event: 'GDP', short: 'GDP', impact: 'high', kind: 'data' },
]

test('a covered name\'s next report: its EPS and story questions, or the gaps with their owners', () => {
    const r = eventRegister({ trades, reports, fed, nodes, cnodes, today: TODAY })
    const avgo = r.company.find(e => e.symbol === 'AVGO')
    assert.equal(avgo.date, '2026-12-09', 'the NEXT report')
    assert.equal(avgo.hour, 'amc')
    assert.deepEqual(avgo.questions, { eps: [], story: ['n_story'] }, 'a question of the name decided on the report\'s days; a far one is not its story')
    assert.deepEqual(avgo.gaps, [{ want: 'eps', owner: 'prometheus' }], 'code writes it, he prices it — his gap')
    assert.deepEqual(r.company.find(e => e.symbol === 'LEN').gaps.map(g => `${g.want}:${g.owner}`), ['eps:source', 'story:prometheus'], 'no consensus: code cannot write it — no wake')
    const qubt = r.company.find(e => e.symbol === 'QUBT')
    assert.deepEqual(qubt.questions, { eps: ['q_eps'], story: ['q_story'] })
    assert.deepEqual(qubt.gaps, [])
    assert.equal(r.company.some(e => e.symbol === 'ZZZ'), false, 'not covered')
    assert.equal(r.counts.reports_without_eps, 2)
    assert.equal(r.counts.reports_without_story, 1)
})

test('the market: a question matched by its words and date; a required one without is a gap; a low one is listed only', () => {
    const r = eventRegister({ trades, reports, fed, nodes, cnodes, today: TODAY })
    const by = (s) => r.market.find(e => e.short === s)
    assert.deepEqual(by('FOMC').questions, ['n_fomc'])
    assert.deepEqual(by('CPI').questions, ['n_cpi'], 'a CPI question for June is not this release\'s')
    assert.equal(by('PPI').gap, true)
    assert.equal(by('Claims').gap, false)
    assert.equal(by('Claims').required, false)
    assert.equal(by('GDP'), undefined, 'past the market window')
    assert.deepEqual(r.gaps.filter(g => g.owner === 'network').map(g => g.short), ['PPI'])
})

test('a split is listed as certain — never a gap', () => {
    const r = eventRegister({ trades, splits: [{ symbol: 'AVGO', date: '2027-01-15', numerator: 10, denominator: 1 }], today: TODAY })
    const s = r.company.find(e => e.kind === 'split')
    assert.equal(s.ratio, '10:1')
    assert.equal(s.certain, true)
    assert.equal(r.gaps.length, 0)
})

test('readEvents: a source that fails is named, never read as "no events"', async () => {
    const coll = (rows) => ({ find: () => ({ toArray: async () => rows }) })
    const db = { collection: (n) => coll(n === 'situation_trades' ? trades : n === 'situation_nodes' ? nodes : cnodes) }
    let asked = null
    const r = await readEvents({
        db: async () => db, now: () => new Date('2026-12-06T15:00:00Z'), network: async () => nodes,
        reports: async (from, to, syms) => { asked = { from, to, syms }; return reports },
        fed: async () => { throw new Error('FRED down') }, splits: async () => [],
    })
    assert.equal(r.sources.fed, 'failed: FRED down')
    assert.equal(r.sources.reports, 'ok')
    assert.deepEqual(asked.syms, ['AVGO', 'LEN', 'QUBT'], 'the covered names only')
    assert.equal(asked.from, TODAY)
    assert.equal(Date.parse(asked.to) - Date.parse(asked.from), REPORT_DAYS * 864e5)
    assert.equal(r.market.length, 0)
    assert.equal(r.company.length, 3)
})

test('storyQuestions: the name\'s live questions on the report\'s days — his part\'s, about it, or named; never its EPS', () => {
    const ns = [
        { node_id: 'a', part: 'pro:LEN', resolve_by: '2026-12-18' },
        { node_id: 'b', about: ['len'], resolve_by: '2026-12-16' },
        { node_id: 'c', about: ['TOL'], resolve_by: '2026-12-16' },
        { node_id: 'd', resolve_by: '2026-12-17' },
        { node_id: 'e', part: 'pro:LEN', resolve_by: '2026-12-30' },
        { node_id: 'f', part: 'pro:LEN', resolve_by: '2026-12-20', earnings: { kind: 'eps', symbol: 'LEN', report_on: '2026-12-16' } },
        { node_id: 'g', part: 'pro:LEN', resolve_by: '2026-12-17', status: 'resolved' },
    ]
    assert.deepEqual(storyQuestions('LEN', '2026-12-16', ns, ['d']), ['a', 'b', 'd'])
})

test('prometheusWakes: his gaps only, one wake a name, in words', () => {
    const r = eventRegister({ trades, reports, fed, nodes, cnodes, today: TODAY })
    const w = prometheusWakes(r)
    assert.deepEqual([...w.keys()], ['AVGO', 'LEN'])
    assert.equal(w.get('AVGO').detail, 'the report on 2026-12-09 (amc): its EPS question is not priced')
    assert.equal(w.get('LEN').detail, 'the report on 2026-12-16: it has no story question', 'no consensus: the EPS gap wakes no one')
    const today = eventRegister({ trades, reports: [{ symbol: 'AVGO', date: TODAY, hour: 'amc', epsEstimate: 1 }], nodes, cnodes, today: TODAY })
    assert.deepEqual(today.company[0].gaps.map(g => `${g.want}:${g.owner}`), ['eps:none'], 'a report today: too late to price (its story is asked — n_story)')
})

test('review 2026-12-07: the register reads what the hand-in check reads — a scenario resting on a story question; last quarter\'s EPS is no answer; the wake names its report', () => {
    const t = [{ symbol: 'LEN', id: 't2', questions: [], horizons: [{ scenarios: [{ answers: [{ node_id: 'n_len' }] }] }] }]
    const ns = [{ node_id: 'n_len', question: 'Do December orders hold?', resolve_by: '2026-12-18' }]
    const old = { node_id: 'q_old', question: 'What EPS did LEN report?', resolve_by: '2026-09-25', earnings: { kind: 'eps', symbol: 'LEN', report_on: '2026-09-18' } }
    const r = eventRegister({ trades: t, reports: [{ symbol: 'LEN', date: '2026-12-16', epsEstimate: 2.1 }], nodes: ns, cnodes: [old], today: TODAY })
    assert.deepEqual(r.company[0].questions, { eps: [], story: ['n_len'] })
    assert.deepEqual(r.gaps.map(g => g.want), ['eps'])
    assert.equal(prometheusWakes(r).get('LEN').report_on, '2026-12-16')
})

// ─── one-source step 4: the company's own events (his trade's) and Proteus's reactions (one-source.md §3) ───
test("the company's events: listed with their question; one gone is Prometheus's gap, one answered is over", () => {
    const trade = { symbol: 'ACME', id: 't', events: [
        { what: 'the FDA decision', kind: 'fda', on: '2027-01-15', question: 'n_fda' },
        { what: 'the deal closes', kind: 'deal', by: '2027-06-30', question: 'n_gone' },
        { what: 'a contract', kind: 'contract', by: '2027-02-01', question: 'n_done' },
        { what: 'last month', kind: 'vote', on: '2026-11-01', question: 'n_fda' },
    ] }
    const cnodes = [{ node_id: 'n_fda', status: 'live' }, { node_id: 'n_done', status: 'resolved' }]
    const r = eventRegister({ trades: [trade], cnodes, today: TODAY })
    const ev = r.company.filter(e => e.kind === 'event')
    assert.deepEqual(ev.map(e => [e.what, e.date, e.dated, e.questions.event]), [['the FDA decision', '2027-01-15', true, ['n_fda']], ['the deal closes', '2027-06-30', false, []]])
    assert.deepEqual(r.gaps.map(g => [g.what, g.want, g.owner]), [['the deal closes', 'question', 'prometheus']])
    assert.equal(r.counts.events_without_question, 1)
    assert.match(prometheusWakes(r).get('ACME').detail, /the deal closes \(by 2027-06-30\): its question is gone/)
})

test("Proteus's reactions: each event within his BUY / SELL horizons, its question live, needs his — the report's off its EPS", () => {
    const trade = { symbol: 'ACME', id: 't', horizons: [{ ends_on: '2027-03-31', verdict: 'buy' }, { ends_on: '2027-12-31', verdict: 'hold' }], events: [
        { what: 'the FDA decision', kind: 'fda', on: '2027-01-15', question: 'n_fda' },
        { what: 'a vote', kind: 'vote', on: '2027-06-01', question: 'n_vote' },
    ] }
    const cnodes = [{ node_id: 'n_fda', status: 'live' }, { node_id: 'n_vote', status: 'live' },
        { node_id: 'n_eps', status: 'live', earnings: { kind: 'eps', symbol: 'ACME', report_on: '2027-01-20' } }]
    const reports = [{ symbol: 'ACME', date: '2027-01-20', hour: 'amc', epsEstimate: 1 }]
    const r = eventRegister({ trades: [trade], reports, cnodes, today: TODAY })
    assert.deepEqual(r.gaps.filter(g => g.owner === 'proteus').map(g => [g.kind, g.question]), [['report', 'n_eps'], ['event', 'n_fda']], 'the vote is past his BUY horizon')
    assert.match(proteusWakes(r).get('ACME').detail, /no reaction of yours on: the FDA decision \(on 2027-01-15\); the report \(on 2027-01-20\)/)
    const mine = [{ node_id: 'p1', status: 'live', part: 'pro:ACME', proteus: { kind: 'reaction', event: 'n_fda', on: '2027-01-18' } },
        { node_id: 'p2', status: 'live', part: 'pro:ACME', proteus: { kind: 'reaction', report: true, on: '2027-01-21' } }]
    const done = eventRegister({ trades: [trade], reports, cnodes, mine, today: TODAY })
    assert.equal(done.gaps.filter(g => g.owner === 'proteus').length, 0, 'his reactions, by event (and a report reaction from before the event field)')
    assert.equal(proteusWakes(done).size, 0)
    const hold = eventRegister({ trades: [{ ...trade, horizons: [{ ends_on: '2027-03-31', verdict: 'hold' }] }], reports, cnodes, today: TODAY })
    assert.equal(hold.gaps.filter(g => g.owner === 'proteus').length, 0, 'no BUY / SELL: no setups, nothing of his')
})
