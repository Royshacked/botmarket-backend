import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkQuestion, questionBook, commitQuestions, recordOf, MAX_PER_RUN } from '../../services/prometheus/questions.js'
import { itemHeadings, passages, readText, foundText, valuationText, makeRunHandlers, RUN_TOOL_SPECS } from '../../services/prometheus/tools.js'
import { RECORDS } from '../../services/network/records.js'

// His tools and his questions (prometheus-company-layer.md §2, §3; step 4).

const TODAY = '2026-12-04'
const BASE = { price: 100, fwd: { pe: 5, ev_sales: 10e9, ev_ebitda: 2e9 }, fwd_label: 'next 12 months', shares: 1e9, net_debt: 2e9 }
const SIGMA = { swing: 0.1 }
// The network's questions in its node shape (network/company.js): each answer's chance already through what it hangs under.
const node = (id, options, over = {}) => ({ node_id: id, question: `Does ${id} happen by 2027?`, status: 'live', resolve_by: '2027-06-01', given: null, options, ...over })
const opt = (key, p, over = {}) => ({ key, label: `${key} label`, p, moves: 'none', size: 'none', ...over })
const NODES = [
    node('n_fed', [opt('cut', 0.6), opt('hold', 0.4)]),
    node('n_tariff', [opt('yes', 0.3), opt('no', 0.3)], { given: { node_id: 'n_fed', option: 'cut' } }),
    node('n_old', [opt('a', 0.5), opt('b', 0.5)], { status: 'resolved' }),
]
const q = (over = {}) => ({
    question: 'Does the FDA approve Acme\'s lead drug by 2027-06-30?', decided_by: '2027-06-30', source: 'the FDA\'s letter', asks: 'event', as_today: 'rejected',
    why: 'the drug is half the value', options: [
        { key: 'approved', label: 'approved', p: 0.65, moves: 'up', size: 'large', starts: 'now', lasts: 'years', watch: 'an advisory committee vote for' },
        { key: 'rejected', label: 'a complete response letter', p: 0.35, moves: 'none' }], ...over,
})
const check = (over) => checkQuestion(q(over), { today: TODAY })

test('a question of his: in the network\'s shape — dated, sourced, a measure or an event, answers that move the value, an as-today one', () => {
    const c = check()
    assert.equal(c.ok, true, c.reason)
    assert.deepEqual(c.value.options.map(o => [o.key, o.moves, o.size]), [['approved', 'up', 'large'], ['rejected', 'none', 'none']])
    assert.match(check({ decided_by: '2026-12-01' }).reason, /after today/)
    assert.equal(check({ decided_by: '2031-01-01' }).ok, true, 'no range limit (Roy, 2026-12-12)')
    assert.match(check({ source: '' }).reason, /source/)
    assert.match(check({ asks: 'maybe' }).reason, /asks/)
    assert.match(check({ options: [q().options[0]] }).reason, /2–4/)
    assert.match(check({ options: [{ ...q().options[0], p: 0.9 }, q().options[1]] }).reason, /sum to 1.250/)
    assert.match(check({ options: [{ ...q().options[0], size: undefined }, q().options[1]] }).reason, /size/)
    assert.match(check({ options: [{ ...q().options[0], starts: undefined }, q().options[1]] }).reason, /starts/)
    assert.match(check({ as_today: 'approved' }).reason, /as_today/)
    assert.match(check({ options: [{ ...q().options[0], moves: 'none' }, q().options[1]] }).reason, /at least one answer moves/)
    assert.match(check({ question: 'Does the share price close above $150 by June?' }).reason, /never the stock's price/)
})

test('the run\'s question book: his pending questions and the network\'s, a follow-up\'s odds through what it hangs under', () => {
    const book = questionBook(NODES)
    const a = book.add(check().value)
    assert.equal(a.value.id, 'pq1')
    assert.equal(book.oddsOf('pq1', 'approved'), 0.65)
    assert.equal(book.oddsOf('n_fed', 'cut'), 0.6)
    assert.equal(book.oddsOf('n_tariff', 'yes'), 0.3, 'the network\'s node already carries its chance through what it hangs under')
    assert.equal(book.oddsOf('n_old', 'a'), null, 'an answered question is no path')
    assert.equal(book.oddsOf('n_fed', 'nope'), null)
    assert.match(book.add(check().value).reason, /already/)
    assert.match(book.add({ ...check({ question: 'Does Acme sign the second contract by 2027?' }).value, under: { node_id: 'n_x', option: 'yes' } }).reason, /no live answer/)
    const f = book.add({ ...check({ question: 'Does Acme sign the second contract by 2027?' }).value, under: { node_id: 'pq1', option: 'approved' } })
    assert.equal(f.ok, true)
    assert.equal(book.oddsOf(f.value.id, 'approved'), 0.4225, 'his follow-up: × the answer it hangs under')
    for (let i = 3; i <= MAX_PER_RUN; i++) book.add(check({ question: `Does Acme hit milestone number ${i} by 2027?` }).value)
    assert.match(book.add(check({ question: 'One question too many, does it happen?' }).value).reason, /at most/)
})

test('after a COMMIT the book knows his questions by their ids, and pq numbers run on (CR 2026-12-04)', () => {
    const nodes = [...NODES]
    const book = questionBook(nodes)
    book.add(check().value)
    const committed = book.pending.splice(0).map((p, i) => ({ node_id: `q_his${i + 1}`, status: 'live', question: p.question, options: p.options }))
    book.absorb(committed)
    assert.equal(book.oddsOf('q_his1', 'approved'), 0.65)
    assert.deepEqual(book.answersOf('q_his1'), ['approved', 'rejected'])
    book.absorb(committed)
    assert.equal(nodes.filter(n => n.node_id === 'q_his1').length, 1, 'absorbing twice adds nothing')
    assert.equal(book.add(check({ question: 'Does Acme sign the second contract by 2027?' }).value).value.id, 'pq2')
})

const TENK = 'Table of contents ITEM 1. Business ITEM 1A. Risk Factors ITEM 7. Management Discussion ' + 'x'.repeat(200) +
    ' ITEM 1. Business We make widgets. ' + 'y'.repeat(300) + ' ITEM 1A. Risk Factors Our backlog may fall. ' + 'z'.repeat(300) + ' ITEM 7. Management Discussion Revenue grew.'

test('a filing read: its sections where they start (past the contents), passages around words, a window', () => {
    const h = itemHeadings(TENK)
    assert.deepEqual(h.map(x => x.item), ['1', '1A', '7'])
    assert.ok(h[0].at > 200, 'the section, not the contents line')
    assert.match(TENK.slice(h[1].at, h[1].at + 40), /Risk Factors Our backlog/)
    assert.equal(passages(TENK, 'backlog').length, 1)
    assert.match(passages(TENK, 'backlog')[0], /backlog may fall/)
    assert.match(readText('ACME 10-K', TENK, { find: 'backlog' }), /1 passage/)
    assert.match(readText('ACME 10-K', TENK, { find: 'zebra' }), /not in it/)
    assert.match(readText('ACME 10-K', TENK), /Sections \(offset → heading\): \d+ Item 1\. Business/)
    assert.match(readText('ACME 10-K', ''), /no text/)
})

test('find_question: the network\'s nearest open questions with their names, keys and odds', () => {
    const book = questionBook(NODES)
    const t = foundText('will the fed cut', NODES, (id, k) => book.oddsOf(id, k))
    assert.match(t, /- n_fed: Does n_fed happen/)
    assert.match(t, /cut "cut label" 60%/)
    assert.doesNotMatch(t, /n_old/)
    assert.match(foundText('tariff', NODES, () => null), /only if "Does n_fed happen by 2027\?" → cut label/)
    assert.match(foundText('anything', [], () => null), /no open question/)
})

test('compute_valuation (his): each scenario priced, the PT, the band and the verdict; a refusal says why', () => {
    const t = valuationText({ ends_on: '2027-06-04', scenarios: [
        { key: 'beat', label: 'beat', direction: 'up', p: 0.8, answers: [{ node_id: 'n', option: 'a' }], forward_metric: 6, multiple: 22 },
        { key: 'miss', label: 'miss', direction: 'down', p: 0.2, answers: [{ node_id: 'n', option: 'b' }], forward_metric: 4.5 },
    ] }, { base: BASE, today: TODAY, sigma: SIGMA, market: { near: { p_win: 0.5, p_lose: 0.3 }, far: { p_win: 0.55, p_lose: 0.3 }, sigma: { swing: 0.06, long: 0.1 } } })
    assert.match(t, /beat \(up, 80%\): 22× on 6 \(pe\) → \$132/)
    assert.match(t, /PT \(Σ odds × price\): \$123.6/)
    // The house rule, said: his odds, the network's S&P in the window (6 months → near), what a BUY needs (Roy, 2026-12-08).
    // ...and its expected move (Roy, 2026-12-09): (0.5 − 0.3) × √(2/π) × 6% × √6 ≈ +2.3%.
    assert.match(t, /Your odds: up 80%, down 20% · the network's S&P over this window: rise 50%, fall 30%, expected move \+2\.3% — a BUY needs up at 60%\+, above down, and an expected return \(PT over today's price\) above 2\.3%; a SELL the mirror/)
    assert.match(t, /Verdict by the house's rule: BUY/)
    // No S&P read: said, and no BUY.
    const blind = valuationText({ ends_on: '2027-06-04', scenarios: [
        { key: 'beat', label: 'beat', direction: 'up', p: 0.8, answers: [{ node_id: 'n', option: 'a' }], forward_metric: 6, multiple: 22 },
        { key: 'miss', label: 'miss', direction: 'down', p: 0.2, answers: [{ node_id: 'n', option: 'b' }], forward_metric: 4.5 },
    ] }, { base: BASE, today: TODAY, sigma: SIGMA })
    assert.match(blind, /not read — no BUY or SELL can be given/)
    assert.match(blind, /Verdict by the house's rule: HOLD/)
    assert.doesNotMatch(t, /REFUSED/)
    // A down path priced over today is flagged here, before he submits (ABR, 2026-12-08).
    const wrong = valuationText({ ends_on: '2027-06-04', scenarios: [
        { key: 'beat', label: 'beat', direction: 'up', p: 0.8, answers: [{ node_id: 'n', option: 'a' }], forward_metric: 6, multiple: 22 },
        { key: 'miss', label: 'miss', direction: 'down', p: 0.2, answers: [{ node_id: 'n', option: 'b' }], forward_metric: 6, multiple: 21 },
    ] }, { base: BASE, today: TODAY, sigma: SIGMA })
    assert.match(wrong, /miss \(down, 20%\).*\n {2}REFUSED at submit: a path DOWN prices at \$126/)
    assert.match(valuationText({ ends_on: '2027-06-04', scenarios: [{ key: 'x', label: 'x', direction: 'up', p: 1, answers: [] }] }, { base: BASE, today: TODAY, sigma: SIGMA }), /rests on at least one answer/)
    assert.match(valuationText({ ends_on: '2027-06-04', scenarios: [{ key: 'x', label: 'x', direction: 'flat', p: 0.5, answers: [] }] }, { base: BASE, today: TODAY, sigma: SIGMA }), /sum to 0.500/)
})

test('the tool set: kept, changed, new; nothing the design drops', () => {
    const names = RUN_TOOL_SPECS.map(t => t.name)
    for (const n of ['web_search', 'get_fundamentals', 'get_sec_filings', 'get_earnings', 'get_consensus', 'get_analyst_actions', 'get_stock_peers', 'get_options_context', 'get_short_interest', 'compute_event_delta', 'compute_valuation',
        'read_filing', 'get_company_news', 'get_events', 'read_company_state', 'find_question', 'write_question', 'submit_trade']) assert.ok(names.includes(n), n)
    for (const n of ['get_macro_snapshot', 'get_sector_snapshot', 'check_broker_symbol', 'get_market_hours', 'remember_about_user', 'get_forecast', 'end_branch', 'price_eps']) assert.ok(!names.includes(n), n)
    assert.equal(names.filter(n => n === 'compute_valuation').length, 1)
    const handlers = makeRunHandlers({ symbol: 'ACME', today: TODAY, book: questionBook([]), onSubmit: () => 'ok' }, {})
    for (const n of names.filter(n => n !== 'web_search')) assert.equal(typeof handlers[n], 'function', n)
})

test('the handlers: write_question holds it; read_filing reads EDGAR only; get_events joins the calendar', async () => {
    const book = questionBook(NODES)
    const io = {
        latest: async () => ({ form: '10-K', date: '2026-02-01', url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm' }),
        text: async () => TENK,
        transcript: async () => { throw new Error('402 plan') },
        earningsRows: async () => [{ date: '2027-01-28', epsActual: null, epsEstimated: 1.2 }, { date: '2026-10-28', epsActual: 1 }],
        fed: async () => [{ date: '2026-12-16', title: 'FOMC decision' }],
        news: async () => [{ title: 'Acme wins a contract', publishedDate: '2026-12-01 10:00', site: 'Reuters' }, { title: '3 stocks to buy now' }],
    }
    const state = { calendar: [{ date: '2027-03-01', kind: 'question', what: 'Does the tariff land?' }] }
    const hs = makeRunHandlers({ symbol: 'ACME', today: TODAY, book, state, onSubmit: () => 'saved' }, io)
    assert.match(await hs.write_question(q()), /Written .* pq1/)
    assert.equal(book.pending.length, 1)
    assert.match(await hs.write_question(q({ source: '' })), /Not written: source/)
    assert.match(await hs.read_filing({ ticker: 'acme', form: '10-K', find: 'backlog' }), /ACME 10-K filed 2026-02-01.*1 passage/s)
    assert.match(await hs.read_filing({ ticker: 'acme', url: 'https://evil.example/x' }), /Only EDGAR/)
    assert.match((await hs.read_filing({ ticker: 'acme', form: 'call' })).message, /earnings call could not be read .*8-K/)
    const ev = await hs.get_events({ ticker: 'ACME' })
    assert.match(ev, /2027-01-28 earnings \(EPS est. 1.2\)/)
    assert.doesNotMatch(ev, /2026-10-28/)
    assert.match(ev, /2027-03-01 question: Does the tariff land/)
    assert.match(ev, /2026-12-16 Fed: FOMC decision/)
    assert.match(ev, /PDUFA/)
    const news = await hs.get_company_news({ ticker: 'ACME' })
    assert.match(news, /Reuters: Acme wins a contract/)
    assert.equal(await hs.submit_trade({}), 'saved')
})

// ─── commitQuestions: into the new network, on his company's entity ───
function fakeRecords(seed = {}) {
    const saved = []
    const rows = { entity: [{ code: 'C_ACME', kind: 'company' }], state: [{ entity: 'C_ACME', week: '2026-12-05' }, { entity: 'C_ACME', week: '2026-12-12' }], question: [{ id: 'n_fed', status: 'open', event: 'n_fed', answers: [{ key: 'cut' }, { key: 'hold' }] }], ...seed }
    return {
        saved,
        read: async (kind, filter) => rows[kind].filter(r => Object.entries(filter).every(([k, v]) => v === null ? r[k] == null : r[k] === v)),
        save: async (kind, list) => { saved.push([kind, list]); return { ok: true } },
        now: () => new Date('2026-12-13T09:00:00Z'),
    }
}

test('commit: his questions become network question records on his company, priced by his odds in the network\'s week; ids handed back', async () => {
    const book = questionBook(NODES)
    book.add(check().value)
    book.add({ ...check({ question: 'If approved, does Acme launch in the EU by 2027-12-31?', decided_by: '2027-12-31' }).value, under: { node_id: 'pq1', option: 'approved' } })
    book.add({ ...check({ question: 'Does Acme win the second contract by 2027-09-30?', decided_by: '2027-09-30' }).value, under: { node_id: 'n_fed', option: 'cut' } })
    const io = fakeRecords()
    const c = await commitQuestions(book.pending, { symbol: 'acme' }, io)
    assert.equal(c.ok, true, c.reason)
    const [[k1, qs], [k2, odds]] = io.saved
    assert.deepEqual([k1, k2], ['question', 'odds'])
    for (const r of qs) assert.equal(RECORDS.question.check(r), null, 'a whole question record')
    for (const o of odds) assert.equal(RECORDS.odds.check(o), null, 'a whole odds record')
    assert.deepEqual(qs.map(r => [r.entity, r.asked_week, r.by_writer, r.asks]), Array(3).fill(['C_ACME', '2026-12-12', 'prometheus', 'event']))
    assert.deepEqual(qs[1].after, { question: qs[0].id, answer: 'approved' }, 'his follow-up hangs under his own question\'s new id')
    assert.equal(qs[1].event, qs[0].event, 'one event with what it hangs under')
    assert.deepEqual(qs[2].after, { question: 'n_fed', answer: 'cut' })
    assert.deepEqual(odds[0].p, { approved: 0.65, rejected: 0.35 })
    assert.equal(odds[0].week, '2026-12-12')
    assert.deepEqual([...c.idOf.keys()], ['pq1', 'pq2', 'pq3'])
    assert.equal(c.nodes[0].node_id, qs[0].id)
    assert.equal(c.nodes[1].options.find(o => o.key === 'approved').p, 0.423, 'its node\'s chance through what it hangs under')
})

test('commit: nothing pending writes nothing; a company the network does not run, or a date not after its week, writes nothing', async () => {
    const io = fakeRecords()
    assert.deepEqual((await commitQuestions([], { symbol: 'ACME' }, io)).idOf, new Map())
    const book = questionBook([])
    book.add(check().value)
    const none = await commitQuestions(book.pending, { symbol: 'OTHER' }, io)
    assert.match(none.reason, /does not run this company/)
    const early = questionBook([])
    early.add(check({ decided_by: '2026-12-10' }).value)
    assert.match((await commitQuestions(early.pending, { symbol: 'ACME' }, io)).reason, /not after the network's week/)
    assert.equal(io.saved.length, 0)
})

test('recordOf: a set date, the answers as he wrote them, nothing asked of the old network', () => {
    const r = recordOf(check().value, { id: 'q_1', entity: 'C_ACME', week: '2026-12-12', after: null, event: 'q_1' })
    assert.equal(RECORDS.question.check(r), null)
    assert.deepEqual([r.date, r.timing, r.status, r.as_today], ['set', false, 'open', 'rejected'])
})

test("get_events lists the company's 8-Ks of the last 90 days by what they announce — results and exhibits left out", async () => {
    const io = {
        earningsRows: async () => [], fed: async () => [],
        filings8k: async () => ({ filings: [{ day: '2026-06-01', items: '1.01' }, { day: '2026-11-10', items: '1.01,9.01' }, { day: '2026-11-20', items: '2.02,9.01' }, { day: '2026-11-25', items: '5.07' }] }),
    }
    const hs = makeRunHandlers({ symbol: 'ACME', today: TODAY, book: questionBook([]), state: {}, onSubmit: () => 'saved' }, io)
    const ev = await hs.get_events({ ticker: 'ACME' })
    assert.match(ev, /Its company filings \(8-K\) of the last 90 days/)
    assert.match(ev, /- 2026-11-25: 5\.07 shareholder vote results\n- 2026-11-10: 1\.01 material agreement/)
    assert.doesNotMatch(ev, /2026-11-20|2026-06-01/)
    assert.match(ev, /goes in the hand-in's events/)
    const none = await makeRunHandlers({ symbol: 'ACME', today: TODAY, book: questionBook([]), state: {}, onSubmit: () => 'saved' }, { ...io, filings8k: async () => ({ filings: [] }) }).get_events({ ticker: 'ACME' })
    assert.match(none, /nothing announced in the last 90 days/)
})
