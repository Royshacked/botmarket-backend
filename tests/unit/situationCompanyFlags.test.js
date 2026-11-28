// THE FLAGS (services/situation/companyFlags.js; situation-network-layers.md §8.5 3–5): where to look deeper, by code —
// industries far from their own usual (from below), the strict big events, the company surprises for the triage.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quantile, signalDays, windowShare, fromBelow, bigCandidates, readsAsResignation, mergerSide, surprises, rankSurprises, eventKeys, bigEvents, flagWeek, themeHeat, _setDeps, FLAGS } from '../../services/situation/companyFlags.js'

const AS_OF = '2026-11-27'
const day = (back) => new Date(Date.parse(`${AS_OF}T00:00:00Z`) - back * 86400000).toISOString().slice(0, 10)

test('quantile is linear between ranks; signalDays reads the 8-K items and the dated earnings, never undated ones', () => {
    assert.equal(quantile([0, 10], 0.95), 9.5)
    assert.equal(quantile([], 0.95), null)
    const doc = { k8: [{ day: '2022-01-03', items: ['2.02'] }, { day: '2026-11-20', items: ['1.01', '2.05'] }],
        eps: { last: { date: '2026-10-28', surprise: -0.2 }, history: [{ date: '2026-07-28', surprise: 0.1 }, { date: '2026-04-28', surprise: 0 }] } }
    const s = signalDays(doc)
    assert.deepEqual([s['1.01'].since, s['1.01'].days, s['4.02'].days], ['2022-01-03', ['2026-11-20'], []])
    assert.deepEqual([s.eps_miss.since, s.eps_miss.days, s.eps_beat.days], ['2026-04-28', ['2026-10-28'], ['2026-07-28']])
    assert.equal(signalDays({ k8: [], eps: { last: { date: '2026-10-28', surprise: 1 }, history: [0.1] } }).eps_miss, undefined, 'undated history: no earnings signal')
})

test('windowShare: the share of companies on file since the window opened that showed it inside the window', () => {
    const cos = [{ symbol: 'A', since: '2020-01-01', days: [day(10)] }, { symbol: 'B', since: '2020-01-01', days: [day(200)] },
        { symbol: 'C', since: '2020-01-01', days: [] }, { symbol: 'NEW', since: day(30), days: [day(5)] }]
    assert.deepEqual(windowShare(cos, AS_OF), { share: 1 / 3, showing: ['A'], on_file: 3 }, 'NEW joined inside the window: not counted')
    assert.equal(windowShare(cos.slice(0, 2), AS_OF), null, 'under 3 on file')
})

test('fromBelow: a basket whose share this quarter beats the top 5% of its own past, with 3+ companies showing it; one name never flags', () => {
    // Ten lenders on file five years; two layoffs filings a year in the past, four this quarter.
    const mk = (sym, layoffDays) => ({ symbol: sym, basket: 'sub_industry:40202010', k8: [{ day: '2021-12-01', items: ['2.02'] }, ...layoffDays.map(d => ({ day: d, items: ['2.05'] }))].sort((a, b) => a.day.localeCompare(b.day)) })
    const docs = Array.from({ length: 10 }, (_, i) => mk(`L${i}`, [day(400 + i * 120)]))
    for (let i = 0; i < 4; i++) docs[i].k8.push({ day: day(10 + i), items: ['2.05'] })
    const f = fromBelow(docs, AS_OF)
    assert.equal(f.length, 1)
    assert.equal(f[0].basket, 'sub_industry:40202010')
    const s = f[0].signals.find(x => x.signal === '2.05')
    assert.deepEqual([s.showing.length, s.on_file, s.share], [4, 10, 0.4])
    assert.ok(s.p95 < 0.4 && s.past >= 20)
    // Two companies only: under the 3 showing.
    const two = docs.map((d, i) => (i >= 2 ? { ...d, k8: d.k8.filter(x => x.day < day(91)) } : d))
    assert.equal(fromBelow(two, AS_OF).length, 0)
    // As often as usual: no flag.
    const usual = Array.from({ length: 10 }, (_, i) => mk(`U${i}`, Array.from({ length: 20 }, (_, k) => day(5 + k * 91 + i))))
    assert.equal(fromBelow(usual, AS_OF).filter(x => x.signals.some(s => s.signal === '2.05')).length, 0)
})

test('themeHeat: a theme\'s members as the basket, against the theme\'s own five years — across their industries; a member in two themes counts in both', () => {
    // Six quantum members in three industries: material agreements now and then in the past, four this quarter.
    const mk = (sym, basket, days) => ({ symbol: sym, basket, k8: [{ day: '2021-12-01', items: ['2.02'] }, ...days.map(d => ({ day: d, items: ['1.01'] }))].sort((a, b) => a.day.localeCompare(b.day)) })
    const baskets = ['sub_industry:45103010', 'sub_industry:45301020', 'sub_industry:45102010']
    const docs = Array.from({ length: 6 }, (_, i) => mk(`Q${i}`, baskets[i % 3], [day(500 + i * 150)]))
    for (let i = 0; i < 4; i++) docs[i].k8.push({ day: day(8 + i), items: ['1.01'] })
    const themes = [{ code: 'T_quantum', name: 'Quantum computing', members: docs.map(d => ({ symbol: d.symbol })) }, { code: 'T_other', name: 'Other', members: [{ symbol: 'Q0' }, { symbol: 'NOPE' }] }]
    const h = themeHeat(docs, themes, AS_OF)
    assert.deepEqual(h.map(x => [x.code, x.name, x.basket]), [['T_quantum', 'Quantum computing', 'theme:T_quantum']])
    assert.deepEqual(h[0].signals.map(s => [s.signal, s.showing.length, s.on_file]), [['1.01', 4, 6]])
    assert.equal(fromBelow(docs, AS_OF).length, 0, 'no single industry has enough of them to flag')
})

test('bigCandidates: the strict list inside the week; 4.01 and 1.01 sent to be read; a 3σ move with a fresh bar', () => {
    const doc = { k8: [{ day: day(2), items: ['1.03'] }, { day: day(3), items: ['4.01'] }, { day: day(4), items: ['1.01'] }, { day: day(20), items: ['4.02'] }],
        guidance: { release: day(1), direction: 'cut' }, price: { on: day(0), rel5: -0.22, z: -4.1 } }
    const c = bigCandidates(doc, AS_OF)
    assert.deepEqual(c.map(x => [x.kind, x.read ?? null]), [['bankruptcy', null], ['auditor_resigned', '4.01'], ['merger', '1.01'], ['guidance_cut', null], ['move', null]])
    assert.deepEqual(bigCandidates({ k8: [], price: { on: day(15), rel5: 0.3, z: 5 } }, AS_OF), [], 'a bar over 14 days old is no move')
    assert.deepEqual(bigCandidates({ k8: [], guidance: { release: day(1), direction: 'raise' }, price: { on: day(0), z: 2.9, rel5: 0.1 } }, AS_OF), [])
})

test('readsAsResignation / mergerSide tell the event from the routine filing', () => {
    assert.ok(readsAsResignation('On November 20, 2026, Deloitte & Touche LLP informed the Company that it resigned as auditor'))
    assert.ok(readsAsResignation('KPMG declined to stand for re-election as the independent registered public accounting firm'))
    assert.ok(!readsAsResignation('The Audit Committee approved the dismissal of EY and engaged PwC'))
    assert.equal(mergerSide('entered into an Agreement and Plan of Merger (the "Merger Agreement") ... Merger Sub will merge with and into the Company, with the Company surviving as a wholly owned subsidiary of Parent'), 'target')
    assert.equal(mergerSide('announced its entry into an Agreement and Plan of Merger with Personalis; Merger Sub will be merged with and into Personalis'), 'party')
    assert.equal(mergerSide('entered into that certain Agreement and Plan of Merger with Parent'), 'party')
    assert.equal(mergerSide('entered into a Credit Agreement with Bank of America as administrative agent'), null)
    assert.equal(mergerSide('completed the transactions contemplated by the Agreement and Plan of Merger, dated August 6'), null, 'a merger done before is no new agreement')
})

test('surprises: a first 8-K item in 5 years, the first insider buy in 2+ years, an earnings surprise far from its own', () => {
    const hist = Array.from({ length: 10 }, (_, i) => ({ date: day(100 + i * 91), surprise: 0.02 + (i % 2) * 0.01 }))
    const doc = {
        k8: [{ day: '2021-12-10', items: ['2.02'] }, { day: '2023-01-01', items: ['5.02'] }, { day: day(2), items: ['2.06', '5.02', '2.02'] }],
        insider: { buys_week: 2, last_buy: day(1), last_before: '2022-03-01' },
        eps: { last: { date: day(3), surprise: -0.5 }, history: hist },
    }
    const s = surprises(doc, AS_OF)
    assert.deepEqual(s.map(x => x.kind), ['first_item', 'insider_first', 'eps_far'])
    assert.equal(s[0].item, '2.06', '5.02 was filed before; 2.02 never counts')
    assert.deepEqual(surprises({ ...doc, k8: doc.k8.slice(2), insider: { buys_week: 1, last_buy: day(1) } }, AS_OF), [s[2]], 'a new filer has no first item; an insider reading without last_before is unknown, never a first buy')
    assert.equal(surprises({ ...doc, insider: { buys_week: 1, last_before: day(300) } }, AS_OF).some(x => x.kind === 'insider_first'), false, 'bought 300 days ago: not quiet')
    assert.equal(surprises({ ...doc, k8: [{ day: day(400), items: ['2.02'] }], insider: { buys_week: 1, last_before: '2003-12-01' } }, AS_OF).some(x => x.kind === 'insider_first'), false, 'listed under 2 years: an old buy under the ticker is not its own')
})

test('bigEvents reads the 4.01 and 1.01 filings: a dismissal and a credit agreement drop out; an unread filing is a gap, never guessed', async () => {
    const texts = { 'https://sec/a': 'EY resigned as auditor', 'https://sec/b': 'Credit Agreement', 'https://sec/c': 'entered into an Agreement and Plan of Merger; Merger Sub will merge with and into the Company' }
    _setDeps({ k8: async (sym) => { if (sym === 'ERR') throw new Error('EDGAR 503'); return { filings: [{ day: day(2), items: '4.01', url: 'https://sec/a' }, { day: day(3), items: '1.01', url: sym === 'BUY' ? 'https://sec/c' : 'https://sec/b' }] } }, text: async (u) => texts[u] })
    const docs = [
        { symbol: 'AUD', basket: 'b', k8: [{ day: day(2), items: ['4.01'] }, { day: day(3), items: ['1.01'] }] },
        { symbol: 'BUY', basket: 'b', k8: [{ day: day(3), items: ['1.01'] }], price: { on: day(0), z: 4.5, rel5: 0.2 } },
        { symbol: 'ERR', basket: 'b', k8: [{ day: day(3), items: ['1.01'] }] },
        { symbol: 'BK', basket: 'b', k8: [{ day: day(1), items: ['1.03'] }] },
    ]
    const r = await bigEvents(docs, AS_OF)
    assert.deepEqual(r.events.map(e => `${e.kind} ${e.symbol}`), ['bankruptcy BK', 'auditor_resigned AUD', 'takeover BUY'])
    assert.equal(r.events[2].also.length, 1, 'its move rides along: one event a company')
    assert.equal(r.unread.length, 1)
    assert.match(r.unread[0], /ERR 1\.01 .*EDGAR 503/)
    const again = await bigEvents(docs, AS_OF, [{ symbol: 'BUY', kind: 'move', day: day(0) }])
    assert.equal(again.events.find(e => e.symbol === 'BUY').also, undefined, 'its move was flagged last week: not again')
})

test('a move from 3σ to 4σ is a surprise ranked last; from 4σ a big event; last week\'s events, riding along too, are known', () => {
    const p = (z) => ({ k8: [], price: { on: day(1), rel5: 0.1, z } })
    assert.deepEqual(surprises(p(3.5), AS_OF).map(s => s.kind), ['move'])
    assert.deepEqual(surprises(p(4.2), AS_OF), [])
    assert.deepEqual(bigCandidates(p(-4.2), AS_OF).map(s => s.kind), ['move'])
    assert.deepEqual(bigCandidates(p(3.5), AS_OF), [])
    const ranked = rankSurprises([{ kind: 'move', z: 3.1 }, { kind: 'move', z: -3.8 }, { kind: 'first_item' }, { kind: 'eps_far', z: 4 }])
    assert.deepEqual(ranked.map(s => `${s.kind}${s.z ?? ''}`), ['first_item', 'eps_far4', 'move-3.8', 'move3.1'])
    const keys = eventKeys([{ symbol: 'INSM', kind: 'takeover', day: day(3), also: [{ kind: 'move', day: day(7) }] }])
    assert.ok(keys.has(`INSM|move|${day(7)}`) && keys.has(`INSM|takeover|${day(3)}`))
})

test('surprises: a near-zero estimate is clamped, so a company that often beats big is not 100σ from its usual', () => {
    const hist = [1.2, 0.28, 0.24, 1.77, 0.7, 0.41, 0.3, 0.9, 0.5, 0.2].map((s, i) => ({ date: day(100 + i * 91), surprise: s }))
    assert.deepEqual(surprises({ k8: [], eps: { last: { date: day(3), surprise: 176 }, history: hist } }, AS_OF), [])
    const calm = hist.map(h => ({ ...h, surprise: 0.02 }))
    calm[0].surprise = 0.03
    const s = surprises({ k8: [], eps: { last: { date: day(3), surprise: 176 }, history: calm } }, AS_OF)
    assert.match(s[0].why, /more than 100%/)
})

test('flagWeek waits until 95% of the universe is looked at this week, then stores the week (illiquid and leavers not read)', async () => {
    const col = (rows) => ({ find: () => ({ toArray: async () => rows }), findOne: async () => rows[0] ?? null })
    const edb = { collection: (n) => ({
        industry_metrics_runs: { findOne: async () => ({ asof: '2026-11-22' }) },
        industry_metrics: col([{ code: '20104010', answered_at: { level: 'sub_industry', code: '20104010' } }]),
        gics_companies: col(['A', 'B', 'C', 'D'].map(symbol => ({ symbol, market_cap: 1e10, sub_code: '20104010' }))),
    })[n] }
    let docs = ['A', 'B', 'C'].map(symbol => ({ symbol, basket: 'sub_industry:20104010', looked_on: AS_OF, k8: [] }))
    const stored = []
    const store = { find: (q) => ({ toArray: async () => docs.filter(d => q.symbol.$in.includes(d.symbol)) }), replaceOne: async (q, d) => stored.push(d), findOne: async () => null }
    _setDeps({ db: async () => ({ collection: (n) => { assert.ok(n === FLAGS || n === 'situation_company_look'); return store } }), engineDb: async () => edb, now: () => new Date(`${AS_OF}T12:00:00Z`) })
    const w = await flagWeek({ asOf: AS_OF })
    assert.equal(w.ok, false)
    assert.match(w.waiting, /3 of 4/)
    docs = [...docs, { symbol: 'D', basket: 'sub_industry:20104010', looked_on: AS_OF, illiquid: true, k8: [{ day: day(1), items: ['1.03'] }] }, { symbol: 'GONE', looked_on: AS_OF, k8: [{ day: day(1), items: ['1.03'] }] }]
    const r = await flagWeek({ asOf: AS_OF })
    assert.deepEqual([r.ok, r.week, r.looked, r.read, r.big.length], [true, '2026-11-23', 4, 3, 0])
    assert.equal(stored[0]._id, '2026-11-23')
})
