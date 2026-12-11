// THE COMPANY PARTS (services/situation/companyParts.js; situation-network-layers.md §8.6): openings under caps, the
// shortlist, the reading's answer checked, one part built (reading → odds → mapping → links), the company scores.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openers, openerText, shortlist, factLine, partBranches, readAnswer, ancestors, scoreParts, buildPart, runParts, scoreDaily, partLayer, _setDeps, PICK, closeVerdict, reviewPart, dropFallen, CLOSE_QUIET_WEEKS, listParts, networkBranches, mapPart } from '../../services/situation/companyParts.js'
import { companyCode } from '../../services/situation/entities.js'

// The companies' GICS chains (absolute-odds.md): none here — a company is its market and its own move.
_setDeps({ chains: async (symbols) => new Map((symbols ?? []).map(s => [`C_${String(s).toUpperCase()}`, []])) })

// The parts' own openings, follow-ups and stories were deleted on 2026-12-05 (prometheus-company-layer.md §11): buildPart
// stays (a user's Forecast question opens its part with it); runParts reviews, closes, spreads and scores.

const AS_OF = '2026-11-27'
const row = (code, p_win, p_lose, extra = {}) => ({ level: 'sub_industry', code, name: `Ind ${code}`, p_win, p_lose, open: true, held: { p_win, p_lose }, paths: [], ...extra })
const look = (symbol, basket, cap, extra = {}) => ({ symbol, name: `${symbol} Inc`, basket, cap, k8: [], ...extra })

test('openers: calls strongest first, then from-below baskets not called; themes; big events then triage passes (beyond first), one a company', () => {
    const industries = [row('20104020', 0.83, 0.15), row('40204010', 0.04, 0.95), row('45102010', 0.5, 0.3), row('T_quantum', 0.7, 0.1)]
    const flags = { from_below: [{ basket: 'sub_industry:40204010', signals: [] }, { basket: 'sub_industry:25302010', signals: [] }],
        big: [{ symbol: 'CRWD', basket: 'b', kind: 'takeover' }, { symbol: 'ZS', basket: 'b', kind: 'takeover' }],
        surprising: [{ symbol: 'NOVT', kind: 'insider_first', day: 'd' }, { symbol: 'SNEX', kind: 'move', day: 'd' }, { symbol: 'ZS', kind: 'move', day: 'd' }],
        triage: { verdicts: [{ symbol: 'NOVT', kind: 'insider_first', day: 'd', pass: true, beyond: false }, { symbol: 'SNEX', kind: 'move', day: 'd', pass: true, beyond: true }, { symbol: 'ZS', kind: 'move', day: 'd', pass: true, beyond: true }] } }
    const o = openers({ industries, flags, themes: [{ code: 'T_quantum', name: 'Quantum', members: [{ symbol: 'IONQ' }] }] })
    assert.deepEqual(o.filter(x => x.kind === 'ind').map(x => `${x.key} ${x.source}`), ['ind:sub_industry:40204010 call', 'ind:sub_industry:20104020 call', 'ind:sub_industry:25302010 below'])
    assert.deepEqual(o.filter(x => x.kind === 'theme').map(x => x.key), ['theme:T_quantum'])
    assert.deepEqual(o.filter(x => x.kind === 'co').map(x => `${x.symbol} ${x.source}`), ['CRWD big', 'ZS big', 'SNEX surprise', 'NOVT surprise'])
    const withPaths = openers({ industries: [row('45103010', 0.2, 0.3, { paths: [{ node_id: 'n9', option: 'yes' }] })], flags: { big: [{ symbol: 'CRWD', basket: 'sub_industry:45103010' }] } })
    assert.deepEqual(withPaths.find(x => x.kind === 'co').paths, [{ node_id: 'n9', option: 'yes' }], 'a single company gets its basket\'s branches')
})

test('openers: a theme heating up opens first among the themes, said in its opening', () => {
    const themes = [{ code: 'T_a', name: 'A', members: [{ symbol: 'X' }] }, { code: 'T_q', name: 'Quantum', members: [{ symbol: 'IONQ' }] }]
    const o = openers({ industries: [], flags: { heat: [{ code: 'T_q', signals: [{ signal: '1.01', showing: ['IONQ', 'RGTI', 'QBTS'], on_file: 6 }] }] }, themes })
    assert.deepEqual(o.map(p => `${p.key} ${p.source}`), ['theme:T_q heat', 'theme:T_a theme'])
    assert.match(openerText(o[0]), /THEME Quantum, HEATING UP this week \(8-K 1\.01 \(material agreement\) at 3 of 6 members: IONQ, RGTI, QBTS\)/)
})

test('shortlist: an industry marked first then the largest; a single company and its largest peers; a theme its members', () => {
    const B = 'sub_industry:1', looks = [look('BIG', B, 9e10), look('MID', B, 5e10), look('SMALL', B, 1e9), look('ILL', B, 8e10, { illiquid: true }), look('OUT', 'sub_industry:2', 1e11)]
    const flags = { surprising: [{ symbol: 'SMALL' }] }
    assert.deepEqual(shortlist({ kind: 'ind', basket: B }, looks, flags).map(d => d.symbol), ['SMALL', 'BIG', 'MID'])
    assert.deepEqual(shortlist({ kind: 'co', basket: B, symbol: 'SMALL' }, looks, flags).map(d => d.symbol), ['SMALL', 'BIG', 'MID'])
    assert.deepEqual(shortlist({ kind: 'theme', members: ['OUT', 'MID', 'NOPE'] }, looks, flags).map(d => d.symbol), ['OUT', 'MID'])
})

test('factLine puts the look in one line; partLayer is the basket\'s sector, a theme the macro layer', () => {
    const d = look('TROX', 'sub_industry:15101050', 2.1e9, { price: { rel5: -0.259, z: -3.3 }, eps: { last: { date: '2026-10-29', surprise: -0.4 }, next: '2027-02-19' }, guidance: { release: '2026-10-29', direction: 'cut' }, insider: { buys_90d: 2, last_buy: '2026-11-03' }, k8: [{ day: '2026-06-01', items: ['2.05'] }, { day: '2026-10-29', items: ['2.02'] }] })
    const f = factLine(d, AS_OF)
    assert.match(f, /TROX TROX Inc \(cap \$2\.1B\); 5 days vs its industry -25\.9% \(-3\.3σ of its own weeks\); last EPS 2026-10-29: missed by 40%, next 2027-02-19; guidance in its 2026-10-29 release: cut; insider buys in 90 days: 2 \(last 2026-11-03\); 8-Ks in the last year: 2\.05 layoffs or exit costs/)
    assert.equal(partLayer({ kind: 'ind', basket: 'sub_industry:15101050' }), '15')
    assert.equal(partLayer({ kind: 'theme' }, [{ basket: 'sub_industry:45301020' }]), 'macro')
})

const head = {
    run: { run_id: 'run_1', as_of: AS_OF },
    nodes: [
        { node_id: 'n1', question: 'Do mortgage rates fall below 6% by June?', tree: 't', layer: 'macro', status: 'live', resolve_by: '2027-06-30', options: [{ key: 'yes', label: 'Yes', p: 0.3, effects: [] }, { key: 'no', label: 'No', p: 0.7, effects: [] }] },
        { node_id: 'n2', question: 'Does the Fed cut in March?', tree: 't', layer: 'macro', status: 'live', given: { node_id: 'n1', option: 'yes' }, resolve_by: '2027-03-20', options: [{ key: 'yes', label: 'Yes', p: 0.6, effects: [] }, { key: 'no', label: 'No', p: 0.4, effects: [] }] },
    ],
    links: [], industries: [row('40204010', 0.04, 0.95, { paths: [{ node_id: 'n2', option: 'yes' }] })],
}

test('partBranches: the call\'s paths, then their siblings, live only; ancestors walk up the main chain', () => {
    const b = partBranches({ paths: [{ node_id: 'n2', option: 'yes' }, { node_id: 'gone', option: 'x' }] }, head)
    assert.deepEqual(b.map(x => `${x.node_id}|${x.option}`), ['n2|yes', 'n2|no'])
    assert.deepEqual(ancestors([{ given: { q: 'n2', option: 'yes' } }], head).map(n => n.node_id), ['n2', 'n1'])
})

test('readAnswer: picks only from the shortlist; questions only about picked companies, under a listed branch or alone, within the limit', () => {
    const part = { key: 'ind:sub_industry:40204010', kind: 'ind', basket: 'sub_industry:40204010' }
    const shortlisted = [look('AGNC', part.basket, 1e10), look('NLY', part.basket, 1.2e10)]
    const branches = [{ node_id: 'n2', option: 'yes' }]
    const data = { picked: [{ symbol: 'agnc', exposure: 'all agency MBS' }, { symbol: 'XXX', exposure: 'not listed' }, { symbol: 'NLY', exposure: 'mostly agency' }],
        questions: [
            { question: 'Does AGNC cut its dividend by March 31, 2027?', options: [{ key: 'Yes cut', label: 'Yes' }, { key: 'no', label: 'No' }], under: 1, about: ['AGNC'], impact: 'high', months: 4, why: 'w' },
            { question: 'Does XXX fail?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: null, about: ['XXX'], impact: 'high', months: 4, why: 'not picked' },
            { question: 'One option only?', options: [{ key: 'yes', label: 'Yes' }], under: null, about: ['NLY'], impact: 'low', months: 2, why: 'bad' },
            { question: 'Does NLY raise capital by June 30, 2027?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: 9, about: ['NLY'], impact: 'medium', months: 7, why: 'w' },
        ] }
    const r = readAnswer(data, part, { branches, shortlisted })
    assert.deepEqual(r.picked.map(p => p.symbol), ['AGNC', 'NLY'])
    assert.deepEqual(r.questions.map(q => [q.question.slice(0, 12), q.given?.q ?? null, q.layer, q.industries.join()]), [['Does AGNC cu', 'n2', '40', 'C_AGNC'], ['Does NLY rai', null, '40', 'C_NLY']])
    assert.equal(r.questions[0].options[0].key, 'yes_cut')
    assert.ok(r.picked.length <= PICK)
    const co = readAnswer({ picked: [{ symbol: 'NLY', exposure: 'peer' }], questions: [] }, { key: 'co:AGNC', kind: 'co', symbol: 'AGNC', basket: part.basket }, { branches, shortlisted })
    assert.deepEqual(co.picked.map(p => p.symbol), ['AGNC', 'NLY'], 'a single company is always in its own part')
})

test('scoreParts: company effects only, sampled with the main network; a branch\'s odds carry into the questions under it', () => {
    const cq = { node_id: 'c1', part: 'ind:x', question: 'Does AGNC cut its dividend?', tree: 'ind_x', layer: '40', status: 'live', given: { node_id: 'n2', option: 'yes' }, resolve_by: '2027-03-31',
        options: [{ key: 'yes', label: 'Yes', p: 0.9, effects: [{ code: 'C_AGNC', direction: 'down', bucket: 'large' }] }, { key: 'no', label: 'No', p: 0.1, effects: [] }] }
    const parts = [{ key: 'ind:x', picked: [{ symbol: 'AGNC' }] }]
    const s = scoreParts(head, parts, [cq], [], new Map([['AGNC', 'AGNC Investment']])).get('ind:x')
    assert.equal(s.length, 1)
    assert.equal(s[0].code, companyCode('AGNC'))
    // Reached only when n1 → yes (30%) and n2 → yes (60%): ~18% × 90% ≈ 16% to lose.
    assert.ok(s[0].p_lose > 0.12 && s[0].p_lose < 0.2, `p_lose ${s[0].p_lose}`)
    assert.equal(s[0].call, null)
})

function deps(overrides = {}) {
    const calls = []
    _setDeps({
        payer: async () => null, profile: async (s) => ({ description: `${s} does things` }), readingSystem: () => 'R', mapSystem: () => 'M',
        earningsRows: async () => [], grow: async () => ({ ok: true, nodes: [], added: [], links: [], ended: 0, eps: null, gaps: [], cost_usd: 0 }),
        stories: async () => ({ ok: true, stories: {} }), contract: async () => ({ ok: true, added: [], contract: null, extra_usd: 0, gaps: [] }), mainLinks: async () => ({ ok: true, links: [], cost_usd: 0 }),
        call: async (a) => {
            calls.push(a.systemPrompt)
            if (a.systemPrompt === 'R') return { data: { picked: [{ symbol: 'AGNC', exposure: 'all agency MBS' }], questions: [{ question: 'Does AGNC cut its dividend by March 31, 2027?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: 1, about: ['AGNC'], impact: 'high', months: 4, why: 'w' }] } }
            return { data: { branches: [{ branch: 1, effects: [{ code: 'C_AGNC', direction: 'down', bucket: 'large', starts: 'now', lasts: 'months', why: 'income falls' }] }, { branch: 2, effects: [] }] } }
        },
        odds: async ({ questions, only }) => ({ ok: true, odds: new Map(questions.filter(q => only.has(q.id)).map(q => [q.id, { p: [0.4, 0.6], signposts: {}, resolve_by: '2027-03-31', lag: null, confidence: 'high', reasoning: 'r' }])), gaps: [], cost_usd: 0.05 }),
        links: async () => ({ ok: true, links: [{ link_id: 'l1', from: { node_id: 'n1', option: 'yes' }, to: { node_id: 'x', option: 'yes' }, shift: 0.3 }], cost_usd: 0.02 }),
        ...overrides,
    })
    return calls
}

test('buildPart: reading → odds (the chain above shown, only the part\'s answered) → mapping onto C_ codes → links; nothing saved', async () => {
    let shown = null
    const calls = deps({ odds: async (o) => { shown = o; return { ok: true, odds: new Map([[o.questions.at(-1).id, { p: [0.4, 0.6], signposts: {}, resolve_by: '2027-03-31', lag: null, confidence: 'high', reasoning: 'r' }]]), gaps: [], cost_usd: 0.05 } } })
    const part = openers({ industries: head.industries }).find(p => p.kind === 'ind')
    const looks = [look('AGNC', 'sub_industry:40204010', 1e10)]
    const r = await buildPart(part, { asOf: AS_OF, head, looks, flags: {} })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(shown.questions.map(q => q.id).sort(), ['ind:sub_industry:40204010#1', 'n1', 'n2'], 'the parent branch and the question above it are shown')
    assert.deepEqual([...shown.only], ['ind:sub_industry:40204010#1'])
    assert.equal(r.nodes.length, 1)
    assert.deepEqual(r.nodes[0].given, { node_id: 'n2', option: 'yes' })
    assert.equal(r.nodes[0].part, part.key)
    assert.deepEqual(r.nodes[0].options[0].effects.map(e => `${e.code} ${e.direction}`), ['C_AGNC down'])
    assert.deepEqual(r.part.picked.map(p => p.symbol), ['AGNC'])
    assert.equal(calls.filter(c => c === 'M').length >= 1, true)
    assert.ok(r.cost_usd >= 0.07)
})

test('buildPart fails, its cost counted, when the reading gives nothing usable; runParts dry opens nothing and writes nothing', async () => {
    deps({ call: async () => ({ data: { picked: [], questions: [] } }) })
    const part = openers({ industries: head.industries }).find(p => p.kind === 'ind')
    const r = await buildPart(part, { asOf: AS_OF, head, looks: [look('AGNC', 'sub_industry:40204010', 1e10)], flags: {} })
    assert.equal(r.ok, false)
    assert.match(r.reason, /0 companies/)
    deps()
    let wrote = false
    _setDeps({ basketNames: async () => new Map(), head: async () => head, flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [],
        db: async () => ({ collection: () => ({ find: () => ({ toArray: async () => [look('AGNC', 'sub_industry:40204010', 1e10)] }), updateOne: async () => { wrote = true }, insertMany: async () => { wrote = true } }) }) })
    const d = await runParts({ asOf: AS_OF, save: false })
    // An industry CALLED this week no longer opens a part of the network's own (2026-12-05): the house analyst's runs do.
    assert.deepEqual([d.ok, d.candidates, d.opened, wrote], [true, 1, undefined, false])
    assert.equal(d.scores.size, 0)
})

test('listParts: open and running parts, industries → themes → companies, open before closed; companies with their score; questions by date, dropped out', async () => {
    const parts = [
        { key: 'co:CRWD', kind: 'co', source: 'big', status: 'open', symbol: 'CRWD', opened_on: '2026-11-23', why: 'takeover', picked: [{ symbol: 'CRWD', exposure: 'the target' }], scores: { as_of: AS_OF, rows: [{ symbol: 'CRWD', p_win: 0.7, p_lose: 0.1, call: 'win' }] } },
        { key: 'ind:old', kind: 'ind', status: 'closed', opened_on: '2026-10-01', closed_on: AS_OF, closed_why: 'quiet', picked: [] },
        { key: 'ind:new', kind: 'ind', status: 'open', opened_on: '2026-11-23', picked: [{ symbol: 'AGNC', exposure: 'all MBS' }] },
    ]
    const nodes = [cnode('c2', 'co:CRWD', { resolve_by: '2027-06-30' }), cnode('c1', 'co:CRWD', { resolve_by: '2027-01-31', first_p: { yes: 0.4, no: 0.6 } })]
    _setDeps({ db: async () => ({ collection: (n) => ({ find: () => ({ toArray: async () => (n === 'situation_company_parts' ? parts : n === 'situation_company_nodes' ? nodes : [{ symbol: 'CRWD', name: 'CrowdStrike' }]) }) }) }) })
    const { parts: shown } = await listParts()
    assert.deepEqual(shown.map(p => p.key), ['ind:new', 'ind:old', 'co:CRWD'])
    const co = shown[2]
    assert.deepEqual(co.companies, [{ symbol: 'CRWD', name: 'CrowdStrike', exposure: 'the target', p_win: 0.7, p_lose: 0.1, call: 'win' }])
    assert.deepEqual(co.questions.map(q => q.node_id), ['c1', 'c2'])
    assert.deepEqual(co.questions[0].options[0], { key: 'yes', label: 'Yes', p: 0.5, first: 0.4, effects: [{ symbol: 'AGNC', direction: 'down', bucket: 'large' }] })
    assert.equal(shown[0].companies[0].call, null, 'not scored yet')
})

test('networkBranches: the main questions behind the part, every option, except a branch a company question hangs under', () => {
    const branches = partBranches({ paths: [{ node_id: 'n2', option: 'yes' }] }, head)
    const nodes = [{ node_id: 'c1', given: { node_id: 'n2', option: 'yes' }, options: [] }]
    assert.deepEqual(networkBranches(nodes, head, branches).map(b => `${b.node_id}|${b.option}|${b.network}`), ['n2|no|true'], 'n2 → yes is carried by c1')
    assert.deepEqual(networkBranches([], head, branches).map(b => `${b.node_id}|${b.option}`), ['n2|yes', 'n2|no'])
    assert.match(networkBranches([], head, branches)[0].after ?? '', /mortgage rates/i, 'its chain above is shown')
})

test('mapPart: the part\'s branches and the network\'s in one mapping, relative to the industry; the network\'s effects kept apart; scoreParts counts them', async () => {
    let user = null
    deps({ call: async (a) => { user = a.user; return { data: { branches: [
        { branch: 1, effects: [{ code: 'C_AGNC', direction: 'down', bucket: 'large', starts: 'now', lasts: 'months', why: 'w' }] },
        { branch: 2, effects: [] },
        { branch: 3, effects: [{ code: 'C_BXMT', direction: 'up', bucket: 'medium', starts: 'now', lasts: 'quarters', why: 'floating-rate income rises while its peers\' falls' }] },
        { branch: 4, effects: [] }] } } } })
    const own = [cnode('c1', 'ind:x', { given: null })]
    const targets = [{ symbol: 'AGNC', name: 'AGNC', basket: 'sub_industry:40204010', exposure: 'agency MBS', fact: 'f' }, { symbol: 'BXMT', name: 'Blackstone Mortgage', basket: 'sub_industry:40204010', exposure: 'floating CRE loans', fact: 'f' }]
    const branches = partBranches({ paths: [{ node_id: 'n2', option: 'yes' }] }, head)
    const m = await mapPart(own, targets, { head, branches, names: new Map([['sub_industry:40204010', 'Mortgage REITs']]) })
    assert.equal(m.ok, true)
    assert.match(user, /C_BXMT Blackstone Mortgage \(industry: Mortgage REITs\)/)
    assert.match(user, /3\. \[network\] \[after .*\] "Does the Fed cut in March\?" → Yes/)
    assert.deepEqual(m.nodes[0].options[0].effects.map(e => e.code), ['C_AGNC'])
    assert.deepEqual(m.network, [{ node_id: 'n2', option: 'yes', effects: [{ code: 'C_BXMT', direction: 'up', bucket: 'medium', why: 'floating-rate income rises while its peers\' falls', starts: 'now', lasts: 'quarters' }] }])
    const parts = [{ key: 'ind:x', picked: [{ symbol: 'BXMT' }], network: m.network }, { key: 'theme:y', picked: [{ symbol: 'BXMT' }], network: m.network }]
    const s = scoreParts(head, parts, [], [], new Map())
    // BXMT gains only when n1 → yes (30%) and then n2 → yes (60%): ~18%; one effect, not two, though in two parts.
    const row = s.get('ind:x')[0]
    assert.ok(row.p_win > 0.13 && row.p_win < 0.23, `p_win ${row.p_win}`)
    assert.equal(row.p_lose, 0)
})

// ─── 5d: the weekly review and closing ───
const cnode = (id, part, extra = {}) => ({ node_id: id, part, question: `Q ${id}?`, tree: 'p', layer: '40', status: 'live', asked_on: '2026-11-23', resolve_by: '2027-03-31',
    options: [{ key: 'yes', label: 'Yes', p: 0.5, effects: [{ code: 'C_AGNC', direction: 'down', bucket: 'large' }] }, { key: 'no', label: 'No', p: 0.5, effects: [] }], ...extra })

test('closeVerdict: an industry after 2 quiet weeks (a week in the openings resets it); a theme no longer live; a company with nothing left', () => {
    const ind = { key: 'ind:a', kind: 'ind' }
    assert.deepEqual(closeVerdict(ind, { candidateKeys: new Set() }), { close: false, why: null, quiet_weeks: 1 })
    assert.equal(closeVerdict({ ...ind, quiet_weeks: 1 }, { candidateKeys: new Set() }).close, true)
    assert.deepEqual(closeVerdict({ ...ind, quiet_weeks: 1 }, { candidateKeys: new Set(['ind:a']) }).quiet_weeks, 0)
    assert.equal(CLOSE_QUIET_WEEKS, 2)
    assert.equal(closeVerdict({ kind: 'theme', code: 'T_q' }, { liveThemes: new Set(['T_q']) }).close, false)
    assert.equal(closeVerdict({ kind: 'theme', code: 'T_q' }, { liveThemes: new Set() }).close, true)
    assert.equal(closeVerdict({ kind: 'co' }, { liveCount: 1 }).close, false)
    assert.equal(closeVerdict({ kind: 'co' }, { liveCount: 0 }).close, true)
})

test('reviewPart: the update on the part\'s questions — moves and resolutions applied, new questions skipped (v1); no news and nothing due: no call', async () => {
    let asked = null, n = 0
    const nodes = [cnode('c1', 'ind:x'), cnode('c2', 'ind:x', { resolve_by: '2026-11-25' })]
    _setDeps({ payer: async () => null, updateSystem: () => 'U',
        news: async () => [{ symbol: 'AGNC', title: 'AGNC holds its dividend', publishedDate: '2026-11-26 10:00:00', url: 'u1' }],
        check: async (items) => ({ ok: true, checks: items.map(() => ({ fits: true, unforeseen: null, before_asked: false })), cost_usd: 0.01 }),
        call: async (a) => { asked = a; n++; return { data: {
            events: [{ articles: [1], summary: 's', reasoning: 'r', decision: 'moves_option', node: 1, probabilities: [{ option: 'yes', value: 0.2 }, { option: 'no', value: 0.8 }], new_option: null, resolution: null, new_question: null, outside: null },
                { articles: [1], summary: 'a new one', reasoning: 'r', decision: 'new_question', node: null, probabilities: [], new_option: null, resolution: null, new_question: { question: 'New?', tree: 'p', options: [{ key: 'a', label: 'A', signpost: 's' }, { key: 'b', label: 'B', signpost: 's' }], probabilities: [{ option: 'a', value: 0.5 }, { option: 'b', value: 0.5 }], impact: 'low', uncertainty: 'low', why: 'w', resolve_by: '2027-01-01', lag_days: { min: 0, max: 1 } }, outside: null }],
            signposts_fired: [], due: [{ node: 2, resolved: true, option: 'no', evidence: 'no cut was announced', new_resolve_by: null }] } } } })
    const r = await reviewPart({ key: 'ind:x', why: 'opened', picked: [{ symbol: 'AGNC' }] }, nodes, { asOf: AS_OF })
    assert.equal(r.ok, true, r.reason)
    assert.match(asked.user, /A COMPANY PART \(ind:x\)/)
    assert.match(asked.user, /AGNC holds its dividend/)
    assert.deepEqual(r.moved, ['c1'])
    assert.deepEqual(r.nodes.find(x => x.node_id === 'c1').options.map(o => o.p), [0.2, 0.8])
    assert.deepEqual(r.resolved.map(x => `${x.node_id} ${x.option}`), ['c2 no'])
    assert.equal(r.nodes.length, 2, 'the new question is not added')
    assert.deepEqual(r.skipped.map(s => s.decision), ['new_question'])
    _setDeps({ news: async () => [] })
    const quiet = await reviewPart({ key: 'ind:x', picked: [{ symbol: 'AGNC' }] }, [cnode('c1', 'ind:x')], { asOf: AS_OF })
    assert.deepEqual([quiet.ok, quiet.cost_usd, n], [true, 0, 1], 'no articles and nothing due: no call')
})

test('dropFallen: THE MAIN RULE — under an answer that did not happen, or a question gone, dropped with what hangs under it; under the one that did, it stands', () => {
    const h = { nodes: [{ ...head.nodes[1], status: 'resolved', resolved: { option: 'no' } }, head.nodes[0]] }
    const r = dropFallen(h, [cnode('c1', 'p', { given: { node_id: 'n2', option: 'yes' } }), cnode('c2', 'p', { given: { node_id: 'c1', option: 'yes' } }), cnode('c3', 'p')])
    assert.deepEqual(r.dropped.sort(), ['c1', 'c2'])
    assert.deepEqual(r.cnodes.map(n => `${n.node_id} ${n.status}`), ['c1 dropped', 'c2 dropped', 'c3 live'])
    // A fresh build: the branch's question is gone from the head → its condition is gone: dropped, with what hangs under it
    // (one-source.md §2.6, Roy 2026-12-07 — no more "stands alone").
    const fresh = dropFallen({ nodes: [{ ...head.nodes[0], node_id: 'new1' }] }, [cnode('c1', 'p', { given: { node_id: 'n2', option: 'yes' } }), cnode('c2', 'p', { given: { node_id: 'c1', option: 'yes' } })])
    assert.deepEqual(fresh.dropped.sort(), ['c1', 'c2'])
    assert.equal(fresh.unhung, undefined)
    // Under the answer that happened (the NVDA example: "will it be the previous CEO?" under "nominates"): it stands.
    const kept = dropFallen({ nodes: [{ ...head.nodes[1], status: 'resolved', resolved: { option: 'yes' } }] }, [cnode('c1', 'p', { given: { node_id: 'n2', option: 'yes' } })])
    assert.deepEqual([kept.dropped, kept.cnodes[0].status, kept.cnodes[0].given], [[], 'live', { node_id: 'n2', option: 'yes' }])
})

test('runParts saved: reviews the parts with live questions, closes a quiet industry (its questions run on), a company with none left is gone; scores only open parts', async () => {
    const parts = [
        { key: 'ind:quiet', kind: 'ind', status: 'open', quiet_weeks: 1, picked: [{ symbol: 'AGNC' }], why: 'w', reviewed_on: '2026-11-16' },
        { key: 'co:DONE', kind: 'co', status: 'open', symbol: 'DONE', picked: [{ symbol: 'DONE' }], why: 'w' },
        { key: 'theme:T_q', kind: 'theme', code: 'T_q', status: 'open', picked: [{ symbol: 'IONQ' }], why: 'w', reviewed_on: AS_OF },
    ]
    const cn = [cnode('c1', 'ind:quiet'), cnode('c9', 'co:DONE', { status: 'resolved', resolved: { option: 'no' } }), cnode('t1', 'theme:T_q')]
    const writes = []
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === 'situation_company_parts' ? parts.filter(p => q.status.$in.includes(p.status)) : name === 'situation_company_nodes' ? cn.filter(n => q.part.$in.includes(n.part)) : [look('AGNC', 'sub_industry:40204010', 1e10)]) }),
        updateOne: async (q, u) => { writes.push({ name, q, u }) }, insertMany: async () => {}, replaceOne: async (q, d) => { writes.push({ name, q, u: { $set: d } }) },
    })
    const reviewed = []
    _setDeps({ head: async () => ({ ...head, industries: [] }), flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [{ code: 'T_q', name: 'Q', members: [] }],
        earningsRows: async () => [], grow: async () => ({ ok: true, nodes: [], added: [], links: [], ended: 0, eps: null, gaps: [], cost_usd: 0 }),
        stories: async () => ({ ok: true, stories: {} }), contract: async () => ({ ok: true, added: [], contract: null, extra_usd: 0, gaps: [] }), mainLinks: async () => ({ ok: true, links: [], cost_usd: 0 }),
        db: async () => ({ collection: coll }), payer: async () => null, updateSystem: () => 'U', news: async () => [], check: async () => ({ ok: true, checks: [], cost_usd: 0 }), grade: async () => ({ graded: 3, lost: 0 }), gradeQuestions: async () => 0,
        call: async (a) => { reviewed.push(a.user); return { data: { events: [], signposts_fired: [], due: [] } } } })
    const r = await runParts({ asOf: AS_OF, save: true })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.reviewed.map(x => x.key), ['ind:quiet'], 'the theme was reviewed today already; the company has no live question')
    assert.deepEqual(r.closed, ['ind:quiet'])
    assert.deepEqual(r.gone, ['co:DONE'])
    assert.deepEqual(r.kept, ['theme:T_q'])
    assert.deepEqual([...r.scores.keys()], ['theme:T_q'])
    assert.ok(writes.some(w => w.q.key === 'ind:quiet' && w.u.$set.status === 'closed' && w.u.$set.reviewed_on === AS_OF))
    assert.ok(writes.some(w => w.q.key === 'co:DONE' && w.u.$set.status === 'gone'))
    assert.equal(reviewed.length, 0, 'no news and nothing due: no call')
    assert.deepEqual(r.grades, { frozen: r.scores.get('theme:T_q').filter(x => x.call).length, questions: 0, graded: 3, lost: 0 }, 'the week\'s calls frozen, then the old ones graded')
})

test('THE DAILY SCORE (Roy, 2026-12-08): code only, every open part on today\'s read — scores + a history row; the week\'s baseline kept once, never moved', async () => {
    const cq = { node_id: 'c1', part: 'ind:x', question: 'Does AGNC cut its dividend?', tree: 'ind_x', layer: '40', status: 'live', given: { node_id: 'n2', option: 'yes' }, resolve_by: '2027-03-31',
        options: [{ key: 'yes', label: 'Yes', p: 0.9, effects: [{ code: 'C_AGNC', direction: 'down', bucket: 'large' }] }, { key: 'no', label: 'No', p: 0.1, effects: [] }] }
    const weekly = { as_of: '2026-12-07', head: 'run_0', rows: [{ code: 'C_AGNC', p_win: 0.2, p_lose: 0.3 }] }
    const parts = [{ key: 'ind:x', status: 'open', picked: [{ symbol: 'AGNC' }], links: [], scores: weekly }]
    const sets = [], history = []
    const db = { collection: (n) => ({
        find: () => ({ toArray: async () => (n === 'situation_company_parts' ? parts : n === 'situation_company_nodes' ? [cq] : [{ symbol: 'AGNC', name: 'AGNC Investment' }]) }),
        updateOne: async (q, u) => sets.push([q.key, u.$set]),
        replaceOne: async (q, d) => history.push([n, d]),
    }) }
    let modelCalls = 0
    _setDeps({ head: async () => head, db: async () => db, call: async () => { modelCalls++; return {} } })
    const r = await scoreDaily({ asOf: '2026-12-09' })
    assert.deepEqual([r.ok, r.parts, r.companies, modelCalls], [true, 1, 1, 0])
    const [key, set] = sets[0]
    assert.equal(key, 'ind:x')
    assert.equal(set.scores.as_of, '2026-12-09')
    assert.ok(set.scores.rows[0].p_lose > 0.12, 'scored on today\'s read')
    assert.deepEqual(set.scores_week, weekly, 'the weekly score becomes the week\'s baseline, once')
    assert.equal('scores_prev' in set, false, 'last week\'s baseline is the weekly run\'s, never moved daily')
    assert.deepEqual(history.map(([n, d]) => [n, d._id, d.daily]), [['situation_company_scores', 'ind:x|C_AGNC|2026-12-09', true]], 'marked daily: the trend read takes the weekly rows only')
    // A part that already holds its week's baseline keeps it.
    parts[0].scores_week = weekly
    sets.length = 0
    await scoreDaily({ asOf: '2026-12-10' })
    assert.equal('scores_week' in sets[0][1], false)
    _setDeps({ head: async () => null })
    assert.equal((await scoreDaily({ asOf: '2026-12-10' })).ok, false, 'no network read: nothing scored')
})
