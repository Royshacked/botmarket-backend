// THE HOUSE'S COMPANY RULE FOR A BOOK (services/bookPicks.service.js; Roy, 2026-12-08): a company only when the house rates
// it BUY now; to diversify, a fund or a mega cap not rated SELL.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nowVerdict, pickRole, checkPicks, MEGA_CAP } from '../../services/bookPicks.service.js'
import { _sizePlan, _checkReviewAdds } from '../../services/agents/portfolio.agent.service.js'
import { makePortfolioActions, PORTFOLIO_REASONS } from '../../services/desks/actions/portfolio.actions.js'

const TODAY = '2026-12-08'
const trade = (symbol, ...hs) => ({ symbol, horizons: hs.map(([ends_on, verdict]) => ({ ends_on, verdict })) })

test('nowVerdict: the nearest horizon not yet ended — a BUY only after a wait is not a BUY now', () => {
    assert.equal(nowVerdict(trade('GOOG', ['2027-02-10', 'hold'], ['2027-12-31', 'buy']), TODAY), 'hold')
    assert.equal(nowVerdict(trade('X', ['2026-12-01', 'sell'], ['2027-06-30', 'buy']), TODAY), 'buy', 'an ended horizon is past')
    assert.equal(nowVerdict(trade('Y', ['2027-06-30', 'buy'], ['2027-03-01', 'sell']), TODAY), 'sell', 'nearest by date, whatever the order')
    assert.equal(nowVerdict(null, TODAY), null)
})

test('pickRole: a fund always; a company on a BUY; a mega cap unless SELL; anything else refused, said', () => {
    assert.deepEqual(pickRole('SPY', { profile: { fund: true, cap: null } }), { role: 'fund', why: null })
    assert.deepEqual(pickRole('ACME', { profile: { fund: false, cap: 5e9 }, verdict: 'buy' }), { role: 'pick', why: null })
    assert.equal(pickRole('GOOG', { profile: { fund: false, cap: 3e12 }, verdict: 'hold' }).role, 'diversifier')
    assert.equal(pickRole('AAPL', { profile: { fund: false, cap: MEGA_CAP }, verdict: null }).role, 'diversifier', 'uncovered mega cap')
    const sellMega = pickRole('BIG', { profile: { fund: false, cap: 4e11 }, verdict: 'sell' })
    assert.equal(sellMega.role, null)
    assert.match(sellMega.why, /^BIG: the house rates it SELL/)
    const small = pickRole('QUBT', { profile: { fund: false, cap: 1.8e9 }, verdict: 'hold' })
    assert.equal(small.role, null)
    assert.match(small.why, /QUBT: the house does not rate it BUY now, and it is no mega cap \(\$2B in market value; a diversifier is \$200B\+\)/)
    assert.match(pickRole('ZZZ', { profile: { fund: false, cap: 3e9 } }).why, /the house does not cover it/)
    assert.deepEqual(pickRole('BTCUSD', { profile: null }), { role: 'other', why: null }, 'no profile: not a company the rule reaches')
})

test('checkPicks: each asset once, its role; the refused said; a name that could not be CHECKED is refused, never passed', async () => {
    const profiles = { SPY: { fund: true }, ACME: { fund: false, cap: 5e9 }, QUBT: { fund: false, cap: 1.8e9 }, GOOG: { fund: false, cap: 3e12 } }
    const deps = { today: () => TODAY, profile: async (a) => profiles[a] ?? null,
        trades: async () => [trade('ACME', ['2027-06-30', 'buy']), trade('QUBT', ['2027-03-08', 'hold']), trade('GOOG', ['2027-02-10', 'hold'], ['2027-12-31', 'buy'])] }
    const r = await checkPicks(['spy', 'ACME', 'QUBT', 'GOOG', 'ACME', ''], deps)
    assert.deepEqual(Object.fromEntries([...r.roles].map(([a, x]) => [a, x.role])), { SPY: 'fund', ACME: 'pick', QUBT: null, GOOG: 'diversifier' })
    assert.equal(r.refused.length, 1)
    // The house's trades unread: every name refused as unchecked.
    const noTrades = await checkPicks(['SPY', 'QUBT'], { ...deps, trades: async () => { throw new Error('db down') } })
    assert.equal(noTrades.refused.length, 2)
    assert.match(noTrades.refused[0], /could not be checked against the house's company rule just now .* try again in a moment/)
    assert.equal(noTrades.roles.get('SPY').unread, true)
    // One profile unread (FMP failed): that name refused as unchecked; a symbol FMP has no profile for stays 'other'.
    const oneFailed = await checkPicks(['ACME', 'BTCUSD'], { ...deps, profile: async (a) => { if (a === 'ACME') throw new Error('429'); return null } })
    assert.deepEqual([oneFailed.roles.get('ACME').unread, oneFailed.roles.get('BTCUSD').role], [true, 'other'])
    assert.deepEqual(oneFailed.refused.length, 1)
    assert.deepEqual((await checkPicks([], deps)).refused, [])
})

test('_sizePlan: a NEW name the rule refuses is a blocking check; a name the book already holds is not refused; roles ride on the ideas', async () => {
    const picks = async (assets) => ({
        roles: new Map(assets.map(a => [a, a === 'QUBT' ? { role: null, why: 'QUBT: the house does not rate it BUY now' } : { role: a === 'SPY' ? 'fund' : 'pick', why: null }])),
        refused: assets.includes('QUBT') ? ['QUBT: the house does not rate it BUY now'] : [],
    })
    const plan = () => ({ ideas: [{ asset: 'SPY', allocationRatio: 0.5 }, { asset: 'ACME', allocationRatio: 0.3 }, { asset: 'QUBT', allocationRatio: 0.2 }] })
    const fresh = await _sizePlan(plan(), { _checkPicks: picks, _runChecks: async () => null })
    assert.equal(fresh.checks.blocking.length, 1)
    assert.match(fresh.checks.blocking[0], /^QUBT: the house does not rate it BUY now — a company goes in only when the house rates it BUY now; to diversify/)
    assert.deepEqual(fresh.ideas.map(i => i.pick_role), ['fund', 'pick', null])
    // The same plan on a book that already holds QUBT: it is not asked about, not refused.
    let asked = null
    const held = await _sizePlan(plan(), { held: ['qubt'], _checkPicks: async (a) => { asked = a; return picks(a) }, _runChecks: async () => null })
    assert.deepEqual(asked, ['SPY', 'ACME'])
    assert.equal(held.checks ?? null, null)
    assert.equal(held.ideas[2].pick_role, 'held')
    // The check itself threw: the new names are blocked as unchecked, said — never passed.
    const failed = await _sizePlan(plan(), { _checkPicks: async () => { throw new Error('x') }, _runChecks: async () => null })
    assert.equal(failed.checks.blocking.length, 1)
    assert.match(failed.checks.blocking[0], /^SPY, ACME, QUBT: could not be checked/)
})

test('a review: each add_item of a name not held is checked; a refused add blocks Accept; trims, exits and held adds never asked', async () => {
    let asked = null
    const picks = async (assets) => { asked = assets; return {
        roles: new Map(assets.map(a => [a, a === 'QUBT' ? { role: null, why: 'QUBT: the house does not rate it BUY now' } : { role: 'fund', why: null }])),
        refused: assets.includes('QUBT') ? ['QUBT: the house does not rate it BUY now'] : [] } }
    const update = () => ({ changes: [
        { action: 'add_item', item: { asset: 'qubt', allocationRatio: 0.05 } },
        { action: 'add_item', item: { asset: 'SPY', allocationRatio: 0.05 } },
        { action: 'add_item', item: { asset: 'OLD', allocationRatio: 0.05 } },
        { action: 'trim_item', ideaId: 'i1' }, { action: 'add_to_item', ideaId: 'i2', addFraction: 0.5 }] })
    const u = await _checkReviewAdds(update(), { held: ['OLD'], _checkPicks: picks })
    assert.deepEqual(asked, ['QUBT', 'SPY'])
    assert.match(u.checks.blocking[0], /^QUBT: the house does not rate it BUY now — a company goes in only when/)
    assert.deepEqual(u.changes.slice(0, 2).map(c => c.item.pick_role), [null, 'fund'])
    // No adds: nothing asked, no checks.
    asked = 'never'
    const trims = await _checkReviewAdds({ changes: [{ action: 'exit_item', ideaId: 'i1' }] }, { _checkPicks: picks })
    assert.deepEqual([asked, trims.checks ?? null], ['never', null])

    // Accept refuses the blocked update; nothing reaches the commit.
    let committed = false
    const actions = makePortfolioActions({ commit: { acceptRebalance: async () => { committed = true; return { ok: true } } } })
    const out = await actions.accept({ user: { _id: 'u1' }, state: { portfolioId: 'p1', reviewMode: true, reviewUpdate: u } })
    assert.equal(out.reason, 'picks_refused')
    assert.deepEqual(out.extra.blocking, u.checks.blocking)
    assert.equal(committed, false)
    assert.ok(PORTFOLIO_REASONS.picks_refused, 'the refusal has its words')
})
