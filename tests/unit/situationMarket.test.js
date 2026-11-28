// THE MARKET and THE CASH GRADES (services/situation/market.js, scorecard.js; layers §8.7 1, Roy 2026-11-28): three index
// targets beside the industries, out of the industry test, graded against cash; a cash grade beside every relative one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { marketTargets, withMarket, marketIndex, isMarketCode, _setDeps, MARKET } from '../../services/situation/market.js'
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
    const c = (week, call, company, basket) => ({ week, call, m3: { company, basket, excess: company - basket, edge: call === 'lose' ? basket - company : company - basket }, m6: null })
    const s = companySeries([c('w1', 'win', 0.05, 0.08), c('w2', 'lose', -0.10, -0.12)])
    near(s.m3.mean, (-0.03 - 0.02) / 2)   // relative: the win trailed its basket, the lose fell less than its basket
    near(s.m3.cash.mean, (0.05 + 0.10) / 2)   // cash: both made money
})
