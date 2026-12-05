// THE COMPANY FOLLOW-UPS AND EARNINGS QUESTIONS (services/situation/companyGrow.js, companyEarnings.js; Roy 2026-11-29):
// the EPS question written and answered by code, the weekly grow of a part (answered first, then live answers, in its
// room), the review never answering an EPS question, runParts growing before it closes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextReport, epsBand, epsQuestion, neededEps, epsOption, reportedRow, resolveEps, surpriseLine, isEps, epsTaken, _setDeps as setEarnings } from '../../services/situation/companyEarnings.js'
import { triageHits } from '../../services/situation/scorecard.js'
import { partLevel, growBranches, growPrompt, growPart, chainOf, _setDeps as setGrow, PER_ANSWER } from '../../services/situation/companyGrow.js'
import { shapeCompanyQuestion, asksEps, ownLive, reviewPart, buildPart, runParts, closeVerdict, _setDeps as setParts, MAX_QUESTIONS, GROW_SHARE } from '../../services/situation/companyParts.js'
import { resolve } from '../../services/situation/propagate.js'

// The parts' own writing (openings, follow-ups, stories) is off in the app since 2026-12-05 (prometheus-company-layer.md §11;
// deleted in its step 6); these tests still cover it while the code stands.
setParts({ layer: async () => false })

// The company contract (companyContract.js) and the main questions' links are stubbed here: their own tests drive them.
const NO_CONTRACT = async () => ({ ok: true, added: [], contract: null, extra_usd: 0, gaps: [] })
setGrow({ contract: NO_CONTRACT })
setParts({ stories: async () => ({ ok: true, stories: {} }), contract: NO_CONTRACT, mainLinks: async () => ({ ok: true, links: [], cost_usd: 0 }) })

const AS_OF = '2026-11-29'
const part = { key: 'co:DAL', kind: 'co', symbol: 'DAL', basket: 'sub_industry:20302010', why: 'THE OPENING: a SINGLE COMPANY, DAL', picked: [{ symbol: 'UAL', exposure: 'peer' }, { symbol: 'DAL', exposure: 'the company' }] }
const rows = [
    { symbol: 'DAL', date: '2027-01-14', epsEstimated: 1.23, epsActual: null },
    { symbol: 'DAL', date: '2027-04-10', epsEstimated: 0.5, epsActual: null },
    { symbol: 'DAL', date: '2026-10-09', epsEstimated: 1.5, epsActual: 1.71 },
]
const cnode = (id, extra = {}) => ({ node_id: id, part: 'co:DAL', question: `Q ${id}?`, tree: 'co_dal', layer: '20', status: 'live', impact: 'medium', asked_on: '2026-11-23', resolve_by: '2027-03-31',
    options: [{ key: 'yes', label: 'Yes', p: 0.7, effects: [{ code: 'C_DAL', direction: 'up', bucket: 'medium' }] }, { key: 'no', label: 'No', p: 0.3, effects: [{ code: 'C_DAL', direction: 'down', bucket: 'small' }] }], ...extra })
const epsNode = (id, extra = {}) => cnode(id, { question: 'What EPS does DAL report?', resolve_by: '2027-01-21', earnings: { kind: 'eps', symbol: 'DAL', report_on: '2027-01-14', estimate: 1.23, lo: 1.17, hi: 1.29 },
    options: [{ key: 'beats', label: 'Above', p: 0.4, effects: [] }, { key: 'in_line', label: 'Within', p: 0.35, effects: [] }, { key: 'misses', label: 'Below', p: 0.25, effects: [] }], ...extra })

// ─── companyEarnings ───
test('nextReport: the soonest report after the date, inside the window, with a consensus and no actual yet', () => {
    assert.deepEqual(nextReport(rows, AS_OF), { date: '2027-01-14', estimate: 1.23 })
    assert.deepEqual(nextReport(rows, '2027-01-20'), { date: '2027-04-10', estimate: 0.5 })
    assert.equal(nextReport(rows, '2026-09-01'), null, 'January is past the 120-day window; October is reported')
})

test('epsBand: 5% of the consensus, never under 2 cents; the question names the number and its three answers', () => {
    assert.deepEqual(epsBand(1.23), { lo: 1.17, hi: 1.29 })
    assert.deepEqual(epsBand(0.1), { lo: 0.08, hi: 0.12 }, 'a small EPS: the 2-cent floor')
    assert.deepEqual(epsBand(-0.5), { lo: -0.52, hi: -0.47 }, 'cents rounded half up')
    const q = epsQuestion(part, { symbol: 'DAL', name: 'Delta Air Lines' }, { date: '2027-01-14', estimate: 1.23 }, '20', AS_OF)
    assert.match(q.question, /DAL \(Delta Air Lines\) report in its results due about 2027-01-14, against the \$1\.23 consensus/)
    assert.deepEqual(q.options.map(o => o.key), ['beats', 'in_line', 'misses'])
    assert.match(q.options[0].label, /Above \$1\.29/)
    assert.deepEqual([q.given, q.about, q.industries, q.earnings.kind, q.months], [null, ['DAL'], ['C_DAL'], 'eps', 2])
})

test('neededEps: none when the part has a live one; else the first candidate reporting inside the window; a gap when none does', async () => {
    setEarnings({ rows: async (s) => (s === 'DAL' ? rows : []) })
    assert.equal((await neededEps(part, [epsNode('e1')], [{ symbol: 'DAL' }], '20', AS_OF)).question, null)
    const r = await neededEps(part, [epsNode('e1', { status: 'resolved' })], [{ symbol: 'UAL' }, { symbol: 'DAL', name: 'Delta' }], '20', AS_OF)
    assert.equal(r.question.earnings.symbol, 'DAL', 'UAL has no report in the window')
    const none = await neededEps(part, [], [{ symbol: 'UAL' }], '20', AS_OF)
    assert.equal(none.question, null)
    assert.match(none.gap, /no picked company reports within 120 days/)
})

test('the code answer: the band decides the option; the actual nearest the report date; waits while missing, a gap past 45 days', async () => {
    assert.deepEqual([epsOption(1.30, { lo: 1.17, hi: 1.29 }), epsOption(1.29, { lo: 1.17, hi: 1.29 }), epsOption(1.1, { lo: 1.17, hi: 1.29 })], ['beats', 'in_line', 'misses'])
    const reported = [{ date: '2027-01-15', epsEstimated: 1.25, epsActual: 1.4 }, { date: '2026-10-09', epsActual: 1.71, epsEstimated: 1.5 }]
    assert.equal(reportedRow(reported, '2027-01-14').date, '2027-01-15')
    setEarnings({ rows: async () => reported })
    const nodes = [epsNode('e1'), cnode('c1')]
    const r = await resolveEps(nodes, '2027-01-16', resolve)
    assert.deepEqual(r.resolved.map(x => `${x.node_id} ${x.option}`), ['e1 beats'], 'measured against the consensus IN the question ($1.23), not FMP\'s later one')
    assert.deepEqual([r.nodes[0].status, r.nodes[0].resolved.by], ['resolved', 'code'])
    assert.match(r.resolved[0].evidence, /reported EPS \$1\.40 on 2027-01-15 against the \$1\.23 consensus/)
    assert.equal(r.nodes[1].status, 'live')
    assert.equal((await resolveEps(nodes, '2027-01-10', resolve)).resolved.length, 0, 'before its report: nothing')
    setEarnings({ rows: async () => [] })
    assert.deepEqual((await resolveEps(nodes, '2027-01-20', resolve)).gaps, [], 'missing, still inside the look window: waits')
    const late = await resolveEps(nodes, '2027-03-15', resolve)
    assert.match(late.gaps[0], /no reported EPS 45 days after 2027-01-14; its EPS question dropped/)
    assert.deepEqual([late.dropped, late.nodes[0].status, late.nodes[0].dropped_on, late.resolved.length], [['e1'], 'dropped', '2027-03-15', 0], 'past its window: dropped, never graded')
})

test('surpriseLine: the company\'s own past reports against the consensus, for the odds', () => {
    const l = surpriseLine({ symbol: 'DAL', eps: { last: { date: 'd', surprise: 0.14 }, history: [{ surprise: -0.08 }, { surprise: 0.02 }, { surprise: 3 }] } })
    assert.equal(l, "DAL's last 4 reports against the consensus: +14%, -8%, +2%, over +100% (2 beat by more than 5%, 1 missed by more than 5%)")
    assert.equal(surpriseLine({ symbol: 'X' }), null)
})

// ─── shaping, the limit, the review ───
test('shapeCompanyQuestion: an earnings flag marks a STORY question; the model\'s EPS-vs-consensus copy is dropped; the EPS one sits beside the limit', () => {
    const at = { branches: [], pickedSet: new Set(['DAL']), layer: '20' }
    const s = shapeCompanyQuestion({ question: 'Does DAL\'s Q4 fuel cost per gallon come in above $2.60?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: null, about: ['DAL'], impact: 'medium', months: 2, why: 'w', earnings: true }, 'x', part, at)
    assert.deepEqual(s.earnings, { kind: 'story', symbol: 'DAL' })
    assert.equal(shapeCompanyQuestion({ question: 'Does DAL beat the EPS consensus in January?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], about: ['DAL'], earnings: true }, 'x', part, at), null)
    assert.equal(asksEps('Does Lilly raise its 2027 revenue guidance?'), false)
    assert.equal(ownLive([epsNode('e1'), cnode('c1'), cnode('c2', { status: 'resolved' })], 'co:DAL'), 1)
    assert.equal(closeVerdict({ kind: 'co' }, { liveCount: ownLive([epsNode('e1')], 'co:DAL') }).close, true, 'the EPS question never keeps a single company open')
})

test('reviewPart: the review moves an EPS question\'s odds but never answers it; its due date alone calls no review', async () => {
    let user = null, calls = 0
    setParts({ payer: async () => null, updateSystem: () => 'U', news: async () => [{ symbol: 'DAL', title: 'Delta pre-announces', publishedDate: '2026-11-28 10:00:00', url: 'u' }],
        check: async (items) => ({ ok: true, checks: items.map(() => ({ fits: true, unforeseen: null, before_asked: false })), cost_usd: 0 }),
        call: async (a) => { user = a.user; calls++; return { data: { events: [
            { articles: [1], summary: 's', reasoning: 'r', decision: 'moves_option', node: 1, probabilities: [{ option: 'beats', value: 0.7 }, { option: 'in_line', value: 0.2 }, { option: 'misses', value: 0.1 }], new_option: null, resolution: null, new_question: null, outside: null },
            { articles: [1], summary: 's', reasoning: 'r', decision: 'resolves', node: 1, probabilities: [], new_option: null, resolution: { option: 'beats', evidence: 'they said so' }, new_question: null, outside: null }],
            signposts_fired: [], due: [{ node: 1, resolved: true, option: 'beats', evidence: 'e', new_resolve_by: null }] } } } })
    const r = await reviewPart(part, [epsNode('e1')], { asOf: AS_OF })
    assert.equal(r.ok, true, r.reason)
    assert.match(user, /Question 1 \(EPS against the consensus\) is answered from the reported numbers by code/)
    assert.deepEqual([r.moved, r.resolved.length, r.nodes[0].status], [['e1'], 0, 'live'])
    setParts({ news: async () => [] })
    await reviewPart(part, [epsNode('e1', { resolve_by: '2026-11-20' })], { asOf: AS_OF })
    assert.equal(calls, 1, 'an EPS question past its date is code\'s: no review call')
})

// ─── companyGrow ───
test('growBranches: the lone answered first, then live answers by chance × impact; held, ended, deep and live-EPS answers are not grown', () => {
    const nodes = [
        cnode('a1', { status: 'resolved', resolved: { option: 'yes', on: '2026-11-25' }, options: [{ key: 'yes', label: 'Yes', p: 1, effects: [{ code: 'C_DAL', direction: 'up', bucket: 'medium' }] }, { key: 'no', label: 'No', p: 0, effects: [] }] }),
        cnode('c1', { impact: 'high' }), cnode('c2', { given: { node_id: 'c1', option: 'yes' } }), cnode('c3', { given: { node_id: 'c2', option: 'yes' } }),
        cnode('c4', { options: [{ key: 'yes', label: 'Yes', p: 0.9, ends: 'clear', effects: [] }, { key: 'no', label: 'No', p: 0.1, effects: [] }] }), epsNode('e1'),
    ]
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    assert.deepEqual([partLevel(nodes[1], byId), partLevel(nodes[3], byId)], [1, 3])
    const b = growBranches(nodes, AS_OF).map(x => `${x.node.node_id}|${x.option}${x.happened ? '!' : ''}`)
    assert.equal(b[0], 'a1|yes!')
    assert.deepEqual(b.slice(1), ['c1|no', 'c2|no', 'c4|no'], 'c1→yes is held by c2; c2→yes by c3; c3 is at the depth limit; c4→yes ended; the live EPS question is not grown')
    assert.match(chainOf(nodes[2], 'no', byId), /"Q c1\?" → Yes {2}⇒ {2}"Q c2\?" → No/)
})

test('growPrompt: the branches numbered, the answered marked, the EPS question named, a story question asked for when missing', () => {
    const nodes = [cnode('c1'), epsNode('e1')]
    const p = growPrompt(part, { asOf: AS_OF, companies: [{ fact: 'DAL Delta', exposure: 'fuel' }], nodes, branches: [{ node: nodes[0], option: 'no', happened: false }], byId: new Map(nodes.map(n => [n.node_id, n])), room: 2, eps: 'What EPS does DAL report?', needStory: true })
    assert.match(p, /1\. "Q c1\?" → No {3}\(about 30%\)/)
    assert.match(p, /\[EPS, written and answered by code\]/)
    assert.match(p, /THE EPS QUESTION is written by code: "What EPS does DAL report\?"/)
    assert.match(p, /NO live question on what a company's next report shows beyond EPS/)
    assert.match(p, new RegExp(`At most 2 new questions in all, at most ${PER_ANSWER} under one branch`))
})

const looks = [{ symbol: 'DAL', name: 'Delta Air Lines', basket: 'sub_industry:20302010', cap: 3e10, k8: [] }, { symbol: 'UAL', name: 'United', basket: 'sub_industry:20302010', cap: 2e10, k8: [] }]
function stubs({ grow, odds } = {}) {
    const seen = { grow: null, odds: null, map: 0 }
    setEarnings({ rows: async (s) => (s === 'DAL' ? rows : []) })
    setGrow({ payer: async () => null, system: () => 'G',
        call: async (a) => { seen.grow = a.user; return { data: grow ?? { questions: [], ends: [] } } },
        odds: odds ?? (async (o) => { seen.odds = o; return { ok: true, odds: new Map([...o.only].map(id => [id, { p: o.questions.find(q => q.id === id).options.map(() => 1 / o.questions.find(q => q.id === id).options.length), signposts: {}, resolve_by: '2027-06-30', lag: null, confidence: 'high', reasoning: 'r' }])), gaps: [], cost_usd: 0.03 } }),
        links: async () => ({ ok: true, links: [{ link_id: 'l9' }], cost_usd: 0.01 }) })
    setParts({ payer: async () => null, mapSystem: () => 'M', call: async () => { seen.map++; return { data: { branches: [] } } } })
    return seen
}

test('growPart: follow-ups under the answered and live answers (2 an answer at most, in the room), a story earnings question, the EPS question by code; ends kept', async () => {
    const q = (question, under, extra = {}) => ({ question, options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under, about: ['DAL'], impact: 'medium', months: 3, why: 'w', earnings: false, ...extra })
    const seen = stubs({ grow: { questions: [
        q('Does Delta add Pacific routes by June 30, 2027?', 1), q('Does Delta cut capacity growth below 3% by March 31, 2027?', 1), q('Does Delta order more A350s by June 30, 2027?', 1),
        q('In its Q4 report due about Jan 14, 2027, does Delta\'s fuel cost per gallon come in above $2.60?', null, { earnings: true }),
        q('Does Delta beat the EPS consensus in January?', null), q('Q c2?', null),
    ], ends: [{ branch: 2, why: 'it already says who gains' }, { branch: 1, why: 'grown instead' }] } })
    const nodes = [cnode('c1', { status: 'resolved', resolved: { option: 'yes', on: '2026-11-25' }, options: [{ key: 'yes', label: 'Yes', p: 1, effects: [{ code: 'C_DAL', direction: 'up', bucket: 'medium' }] }, { key: 'no', label: 'No', p: 0, effects: [] }] }), cnode('c2')]
    const r = await growPart({ ...part, kind: 'ind', key: 'co:DAL' }, nodes, { asOf: AS_OF, head: { nodes: [] }, looks })
    assert.equal(r.ok, true, r.reason)
    assert.match(seen.grow, /1\. "Q c1\?" → Yes {3}\(this HAPPENED/)
    assert.match(seen.grow, /THE COMPANIES \(2[^\n]*\n- DAL Delta Air Lines/, 'a single company\'s own first')
    assert.deepEqual([...seen.odds.only].sort(), ['co:DAL#eps', 'co:DAL#g1', 'co:DAL#g2', 'co:DAL#g4'], `${PER_ANSWER} under one answer; the EPS copy and the repeat dropped; code's EPS added`)
    assert.match(seen.odds.text, /DAL's last 1 reports against the consensus|THE COMPANIES/)
    assert.equal(r.added.length, 4)
    const eps = r.added.find(isEps), story = r.added.find(n => n.earnings?.kind === 'story')
    assert.deepEqual([eps.resolve_by, eps.part, eps.given], ['2027-01-21', 'co:DAL', null], 'due a week after its report, standing alone')
    assert.equal(story.earnings.symbol, 'DAL')
    assert.deepEqual(r.added.filter(n => n.given).map(n => `${n.given.node_id}|${n.given.option}`), ['c1|yes', 'c1|yes'])
    assert.equal(r.eps, 'DAL')
    assert.deepEqual(r.nodes.map(n => [n.node_id, n.options.find(o => o.key === 'yes').ends]), [['c2', 'it already says who gains']], 'a branch grown is never ended')
    assert.equal(seen.map >= 1, true)
    assert.deepEqual(r.links, [{ link_id: 'l9' }])
})

test('growPart: nothing to grow and nothing missing → no call; the room full → only the EPS question, no grow call', async () => {
    const seen = stubs()
    const story = cnode('s1', { earnings: { kind: 'story', symbol: 'DAL' }, options: [{ key: 'yes', label: 'Yes', p: 0.5, ends: 'x', effects: [] }, { key: 'no', label: 'No', p: 0.5, ends: 'x', effects: [] }] })
    const quiet = await growPart(part, [story, epsNode('e1')], { asOf: AS_OF, head: { nodes: [] }, looks })
    assert.deepEqual([quiet.ok, quiet.added.length, quiet.cost_usd, seen.grow], [true, 0, 0, null])
    const full = Array.from({ length: MAX_QUESTIONS.co }, (_, i) => cnode(`f${i}`))
    const r = await growPart(part, full, { asOf: AS_OF, head: { nodes: [] }, looks })
    assert.equal(seen.grow, null, 'no room: no grow call')
    assert.deepEqual(r.added.map(n => n.earnings?.kind), ['eps'], 'the EPS question sits beside the limit')
})

test('growPart: the odds tried twice; failed twice fails the part, both costs counted, nothing added; once is enough', async () => {
    let n = 0
    stubs({ odds: async () => { n++; return { ok: false, reason: 'down', cost_usd: 0.02 } } })
    const r = await growPart(part, [cnode('c1')], { asOf: AS_OF, head: { nodes: [] }, looks })
    assert.deepEqual([r.ok, n, r.cost_usd >= 0.04], [false, 2, true])
    assert.match(r.reason, /no odds for the follow-ups \(down\)/)
    let k = 0
    const seen = stubs()
    const good = seen && (await import('../../services/situation/companyGrow.js'))
    good._setDeps({ odds: async (o) => (++k === 1 ? { ok: false, reason: 'no odds were given', cost_usd: 0.01 } : { ok: true, odds: new Map([...o.only].map(id => [id, { p: [1 / 3, 1 / 3, 1 / 3], signposts: {}, resolve_by: '2027-06-30', lag: null, confidence: 'high', reasoning: 'r' }])), gaps: [], cost_usd: 0.02 }) })
    const again = await growPart(part, Array.from({ length: MAX_QUESTIONS.co }, (_, i) => cnode(`f${i}`)), { asOf: AS_OF, head: { nodes: [] }, looks })
    assert.deepEqual([again.ok, k, again.added.length], [true, 2, 1], 'the retry answered')
})

test('buildPart writes the EPS question beside the reading\'s; runParts answers EPS by code, grows before closing, saves the new nodes', async () => {
    setEarnings({ rows: async (s) => (s === 'DAL' ? [...rows, { date: '2026-11-27', epsEstimated: 1, epsActual: 0.8 }] : []) })
    let odds = null
    setParts({ payer: async () => null, profile: async () => ({ description: 'airline' }), readingSystem: () => 'R', mapSystem: () => 'M',
        call: async (a) => (a.systemPrompt === 'R'
            ? { data: { picked: [{ symbol: 'DAL', exposure: 'fuel' }], questions: [{ question: 'Does Delta extend its fuel hedges above 50% by March 31, 2027?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: null, about: ['DAL'], impact: 'high', months: 4, why: 'w', earnings: false }] } }
            : { data: { branches: [] } }),
        odds: async (o) => { odds = o; return { ok: true, odds: new Map([...o.only].map(id => [id, { p: o.questions.find(q => q.id === id).options.map(() => 1 / o.questions.find(q => q.id === id).options.length), signposts: {}, resolve_by: '2027-03-31', lag: null, confidence: 'high', reasoning: 'r' }])), gaps: [], cost_usd: 0.05 } },
        links: async () => ({ ok: true, links: [], cost_usd: 0 }) })
    const b = await buildPart({ key: 'co:DAL', kind: 'co', symbol: 'DAL', basket: 'sub_industry:20302010', source: 'big', event: {}, paths: [] }, { asOf: AS_OF, head: { nodes: [] }, looks, flags: {} })
    assert.equal(b.ok, true, b.reason)
    assert.deepEqual(b.nodes.map(n => n.earnings?.kind ?? null), [null, 'eps'])
    assert.ok([...odds.only].includes('co:DAL#eps'))

    // The week: e1's report (Nov 27) is out → answered by code; the part grows (stubbed) and saves its new node.
    const parts = [{ key: 'co:DAL', kind: 'co', status: 'open', symbol: 'DAL', picked: [{ symbol: 'DAL', exposure: 'fuel' }], why: 'w', reviewed_on: AS_OF }]
    const cn = [epsNode('e1', { earnings: { kind: 'eps', symbol: 'DAL', report_on: '2026-11-27', estimate: 1, lo: 0.95, hi: 1.05 } }), cnode('c1')]
    const writes = []
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === 'situation_company_parts' ? parts.filter(p => q.status.$in.includes(p.status)) : name === 'situation_company_nodes' ? cn : looks) }),
        updateOne: async (q, u, o) => { writes.push({ name, q, u, o }) }, insertMany: async () => {}, replaceOne: async () => {},
    })
    let grownWith = null, grownTaken = null
    setParts({ head: async () => ({ run: { run_id: 'r1', as_of: AS_OF }, nodes: [], links: [], industries: [] }), flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [],
        db: async () => ({ collection: coll }), basketNames: async () => new Map(), grade: async () => ({ graded: 0, lost: 0 }),
        grow: async (p, nodes, o) => { grownWith = nodes; grownTaken = new Set(o.taken); return { ok: true, nodes: [], added: [cnode('g1', { given: { node_id: 'c1', option: 'yes' } })], links: [{ link_id: 'lg', from: { node_id: 'c1', option: 'yes' }, to: { node_id: 'g1', option: 'yes' }, shift: 0.2 }], ended: 0, eps: null, gaps: [], cost_usd: 0.1 } } })
    const r = await runParts({ asOf: AS_OF, save: true })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.eps_resolved.map(x => `${x.node_id} ${x.option}`), ['e1 misses'])
    assert.equal(grownWith.find(n => n.node_id === 'e1').status, 'resolved', 'the grow sees the answer')
    assert.deepEqual([...grownTaken], [], 'its EPS answered: DAL is free for the next report')
    assert.deepEqual(r.grown.map(g => [g.key, g.added]), [['co:DAL', ['g1']]])
    assert.deepEqual(r.closed.concat(r.gone), [], 'c1 and g1 keep the company open')
    assert.ok(writes.some(w => w.name === 'situation_company_nodes' && w.q.node_id === 'g1' && w.o?.upsert === true), 'the follow-up inserted')
    assert.ok(writes.some(w => w.name === 'situation_company_nodes' && w.q.node_id === 'e1' && w.u.$set.resolved.by === 'code'))
    assert.ok(writes.some(w => w.name === 'situation_company_parts' && w.u.$set.grown_on === AS_OF && w.u.$set.links.some(l => l.link_id === 'lg')))
    assert.ok(r.cost_usd >= 0.1)
})

// ─── the bug-hunt fixes (Roy, 2026-11-29: "fix all") ───
test('one report, one EPS question: a company with a live EPS question in another part is skipped; the written one is taken', async () => {
    setEarnings({ rows: async () => rows })
    const taken = epsTaken([epsNode('e1'), epsNode('e2', { status: 'resolved', earnings: { kind: 'eps', symbol: 'UAL' } })])
    assert.deepEqual([...taken], ['DAL'], 'only LIVE ones take a company')
    const r = await neededEps(part, [], [{ symbol: 'DAL' }, { symbol: 'UAL' }], '20', AS_OF, taken)
    assert.equal(r.question.earnings.symbol, 'UAL')
    assert.deepEqual([...taken].sort(), ['DAL', 'UAL'])
    const none = await neededEps(part, [], [{ symbol: 'DAL' }], '20', AS_OF, new Set(['DAL']))
    assert.match(none.gap, /DAL: asked in another part/)
})

test('growPart: the caller\'s taken learns the company only when the grow succeeds', async () => {
    stubs({ odds: async () => ({ ok: false, reason: 'down', cost_usd: 0 }) })
    const taken = new Set()
    await growPart(part, [], { asOf: AS_OF, head: { nodes: [] }, looks, taken })
    assert.deepEqual([...taken], [], 'failed: nothing taken')
    stubs()
    const ok = await growPart(part, Array.from({ length: MAX_QUESTIONS.co }, (_, i) => cnode(`f${i}`)), { asOf: AS_OF, head: { nodes: [] }, looks, taken })
    assert.equal(ok.eps, 'DAL')
    assert.deepEqual([...taken], ['DAL'])
})

test('triageHits: an answered EPS question is no hit; a moved or answered own question is', () => {
    const parts = [{ key: 'co:DAL', kind: 'co', source: 'surprise' }, { key: 'co:UAL', kind: 'co', source: 'surprise' }]
    const nodes = [epsNode('e1', { status: 'resolved' }), { ...cnode('c9', { status: 'resolved' }), part: 'co:UAL' }]
    assert.deepEqual(triageHits(parts, nodes).surprise, { parts: 2, hits: 1, rate: 0.5 })
})

test('runParts: the follow-ups spend at most GROW_SHARE of the budget; the rest is left for new parts', async () => {
    const parts = ['a', 'b', 'c'].map(k => ({ key: `co:${k}`, kind: 'co', status: 'open', symbol: k, picked: [{ symbol: k, exposure: 'x' }], why: 'w', reviewed_on: AS_OF }))
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === 'situation_company_parts' ? parts : name === 'situation_company_nodes' ? parts.map(p => cnode(`n${p.key}`, { part: p.key })) : looks) }),
        updateOne: async () => {}, insertMany: async () => {}, replaceOne: async () => {},
    })
    let grows = 0
    setParts({ head: async () => ({ run: { run_id: 'r1', as_of: AS_OF }, nodes: [], links: [], industries: [] }), flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [],
        db: async () => ({ collection: coll }), basketNames: async () => new Map(), grade: async () => ({ graded: 0, lost: 0 }), earningsRows: async () => [],
        grow: async () => { grows++; return { ok: true, nodes: [], added: [], links: [], ended: 0, eps: null, gaps: [], cost_usd: 0.6 } } })
    const r = await runParts({ asOf: AS_OF, save: true, budget: 2 })
    assert.equal(GROW_SHARE, 0.5)
    assert.equal(grows, 2, '0.6 + 0.6 passes $1.00 (half of $2): the third waits')
    assert.match(r.failed.find(f => f.key === 'co:c').reason, /follow-ups' share of the budget \(\$1\.00\)/)
})

// ─── the QA/CR cycle's fixes (Roy, 2026-11-29: "Go") ───
test('asksEps: consensus or estimate only — a guidance question that says "expects" stays; ownFirst puts a single company first; old bare-number history is skipped', async () => {
    assert.equal(asksEps('Does Delta guide 2027 EPS above $7, as management expects?'), false)
    assert.equal(asksEps('Does Delta beat the EPS estimate?'), true)
    const { ownFirst } = await import('../../services/situation/companyParts.js')
    assert.deepEqual(ownFirst([{ symbol: 'PANW' }, { symbol: 'CRWD' }], { symbol: 'CRWD' }).map(p => p.symbol), ['CRWD', 'PANW'])
    assert.equal(surpriseLine({ symbol: 'X', eps: { history: [0.1, -0.2] } }), null, 'bare numbers: no NaN line')
    assert.match(surpriseLine({ symbol: 'X', eps: { last: { surprise: 0.1 }, history: [0.3] } }), /last 1 reports/)
})

test('buildPart: a single company\'s EPS question is about it even when the reading lists a peer first; the EPS question alone is no part', async () => {
    setEarnings({ rows: async () => rows })
    const oddsAll = async (o) => ({ ok: true, odds: new Map([...o.only].map(id => [id, { p: o.questions.find(q => q.id === id).options.map(() => 1 / o.questions.find(q => q.id === id).options.length), signposts: {}, resolve_by: '2027-03-31', lag: null, confidence: 'high', reasoning: 'r' }])), gaps: [], cost_usd: 0 })
    const reading = (impact) => async (a) => (a.systemPrompt === 'R'
        ? { data: { picked: [{ symbol: 'UAL', exposure: 'peer' }, { symbol: 'DAL', exposure: 'fuel' }], questions: [{ question: 'Does United add routes by June 30, 2027?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], under: null, about: ['UAL'], impact, months: 4, why: 'w', earnings: false }] } }
        : { data: { branches: [] } })
    const co = { key: 'co:DAL', kind: 'co', symbol: 'DAL', basket: 'sub_industry:20302010', source: 'big', event: {}, paths: [] }
    setParts({ payer: async () => null, profile: async () => null, readingSystem: () => 'R', mapSystem: () => 'M', call: reading('high'), odds: oddsAll, links: async () => ({ ok: true, links: [], cost_usd: 0 }) })
    const b = await buildPart(co, { asOf: AS_OF, head: { nodes: [] }, looks, flags: {} })
    assert.equal(b.nodes.find(isEps).earnings.symbol, 'DAL')
    setParts({ call: reading('low') })
    const only = await buildPart(co, { asOf: AS_OF, head: { nodes: [] }, looks, flags: {} })
    assert.equal(only.ok, false)
    assert.match(only.reason, /every question of the reading was dropped/)
})

test('runParts: a single company whose grow failed is not closed for having nothing live; a closed part\'s EPS question keeps no company taken', async () => {
    const parts = [
        { key: 'co:DAL', kind: 'co', status: 'open', symbol: 'DAL', picked: [{ symbol: 'DAL', exposure: 'x' }], why: 'w', reviewed_on: AS_OF },
        { key: 'co:UAL', kind: 'co', status: 'closed', symbol: 'UAL', picked: [{ symbol: 'UAL', exposure: 'x' }], why: 'w', reviewed_on: AS_OF },
    ]
    const cn = [cnode('a1', { status: 'resolved', resolved: { option: 'yes' } }), { ...epsNode('u1', { earnings: { kind: 'eps', symbol: 'UAL', report_on: '2027-01-20', estimate: 1, lo: 0.95, hi: 1.05 } }), part: 'co:UAL' }]
    const coll = (name) => ({
        find: (q) => ({ toArray: async () => (name === 'situation_company_parts' ? parts.filter(p => q.status.$in.includes(p.status)) : name === 'situation_company_nodes' ? cn : looks) }),
        updateOne: async () => {}, insertMany: async () => {}, replaceOne: async () => {},
    })
    let taken = null
    setParts({ head: async () => ({ run: { run_id: 'r1', as_of: AS_OF }, nodes: [], links: [], industries: [] }), flags: async () => ({ _id: 'w', big: [], surprising: [], from_below: [] }), themes: async () => [],
        db: async () => ({ collection: coll }), basketNames: async () => new Map(), grade: async () => ({ graded: 0, lost: 0 }), earningsRows: async () => [],
        grow: async (p, nodes, o) => { taken = [...o.taken]; return { ok: false, reason: 'no odds', cost_usd: 0.01 } } })
    const r = await runParts({ asOf: AS_OF, save: true })
    assert.deepEqual(taken, [], 'UAL\'s EPS question is in a closed part: not taken')
    assert.deepEqual([r.closed, r.kept], [[], ['co:DAL']], 'its grow failed: open for next week, not closed')
})

test('companiesCard: the nodes are read WITH `earnings` (as the database projects them), so an answered EPS question is no triage hit', async () => {
    const { companiesCard } = await import('../../services/situation/scorecard.js')
    const project = (docs, p) => docs.map(d => Object.fromEntries(Object.entries(d).filter(([k]) => p?.projection?.[k] === 1)))
    const store = {
        situation_company_parts: [{ key: 'co:DAL', kind: 'co', source: 'surprise' }],
        situation_company_nodes: [epsNode('e1', { status: 'resolved' })],
    }
    const db = { collection: (n) => ({ find: (q, p) => ({ toArray: async () => (store[n] ? project(store[n], p) : []) }) }) }
    const card = await companiesCard(db, null)
    assert.equal(card.error, undefined, card.error)
    assert.deepEqual(card.triage.surprise, { parts: 1, hits: 0, rate: 0 })
})
