// The move of the layer above (services/network/moves.js, universe.js; network-architecture.md §7a). No network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moveRatio, measuredWith, linesOf, movesOf, measureMoves, _setDeps } from '../../services/network/moves.js'
import { isCommon, dollarVolume } from '../../services/network/universe.js'
import { linkEntities } from '../../services/network/entities.js'
import { KINDS, basketOf } from '../../services/network/kinds.js'

const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10))
/** A line whose daily return is `k` times a wobble's. */
const line = (n, k, seed = 0) => { const d = days(n), levels = [100]; for (let i = 1; i < n; i++) levels.push(levels[i - 1] * (1 + k * 0.01 * Math.sin(i * 1.7 + seed))); return { dates: d, levels } }
const THEME = { code: 'T_chips', name: 'Chips', description: '', members: [{ symbol: 'NVDA' }, { symbol: 'AMD' }] }
const ENTITIES = linkEntities({ themes: [THEME], covered: ['NVDA'], gics: new Map([['NVDA', { sector: '45', sub: '45301020', name: 'NVIDIA' }], ['AMD', { sector: '45', sub: '45301020' }]]) },
    [{ code: '453010', kind: 'industry', name: 'Semiconductors' }])
const by = new Map(ENTITIES.map(e => [e.code, e]))

test('moveRatio: the ratio and how much it explains; too few days say 1', () => {
    const base = line(200, 1), twice = { dates: base.dates, levels: base.levels.map((v, i) => 100 * (v / 100) ** 2) }
    const m = moveRatio(twice, base)
    assert.ok(Math.abs(m.ratio - 2) < 0.05 && m.fit > 0.99, JSON.stringify(m))
    assert.deepEqual(moveRatio(line(5, 1), line(5, 1)), { ratio: 1, fit: null, days: 4 })
})

test('basketOf and the members of a group kind', () => {
    assert.equal(basketOf('45301020', by), '453010')
    assert.equal(basketOf('10101010', by), null)
    const companies = [{ symbol: 'NVDA', gics: '45301020' }, { symbol: 'XOM', gics: '10102010' }]
    assert.deepEqual(KINDS.industry.members(by.get('453010'), { companies, byCode: by }), ['NVDA'])
    assert.deepEqual(KINDS.theme.members(by.get('T_chips')), ['NVDA', 'AMD'])
    assert.deepEqual([by.get('453010').sources.price, by.get('S_45').sources.price], [{ group: true }, { symbol: 'XLK' }])
})

test('measuredWith: its parents, then every index', () => {
    assert.deepEqual(measuredWith(by.get('C_NVDA'), by), ['453010', 'T_chips', 'M_SPY', 'M_QQQ', 'M_IWM', 'M_DIA'])
    assert.deepEqual(measuredWith(by.get('M_SPY'), by), ['M_QQQ', 'M_IWM', 'M_DIA'])
})

test('movesOf: a company against its group without itself; no line, no move', () => {
    const prices = new Map([['NVDA', line(200, 2)], ['AMD', line(200, 1)], ['XLK', line(200, 1)], ['SPY', line(200, 1, 3)]])
    const lines = linesOf(ENTITIES, prices, new Map([['453010', ['NVDA']], ['T_chips', ['NVDA', 'AMD']]]))
    assert.deepEqual([...lines.lines.keys()].sort(), ['453010', 'C_NVDA', 'M_SPY', 'S_45', 'T_chips'])
    const rows = new Map(movesOf(ENTITIES, by, lines).map(r => [r._id, r.moves]))
    const nvda = new Map(rows.get('C_NVDA').map(m => [m.with, m]))
    assert.equal(nvda.has('453010'), false, 'alone in its industry: no others to measure against')
    assert.ok(Math.abs(nvda.get('T_chips').ratio - 2) < 0.1, 'against AMD alone')
    assert.deepEqual(rows.get('453010').map(m => m.with), ['S_45', 'M_SPY'])
    assert.equal(rows.has('macro'), false)
})

test('measureMoves: the engine\'s prices, a fund\'s from the router; a company that trades too little counts in no group', async () => {
    const asked = [], saved = []
    const doc = (id, n, vol) => ({ _id: id, dates: line(n, 1).dates, close: line(n, id === 'NVDA' ? 2 : 1).levels, volume: Array(n).fill(vol) })
    const edb = { collection: (name) => ({
        find: (q) => ({ toArray: async () => (name === 'gics_companies'
            ? [{ symbol: 'NVDA', name: 'NVIDIA', market_cap: 4e12, sub_code: '45301020' }, { symbol: 'AMD', name: 'AMD', market_cap: 3e11, sub_code: '45301020' }, { symbol: 'TINY', name: 'Tiny', market_cap: 1e6, sub_code: '45301020' }]
            : q._id.$in.filter(s => ['NVDA', 'AMD'].includes(s)).map(s => doc(s, 200, s === 'AMD' ? 1 : 1e6))) }),
    }) }
    _setDeps({ read: async () => ENTITIES, engineDb: async () => edb, now: () => new Date('2026-07-20T00:00:00Z'),
        bars: async (s) => { asked.push(s); return s === 'IWM' ? [] : line(200, 1).dates.map((d, i) => ({ date: d, close: line(200, 1).levels[i] })) },
        db: async () => ({ collection: () => ({ bulkWrite: async (ops) => saved.push(...ops) }) }) })
    const r = await measureMoves()
    assert.equal(r.ok, true)
    assert.deepEqual(asked.filter(s => !s.startsWith('XL')).sort(), ['DIA', 'IWM', 'QQQ', 'SPY'], 'every fund from the router, every company from the engine')
    assert.equal(asked.length, 4 + 11)
    assert.deepEqual(r.gaps, ['IWM: no bars'])
    const nvda = r.rows.find(x => x._id === 'C_NVDA').moves.map(m => m.with)
    assert.equal(nvda.includes('T_chips'), false, 'AMD trades too little: the theme is NVDA alone')
    assert.equal(saved.length, r.rows.length)
    assert.deepEqual([isCommon({ symbol: 'FITB-PM' }), isCommon({ symbol: 'X', name: '7.25% notes due 2085' }), isCommon({ symbol: 'BRK-A' })], [false, false, true])
    assert.equal(dollarVolume({ dates: ['2026-01-01', '2026-01-02'], close: [10, 20], volume: [1, 1] }, '2026-01-01'), 10)
})

test('an index\'s parent moves are its fund\'s sector weights (Roy, 2026-12-14), told as shares', async () => {
    const { parentMovesOf, moveLine } = await import('../../services/network/moves.js')
    const { fundWeights } = await import('../../services/network/kinds.js')
    const w = fundWeights([{ sector: 'Technology', weightPercentage: 30 }, { sector: 'Information Technology', weightPercentage: 10 }, { sector: 'Healthcare', weightPercentage: '60%' }, { sector: 'Crypto', weightPercentage: 5 }])
    assert.deepEqual(w, { S_45: 0.4, S_35: 0.6 }, 'FMP\'s names read as GICS sectors; unknown ones left out; shares sum to 1')
    assert.equal(fundWeights([]), null)
    const moves = parentMovesOf({ code: 'M_SPY', kind: 'index', parents: ['S_45', 'S_35'], facts: { weights: w } }, new Map())
    assert.deepEqual(moves.map(m => [m.with, m.ratio, m.weight]), [['S_45', 0.4, true], ['S_35', 0.6, true]])
    assert.equal(moveLine(moves[0], 'Information Technology'), 'Information Technology is 40% of it (its fund\'s sector weight).')
})
