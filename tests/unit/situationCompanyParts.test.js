// THE COMPANY PARTS (services/situation/companyParts.js; situation-network-layers.md §8.6): openings under caps, the
// shortlist, the reading's answer checked, one part built (reading → odds → mapping → links), the company scores.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openers, chooseParts, shortlist, factLine, partBranches, readAnswer, ancestors, scoreParts, buildPart, runParts, partLayer, companyCode, _setDeps, CAPS, PICK } from '../../services/situation/companyParts.js'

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

test('chooseParts: open parts keep their places; new ones take the free places under each cap', () => {
    const cands = Array.from({ length: 9 }, (_, i) => ({ key: `ind:${i}`, kind: 'ind' }))
    const openParts = [{ key: 'ind:old1', kind: 'ind' }, { key: 'ind:3', kind: 'ind' }]
    const r = chooseParts(cands, openParts)
    assert.equal(r.keep.length, 2)
    assert.deepEqual(r.open.map(p => p.key), ['ind:0', 'ind:1', 'ind:2', 'ind:4'], 'ind:3 is open already; 6 − 2 = 4 free')
    assert.equal(r.keep.length + r.open.length, CAPS.ind)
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

test('buildPart fails, its cost counted, when the reading gives nothing usable; runParts dry writes nothing', async () => {
    deps({ call: async () => ({ data: { picked: [], questions: [] } }) })
    const part = openers({ industries: head.industries }).find(p => p.kind === 'ind')
    const r = await buildPart(part, { asOf: AS_OF, head, looks: [look('AGNC', 'sub_industry:40204010', 1e10)], flags: {} })
    assert.equal(r.ok, false)
    assert.match(r.reason, /0 companies/)
    deps()
    let wrote = false
    _setDeps({ head: async () => head, flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [],
        db: async () => ({ collection: () => ({ find: () => ({ toArray: async () => [look('AGNC', 'sub_industry:40204010', 1e10)] }), updateOne: async () => { wrote = true }, insertMany: async () => { wrote = true } }) }) })
    const d = await runParts({ asOf: AS_OF, save: false })
    assert.deepEqual([d.ok, d.opened.length, wrote], [true, 1, false])
    assert.equal(d.scores.get('ind:sub_industry:40204010')[0].code, 'C_AGNC')
})
