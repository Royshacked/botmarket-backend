// ONE NETWORK ACROSS THE COMPANY LAYER and THE COMPANY CONTRACT (Roy, 2026-12-03; situation-network-layers.md §8.9, §8.10):
// company questions linked to every live question and the links applied both ways (companyNet.js, companyParts.linkNewMain,
// the company side's spread in runParts); every picked company's up and down, near and far, asked (companyContract.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinSides, spreadSide, scoreWithCompanies, readCompanyNet, asSources, EMPTY_NET } from '../../services/situation/companyNet.js'
import { networkAsNodes, companyPlaces, companyTargets, heldPlaces, readContract, fillCompanyContract, contractPrompt, _setDeps as setContract, CONTRACT_LIVE, QUIET_DAYS } from '../../services/situation/companyContract.js'
import { linkNewMain, linkCandidates, buildPart, runParts, ownLive, MAIN_LINK_CAP, _setDeps as setParts } from '../../services/situation/companyParts.js'
import { scoreIndustries } from '../../services/situation/industries.js'
import { withMacroScores } from '../../services/situation/layers.js'
import { placeKey } from '../../services/situation/coverage.js'

// The companies' GICS chains (absolute-odds.md): none here — a company is its market and its own move.
setParts({ chains: async (symbols) => new Map((symbols ?? []).map(s => [`C_${String(s).toUpperCase()}`, []])) })

const AS_OF = '2026-12-03'
const opt = (key, p, effects = []) => ({ key, label: key[0].toUpperCase() + key.slice(1), p, effects })
const node = (node_id, ps, over = {}) => ({ node_id, question: `Question ${node_id}?`, tree: `t_${node_id}`, layer: 'macro', status: 'live', resolve_by: '2027-03-31', asked_on: '2026-11-01', options: ps.map(([k, p, fx]) => opt(k, p, fx)), ...over })
const link = (link_id, from, to, shift = 1) => ({ link_id, from: { node_id: from[0], option: from[1] }, to: { node_id: to[0], option: to[1] }, shift, live: true })
const fx = (code, direction, bucket = 'large', starts = 'now') => ({ code, direction, bucket, starts, lasts: 'months', why: 'w' })
const p = (n, key) => n.options.find(o => o.key === key).p

// ── companyNet: the joined network ──

test('joinSides: own first; the other side as fixed sources (anchors stripped); a link only between two present nodes, once', () => {
    const own = [node('m1', [['up', 0.5], ['down', 0.5]], { anchor: { p: { up: 0.5, down: 0.5 }, src: {} } })]
    const other = [node('c1', [['yes', 0.5], ['no', 0.5]], { anchor: { p: {}, src: {} }, part: 'co:X' }), node('m1', [['up', 0.9], ['down', 0.1]])]
    const L = link('L', ['c1', 'yes'], ['m1', 'up'])
    const j = joinSides(own, [L], other, [L, link('gone', ['c1', 'yes'], ['zz', 'up'])])
    assert.deepEqual(j.nodes.map(n => n.node_id), ['m1', 'c1'], 'a node on both sides is the own side\'s')
    assert.equal(j.nodes[0].anchor.p.up, 0.5)
    assert.equal(j.nodes[1].anchor, null, 'the other side never moves')
    assert.deepEqual(j.links.map(l => l.link_id), ['L'])
    assert.deepEqual([...j.own], ['m1'])
    assert.equal(asSources([node('a', [['x', 1]])])[0].anchor, undefined, 'a node with no anchor is left as it is')
})

test('spreadSide, the MAIN side: a company question that moved since the anchor pushes the main node along the link; the company question stays as it is', () => {
    // The main node was anchored when the company question stood at 30%; it is at 80% now.
    const m1 = node('m1', [['up', 0.5], ['down', 0.5]], { anchor: { p: { up: 0.5, down: 0.5 }, src: { L: 0.3 } } })
    const c1 = node('c1', [['yes', 0.8], ['no', 0.2]], { part: 'co:X', anchor: { p: { yes: 0.2, no: 0.8 }, src: {} } })
    const s = spreadSide([m1], [], [c1], [link('L', ['c1', 'yes'], ['m1', 'up'])], { asOf: AS_OF })
    assert.deepEqual(s.nodes.map(n => n.node_id), ['m1'], 'only the own side comes back')
    assert.ok(p(s.nodes[0], 'up') > 0.6, `pushed up: ${p(s.nodes[0], 'up')}`)
    assert.ok(s.changes.every(c => c.node_id === 'm1'))
    // Without the company questions nothing moves.
    assert.equal(p(spreadSide([m1], [], [], []).nodes[0], 'up'), 0.5)
    // A link the anchor does not know yet counts from NOW: no push today.
    const fresh = spreadSide([{ ...m1, anchor: { p: { up: 0.5, down: 0.5 }, src: {} } }], [], [c1], [link('L', ['c1', 'yes'], ['m1', 'up'])])
    assert.equal(p(fresh.nodes[0], 'up'), 0.5)
    // Anchored now (its numbers set now): no push either, and its anchor knows the company source.
    const set = spreadSide([m1], [], [c1], [link('L', ['c1', 'yes'], ['m1', 'up'])], { anchorIds: ['m1'], asOf: AS_OF })
    assert.equal(p(set.nodes[0], 'up'), 0.5)
    assert.ok(Math.abs(set.nodes[0].anchor.src.L - 0.8) < 1e-9)
})

test('spreadSide, the COMPANY side: a main branch that moved pushes the company question; another part\'s question too; the main network is never returned', () => {
    const m1 = node('m1', [['yes', 0.7], ['no', 0.3]])
    const c2 = node('c2', [['yes', 0.9], ['no', 0.1]], { part: 'co:Y', anchor: { p: { yes: 0.9, no: 0.1 }, src: {} } })
    const c1 = node('c1', [['up', 0.5], ['flat', 0.5]], { part: 'co:X', anchor: { p: { up: 0.5, flat: 0.5 }, src: { A: 0.4, B: 0.5 } } })
    const s = spreadSide([c1, c2], [link('B', ['c2', 'yes'], ['c1', 'up'])], [m1], [link('A', ['m1', 'yes'], ['c1', 'up'])], { asOf: AS_OF })
    assert.deepEqual(s.nodes.map(n => n.node_id), ['c1', 'c2'])
    assert.ok(p(s.nodes[0], 'up') > 0.6, `moved by the main branch (+0.3) and the other part's question (+0.4): ${p(s.nodes[0], 'up')}`)
    assert.equal(p(s.nodes[1], 'yes'), 0.9)
})

test('scoreWithCompanies: with no company questions it is the old scoring exactly; the company questions\' effects never reach an industry', () => {
    const m1 = node('m1', [['up', 0.6, [fx('10101010', 'up')]], ['down', 0.4, [fx('10101010', 'down')]]])
    const effects = new Map(m1.options.map(o => [`m1|${o.key}`, o.effects]))
    const inds = [{ code: '10101010', name: 'Oil', level: 'sub_industry' }]
    const old = withMacroScores(scoreIndustries([m1], [], effects, inds, { asOf: AS_OF }), [m1], [], effects, inds, { asOf: AS_OF })
    assert.deepEqual(scoreWithCompanies([m1], [], EMPTY_NET, effects, inds, { asOf: AS_OF }), old)
    const c1 = node('c1', [['yes', 0.5, [fx('C_XOM', 'up')]], ['no', 0.5]], { part: 'co:XOM' })
    const rows = scoreWithCompanies([m1], [], { nodes: [c1], links: [] }, effects, inds, { asOf: AS_OF })
    assert.deepEqual(rows.map(r => r.code), ['10101010'])
    // Its own random stream: with no link joining it, the scores are exactly the old ones.
    assert.deepEqual(rows, old)
    // A link joins them: now it moves the industry.
    const linked = scoreWithCompanies([m1], [], { nodes: [c1], links: [link('L', ['c1', 'yes'], ['m1', 'up'], 3)] }, effects, inds, { asOf: AS_OF })
    assert.notDeepEqual(linked, old)
})

test('readCompanyNet: the running parts\' live and answered questions and their links; a failed read is the empty network', async () => {
    const parts = [{ key: 'co:X', status: 'open', links: [link('L1', ['c1', 'yes'], ['m1', 'up'])] }, { key: 'ind:Y', status: 'closed', links: [link('L2', ['c2', 'yes'], ['c1', 'yes'])] }]
    const cn = [node('c1', [['yes', 0.5], ['no', 0.5]], { part: 'co:X' }), node('c2', [['yes', 1], ['no', 0]], { part: 'ind:Y', status: 'resolved' }), node('c3', [['a', 1]], { part: 'co:X', status: 'dropped' })]
    const seen = []
    const db = { collection: (name) => ({ find: (q) => { seen.push([name, q]); return { toArray: async () => (name === 'situation_company_parts' ? parts.filter(x => q.status.$in.includes(x.status)) : cn.filter(n => q.part.$in.includes(n.part) && q.status.$in.includes(n.status))) } } }) }
    const r = await readCompanyNet({ db: async () => db })
    assert.deepEqual(r.nodes.map(n => n.node_id), ['c1', 'c2'])
    assert.deepEqual(r.links.map(l => l.link_id), ['L1', 'L2'])
    assert.deepEqual(seen[0][1].status.$in, ['open', 'closed'])
    assert.equal(await readCompanyNet({ db: async () => { throw new Error('down') } }), EMPTY_NET)
})

// ── companyParts: the links' candidates, the week's new main questions ──

test('linkCandidates: every live main question and every other part\'s live question, once', () => {
    const head = { nodes: [node('m1', [['a', 1]]), node('m2', [['a', 1]], { status: 'resolved' })] }
    const c = linkCandidates(head, [node('c1', [['a', 1]], { part: 'co:X' }), node('m1', [['a', 1]]), node('c2', [['a', 1]], { part: 'co:Y', status: 'dropped' })])
    assert.deepEqual(c.map(n => n.node_id), ['m1', 'c1'])
})

test('linkNewMain: the week\'s new main questions no part links to yet, in one call; only a link with one company end kept, on its part', async () => {
    const head = { nodes: [node('m1', [['yes', 0.5], ['no', 0.5]], { asked_on: '2026-11-30' }), node('m2', [['yes', 0.5], ['no', 0.5]], { asked_on: '2026-12-01' }), node('m0', [['yes', 0.5], ['no', 0.5]], { asked_on: '2026-10-01' })] }
    const cn = [node('c1', [['up', 0.5], ['down', 0.5]], { part: 'co:A' }), node('c2', [['up', 0.5], ['down', 0.5]], { part: 'ind:B' })]
    const parts = [{ key: 'co:A', links: [link('old', ['m1', 'yes'], ['c1', 'up'])] }, { key: 'ind:B', links: [] }]
    let asked = null
    setParts({ mainLinks: async (nodes, ids, note) => { asked = { nodes: nodes.map(n => n.node_id), ids, note }; return { ok: true, cost_usd: 0.03, links: [link('x1', ['m2', 'yes'], ['c1', 'up']), link('x2', ['m2', 'yes'], ['m1', 'yes']), link('x3', ['c1', 'up'], ['c2', 'up']), link('x4', ['c2', 'down'], ['m2', 'no'])] } } })
    const r = await linkNewMain(head, cn, parts, new Set(['m0']), [])
    assert.deepEqual(asked.ids, ['m2'], 'm1 is linked already; m0 was asked once')
    assert.deepEqual(r.asked, ['m2'])
    assert.deepEqual(asked.nodes, ['m1', 'm2', 'm0', 'c1', 'c2'])
    assert.match(asked.note, /ONLY links between a NEW question and a company question/)
    assert.deepEqual(r.byPart.get('co:A').map(l => l.link_id), ['x1'])
    assert.deepEqual(r.byPart.get('ind:B').map(l => l.link_id), ['x4'])
    assert.deepEqual([r.count, r.cost_usd], [2, 0.03])
    const failed = []
    setParts({ mainLinks: async () => ({ ok: false, cost_usd: 0.01 }) })
    const f = await linkNewMain(head, cn, parts, new Set(), failed)
    assert.deepEqual([f.count, f.asked, failed[0].key], [0, [], 'main_links'], 'a failed call asks them again next week')
    // No company question: no call.
    let called = 0
    setParts({ mainLinks: async () => { called++; return { ok: true, links: [] } } })
    await linkNewMain(head, [], parts)
    assert.equal(called, 0)
    // After a full build every main question is new: MAIN_LINK_CAP of them, the newest first.
    let ids = null
    setParts({ mainLinks: async (nodes, x) => { ids = x; return { ok: true, links: [] } } })
    const many = { nodes: Array.from({ length: MAIN_LINK_CAP + 5 }, (_, i) => node(`b${i}`, [['yes', 0.5], ['no', 0.5]], { asked_on: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}` })) }
    const capped = await linkNewMain(many, cn, parts)
    assert.equal(ids.length, MAIN_LINK_CAP)
    assert.equal(many.nodes.find(n => n.node_id === ids[0]).asked_on, '2026-11-28')
    assert.deepEqual(capped.asked, ids)
})

test('ownLive: the contract\'s questions sit beside the part\'s limit, like the EPS one', () => {
    const ns = [node('a', [['x', 1]], { part: 'co:X' }), node('b', [['x', 1]], { part: 'co:X', contract: true }), node('c', [['x', 1]], { part: 'co:X', earnings: { kind: 'eps', symbol: 'X' } })]
    assert.equal(ownLive(ns, 'co:X'), 1)
})

// ── companyContract ──

const PART = { key: 'co:QUBT', kind: 'co', symbol: 'QUBT', basket: 'sub_industry:45103010', why: 'A USER asked: what can make QUBT go up', picked: [{ symbol: 'QUBT', exposure: 'all of it' }], network: [] }
const COMPANIES = [{ symbol: 'QUBT', name: 'Quantum Computing Inc', basket: 'sub_industry:45103010', exposure: 'all of it', fact: 'QUBT Quantum Computing Inc (cap $2.0B)' }]
const own = node('q1', [['above', 0.6, [fx('C_QUBT', 'up')]], ['below', 0.4]], { part: 'co:QUBT', about: ['QUBT'], resolve_by: '2027-03-01' })

test('the places: the part\'s questions and the main branches mapped onto its companies; quiet held QUIET_DAYS, smaller while its mapping holds', () => {
    const head = { nodes: [node('m1', [['cut', 0.4], ['hold', 0.6]])] }
    const part = { ...PART, network: [{ node_id: 'm1', option: 'cut', effects: [fx('C_QUBT', 'up', 'medium', 'next_year')] }, { node_id: 'gone', option: 'x', effects: [fx('C_QUBT', 'down')] }] }
    const asNodes = networkAsNodes(part.network, head)
    assert.deepEqual(asNodes.map(n => n.node_id), ['m1'], 'a branch no longer in the head is no path')
    assert.deepEqual(asNodes[0].options.map(o => o.effects.length), [1, 0])
    const places = companyPlaces(part, [own], head, companyTargets(COMPANIES), AS_OF)
    assert.deepEqual([...places.get(placeKey('C_QUBT', 'win', 'near'))], ['q1'])
    assert.deepEqual([...places.get(placeKey('C_QUBT', 'win', 'far'))], ['m1'], 'the main branch whose effect starts months out')
    assert.equal(places.get(placeKey('C_QUBT', 'lose', 'near')).size, 0)
    const held = heldPlaces({ quiet: [{ code: 'C_QUBT', side: 'lose', window: 'far', on: '2026-11-20' }, { code: 'C_QUBT', side: 'lose', window: 'near', on: '2026-10-01' }],
        smaller: [{ code: 'C_QUBT', side: 'win', window: 'far', node_id: 'q1', sig: 'above:up:large:now' }] }, [own], AS_OF)
    assert.deepEqual([...held].sort(), [placeKey('C_QUBT', 'lose', 'far'), placeKey('C_QUBT', 'win', 'far')], `the quiet of ${QUIET_DAYS}+ days ago is asked again`)
})

test('readContract: only the empty places answered; a new question by the part\'s rules (picked companies, no EPS, no repeat), within the room', () => {
    const empty = [['lose', 'near'], ['win', 'far'], ['lose', 'far']].map(([side, window]) => ({ code: 'C_QUBT', name: 'Quantum Computing Inc', side, window }))
    const q = (question, about = ['QUBT']) => ({ question, options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: null, about, impact: 'high', months: 5, why: 'w', earnings: false })
    const data = { questions: [q('Does QUBT raise equity above $200 million by June 30, 2027?', ['C_QUBT']), q('Does IONQ win a DARPA contract by June 30, 2027?', ['IONQ']), q('Does QUBT report EPS above the consensus estimate?'), q('Question q1?'), q('Does QUBT win a $10M contract by Dec 31, 2027?')],
        places: [{ code: 'C_QUBT', side: 'lose', window: 'near', answer: 'new', question: 1, why: 'w' }, { code: 'C_QUBT', side: 'win', window: 'far', answer: 'new', question: 5, why: 'w' },
            { code: 'C_QUBT', side: 'lose', window: 'far', answer: 'quiet', question: null, why: 'nothing large that far' }, { code: 'C_QUBT', side: 'win', window: 'near', answer: 'existing', question: 1, why: 'already filled' }] }
    const r = readContract(data, PART, { empty, own: [own], branches: [], pickedSet: new Set(['QUBT']), layer: '45', room: 4, asOf: AS_OF })
    assert.deepEqual(r.asked.map(a => a.question), ['Does QUBT raise equity above $200 million by June 30, 2027?', 'Does QUBT win a $10M contract by Dec 31, 2027?'], 'a peer not picked, an EPS one, a repeat: dropped')
    assert.deepEqual(r.asked[0].about, ['QUBT'], "a place's code read as the symbol")
    assert.deepEqual(r.claims.map(c => [c.side, c.window, c.id]), [['lose', 'near', 'co:QUBT#k1'], ['win', 'far', 'co:QUBT#k5']])
    assert.deepEqual(r.quiet.map(x => [x.side, x.window, x.on]), [['lose', 'far', AS_OF]])
    assert.equal(readContract(data, PART, { empty, own: [own], branches: [], pickedSet: new Set(['QUBT']), layer: '45', room: 1, asOf: AS_OF }).asked.length, 1)
    assert.match(contractPrompt(PART, { asOf: AS_OF, companies: COMPANIES, own: [own], branches: [], empty, room: 3 }), /THE EMPTY PLACES \(3\):\n- C_QUBT \(Quantum Computing Inc\): LOSE \(down\), NEAR[\s\S]*At most 3 new questions\.$/)
})

function contractDeps({ mapped = (n) => n, data } = {}) {
    const calls = { call: 0, odds: 0, map: 0 }
    setContract({
        system: () => 'K',
        call: async () => { calls.call++; return { data } },
        odds: async ({ questions, only }) => { calls.odds++; return { ok: true, odds: new Map(questions.filter(q => only.has(q.id)).map(q => [q.id, { p: [0.3, 0.7], signposts: {}, resolve_by: '2027-03-31', lag: null, confidence: 'high', reasoning: 'r' }])), gaps: [], cost_usd: 0.04 } },
        map: async (nodes) => { calls.map++; return { ok: true, nodes: nodes.map(mapped) } },
    })
    return calls
}

test('fillCompanyContract: the empty places asked once; the new questions given odds, mapped, marked contract; a claim the mapping did not bear out held smaller; nothing empty → no call', async () => {
    const q = (question) => ({ question, options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: null, about: ['QUBT'], impact: 'high', months: 5, why: 'w', earnings: false })
    const data = { questions: [q('Does QUBT raise equity above $200 million by June 30, 2027?')],
        places: [{ code: 'C_QUBT', side: 'lose', window: 'near', answer: 'new', question: 1, why: 'w' }, { code: 'C_QUBT', side: 'win', window: 'far', answer: 'quiet', question: null, why: 'no far driver' },
            { code: 'C_QUBT', side: 'lose', window: 'far', answer: 'existing', question: 1, why: 'w' }] }
    // The mapping says the dilution question moves QUBT down, large, now.
    const calls = contractDeps({ data, mapped: (n) => ({ ...n, options: n.options.map(o => ({ ...o, effects: o.key === 'yes' ? [fx('C_QUBT', 'down')] : [] })) }) })
    const r = await fillCompanyContract(PART, [own], { asOf: AS_OF, head: { nodes: [] }, companies: COMPANIES })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.added.length, 1)
    assert.deepEqual([r.added[0].contract, r.added[0].part, r.added[0].about], [true, 'co:QUBT', ['QUBT']])
    assert.equal(r.extra_usd, 0.04)
    assert.deepEqual(r.contract.quiet.map(x => [x.side, x.window]), [['win', 'far']])
    assert.deepEqual(r.contract.smaller.map(x => [x.side, x.window, x.node_id]), [['lose', 'far', 'q1']], 'the existing question was claimed; its mapping does not move QUBT down')
    assert.deepEqual([r.contract.places, r.contract.filled, r.contract.empty], [4, 2, []])
    assert.deepEqual(calls, { call: 1, odds: 1, map: 1 })
    // The next pass, the record stored: nothing left to ask → no call.
    const again = contractDeps({ data })
    const r2 = await fillCompanyContract({ ...PART, contract: r.contract }, [own, ...r.added], { asOf: AS_OF, head: { nodes: [] }, companies: COMPANIES })
    assert.deepEqual([r2.ok, r2.added.length, again.call], [true, 0, 0])
    // The live contract questions at their cap: the call is told there is no room, and writes none.
    const full = Array.from({ length: CONTRACT_LIVE.co }, (_, i) => node(`k${i}`, [['a', 0.5], ['b', 0.5]], { part: 'co:QUBT', contract: true }))
    contractDeps({ data })
    const r3 = await fillCompanyContract(PART, [own, ...full], { asOf: AS_OF, head: { nodes: [] }, companies: COMPANIES })
    assert.equal(r3.added.length, 0)
    // A failed call is said, never thrown.
    setContract({ call: async () => { throw new Error('boom') } })
    const r4 = await fillCompanyContract(PART, [own], { asOf: AS_OF, head: { nodes: [] }, companies: COMPANIES })
    assert.deepEqual([r4.ok, r4.added.length], [false, 0])
    assert.match(r4.reason, /the contract failed: boom/)
})

// ── buildPart and runParts: the contract and the links ──

const look = (symbol, basket, cap) => ({ symbol, name: `${symbol} Inc`, basket, cap, k8: [] })
const HEAD = {
    run: { run_id: 'run_1', as_of: AS_OF },
    nodes: [node('n1', [['yes', 0.3], ['no', 0.7]]), node('n2', [['yes', 0.6], ['no', 0.4]], { given: { node_id: 'n1', option: 'yes' } }), node('n3', [['up', 0.5], ['down', 0.5]])],
    links: [], industries: [{ level: 'sub_industry', code: '40204010', name: 'Mortgage REITs', p_win: 0.04, p_lose: 0.95, open: true, held: {}, paths: [{ node_id: 'n2', option: 'yes' }] }],
}

test('buildPart: the contract runs after the mapping, its questions in the part; the links asked against EVERY live question, main and the other parts\'', async () => {
    let linked = null, contracted = null
    setParts({
        payer: async () => null, profile: async () => ({ description: 'REIT' }), readingSystem: () => 'R', mapSystem: () => 'M', earningsRows: async () => [],
        call: async (a) => (a.systemPrompt === 'R'
            ? { data: { picked: [{ symbol: 'AGNC', exposure: 'agency MBS' }], questions: [{ question: 'Does AGNC cut its dividend by March 31, 2027?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: null, about: ['AGNC'], impact: 'high', months: 4, why: 'w', earnings: false }] } }
            : { data: { branches: [] } }),
        odds: async ({ questions, only }) => ({ ok: true, odds: new Map(questions.filter(q => only.has(q.id)).map(q => [q.id, { p: [0.4, 0.6], signposts: {}, resolve_by: '2027-03-31', lag: null, confidence: 'high', reasoning: 'r' }])), gaps: [], cost_usd: 0.05 }),
        contract: async (part, nodes, o) => { contracted = { part, nodes, o }; return { ok: true, added: [node('k1', [['a', 0.5], ['b', 0.5]], { part: part.key, contract: true })], contract: { on: AS_OF, places: 4, filled: 4, empty: [], quiet: [], smaller: [] }, extra_usd: 0.02, gaps: [] } },
        links: async (nodes, extra) => { linked = { nodes: nodes.map(n => n.node_id), extra: extra.map(n => n.node_id) }; return { ok: true, links: [], cost_usd: 0.01 } },
    })
    const part = { key: 'ind:sub_industry:40204010', kind: 'ind', basket: 'sub_industry:40204010', name: 'Mortgage REITs', source: 'call', side: 'lose', strength: 0.95, paths: [{ node_id: 'n2', option: 'yes' }] }
    const others = [node('c9', [['a', 0.5], ['b', 0.5]], { part: 'co:OTHER' })]
    const r = await buildPart(part, { asOf: AS_OF, head: HEAD, looks: [look('AGNC', 'sub_industry:40204010', 1e10)], flags: {}, others })
    assert.equal(r.ok, true, r.reason)
    assert.match(contracted.part.why, /^THE OPENING/)
    assert.deepEqual(contracted.o.companies.map(c => c.symbol), ['AGNC'])
    assert.deepEqual(r.nodes.map(n => n.node_id).at(-1), 'k1')
    assert.equal(r.part.contract.places, 4)
    assert.deepEqual(linked.extra, ['n1', 'n2', 'n3', 'c9'], 'every live main question, not only the branches behind the part; the other parts\' questions')
    assert.equal(linked.nodes.length, 2, 'the reading\'s question and the contract\'s')
    assert.ok(r.cost_usd >= 0.08)
})

test('runParts: the company side spreads — a main branch that moved pushes a part\'s question along the part\'s link; a question with no anchor is anchored', async () => {
    // c1's anchor saw n3 "up" at 20%; it stands at 50% now. c2 has no anchor yet.
    const c1 = node('c1', [['yes', 0.5], ['no', 0.5]], { part: 'theme:T_q', anchor: { p: { yes: 0.5, no: 0.5 }, src: { L: 0.2 } } })
    const c2 = node('c2', [['yes', 0.5], ['no', 0.5]], { part: 'theme:T_q' })
    const parts = [{ key: 'theme:T_q', kind: 'theme', code: 'T_q', status: 'open', picked: [{ symbol: 'IONQ' }], why: 'w', reviewed_on: AS_OF, grown_on: AS_OF, links: [link('L', ['n3', 'up'], ['c1', 'yes'])] }]
    const writes = []
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === 'situation_company_parts' ? parts.filter(x => q.status.$in.includes(x.status)) : name === 'situation_company_nodes' ? [c1, c2].filter(n => q.part.$in.includes(n.part)) : [look('IONQ', 'sub_industry:45103010', 9e9)]) }),
        updateOne: async (q, u) => { writes.push({ name, q, u }) }, insertMany: async () => {}, replaceOne: async () => {},
    })
    setParts({ head: async () => HEAD, flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [{ code: 'T_q', name: 'Q', members: [] }], basketNames: async () => new Map(),
        earningsRows: async () => [], stories: async () => ({ ok: true, stories: {} }), grow: async () => ({ ok: true, nodes: [], added: [], links: [], ended: 0, eps: null, gaps: [], cost_usd: 0 }), mainLinks: async () => ({ ok: true, links: [], cost_usd: 0 }),
        db: async () => ({ collection: coll }), payer: async () => null, news: async () => [], grade: async () => ({ graded: 0, lost: 0 }), gradeQuestions: async () => 0 })
    const r = await runParts({ asOf: AS_OF, save: true })
    assert.equal(r.ok, true, r.reason)
    assert.ok(r.spread.changes >= 1)
    const w1 = writes.find(w => w.name === 'situation_company_nodes' && w.q.node_id === 'c1')
    assert.ok(p(w1.u.$set, 'yes') > 0.55, `pushed by n3: ${p(w1.u.$set, 'yes')}`)
    const w2 = writes.find(w => w.name === 'situation_company_nodes' && w.q.node_id === 'c2')
    assert.ok(w2.u.$set.anchor && w2.u.$set.anchor.on === AS_OF, 'anchored now')
    assert.equal(p(w2.u.$set, 'yes'), 0.5)
})

test('runParts: Proteus\'s questions in a part are spread like any (from above), never reviewed on the news', async () => {
    // His reaction question, due today (a review would read it), hangs off n3 "up", whose odds moved since his anchor.
    const his = node('ph', [['up', 0.4], ['within', 0.4], ['down', 0.2]], { part: 'pro:IONQ', by: 'proteus', resolve_by: AS_OF, anchor: { p: { up: 0.4, within: 0.4, down: 0.2 }, src: { L: 0.2 } } })
    const parts = [{ key: 'pro:IONQ', kind: 'co', source: 'prometheus', status: 'open', picked: [{ symbol: 'IONQ' }], why: 'w', reviewed_on: '2026-01-01', links: [link('L', ['n3', 'up'], ['ph', 'up'])] }]
    const writes = [], called = []
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === 'situation_company_parts' ? parts.filter(x => q.status.$in.includes(x.status)) : name === 'situation_company_nodes' ? [his].filter(n => q.part.$in.includes(n.part)) : [look('IONQ', 'sub_industry:45103010', 9e9)]) }),
        updateOne: async (q, u) => { writes.push({ name, q, u }) }, insertMany: async () => {}, replaceOne: async () => {},
    })
    setParts({ head: async () => HEAD, flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [], basketNames: async () => new Map(),
        earningsRows: async () => [], stories: async () => ({ ok: true, stories: {} }), mainLinks: async (...a) => { called.push('links'); return { ok: true, links: [], cost_usd: 0 } },
        call: async () => { called.push('review'); return { data: { events: [], due: [] } } },
        db: async () => ({ collection: coll }), payer: async () => null, news: async () => [{ title: 'IONQ news', publishedDate: AS_OF }], grade: async () => ({ graded: 0, lost: 0 }), gradeQuestions: async () => 0 })
    const r = await runParts({ asOf: AS_OF, save: true })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.reviewed, [], 'his question is code\'s to answer')
    assert.ok(!called.includes('review'))
    assert.ok(!called.includes('links'), 'the main questions are not linked to his')
    const w = writes.find(x => x.name === 'situation_company_nodes' && x.q.node_id === 'ph')
    assert.ok(p(w.u.$set, 'up') > 0.45, `moved from above: ${p(w.u.$set, 'up')}`)
    // Review 2026-12-07: written back only as read — a node his grades resolved meanwhile is left alone.
    assert.equal(w.q.status, 'live')
    assert.equal(w.q.changed_on, null)
    // Review 2026-12-07: his questions alone never keep the part open (scored, its calls frozen) — it closes, still spread.
    const pw = writes.find(x => x.name === 'situation_company_parts' && x.u.$set?.status === 'closed')
    assert.equal(pw?.q.key, 'pro:IONQ')
})
