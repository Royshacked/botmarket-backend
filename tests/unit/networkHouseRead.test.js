import { test } from 'node:test'
import assert from 'node:assert/strict'
import { callsOf, houseRead, houseBook, _setIO } from '../../services/network/houseRead.js'

const w = (p_win, p_lose, call = null) => ({ p_win, p_lose, call })
const ROWS = [
    { code: 'M_SPY', name: 'S&P 500', kind: 'index', symbol: 'SPY', near: w(0.65, 0.2, { side: 'up', size: 'small' }), far: null },
    { code: 'S_40', name: 'Financials', kind: 'sector', near: w(0.3, 0.6, { side: 'down', size: 'small' }), far: w(0.2, 0.7, { side: 'down', size: 'medium' }) },
    { code: '40101010', name: 'Banks', kind: 'industry', near: w(0.3, 0.68, { side: 'down', size: 'small' }), far: w(0.5, 0.4) },
]

test('callsOf: the week\'s calls by window and side, the strongest first, an index with its fund', () => {
    const c = callsOf(ROWS)
    assert.deepEqual(c.near.up.map(x => [x.code, x.symbol, x.p]), [['M_SPY', 'SPY', 0.65]])
    assert.deepEqual(c.near.down.map(x => x.code), ['40101010', 'S_40'])
    assert.deepEqual([c.far.down.length, c.far.up.length], [1, 0])
})

test('houseRead (Roy, 2026-12-14: the old network off): the stories, the calls and the week\'s warnings', async () => {
    const large = (lose) => ({ win: [0.3, 0.2, 0.1], lose: [0.8, 0.7, lose] })
    _setIO({
        view: async () => ({ week: '2026-12-18', house: [{ code: 'E_US', text: 'The economy…' }], indices: [ROWS[0]], sectors: [ROWS[1]], industries: [ROWS[2]], themes: [] }),
        read: async (c) => c === 'entity' ? [{ code: 'S_40', name: 'Financials', kind: 'sector' }, { code: '40101010', name: 'Banks', kind: 'industry' }]
            : [{ entity: 'S_40', week: '2026-12-18', scored: { near: large(0.6), far: large(0.2), events: [] } }, { entity: '40101010', week: '2026-12-11', scored: { near: large(0.9) } }],
    })
    const r = await houseRead()
    assert.equal(r.week, '2026-12-18')
    assert.equal(r.house.length, 1)
    assert.deepEqual(r.warnings.map(x => [x.code, x.warning, x.window]), [['S_40', 'crisis', 'near']], 'only this week\'s, at the setting (0.5)')
    _setIO({ view: async () => ({ week: null }) })
    assert.deepEqual(await houseRead(), { week: null })
    _setIO({ view: async () => { throw new Error('down') } })
    assert.deepEqual(await houseRead(), { week: null })
})

test('houseBook: Covered on the new network — every horizon of every read trade, any verdict, by term, named', async () => {
    let asked = null
    _setIO({
        list: async (o) => { asked = o; return [
            { symbol: 'NVDA', term: 'long_term', horizons: [{ verdict: 'buy', ends_on: '2027-06-30', pt: 155, implied_pct: 18, odds: 0.75 }, { verdict: 'hold', ends_on: '2027-12-31', pt: 149, implied_pct: 14, odds: null }] },
            { symbol: 'SPY', term: 'swing', horizons: [{ verdict: 'hold', ends_on: '2027-03-31', pt: 703, implied_pct: 0, odds: null }] },
        ] },
        read: async () => [{ code: 'C_NVDA', name: 'NVIDIA' }, { code: 'M_SPY', name: 'S&P 500', facts: { symbol: 'SPY' } }],
    })
    const b = await houseBook()
    assert.deepEqual(asked.verdicts, ['buy', 'sell', 'hold'])
    assert.deepEqual(b.long_term.map(r => [r.symbol, r.name, r.rating, r.target_date]), [['NVDA', 'NVIDIA', 'buy', '2027-06-30'], ['NVDA', 'NVIDIA', 'hold', '2027-12-31']])
    assert.deepEqual(b.swing.map(r => [r.symbol, r.name, r.rating]), [['SPY', 'S&P 500', 'hold']])
    _setIO({ list: async () => { throw new Error('down') } })
    assert.deepEqual(await houseBook(), { swing: [], long_term: [] })
})

test('Themis pauses a tranche on the NEW network\'s crisis warnings: an index, or a sector the book holds, in the window', async () => {
    const { _marketCrisis } = await import('../../monitoring/themis.monitor.service.js')
    const read = async () => ({ warnings: [
        { code: 'M_IWM', name: 'Russell 2000', kind: 'index', warning: 'crisis', window: 'near', p: 0.62 },
        { code: 'S_40', name: 'Financials', kind: 'sector', warning: 'crisis', window: 'near', p: 0.55 },
        { code: 'S_60', name: 'Real Estate', kind: 'sector', warning: 'crisis', window: 'far', p: 0.7 },
        { code: 'C_ASTS', name: 'AST SpaceMobile', kind: 'company', warning: 'upside', window: 'near', p: 0.6 },
    ] })
    assert.deepEqual((await _marketCrisis('near', ['S_40'], read)).map(f => [f.code, f.line]), [['M_IWM', 'Russell 2000 62%'], ['S_40', 'Financials 55%']])
    assert.deepEqual((await _marketCrisis('near', [], read)).map(f => f.code), ['M_IWM'])
    assert.deepEqual(await _marketCrisis('far', ['S_40'], read), [])
})

test('one symbol, one entity: an index fund is its index, any other symbol a company — and Prometheus writes on it', async () => {
    const { entityCode } = await import('../../services/network/company.js')
    assert.equal(entityCode('qqq'), 'M_QQQ')
    assert.equal(entityCode('IWM'), 'M_IWM')
    assert.equal(entityCode(' nvda '), 'C_NVDA')
    const { commitQuestions } = await import('../../services/prometheus/questions.js')
    const asked = []
    const r = await commitQuestions([{ id: 'pq1' }], { symbol: 'QQQ' }, { read: async (kind, q) => { asked.push([kind, q.code ?? q.entity]); return [] } })
    assert.equal(r.ok, false)
    assert.deepEqual(asked.slice(0, 2), [['entity', 'M_QQQ'], ['state', 'M_QQQ']], 'it looks for the index, not C_QQQ')
})
