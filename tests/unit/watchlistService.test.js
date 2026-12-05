import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listWatchedItems, DEFAULT_KINDS } from '../../services/watchlist.service.js'

// "What am I watching?" across four kinds in one read.
//
// The behaviours worth pinning are all about being HONEST at the edges: a finished setup isn't
// being watched, a retired agent's leftovers aren't either, one desk failing must not silently
// shrink the answer, and enumerating books must not quietly fire a broker round-trip per book.
//
// The exemplar is `setup`, which exercises exactly the
// same paths — every behaviour above is kind-blind, which is the point of listWatchedItems.

const NOW = 1_700_000_000_000

const setup = (over = {}) => ({ id: 's1', asset: 'NVDA', direction: 'long', status: 'looking', savedAt: 4, ...over })
const book = (over = {}) => ({ portfolioId: 'p1', name: 'Growth', holdings: 2, savedAt: 3, statuses: { long: 2 }, symbols: ['MSFT'], ...over })
const cov = (over = {}) => ({ id: 'cov1', symbol: 'AVGO', status: 'active', updated_at: '2026-07-20T00:00:00Z', ...over })
const queued = (over = {}) => ({ id: 'q1', asset: 'TSLA', direction: 'long', ready: false, action: { type: 'entry' }, origin: { kind: 'setup', entityId: 's9' }, decidedAt: 5, nextOpenMs: NOW + 3_600_000, queuedReason: 'market shut', ...over })

const deps = (over = {}) => ({
    now: NOW,
    setups: async () => [setup()],
    portfolios: async () => [book()],
    coverage: async () => [cov()],
    queued: async () => [queued()],
    ...over,
})

test('one read answers across every list the Floor shows', async () => {
    const res = await listWatchedItems('u1', {}, deps())
    assert.deepEqual(res.counts, { setup: 1, portfolio: 1, coverage: 1, queued: 1 })
    assert.equal(res.items.length, 4)
    assert.equal(res.asOf, NOW)
})

// Roy, 2026-10-31: "we dont need anymore the research queue mechanism and list" — not a list for anyone.
test('the research queue is no list, for an admin either — asked for by name, it is not read', async () => {
    const admin = await listWatchedItems('u1', { isAdmin: true }, deps())
    assert.equal(admin.counts.research_queue, undefined)
    const askedAnyway = await listWatchedItems('u1', { isAdmin: true, kinds: ['research_queue', 'setup'] }, deps())
    assert.deepEqual(Object.keys(askedAnyway.counts), ['setup'])
})

test('a queued row says whether it is released; the event board’s kind reads nothing (deleted 2026-11-18)', async () => {
    const res = await listWatchedItems('u1', { kinds: ['queued', 'aether'] }, deps())
    assert.deepEqual(Object.keys(res.counts), ['queued'])
    const q = res.items.find(i => i.kind === 'queued')
    assert.equal(q.status, 'waiting')
    assert.equal(q.symbol, 'TSLA')
    assert.equal(q.detail.verb, 'entry')
    const released = await listWatchedItems('u1', { kinds: ['queued'] }, deps({ queued: async () => [queued({ ready: true })] }))
    assert.equal(released.items[0].status, 'released')
})

test('the default kinds exclude the retired Idea agent’s leftovers', async () => {
    // getIdeas returns holdings AND loose legacy ideas. Reporting one would have Axl offer to route
    // the user to a chat that no longer exists.
    assert.ok(!DEFAULT_KINDS.includes('idea'))
    // `call` is gone (deleted 2026-11-10, data included).
    assert.ok(!DEFAULT_KINDS.includes('call'))
    // `scan` left on 2026-11-09 with Argus's lists — the list is gone from the app.
    assert.ok(!DEFAULT_KINDS.includes('scan'))
    // `aether` left on 2026-11-18 with the event board.
    assert.deepEqual(DEFAULT_KINDS, ['setup', 'portfolio', 'coverage', 'queued'])
})

test('asking for scans by name reads nothing — there is no source for the archived list', async () => {
    const res = await listWatchedItems('u1', { kinds: ['scan'] }, deps())
    assert.deepEqual(res.items, [])
    assert.deepEqual(res.counts, {})
    assert.deepEqual(res.unavailable, [])
})

test('finished items are history, not something being watched', async () => {
    const res = await listWatchedItems('u1', {}, deps({ setups: async () => [setup(), setup({ id: 's2', status: 'closed' })] }))
    assert.equal(res.counts.setup, 1)
    assert.ok(!res.items.some(i => i.id === 's2'))
})

test('...unless the user actually asked for them', async () => {
    const res = await listWatchedItems('u1', { includeFinished: true },
        deps({ setups: async () => [setup(), setup({ id: 's2', status: 'closed' })] }))
    assert.equal(res.counts.setup, 2)
})

test('kinds with no status of their own are never filtered out as terminal', async () => {
    // A book reports status:null. A naive isTerminal check would drop it.
    const res = await listWatchedItems('u1', { kinds: ['portfolio'] }, deps({ portfolios: async () => [book(), book({ portfolioId: 'p2', name: 'Income' })] }))
    assert.equal(res.items.length, 2)
})

test('a failed source is NAMED, never reported as nothing', async () => {
    // The whole point of threading onError:'throw' down to the crud. "You have no setups" and
    // "I couldn't read your setups" are different answers to the user.
    const res = await listWatchedItems('u1', {}, deps({ setups: async () => { throw new Error('mongo down') } }))
    assert.deepEqual(res.unavailable, ['setup'])
    assert.equal(res.counts.setup, undefined)
    assert.equal(res.items.length, 3, 'the other lists still answer')
})

test('narrowing by kind reads only those sources', async () => {
    let touched = 0
    const res = await listWatchedItems('u1', { kinds: ['setup'] },
        deps({ coverage: async () => { touched++; return [] } }))
    assert.equal(touched, 0)
    assert.deepEqual(Object.keys(res.counts), ['setup'])
})

test('narrowing by symbol drops rows on other names', async () => {
    const res = await listWatchedItems('u1', { symbol: 'NVDA' }, deps())
    assert.ok(res.items.every(i => i.symbol === 'NVDA'))
    assert.equal(res.counts.portfolio, 0, 'a book has no symbol, so it cannot match one')
})

test('a mixed list comes back newest-first across kinds', async () => {
    const res = await listWatchedItems('u1', {}, deps())
    const stamps = res.items.map(i => i.updatedAt ?? 0)
    assert.deepEqual(stamps, [...stamps].sort((a, b) => b - a))
})

test('enumerating books never prices them — no broker fan-out behind one question', async () => {
    // computePortfolioState costs a broker getPositions + FMP round-trip PER BOOK, so reaching for
    // it inside a list would put N of them behind one chat message. The guarantee is structural:
    // the enumeration is read exactly once and nothing else is consulted per book, so a priced
    // field could not appear on a row even if someone added the call later.
    let reads = 0
    const res = await listWatchedItems('u1', { kinds: ['portfolio'] }, deps({
        portfolios: async () => { reads++; return [book(), book({ portfolioId: 'p2', name: 'Income' })] },
    }))
    assert.equal(reads, 1, 'one enumeration, not one read per book')
    assert.equal(res.counts.portfolio, 2)
    for (const rowOut of res.items) {
        assert.deepEqual(Object.keys(rowOut.detail).sort(), ['byStatus', 'holdings', 'symbols'],
            'a book row carries only what the enumeration already knew — no pnl, no weights')
    }
})

test('no user means an empty answer, without touching a single source', async () => {
    let touched = 0
    const res = await listWatchedItems(null, {}, deps({ calls: async () => { touched++; return [] } }))
    assert.equal(touched, 0)
    assert.deepEqual(res.items, [])
})

test('queued rows are scoped to the workspace like a setup — a live exit is not a paper action', async () => {
    const both = [queued({ id: 'q-live', mode: 'live' }), queued({ id: 'q-paper', mode: 'paper' })]
    const paper = await listWatchedItems('u1', { kinds: ['queued'], workspace: 'paper' }, deps({ queued: async () => both }))
    assert.deepEqual(paper.items.map(i => i.id), ['q-paper'])
    const live = await listWatchedItems('u1', { kinds: ['queued'], workspace: 'live' }, deps({ queued: async () => both }))
    assert.deepEqual(live.items.map(i => i.id), ['q-live'])
})

test('an unreadable queue is NAMED, not reported as no queued actions', async () => {
    const res = await listWatchedItems('u1', { kinds: ['queued'] }, deps({ queued: async () => { throw new Error('mongo down') } }))
    assert.deepEqual(res.unavailable, ['queued'])
    assert.equal(res.counts.queued, undefined)
})

// THE HOUSE'S COVERAGE in the watchlist is the house analyst's live trades since 2026-12-05 (prometheus-company-layer.md §11):
// one row a name — its first horizon that is not a HOLD — carrying the trade's id, so it projects like a coverage.
test('houseCoverage: his live trades, one coverage row a name, with the trade id and when he modelled it', async () => {
    const { houseCoverage } = await import('../../services/watchlist.service.js')
    const { coverageToWatchRow } = await import('../../services/entity/toWatchRow.js')
    const store = await import('../../services/prometheus/store.js')
    const H = (ends_on, band, pt) => ({ ends_on, band, verdict: band, conviction: 'high', pt, breaks: 'b', scenarios: [] })
    const live = [{ id: 'trd_1', symbol: 'AAA', status: 'live', made_at: '2026-12-01T00:00:00.000Z', modeled_at: '2026-12-04T00:00:00.000Z', story: 'Orders outrun supply.', horizons: [H('2027-03-01', 'hold', 100), H('2027-12-01', 'buy', 140)] },
        { id: 'trd_2', symbol: 'BBB', status: 'live', made_at: '2026-12-02T00:00:00.000Z', horizons: [] }]
    const db = { collection: () => ({ find: () => ({ toArray: async () => live }) }) }
    store._setDeps({ read: async () => db })
    try {
        const rows = await houseCoverage()
        assert.deepEqual(rows.map(r => [r.id, r.symbol, r.rating, r.price_target.value, r.updated_at]), [['trd_1', 'AAA', 'buy', 140, '2026-12-04T00:00:00.000Z']], 'no horizon: no row')
        const w = coverageToWatchRow(rows[0])
        assert.deepEqual([w.kind, w.id, w.detail.rating, w.detail.ourPT], ['coverage', 'trd_1', 'buy', 140])
    } finally {
        const { situationDb } = await import('../../services/situation/sourceDb.js')
        store._setDeps({ read: () => situationDb() })
    }
})
