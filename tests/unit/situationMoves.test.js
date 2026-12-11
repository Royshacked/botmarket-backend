// HOW MUCH ONE ENTITY MOVES WHEN ANOTHER MOVES (services/situation/moves.js; network-architecture.md §4a): one service,
// every kind through the registry, a company never against itself, nothing saved when a source failed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moveRatio, movesOf, measureMoves, MEASURED, MOVES, _setDeps } from '../../services/situation/moves.js'
import { groupLine, groupOf } from '../../services/situation/regression.js'
import { KINDS } from '../../services/situation/entities.js'
import { rng } from '../../services/situation/industries.js'

const N = 200
const days = Array.from({ length: N }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10))
/** A repeatable daily move, different for every seed. */
const moves = (seed) => { const next = rng(seed); return days.map(() => (next() - 0.5) / 25) }
const line = (rs, dates = days) => { let l = 100; return { dates, levels: rs.map((r, i) => (l *= i ? 1 + r : 1)) } }
const times = (rs, k, own = rs.map(() => 0)) => rs.map((r, i) => k * r + own[i])

test('moveRatio: 1.4 times the other, and how much of its moves the other explains', () => {
    const its = moves(1)
    const exact = moveRatio(line(times(its, 1.4)), line(its))
    assert.deepEqual(exact, { ratio: 1.4, fit: 1, days: N - 1 })
    const mixed = moveRatio(line(times(its, 1.4, moves(2))), line(its))
    assert.ok(Math.abs(mixed.ratio - 1.4) < 0.15 && mixed.fit > 0.5 && mixed.fit < 0.8, JSON.stringify(mixed))
    assert.ok(moveRatio(line(times(its, -0.5)), line(its)).ratio < 0, 'it can move the other way')
})

test('moveRatio: too few days is 1 and no fit; a short noisy history is pulled toward 1', () => {
    const its = moves(1), cut = (l, n) => ({ dates: l.dates.slice(-n), levels: l.levels.slice(-n) })
    assert.deepEqual(moveRatio(cut(line(its), 5), line(its)), { ratio: 1, fit: null, days: 4 })
    assert.deepEqual(moveRatio({ dates: [], levels: [] }, line(its)), { ratio: 1, fit: null, days: 0 })
    const noisy = line(times(its, 3, times(moves(5), 4)))
    const long = Math.abs(moveRatio(noisy, line(its)).ratio - 1), short = Math.abs(moveRatio(cut(noisy, 14), line(its)).ratio - 1)
    assert.ok(short < long, `${short} < ${long}`)
})

test('moveRatio: a day one of them has no price for is stepped over, on both sides', () => {
    const its = moves(1), own = line(times(its, 2)), other = line(its)
    const gap = { dates: own.dates.filter((_, i) => i !== 50), levels: own.levels.filter((_, i) => i !== 50) }
    assert.ok(Math.abs(moveRatio(gap, other).ratio - 2) < 0.01)
    assert.ok(Number.isFinite(moveRatio({ ...own, levels: own.levels.map((v, i) => (i === 50 ? null : v)) }, other).ratio))
})

test('groupLine: the members\' average; without one of them, the others\'', () => {
    const g = groupOf(new Map([['A', { dates: days.slice(0, 2), levels: [10, 11] }], ['B', { dates: days.slice(0, 2), levels: [10, 13] }]]))
    assert.ok(Math.abs(groupLine(g).levels[1] - 120) < 1e-9)
    assert.ok(Math.abs(groupLine(g, 'A').levels[1] - 130) < 1e-9)
    assert.deepEqual(groupLine(groupOf(new Map([['A', { dates: days.slice(0, 2), levels: [10, 11] }]])), 'A').levels, [100], 'alone: nothing to measure against')
})

test('movesOf: what each kind is measured against comes from the registry; a company against the others, not itself', () => {
    const a = moves(1), b = moves(2), group = groupOf(new Map([['A', line(a)], ['B', line(b)]]))
    const rows = movesOf(new Map([
        ['M_SPY', { code: 'M_SPY', line: line(moves(3)) }], ['S_45', { code: 'S_45', line: line(moves(4)) }],
        ['45301020', { code: '45301020', line: groupLine(group), group }],
        ['T_x', { code: 'T_x', line: groupLine(group), group, sectors: ['S_45', 'S_10'] }],
        ['C_A', { code: 'C_A', symbol: 'A', line: line(a), basket: '45301020', themes: ['T_x'] }],
        ['C_Z', { code: 'C_Z', symbol: 'Z', line: line(moves(6)), basket: '45301020', themes: [] }],
    ]))
    const of = (c) => rows.find(r => r._id === c)
    assert.equal(of('M_SPY'), undefined, 'an index is measured against nothing')
    assert.deepEqual(of('S_45').moves.map(m => m.with), ['M_SPY'])
    assert.deepEqual(of('45301020').moves.map(m => m.with), ['S_45'])
    assert.deepEqual(of('T_x').moves.map(m => m.with), ['S_45'], 'a sector with no line is left out')
    assert.deepEqual(of('C_A').moves.map(m => m.with), ['45301020', 'T_x', 'M_SPY'])
    assert.equal(of('C_A').moves[0].ratio, moveRatio(line(a), line(b)).ratio, 'A against B alone')
    assert.equal(of('C_Z').moves[0].ratio, moveRatio(line(moves(6)), groupLine(group)).ratio, 'not a member: the whole group')
})

test('every kind the registry measures has a line, and every line a kind', () => {
    assert.deepEqual(Object.keys(KINDS).filter(k => KINDS[k].movesWith && !MEASURED[k]), [])
    assert.deepEqual(Object.keys(MEASURED).filter(k => !KINDS[k]), [])
})

function world({ gaps = [] } = {}) {
    const saved = [], dates = days, price = (seed) => line(moves(seed))
    const docs = {
        industry_index: [{ _id: 'industry_group:1010', ...price(1) }, { _id: 'industry:453010', ...price(1) }, { _id: 'sub_industry:45301020', ...price(1) }],
        daily_prices_recent: ['A', 'B', 'C', 'D'].map((s, i) => ({ _id: s, dates, close: price(i + 2).levels, volume: dates.map(() => (s === 'C' ? 1 : 1e6)) })),
        gics_companies: [{ symbol: 'A', sector_code: '45' }, { symbol: 'D', sector_code: '20' }],
    }
    _setDeps({
        now: () => new Date('2026-12-11T10:00:00Z'), db: async () => ({ collection: (n) => ({ bulkWrite: async (ops) => { saved.push([n, ops]) } }) }),
        engineDb: async () => ({ collection: (n) => ({ find: () => ({ toArray: async () => docs[n] }) }) }),
        universe: async () => ['A', 'B', 'C'].map(symbol => ({ symbol, basket: 'sub_industry:45301020' })),
        themes: async () => [{ code: 'T_new', members: [{ symbol: 'A' }, { symbol: 'D' }] }],
        market: async () => ({ lines: [{ _id: 'market:M_SPY', ...price(9) }], gaps }),
        sectors: async () => ({ lines: ['S_10', 'S_20', 'S_45'].map((c, i) => ({ _id: `sector:${c}`, ...price(10 + i) })), gaps: [] }),
    })
    return saved
}

test('measureMoves: a live theme is measured with no code of its own — itself and its members; one document an entity', async () => {
    const saved = world()
    const r = await measureMoves()
    assert.equal(r.ok, true, r.reason)
    const of = (c) => r.rows.find(x => x._id === c)
    assert.deepEqual(of('T_new').moves.map(m => m.with).sort(), ['S_20', 'S_45'])
    assert.deepEqual(of('C_A').moves.map(m => m.with), ['45301020', 'T_new', 'M_SPY'])
    assert.equal(of('C_A').on, '2026-12-11')
    // C trades too little to count in the industry's move: A is measured against B alone. C is still measured.
    assert.equal(of('C_A').moves[0].ratio, moveRatio(line(moves(2)), line(moves(3))).ratio)
    assert.ok(of('C_C'))
    assert.deepEqual([saved.length, saved[0][0], saved[0][1].length], [1, MOVES, r.rows.length])
})

test('measureMoves: a source that could not be read saves nothing; a dry run saves nothing', async () => {
    let saved = world({ gaps: ['SPY: no bars'] })
    assert.deepEqual(await measureMoves(), { ok: false, reason: 'SPY: no bars' })
    assert.equal(saved.length, 0)
    saved = world()
    assert.equal((await measureMoves({ save: false })).ok, true)
    assert.equal(saved.length, 0)
})
