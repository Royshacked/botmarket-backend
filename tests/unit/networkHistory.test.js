// THE MEMORY (docs/design/network-architecture.md §9c): earnings by code, the model's events, the event study.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { historyWindow, piecesOf, searchesOf, emptyQuarters, surpriseSize, earningsFromRows, readEvents, eventStudy, buildHistory, lineOf, AFTER, QUARTERS, EARNINGS_YEARS, _setIO } from '../../services/network/history.js'

const W = historyWindow('2026-12-15')

test('the windows: two years; half-years, a quarter each for the busy kinds; the current year checked again', () => {
    assert.deepEqual(W, { from: '2024-12-15', until: '2026-12-15' })
    assert.deepEqual(historyWindow('2026-12-15', EARNINGS_YEARS).from, '2021-12-16')
    assert.equal(piecesOf(W, 6).length, 4)
    assert.equal(piecesOf(W, 3).length, 8)
    assert.deepEqual(piecesOf(W, 6)[0], { from: '2024-12-15', until: '2025-06-15' })
    assert.equal(piecesOf(W, 6).at(-1).until, '2026-12-15', 'the last piece ends on the window\'s end')
    const company = searchesOf('company', W), economy = searchesOf('economy', W)
    assert.equal(company.length, 5); assert.equal(economy.length, 9)
    assert.deepEqual(company.at(-1), { from: '2026-01-01', until: '2026-12-15', check: true }, 'Roy: "a last event check at 1.1.2026"')
    const arts = [{ published_at: '2025-01-10T00:00:00Z' }, { published_at: '2026-11-01T00:00:00Z' }]
    const empty = emptyQuarters(W, arts)
    assert.equal(empty.length, 6, 'the quarters with no article')
    assert.ok(!empty.some(q => q.from <= '2025-01-10' && q.until >= '2025-01-10'))
})

test('earnings by code: the Street\'s estimate as it stood, a size from the surprise, the newest QUARTERS in the window', () => {
    assert.equal(surpriseSize(1.05, 1), 'small')
    assert.equal(surpriseSize(1.15, 1), 'medium')
    assert.equal(surpriseSize(0.7, 1), 'large')
    assert.equal(surpriseSize(1.01, 1), null, 'as expected')
    assert.equal(surpriseSize(1, 0), null)
    const rows = [{ date: '2026-11-17', epsActual: 2.68, epsEstimated: 2.49, revenueActual: 115.84e9, revenueEstimated: 109.28e9 },
        { date: '2027-02-24', epsActual: null, epsEstimated: 2.9 }, { date: '2020-01-01', epsActual: 1, epsEstimated: 1 },
        ...Array.from({ length: 24 }, (_, i) => ({ date: `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-10`, epsActual: 0.9, epsEstimated: 1 }))]
    const ev = earningsFromRows(rows, historyWindow('2026-12-15', EARNINGS_YEARS))
    assert.equal(ev.length, QUARTERS)
    assert.equal(ev[0].date, '2026-11-17')
    assert.deepEqual([ev[0].direction, ev[0].size, ev[0].by, ev[0].kind, ev[0].expected], ['up', 'small', 'code', 'earnings', 'surprise'])
    assert.match(ev[0].what, /EPS 2.68 against the Street's 2.49 \(\+7.6%\); revenue 115.84B against 109.28B/)
    assert.equal(ev[1].direction, 'down', 'a miss')
    assert.ok(!ev.some(e => e.date === '2027-02-24' || e.date === '2020-01-01'), 'unreported or outside the window: out')
})

test('the model\'s events: a real item, a date in the window, one per kind, day and direction; was it expected', () => {
    const articles = [{ url: 'u1', title: 't1' }, { url: 'u2', title: 't2' }]
    const ev = (o) => ({ date: '2026-03-01', what: 'Tariff on chips', kind: 'policy', direction: 'down', size: 'medium', lasts_months: 30, expected: 'surprise', item: 1, ...o })
    const r = readEvents({ events: [ev(), ev({ item: 9 }), ev({ date: '2023-01-01' }), ev({ what: ' ' }), ev({ item: 2 }), ev({ kind: 'deal', direction: 'up', date: '2025-06-01', item: 2, expected: 'odd' })] }, articles, W)
    assert.equal(r.events.length, 2)
    assert.deepEqual(r.events.map(e => e.kind), ['deal', 'policy'], 'oldest first')
    assert.equal(r.events[1].lasts_months, 24, 'lasts capped at the memory\'s reach')
    assert.equal(r.events[1].expected, 'surprise')
    assert.equal(r.events[0].expected, null, 'an unknown answer is not kept')
    assert.equal(r.events[1].source.url, 'u1')
    assert.deepEqual(r.refused, ['no such item', 'date outside the window', 'nothing said', 'the same event twice'])
})

// A stock that moves 2× the market each day, then +10% beyond it on an event day.
const DAY = 864e5, t0 = Date.parse('2026-01-01T00:00:00Z')
const bars = (closes) => closes.map((c, i) => ({ timestamp: (t0 + i * DAY) / 1000, close: c }))
const mkt = [100], stk = [50]
for (let i = 1; i < 300; i++) { const r = (i % 3 === 0 ? 0.01 : -0.004); mkt.push(mkt.at(-1) * (1 + r)); stk.push(stk.at(-1) * (1 + 2 * r) * (i === 150 ? 1.1 : 1)) }

test('the event study: the move beyond the market × its ratio, from the close before the event (FMP seconds read)', () => {
    const s = lineOf(bars(stk)), m = lineOf(bars(mkt))
    assert.equal(s.dates[0], '2026-01-01')
    const eventDay = s.dates[150]
    const [hit, early] = eventStudy([{ date: eventDay, kind: 'deal' }, { date: '2020-01-01', kind: 'x' }], s, m, 2)
    assert.ok(hit.abnormal[1] > 0.09 && hit.abnormal[1] < 0.11, `the jump beyond the market (${hit.abnormal[1]})`)
    assert.ok(Math.abs(hit.abnormal[126] - hit.abnormal[1]) < 0.05, `beyond the market it stays near the jump (${hit.abnormal[126]})`)
    assert.equal(early.abnormal, null, 'before the data')
    assert.equal(eventStudy([{ date: s.dates[290], kind: 'x' }], s, m, 2)[0].abnormal[126], null, 'past the data')
    assert.equal(eventStudy([{ date: eventDay, kind: 'x' }], s, m, null)[0].abnormal, null, 'no ratio: no study')
    assert.ok(eventStudy([{ date: eventDay, kind: 'x' }], s, m, 0)[0].abnormal[1] > 0.1, 'the market itself: raw')
    assert.deepEqual(AFTER, [1, 2, 5, 21, 63, 126])
})

test('buildHistory: earnings by code, the model\'s events (its earnings left to the code), searches, the study, replaced', async () => {
    const saved = [], removed = [], asked = []
    _setIO({ now: () => Date.parse('2026-12-15T00:00:00Z'),
        earnings: async () => [{ date: '2026-03-01', epsActual: 1.2, epsEstimated: 1 }],
        search: async (a) => { asked.push(a.from); return { articles: [{ url: `u${asked.length}`, title: 'Chip tariff', published_at: `${a.from}T00:00:00Z` }], gaps: [], cost_usd: 0.01 } },
        step: async () => ({ data: { events: [{ date: '2026-03-02', what: 'Beat', kind: 'earnings', direction: 'up', size: 'medium', lasts_months: 3, expected: 'partly', item: 1 },
            { date: '2026-04-01', what: 'Chip tariff', kind: 'policy', direction: 'down', size: 'large', lasts_months: 12, expected: 'surprise', item: 1 }] }, cost_usd: 0.02 }),
        bars: async () => lineOf(bars(stk)),
        db: async () => ({ collection: () => ({ deleteMany: async (q) => { removed.push(q) }, insertMany: async (docs) => { saved.push(...docs) } }) }) })
    const company = { code: 'C_X', kind: 'company', name: 'X', facts: { symbol: 'X' } }
    const r = await buildHistory(company, { today: '2026-12-15', apply: true, market: lineOf(bars(mkt)), beta: 2 })
    assert.deepEqual(r.events.map(e => [e.kind, e.by]), [['earnings', 'code'], ['policy', 'model']], 'the model\'s earnings of the same quarter left to the code')
    assert.ok(r.searches >= 5, 'four half-years + the 2026 check, then any quarter still empty')
    assert.equal(asked.length, r.searches)
    assert.ok(Math.abs(r.cost_usd - (r.searches * 0.01 + 0.02)) < 1e-9)
    assert.ok(r.events[1].abnormal, 'priced on its own line')
    assert.deepEqual(removed, [{ entity: 'C_X' }], 'its earlier memory replaced')
    assert.equal(saved.length, 2)
    assert.ok(saved.every(e => e.id && e.entity === 'C_X' && e.beta === 2))
    const free = await buildHistory(company, { today: '2026-12-15', events: false })
    assert.equal(free.cost_usd, 0)
    _setIO({ earnings: async () => { throw new Error('fmp') } })
    const failed = await buildHistory(company, { today: '2026-12-15', events: false })
    assert.match(failed.gaps[0], /earnings: fmp/)
})
