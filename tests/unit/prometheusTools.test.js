import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkQuestion, questionBook, calibrated, commitQuestions, partKey, MAX_PER_RUN, EPS_ID } from '../../services/prometheus/questions.js'
import { epsQuestion } from '../../services/situation/companyEarnings.js'
import { itemHeadings, passages, readText, foundText, valuationText, makeRunHandlers, RUN_TOOL_SPECS } from '../../services/prometheus/tools.js'
import { _setParams } from '../../services/situation/calibration.js'

// His tools and his questions (prometheus-company-layer.md §2, §3; step 4).

const TODAY = '2026-12-04'
const BASE = { price: 100, fwd: { pe: 5, ev_sales: 10e9, ev_ebitda: 2e9 }, fwd_label: 'next 12 months', shares: 1e9, net_debt: 2e9 }
const SIGMA = { swing: 0.1 }
const node = (id, options, over = {}) => ({ node_id: id, question: `Does ${id} happen by 2027?`, status: 'live', resolve_by: '2027-06-01', options, ...over })
const opt = (key, p, over = {}) => ({ key, label: `${key} label`, p, effects: [], ...over })
const NODES = [
    node('n_fed', [opt('cut', 0.6), opt('hold', 0.4)]),
    node('n_tariff', [opt('yes', 0.5), opt('no', 0.5)], { given: { node_id: 'n_fed', option: 'cut' } }),
    node('n_old', [opt('a', 0.5), opt('b', 0.5)], { status: 'resolved' }),
]
const q = (over = {}) => ({
    question: 'Does the FDA approve Acme\'s lead drug by 2027-06-30?', decided_by: '2027-06-30', source: 'the FDA\'s letter',
    about: ['ACME'], why: 'the drug is half the value', options: [
        { key: 'approved', label: 'approved', p: 0.65, watch: 'an advisory committee vote for' },
        { key: 'rejected', label: 'a complete response letter', p: 0.35, watch: 'a delayed inspection' }], ...over,
})

test('a question of his: an event, dated, sourced, 2–4 answers with odds and what to watch', () => {
    const c = checkQuestion(q(), { symbol: 'ACME', today: TODAY })
    assert.equal(c.ok, true, c.reason)
    assert.deepEqual(c.value.about, ['ACME'])
    assert.equal(c.value.impact, 'medium')
    assert.match(checkQuestion(q({ decided_by: '2026-12-01' }), { symbol: 'ACME', today: TODAY }).reason, /after today/)
    assert.match(checkQuestion(q({ decided_by: '2029-01-01' }), { symbol: 'ACME', today: TODAY }).reason, /24 months/)
    assert.match(checkQuestion(q({ source: '' }), { symbol: 'ACME', today: TODAY }).reason, /source/)
    assert.match(checkQuestion(q({ options: [q().options[0]] }), { symbol: 'ACME', today: TODAY }).reason, /2–4/)
    assert.match(checkQuestion(q({ options: [{ ...q().options[0], p: 0.9 }, q().options[1]] }), { symbol: 'ACME', today: TODAY }).reason, /sum to 1.250/)
    assert.match(checkQuestion(q({ options: [{ ...q().options[0], watch: '' }, q().options[1]] }), { symbol: 'ACME', today: TODAY }).reason, /watch/)
    assert.match(checkQuestion(q({ question: 'Does the share price close above $150 by June?' }), { symbol: 'ACME', today: TODAY }).reason, /never a price/)
    assert.equal(checkQuestion(q({ question: 'Does Acme buy back shares over $1B by mid-2027?' }), { symbol: 'ACME', today: TODAY }).ok, true, 'a buyback is an event')
    assert.deepEqual(checkQuestion(q({ about: undefined }), { symbol: 'ACME', today: TODAY }).value.about, ['ACME'])
})

test('the run\'s question book: his pending questions and the network\'s, odds through the branch above', () => {
    _setParams('prometheus', null)
    const book = questionBook(NODES)
    const a = book.add(checkQuestion(q(), { symbol: 'ACME', today: TODAY }).value)
    assert.equal(a.value.id, 'pq1')
    assert.equal(book.oddsOf('pq1', 'approved'), 0.65)
    assert.equal(book.oddsOf('n_fed', 'cut'), 0.6)
    assert.ok(Math.abs(book.oddsOf('n_tariff', 'yes') - 0.3) < 1e-9, 'a follow-up: × its branch')
    assert.equal(book.oddsOf('n_old', 'a'), null, 'a resolved question is no path')
    assert.equal(book.oddsOf('n_fed', 'nope'), null)
    assert.match(book.add(checkQuestion(q(), { symbol: 'ACME', today: TODAY }).value).reason, /already/)
    assert.match(book.add({ ...checkQuestion(q({ question: 'Does Acme sign the second contract by 2027?' }), { symbol: 'ACME', today: TODAY }).value, under: { node_id: 'n_x', option: 'yes' } }).reason, /no live network answer/)
    assert.equal(book.add({ ...checkQuestion(q({ question: 'Does Acme sign the second contract by 2027?' }), { symbol: 'ACME', today: TODAY }).value, under: { node_id: 'n_fed', option: 'cut' } }).ok, true)
    for (let i = 3; i <= MAX_PER_RUN; i++) book.add({ ...checkQuestion(q({ question: `Does Acme hit milestone number ${i} by 2027?` }), { symbol: 'ACME', today: TODAY }).value })
    assert.match(book.add(checkQuestion(q({ question: 'One question too many, does it happen?' }), { symbol: 'ACME', today: TODAY }).value).reason, /at most/)
})

test('after a COMMIT the book knows his questions by their node ids, and pq numbers run on (CR 2026-12-04: a resubmit was refused "no live question")', () => {
    _setParams('prometheus', null)
    const nodes = [...NODES]
    const book = questionBook(nodes)
    book.add(checkQuestion(q(), { symbol: 'ACME', today: TODAY }).value)
    const committed = book.pending.splice(0).map((p, i) => ({ node_id: `n_his${i + 1}`, status: 'live', question: p.question, options: p.options }))
    book.absorb(committed)
    assert.equal(book.oddsOf('n_his1', 'approved'), 0.65, 'his committed question, by its node id')
    assert.deepEqual(book.answersOf('n_his1'), ['approved', 'rejected'])
    assert.equal(nodes.filter(n => n.node_id === 'n_his1').length, 1, 'into the run\'s nodes once')
    book.absorb(committed)
    assert.equal(nodes.filter(n => n.node_id === 'n_his1').length, 1, 'absorbing twice adds nothing')
    const next = book.add(checkQuestion(q({ question: 'Does Acme sign the second contract by 2027?' }), { symbol: 'ACME', today: TODAY }).value)
    assert.equal(next.value.id, 'pq2', 'never pq1 again — that name is the committed question\'s')
})

test('calibrated odds: his correction applied, renormalised over the answers', () => {
    const opts = [{ key: 'a', p: 0.7 }, { key: 'b', p: 0.3 }]
    assert.equal(calibrated(opts, 'a', (p) => p), 0.7)
    // A correction that pulls 0.7 to 0.55 and 0.3 to 0.25: renormalised 0.55 / 0.8.
    assert.equal(calibrated(opts, 'a', (p) => (p === 0.7 ? 0.55 : 0.25)), 0.6875)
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

test('find_question: the network\'s nearest live questions with their ids, keys and odds', () => {
    const book = questionBook(NODES)
    const t = foundText('will the fed cut', { run: { nodes: NODES }, cnodes: [] }, (id, k) => book.oddsOf(id, k))
    assert.match(t, /- n_fed: Does n_fed happen/)
    assert.match(t, /cut "cut label" 60%/)
    assert.doesNotMatch(t, /n_old/)
    assert.match(foundText('anything', { run: { nodes: [] }, cnodes: [] }, () => null), /no live question/)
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
    for (const n of ['get_macro_snapshot', 'get_sector_snapshot', 'check_broker_symbol', 'get_market_hours', 'remember_about_user', 'get_forecast']) assert.ok(!names.includes(n), n)
    assert.equal(names.filter(n => n === 'compute_valuation').length, 1)
    const handlers = makeRunHandlers({ symbol: 'ACME', today: TODAY, book: questionBook([]), onSubmit: () => 'ok' }, {})
    for (const n of names.filter(n => n !== 'web_search')) assert.equal(typeof handlers[n], 'function', n)
})

test('the handlers: write_question holds it; read_filing reads EDGAR only; get_events joins the calendar', async () => {
    _setParams('prometheus', null)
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

// ─── commitQuestions: into his own company part ───
function fakeDb(seed = {}) {
    const store = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]))
    const rows = (name) => { if (!store.has(name)) store.set(name, []); return store.get(name) }
    const match = (r, q) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && '$in' in v ? v.$in.includes(r[k]) : r[k] === v))
    return {
        store,
        collection: (name) => ({
            findOne: async (q) => structuredClone(rows(name).find(r => match(r, q)) ?? null),
            find: (q) => ({ toArray: async () => structuredClone(rows(name).filter(r => match(r, q))) }),
            updateOne: async (q, u, o = {}) => { let r = rows(name).find(x => match(x, q)); if (!r && o.upsert) { r = { ...q, ...(u.$setOnInsert ?? {}) }; rows(name).push(r) } if (r) { Object.assign(r, u.$set); for (const k of Object.keys(u.$unset ?? {})) delete r[k]; for (const [k, v] of Object.entries(u.$push ?? {})) r[k] = [...(r[k] ?? []), ...(v.$each ?? [v])] } },
            insertMany: async (ds) => { rows(name).push(...structuredClone(ds)) },
        }),
    }
}

test('commit: his questions written into his own part, with his raw odds, mapped and linked; ids handed back', async () => {
    _setParams('prometheus', null)
    const book = questionBook(NODES)
    book.add(checkQuestion(q(), { symbol: 'ACME', today: TODAY }).value)
    book.add({ ...checkQuestion(q({ question: 'Does Acme\'s supplier Widgetco lose its main plant by 2027?', about: ['WDG'] }), { symbol: 'ACME', today: TODAY }).value, under: { node_id: 'n_fed', option: 'cut' } })
    const db = fakeDb({ situation_company_look: [{ symbol: 'ACME', name: 'Acme', basket: 'sub_industry:35201010', cap: 5e9 }, { symbol: 'WDG', name: 'Widgetco', basket: 'sub_industry:20101010', cap: 1e9 }] })
    const mapped = []
    const deps = {
        head: async () => ({ nodes: NODES, links: [], industries: [{ level: 'sub_industry', code: '35201010', name: 'Pharma', paths: [{ node_id: 'n_fed', option: 'cut' }] }] }),
        readDb: async () => db, writeDb: async () => db,
        map: async (nodes, targets, o) => { mapped.push({ targets: targets.map(t => t.symbol), branches: o.branches.length });
            return { ok: true, nodes: nodes.map(n => ({ ...n, options: n.options.map(x => ({ ...x, effects: [{ code: 'C_ACME', direction: 'up', bucket: 'large' }] })) })), network: [{ node_id: 'n_fed', option: 'cut', effects: [{ code: 'C_ACME', direction: 'up', bucket: 'small' }] }] } },
        // Two proposals: one sound, one to an answer the question lacks — the one link writer refuses that one.
        links: async (nodes) => ({ ok: true, links: [{ from: { node_id: 'n_fed', option: 'cut' }, to: { node_id: nodes[0].node_id, option: nodes[0].options[0].key }, shift: 0.4 },
            { from: { node_id: 'n_fed', option: 'cut' }, to: { node_id: nodes[0].node_id, option: 'no_such' }, shift: 0.4 }], cost_usd: 0.01 }),
    }
    const r = await commitQuestions(book.pending, { symbol: 'ACME', today: TODAY }, deps)
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.idOf.size, 2)
    const part = db.store.get('situation_company_parts')[0]
    assert.equal(part.key, partKey('ACME'))
    assert.equal(part.source, 'prometheus')
    assert.deepEqual(part.picked.map(p => p.symbol), ['ACME', 'WDG'])
    assert.equal(part.links.length, 1)
    assert.equal(part.links[0].by, 'prometheus', 'stamped by the writer')
    assert.equal(part.network.length, 1)
    const nodes = db.store.get('situation_company_nodes')
    assert.equal(nodes.length, 2)
    const fda = nodes.find(n => /FDA/.test(n.question))
    assert.equal(fda.part, 'pro:ACME')
    assert.equal(fda.by, 'prometheus')
    assert.deepEqual(fda.p_raw, { approved: 0.65, rejected: 0.35 })
    assert.equal(fda.resolve_by, '2027-06-30')
    assert.equal(fda.source_says, 'the FDA\'s letter')
    assert.deepEqual(fda.about, ['ACME'])
    assert.equal(r.idOf.get('pq1'), fda.node_id)
    const side = nodes.find(n => /Widgetco/.test(n.question))
    assert.deepEqual(side.given, { node_id: 'n_fed', option: 'cut' })
    assert.deepEqual(mapped[0].targets, ['ACME', 'WDG'])
    assert.ok(mapped[0].branches > 0, 'the main branches over its basket are mapped onto it')
    // A second run on the name grows the same part.
    const book2 = questionBook(NODES)
    book2.add(checkQuestion(q({ question: 'Does Acme raise its guidance at the Q1 print by 2027?' }), { symbol: 'ACME', today: TODAY }).value)
    await commitQuestions(book2.pending, { symbol: 'ACME', today: TODAY }, deps)
    assert.equal(db.store.get('situation_company_parts').length, 1)
    assert.equal(db.store.get('situation_company_parts')[0].links.length, 2)
    assert.equal(db.store.get('situation_company_nodes').length, 3)
})

test('commit: nothing pending writes nothing; a failed mapping writes nothing', async () => {
    const none = await commitQuestions([], { symbol: 'ACME', today: TODAY })
    assert.equal(none.ok, true)
    assert.equal(none.idOf.size, 0)
    const book = questionBook(NODES)
    book.add(checkQuestion(q(), { symbol: 'ACME', today: TODAY }).value)
    const db = fakeDb()
    const r = await commitQuestions(book.pending, { symbol: 'ACME', today: TODAY }, {
        head: async () => ({ nodes: NODES, industries: [] }), readDb: async () => db, writeDb: async () => db,
        map: async () => ({ ok: false, reason: 'no mapping run answered' }), links: async () => ({ ok: true, links: [] }) })
    assert.equal(r.ok, false)
    assert.match(r.reason, /mapping/)
    assert.equal((db.store.get('situation_company_nodes') ?? []).length, 0)
    assert.equal((db.store.get('situation_company_parts') ?? []).length, 0)
})

test('code\'s EPS question: he prices it (never writes it); committed in code\'s shape — its band, its report, due a week after', async () => {
    _setParams('prometheus', null)
    assert.match(checkQuestion(q({ question: 'Does Acme beat the EPS consensus in its Q4 report?' }), { symbol: 'ACME', today: TODAY }).reason, /price_eps/)
    const book = questionBook(NODES)
    assert.match(book.priceEps({ beats: 0.5, in_line: 0.3, misses: 0.2 }).reason, /no EPS question/)
    book.setEps(epsQuestion({ key: partKey('ACME') }, { symbol: 'ACME', name: 'Acme' }, { date: '2027-01-20', estimate: 1.2 }, null, TODAY))
    assert.equal(book.eps.priced, false)
    assert.match(book.priceEps({ beats: 0.5, in_line: 0.3 }).reason, /each of beats, in_line, misses/)
    assert.equal(book.priceEps({ beats: 0.5, in_line: 0.3, misses: 0.2 }, 'beats 6 of 8').ok, true)
    assert.equal(book.priceEps({ beats: 0.4, in_line: 0.4, misses: 0.2 }).ok, true, 'priced again: replaced')
    assert.equal(book.pending.length, 1)
    assert.equal(book.eps.priced, true)
    assert.equal(book.oddsOf(EPS_ID, 'beats'), 0.4)
    const db = fakeDb({ situation_company_look: [{ symbol: 'ACME', name: 'Acme', basket: 'sub_industry:35201010', cap: 5e9 }] })
    const r = await commitQuestions(book.pending, { symbol: 'ACME', today: TODAY }, {
        head: async () => ({ nodes: NODES, links: [], industries: [] }), readDb: async () => db, writeDb: async () => db,
        map: async (nodes) => ({ ok: true, nodes, network: [] }), links: async () => ({ ok: true, links: [] }) })
    assert.equal(r.ok, true, r.reason)
    assert.equal(book.eps.priced, true, 'still priced once committed')
    const n = db.store.get('situation_company_nodes')[0]
    assert.equal(n.part, 'pro:ACME')
    assert.deepEqual(n.earnings, { kind: 'eps', symbol: 'ACME', report_on: '2027-01-20', estimate: 1.2, lo: 1.14, hi: 1.26 })
    assert.equal(n.resolve_by, '2027-01-27')
    assert.deepEqual(n.options.map(o => o.key), ['beats', 'in_line', 'misses'])
    assert.deepEqual(n.p_raw, { beats: 0.4, in_line: 0.4, misses: 0.2 })
    assert.equal(r.idOf.get(EPS_ID), n.node_id)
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
