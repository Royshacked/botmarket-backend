import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { runSetups, openingText, lastSetupText, _resetBusy, MAX_SUBMITS } from '../../services/proteus/run.js'

// One Proteus run, with the model and the stores faked (docs/design/proteus-setup-layer.md §7 step 4).

function barsOf(closes) {
    const out = []
    let t = Date.parse('2021-01-04T21:00:00Z')
    for (const c of closes) {
        while ([0, 6].includes(new Date(t).getUTCDay())) t += 86400000
        out.push({ timestamp: t / 1000, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1e6 })
        t += 86400000
    }
    return out
}
let s = 7
const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5 }
const ramp = (a, b, n) => Array.from({ length: n }, (_, k) => a + (b - a) * (k + 1) / n)
const BARS = barsOf([...Array.from({ length: 1400 }, () => 100 * (1 + 0.03 * rnd())), ...ramp(100, 140, 30), ...ramp(140, 105, 25), ...ramp(105, 125, 8), ...ramp(125, 116, 6)])
const NOW = new Date((BARS.at(-1).timestamp + 3 * 86400) * 1000)
const TRADE = { id: 'trade_1', symbol: 'ACME', made_at: '2026-12-01T00:00:00Z', has_trade: true, why: 'w', story: 'the story',
    horizons: [{ key: 'h1', ends_on: '2027-06-30', verdict: 'buy', pt: 135, pt_low: 120, pt_high: 150, implied_pct: 16, breaks: 'the contract is lost', scenarios: [] }, { key: 'h2', ends_on: '2027-12-31', verdict: 'hold', scenarios: [] }] }

/** A fake model: reads the candidates from the opening, hands in `make(opening)` (one or more times). */
function deps({ trade = TRADE, hands = [], saved = [] } = {}) {
    return {
        trade: async () => trade, state: async () => ({ calendar: [{ date: '2027-01-20', kind: 'earnings', what: 'the next report' }] }),
        bars: async () => BARS, report: async () => ({ date: '2027-01-20', hour: 'amc' }), save: async (d) => { saved.push(d); return { ok: true, value: d } },
        system: () => 'sys', payer: async () => null, record: () => {}, now: () => NOW,
        stream: async ({ promptOrMessages, toolHandlers, onUsage }) => {
            const opening = promptOrMessages[0].content
            const replies = []
            for (const make of hands) replies.push(await toolHandlers.submit_setups(make(opening)))
            onUsage?.({ input_tokens: 1000, output_tokens: 100 })
            return replies.join(' | ')
        },
    }
}
const id = (re, text) => (text.match(re) ?? [])[1]
/** A valid hand-in made from the opening's text: the day base, its stop, its first target. */
function goodHand(opening) {
    const stop = id(/day_base: in now or lower, stop (S\d+)/, opening)
    const tgt = id(/now → (T\d+)/, opening)
    return { horizons: [{ key: 'h1', setup: true, why: 'buy the dip', scale: id(/default scale (\w+)/, opening), questions: [],
        scenarios: [{ id: 'A', label: 'now', entry: 'now', stop, targets: [tgt], valid_until: '2027-06-30', odds: { fill: 1, target_first: 0.6, stop_first: 0.3 } }] }] }
}

const saved_report = (saved) => saved[0].report

beforeEach(() => _resetBusy())

test('a run: the opening holds the trade, the calendar, the facts and the candidates; a valid hand-in is saved', async () => {
    const saved = []
    let opening = ''
    const r = await runSetups('acme', { trigger: { kind: 'trade' } }, deps({ saved, hands: [(o) => { opening = o; return goodHand(o) }] }))
    assert.equal(r.ok, true, r.reason)
    assert.match(opening, /HORIZONS TO ANSWER: h1 \(BUY to 2027-06-30\)\./)
    assert.match(opening, /THE HOUSE'S TRADE ON ACME/)
    assert.match(opening, /- 2027-01-20 earnings: the next report/)
    assert.match(opening, /THE NEXT REPORT: 2027-01-20, after the close — the first close that holds it: 2027-01-21/)
    assert.deepEqual(saved_report(saved), { date: '2027-01-20', hour: 'amc' })
    assert.match(opening, /PRICE BEHAVIOUR/)
    assert.match(opening, /CANDIDATE LEVELS/)
    assert.doesNotMatch(opening, /HORIZON h2/, 'a HOLD horizon is not offered')
    assert.equal(saved.length, 1)
    assert.equal(saved[0].trade_id, 'trade_1')
    assert.equal(saved[0].symbol, 'ACME')
    assert.equal(saved[0].horizons[0].event_exit, 'the contract is lost')
    assert.ok(r.cost_usd > 0)
    assert.match(r.reply, /^Saved: ACME — h1 A \(\+[\d.]+R\)/)
})

test('a refused hand-in is said back; the fixed one is saved', async () => {
    const saved = []
    const bad = (o) => ({ horizons: [{ ...goodHand(o).horizons[0], scenarios: [{ ...goodHand(o).horizons[0].scenarios[0], stop: 'S99' }] }] })
    const r = await runSetups('ACME', {}, deps({ saved, hands: [bad, goodHand] }))
    assert.equal(r.ok, true)
    assert.equal(r.attempts, 2)
    assert.match(r.reply, /^Refused: h1 scenario A: stop S99 is not one of the candidates'/)
    assert.equal(saved.length, 1)
})

test('too many refusals stop the run; nothing saved', async () => {
    const saved = []
    const bad = () => ({ horizons: [] })
    const r = await runSetups('ACME', {}, deps({ saved, hands: Array(MAX_SUBMITS + 1).fill(bad) }))
    assert.equal(r.ok, false)
    assert.equal(r.reason, 'too many refused hand-ins')
    assert.equal(saved.length, 0)
})

test('nothing to run on: no trade, only HOLDs, too few bars, an unknown trigger — no model call', async () => {
    let called = 0
    const d = (o) => ({ ...deps(o), stream: async () => { called++; return '' } })
    assert.equal((await runSetups('ACME', {}, d({ trade: null }))).reason, 'no live trade')
    assert.equal((await runSetups('ACME', {}, d({ trade: { ...TRADE, horizons: [TRADE.horizons[1]] } }))).reason, 'no_horizons')
    assert.match((await runSetups('ACME', {}, { ...d(), bars: async () => BARS.slice(0, 100) })).reason, /too few daily bars/)
    assert.match((await runSetups('ACME', { trigger: { kind: 'tick' } }, d())).reason, /unknown trigger/)
    assert.equal(called, 0)
})

test('a broken model call without a save is a failed run, never a throw', async () => {
    const r = await runSetups('ACME', {}, { ...deps(), stream: async () => { throw new Error('timeout') } })
    assert.equal(r.ok, false)
    assert.match(r.reason, /broke off: timeout/)
})

test('openingText: a SELL horizon reads the facts on the short side too', () => {
    const cands = { close: 100, as_of: '2026-12-04', charts: {}, horizons: [{ key: 'h1', verdict: 'buy', side: 'long', ends_on: '2027-01-01', stops: [], targets: [], entries: [], scenarios: [] }, { key: 'h2', verdict: 'sell', side: 'short', ends_on: '2027-06-01', stops: [], targets: [], entries: [], scenarios: [] }] }
    const facts = { as_of: '2026-12-04', close: 100, scales: {} }
    const t = openingText({ trade: TRADE, facts, cands, today: '2026-12-06', trigger: { kind: 'trade' } })
    assert.match(t, /\[read for the long side\]/)
    assert.match(t, /\[read for the short side\]/)
})

const dayOf = (b) => new Date(b.timestamp * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const PREV = (scenario, over = {}) => ({ id: 'setup_prev', symbol: 'ACME', trade_id: 'trade_0', made_at: '2026-11-20T23:00:00Z', as_of: dayOf(BARS.at(-10)),
    horizons: [{ key: 'h1', setup: true, side: 'long', scale: 'swing', ends_on: '2027-06-30', relation: null, why: 'the old plan',
        scenarios: [{ id: 'A', label: 'the old one', stop: { price: 50, chart: 'day' }, targets: [{ price: 500 }], when: { kind: 'now' }, valid_until: '2027-06-30', ...scenario }] }], ...over })

test('a horizon with a FILLED plan still open is held: carried into the new doc as it is — no run when every one is held', async () => {
    const saved = []
    const prev = PREV({ entry: { kind: 'now', price: 110 } })
    let ran = false
    const d = { ...deps({ saved }), live: async () => prev, stream: async () => { ran = true; return '' } }
    const r = await runSetups('ACME', { trigger: { kind: 'trade' } }, d)
    assert.equal(r.ok, true, r.reason)
    assert.equal(ran, false, 'nothing to ask him')
    assert.equal(r.cost_usd, 0)
    const h1 = saved[0].horizons[0]
    assert.equal(saved[0].trade_id, 'trade_1')
    assert.equal(h1.carried, true)
    assert.equal(h1.carried_from, 'setup_prev')
    assert.equal(h1.as_of, prev.as_of, 'tracked on its own close')
    assert.equal(h1.scenarios[0].entry.price, 110)
})

test('the opening shows his last setup and what became of each plan', async () => {
    let opening = ''
    const prev = PREV({ entry: { kind: 'limit', price: 60 }, valid_until: dayOf(BARS.at(-5)) })
    const d = { ...deps({ hands: [(o) => { opening = o; return goodHand(o) }] }), live: async () => prev }
    const r = await runSetups('ACME', { trigger: { kind: 'expired', detail: 'h1: A expired' } }, d)
    assert.equal(r.ok, true, r.reason)
    assert.match(opening, /YOUR LAST SETUP \(made 2026-11-20/)
    assert.match(opening, /· A "the old one": limit 60, stop 50, target 500; expired unfilled/)
    assert.doesNotMatch(opening, /HELD/)
    assert.match(lastSetupText(null), /none — your first/)
})

test('an open fill on a horizon the trade CHANGED (another end, or the other side) is not held: redrawn, and closed on the old doc', async () => {
    const saved = []
    const prev = PREV({ entry: { kind: 'now', price: 110 } })
    let ran = false
    const hand = (o) => { ran = true; const g = goodHand(o); g.horizons[0].scenarios[0].valid_until = '2027-03-31'; return g }
    const d = { ...deps({ saved, hands: [hand] }), live: async () => prev }
    const r = await runSetups('ACME', { trigger: { kind: 'trade' } }, { ...d, trade: async () => ({ ...TRADE, horizons: [{ ...TRADE.horizons[0], ends_on: '2027-03-31' }, TRADE.horizons[1]] }) })
    assert.equal(r.ok, true, r.reason)
    assert.equal(ran, true)
    assert.equal(saved[0].horizons[0].carried, undefined)
    assert.deepEqual(saved[0].closes, [{ doc_id: 'setup_prev', key: 'h1' }])
})

test('a held horizon carries its FILLED plans only, each with its fill', async () => {
    const saved = []
    const prev = PREV({ entry: { kind: 'now', price: 110 } })
    prev.horizons[0].relation = 'together'
    prev.horizons[0].scenarios.push({ id: 'B', label: 'never', entry: { kind: 'limit', price: 60 }, stop: { price: 50, chart: 'day' }, targets: [{ price: 500 }], when: { kind: 'now' }, valid_until: '2027-06-30' })
    const d = { ...deps({ saved }), live: async () => prev }
    await runSetups('ACME', { trigger: { kind: 'trade' } }, d)
    const h1 = saved[0].horizons[0]
    assert.deepEqual(h1.scenarios.map(s => s.id), ['A'])
    assert.equal(h1.scenarios[0].filled.date, prev.as_of)
    assert.equal(h1.made_at, prev.made_at)
})

test('the house\'s questions in his opening; his, once a name, written into the network; the doc and the plan carry the nodes', async () => {
    const saved = [], wrote = []
    let opening = ''
    const nodes = [
        { node_id: 'n_eps', status: 'live', question: 'What EPS does ACME report?', resolve_by: '2027-01-27', earnings: { kind: 'eps', symbol: 'ACME', report_on: '2027-01-20' }, part: 'pro:ACME', options: [{ key: 'beats', label: 'beats', p: 0.9 }, { key: 'in_line', label: 'in line', p: 0.06 }, { key: 'misses', label: 'misses', p: 0.04 }] },
        { node_id: 'n_old', status: 'live', by: 'proteus', part: 'pro:ACME', question: 'his old one', resolve_by: '2027-01-21', proteus: { kind: 'reaction', on: '2027-01-21', by: '2027-01-29' }, options: [{ key: 'up', p: 0.4 }, { key: 'within', p: 0.4 }, { key: 'down', p: 0.2 }] },
    ]
    const q = (odds, why) => ({ id: 'q1', kind: 'reaction', text: 'how the report lands', by: '2027-01-29', report: true, ...(why ? { house_why: why } : {}),
        answers: [{ id: 'up', odds: odds[0], ends: 'e' }, { id: 'within', odds: odds[1], ends: 'e' }, { id: 'down', odds: odds[2], ends: 'e' }], of: [{ node: 'EV1', option: 'beats', answer: 'up', direction: 'raises', strength: 'medium' }] })
    const hand = (odds) => (o) => { opening = o; const g = goodHand(o); g.horizons[0].questions = undefined; g.horizons[0].scenarios[0].answer = 'q1.up'; return { questions: [q(odds)], ...g } }
    const r = await runSetups('ACME', { trigger: { kind: 'trade' } }, {
        ...deps({ saved, hands: [hand([0.35, 0.35, 0.3]), hand([0.6, 0.3, 0.1])] }),
        nodes: async () => nodes,
        network: async (qs, o) => { wrote.push({ qs, o }); return { ok: true, idOf: new Map([['q1', 'node_his']]) } },
    })
    assert.equal(r.ok, true, r.reason)
    assert.match(opening, /THE HOUSE'S QUESTIONS ON IT/)
    assert.match(opening, /- EV1 \(the report's EPS \(2027-01-20\); decided by 2027-01-27\): "What EPS does ACME report\?" — beats 90% · in_line 6% · misses 4%/)
    assert.match(opening, /YOUR QUESTIONS LIVE IN THE NETWORK[^\n]*\n- "his old one" \(reaction on 2027-01-21/)
    assert.match(r.reply, /Refused: question q1: your reaction odds are flat \(35 \/ 35 \/ 30\) while the house is 90% on beats/)
    assert.equal(wrote.length, 1, 'written once, after the refusal was fixed')
    assert.equal(wrote[0].qs[0].of[0].node_id, 'n_eps')
    assert.equal(wrote[0].o.symbol, 'ACME')
    assert.equal(saved[0].questions[0].node_id, 'node_his')
    assert.equal(saved[0].questions[0].on, '2027-01-21')
    assert.deepEqual(saved[0].horizons[0].scenarios[0].rests_on, { question: 'q1', answer: 'up', node_id: 'node_his' })
    assert.deepEqual(saved[0].rests_on, ['node_his', 'n_eps'], "the doc rests on his node and the house's above it")
})

test('a failed network write keeps the setups, unlinked, and says so on the doc', async () => {
    const saved = []
    const hand = (o) => { const g = goodHand(o); g.horizons[0].questions = undefined; return { questions: [{ id: 'q1', kind: 'calm', text: 'calm by March', by: '2027-03-01', answers: [{ id: 'yes', odds: 0.6, ends: 'e' }, { id: 'no', odds: 0.4, ends: 'e' }] }], ...g } }
    const r = await runSetups('ACME', {}, { ...deps({ saved, hands: [hand] }), nodes: async () => [], network: async () => ({ ok: false, idOf: new Map(), reason: 'db down' }) })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(saved[0].network, { ok: false, reason: 'db down' })
    assert.equal(saved[0].questions[0].node_id, null)
})

test('setups not saved: his new questions are withdrawn from the network again', async () => {
    const withdrawn = []
    const hand = (o) => { const g = goodHand(o); g.horizons[0].questions = undefined; return { questions: [{ id: 'q1', kind: 'calm', text: 'calm by March', by: '2027-03-01', answers: [{ id: 'yes', odds: 0.6, ends: 'e' }, { id: 'no', odds: 0.4, ends: 'e' }] }], ...g } }
    const d = { ...deps({ saved: [], hands: [hand] }), nodes: async () => [], network: async () => ({ ok: true, idOf: new Map([['q1', 'n_new']]), reused: [], written: ['n_new'] }),
        unnetwork: async (ids, o) => { withdrawn.push([ids, o.symbol]) }, save: async () => ({ ok: false, reason: 'stale' }) }
    const r = await runSetups('ACME', {}, d)
    assert.equal(r.ok, false)
    assert.deepEqual(withdrawn, [[['n_new'], 'ACME']])
})

test('the blind yardstick: the structure stop base; a price already under it falls back to the deep stop base (TCRX)', async () => {
    const { blindSetups } = await import('../../services/proteus/run.js')
    const h = (scenarios) => ({ key: 'h2', ends_on: '2027-09-30', default_scale: 'year', stops: [{ id: 'S1', price: 0.12, chart: 'week' }, { id: 'S2', price: 0.1, chart: 'week' }], targets: [{ id: 'T1', price: 0.19 }], scenarios })
    const deepOnly = blindSetups({ close: 0.1382, horizons: [h([{ id: 'week_base_deep', stop: 'S2', targets: ['T1'] }])] })
    assert.deepEqual([deepOnly.h2.entry.price, deepOnly.h2.stop.price, deepOnly.h2.targets[0].price], [0.1382, 0.1, 0.19])
    const both = blindSetups({ close: 0.1382, horizons: [h([{ id: 'week_base_deep', stop: 'S2', targets: ['T1'] }, { id: 'week_base', stop: 'S1', targets: ['T1'] }])] })
    assert.equal(both.h2.stop.id, 'S1', 'the structure stop first')
})

test('his last setup shows each plan with its fill, value and worth (the value × the fill)', () => {
    const prev = { made_at: '2026-12-01T00:00:00Z', as_of: '2026-11-30', horizons: [{ key: 'h1', ends_on: '2027-06-30', setup: true, side: 'long', scale: 'long', why: 'w',
        scenarios: [{ id: 'A', label: 'the break', entry: { kind: 'break', how: 'a daily close over 50' }, stop: { price: 45 }, targets: [{ price: 60 }], odds: { fill: 0.5, target_first: 0.5, stop_first: 0.3 }, ev: 0.7, worth: 0.35 }] }] }
    assert.match(lastSetupText(prev), /· A "the break": a daily close over 50, stop 45, target 60; your fill 0\.5, value 0\.7R, worth 0\.35R; not tracked/)
})

test('fresh: his last setup is not shown to him (its tracks and holds are worked out as before)', async () => {
    let opening = ''
    const prev = PREV({ entry: { kind: 'limit', price: 60 }, valid_until: dayOf(BARS.at(-5)) })
    const d = { ...deps({ hands: [(o) => { opening = o; return goodHand(o) }] }), live: async () => prev }
    const r = await runSetups('ACME', { trigger: { kind: 'asked', detail: 'fresh' }, fresh: true }, d)
    assert.equal(r.ok, true, r.reason)
    assert.match(opening, /YOUR LAST SETUP: none — your first on this company/)
    assert.doesNotMatch(opening, /the old one/)
})
