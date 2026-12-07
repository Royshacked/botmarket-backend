import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkScenario, checkHorizonDraft, checkDraft, checkInput, checkTrade, checkEvents, newTradeId, MAX_HORIZONS, MAX_QUESTIONS } from '../../services/prometheus/model.js'
import { saveTrade, liveTrade, tradeHistory, liveTrades, liveSymbols, _resetIndexes, COLLECTION } from '../../services/prometheus/store.js'

// Prometheus as the network's company layer — THE TRADE's record (prometheus-company-layer.md §4, §6; step 1).

const TODAY = '2026-12-04'
const up = (over = {}) => ({ key: 'beat_and_raise', label: 'Beats and raises the guide', direction: 'up', answers: [{ node_id: 'n_print', option: 'beat_raise' }], multiple: 30, p: 0.4, ...over })
const down = (over = {}) => ({ key: 'guide_cut', label: 'Cuts the guide', direction: 'down', answers: [{ node_id: 'n_print', option: 'cut' }], multiple: 20, p: 0.25, ...over })
const flat = (over = {}) => ({ key: 'rest', label: 'Nothing decisive', direction: 'flat', answers: [], p: 0.35, ...over })
const hz = (over = {}) => ({ ends_on: '2027-03-15', decided_by: 'the Q4 print on 2027-02-20', conviction: 'medium', breaks: 'a guide cut', scenarios: [up(), down(), flat()], ...over })
const draft = (over = {}) => ({ horizons: [hz()], questions: ['n_print'], why: 'A buy into the print', story: 'The print decides it.', searched: 'its filings and news', ...over })

const priced = (h, prices = [130, 80, 100]) => ({ ...h, scenarios: h.scenarios.map((s, i) => ({ ...s, price: prices[i] })) })
const stored = (over = {}) => {
    const h = priced(hz())
    return {
        id: newTradeId(), symbol: 'ACME', made_at: `${TODAY}T15:00:00.000Z`, model: 'luna', trigger: { kind: 'named' }, prev: null,
        status: 'live', input: { price: 100, paths: [{ node_id: 'n_print', option: 'beat_raise', p: 0.4, effect: 0.06 }], calendar: [{ date: '2027-02-20', kind: 'earnings' }] },
        horizons: [{ key: 'h1', ...h, pt: 107, pt_low: 95, pt_high: 119, sigma_pct: 12, implied_pct: 7, band: 'buy', verdict: 'buy' }],
        has_trade: true, questions: ['n_print'], why: 'A buy into the print', story: 'The print decides it.', ...over,
    }
}

test('a scenario: up and down paths rest on an answer; flat may rest on none', () => {
    assert.equal(checkScenario(up()).ok, true)
    assert.equal(checkScenario(flat()).ok, true)
    assert.match(checkScenario(up({ answers: [] })).reason, /rests on at least one answer/)
    assert.match(checkScenario(up({ direction: 'sideways' })).reason, /up, down or flat/)
    assert.match(checkScenario(up({ p: 1.2 })).reason, /probability/)
    assert.match(checkScenario(up({ method: 'dcf' })).reason, /method/)
    assert.match(checkScenario(up({ multiple: -3 })).reason, /multiple/)
    assert.match(checkScenario(up({ answers: [{ node_id: 'n_a', option: 'x' }, { node_id: 'n_a', option: 'y' }] })).reason, /two answers on n_a/)
    assert.equal(checkScenario(up()).value.method, 'pe', 'P/E by default')
})

test('a draft scenario never carries a price — the price is code\'s', () => {
    assert.equal('price' in checkScenario(up({ price: 999 })).value, false)
    assert.equal(checkScenario(up({ price: 130 }), 's', { stored: true }).value.price, 130)
    assert.match(checkScenario(up(), 's', { stored: true }).reason, /price/)
})

test('a horizon: dated 1 week – 24 months out, odds sum to 1, a path up and a path down — or quiet', () => {
    assert.equal(checkHorizonDraft(hz(), { today: TODAY }).ok, true)
    assert.match(checkHorizonDraft(hz({ ends_on: '2026-12-06' }), { today: TODAY }).reason, /too soon/)
    assert.match(checkHorizonDraft(hz({ ends_on: '2029-01-01' }), { today: TODAY }).reason, /too far/)
    assert.match(checkHorizonDraft(hz({ ends_on: '2027-02-30' }), { today: TODAY }).reason, /real YYYY-MM-DD/)
    assert.match(checkHorizonDraft(hz({ scenarios: [up(), down({ p: 0.3 }), flat()] }), { today: TODAY }).reason, /sum to 1\.050/)
    assert.match(checkHorizonDraft(hz({ scenarios: [up({ p: 0.6 }), flat({ p: 0.4 })] }), { today: TODAY }).reason, /one path up and one down/)
    assert.match(checkHorizonDraft(hz({ scenarios: [up()] }), { today: TODAY }).reason, /2–8 scenarios/)
    assert.match(checkHorizonDraft(hz({ scenarios: [up(), down(), flat({ key: 'beat_and_raise' })] }), { today: TODAY }).reason, /share the key/)
    assert.match(checkHorizonDraft(hz({ breaks: '' }), { today: TODAY }).reason, /breaks/)
    assert.match(checkHorizonDraft(hz({ conviction: 'huge' }), { today: TODAY }).reason, /conviction/)
    assert.match(checkHorizonDraft(hz({ decided_by: ' ' }), { today: TODAY }).reason, /decided_by/)
})

test('a quiet horizon: the reason, no scenarios, no conviction needed', () => {
    const q = checkHorizonDraft({ ends_on: '2027-06-30', decided_by: 'nothing dated', quiet: 'no event before the summer' }, { today: TODAY })
    assert.equal(q.ok, true)
    assert.deepEqual(q.value.scenarios, [])
    assert.match(checkHorizonDraft(hz({ quiet: 'nothing' }), { today: TODAY }).reason, /quiet horizon has no scenarios/)
})

test('a draft: 1–4 horizons in date order, why and the story required, questions de-duplicated', () => {
    const d = checkDraft(draft({ questions: ['n_print', 'n_print', 'n_fda'] }), { today: TODAY })
    assert.equal(d.ok, true)
    assert.deepEqual(d.value.questions, ['n_print', 'n_fda'])
    assert.match(checkDraft(draft({ horizons: [] }), { today: TODAY }).reason, /1–4 horizons/)
    assert.match(checkDraft(draft({ horizons: Array(MAX_HORIZONS + 1).fill(hz()) }), { today: TODAY }).reason, /1–4 horizons/)
    assert.match(checkDraft(draft({ horizons: [hz({ ends_on: '2027-09-01' }), hz()] }), { today: TODAY }).reason, /date order/)
    assert.match(checkDraft(draft({ why: '' }), { today: TODAY }).reason, /^why/)
    assert.match(checkDraft(draft({ story: '' }), { today: TODAY }).reason, /story/)
})

test('the input snapshot: a price, bounded paths and calendar', () => {
    assert.equal(checkInput({ price: 100 }).ok, true)
    assert.match(checkInput({}).reason, /price/)
    assert.match(checkInput({ price: 100, paths: [{ node_id: 'n', option: 'Yes', p: 0.4 }] }).reason, /a path is/)
    assert.match(checkInput({ price: 100, paths: Array(301).fill({ node_id: 'n', option: 'y', p: 0.5 }) }).reason, /at most 300/)
    assert.match(checkInput({ price: 100, calendar: [{ date: 'soon', kind: 'earnings' }] }).reason, /calendar event/)
    assert.match(checkInput({ price: 100, sigma: { swing: -0.1 } }).reason, /sigma/)
})

test('a stored trade: the verdict is the band\'s side, has_trade follows the verdicts, a revision names prev', () => {
    assert.equal(checkTrade(stored()).ok, true)
    const h = stored().horizons[0]
    assert.match(checkTrade(stored({ horizons: [{ ...h, verdict: 'sell' }] })).reason, /not the band buy's side/)
    assert.match(checkTrade(stored({ has_trade: false })).reason, /has_trade must be true/)
    assert.match(checkTrade(stored({ trigger: { kind: 'question_resolved' } })).reason, /prev is needed/)
    assert.equal(checkTrade(stored({ trigger: { kind: 'question_resolved' }, prev: newTradeId() })).ok, true)
    assert.match(checkTrade(stored({ trigger: { kind: 'whim' } })).reason, /trigger\.kind/)
    assert.match(checkTrade(stored({ symbol: 'acme' })).reason, /symbol/)
    assert.match(checkTrade(stored({ horizons: [{ ...h, pt_low: 110 }] })).reason, /σ band must hold the PT/)
    assert.match(checkTrade(stored({ horizons: [{ ...h, scenarios: hz().scenarios }] })).reason, /price/)
    assert.equal(checkTrade(stored({ illiquid: true })).value.illiquid, true, 'a mark only')
})

test('a stored quiet horizon is a hold with no PT; a trade of holds only is no trade', () => {
    const q = { key: 'h1', ends_on: '2027-06-30', decided_by: 'nothing dated', quiet: 'no event before the summer', band: 'hold', verdict: 'hold' }
    const t = checkTrade(stored({ horizons: [q], has_trade: false, why: 'No trade: nothing decides it before summer' }))
    assert.equal(t.ok, true)
    assert.equal(t.value.horizons[0].pt, null)
    assert.match(checkTrade(stored({ horizons: [{ ...q, band: 'buy', verdict: 'buy' }], has_trade: true })).reason, /quiet horizon is a hold/)
})

test('a stored horizon is checked against the day it was made, not today', () => {
    // made two years ago, its horizon long past — still a valid record
    const h = { ...stored().horizons[0], ends_on: '2025-03-15' }
    assert.equal(checkTrade(stored({ made_at: '2024-12-04T15:00:00.000Z', horizons: [h] })).ok, true)
})

// ─── the store ───────────────────────────────────────────────────────────────
function fakeDb() {
    const rows = []
    const match = (r, q) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && '$ne' in v ? r[k] !== v.$ne : r[k] === v))
    const coll = {
        rows,
        createIndex: async () => {},
        // the one-live-per-symbol index
        insertOne: async (d) => {
            if (d.status === 'live' && rows.some(r => r.symbol === d.symbol && r.status === 'live')) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
            rows.push(structuredClone(d))
        },
        updateOne: async (q, u) => { const r = rows.find(x => match(x, q)); if (r) Object.assign(r, u.$set) },
        findOneAndUpdate: async (q, u) => { const r = rows.find(x => match(x, q)); if (!r) return null; const before = structuredClone(r); Object.assign(r, u.$set); return before },
        find: (q) => {
            let out = rows.filter(x => match(x, q))
            const cur = {
                sort: (s) => { const [[k, dir]] = Object.entries(s); out = [...out].sort((a, b) => (a[k] < b[k] ? -dir : a[k] > b[k] ? dir : 0)); return cur },
                limit: (n) => { out = out.slice(0, n); return cur },
                next: async () => (out[0] ? structuredClone(out[0]) : null),
                toArray: async () => structuredClone(out),
            }
            return cur
        },
    }
    const names = []
    return { collection: (name) => { names.push(name); return coll }, rows, names }
}
const depsOf = (db) => ({ read: async () => db, write: async () => db })

test('saveTrade: the first trade goes live; a revision supersedes it; history keeps both', async () => {
    _resetIndexes()
    const db = fakeDb(), deps = depsOf(db)
    const first = stored()
    assert.equal((await saveTrade(first, deps)).ok, true)
    assert.equal(db.names[0], COLLECTION)
    assert.equal(COLLECTION.startsWith('situation_'), true, 'beside the network — its database rule')
    const second = stored({ made_at: '2026-12-10T15:00:00.000Z', trigger: { kind: 'analyst_action', detail: 'downgrade' }, prev: first.id })
    assert.equal((await saveTrade(second, deps)).ok, true)
    assert.equal((await liveTrade('acme', deps)).id, second.id)
    const hist = await tradeHistory('ACME', {}, deps)
    assert.deepEqual(hist.map(t => [t.id, t.status]), [[second.id, 'live'], [first.id, 'superseded']])
    assert.equal(hist[1].superseded_at, second.made_at)
    assert.equal((await liveTrades(deps)).length, 1)
    // The covered names (§11, 2026-12-05): a live trade's symbol, once — the superseded one is not counted again.
    assert.deepEqual(await liveSymbols(deps), ['ACME'])
})

test('saveTrade refuses a stale revision and a bad trade, and writes nothing', async () => {
    _resetIndexes()
    const db = fakeDb(), deps = depsOf(db)
    const first = stored()
    await saveTrade(first, deps)
    const a = stored({ made_at: '2026-12-10T15:00:00.000Z', trigger: { kind: 'max_age' }, prev: first.id })
    await saveTrade(a, deps)
    const raced = stored({ made_at: '2026-12-10T16:00:00.000Z', trigger: { kind: 'call_flipped' }, prev: first.id })
    const r = await saveTrade(raced, deps)
    assert.equal(r.ok, false)
    assert.match(r.reason, /^stale/)
    // a first look on a name that already has a live trade is stale too — it must revise it
    assert.match((await saveTrade(stored(), deps)).reason, /^stale/)
    assert.equal((await saveTrade(stored({ symbol: 'OTHER', has_trade: false }), deps)).ok, false)
    assert.equal(db.rows.length, 2)
    assert.equal((await liveTrade('ACME', deps)).id, a.id)
})

test('two runs revising the same trade at once: one wins, the other is stale; a second first look loses on the index', async () => {
    _resetIndexes()
    const db = fakeDb(), deps = depsOf(db)
    const first = stored()
    await saveTrade(first, deps)
    const a = stored({ made_at: '2026-12-10T15:00:00.000Z', trigger: { kind: 'max_age' }, prev: first.id })
    const b = stored({ made_at: '2026-12-10T15:00:01.000Z', trigger: { kind: 'call_flipped' }, prev: first.id })
    const [ra, rb] = await Promise.all([saveTrade(a, deps), saveTrade(b, deps)])
    assert.equal([ra.ok, rb.ok].filter(Boolean).length, 1)
    assert.equal(db.rows.filter(r => r.status === 'live').length, 1)
    // a first look racing past the claim (none to claim) meets the index
    const x = stored({ symbol: 'NEW' }), y = stored({ symbol: 'NEW' })
    const [rx, ry] = await Promise.all([saveTrade(x, deps), saveTrade(y, deps)])
    assert.equal([rx.ok, ry.ok].filter(Boolean).length, 1)
    assert.match((rx.ok ? ry : rx).reason, /^stale/)
})

test('an insert that fails for another reason gives the claim back and throws', async () => {
    _resetIndexes()
    const db = fakeDb(), deps = depsOf(db)
    const first = stored()
    await saveTrade(first, deps)
    const coll = db.collection(COLLECTION)
    const insert = coll.insertOne
    coll.insertOne = async () => { throw new Error('quota') }
    await assert.rejects(saveTrade(stored({ made_at: '2026-12-10T15:00:00.000Z', trigger: { kind: 'max_age' }, prev: first.id }), deps), /quota/)
    coll.insertOne = insert
    assert.equal((await liveTrade('ACME', deps)).id, first.id)
    assert.equal(db.rows[0].superseded_at, null)
})

test('the store forces a saved trade live, whatever the caller set', async () => {
    _resetIndexes()
    const db = fakeDb(), deps = depsOf(db)
    const r = await saveTrade(stored({ status: 'superseded', superseded_at: '2026-12-05T00:00:00.000Z' }), deps)
    assert.equal(r.ok, true)
    assert.equal(db.rows[0].status, 'live')
    assert.equal(db.rows[0].superseded_at, null)
    assert.equal(await liveTrade('NONE', deps), null)
})

// ─── one-source step 4: the company's known events, checked at the hand-in (one-source.md §3.1) ───
test("checkEvents: each with its kind, its day or its deadline, and its question; none only with where he looked", () => {
    const fda = { what: 'the FDA decision', kind: 'fda', on: '2027-01-15', question: 'N3' }
    const deal = { what: 'the deal closes', kind: 'deal', by: '2027-06-30', question: 'pq1' }
    const r = checkEvents([fda, deal], { today: TODAY })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.value.events.map(e => [e.kind, e.on, e.by, e.question]), [['fda', '2027-01-15', null, 'N3'], ['deal', null, '2027-06-30', 'pq1']])
    assert.match(checkEvents([], { today: TODAY }).reason, /searched/)
    assert.deepEqual(checkEvents([], { today: TODAY, searched: 'its 8-Ks and news' }).value, { events: [], searched: 'its 8-Ks and news' })
    assert.equal(checkEvents(undefined, { stored: true }).ok, true, 'a stored trade from before them has neither')
    assert.match(checkEvents([{ ...fda, kind: 'report' }], { today: TODAY }).reason, /kind — one of fda.*the report is code's/)
    assert.match(checkEvents([{ ...fda, by: '2027-02-01' }], { today: TODAY }).reason, /one of the two/)
    assert.match(checkEvents([{ ...fda, on: undefined }], { today: TODAY }).reason, /one of the two/)
    assert.match(checkEvents([{ ...fda, on: '2026-12-01' }], { today: TODAY }).reason, /after 2026-12-04/)
    assert.match(checkEvents([{ ...fda, question: '' }], { today: TODAY }).reason, /question — the name/)
})

test("the draft: an event's question is one the trade rests on; the stored trade keeps the events", () => {
    const d = checkDraft(draft({ events: [{ what: 'the FDA decision', kind: 'fda', on: '2027-01-15', question: 'n_fda' }] }), { today: TODAY })
    assert.equal(d.ok, true, d.reason)
    assert.deepEqual(d.value.questions, ['n_print', 'n_fda'])
    assert.match(checkDraft(draft({ searched: undefined }), { today: TODAY }).reason, /searched/)
    // The guard counts the events' questions merged (the low bug, 2026-12-06: checked before the merge, the hand-in passed
    // and its save was refused). At the guard with his own, one event's new question passes it.
    const full = Array.from({ length: MAX_QUESTIONS }, (_, i) => (i === 0 ? 'n_print' : `n_q${i}`))
    assert.equal(checkDraft(draft({ questions: full }), { today: TODAY }).ok, true)
    assert.match(checkDraft(draft({ questions: full, events: [{ what: 'the FDA decision', kind: 'fda', on: '2027-01-15', question: 'n_fda' }] }), { today: TODAY }).reason, /the events' included/)
    const t = checkTrade(stored({ events: [{ what: 'the FDA decision', kind: 'fda', on: '2027-01-15', question: 'n_fda' }], searched: null }))
    assert.equal(t.ok, true, t.reason)
    assert.equal(t.value.events[0].question, 'n_fda')
    assert.equal(checkTrade(stored()).ok, true, 'an old trade without events still reads')
})
