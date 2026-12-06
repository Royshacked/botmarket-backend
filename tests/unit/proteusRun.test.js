import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { runSetups, openingText, _resetBusy } from '../../services/proteus/run.js'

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
    const r = await runSetups('ACME', {}, deps({ saved, hands: [bad, bad, bad, bad, bad] }))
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
