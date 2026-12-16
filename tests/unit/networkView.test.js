// The Forecast view on the new network (services/network/view.js — network-ui.md). No database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { windowView, windowOf, pathOf, latestStates, questionView, monthsTo, networkView, entityPage, houseList, readSymbols, _setIO } from '../../services/network/view.js'

const W = (w, l, call = null, from = '2027-01-01', to = '2027-07-01') => ({ from, to, win: w, lose: l, call })

test('windowView: the chance up at all is the first size; heat = win − lose; not clear is null. pathOf: week by week', () => {
    const v = windowView(W([0.4, 0.2, 0.05], [0.3, 0.1, 0.01], { side: 'up', size: 'small' }))
    assert.deepEqual({ ...v, ladder: undefined }, { from: '2027-01-01', to: '2027-07-01', p_win: 0.4, p_lose: 0.3, heat: 0.1, call: { side: 'up', size: 'small' }, ladder: undefined, big: false, expected: null })
    assert.deepEqual([v.ladder.up, v.ladder.down, v.ladder.moves], [[0.4, 0.2, 0.05], [0.3, 0.1, 0.01], null], 'the ladder: every size, in words')
    assert.equal(windowView(null), null)
    assert.deepEqual([windowOf('far'), windowOf('x'), windowOf()], ['far', 'near', 'near'])
    const path = pathOf([{ week: '2026-12-12', scored: { near: W([0.6, 0, 0], [0.1, 0, 0]), far: null } }, { week: '2026-12-05', scored: { near: W([0.5, 0, 0], [0.2, 0, 0]), far: null } }, { week: '2026-12-04' }])
    assert.deepEqual(path.map(p => [p.week, p.near.p_win, p.far]), [['2026-12-05', 0.5, null], ['2026-12-12', 0.6, null]])
})

test('latestStates: each entity\'s latest scored week; questionView: a set or assessed date, the answers\' odds', () => {
    const l = latestStates([{ entity: 'a', week: '2026-12-11', scored: {} }, { entity: 'a', week: '2026-12-12', scored: {} }, { entity: 'a', week: '2026-12-13' }])
    assert.equal(l.get('a').week, '2026-12-12', 'a State not scored yet does not count')
    const q = { text: 'Will X?', by: '2027-02-01', date: 'set', answers: [{ key: 'y', label: 'Yes', moves: 'up', size: 'small' }, { key: 'n', label: 'No', moves: 'none', size: 'none' }] }
    assert.deepEqual(questionView(q, { p: { y: 0.7, n: 0.3 } }), { text: 'Will X?', date: '2027-02-01', dated: 'set', answers: [{ label: 'Yes', p: 0.7, moves: 'up', size: 'small' }, { label: 'No', p: 0.3, moves: 'none', size: 'none' }] })
    assert.equal(questionView({ ...q, date: 'assessed' }, null).dated, 'assessed')
})

test('networkView: the rows by kind, coloured by the window asked; the economy and the world (no calls) are not rows', async () => {
    const E = (code, kind, parents = []) => ({ code, kind, name: code, parents, under: [] })
    const scored = { near: W([0.6, 0, 0], [0.1, 0, 0], { side: 'up', size: 'small' }), far: W([0.2, 0, 0], [0.5, 0, 0]) }
    _setIO({ read: async (r) => (r === 'entity' ? [E('macro', 'economy'), E('S_10', 'sector'), E('10102030', 'industry', ['S_10']), E('T_x', 'theme')]
        : [{ entity: '10102030', week: '2026-12-12', scored }, { entity: 'S_10', week: '2026-12-12', scored }]) })
    const v = await networkView({ window: 'far' })
    assert.equal(v.week, '2026-12-12')
    assert.deepEqual([v.sectors.length, v.industries.length, v.themes.length], [1, 1, 1])
    assert.equal(v.industries[0].sector, 'S_10')
    assert.equal(v.industries[0].heat.heat, -0.3); assert.equal(v.industries[0].near.call.side, 'up'); assert.equal(v.window, 'far')
    assert.equal(v.themes[0].heat, null, 'a theme not scored')
    _setIO({ read: async () => [] })
    assert.deepEqual(await networkView(), { week: null })
})

test('entityPage: its NOW, its near / far and their path, what is decided when, its movers, its companies (traded first)', async () => {
    const ents = [{ code: '10102030', kind: 'industry', name: 'Refining', parents: ['S_10'], under: ['C_VLO', 'C_MPC'] }, { code: 'S_10', kind: 'sector', name: 'Energy', parents: [], under: [] },
        { code: 'C_VLO', kind: 'company', name: 'Valero', facts: { symbol: 'VLO' }, parents: ['10102030'], under: [] }, { code: 'C_MPC', kind: 'company', name: 'Marathon', facts: { symbol: 'MPC' }, parents: ['10102030'], under: [] }]
    const near = W([0.5, 0, 0], [0.2, 0, 0]), far = null
    const q1 = { id: 'q1', entity: '10102030', text: 'Margins?', by: '2027-03-01', date: 'set', answers: [{ key: 'a', label: 'Up', moves: 'up', size: 'small' }] }
    const q2 = { id: 'q2', entity: 'S_10', text: 'OPEC?', by: '2027-02-01', date: 'assessed', answers: [] }
    _setIO({
        read: async (r, f) => {
            if (r === 'entity') return ents
            if (r === 'state' && f.entity === '10102030') return [{ entity: '10102030', week: '2026-12-12', now: { happening: [{ text: 'old', as_of: '2026-12-01' }, { text: 'new', as_of: '2026-12-10' }] }, scored: { near, far, events: [{ event: 'q2', v: -0.5 }, { event: 'q1', v: 0.3 }] } }]
            if (r === 'state') return [{ entity: 'C_VLO', week: '2026-12-12', scored: { near, far } }]
            if (r === 'question' && f.entity) return [q1]
            if (r === 'question') return [q2]
            if (r === 'odds') return [{ question: 'q1', week: '2026-12-12', p: { a: 0.6 } }]
            return []
        },
        trades: async () => [{ symbol: 'MPC' }],
    })
    const p = await entityPage('10102030')
    assert.deepEqual(p.now.map(n => n.text), ['new', 'old'])
    assert.equal(p.near.heat, 0.3); assert.equal(p.far, null, 'not clear'); assert.equal(p.path.length, 1)
    assert.deepEqual(p.decided.map(q => [q.text, q.dated, q.answers[0].p]), [['Margins?', 'set', 0.6]])
    assert.deepEqual(p.movers.map(m => [m.text, m.helps, m.from]), [['OPEC?', false, 'Energy'], ['Margins?', true, null]])
    assert.deepEqual(p.companies.map(c => [c.symbol, c.traded]), [['MPC', true], ['VLO', false]])
    assert.deepEqual(p.parents, [{ code: 'S_10', name: 'Energy' }])
    assert.equal(await entityPage('nope'), null)
})

test('houseList: only companies the network read in its latest week (OLD was read the week before); the gated verdicts only (BUY for now), a row a horizon, its length as the diagonal\'s share, the nearest end first', async () => {
    _setIO({ trades: async () => [
        { symbol: 'AAA', horizons: [{ verdict: 'buy', ends_on: '2027-12-13', pt: 10, scenarios: [{ direction: 'up', p: 0.7 }] }, { verdict: 'sell', ends_on: '2027-03-01' }, { verdict: 'buy', ends_on: '2026-12-01' }] },
        { symbol: 'BBB', horizons: [{ verdict: 'buy', ends_on: '2027-06-13', scenarios: [] }, { verdict: 'buy', ends_on: '2030-01-01', scenarios: [] }] },
        { symbol: 'OLD', horizons: [{ verdict: 'buy', ends_on: '2027-06-13', scenarios: [] }] },
    ], read: async (kind) => kind === 'state' ? [{ entity: 'C_AAA', week: '2026-12-11' }, { entity: 'C_BBB', week: '2026-12-11' }, { entity: 'C_OLD', week: '2026-12-04' }, { entity: 'S_10', week: '2026-12-11' }] : [] })
    const rows = await houseList({ today: '2026-12-13' })
    assert.deepEqual(rows.map(r => [r.symbol, r.ends_on]), [['BBB', '2027-06-13'], ['AAA', '2027-12-13'], ['BBB', '2030-01-01']])
    assert.equal(rows[1].odds, 0.7)
    assert.deepEqual(rows.map(r => r.term), ['swing', 'long_term', 'long_term'], 'swing: ending within the near window (6 months)')
    assert.equal(rows[2].fill, 1, 'longer than two years fills it')
    assert.deepEqual(rows.map(r => r.horizons.length), [1, 1, 1])
    // One row a name a term: two long-term horizons on one row, nearest first.
    _setIO({ trades: async () => [{ symbol: 'NVDA', horizons: [{ verdict: 'buy', ends_on: '2027-02-24', pt: 145 }, { verdict: 'buy', ends_on: '2027-06-30', pt: 155 }, { verdict: 'buy', ends_on: '2027-12-31', pt: 149 }] }],
        read: async (kind) => kind === 'state' ? [{ entity: 'C_NVDA', week: '2026-12-11' }] : [] })
    const nv = await houseList({ today: '2026-12-13' })
    assert.deepEqual(nv.map(r => [r.term, r.ends_on, r.horizons.map(h => h.ends_on)]), [['swing', '2027-02-24', ['2027-02-24']], ['long_term', '2027-06-30', ['2027-06-30', '2027-12-31']]])
    assert.equal(nv[1].horizons[1].pt, 149)
    assert.ok(rows[0].fill > 0.24 && rows[0].fill < 0.26)
    assert.equal(monthsTo('2027-12-13', '2026-12-13'), 12)
    assert.equal(monthsTo(null), null)
})

test('readSymbols: the companies with a State in the latest week; a failed read is none', async () => {
    _setIO({ read: async (c) => c === 'entity' ? [{ code: 'X_GLD', facts: { symbol: 'gld' } }] : [{ entity: 'C_A', week: '2026-12-11' }, { entity: 'C_B', week: '2026-12-04' }, { entity: 'I_1', week: '2026-12-11' },
        { entity: 'M_SPY', week: '2026-12-11' }, { entity: 'X_GLD', week: '2026-12-11' }] })
    // Plug-in (Roy, 2026-12-14): a company, an index's fund, and any kind with a traded symbol.
    assert.deepEqual([...await readSymbols()].sort(), ['A', 'GLD', 'SPY'])
    _setIO({ read: async () => { throw new Error('down') } })
    assert.equal((await readSymbols()).size, 0)
})

test('houseList: each horizon carries what to do NOW (house/now.js) — SPCX\'s long BUY after HOLDs with no setup is a wait, a BUY with an open way in is buy', async () => {
    _setIO({ trades: async () => [
        { id: 't1', symbol: 'SPCX', horizons: [{ key: 'h1', verdict: 'hold', ends_on: '2027-01-19' }, { key: 'h2', verdict: 'hold', ends_on: '2027-12-12' }, { key: 'h3', verdict: 'buy', ends_on: '2028-12-12', scenarios: [] }] },
        { id: 't2', symbol: 'AAA', horizons: [{ key: 'h1', verdict: 'buy', ends_on: '2027-12-13', scenarios: [] }] },
    ], setups: async () => [{ symbol: 'AAA', trade_id: 't2', made_at: '2026-12-14', horizons: [{ key: 'h1', ends_on: '2027-12-13', side: 'long', setup: true, scenarios: [
        { id: 'A', label: 'now', entry: { kind: 'now', price: 50 }, stop: { price: 45 }, targets: [{ price: 60, rr: 2 }], when: { kind: 'now' }, valid_until: '2027-01-01' }] }] }],
    read: async (kind) => kind === 'state' ? [{ entity: 'C_SPCX', week: '2026-12-11' }, { entity: 'C_AAA', week: '2026-12-11' }] : [] })
    const rows = await houseList({ today: '2026-12-14' })
    assert.deepEqual(Object.fromEntries(rows.map(r => [r.symbol, r.now])), { SPCX: { act: 'wait', for: 'horizon', until: '2027-12-12' }, AAA: { act: 'buy' } })
    _setIO({ setups: async () => [] })
})
