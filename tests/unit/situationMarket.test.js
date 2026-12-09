// THE MARKET and THE CASH GRADES (services/situation/market.js, scorecard.js; layers §8.7 1, Roy 2026-11-28): three index
// targets beside the industries, out of the industry test, graded against cash; a cash grade beside every relative one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { marketTargets, withMarket, marketIndex, isMarketCode, _setDeps, MARKET, sectorEtf } from '../../services/situation/market.js'
import { exposureLine } from '../../services/situation/exposure.js'
import { shapeEffects, MAX_PER_BRANCH } from '../../services/situation/industries.js'
import { callsOf, marketCallsOf, cashSides, sideSummary, companySeries } from '../../services/situation/scorecard.js'

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`)
const dates = Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10))
const line = (id, step) => ({ _id: id, dates, levels: dates.map((_, i) => 100 * (1 + step * i)) })

test('the market: three targets in the shape of an industry row, added once, described as the market for the mapping', () => {
    assert.deepEqual(MARKET.map(m => m.code), ['M_SPY', 'M_QQQ', 'M_IWM'])
    const t = marketTargets()
    assert.deepEqual([t[0].basket, t[0].level, t[0].market.symbol], ['market:M_SPY', 'market', 'SPY'])
    assert.equal(withMarket([{ code: 'X' }, ...t.slice(0, 1)]).length, 4, 'SPY is not added twice')
    assert.match(exposureLine(t[1]), /^M_QQQ Nasdaq-100 \(QQQ\): the MARKET, an index as a whole — the 100 largest/)
    assert.equal(isMarketCode('M_IWM'), true)
    assert.equal(isMarketCode('C_M'), false)
})

test('shapeEffects: the market\'s effects do not take the industries\' 8 places', () => {
    const codes = new Set([...Array.from({ length: 10 }, (_, i) => `I${i}`), 'M_SPY', 'M_IWM'])
    const effects = [...Array.from({ length: 10 }, (_, i) => ({ code: `I${i}`, direction: 'down', bucket: 'small' })), { code: 'M_SPY', direction: 'down', bucket: 'medium' }, { code: 'M_IWM', direction: 'down', bucket: 'large' }]
    const r = shapeEffects({ branches: [{ branch: 1, effects }] }, [{ node_id: 'n1', option: 'yes' }], codes)
    const got = r.effects.get('n1|yes').map(e => e.code)
    assert.equal(got.filter(c => c.startsWith('I')).length, MAX_PER_BRANCH)
    assert.deepEqual(got.filter(c => c.startsWith('M_')), ['M_SPY', 'M_IWM'])
})

test('the industry test leaves the market out; marketCallsOf takes it alone', () => {
    const rows = [{ level: 'sub_industry', code: 'A', p_win: 0.7, p_lose: 0.1 }, { level: 'market', code: 'M_SPY', p_win: 0.1, p_lose: 0.7 }, { level: 'theme', code: 'T_q', p_win: 0.8, p_lose: 0 }]
    assert.deepEqual(callsOf(rows, 'd'), { as_of: 'd', long: ['sub_industry:A'], short: [] })
    assert.deepEqual(marketCallsOf(rows, 'd'), { as_of: 'd', long: [], short: ['market:M_SPY'] })
})

test('cashSides: the calls\' own returns, nothing subtracted; a lose call\'s is minus its return', () => {
    const lines = [line('market:M_SPY', 0.01), line('market:M_QQQ', -0.01)]
    const x = cashSides([{ as_of: '2026-01-01', long: ['market:M_SPY'], short: ['market:M_QQQ'] }, { as_of: '2026-01-02', long: [], short: [] }], lines, 63)
    assert.equal(x.length, 1)
    near(x[0].long, 0.63)
    near(x[0].short, 0.63, 1e-9)
    const s = sideSummary(x)
    assert.deepEqual([s.n, s.long.n, s.short.n], [1, 1, 1])
})

test('marketIndex: a line per index from the bars, oldest first; a symbol without bars is a gap', async () => {
    _setDeps({ bars: async (s) => (s === 'IWM' ? [] : [{ date: '2026-01-02', close: 101 }, { date: '2026-01-01', close: 100 }]) })
    const r = await marketIndex('2026-01-01', new Date('2026-02-01'))
    assert.deepEqual(r.lines.map(l => l._id), ['market:M_SPY', 'market:M_QQQ'])
    assert.deepEqual(r.lines[0].dates, ['2026-01-01', '2026-01-02'])
    assert.deepEqual(r.gaps, ['IWM: no bars'])
})

test('companySeries: a cash grade beside the relative one — the company\'s own return on the call\'s side', () => {
    // Rows of the one call table (one-source step 1): `ret` the company's, the edge on the call's side.
    const c = (week, call, company, basket) => ({ call_id: week, week, horizon: 'm3', side: call === 'win' ? 'long' : 'short', status: 'graded', ret: company, benchmark: { ret: basket }, edge: call === 'lose' ? basket - company : company - basket })
    const s = companySeries([c('w1', 'win', 0.05, 0.08), c('w2', 'lose', -0.10, -0.12)])
    near(s.m3.mean, (-0.03 - 0.02) / 2)   // relative: the win trailed its basket, the lose fell less than its basket
    near(s.m3.cash.mean, (0.05 + 0.10) / 2)   // cash: both made money
})

test('newTargets: the market and themes the network was never mapped onto — from the run\'s list, else from no effect naming them; addEffects adds, one per code', async () => {
    const { newTargets, addEffects } = await import('../../services/situation/update.js')
    const targets = [{ code: 'A', level: 'sub_industry' }, { code: 'T_q', level: 'theme' }, ...marketTargets()]
    assert.deepEqual(newTargets(targets, ['A', 'T_q'], []).map(t => t.code), ['M_SPY', 'M_QQQ', 'M_IWM'])
    assert.deepEqual(newTargets(targets, [...targets.map(t => t.code)], []), [])
    const nodes = [{ node_id: 'n1', options: [{ key: 'y', effects: [{ code: 'T_q' }, { code: 'M_SPY' }] }] }]
    assert.deepEqual(newTargets(targets, null, nodes).map(t => t.code), ['M_QQQ', 'M_IWM'], 'an older run: those no effect names (industries never)')
    const added = addEffects(nodes, new Map([['n1|y', [{ code: 'M_SPY', direction: 'down' }, { code: 'M_IWM', direction: 'down' }]]]))
    assert.deepEqual(added[0].options[0].effects.map(e => e.code), ['T_q', 'M_SPY', 'M_IWM'])
    assert.equal(addEffects(nodes, new Map())[0], nodes[0], 'untouched when nothing is added')
})

test('fillDegrees: a larger degree moves at least what the smaller does — copied when missing, raised when smaller; never dates, never other answers', async () => {
    const { fillDegrees } = await import('../../services/situation/industries.js')
    const e = (code, direction, bucket) => ({ code, direction, bucket, starts: 'now' })
    const fed = { node_id: 'fed', options: [
        { key: 'hike_25', label: 'Hikes 25bp', effects: [e('MORT', 'down', 'medium'), e('HOME', 'down', 'medium'), e('OIL', 'up', 'small')] },
        { key: 'hike_50', label: 'Hikes 50bp', effects: [e('HOME', 'down', 'small'), e('MREIT', 'down', 'large')] },
        { key: 'hold', label: 'Holds at 4.00%', effects: [e('HOME', 'up', 'medium')] }] }
    const r = fillDegrees([fed])
    const big = r.nodes[0].options.find(o => o.key === 'hike_50').effects
    assert.deepEqual(big.map(x => `${x.code} ${x.direction} ${x.bucket}`).sort(), ['HOME down medium', 'MORT down medium', 'MREIT down large', 'OIL up small'])
    assert.equal(r.nodes[0].options.find(o => o.key === 'hold').effects.length, 1, '"holds" is no degree of a hike')
    assert.equal(r.filled.length, 3)
    const dates = { node_id: 'd', options: [{ key: 'a', label: 'Cut by Q2 2027', effects: [e('X', 'up', 'large')] }, { key: 'b', label: 'Cut by Q4 2027', effects: [] }] }
    assert.equal(fillDegrees([dates]).filled.length, 0, 'dates are not degrees')
    const opposite = { node_id: 'o', options: [{ key: 'a', label: 'A 10% tariff', effects: [e('X', 'down', 'large')] }, { key: 'b', label: 'A 25% tariff', effects: [e('X', 'up', 'small')] }] }
    assert.deepEqual(fillDegrees([opposite]).nodes[0].options[1].effects.map(x => `${x.direction} ${x.bucket}`), ['up small'], 'an effect the other way is the model\'s call, left alone')
})

test('scoreReady (2026-12-09, replaced the 4-industry market rule): the market kept on any answer moving all three indexes, however few industries; part of the set cut; Axl reads the market as pushes, not prices', async () => {
    const { scoreReady } = await import('../../services/situation/industries.js')
    const e = (code) => ({ code, direction: 'down', bucket: 'medium' })
    const M = ['M_SPY', 'M_QQQ', 'M_IWM'].map(e)
    const nodes = [{ node_id: 'n', options: [
        { key: 'macro', label: 'Unemployment stays low', effects: [...M] },
        { key: 'narrow', label: 'Hikes', effects: [e('A'), ...M] },
        { key: 'part', label: 'Spending rises', effects: [e('A'), e('B'), e('C'), e('D'), e('M_SPY'), e('M_IWM')] },
        { key: 'none', label: 'Holds', effects: [e('A')] }] }, { node_id: 'm', options: [{ key: 'x', label: 'Y', effects: [e('A')] }] }]
    const r = scoreReady(nodes)
    assert.deepEqual(r.nodes[0].options.map(o => o.effects.map(x => x.code).join(',')), ['M_SPY,M_QQQ,M_IWM', 'A,M_SPY,M_QQQ,M_IWM', 'A,B,C,D', 'A'])
    assert.equal(r.set_cut, 1)
    assert.equal(r.nodes[1], nodes[1], 'a node with nothing to cut is the same object')
    const { formatSummary } = await import('../../services/tools/situation.tools.js')
    const s = formatSummary({ run: { kind: 'weekly', as_of: '2026-11-30', stats: {} }, nodes: [], industries: [{ code: 'M_SPY', name: 'S&P 500 (SPY)', level: 'market', p_win: 0.15, p_lose: 0.61 }, { code: 'X', name: 'Banks', level: 'sub_industry', p_win: 0.7, p_lose: 0 }] })
    assert.match(s, /INDUSTRY CALLS, NEAR[^\n]*Banks wins 70%/)
    assert.doesNotMatch(s.split('\n').find(l => l.startsWith('INDUSTRY CALLS, NEAR')), /S&P/)
    assert.match(s, /THE MARKET — the chance the network's events push each index[^\n]*NOT the chance its price rises or falls[^\n]*S&P 500 \(SPY\) up 15% \/ down 61%/)
})

test("a sector name's SPDR fund (Prometheus's calls' yardstick; moved from Echo's returns, 2026-11-30)", () => {
    assert.equal(sectorEtf('Technology'), 'XLK')
    assert.equal(sectorEtf('Consumer Cyclical'), 'XLY')
    assert.equal(sectorEtf(' health care '), 'XLV')
    assert.equal(sectorEtf('Real Estate'), 'XLRE')
    assert.equal(sectorEtf('Unknown'), null)
    assert.equal(sectorEtf(null), null)
})
