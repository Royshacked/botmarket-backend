import { test } from 'node:test'
import assert from 'node:assert/strict'

import { basketsOf, pathsAbove, ownPaths, callAt, questionsOf, calendarOf, streetOf, factsOf, sigmaOf, illiquidOf, snapshotOf, companyState, stateText, ABOVE_SHOWN } from '../../services/prometheus/state.js'
import { checkInput } from '../../services/prometheus/model.js'

// Prometheus's input — the company's state (prometheus-company-layer.md §1; step 2).

const TODAY = '2026-12-04'
const co = { symbol: 'ACME', name: 'Acme Corp', sub_code: '45103010', industry_code: '451030', group_code: '4510', sector_code: '45', market_cap: 5e9 }
// The S&P still from the old network's head (the indices are a separate discussion, 2026-12-13).
const head = () => ({ run_id: 'run_1', as_of: '2026-12-03', market: [] })
const byCode = new Map([
    ['45103010', { code: '45103010', kind: 'industry', name: 'Application Software' }],
    ['T_ai', { code: 'T_ai', kind: 'theme', name: 'AI build-out' }],
    ['C_ACME', { code: 'C_ACME', kind: 'company', name: 'Acme Corp' }],
])
const opt = (key, p, moves = 'none', size = 'none') => ({ key, label: `${key} label`, p, moves, size, starts: moves === 'none' ? null : 'now', lasts: moves === 'none' ? null : 'quarters' })
const nodeOf = (id, options, over = {}) => ({ node_id: id, question: `Q ${id}?`, status: 'live', resolve_by: '2027-03-01', given: null, options, ...over })
const month = (by, call = null, win = [0.5, 0.3, 0.1], lose = [0.2, 0.1, 0.05]) => ({ by, call, win, lose })
// A company as network/company.js reads it.
const view = (over = {}) => ({
    code: 'C_ACME', entity: { code: 'C_ACME', kind: 'company', parents: ['45103010', 'T_ai'] }, parents: ['45103010', 'T_ai'], week: '2026-12-12', byCode,
    own: [{ id: 'c1', text: 'Q c1?', by: '2027-02-01', why: 'its print', answers: [{ key: 'beat', label: 'beat label', moves: 'up', size: 'medium', starts: 'now', lasts: 'quarters' }, { key: 'inline', label: 'inline', moves: 'none', size: 'none' }, { key: 'miss', label: 'miss label', moves: 'down', size: 'medium', starts: 'now', lasts: 'quarters' }] }],
    above: [
        { node_id: 'n1', option: 'yes', question: 'Q n1?', answer: 'yes label', p: 0.7, on: { level: 'industry', code: '45103010', name: 'Application Software' }, direction: 'up', size: 'large', starts: 'now', lasts: 'years', why: 'because', decided_by: '2027-03-01', via: 'ratio' },
        { node_id: 'n1', option: 'no', question: 'Q n1?', answer: 'no label', p: 0.3, on: { level: 'industry', code: '45103010', name: 'Application Software' }, direction: 'down', size: 'small', starts: 'now', lasts: 'years', why: 'because', decided_by: '2027-03-01', via: 'ratio' },
    ],
    nodes: [
        nodeOf('n1', [opt('yes', 0.7, 'up', 'large'), opt('no', 0.3, 'down', 'small')]),
        nodeOf('c1', [opt('beat', 0.6, 'up', 'medium'), opt('inline', 0.1), opt('miss', 0.3, 'down', 'medium')], { resolve_by: '2027-02-01' }),
    ],
    timeline: { on: 'C_ACME', months: [month('2027-01-12', { side: 'up', size: 'small' }, [0.72, 0.4, 0.1]), ...Array.from({ length: 23 }, (_, k) => month(`2027-${String(k % 12 + 1).padStart(2, '0')}-12`))] , near: { from: '2026-12-12', to: '2027-06-12', win: [0.72, 0.4, 0.1], lose: [0.1, 0.05, 0], call: { side: 'up', size: 'small' } }, far: null },
    ...over,
})

test('the baskets: the company\'s parents in the network, nearest first, by kind', () => {
    assert.deepEqual(basketsOf(view()).map(x => [x.level, x.code]), [['industry', '45103010'], ['theme', 'T_ai']])
    assert.deepEqual(basketsOf(null), [])
})

test('from above: the view\'s lines as he reads them, when they are decided, at most ABOVE_SHOWN', () => {
    const lines = pathsAbove(view())
    assert.deepEqual(lines.map(l => [l.node_id, l.option, l.on.level, l.direction, l.size]), [['n1', 'yes', 'industry', 'up', 'large'], ['n1', 'no', 'industry', 'down', 'small']])
    assert.equal(lines[0].window, '2027-03-01')
    const many = Array.from({ length: ABOVE_SHOWN + 5 }, (_, k) => ({ ...view().above[0], node_id: `n${k}` }))
    assert.equal(pathsAbove(view({ above: many })).length, ABOVE_SHOWN)
})

test('the company\'s own questions: one line a moving answer, its chance from the node, the side it moves', () => {
    const own = ownPaths(view())
    assert.deepEqual([own.up.map(l => [l.option, l.p]), own.down.map(l => [l.option, l.p])], [[['beat', 0.6]], [['miss', 0.3]]])
    assert.equal(own.up[0].decided_by, '2027-02-01')
})

test('what the network calls: its near / far window, the side and that side\'s chance at the call\'s size; a parent\'s says so', () => {
    assert.deepEqual(callAt(view(), 'near'), { on: 'company', name: 'Acme Corp', call: 'up', p: 0.72, from: '2026-12-12', by: '2027-06-12' })
    assert.equal(callAt(view(), 'far'), null, 'not clear')
    assert.equal(callAt(view({ timeline: { ...view().timeline, on: '45103010' } }), 'near').on, 'industry')
    assert.equal(callAt(view({ timeline: null }), 'near'), null)
})

test('every cited question once, with every answer (the side that moves nothing too)', () => {
    const qs = questionsOf([...pathsAbove(view()), ...ownPaths(view()).up], view().nodes)
    assert.deepEqual(qs.map(q => [q.node_id, q.options.map(o => o.key)]), [['n1', ['yes', 'no']], ['c1', ['beat', 'inline', 'miss']]])
})

test('the calendar: the next print and the questions\' dates, from today on, soonest first, one per question', () => {
    const above = [{ node_id: 'n1', question: 'A?', decided_by: '2027-03-01' }, { node_id: 'n1', question: 'A?', decided_by: '2027-03-01' }, { node_id: 'n2', question: 'B?', decided_by: '2026-11-01' }]
    const company = { questions: [{ node_id: 'c1', question: 'C?', decided_by: '2027-01-15' }] }
    const cal = calendarOf({ look: { eps: { next: '2027-02-10' } }, above, company, today: TODAY })
    assert.deepEqual(cal.map(e => [e.date, e.kind]), [['2027-01-15', 'question'], ['2027-02-10', 'earnings'], ['2027-03-01', 'question']])
})

test('the Street: the target, the rating, the rating actions of the last half year', () => {
    const s = streetOf({ pt: { consensus: 120 }, grades: { rating: 'Buy' }, actions: [
        { date: '2026-11-24', gradingCompany: 'Mizuho', action: 'upgrade', previousGrade: 'Neutral', newGrade: 'Buy' },
        { date: '2025-01-01', gradingCompany: 'Old', action: 'downgrade' },
    ] }, TODAY)
    assert.equal(s.target.consensus, 120)
    assert.deepEqual(s.actions.map(a => [a.firm, a.from, a.to]), [['Mizuho', 'Neutral', 'Buy']])
    assert.deepEqual(streetOf({ actions: null }, TODAY), { target: null, rating: null, actions: [] })
})

test('the facts: the look trimmed — last four surprises, recent 8-Ks labelled', () => {
    const f = factsOf({ cap: 5e9, eps: { last: { date: '2026-10-20' }, next: '2027-01-27', history: [1, 2, 3, 4, 5].map(i => ({ surprise: i / 100 })) },
        k8: [{ day: '2026-11-23', items: ['2.02'] }, { day: '2025-01-01', items: ['5.02'] }], illiquid: false, price: { dollar_volume: 2e6 } }, TODAY)
    assert.deepEqual(f.eps.surprises, [0.01, 0.02, 0.03, 0.04])
    assert.equal(f.k8.length, 1)
    assert.equal(typeof f.k8[0].items[0], 'string')
    assert.equal(factsOf(null, TODAY), null)
    // How much it trades: the look's own figure (from its bars), the price step's only when that is missing (ANT, CR 2026-12-08).
    assert.equal(factsOf({ dollar_volume: 9e9, price: null, k8: [] }, TODAY).dollar_volume, 9e9)
    assert.equal(f.dollar_volume, 2e6)
})

test('σ from the profile, and the illiquid mark: under the cap floor, or the look says so; unknown → null', () => {
    assert.deepEqual(sigmaOf({ scales: { day: { sigma: 0.02 }, swing: { sigma: 0.08 }, long: {} } }), { day: 0.02, swing: 0.08, long: null })
    assert.equal(sigmaOf({ scales: {} }), null)
    assert.equal(illiquidOf({ market_cap: 1e8 }, null), true)
    assert.equal(illiquidOf({ market_cap: 5e9 }, { illiquid: true }), true)
    assert.equal(illiquidOf({ market_cap: 5e9 }, { illiquid: false }), false)
    assert.equal(illiquidOf(null, null), null)
})

// ─── the whole state, on fakes ───────────────────────────────────────────────
function fakeDeps(over = {}) {
    const coll = (name) => ({
        findOne: async () => (name === 'gics_companies' ? co : name === 'situation_company_look' ? { eps: { next: '2027-02-10', history: [] }, k8: [], illiquid: false, price: { dollar_volume: 5e7 } } : null),
    })
    const db = { collection: coll }
    return {
        head: async () => head(),
        view: async () => view(),
        db: async () => db, engineDb: async () => db,
        price: async () => 100,
        profile: async () => ({ scales: { day: { sigma: 0.02 }, swing: { sigma: 0.08 }, long: { sigma: 0.15 } } }),
        ptConsensus: async () => ({ consensus: 120, median: 118, high: 150, low: 90 }),
        grades: async () => ({ rating: 'Buy', counts: { buy: 10 } }),
        actions: async () => [],
        live: async () => null,
        today: () => TODAY,
        ...over,
    }
}

test('companyState: the whole state from the new network\'s company, and its snapshot passes the trade\'s input check', async () => {
    const st = await companyState('acme', fakeDeps())
    assert.equal(st.symbol, 'ACME')
    assert.equal(st.new_to_network, false)
    assert.deepEqual(st.above.map(l => l.option), ['yes', 'no'])
    assert.deepEqual([st.company.up.map(l => l.option), st.company.down.map(l => l.option)], [['beat'], ['miss']])
    assert.deepEqual(st.calendar.map(e => [e.date, e.kind]), [['2027-02-01', 'question'], ['2027-02-10', 'earnings'], ['2027-03-01', 'question']])
    assert.deepEqual(st.nodes.map(n => n.node_id), ['n1', 'c1'], 'the run\'s book reads the nodes the state carries')
    assert.equal(st.network.as_of, '2026-12-12')
    assert.deepEqual(st.gaps, [])
    const ci = checkInput(st.input)
    assert.equal(ci.ok, true, ci.reason)
    assert.equal(st.input.paths.length, 4)
    assert.deepEqual(st.input.paths.find(p => p.option === 'miss'), { node_id: 'c1', option: 'miss', p: 0.3, effect: -2 })
    const text = stateText(st)
    assert.match(text, /# ACME — Acme Corp/)
    assert.match(text, /What could LIFT it:/)
    assert.match(text, /\{c1 \/ beat\}/, 'every path cites its question and option')
    assert.match(text, /The company's own questions in the network/)
})

test('stateText: his past is his own live trade only — the old coverage\'s calls are gone (Roy, 2026-12-06)', async () => {
    const st = await companyState('ACME', fakeDeps())
    assert.deepEqual(Object.keys(st.past), ['live'])
    assert.doesNotMatch(stateText(st), /old call|coverage call|old coverage/)
})

test('companyState: a company the network does not run has its industry\'s and themes\' answers only, and says so', async () => {
    const st = await companyState('ACME', fakeDeps({ view: async () => view({ entity: null, own: [] }) }))
    assert.equal(st.new_to_network, true)
    assert.equal(st.company.up.length + st.company.down.length, 0)
    assert.match(stateText(st), /NEW TO THE NETWORK/)
})

test('companyState: a failed piece is a gap, not a failure; no price is no state', async () => {
    const st = await companyState('ACME', fakeDeps({ ptConsensus: async () => { throw new Error('fmp down') }, view: async () => { throw new Error('no network') } }))
    assert.deepEqual(st.gaps.sort(), ['network', 'street_target'])
    assert.equal(st.network, null)
    assert.equal(st.above.length, 0)
    assert.equal(checkInput(st.input).ok, true)
    assert.equal(await companyState('ACME', fakeDeps({ price: async () => null })), null)
    assert.equal(await companyState('', fakeDeps()), null)
})

test('snapshotOf caps the paths and keeps the calendar\'s date and kind', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ node_id: `n${i}`, option: 'y', p: 0.5, direction: 'up', size: 'small' }))
    const s = snapshotOf({ above: many, company: { up: [], down: [] }, calendar: [{ date: '2027-01-01', kind: 'earnings', what: 'x' }], price: 10, sigma: null, street: null, network: null })
    assert.equal(s.paths.length, 300)
    assert.equal(checkInput(s).ok, true)
})

test('companyState: the network\'s S&P carries SPY\'s σ — the size of its expected move (Roy, 2026-12-09); no SPY profile is a gap and no σ', async () => {
    const spyRow = { code: 'M_SPY', name: 'S&P 500 (SPY)', near: { p_win: 0.79, p_lose: 0.19 }, far: { p_win: 0.75, p_lose: 0.22 } }
    const asked = []
    const profile = async (s) => { asked.push(s); return { scales: { day: { sigma: s === 'SPY' ? 0.009 : 0.02 }, swing: { sigma: s === 'SPY' ? 0.059 : 0.08 }, long: { sigma: s === 'SPY' ? 0.102 : 0.15 } } } }
    const st = await companyState('ACME', fakeDeps({ head: async () => ({ ...head(), market: [spyRow] }), profile }))
    assert.deepEqual(asked.sort(), ['ACME', 'SPY'])
    assert.deepEqual(st.network.market, { near: { p_win: 0.79, p_lose: 0.19 }, far: { p_win: 0.75, p_lose: 0.22 }, sigma: { day: 0.009, swing: 0.059, long: 0.102 } })
    assert.deepEqual(st.sigma, { day: 0.02, swing: 0.08, long: 0.15 }, 'his own σ is the company\'s')
    const gone = await companyState('ACME', fakeDeps({ head: async () => ({ ...head(), market: [spyRow] }), profile: async (s) => { if (s === 'SPY') throw new Error('no bars'); return profile(s) } }))
    assert.deepEqual([gone.gaps, gone.network.market.sigma], [['spy_sigma'], null])
})

test('spyHead: the new network\'s S&P (Roy, 2026-12-14) — its latest scored week, its chance to rise / fall at all', async () => {
    const { spyHead, marketOf } = await import('../../services/prometheus/state.js')
    const st = [{ entity: 'M_SPY', week: '2026-12-05', scored: { near: { win: [0.1, 0, 0], lose: [0.9, 0, 0] }, far: null } },
        { entity: 'M_SPY', week: '2026-12-12', scored: { near: { win: [0.62, 0.3, 0.1], lose: [0.3, 0.1, 0.02] }, far: null } }, { entity: 'M_SPY', week: '2026-12-19' }]
    const h = spyHead(st)
    assert.deepEqual(h, { as_of: '2026-12-12', market: [{ code: 'M_SPY', near: { p_win: 0.62, p_lose: 0.3 }, far: null }] })
    assert.deepEqual(marketOf(h, 0.05), { near: { p_win: 0.62, p_lose: 0.3 }, far: null, sigma: 0.05 })
    assert.equal(spyHead([]), null)
})
