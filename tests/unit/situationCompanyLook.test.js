// THE CHEAP LOOK (services/house/companyLook.js; situation-network-layers.md §8.3, §8.5): every company, every week,
// code only — the price against its basket, the earnings surprise, guidance from the release, 8-K item types (5 years,
// backfilled on the first look), insider buys. In pieces, the stalest first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { universeOf, isCommon, priceSignal, dollarVolume, earningsSignal, itemsOf, insiderSignal, joinInsider, lookOne, lookPiece, weekStart, _setDeps, LOOK } from '../../services/house/companyLook.js'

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

// ── THE LISTING ITEM READ (Roy, 2026-12-03: item 3.01 was labelled "delisting notice"; QBTS's move from the NYSE to Nasdaq
// became "regain NYSE compliance" in the network — 18 of 28 sampled 3.01s were voluntary transfers) ──
const HEAD = 'Item 3.01 Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing. '

test('listingRead: a transfer (and its exchanges), a notice, a delisting, or unclear — read AFTER the heading, which names every case', async () => {
    const { listingRead } = await import('../../services/house/companyLook.js')
    assert.deepEqual(listingRead(`${HEAD}On July 14, 2026, D-Wave notified the New York Stock Exchange (the "NYSE") of its intention to voluntarily withdraw the listing of its common stock, par value $0.0001 per share, from the NYSE and transfer the listing to The Nasdaq Stock Market LLC ("Nasdaq"). Item 7.01 Regulation FD`),
        { kind: 'transfer', from: 'NYSE', to: 'Nasdaq' })
    assert.deepEqual(listingRead(`${HEAD}On October 2, 2024, the Company was notified by the New York Stock Exchange that it is not in compliance with Section 802.01C because the average closing price was less than $1.00.`), { kind: 'notice', from: 'NYSE', to: null })
    assert.equal(listingRead(`${HEAD}The Company notified The Nasdaq Stock Market LLC that its Audit Committee has two members and the Company is not compliant with Nasdaq Listing Rule 5605(c)(2)(A).`).kind, 'notice')
    assert.deepEqual(listingRead(`${HEAD}Trading in the common stock was suspended and the Nasdaq determined to delist it.`), { kind: 'delisted', from: 'Nasdaq', to: null })
    assert.equal(listingRead(`${HEAD}The disclosure set forth in Item 8.01 below with respect to the issuance of the Warrants is incorporated by reference. Item 8.01 Other Events. The planned expiration of public warrants.`).kind, 'unclear')
    assert.equal(listingRead(HEAD).kind, 'unclear', 'the heading alone says nothing')
    assert.equal(listingRead('no item here').kind, 'unclear')
})

test('itemLabel / itemsOf: a read 3.01 says what it is, an unread one claims nothing; the 3.01 keeps its filing address', async () => {
    const { itemLabel, ITEMS } = await import('../../services/house/companyLook.js')
    assert.equal(ITEMS['3.01'], 'listing notice or transfer')
    assert.equal(itemLabel('3.01', { listing: { kind: 'transfer', from: 'NYSE', to: 'Nasdaq' } }), 'listing transfer from NYSE to Nasdaq (voluntary — not a compliance problem)')
    assert.equal(itemLabel('3.01', { listing: { kind: 'notice', from: 'NYSE' } }), 'listing notice from NYSE (fails a continued-listing standard)')
    assert.equal(itemLabel('3.01', { listing: { kind: 'unclear' } }), 'listing notice or transfer')
    assert.equal(itemLabel('3.01', null), 'listing notice or transfer')
    assert.equal(itemLabel('1.01', { listing: { kind: 'transfer' } }), 'material agreement')
    assert.deepEqual(itemsOf([{ day: '2026-07-14', items: '3.01,7.01', url: 'u301' }, { day: '2026-08-01', items: '1.01', url: 'u101' }]),
        [{ day: '2026-07-14', items: ['3.01'], url: 'u301' }, { day: '2026-08-01', items: ['1.01'] }])
})

test('lookOne reads each recent 3.01 once; one held from before (no address) is found again from its day; an old one is left', async () => {
    const reads = [], asks = []
    _setDeps({
        k8: async (s, since) => { asks.push(since); return { filings: [{ day: '2026-07-14', items: '3.01', url: 'https://x/qbts-0714.htm' }] } },
        filing: async (url) => { reads.push(url); return `${HEAD}…voluntarily withdraw the listing from the NYSE and transfer the listing to The Nasdaq Stock Market.` },
        earnings: async () => [], insiders: async () => [], release: async () => null,
    })
    const co = { symbol: 'QBTS', name: 'D-Wave', cap: 3e9, basket: 'sub_industry:45202030' }
    // Held from before the address was kept: 2026-07-14 (recent, unread) and 2023-06-01 (older than two years).
    const prev = { k8: [{ day: '2023-06-01', items: ['3.01'] }, { day: '2026-07-14', items: ['3.01'] }], insider: { last_buy: null }, eps: { next: '2027-03-01', history: [] } }
    const a = await lookOne(co, { asOf: '2026-12-03', prev, feed: new Map() })
    assert.deepEqual(reads, ['https://x/qbts-0714.htm'])
    assert.ok(asks.includes('2026-07-14'), 'found again from its day')
    const held = a.k8.find(f => f.day === '2026-07-14')
    assert.deepEqual(held.listing, { kind: 'transfer', from: 'NYSE', to: 'Nasdaq' })
    assert.equal(a.k8.find(f => f.day === '2023-06-01').listing, undefined, 'older than LISTING_READ_DAYS: not read')
    reads.length = 0
    await lookOne(co, { asOf: '2026-12-10', prev: a, feed: new Map() })
    assert.equal(reads.length, 0, 'read once')
})

test('factLine: the model reads the 3.01 as what it is', async () => {
    const { factLine } = await import('../../services/situation/companyParts.js')
    const doc = { symbol: 'QBTS', name: 'D-Wave', cap: 3.9e9, k8: [{ day: '2026-07-14', items: ['3.01'], listing: { kind: 'transfer', from: 'NYSE', to: 'Nasdaq' } }, { day: '2026-09-08', items: ['1.01'] }] }
    const line = factLine(doc, '2026-12-03')
    assert.match(line, /8-Ks in the last year: 3\.01 listing transfer from NYSE to Nasdaq \(voluntary — not a compliance problem\), 1\.01 material agreement/)
    assert.ok(!/delisting notice/.test(line))
})

test('dollarVolume: from its own prices alone — a new listing past its basket line still trades (ANT, 2026-12-08)', () => {
    const dates = Array.from({ length: 12 }, (_, i) => `2026-11-${String(19 + i).padStart(2, '0')}`.replace('2026-11-31', '2026-12-01'))
    const px = { dates, close: dates.map(() => 115), volume: dates.map(() => 100e6) }
    // The basket line ends days before: the price step is null…
    const line = { dates: dates.slice(0, 3), levels: [1, 1, 1] }
    assert.equal(priceSignal(px, line, dates.at(-1)), null)
    // …but how much it trades is still read.
    assert.equal(dollarVolume(px, dates.at(-1)), 115 * 100e6)
    assert.equal(dollarVolume(px, '2026-01-01'), null, 'nothing on or before asOf')
    assert.equal(dollarVolume(null, '2026-12-08'), null)
})

test('lookTick (the house\'s loop): off, waiting before Monday 06:00, one piece, then quiet for the day once nothing is due', async () => {
    const { lookTick, _resetLook } = await import('../../services/house/companyLook.js')
    _resetLook()
    const calls = []
    const deps = (on, iso, r) => ({ on: async () => on, now: () => new Date(iso), piece: async (o) => { calls.push(o.asOf); return r } })
    assert.deepEqual(await lookTick(deps(false, '2026-12-15T10:00:00Z', {})), { off: true })
    assert.deepEqual(await lookTick(deps(true, '2026-12-14T05:00:00Z', {})), { waiting: true }, 'Monday before 06:00 UTC')
    assert.deepEqual(await lookTick(deps(true, '2026-12-15T10:00:00Z', { looked: 200, left: 50 })), { looked: 200, left: 50 })
    assert.deepEqual(await lookTick(deps(true, '2026-12-15T10:10:00Z', { looked: 0, left: 0 })), { looked: 0, left: 0 })
    assert.deepEqual(await lookTick(deps(true, '2026-12-15T10:20:00Z', { looked: 9, left: 0 })), { quiet: true }, 'nothing due: not read again that day')
    assert.deepEqual(calls, ['2026-12-15', '2026-12-15'])
    assert.equal((await lookTick({ on: async () => true, now: () => new Date('2026-12-16T10:00:00Z'), piece: async () => { throw new Error('engine') } })).ok, false)
})

test('lookPiece (code review 2026-12-13): a company whose look fails is marked looked today with a gap, so it no longer holds the week open', async () => {
    const docs = new Map()
    const col = (rows) => ({ find: () => ({ toArray: async () => rows, sort: () => ({ toArray: async () => rows }) }), findOne: async () => rows[0] ?? null })
    const edb = { collection: (n) => ({
        industry_metrics_runs: { findOne: async () => ({ asof: '2026-11-22' }) },
        industry_metrics: col([{ code: '20104010', answered_at: { level: 'sub_industry', code: '20104010' } }]),
        gics_companies: col(['A', 'B'].map(symbol => ({ symbol, market_cap: 1e10, sub_code: '20104010' }))),
        daily_prices_recent: col([]), industry_index: col([]),
    })[n] }
    const store = { createIndex: async () => {}, find: () => ({ toArray: async () => [...docs.values()] }),
        updateOne: async (q, u) => { if (q.symbol === 'A' && 'dollar_volume' in u.$set) throw new Error('write failed'); docs.set(q.symbol, { ...docs.get(q.symbol), ...u.$set }) } }
    _setDeps({ db: async () => ({ collection: () => store }), engineDb: async () => edb,
        k8: async () => ({ filings: [] }), earnings: async () => [], insiders: async () => [], release: async () => null, purchases: async () => [] })
    const r = await lookPiece({ asOf: '2026-11-27', limit: 5 })
    assert.deepEqual([r.looked, r.failed, r.left], [1, 1, 0])
    assert.deepEqual(docs.get('A'), { symbol: 'A', looked_on: '2026-11-27', gaps: ['look'] })
    assert.equal((await lookPiece({ asOf: '2026-11-27', limit: 0 })).left, 0, 'nothing left this week: the old loop\'s wait ends')
})
