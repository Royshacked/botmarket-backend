import { test } from 'node:test'
import assert from 'node:assert/strict'

import { diffState, diffText, restsOn, materialBar } from '../../services/prometheus/diff.js'
import { triggersFor, changesText, lightRevision, revisePass, _setDeps, _resetSpent, MAX_AGE_DAYS, MAX_EVENT_WAKES } from '../../services/prometheus/revision.js'
import { completeTrade } from '../../services/prometheus/pricing.js'
import { checkTrade } from '../../services/prometheus/model.js'

// The state diff and the revision watcher (prometheus-company-layer.md §7; step 7).

const TODAY = '2026-12-04'
const SIGMA = { swing: 0.1 }
const ODDS = { 'n_print|beat': 0.6, 'n_print|miss': 0.4 }
const oddsOf = (id, o) => ODDS[`${id}|${o}`] ?? null
// The network's S&P (state.network.market) with SPY's σ: expected (0.55 − 0.3) × √(2/π) × 20% × √6 ≈ +9.8% over 6 months —
// the base trade's +8.4% is under it, so it is a HOLD (the house rule, Roy 2026-12-08/09).
const MARKET = { near: { p_win: 0.55, p_lose: 0.3 }, far: { p_win: 0.55, p_lose: 0.3 }, sigma: { swing: 0.2, long: 0.3 } }
const INPUT = {
    run_id: 'run_1', network_call: { near: { call: 'win', p: 0.7, on: 'industry', name: 'Software' }, far: null }, street: null, price: 100, sigma: SIGMA,
    paths: [{ node_id: 'n_print', option: 'beat', p: 0.6, effect: 2 }, { node_id: 'n_print', option: 'miss', p: 0.4, effect: -2 }, { node_id: 'n_far', option: 'yes', p: 0.3, effect: 1 }],
    calendar: [{ date: '2027-02-10', kind: 'earnings', what: 'the next report' }, { date: '2027-03-01', kind: 'question', what: 'Does the print beat?', node_id: 'n_print' }, { date: '2027-05-01', kind: 'question', what: 'Q far?', node_id: 'n_far' }],
}
function trade(over = {}) {
    const r = completeTrade({ horizons: [{ ends_on: '2027-06-04', decided_by: 'the Q2 print', conviction: 'medium', breaks: 'a miss', scenarios: [
        { key: 'beat', label: 'beat', direction: 'up', p: 0.6, answers: [{ node_id: 'n_print', option: 'beat' }], forward_metric: 6, multiple: 22 },
        { key: 'miss', label: 'miss', direction: 'down', p: 0.3, answers: [{ node_id: 'n_print', option: 'miss' }], forward_metric: 4, multiple: 16 },
        { key: 'rest', label: 'rest', direction: 'flat', p: 0.1, answers: [] }] }], questions: ['n_print'], why: 'w', story: 's', searched: 'its filings and news' },
    { symbol: 'ACME', today: TODAY, made_at: `${TODAY}T10:00:00.000Z`, model: 'gpt-6-luna', trigger: { kind: 'named' }, state: { price: 100, sigma: SIGMA, input: INPUT, network: { market: MARKET } }, base: { price: 100, fwd: { pe: 5 } }, oddsOf })
    assert.equal(r.ok, true, r.reason)
    return { ...r.value, ...over }
}
const later = (days) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const now = (over = {}) => ({ ...INPUT, ...over })

test('what his trade rests on; the material bar is ¼σ over the nearest open horizon', () => {
    const t = trade()
    assert.deepEqual([...restsOn(t).paths], ['n_print|beat', 'n_print|miss'])
    assert.ok(restsOn(t).nodes.has('n_print'))
    const bar = materialBar(t, SIGMA, TODAY)
    assert.ok(Math.abs(bar - 0.25 * 0.1 * Math.sqrt(6) * 100) < 0.1, `${bar}`)
})

test("the base trade is a HOLD (PT $108.4: +8.4% under the network's S&P expected ≈ +9.8%)", () => {
    assert.equal(trade().horizons[0].pt, 108.4)
    assert.equal(trade().horizons[0].verdict, 'hold')
})

test('the diff: odds on his paths → light; a new big path → material; a small one → minor; his path gone → material', () => {
    const t = trade()
    const moved = diffState(INPUT, now({ paths: [{ ...INPUT.paths[0], p: 0.7 }, { ...INPUT.paths[1], p: 0.3 }, INPUT.paths[2]] }), t, { today: TODAY })
    assert.equal(moved.light, true)
    assert.deepEqual(moved.material, [])
    assert.equal(moved.minor[0].kind, 'path_odds')
    const added = diffState(INPUT, now({ paths: [...INPUT.paths, { node_id: 'n_big', option: 'yes', p: 0.5, effect: -3 }, { node_id: 'n_tiny', option: 'a', p: 0.2, effect: 1 }] }), t, { today: TODAY, labels: new Map([['n_big', 'Does a rival launch?']]) })
    assert.equal(added.light, false)
    assert.deepEqual(added.material.map(c => c.kind), ['path_new'])
    assert.match(added.material[0].what, /Does a rival launch/)
    assert.deepEqual(added.minor.map(c => c.node_id), ['n_tiny'])
    const gone = diffState(INPUT, now({ paths: [INPUT.paths[0], INPUT.paths[2]] }), t, { today: TODAY })
    assert.deepEqual(gone.material.map(c => [c.kind, c.option]), [['path_gone', 'miss']])
    const turned = diffState(INPUT, now({ paths: [INPUT.paths[0], INPUT.paths[1], { ...INPUT.paths[2], effect: -1 }] }), t, { today: TODAY })
    assert.equal(turned.minor[0].kind, 'path_turned', 'a small path off his scenarios turning is listed')
    const offBig = diffState(INPUT, now({ paths: [INPUT.paths[0], INPUT.paths[1], { ...INPUT.paths[2], effect: 3, p: 0.5 }] }), t, { today: TODAY })
    assert.equal(offBig.material[0].kind, 'path_turned')
})

test('the diff: the calendar — a print dated, moved; his question\'s date moved; an event come due is no cancellation', () => {
    const t = trade()
    const moved = diffState(INPUT, now({ calendar: [{ ...INPUT.calendar[0], date: '2027-02-24' }, INPUT.calendar[1], INPUT.calendar[2]] }), t, { today: TODAY })
    assert.deepEqual(moved.material.map(c => c.kind), ['cal_moved'])
    const tiny = diffState(INPUT, now({ calendar: [{ ...INPUT.calendar[0], date: '2027-02-11' }, INPUT.calendar[1], INPUT.calendar[2]] }), t, { today: TODAY })
    assert.equal(tiny.material.length + tiny.minor.length, 0, 'a day is not a move')
    const his = diffState(INPUT, now({ calendar: [INPUT.calendar[0], { ...INPUT.calendar[1], date: '2027-04-01' }, INPUT.calendar[2]] }), t, { today: TODAY })
    assert.equal(his.material[0].kind, 'cal_moved')
    const other = diffState(INPUT, now({ calendar: [INPUT.calendar[0], INPUT.calendar[1], { ...INPUT.calendar[2], date: '2027-05-20' }] }), t, { today: TODAY })
    assert.equal(other.minor[0].kind, 'cal_moved', 'a question he does not rest on, off his decisive days')
    const due = diffState(INPUT, now({ calendar: [INPUT.calendar[1], INPUT.calendar[2]] }), t, { today: '2027-02-12' })
    assert.equal(due.minor[0].kind, 'cal_due')
    const cancelled = diffState(INPUT, now({ calendar: [INPUT.calendar[0], INPUT.calendar[2]] }), t, { today: TODAY })
    assert.equal(cancelled.material[0].kind, 'cal_cancelled')
    assert.match(diffText(cancelled), /^Material/)
    assert.equal(diffText({ material: [], minor: [] }), null)
})

const state = (over = {}) => ({ symbol: 'ACME', price: 100, sigma: SIGMA, network: { near: { call: 'win' }, far: null, market: MARKET }, facts: null, street: { actions: [] }, input: INPUT, ...over })

test('triggers: each of the ten, in the design\'s order', () => {
    const t = trade()
    assert.deepEqual(triggersFor(t, state(), { today: TODAY }).full, [])
    const resolved = [{ node_id: 'n_print', question: 'Does the print beat?', status: 'resolved', resolved: { option: 'beat' }, options: [{ key: 'beat', label: 'a beat' }] }]
    assert.equal(triggersFor(t, state(), { nodes: resolved, today: TODAY }).full[0].kind, 'question_resolved')
    assert.match(triggersFor(t, state({ facts: { eps: { last: { date: later(3) } }, k8: [] } }), { today: later(4) }).full[0].detail, /earnings print/)
    assert.equal(triggersFor(t, state({ facts: { k8: [{ day: later(2), items: ['9.01'] }] } }), { today: later(4) }).full.length, 0, 'an exhibit is no event')
    assert.equal(triggersFor(t, state({ facts: { k8: [{ day: later(2), items: ['1.01 Material agreement'] }] } }), { today: later(4) }).full[0].kind, 'company_event')
    assert.match(triggersFor(t, state({ street: { actions: [{ date: later(1), firm: 'MS', action: 'downgrade', to: 'Underweight' }] } }), { today: later(2) }).full[0].detail, /MS downgraded/)
    assert.equal(triggersFor(t, state({ street: { actions: [{ date: later(1), action: 'maintain' }] } }), { today: later(2) }).full.length, 0)
    assert.equal(triggersFor(t, state({ network: { near: { call: 'lose' } } }), { today: TODAY }).full[0].kind, 'call_flipped')
    assert.equal(triggersFor(t, state({ network: { near: null } }), { today: TODAY }).full.length, 0, 'a call gone is no flip')
    const big = { ...INPUT, paths: [...INPUT.paths, { node_id: 'n_big', option: 'yes', p: 0.6, effect: -3 }] }
    assert.equal(triggersFor(t, state({ input: big }), { today: TODAY }).full[0].kind, 'paths_changed')
    const cal = { ...INPUT, calendar: [{ ...INPUT.calendar[0], date: '2027-02-24' }, INPUT.calendar[1], INPUT.calendar[2]] }
    assert.equal(triggersFor(t, state({ input: cal }), { today: TODAY }).full[0].kind, 'calendar_changed')
    assert.equal(triggersFor(t, state({ input: big, network: { near: { call: 'lose' } } }), { today: TODAY }).full.map(x => x.kind).join(), 'call_flipped,paths_changed', 'in order')
})

test('triggers: the price (target, an unexplained 2σ against), a horizon\'s end, a month', () => {
    const buy = trade({ horizons: [{ ...trade().horizons[0], verdict: 'buy', band: 'buy', pt: 120, pt_low: 90, pt_high: 150 }], has_trade: true })
    assert.equal(triggersFor(buy, state({ price: 121 }), { today: later(5) }).full[0].kind, 'target_reached')
    // σ over 5 days ≈ 0.1 × √(5/30.4) ≈ 4%: 2σ ≈ 8%.
    assert.equal(triggersFor(buy, state({ price: 90 }), { today: later(5) }).full[0].kind, 'adverse_move')
    assert.equal(triggersFor(buy, state({ price: 95 }), { today: later(5) }).full.length, 0)
    assert.equal(triggersFor(buy, state({ price: 90, network: { near: { call: 'lose' } } }), { today: later(5) }).full.map(x => x.kind).join(), 'call_flipped', 'explained: no adverse move')
    assert.equal(triggersFor(trade(), state({ price: 60 }), { today: later(5) }).full.length, 0, 'a hold has no side to move against')
    assert.equal(triggersFor(trade(), state(), { today: '2027-06-04' }).full.some(x => x.kind === 'horizon_ended'), true)
    assert.equal(triggersFor(trade(), state(), { today: later(MAX_AGE_DAYS) }).full[0].kind, 'max_age')
    assert.equal(triggersFor(trade(), state(), { today: later(MAX_AGE_DAYS - 1) }).full.length, 0)
    assert.match(changesText([{ kind: 'max_age', detail: '30 days' }], { material: [], minor: [{ what: 'x' }] }), /- max age: 30 days\nSmaller:\n- x/)
})

test('the light revision: saved only when a verdict changes or a PT leaves its band; his horizons and day kept', () => {
    const t = trade()
    assert.equal(lightRevision(t, state(), oddsOf, `${later(2)}T00:00:00.000Z`), null, 'nothing moved')
    const small = (id, o) => ({ 'n_print|beat': 0.62, 'n_print|miss': 0.38 })[`${id}|${o}`]
    assert.equal(lightRevision(t, state(), small, `${later(2)}T00:00:00.000Z`), null, 'inside its band')
    const sure = (id, o) => ({ 'n_print|beat': 0.99, 'n_print|miss': 0.01 })[`${id}|${o}`]
    const l = lightRevision(t, state(), sure, `${later(2)}T00:00:00.000Z`)
    assert.ok(l)
    assert.equal(l.trigger.kind, 'odds_moved')
    assert.match(l.trigger.detail, /hold → buy/)
    assert.equal(l.prev, t.id)
    assert.equal(l.model, 'code')
    assert.equal(l.modeled_at, t.made_at)
    assert.equal(l.story, t.story)
    const c = checkTrade(l)
    assert.equal(c.ok, true, c.reason)
    // The MODELLED input stays the baseline (CR 2026-12-04); the reprice is kept beside it, through the store's check.
    const moved = lightRevision(t, state({ price: 104 }), sure, `${later(2)}T00:00:00.000Z`)
    assert.deepEqual(moved.input, t.input)
    assert.deepEqual(checkTrade(moved).value.repriced, { at: `${later(2)}T00:00:00.000Z`, price: 104 })
    assert.deepEqual(checkTrade(moved).value.input, checkTrade(t).value.input)
})

test('a pass: full re-models first by trigger, under the caps; light saves; a trade made today waits', async () => {
    _resetSpent()
    const fresh = trade({ symbol: 'NEW' })
    const old = { ...trade({ symbol: 'OLD' }), made_at: '2026-10-01T00:00:00.000Z', modeled_at: '2026-10-01T00:00:00.000Z' }
    const flip = { ...trade({ symbol: 'FLIP' }), made_at: '2026-11-20T00:00:00.000Z', modeled_at: '2026-11-20T00:00:00.000Z' }
    const lit = { ...trade({ symbol: 'LIT' }), made_at: '2026-11-25T00:00:00.000Z', modeled_at: '2026-11-25T00:00:00.000Z' }
    const runs = [], saves = []
    const nodes = [{ node_id: 'n_print', question: 'Q', status: 'live', options: [{ key: 'beat', label: 'b', p: 0.99 }, { key: 'miss', label: 'm', p: 0.01 }] }]
    _setDeps({
        trades: async () => [fresh, old, flip, lit],
        state: async (s) => state({ symbol: s, input: { ...INPUT, paths: [{ ...INPUT.paths[0], p: 0.99 }, { ...INPUT.paths[1], p: 0.01 }, INPUT.paths[2]] },
            ...(s === 'FLIP' || s === 'NEW' ? { network: { near: { call: 'lose' }, market: MARKET } } : {}) }),
        nodes: async () => (nodes),
        wakes: async () => new Map(),
        run: async (s, o) => { runs.push([s, o.trigger.kind, o.changes]); return { ok: true, cost_usd: 0.05 } },
        save: async (t) => { saves.push(t); return { ok: true, value: t } },
        now: () => new Date(`${TODAY}T12:00:00Z`),
    })
    const r = await revisePass({ maxFull: 1 })
    assert.equal(r.looked, 4)
    assert.deepEqual(runs.map(x => x.slice(0, 2)), [['FLIP', 'call_flipped']], 'call_flipped before max_age; one a pass')
    assert.match(runs[0][2], /call flipped/)
    assert.deepEqual(r.waiting, [{ symbol: 'OLD', trigger: 'max_age' }])
    assert.ok(!runs.some(x => x[0] === 'NEW'), 'made today: not re-run today')
    assert.deepEqual(saves.map(t => t.symbol).sort(), ['LIT', 'NEW'], 'the light updates')
    _resetSpent()
})

test('an unasked event (the register\'s gap) wakes him at once — first, and outside the caps', async () => {
    _resetSpent()
    const a = { ...trade({ symbol: 'AAA' }), made_at: '2026-11-25T00:00:00.000Z', modeled_at: '2026-11-25T00:00:00.000Z' }
    const b = { ...trade({ symbol: 'BBB' }), made_at: '2026-11-25T00:00:00.000Z', modeled_at: '2026-11-25T00:00:00.000Z' }
    const old = { ...trade({ symbol: 'OLD' }), made_at: '2026-10-01T00:00:00.000Z', modeled_at: '2026-10-01T00:00:00.000Z' }
    const runs = []
    _setDeps({
        trades: async () => [old, a, b],
        state: async (s) => state({ symbol: s }),
        nodes: async () => [],
        wakes: async () => new Map([['AAA', { kind: 'event_unasked', detail: 'the report on 2026-12-09: it has no story question' }], ['BBB', { kind: 'event_unasked', detail: 'the report on 2026-12-10: its EPS question is not priced' }]]),
        wakeTries: async () => new Map(), wakeNote: async () => {},
        run: async (s, o) => { runs.push([s, o.trigger.kind]); return { ok: true, cost_usd: 5 } },
        save: async (t) => ({ ok: true, value: t }),
        now: () => new Date(`${TODAY}T12:00:00Z`),
    })
    const r = await revisePass({ maxFull: 1, maxUsd: 3 })
    assert.deepEqual(runs, [['AAA', 'event_unasked'], ['BBB', 'event_unasked'], ['OLD', 'max_age']], 'both gaps past the caps, and their spend leaves the day\'s budget to the rest')
    assert.deepEqual(r.waiting, [])
    const t = triggersFor(a, state({ symbol: 'AAA' }), { nodes: [], today: TODAY, wake: { detail: 'x' } })
    assert.equal(t.full[0].kind, 'event_unasked')
    assert.equal(triggersFor(a, state({ symbol: 'AAA' }), { nodes: [], today: TODAY, wake: { kind: 'follow_up_gap', detail: 'x' } }).full[0].kind, 'follow_up_gap')
    _setDeps({ wakes: async () => new Map() })
    _resetSpent()
})

test('an unasked event wakes a name at most MAX_EVENT_WAKES times a report — then held; each run noted', async () => {
    _resetSpent()
    const a = { ...trade({ symbol: 'AAA' }), made_at: '2026-11-25T00:00:00.000Z', modeled_at: '2026-11-25T00:00:00.000Z' }
    const b = { ...trade({ symbol: 'BBB' }), made_at: '2026-11-25T00:00:00.000Z', modeled_at: '2026-11-25T00:00:00.000Z' }
    const runs = [], noted = []
    _setDeps({
        trades: async () => [a, b], state: async (s) => state({ symbol: s }), nodes: async () => [],
        wakes: async () => new Map([['AAA', { kind: 'event_unasked', report_on: '2026-12-09', detail: 'x' }], ['BBB', { kind: 'event_unasked', report_on: '2026-12-10', detail: 'y' }]]),
        wakeTries: async (keys) => { assert.deepEqual(keys, ['AAA|2026-12-09', 'BBB|2026-12-10']); return new Map([['AAA|2026-12-09', MAX_EVENT_WAKES]]) },
        wakeNote: async (k, ok) => { noted.push([k, ok]) },
        run: async (s, o) => { runs.push([s, o.trigger.kind]); return { ok: false, reason: 'refused', cost_usd: 0.2 } },
        save: async (t) => ({ ok: true, value: t }), now: () => new Date(`${TODAY}T12:00:00Z`),
    })
    const r = await revisePass()
    assert.deepEqual(runs, [['BBB', 'event_unasked']])
    assert.deepEqual(r.held, ['AAA'])
    assert.deepEqual(noted, [['BBB|2026-12-10', false]])
    _setDeps({ wakes: async () => new Map(), wakeTries: async () => new Map(), wakeNote: async () => {} })
    _resetSpent()
})

test('a follow-up gap (one-source.md §2.6) wakes him INSIDE the caps, keyed by its branch, noted', async () => {
    _resetSpent()
    const a = { ...trade({ symbol: 'AAA' }), made_at: '2026-11-25T00:00:00.000Z', modeled_at: '2026-11-25T00:00:00.000Z' }
    const b = { ...trade({ symbol: 'BBB' }), made_at: '2026-11-25T00:00:00.000Z', modeled_at: '2026-11-25T00:00:00.000Z' }
    const runs = [], noted = []
    _setDeps({
        trades: async () => [a, b], state: async (s) => state({ symbol: s }), nodes: async () => [],
        wakes: async () => new Map([['AAA', { kind: 'follow_up_gap', branch: 'n1|yes', detail: 'x' }], ['BBB', { kind: 'follow_up_gap', branch: 'n2|no', detail: 'y' }]]),
        wakeTries: async (keys) => { assert.deepEqual(keys, ['AAA|follow|n1|yes', 'BBB|follow|n2|no']); return new Map() },
        wakeNote: async (k, ok) => { noted.push([k, ok]) },
        run: async (s, o) => { runs.push([s, o.trigger.kind]); return { ok: true, cost_usd: 0.5 } },
        save: async (t) => ({ ok: true, value: t }), now: () => new Date(`${TODAY}T12:00:00Z`),
    })
    const r = await revisePass({ maxFull: 1, maxUsd: 3 })
    assert.deepEqual(runs, [['AAA', 'follow_up_gap']], 'the caps hold: one full a day here')
    assert.deepEqual(r.waiting, [{ symbol: 'BBB', trigger: 'follow_up_gap' }])
    assert.deepEqual(noted, [['AAA|follow|n1|yes', true]])
    _setDeps({ wakes: async () => new Map(), wakeTries: async () => new Map(), wakeNote: async () => {} })
    _resetSpent()
})
