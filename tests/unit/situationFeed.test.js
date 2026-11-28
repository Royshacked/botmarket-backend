// THE NETWORK'S NAMES TO PROMETHEUS (services/situation/feed.js; forecast-view.md §3–4, Roy 2026-11-28): companies the
// network calls to win, then a few names per called basket with no open part, in the code's order; the lists keep a
// name while the network still calls it; Prometheus's opening says the call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { feedPlan, feedContext, behindOf, runFeed, resumeFeed, PER_BASKET } from '../../services/situation/feed.js'
import { networkStill, stillCalled, originOf, listOf, isChain, bookOfContext } from '../../services/houseBook.service.js'
import { networkOpening, researchOpening, offBookHorizon, bookOfItem } from '../../services/researchRun.service.js'
import { SOURCES } from '../../services/researchQueue.service.js'
import { industryCandidates, _setCandidateIO } from '../../services/houseScan.candidates.js'

const s = (p_win, p_lose, extra = {}) => ({ p_win, p_lose, open: true, ...extra })
const path = (question, label, weight) => ({ question, label, weight })

function head() {
    const rows = new Map([
        ['A1', { level: 'sub_industry', code: 'A1', name: 'Oil', ...s(0.65, 0.1, { paths: [path('OPEC cut?', 'cuts', 0.4), path('War?', 'escalates', 0.6), path('Demand?', 'falls', -0.5)] }), far: s(0.7, 0.1, { paths: [] }) }],
        ['B1', { level: 'industry', code: 'B1', name: 'Banks', ...s(0.3, 0.65) }],
        ['C1', { level: 'sub_industry', code: 'C1', name: 'Semis', ...s(0.9, 0.0) }],
        ['T_q', { level: 'theme', code: 'T_q', name: 'Quantum (theme)', ...s(0.4, 0.1), far: s(0.62, 0.1) }],
    ])
    const companies = new Map([
        ['QBTS', { ...s(0.68, 0.3), far: s(0.69, 0.3), part: 'theme:T_q' }],
        ['IONQ', { ...s(0.45, 0.05), far: s(0.62, 0), part: 'theme:T_q' }],
        ['RKT', { ...s(0.1, 0.8), far: null, part: 'ind:sub_industry:Z' }],
    ])
    return { as_of: '2026-11-27', run_id: 'r1', rows, companies, themes: [{ code: 'T_q', members: ['QBTS', 'IONQ', 'RGTI', 'QUBT'] }] }
}

test('behindOf: the branches that push toward a win, strongest first, at most three', () => {
    assert.deepEqual(behindOf([path('a', 'x', 0.1), path('b', 'y', -0.9), path('c', 'z', 0.5)]).map(b => b.question), ['c', 'a'])
    assert.deepEqual(behindOf(undefined), [])
})

test('feedPlan: companies called to win (one book, swing first); baskets called to win with no open part, each window', () => {
    const p = feedPlan(head(), new Set(['C1']))
    assert.deepEqual(p.companies.map(c => [c.symbol, c.book]), [['QBTS', 'swing'], ['IONQ', 'long_term']], 'RKT is called to lose: not sent')
    assert.deepEqual(p.baskets.map(b => [b.code, b.book]), [['A1', 'long_term'], ['A1', 'swing'], ['T_q', 'long_term']], 'C1 has an open part; B1 is called to lose')
    assert.deepEqual(p.baskets.find(b => b.book === 'swing').behind.map(b => b.question), ['War?', 'OPEC cut?'])
    assert.deepEqual(p.baskets.find(b => b.code === 'T_q').members, ['QBTS', 'IONQ', 'RGTI', 'QUBT'])
    assert.deepEqual(feedPlan(null), { companies: [], baskets: [] })
})

test('feedContext: what travels — the call, odds, window, the branches; the book the lists and the run read', () => {
    const h = head()
    const c = feedContext(feedPlan(h).companies[0], h)
    assert.deepEqual([c.network, c.kind, c.subject, c.book, c.part, c.reason], [true, 'company', 'QBTS', 'swing', 'theme:T_q', 'The situation network: QBTS to win (68%, near)'])
    const t = feedContext(feedPlan(h).baskets.find(b => b.code === 'T_q'), h)
    assert.deepEqual([t.kind, t.subject, t.code, t.reason], ['theme', 'Quantum', 'T_q', 'The situation network: theme Quantum to win (62%, far)'])
    assert.equal(bookOfContext(t), 'long_term')
    assert.equal(bookOfItem({ context: t }), 'long_term')
    assert.ok(SOURCES.includes('network'))
})

function feedDeps({ queue = [], covered = [], parts = [], candidates = {} } = {}) {
    const enq = []
    const deps = {
        now: () => Date.parse('2026-11-30T12:00:00Z'),
        head: async () => head(),
        db: async () => ({ collection: () => ({ find: () => ({ toArray: async () => parts }) }) }),
        covered: async () => covered,
        candidates: async (code) => { if (candidates[code] instanceof Error) throw candidates[code]; return { rows: (candidates[code] ?? []).map(symbol => ({ symbol })) } },
        enqueue: async (row) => { enq.push(row); return { ok: true } },
        listQueue: async (q) => queue.filter(r => (Array.isArray(q.status) ? q.status.includes(r.status) : r.status === q.status)),
        research: async (args) => ({ outcome: 'started', args }),
        resume: async (symbols, research) => ({ symbols, ...(await research()) }),
        maxUsd: () => 10,
    }
    return { deps, enq }
}

test('runFeed: companies first, then each basket\'s names in the code\'s order; covered, in line, passed on lately skipped; research started', async () => {
    const { deps, enq } = feedDeps({
        covered: ['XOM'],
        queue: [{ symbol: 'CVX', status: 'queued' }, { symbol: 'COP', status: 'rejected', updated_at: '2026-11-20T00:00:00Z' }, { symbol: 'OXY', status: 'rejected', updated_at: '2026-08-01T00:00:00Z' }],
        candidates: { A1: ['XOM', 'CVX', 'COP', 'OXY', 'EOG', 'DVN', 'FANG'] },
    })
    const r = await runFeed({ deps })
    assert.equal(r.ok, true)
    assert.deepEqual(r.queued.map(q => `${q.symbol}:${q.book}`), ['QBTS:swing', 'IONQ:long_term', 'OXY:long_term', 'EOG:long_term', 'DVN:long_term', 'FANG:swing', 'RGTI:long_term', 'QUBT:long_term'])
    assert.equal(enq[0].source, 'network')
    assert.equal(enq[0].requestedBy, 'house')
    assert.equal(r.research.outcome, 'started')
    assert.deepEqual(r.research.args.symbols, r.queued.map(q => q.symbol))
    assert.equal(r.research.args.source, 'network')
    assert.ok(r.queued.filter(q => q.from === 'A1').length <= 2 * PER_BASKET)
})

test('runFeed: the weekly ceiling; one basket failing does not stop the week; no run → not ok; never throws', async () => {
    let { deps } = feedDeps({ candidates: { A1: ['X1', 'X2', 'X3', 'X4'] } })
    let r = await runFeed({ deps, max: 3 })
    assert.deepEqual([r.queued.length, r.skipped_full > 0], [3, true])
    ;({ deps } = feedDeps({ candidates: { A1: new Error('engine down') } }))
    r = await runFeed({ deps })
    assert.deepEqual(r.queued.map(q => q.symbol), ['QBTS', 'IONQ', 'RGTI', 'QUBT'])
    ;({ deps } = feedDeps())
    deps.head = async () => null
    assert.deepEqual(await runFeed({ deps }), { ok: false, reason: 'no run', queued: [], skipped_full: 0 })
    deps.head = async () => { throw new Error('down') }
    assert.equal((await runFeed({ deps })).ok, false)
})

test('resumeFeed: the network\'s waiting names are picked up through the shared pipe', async () => {
    const { deps } = feedDeps({ queue: [{ symbol: 'qbts', status: 'queued' }, { symbol: 'IONQ', status: 'in_research' }] })
    let asked = null
    deps.listQueue = async (q) => { asked = q; return [{ symbol: 'qbts' }, { symbol: 'IONQ' }, { symbol: 'QBTS' }] }
    const r = await resumeFeed({ deps })
    assert.deepEqual([r.symbols, r.outcome, asked.source], [['QBTS', 'IONQ'], 'started', 'network'])
    deps.listQueue = async () => { throw new Error('x') }
    assert.equal((await resumeFeed({ deps })).outcome, 'error')
})

// ─── the lists ───
test('networkStill: what the network calls the name NOW on the book\'s window — its own call, its industry, a theme; unknown is never a drop', () => {
    const w = (near, far = null) => ({ near: near && { call: near }, far: far && { call: far } })
    const views = {
        QBTS: { symbol: 'QBTS', company: w('win', null), industries: [], themes: [] },
        // Out of its part, but its industry is still called: it stays (forecast-view.md §3).
        LEFT: { symbol: 'LEFT', company: null, industries: [{ name: 'Oil', ...w('win', 'lose') }], themes: [] },
        GONE: { symbol: 'GONE', company: null, industries: [{ name: 'Oil', ...w(null) }], themes: [] },
    }
    assert.deepEqual(networkStill({ kind: 'company' }, 'swing', views, 'QBTS'), { verdict_now: 'win', still: true })
    assert.deepEqual(networkStill({ kind: 'company' }, 'long_term', views, 'QBTS'), { verdict_now: 'no_call', still: false })
    assert.deepEqual(networkStill({ kind: 'company' }, 'swing', views, 'LEFT'), { verdict_now: 'win', still: true })
    assert.deepEqual(networkStill({ kind: 'industry', code: 'A1' }, 'long_term', views, 'LEFT'), { verdict_now: 'lose', still: false })
    assert.deepEqual(networkStill({ kind: 'industry' }, 'swing', views, 'GONE'), { verdict_now: 'no_call', still: false })
    assert.deepEqual(networkStill({ kind: 'company' }, 'swing', views, 'NEW'), { verdict_now: null, still: null }, 'no view: unknown')
    assert.deepEqual(networkStill({ kind: 'industry' }, 'swing', null, 'LEFT'), { verdict_now: null, still: null }, 'a failed read: unknown')
    assert.deepEqual(stillCalled({ network: true, kind: 'industry', code: 'A1' }, 'swing', new Map(), undefined, views, 'LEFT'), { verdict_now: 'win', still: true })
})

test('originOf / listOf: a network name is the chain\'s — on its list while called, left when not; the desk stays off', () => {
    const o = originOf({ network: true, kind: 'industry', subject: 'Oil', code: 'A1', book: 'swing', p: 0.65, as_of: '2026-11-27', reason: 'The situation network: industry Oil to win (65%, near)' })
    assert.deepEqual([o.source, o.verdict, o.code, isChain(o)], ['network', 'swing', 'A1', true])
    assert.equal(originOf(null).source, 'desk')
    assert.equal(originOf({ verdict: 'swing', argus: { why: 'w' } }).why, 'w')
    assert.equal(listOf({ symbol: 'X', origin: { ...o, still: true } }), 'on')
    assert.equal(listOf({ symbol: 'X', origin: { ...o, still: false } }), 'left')
    assert.equal(listOf({ symbol: 'X', origin: { ...o, still: null } }), 'on')
    assert.equal(listOf({ symbol: 'X', origin: { source: 'desk' } }), null)
})

// ─── Prometheus's opening ───
test('networkOpening: the call, its window and odds, the branches; the book\'s target horizons held', () => {
    const c = { network: true, kind: 'industry', subject: 'Oil', book: 'swing', p: 0.65, as_of: '2026-11-27', behind: [{ question: 'War?', label: 'escalates', helps: true }] }
    const text = researchOpening({ symbol: 'eog', context: c })
    assert.equal(text, networkOpening('EOG', c))
    assert.match(text, /^Research EOG for coverage — the situation network \(a forward test, untested\) calls its industry, Oil to win on the SWING \(0–6 months\) window \(65%\), as of 2026-11-27\./)
    assert.match(text, /"War\?" → escalates \(helps\)/)
    assert.match(text, /3m or 6m horizon/)
    assert.doesNotMatch(text, /priced/)
    assert.match(networkOpening('QBTS', { kind: 'company', book: 'long_term' }), /calls QBTS itself to win on the LONG TERM \(6–24 months\) window, as of its last run\. Judge.*12m or 18m or 24m/)
    assert.match(offBookHorizon({ context: { network: true, book: 'swing' } }, { price_target: { horizon: '12m' } }), /swing takes 3m\/6m/)
    assert.equal(offBookHorizon({ context: { network: true, book: 'swing' } }, { price_target: { horizon: '6m' } }), null)
    assert.equal(offBookHorizon({ context: { pythia: true, verdict: 'long_term' } }, { price_target: { horizon: '24m' } }), null, 'Pythia\'s rows unchanged')
})

test('industryCandidates: a basket at another GICS level reads its companies at that level', async () => {
    let at = null
    _setCandidateIO({
        companiesAt: async (level, code) => { at = [level, code]; return [] },
        companies: async () => { throw new Error('not the sub-industry read') },
    })
    assert.deepEqual(await industryCandidates({ code: '101020' }, 'swing', { level: 'industry' }), { rows: [], total: 0, below_floor: 0 })
    assert.deepEqual(at, ['industry', '101020'])
})
