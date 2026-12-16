// The memory, read (services/network/memory.js, score.js's past parts, view.js's expected return, sizes.js's units —
// network-architecture.md §9d). No database, no network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { earningsRecord, recordLine, memoryLines, memoryBlock, answeredEvent,
    upkeepMemory, _setIO as _setMemory } from '../../services/network/memory.js'
import { planOf, movesOf, drawWorld, rng, simulate, solvedParts, _setIO as _setScore } from '../../services/network/score.js'
import { stillAhead, OPEN_ENDED_MONTHS } from '../../services/network/windows.js'
import { expectedReturn } from '../../services/network/view.js'
import { sigmaOfUnits, unitsOfSigma, SIZE_SIGMA } from '../../services/sizes.js'
import { linkEntities } from '../../services/network/entities.js'

const ab = (x1, x63) => ({ 1: x1, 2: x1, 5: x1, 21: (x1 + x63) / 2, 63: x63, 126: null })
const ev = (over = {}) => ({ id: 'e1', entity: 'C_DIS', date: '2026-12-01', kind: 'deal', by: 'model', direction: 'up', size: 'medium', lasts_months: 6, expected: 'surprise', what: 'A deal', abnormal: ab(0.01, 0.03), ...over })

test('sizes: the score\'s units and σ go both ways through the sizes\' points, the sign kept', () => {
    assert.equal(sigmaOfUnits(1), SIZE_SIGMA.small)
    assert.equal(sigmaOfUnits(-3), -SIZE_SIGMA.large)
    assert.equal(sigmaOfUnits(0), 0)
    for (const v of [0.3, 1, 1.5, 2.5, 4, -2.2]) assert.ok(Math.abs(unitsOfSigma(sigmaOfUnits(v)) - v) < 1e-9, `round trip at ${v}`)
})

test('stillAhead: an effect spread evenly over its period — the share still ahead; not started: all of it, later; over: none', () => {
    const half = stillAhead('2026-10-01', '2026-12-01', { lasts: 4 })
    assert.ok(Math.abs(half.share - (4 - 61 / 30.44) / 4) < 1e-9)
    assert.deepEqual([half.delay, half.months], [0, 2])
    assert.equal(stillAhead('2026-01-01', '2026-12-01', { lasts: 3 }), null, 'over')
    assert.deepEqual(stillAhead('2026-11-20', '2026-12-01', { starts: 3, lasts: 3 }), { share: 1, delay: 2, months: 3 }, 'starts in ~2.6 months: month 3 of the timeline')
    assert.equal(stillAhead('2026-12-01', '2026-12-01', { lasts: Infinity }).months, OPEN_ENDED_MONTHS, '"years": counted for OPEN_ENDED_MONTHS')
    assert.equal(stillAhead(null, '2026-12-01', { lasts: 3 }), null)
})

test('earningsRecord: the last reports against the Street (code), the usual move by the second day and after', () => {
    const r = (d, s, a2, a21) => ev({ id: d, date: d, kind: 'earnings', by: 'code', surprise: s, abnormal: { 2: a2, 21: a21 } })
    assert.equal(earningsRecord([r('2026-01-01', 0.1, 0.02, 0.03)]), null, 'under 4 reports: none')
    const rec = earningsRecord([r('2026-01-01', 0.1, 0.02, 0.03), r('2026-04-01', -0.05, -0.04, -0.03), r('2026-07-01', 0.02, 0.01, 0.02), r('2026-10-01', 0.03, -0.06, -0.06)])
    assert.deepEqual([rec.reports, rec.beats, rec.misses], [4, 3, 1])
    assert.ok(Math.abs(rec.day_move - 0.03) < 1e-12)
    assert.match(recordLine(rec), /beat the Street's estimate 3 times, missed 1/)
})

test('memoryLines: what still acts first, then the large or surprising ones; the record last; none: no block', () => {
    const lines = memoryLines([ev({ id: 'a', date: '2026-11-01', lasts_months: 6 }), ev({ id: 'b', date: '2025-01-01', lasts_months: 3, size: 'large', what: 'Old big news' }),
        ev({ id: 'c', date: '2025-02-01', lasts_months: 1, size: 'small', expected: 'expected', what: 'Old small news' }), ev({ id: 'f', date: '2027-02-01', what: 'Future' })], '2026-12-15')
    assert.equal(lines[0], 'Still acting:')
    assert.ok(lines.some(l => l.includes('Old big news')) && !lines.some(l => l.includes('Old small news')) && !lines.some(l => l.includes('Future')))
    assert.match(lines[1], /2026-11-01: A deal \(up, medium, surprise\) — the price \+2\.0% beyond the market 21 trading days after/)
    assert.deepEqual(memoryBlock([]), [])
    assert.match(memoryBlock(lines)[0], /WHAT ALREADY HAPPENED/)
})

test('answeredEvent: an answered question joins the memory as the network\'s own event, on its day', () => {
    const q = { id: 'q1', entity: 'C_DIS', text: 'Does the deal close?', answers: [{ key: 'yes', label: 'Yes', moves: 'up', size: 'large', lasts: 'quarters' }], answered: { answer: 'yes', on: '2026-12-10', source: 'x' } }
    const e = answeredEvent(q)
    assert.deepEqual([e.id, e.date, e.direction, e.size, e.by, e.what], ['q_q1', '2026-12-10', 'up', 'large', 'network', 'Does the deal close? → Yes'])
    assert.equal(answeredEvent({ ...q, answered: null }), null)
})

const WEEK = '2026-12-11'
const ENTITIES = linkEntities({ themes: [], covered: [{ symbol: 'DIS', name: 'Disney', gics: '502020' }], gics: new Map() }, [{ code: '502020', kind: 'industry', name: 'Movies' }])

test('solvedParts: an answer that came still acts by its size × the share ahead, on its entity and where its influences reached; as-today and over: none', () => {
    const q = (over) => ({ id: 'q1', entity: 'C_DIS', event: 'ev1', as_today: 'same', answers: [{ key: 'yes', moves: 'up', size: 'large', starts: 'now', lasts: 'quarters' }, { key: 'same', moves: 'up', size: 'small', starts: 'now', lasts: 'quarters' }],
        answered: { answer: 'yes', on: '2026-11-01' }, ...over })
    const inf = { from: { question: 'q1', answer: 'yes' }, to: { entity: 'C_X' }, direction: 'down', size: 'medium', starts: 'now', lasts: 'weeks', event: 'ev1' }
    const timing = { starts: { now: 0, months: 3 }, lasts: { weeks: 1, quarters: 3, years: Infinity } }
    const xs = solvedParts(WEEK, { answered: [q()], influences: [inf], timing })
    const share = stillAhead('2026-11-01', WEEK, { lasts: 3 }).share
    assert.deepEqual(xs, [{ code: 'C_DIS', event: 'ev1', route: 'own', v: Math.round(3 * share * 1000) / 1000, s: 0, L: 2 }], 'the one-month influence is over')
    assert.deepEqual(solvedParts(WEEK, { answered: [q({ answered: { answer: 'same', on: '2026-11-01' } })], timing }), [], 'as today: nothing')
    assert.deepEqual(solvedParts(WEEK, { answered: [q({ answered: { answer: 'yes', on: '2027-01-01' } })], timing }), [], 'answered after the week: not yet')
    const fresh = solvedParts(WEEK, { answered: [q({ answered: { answer: 'yes', on: '2026-12-08' } })], influences: [inf], timing })
    assert.deepEqual(fresh.map(x => [x.code, x.route, Math.sign(x.v)]), [['C_DIS', 'own', 1], ['C_X', 'influence', -1]])
})

test('the score: a solved answer is certain and passes down to children like any answer', () => {
    const co = ENTITIES.find(e => e.code === '502020'), parent = co.parents[0]
    const p = planOf(WEEK, { entities: ENTITIES, questions: [], odds: new Map(), influences: [], ratios: new Map([[co.code, [{ with: parent, ratio: 1, fit: 0.25 }]]]),
        solved: [{ code: parent, event: 'ev1', route: 'own', v: 2, s: 0, L: 2 }] })
    const m = movesOf(p, drawWorld(p, rng(1)))
    assert.deepEqual(m.get(parent).get('ev1'), [{ m: 1, v: 2, s: 0, L: 2 }])
    assert.deepEqual(m.get(co.code).get('ev1'), [{ m: 1, v: 1, s: 0, L: 2 }], 'through the parent, × its correlation')
})

test('expectedReturn: the market\'s part plus the network\'s average move in σ × its own σ, in percent, to the date', () => {
    const scored = { months: [{ by: '2027-01-11', expected_sigma: 0.2 }, { by: '2027-02-11', expected_sigma: 0.3 }] }
    const r = expectedReturn({ scored, week: WEEK, to: '2027-02-01', today: '2026-12-15', sigma: { swing: 0.08 }, beta: 1, climb: 0.07, withMarket: true })
    const months = Math.round(((Date.parse('2027-02-01') - Date.parse('2026-12-15')) / 864e5) / 30.44 * 10) / 10
    const market = (1.07 ** (months / 12) - 1) * 100, network = 0.3 * 0.08 * Math.sqrt(3) * 100
    assert.equal(r.market, Math.round(market * 10) / 10)
    assert.equal(r.network, Math.round(network * 10) / 10)
    assert.equal(r.pct, Math.round((market + network) * 10) / 10)
    assert.equal(expectedReturn({ scored: { months: [{ by: '2027-01-11' }] }, week: WEEK, to: '2027-01-01', sigma: { swing: 0.08 }, beta: 1 }), null, 'a score without it: none')
    assert.equal(expectedReturn({ scored, week: WEEK, to: '2027-01-01', sigma: null, beta: 1 }), null, 'no σ: none')
    assert.equal(expectedReturn({ scored, week: WEEK, to: '2027-01-01', today: '2026-12-15', sigma: { swing: 0.08 }, beta: null, climb: 0.07, withMarket: true }).market, 0, 'no ratio: no market part')
    const off = expectedReturn({ scored, week: WEEK, to: '2027-02-01', today: '2026-12-15', sigma: { swing: 0.08 }, beta: 1, climb: 0.07, withMarket: false })
    assert.deepEqual([off.market, off.pct], [0, r.network], 'the market part set aside: the network\'s alone')
})

test('upkeepMemory: answers and new reports join, recent events are measured again, a read entity with none is built; dry run writes nothing', async () => {
    const writes = [], built = []
    const coll = { find: () => ({ toArray: async () => [ev({ id: 'old', date: '2026-12-01', abnormal: null })] }), updateOne: async (q, u) => writes.push(u.$set) }
    _setMemory({
        db: async () => ({ collection: () => coll }),
        read: async (k, f) => (k === 'entity' ? [{ code: 'C_DIS', kind: 'company', name: 'Disney', facts: { symbol: 'DIS' }, parents: [] }, { code: 'C_NEW', kind: 'company', name: 'New', facts: { symbol: 'NEW' }, parents: [] }]
            : f.status === 'answered' ? [{ id: 'q1', entity: 'C_DIS', text: 'Q?', answers: [{ key: 'y', label: 'Y', moves: 'down', size: 'small', lasts: 'weeks' }], answered: { answer: 'y', on: '2026-12-09' } }] : []),
        earnings: async () => ({ events: [{ date: '2026-12-03', kind: 'earnings', by: 'code', direction: 'up', size: 'small', what: 'EPS', surprise: 0.05 }], gaps: [] }),
        bars: async () => ({ dates: ['2026-11-28', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-09', '2026-12-10'], levels: [100, 101, 102, 103, 104, 105, 106] }),
        moves: async () => new Map([['C_DIS', { moves: [{ with: 'M_SPY', ratio: 1 }] }]]),
        lines: async () => ({ lines: new Map() }),
        build: async (e) => { built.push(e.code); return { cost_usd: 0.2, gaps: [] } },
        now: () => Date.parse('2026-12-15'),
    })
    const dry = await upkeepMemory('2026-12-12', { read: ['C_DIS', 'C_NEW'], apply: false })
    assert.deepEqual([dry.appended, dry.reports, dry.backfilled, writes.length, built.length], [1, 1, 1, 0, 0])
    const r = await upkeepMemory('2026-12-12', { read: ['C_DIS', 'C_NEW'], apply: true })
    assert.deepEqual([r.appended, r.reports, r.backfilled], [1, 1, 1])
    assert.deepEqual(built, ['C_NEW'])
    assert.ok(writes.some(w => w.id === 'none_C_NEW' && w.direction === 'none'), 'built and found empty: a marker, so not built again')
    assert.ok(writes.some(w => w.id === 'q_q1') && writes.some(w => w.id === 'e_C_DIS_2026-12-03'))
    assert.ok(writes.find(w => w.id === 'old').abnormal, 'an old event measured again')
    assert.equal(r.cost_usd, 0.2)
})

test('the expected move in σ adds each part\'s own size, never the size of the sum (one event is worth its size on its span)', () => {
    const co = ENTITIES.find(e => e.kind === 'company')
    const p = planOf(WEEK, { entities: ENTITIES, questions: [], odds: new Map(), influences: [], solved: [{ code: co.code, event: 'a', route: 'own', v: 2, s: 0, L: 1 }, { code: co.code, event: 'b', route: 'own', v: 2, s: 0, L: 1 }] })
    const s = simulate(p, { samples: 10, seed: 1, entities: ENTITIES })
    assert.ok(Math.abs(s.get(co.code).months[0].expected_sigma - 2 * sigmaOfUnits(2)) < 1e-9)
    assert.notEqual(s.get(co.code).months[0].expected_sigma, sigmaOfUnits(4))
})
