import { test } from 'node:test'
import assert from 'node:assert/strict'

import { basketsOf, pathsAbove, calendarOf, streetOf, factsOf, sigmaOf, illiquidOf, snapshotOf, companyState, stateText, ABOVE_SHOWN } from '../../services/prometheus/state.js'
import { checkInput } from '../../services/prometheus/model.js'

// Prometheus's input — the company's state (prometheus-company-layer.md §1; step 2).

const TODAY = '2026-12-04'
const co = { symbol: 'ACME', name: 'Acme Corp', sub_code: '45103010', industry_code: '451030', group_code: '4510', sector_code: '45', market_cap: 5e9 }
const head = () => ({
    run_id: 'run_1', as_of: '2026-12-03',
    rows: new Map([
        ['45103010', { level: 'sub_industry', code: '45103010', name: 'Application Software', p_win: 0.7, p_lose: 0.1 }],
        ['45', { level: 'sector', code: '45', name: 'Information Technology', p_win: 0.5, p_lose: 0.2 }],
        ['T_ai', { level: 'theme', code: 'T_ai', name: 'AI build-out', p_win: 0.4, p_lose: 0.3 }],
    ]),
    themes: [{ code: 'T_ai', members: ['ACME', 'OTHER'] }],
    companies: new Map(),
    market: [],
})
const node = (id, options, over = {}) => ({ node_id: id, question: `Q ${id}?`, status: 'live', resolve_by: '2027-03-01', options, ...over })
const opt = (key, p, effects = [], over = {}) => ({ key, label: `${key} label`, p, effects, ...over })
const eff = (code, direction = 'up', bucket = 'medium') => ({ code, direction, bucket, why: 'because', starts: 'now', lasts: 'quarters' })

test('the baskets: the GICS levels the network scores, nearest first, then the live themes it is in', () => {
    const b = basketsOf('acme', co, head())
    assert.deepEqual(b.map(x => [x.level, x.code]), [['sub_industry', '45103010'], ['sector', '45'], ['theme', 'T_ai']])
    assert.deepEqual(basketsOf('ACME', null, head()).map(x => x.level), ['theme'], 'an unclassified name keeps its themes')
    assert.deepEqual(basketsOf('ACME', co, null), [])
})

test('from above: one line per answer, through its nearest basket, ranked by chance × size', () => {
    const b = basketsOf('ACME', co, head())
    const nodes = [
        node('n1', [opt('yes', 0.6, [eff('45', 'up', 'small'), eff('45103010', 'down', 'large')]), opt('no', 0.4, [eff('99999999')])]),
        node('n2', [opt('a', 0.9, [eff('T_ai', 'up', 'small')]), opt('b', 0.1, [eff('45', 'down', 'small')], { dormant: true })]),
        node('n3', [opt('x', 0.5, [eff('45', 'up', 'large')])], { status: 'resolved' }),
        node('n4', [opt('x', 0.5, [eff('45', 'flat')])]),
    ]
    const lines = pathsAbove(b, nodes, '2026-12-03')
    assert.deepEqual(lines.map(l => [l.node_id, l.option, l.on.level, l.direction]), [['n1', 'yes', 'sub_industry', 'down'], ['n2', 'a', 'theme', 'up']],
        'the nearest basket speaks; no dormant option, no resolved question, no flat effect, no unrelated code')
    assert.equal(lines[0].p, 0.6)
    assert.equal(lines[0].decided_by, '2027-03-01')
})

test('from above: an answer under a branch carries that branch and its chance through it', () => {
    const b = basketsOf('ACME', co, head())
    const nodes = [
        node('p', [opt('hike', 0.5), opt('hold', 0.5)]),
        node('c', [opt('up', 0.4, [eff('45')]), opt('down', 0.6)], { given: { node_id: 'p', option: 'hike' } }),
    ]
    const [l] = pathsAbove(b, nodes, '2026-12-03')
    assert.equal(l.p, 0.2, '0.5 × 0.4')
    assert.match(l.under, /Q p\?.*hike label/)
})

test('from above: at most ABOVE_SHOWN lines', () => {
    const b = basketsOf('ACME', co, head())
    const nodes = Array.from({ length: ABOVE_SHOWN + 5 }, (_, i) => node(`n${i}`, [opt('y', 0.5, [eff('45')])]))
    assert.equal(pathsAbove(b, nodes, '2026-12-03').length, ABOVE_SHOWN)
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
    const parts = [{ key: 'co:ACME', name: 'Acme Corp', picked: [{ symbol: 'ACME', exposure: 'the whole of it' }], network: [], why: 'a big print' }]
    const cnodes = [node('c1', [opt('beat', 0.6, [eff('C_ACME', 'up')]), opt('miss', 0.4, [eff('C_ACME', 'down')])], { part: 'co:ACME', resolve_by: '2027-02-01' })]
    const coll = (name) => ({
        findOne: async () => (name === 'gics_companies' ? co : name === 'situation_company_look' ? { eps: { next: '2027-02-10', history: [] }, k8: [], illiquid: false, price: { dollar_volume: 5e7 } } : null),
        find: () => {
            const rows = name === 'situation_company_parts' ? parts : name === 'situation_company_nodes' ? cnodes : []
            const cur = { sort: () => cur, limit: () => cur, toArray: async () => rows }
            return cur
        },
    })
    const db = { collection: coll }
    return {
        head: async () => head(),
        run: async () => ({ nodes: [node('n1', [opt('yes', 0.7, [eff('45103010', 'up')]), opt('no', 0.3, [eff('45103010', 'down')])])] }),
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

test('companyState: the whole state, and its snapshot passes the trade\'s input check', async () => {
    const st = await companyState('acme', fakeDeps())
    assert.equal(st.symbol, 'ACME')
    assert.equal(st.new_to_network, false)
    assert.deepEqual(st.above.map(l => l.option), ['yes', 'no'])
    assert.deepEqual([st.company.up.map(l => l.option), st.company.down.map(l => l.option)], [['beat'], ['miss']], 'the option key put back on the company\'s lines')
    assert.deepEqual(st.calendar.map(e => e.kind), ['question', 'earnings', 'question'])
    assert.equal(st.illiquid, false)
    assert.deepEqual(st.gaps, [])
    const ci = checkInput(st.input)
    assert.equal(ci.ok, true, ci.reason)
    assert.equal(st.input.paths.length, 4)
    assert.deepEqual(st.input.paths.find(p => p.option === 'miss'), { node_id: 'c1', option: 'miss', p: 0.4, effect: -2 })
    const text = stateText(st)
    assert.match(text, /# ACME — Acme Corp/)
    assert.match(text, /What could LIFT it:/)
    assert.match(text, /\{c1 \/ beat\}/, 'every path cites its question and option')
})

test('stateText: his past is his own live trade only — the old coverage\'s calls are gone (Roy, 2026-12-06)', async () => {
    const st = await companyState('ACME', fakeDeps())
    assert.deepEqual(Object.keys(st.past), ['live'])
    assert.doesNotMatch(stateText(st), /old call|coverage call|old coverage/)
})

test('companyState: a name new to the network has its baskets\' paths only, and says so', async () => {
    const d = fakeDeps()
    const db = await d.db()
    const empty = { collection: (n) => (n === 'situation_company_parts' || n === 'situation_company_nodes' ? { find: () => ({ toArray: async () => [] }) } : db.collection(n)) }
    const st = await companyState('ACME', { ...d, db: async () => empty })
    assert.equal(st.new_to_network, true)
    assert.equal(st.company.up.length + st.company.down.length, 0)
    assert.match(stateText(st), /NEW TO THE NETWORK/)
})

test('companyState: a failed piece is a gap, not a failure; no price is no state', async () => {
    const st = await companyState('ACME', fakeDeps({ ptConsensus: async () => { throw new Error('fmp down') }, head: async () => { throw new Error('no run') } }))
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
