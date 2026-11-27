// THE CHEAP LOOK (services/situation/companyLook.js; situation-network-layers.md §8.3, §8.5): every company, every week,
// code only — the price against its basket, the earnings surprise, guidance from the release, 8-K item types (5 years,
// backfilled on the first look), insider buys. In pieces, the stalest first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { universeOf, isCommon, priceSignal, earningsSignal, itemsOf, insiderSignal, joinInsider, lookOne, lookPiece, weekStart, _setDeps, LOOK } from '../../services/situation/companyLook.js'

test('universeOf: liquid-cap companies in an answered sub-industry, each in the basket that answers it', () => {
    const answering = new Map([['20104010', { level: 'sub_industry', code: '20104010' }], ['45301020', { level: 'industry', code: '453010' }]])
    const cos = [
        { symbol: 'ETN', name: 'Eaton', market_cap: 1e11, sub_code: '20104010' },
        { symbol: 'NVDA', name: 'Nvidia', market_cap: 4e12, sub_code: '45301020', industry_code: '453010' },
        { symbol: 'TINY', market_cap: 1e8, sub_code: '20104010' },
        { symbol: 'OLD', market_cap: 1e10, sub_code: '20104010', stale: true },
        { symbol: 'DUP', market_cap: 1e10, sub_code: '20104010', duplicate_of: 'ETN' },
        { symbol: 'NONE', market_cap: 1e10, sub_code: '99999999' },
    ]
    assert.deepEqual(universeOf(cos, answering).map(c => [c.symbol, c.basket]), [['ETN', 'sub_industry:20104010'], ['NVDA', 'industry:453010']])
})

test('isCommon keeps common shares and share classes, drops preferreds and notes', () => {
    for (const [symbol, name] of [['AAPL', 'Apple Inc.'], ['PFBC', 'Preferred Bank'], ['BRK-A', 'Berkshire Hathaway Inc.'], ['BF-B', 'Brown-Forman Corporation']]) assert.ok(isCommon({ symbol, name }), symbol)
    for (const [symbol, name] of [['FITB-PM', 'Fifth Third Bancorp'], ['ATHS', 'Athene Holding Ltd. 7.250% Fixe'], ['XELLL', 'Xcel Energy Inc. 6.25% Junior Subordinated Notes, Series due 2085'],
        ['SENEM', 'Seneca Foods Corporation PFD $12.00'], ['FCNCN', 'First Citizens BancShares, Inc. Depositary Shares'], ['DDT', 'Dillards Capital Trust I CAP SECS 7.5%']]) assert.ok(!isCommon({ symbol, name }), symbol)
    assert.deepEqual(universeOf([{ symbol: 'ATHS', name: 'Athene Holding Ltd. 7.250% Fixe', market_cap: 1.8e10, sub_code: '20104010' }], new Map([['20104010', { level: 'sub_industry', code: '20104010' }]])), [])
})

test('priceSignal: the 5-day return minus the basket\'s, z against the company\'s own steps, the median dollar volume', () => {
    const n = 200, dates = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10))
    // The company wiggles ±1% a step against a flat basket, then jumps 10% in the last 5 bars.
    const close = dates.map((_, i) => 100 * (1 + 0.01 * Math.sin(i)) * (i >= n - 5 ? 1.1 : 1))
    const px = { dates, close, volume: dates.map(() => 50_000) }
    const line = { dates, levels: dates.map(() => 100) }
    const s = priceSignal(px, line, dates.at(-1))
    assert.ok(s.rel5 > 0.09 && s.rel5 < 0.12, `rel5 ${s.rel5}`)
    assert.ok(s.z > 3, `z ${s.z}`)
    assert.equal(s.weeks, 39)
    assert.ok(s.dollar_volume > 4e6 && s.dollar_volume < 6e6)
    assert.equal(priceSignal(px, line, dates[3]), null, 'too little before asOf')
    assert.equal(priceSignal(null, line, dates.at(-1)), null)
    assert.equal(priceSignal({ ...px, dates: px.dates.slice(0, 10), close: close.slice(0, 10) }, line, dates.at(-1)).z, null, 'fewer than 26 steps: no z')
})

test('earningsSignal: the latest reported surprise, the past ones, the next date', () => {
    const rows = [{ date: '2027-01-28', epsActual: null, epsEstimated: 1.2 }, { date: '2026-10-28', epsActual: 1.1, epsEstimated: 1.0 },
        { date: '2026-07-28', epsActual: 0.9, epsEstimated: 1.0 }, { date: '2026-04-28', epsActual: 0, epsEstimated: 0 }]
    const e = earningsSignal(rows, '2026-11-27')
    assert.deepEqual([e.last.date, +e.last.surprise.toFixed(3), e.history.map(x => [x.date, +x.surprise.toFixed(3)]), e.next], ['2026-10-28', 0.1, [['2026-07-28', -0.1], ['2026-04-28', 0]], '2027-01-28'])
    assert.deepEqual(earningsSignal([], '2026-11-27'), { last: null, history: [], next: null })
})

test('itemsOf keeps the watched items (and 2.02 with its URL); insiderSignal counts open-market buys of $10k+', () => {
    const k = itemsOf([{ day: '2026-11-01', items: '2.02,9.01', url: 'https://u/1' }, { day: '2026-11-05', items: '8.01,9.01' }, { day: '2026-11-06', items: '1.01, 2.05', url: 'https://u/2' }])
    assert.deepEqual(k, [{ day: '2026-11-01', items: ['2.02'], url: 'https://u/1' }, { day: '2026-11-06', items: ['1.01', '2.05'] }])
    const buys = [{ transactionType: 'P-Purchase', transactionDate: '2026-11-25', price: 50, securitiesTransacted: 1000 },
        { transactionType: 'P-Purchase', transactionDate: '2026-10-01', price: 50, securitiesTransacted: 1000 },
        { transactionType: 'P-Purchase', transactionDate: '2026-11-24', price: 5, securitiesTransacted: 100 },
        { transactionType: 'S-Sale', transactionDate: '2026-11-24', price: 50, securitiesTransacted: 1000 },
        { transactionType: 'P-Purchase', transactionDate: '2025-01-01', price: 50, securitiesTransacted: 1000 }]
    assert.deepEqual(insiderSignal(buys, '2026-11-27'), { last_buy: '2026-11-25', last_before: '2026-10-01', buys_90d: 2, value_90d: 100000, buys_week: 1 })
})

test('joinInsider: the last buy before this week from the feed or from what was held; an old document never fakes a first buy', () => {
    const now = { last_buy: '2026-11-25', last_before: null, buys_90d: 1, value_90d: 50000, buys_week: 1 }
    assert.equal(joinInsider(now, { last_buy: '2023-05-01' }, '2026-11-27').last_before, '2023-05-01', 'held from before the week')
    assert.equal(joinInsider(now, { last_buy: '2026-11-25', last_before: '2022-01-01' }, '2026-11-27').last_before, '2022-01-01', 'looked at earlier this week: its own last_before')
    assert.equal(joinInsider(now, { last_buy: '2026-11-25' }, '2026-11-27').last_before, '2026-11-25', 'an old document: taken as the last before, never null')
    assert.equal(joinInsider(now, { last_buy: null, last_before: null }, '2026-11-27').last_before, null)
    assert.equal(joinInsider(now, { last_buy: '2023-05-01' }, '2026-11-27').last_buy, '2026-11-25')
})

test('lookOne asks earnings again when the past ones were held without dates', async () => {
    let asked = 0
    _setDeps({ k8: async () => ({ filings: [] }), earnings: async () => { asked++; return [{ date: '2026-10-28', epsActual: 1.1, epsEstimated: 1 }, { date: '2026-07-28', epsActual: 1, epsEstimated: 1 }, { date: '2027-01-28', epsActual: null, epsEstimated: 1 }] }, release: async () => null })
    const co = { symbol: 'ACME', name: 'Acme', cap: 1e10, basket: 'sub_industry:20104010' }
    const prev = { k8: [], insider: { last_buy: null }, eps: { last: { date: '2026-10-28', surprise: 0.1 }, history: [0], next: '2027-01-28' } }
    const a = await lookOne(co, { asOf: '2026-11-27', prev, feed: new Map() })
    assert.deepEqual([asked, a.eps.history], [1, [{ date: '2026-07-28', surprise: 0 }]])
    await lookOne(co, { asOf: '2026-11-27', prev: a, feed: new Map() })
    assert.equal(asked, 1, 'dated now: not asked before its next date')
})

test('lookOne: the first look backfills 5 years of 8-Ks, reads the newest release\'s guidance once; a later look adds only new ones; a failed source is a gap', async () => {
    const asks = []
    _setDeps({
        k8: async (s, since) => { asks.push(['k8', since]); return { filings: since < '2022-01-01' ? [{ day: '2021-12-20', items: '4.01' }, { day: '2026-10-28', items: '2.02', url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm' }] : [{ day: '2026-10-28', items: '2.02', url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm' }, { day: '2026-11-20', items: '1.01' }] } },
        earnings: async () => { asks.push(['eps']); return [{ date: '2026-10-28', epsActual: 1.1, epsEstimated: 1 }, { date: '2027-01-28', epsActual: null, epsEstimated: 1 }] },
        insiders: async () => { throw new Error('FMP 429') },
        release: async () => { asks.push(['release']); return 'Acme raises full-year guidance. Revenue grew.' },
    })
    const co = { symbol: 'ACME', name: 'Acme', cap: 1e10, basket: 'sub_industry:20104010' }
    const a = await lookOne(co, { asOf: '2026-11-01' })
    assert.deepEqual(a.k8.map(f => f.day), ['2021-12-20', '2026-10-28'])
    assert.equal(asks[0][1], '2021-11-02', 'five years back')
    assert.deepEqual(a.guidance, { release: '2026-10-28', direction: 'raise' })
    assert.deepEqual([a.eps.next, a.insider, a.gaps], ['2027-01-28', null, ['insiders: FMP 429']])
    asks.length = 0
    const b = await lookOne(co, { asOf: '2026-11-27', prev: a })
    assert.deepEqual(asks, [['k8', '2026-10-28']], 'from the last 8-K held; earnings not asked before its next date; the release not read again')
    assert.deepEqual(b.k8.map(f => `${f.day} ${f.items}`), ['2021-12-20 4.01', '2026-10-28 2.02', '2026-11-20 1.01'])
    assert.equal(b.guidance.direction, 'raise')
})

test('lookPiece: the companies not looked at this week, never-looked first then the stalest; illiquid marked; weekStart is Monday', async () => {
    assert.equal(weekStart('2026-11-27'), '2026-11-23')
    assert.equal(weekStart('2026-11-23'), '2026-11-23')
    const docs = new Map([['B', { symbol: 'B', looked_on: '2026-11-10' }], ['C', { symbol: 'C', looked_on: '2026-11-24' }], ['D', { symbol: 'D', looked_on: '2026-11-01' }]])
    const col = (rows) => ({ find: () => ({ toArray: async () => rows, sort: () => ({ toArray: async () => rows }) }), findOne: async () => rows[0] ?? null })
    const edb = { collection: (n) => ({
        industry_metrics_runs: { findOne: async () => ({ asof: '2026-11-22' }) },
        industry_metrics: col([{ code: '20104010', answered_at: { level: 'sub_industry', code: '20104010' } }]),
        gics_companies: col(['A', 'B', 'C', 'D'].map(symbol => ({ symbol, market_cap: 1e10, sub_code: '20104010' }))),
        daily_prices_recent: col([]), industry_index: col([]),
    })[n] }
    const written = []
    const store = { createIndex: async () => {}, find: (q) => ({ toArray: async () => [...docs.values()].filter(d => !q?.symbol?.$in || q.symbol.$in.includes(d.symbol)) }), findOne: async (q) => docs.get(q.symbol) ?? null,
        updateOne: async (q, u) => { written.push(q.symbol); docs.set(q.symbol, u.$set) } }
    _setDeps({ db: async () => ({ collection: (n) => { assert.equal(n, LOOK); return store } }), engineDb: async () => edb,
        k8: async () => ({ filings: [] }), earnings: async () => [], insiders: async () => [], release: async () => null, purchases: async () => { feedReads++; return [] } })
    let feedReads = 0
    const r = await lookPiece({ asOf: '2026-11-27', limit: 2 })
    assert.equal(feedReads, 1, 'D was looked at before: the feed is read, once for the piece')
    assert.deepEqual(written, ['A', 'D'])
    assert.deepEqual([r.looked, r.left, r.universe], [2, 1, 4])
    assert.equal(docs.get('A').illiquid, true, 'no prices: under the floor')
})

test("insiders: a first look reads the company's own history; later looks the shared feed, keeping the latest buy ever seen; no feed keeps last week's", async () => {
    let own = 0
    _setDeps({ k8: async () => ({ filings: [] }), earnings: async () => [], release: async () => null,
        insiders: async () => { own++; return [{ transactionType: 'P-Purchase', transactionDate: '2023-05-01', price: 20, securitiesTransacted: 1000 }] } })
    const co = { symbol: 'ACME', name: 'Acme', cap: 1e10, basket: 'sub_industry:20104010' }
    const a = await lookOne(co, { asOf: '2026-11-20' })
    assert.deepEqual([own, a.insider.last_buy, a.insider.buys_90d], [1, '2023-05-01', 0])
    const feed = new Map([['ACME', [{ transactionType: 'P-Purchase', transactionDate: '2026-11-24', price: 30, securitiesTransacted: 1000 }]]])
    const b = await lookOne(co, { asOf: '2026-11-27', prev: a, feed })
    assert.deepEqual([own, b.insider.last_buy, b.insider.buys_90d, b.insider.buys_week], [1, '2026-11-24', 1, 1], 'the feed, not its own call')
    const c = await lookOne(co, { asOf: '2026-12-04', prev: b, feed: new Map() })
    assert.deepEqual([c.insider.last_buy, c.insider.buys_90d], ['2026-11-24', 0], 'not in the feed: none in 90 days, but the latest buy ever seen stays')
    const d = await lookOne(co, { asOf: '2026-12-04', prev: b, feed: null })
    assert.deepEqual([d.insider, d.gaps], [b.insider, ["insiders: the feed was not read, last week's kept"]])
})

test('a company with a gap is looked at again the next day, not the same day', async () => {
    const docs = new Map([['A', { symbol: 'A', looked_on: '2026-11-26', gaps: ['earnings: FMP 429'] }], ['B', { symbol: 'B', looked_on: '2026-11-27', gaps: ['insiders: FMP 429'] }], ['C', { symbol: 'C', looked_on: '2026-11-26', gaps: [] }]])
    const col = (rows) => ({ find: () => ({ toArray: async () => rows }), findOne: async () => rows[0] ?? null })
    const edb = { collection: (n) => ({
        industry_metrics_runs: { findOne: async () => ({ asof: '2026-11-22' }) },
        industry_metrics: col([{ code: '20104010', answered_at: { level: 'sub_industry', code: '20104010' } }]),
        gics_companies: col(['A', 'B', 'C'].map(symbol => ({ symbol, market_cap: 1e10, sub_code: '20104010' }))),
        daily_prices_recent: col([]), industry_index: col([]),
    })[n] }
    const written = []
    const store = { createIndex: async () => {}, find: (q) => ({ toArray: async () => [...docs.values()].filter(d => !q?.symbol?.$in || q.symbol.$in.includes(d.symbol)) }),
        updateOne: async (q, u) => { written.push(q.symbol); docs.set(q.symbol, u.$set) } }
    _setDeps({ db: async () => ({ collection: () => store }), engineDb: async () => edb, k8: async () => ({ filings: [] }), earnings: async () => [], insiders: async () => [], release: async () => null, purchases: async () => [] })
    await lookPiece({ asOf: '2026-11-27' })
    assert.deepEqual(written, ['A'])
})
