import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basisOfTrade, captureResearchBasis, reviewRow, reviewRows, restampOf, isHisBasis, isCompanyToCover } from '../../services/prometheus/positions.js'
import { computeReviewTriggers } from '../../services/portfolioReview.util.js'

// Positions read the house analyst's trades (prometheus-company-layer.md §11 step 4; Roy 2026-12-05: "a, main horizon").

const H = (ends_on, band, pt) => ({ ends_on, band, verdict: band, conviction: 'medium', pt, breaks: 'b', scenarios: [] })
const T = (horizons, extra = {}) => ({ id: 'trd_1', symbol: 'AVGO', run_at: '2026-12-05T00:00:00Z', horizons, has_trade: horizons.some(h => h.band !== 'hold'), ...extra })
const AT = '2026-12-05T10:00:00.000Z'

test('the stamp is his MAIN horizon: the first that is not a hold', () => {
    const b = basisOfTrade(T([H('2027-01-10', 'hold', 300), H('2027-06-30', 'buy', 364.25)]), AT)
    assert.deepEqual(b, { source: 'prometheus', tradeId: 'trd_1', coveragePt: 364.25, band: 'buy', ends_on: '2027-06-30', at: AT })
    assert.ok(isHisBasis(b))
    assert.equal(basisOfTrade(T([]), AT), null)
    assert.equal(basisOfTrade(T([H('2027-01-10', 'buy', null)]), AT), null, 'no target, no stamp')
})

test('capture: his trade stamps; no trade queues the name to him and stamps nothing; a failed read never throws', async () => {
    const queued = []
    const deps = { trade: async (s) => (s === 'AVGO' ? T([H('2027-06-30', 'buy', 364.25)]) : null), queue: async (s, c) => { queued.push([s, c]); return { ok: true } }, listing: async () => ({ fund: false }), now: () => new Date(AT) }
    assert.equal((await captureResearchBasis({ symbol: 'avgo' }, deps)).coveragePt, 364.25)
    assert.equal(await captureResearchBasis({ symbol: 'NEWCO' }, deps), null)
    assert.equal(queued.length, 1); assert.equal(queued[0][0], 'NEWCO')
    assert.equal(await captureResearchBasis({ symbol: '' }, deps), null)
    assert.equal(await captureResearchBasis({ symbol: 'X' }, { ...deps, trade: async () => { throw new Error('db down') } }), null)
    assert.equal(await captureResearchBasis({ symbol: 'Y' }, { ...deps, queue: async () => { throw new Error('q down') } }), null)
})

test('review row: his verdict as the status — a change since the stamp, never a steady HOLD; the stamp counts only when it is his', () => {
    const his = { researchBasis: { source: 'prometheus', coveragePt: 400, band: 'strong_buy' }, entryPrice: 300, currentPrice: 350 }
    const old = { researchBasis: { coverageId: 'c1', coveragePt: 528 }, entryPrice: 300 }
    const r = reviewRow(T([H('2027-06-30', 'buy', 364.25)]), his, '2026-12-05')
    assert.deepEqual(r, { symbol: 'AVGO', status: 'active', endsOn: '2027-06-30', currentPt: 364.25, basisPt: 400, basisBand: 'strong_buy', band: 'buy', direction: null, entryPrice: 300, currentPrice: 350 })
    assert.equal(reviewRow(T([H('2027-06-30', 'buy', 364.25)]), old, '2026-12-05').basisPt, null, 'two analysts are never compared')
    assert.equal(reviewRow(T([H('2027-06-30', 'strong_sell', 200)]), his, '2026-12-05').status, 'sell')
    assert.equal(reviewRow(T([H('2027-06-30', 'hold', 360)]), his, '2026-12-05').status, 'edge_gone', 'bought on his BUY, a HOLD now')
    const heldOnHold = { ...his, researchBasis: { ...his.researchBasis, band: 'hold' } }
    assert.equal(reviewRow(T([H('2027-06-30', 'hold', 360)]), heldOnHold, '2026-12-05').status, 'active', 'a HOLD from the start is quiet')
    assert.equal(reviewRow(T([H('2027-06-30', 'buy', 380)]), heldOnHold, '2026-12-05').status, 'active', 'an upgrade is quiet')
    assert.equal(reviewRow(T([H('2027-06-30', 'hold', 360)]), old, '2026-12-05').status, 'active', 'an old stamp has no band to compare')
    assert.equal(reviewRow(T([H('2026-12-01', 'buy', 364)]), his, '2026-12-05').status, 'ended')
    assert.equal(reviewRow(T([]), his, '2026-12-05'), null)
})

test('review rows: a name he does not cover, or a failed read, is no row', async () => {
    const holdings = new Map([['AVGO', {}], ['NONE', {}], ['BAD', {}]])
    const rows = await reviewRows(holdings, { trade: async (s) => { if (s === 'BAD') throw new Error('x'); return s === 'AVGO' ? T([H('2027-06-30', 'buy', 364.25)]) : null }, now: () => new Date(AT) })
    assert.deepEqual(rows.map(r => r.symbol), ['AVGO'])
})

test('triggers: his SELL is high; the edge gone / ended / price at his target are a look; the cut measures his own moves', () => {
    const fire = (c) => computeReviewTriggers({ coverage: [c] }).filter(t => t.kind === 'coverage').map(t => `${t.severity}:${t.label}`)
    assert.match(fire({ symbol: 'A', status: 'sell', currentPt: 200 })[0], /^high:A: the house analyst now says SELL/)
    assert.match(fire({ symbol: 'A', status: 'edge_gone', basisBand: 'strong_buy', currentPt: 200 })[0], /^medium:A: the house analyst rated it STRONG BUY when bought, HOLD now/)
    assert.deepEqual(fire({ symbol: 'A', status: 'active', band: 'hold', currentPt: 200, currentPrice: 150 }), [], 'a steady HOLD is quiet')
    assert.match(fire({ symbol: 'A', status: 'ended', endsOn: '2026-12-01', currentPt: 200 })[0], /^medium:A: the house analyst's horizon ended 2026-12-01/)
    assert.match(fire({ symbol: 'A', status: 'active', basisBand: 'buy', currentPt: 200, currentPrice: 205 }).join('|'), /medium:A: the price 205 has reached our target 200/)
    assert.deepEqual(fire({ symbol: 'A', status: 'active', basisBand: 'hold', currentPt: 200, currentPrice: 205 }), [], 'a HOLD target reached says nothing')
    assert.deepEqual(fire({ symbol: 'A', status: 'active', basisBand: null, currentPt: 200, currentPrice: 205 }), [], 'an old stamp: no target bought for')
    assert.deepEqual(fire({ symbol: 'A', status: 'active', currentPt: 200, currentPrice: 150, basisPt: 210, entryPrice: 100 }), [], 'a 5% move is quiet')
    assert.match(fire({ symbol: 'A', status: 'active', basisBand: 'buy', band: 'buy', currentPt: 150, basisPt: 210, entryPrice: 100 }).join('|'), /target cut 29% since entry/)
    assert.deepEqual(fire({ symbol: 'A', status: 'active', currentPt: 364, basisPt: null, entryPrice: 100 }), [], 'an old stamp not yet re-stamped: no cut read')
})

test('re-stamp: an old stamp is replaced and kept beside; his own stamp is never touched; no trade, no change', () => {
    const t = T([H('2027-06-30', 'buy', 364.25)])
    const set = restampOf({ research_basis: { coverageId: 'c1', coveragePt: 528, at: '2026-10-01' } }, t, AT)
    assert.deepEqual(set, { research_basis: { source: 'prometheus', tradeId: 'trd_1', coveragePt: 364.25, band: 'buy', ends_on: '2027-06-30', at: AT, restamped: true }, research_basis_prev: { coverageId: 'c1', coveragePt: 528, at: '2026-10-01' } })
    assert.deepEqual(Object.keys(restampOf({}, t, AT)), ['research_basis'], 'never stamped: no prev')
    assert.equal(restampOf({ research_basis: { source: 'prometheus', coveragePt: 1 } }, t, AT), null)
    assert.equal(restampOf({}, null, AT), null)
})

test('only a company is queued to him: a fund, a pair, an index, an unreadable listing are not (CR 2026-12-05)', async () => {
    const listing = async (s) => ({ SPY: { fund: true }, NVDA: { fund: false } })[s] ?? null
    assert.equal(await isCompanyToCover('NVDA', { listing }), true)
    assert.equal(await isCompanyToCover('SPY', { listing }), false, 'an ETF is a basket')
    assert.equal(await isCompanyToCover('EURUSD', { listing }), false, 'not stock-shaped')
    assert.equal(await isCompanyToCover('US100.cash', { listing }), false)
    assert.equal(await isCompanyToCover('ZZZ', { listing }), false, 'an unreadable listing is not a run')
    assert.equal(await isCompanyToCover('ERR', { listing: async () => { throw new Error('fmp down') } }), false)
    const queued = []
    const deps = { trade: async () => null, queue: async (s) => { queued.push(s); return { ok: true } }, listing, now: () => new Date(AT) }
    await captureResearchBasis({ symbol: 'SPY' }, deps)
    await captureResearchBasis({ symbol: 'NVDA' }, deps)
    assert.deepEqual(queued, ['NVDA'])
    // A queue that refuses: logged, the stamp is null, never a throw.
    assert.equal(await captureResearchBasis({ symbol: 'NVDA' }, { ...deps, queue: async () => ({ ok: false, reason: 'off' }) }), null)
})

test('"target at or below what we paid" and "cut since entry" only for a long bought on his BUY that is still a BUY (CR 2026-12-05)', () => {
    const fire = (c) => computeReviewTriggers({ coverage: [c] }).filter(t => t.kind === 'coverage').map(t => `${t.severity}:${t.label}`)
    // A steady HOLD under water: quiet.
    assert.deepEqual(fire({ symbol: 'A', status: 'active', basisBand: 'hold', band: 'hold', currentPt: 90, basisPt: 100, entryPrice: 110, currentPrice: 88 }), [])
    // A BUY gone to HOLD under water: the edge-gone line alone, not a high on top.
    const gone = fire({ symbol: 'A', status: 'edge_gone', basisBand: 'buy', band: 'hold', currentPt: 90, basisPt: 130, entryPrice: 110 })
    assert.equal(gone.length, 1); assert.match(gone[0], /^medium:A: the house analyst rated it BUY when bought, HOLD now/)
    // Still a BUY, target now under cost: high.
    assert.match(fire({ symbol: 'A', status: 'active', basisBand: 'buy', band: 'buy', currentPt: 105, basisPt: 130, entryPrice: 110 })[0], /^high:A: our price target 105 is at or below our entry 110/)
    // A short: none of it.
    assert.deepEqual(fire({ symbol: 'A', status: 'active', direction: 'short', basisBand: 'buy', band: 'buy', currentPt: 105, basisPt: 130, entryPrice: 110, currentPrice: 120 }), [])
})

test('the review reads the horizon the position was STAMPED on (by its day), not whichever is main now (CR 2026-12-05)', () => {
    const his = { researchBasis: { source: 'prometheus', coveragePt: 150, band: 'buy', ends_on: '2027-12-31' }, entryPrice: 100, direction: 'long' }
    // Bought on the long BUY; the long one turned HOLD while the short one became a BUY (the new main horizon).
    const t = T([H('2027-03-31', 'buy', 120), H('2027-12-31', 'hold', 110)])
    const r = reviewRow(t, his, '2026-12-05')
    assert.deepEqual([r.status, r.currentPt, r.endsOn, r.direction], ['edge_gone', 110, '2027-12-31', 'long'])
    // A re-model that dropped the stamped day: the main horizon.
    assert.equal(reviewRow(T([H('2027-06-30', 'buy', 130)]), his, '2026-12-05').currentPt, 130)
})
