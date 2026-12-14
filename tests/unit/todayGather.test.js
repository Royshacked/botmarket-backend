import { test } from 'node:test'
import assert from 'node:assert/strict'

import { blockOf, blockText, callNow, marketText, gatherToday } from '../../services/today/gather.js'
import { tradeOdds } from '../../services/prometheus/view.js'
import { closedRows, trackDoc } from '../../services/proteus/track.js'

// Today's gatherer (docs/design/today-list.md §3).

const TODAY = '2026-12-08'
const SINCE = '2026-12-07T10:00:00.000Z'
const row = (date, close, low = close * 0.99, high = close * 1.01) => ({ date, open: close, high, low, close })
const ROWS = [row('2026-12-03', 100), row('2026-12-04', 101), row('2026-12-07', 102)]

const H1 = { key: 'h1', verdict: 'buy', ends_on: '2027-02-10', pt: 130, conviction: 'medium', decided_by: 'the report', breaks: 'a miss',
    scenarios: [{ key: 'a', direction: 'up', p: 0.3 }, { key: 'b', direction: 'up', p: 0.4 }, { key: 'c', direction: 'down', p: 0.3 }] }
const TRADE = { id: 't2', prev: 't1', symbol: 'ACME', made_at: '2026-12-08T07:30:00Z', why: 'the case',
    input: { network_call: { near: { on: 'industry', name: 'Widgets', call: 'win', p: 0.6 }, far: null },
        calendar: [{ date: '2026-12-10', kind: 'report', what: 'the Q4 report' }, { date: '2027-03-01', kind: 'event', what: 'too far' }, { date: '2026-12-09', kind: 'question', what: 'the Fed decision?' }] },
    horizons: [H1, { key: 'h2', verdict: 'hold', ends_on: '2027-12-31', scenarios: [] }] }
const PREV = { id: 't1', horizons: [{ ...H1, scenarios: [{ key: 'a', direction: 'up', p: 0.2 }, { key: 'c', direction: 'down', p: 0.8 }] }] }
const plan = (o = {}) => ({ id: 'A', label: 'a dip', entry: { kind: 'limit', price: 95 }, stop: { price: 85 }, targets: [{ price: 130, rr: 3.5 }],
    when: { kind: 'now' }, valid_until: '2027-02-01', odds: { fill: 0.6, target_first: 0.5, stop_first: 0.3 }, ev: 1.45, worth: 0.87, ...o })
const DOC = { symbol: 'ACME', trade_id: 't2', made_at: '2026-12-08T08:00:00Z', as_of: '2026-12-02',
    horizons: [{ key: 'h1', ends_on: '2027-02-10', side: 'long', setup: true, why: 'buy a dip', scenarios: [plan()] }] }
// The new network's view (network/view.js): each row's near (swing) and far (long term).
const rd = (p_win, p_lose, call = null) => ({ from: '2026-12-07', to: '2027-06-07', p_win, p_lose, call })
const VIEW = { week: '2026-12-07', window: 'near',
    industries: [{ code: '45101010', name: 'Widgets', kind: 'industry', sector: 'S_45', near: rd(0.7, 0.2, { side: 'up', size: 'small' }), far: rd(0.4, 0.3) }],
    sectors: [{ code: 'S_45', name: 'Information Technology', kind: 'sector', near: rd(0.5, 0.4, { side: 'up', size: 'medium' }), far: null }], themes: [] }
const block = (o = {}) => blockOf({ trade: TRADE, prev: PREV, doc: DOC, rows: ROWS, view: VIEW, today: TODAY, since: SINCE, ...o })

test('tradeOdds: the chance of the scenarios going the verdict\'s way; none for a HOLD', () => {
    assert.equal(tradeOdds(H1), 0.7)
    assert.equal(tradeOdds({ verdict: 'sell', scenarios: H1.scenarios }), 0.3)
    assert.equal(tradeOdds({ verdict: 'hold', scenarios: H1.scenarios }), null)
    assert.equal(tradeOdds({ verdict: 'buy', scenarios: [] }), null)
})

test('callNow: the call the trade rides on, as it stands today, with its sector', () => {
    const c = callNow(VIEW, TRADE.input.network_call)
    assert.deepEqual(c.near, { p_win: 0.7, p_lose: 0.2, call: 'win' })
    assert.equal(c.sector.name, 'Information Technology')
    assert.equal(c.at_trade.near.p, 0.6, 'the call when the trade was made, kept beside')
    assert.equal(callNow(VIEW, null), null)
    // A theme's call is found under its plain name, and under the name with its suffix an older trade saved.
    const view = { industries: [], themes: [{ name: 'Quantum', near: rd(0.7, 0.1, { side: 'up', size: 'large' }), far: null }], sectors: [] }
    for (const name of ['Quantum', 'Quantum (theme)']) assert.deepEqual([callNow(view, { near: { on: 'theme', name } }).name, callNow(view, { near: { on: 'theme', name } }).near.call], ['Quantum', 'win'])
})

test('a block: the trade with its odds and what they were, the live plan with its distance, the days ahead', () => {
    const b = block()
    assert.equal(b.symbol, 'ACME')
    assert.equal(b.price, 102)
    assert.equal(b.trade_changed, 'revised')
    assert.equal(b.horizons.length, 1, 'the HOLD horizon is no pick')
    const h = b.horizons[0]
    assert.deepEqual([h.odds, h.odds_was, h.gain_pct], [0.7, 0.2, 27.5])
    assert.equal(h.setup.redrawn, true)
    assert.deepEqual([h.setup.plans[0].state, h.setup.plans[0].from_price_pct, h.setup.plans[0].worth], ['armed', -6.9, 0.87])
    assert.deepEqual(b.events.map(e => e.what), ['the Q4 report'], 'within 10 sessions; the questions apart')
    assert.deepEqual(b.questions.map(q => q.what), ['the Fed decision?'])
})

test('no block: a setup on another trade, a trade with no setup, every plan over', () => {
    assert.equal(block({ doc: { ...DOC, trade_id: 'old' } }), null)
    assert.equal(block({ doc: { ...DOC, horizons: [{ ...DOC.horizons[0], setup: false }] } }), null)
    const expired = { ...DOC, horizons: [{ ...DOC.horizons[0], scenarios: [plan({ valid_until: '2026-12-03' })] }] }
    assert.equal(block({ doc: expired }), null, 'an expired plan is no live setup')
})

test('a plan that filled in the last session is open and marked so', () => {
    const rows = [...ROWS.slice(0, 2), row('2026-12-07', 96, 94.5, 97)]
    const h = block({ rows }).horizons[0]
    assert.equal(h.setup.plans[0].state, 'open')
    assert.equal(h.setup.plans[0].changed_last_session, true)
})

test('a trade made before yesterday: not changed; its odds then not looked for', () => {
    const b = block({ trade: { ...TRADE, made_at: '2026-12-01T07:00:00Z' }, prev: null })
    assert.equal(b.trade_changed, null)
    assert.equal(b.horizons[0].odds_was, null)
})

test('the words: the market on top, each block with its call, trade, plan and days ahead', () => {
    const m = marketText(VIEW)
    assert.match(m, /^THE MARKET \(the network of 2026-12-07\): the indices are not scored on the new network yet/)
    assert.match(m, /- Information Technology: called up medium near term \(swing\)/)
    assert.equal(marketText(null), 'THE MARKET: no network run could be read.')
    const t = blockText(block())
    assert.match(t, /^## ACME — \$102 \(close 2026-12-07\) · TRADE REVISED since yesterday/)
    assert.match(t, /Rides on the industry "Widgets": near win 70% \/ lose 20% \(called win\)/)
    assert.match(t, /- h1: BUY to 2027-02-10 · target \$130 \(\+27\.5%\) · odds 70% \(was 20%\) · medium conviction/)
    assert.match(t, /· A "a dip": limit at \$95 \(-6\.9% from the price\), stop \$85, target \$130 · fill 60%, target first 50%, worth 0\.87R · ARMED since/)
    assert.match(t, /Days ahead: 2026-12-10 the Q4 report/)
})

test('gatherToday: covered names with a live setup; one whose bars fail is skipped and said', async () => {
    const other = { ...TRADE, id: 'x2', symbol: 'BETA' }
    const g = await gatherToday({
        trades: async () => [TRADE, other], setups: async () => [DOC, { ...DOC, symbol: 'BETA', trade_id: 'x2' }],
        view: async () => VIEW, history: async () => [TRADE, PREV], now: () => new Date('2026-12-08T10:00:00Z'),
        bars: async (s) => { if (s === 'BETA') throw new Error('provider down'); return ROWS.map(r => ({ ...r, timestamp: Date.parse(`${r.date}T21:00:00Z`) / 1000, date: undefined })) },
    })
    assert.equal(g.today, '2026-12-08')
    assert.deepEqual(g.blocks.map(b => b.symbol), ['ACME'])
    assert.equal(g.blocks[0].horizons[0].odds_was, 0.2, 'the superseded trade read for its odds')
    assert.deepEqual(g.skipped, [{ symbol: 'BETA', why: 'provider down' }])
})

test('closedRows reads s or ms timestamps; trackDoc tracks each horizon with a setup', () => {
    const rows = closedRows([{ timestamp: Date.parse('2026-12-04T21:00:00Z'), open: 1, high: 1, low: 1, close: 1 }], Date.parse('2026-12-08T10:00:00Z'))
    assert.deepEqual(rows.map(r => r.date), ['2026-12-04'])
    assert.deepEqual(Object.keys(trackDoc(DOC, ROWS)), ['h1'])
})

test('"since yesterday" is since the last list: a Monday reads back to Friday\'s', async () => {
    const monday = () => new Date('2026-12-14T10:00:00Z')
    const base = { trades: async () => [{ ...TRADE, made_at: '2026-12-12T08:00:00Z' }], setups: async () => [DOC], view: async () => VIEW, history: async () => [TRADE, PREV],
        bars: async () => ROWS.map(r => ({ ...r, timestamp: Date.parse(`${r.date}T21:00:00Z`) / 1000, date: undefined })), now: monday }
    const fromFriday = await gatherToday({ ...base, lastList: async () => ({ date: '2026-12-11', made_at: '2026-12-11T10:30:00Z' }) })
    assert.equal(fromFriday.blocks[0].trade_changed, 'revised', 'revised on Saturday, after Friday\'s list')
    const dayOnly = await gatherToday({ ...base, lastList: async () => null })
    assert.equal(dayOnly.blocks[0].trade_changed, null, 'no list before: the last 24 hours')
})

// Review 2026-12-08: a list that came out late yesterday showed the morning's revisions; a 24h window flagged them again.
test('"since yesterday" is since yesterday\'s list even when it is under 24 hours old', async () => {
    const tuesday = () => new Date('2026-12-15T10:00:00Z')
    const base = { trades: async () => [{ ...TRADE, made_at: '2026-12-14T11:00:00Z' }], setups: async () => [DOC], view: async () => VIEW, history: async () => [TRADE, PREV],
        bars: async () => ROWS.map(r => ({ ...r, timestamp: Date.parse(`${r.date}T21:00:00Z`) / 1000, date: undefined })), now: tuesday }
    const late = await gatherToday({ ...base, lastList: async () => ({ date: '2026-12-14', made_at: '2026-12-14T12:50:00Z' }) })
    assert.equal(late.blocks[0].trade_changed, null, 'revised at 11:00, already in yesterday\'s 12:50 list')
})

// Heating up · Cooling down read as one input (heating-cooling.md §6).
test('heatOn: the company\'s item and its call\'s / sector\'s group items, by name', async () => {
    const { heatOn, blockText: bt } = await import('../../services/today/gather.js')
    const heat = { groups: { items: [{ dir: 'heating', kind: 'industry', name: 'Oil & Gas Drilling', line: 'Rigs return.' }, { dir: 'cooling', kind: 'sector', name: 'Utilities', line: 'x' }] },
        companies: { items: [{ dir: 'cooling', kind: 'company', symbol: 'ACME', what: 'setup', horizon: 'h1', line: 'The entry ran away.' }, { symbol: 'ZZZ' }] } }
    const b = { symbol: 'ACME', call: { on: 'industry', name: 'Oil & gas drilling', sector: { name: 'Energy' } } }
    const on = heatOn(b, heat)
    assert.deepEqual(on.map(x => x.line), ['The entry ran away.', 'Rigs return.'])
    assert.deepEqual(heatOn(b, null), [])
    const text = bt({ symbol: 'ACME', price: 1, as_of: 'd', call: null, why: null, horizons: [], events: [], questions: [], heat: on })
    assert.match(text, /COOLING DOWN \(its setup, h1\): The entry ran away\.\nHEATING UP — its industry Oil & Gas Drilling: Rigs return\./)
})

test('callNow reads a call on any kind the view shows (Roy, 2026-12-14: plug-in style) — an index, and a kind to come', () => {
    const view = { ...VIEW, indices: [{ code: 'M_SPY', name: 'S&P 500', kind: 'index', near: rd(0.65, 0.2, { side: 'up', size: 'small' }), far: null }],
        currencies: [{ code: 'X_USD', name: 'US dollar', kind: 'currency', near: rd(0.3, 0.6, { side: 'down', size: 'small' }), far: null }] }
    const spy = callNow(view, { near: { on: 'index', name: 'S&P 500' } })
    assert.deepEqual([spy.on, spy.near.call, spy.sector], ['index', 'win', null])
    assert.equal(callNow(view, { near: { on: 'currency', name: 'US dollar' } }).near.call, 'lose', 'a new kind on the view is read with no change here')
})

test('inputsOf: what the list is made from — a revised trade, a changed verdict, a redrawn or new setup change it; order does not', async () => {
    const { inputsOf } = await import('../../services/today/gather.js')
    const t = (symbol, id, verdict = 'buy') => ({ symbol, id, horizons: [{ key: 'h1', verdict, ends_on: '2027-06-30' }] })
    const s = (symbol, trade_id, made_at) => ({ symbol, trade_id, made_at })
    const base = inputsOf([t('A', 't1'), t('B', 't2')], [s('A', 't1', 'm1')])
    assert.equal(inputsOf([t('B', 't2'), t('A', 't1')], [s('A', 't1', 'm1')]), base)
    assert.notEqual(inputsOf([t('A', 't9'), t('B', 't2')], [s('A', 't1', 'm1')]), base, 'a revised trade')
    assert.notEqual(inputsOf([t('A', 't1', 'hold'), t('B', 't2')], [s('A', 't1', 'm1')]), base, 'a verdict now HOLD')
    assert.notEqual(inputsOf([t('A', 't1'), t('B', 't2')], [s('A', 't1', 'm2')]), base, 'a redrawn setup')
    assert.notEqual(inputsOf([t('A', 't1'), t('B', 't2')], [s('A', 't1', 'm1'), s('B', 't2', 'm3')]), base, 'a new setup')
})
