// The Forecast view on the new network (services/network/view.js — network-ui.md). No database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { monthView, readingsAt, heatAt, latestStates, questionView, monthsTo, networkView, entityPage, houseList, readSymbols, _setIO } from '../../services/network/view.js'

const M = (by, w, l, call = null) => ({ by, win: w, lose: l, call })

test('monthView: the sizes are cumulative — the chance up at all is the first; readings at the marks the timeline has', () => {
    assert.deepEqual(monthView(M('2027-01-11', [0.4, 0.2, 0.05], [0.3, 0.1, 0.01], { side: 'up', size: 'small' })), { by: '2027-01-11', p_win: 0.4, p_lose: 0.3, call: { side: 'up', size: 'small' } })
    const scored = { months: Array.from({ length: 6 }, (_, i) => M(`2027-0${i + 1}-01`, [0.5, 0, 0], [0.2, 0, 0])) }
    assert.deepEqual(readingsAt(scored, [1, 3, 12]).map(r => r.month), [1, 3], 'month 12 is past its timeline')
    assert.deepEqual(heatAt(scored, 3), { by: '2027-03-01', heat: 0.3, p_win: 0.5, p_lose: 0.2, call: null })
    assert.equal(heatAt(scored, 12), null)
})

test('latestStates: each entity\'s latest scored week; questionView: a set or assessed date, the answers\' odds', () => {
    const l = latestStates([{ entity: 'a', week: '2026-12-11', scored: {} }, { entity: 'a', week: '2026-12-12', scored: {} }, { entity: 'a', week: '2026-12-13' }])
    assert.equal(l.get('a').week, '2026-12-12', 'a State not scored yet does not count')
    const q = { text: 'Will X?', by: '2027-02-01', date: 'set', answers: [{ key: 'y', label: 'Yes', moves: 'up', size: 'small' }, { key: 'n', label: 'No', moves: 'none', size: 'none' }] }
    assert.deepEqual(questionView(q, { p: { y: 0.7, n: 0.3 } }), { text: 'Will X?', date: '2027-02-01', dated: 'set', answers: [{ label: 'Yes', p: 0.7, moves: 'up', size: 'small' }, { label: 'No', p: 0.3, moves: 'none', size: 'none' }] })
    assert.equal(questionView({ ...q, date: 'assessed' }, null).dated, 'assessed')
})

test('networkView: the rows by kind, coloured at the month asked; the economy and the world (no calls) are not rows', async () => {
    const E = (code, kind, parents = []) => ({ code, kind, name: code, parents, under: [] })
    const scored = { months: [M('2027-01-01', [0.6, 0, 0], [0.1, 0, 0], { side: 'up', size: 'small' }), M('2027-02-01', [0.2, 0, 0], [0.5, 0, 0])] }
    _setIO({ read: async (r) => (r === 'entity' ? [E('macro', 'economy'), E('S_10', 'sector'), E('10102030', 'industry', ['S_10']), E('T_x', 'theme')]
        : [{ entity: '10102030', week: '2026-12-12', scored }, { entity: 'S_10', week: '2026-12-12', scored }]) })
    const v = await networkView({ month: 2 })
    assert.equal(v.week, '2026-12-12')
    assert.deepEqual([v.sectors.length, v.industries.length, v.themes.length], [1, 1, 1])
    assert.equal(v.industries[0].sector, 'S_10')
    assert.equal(v.industries[0].heat.heat, -0.3)
    assert.equal(v.themes[0].heat, null, 'a theme not scored')
    _setIO({ read: async () => [] })
    assert.deepEqual(await networkView(), { week: null })
})

test('entityPage: its NOW, its timeline up to its last question, what is decided when, its movers, its companies (traded first)', async () => {
    const ents = [{ code: '10102030', kind: 'industry', name: 'Refining', parents: ['S_10'], under: ['C_VLO', 'C_MPC'] }, { code: 'S_10', kind: 'sector', name: 'Energy', parents: [], under: [] },
        { code: 'C_VLO', kind: 'company', name: 'Valero', facts: { symbol: 'VLO' }, parents: ['10102030'], under: [] }, { code: 'C_MPC', kind: 'company', name: 'Marathon', facts: { symbol: 'MPC' }, parents: ['10102030'], under: [] }]
    const months = Array.from({ length: 30 }, (_, i) => M(`2027-${String((i % 12) + 1).padStart(2, '0')}-01`.replace(/^2027/, String(2027 + Math.floor(i / 12))), [0.5, 0, 0], [0.2, 0, 0]))
    const q1 = { id: 'q1', entity: '10102030', text: 'Margins?', by: '2027-03-01', date: 'set', answers: [{ key: 'a', label: 'Up', moves: 'up', size: 'small' }] }
    const q2 = { id: 'q2', entity: 'S_10', text: 'OPEC?', by: '2027-02-01', date: 'assessed', answers: [] }
    _setIO({
        read: async (r, f) => {
            if (r === 'entity') return ents
            if (r === 'state' && f.entity === '10102030') return [{ entity: '10102030', week: '2026-12-12', now: { happening: [{ text: 'old', as_of: '2026-12-01' }, { text: 'new', as_of: '2026-12-10' }] }, scored: { months, events: [{ event: 'q2', v: -0.5 }, { event: 'q1', v: 0.3 }] } }]
            if (r === 'state') return [{ entity: 'C_VLO', week: '2026-12-12', scored: { months } }]
            if (r === 'question' && f.entity) return [q1]
            if (r === 'question') return [q2]
            if (r === 'odds') return [{ question: 'q1', week: '2026-12-12', p: { a: 0.6 } }]
            return []
        },
        trades: async () => [{ symbol: 'MPC' }],
    })
    const p = await entityPage('10102030', { month: 3 })
    assert.deepEqual(p.now.map(n => n.text), ['new', 'old'])
    assert.equal(p.timeline.length, 3, 'up to its last question (March 2027)')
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
    assert.equal(rows[2].fill, 1, 'longer than two years fills it')
    assert.ok(rows[0].fill > 0.24 && rows[0].fill < 0.26)
    assert.equal(monthsTo('2027-12-13', '2026-12-13'), 12)
    assert.equal(monthsTo(null), null)
})

test('readSymbols: the companies with a State in the latest week; a failed read is none', async () => {
    _setIO({ read: async () => [{ entity: 'C_A', week: '2026-12-11' }, { entity: 'C_B', week: '2026-12-04' }, { entity: 'I_1', week: '2026-12-11' }] })
    assert.deepEqual([...await readSymbols()], ['A'])
    _setIO({ read: async () => { throw new Error('down') } })
    assert.equal((await readSymbols()).size, 0)
})
