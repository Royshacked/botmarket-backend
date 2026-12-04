import { test } from 'node:test'
import assert from 'node:assert/strict'

import { callsOf, planNames, queueFeed, drainQueue, askCompany, queueName, prometheusTick, _resetDay, layerOn, MAX_TRIES, dailyUsd, MAX_USD_DAY } from '../../services/prometheus/layer.js'
import { tradeView, tradeText } from '../../services/prometheus/view.js'
import { makeCompanyView, prometheusBlock } from '../../services/companyView.service.js'
import { _run as forecastRun } from '../../services/desks/forecast.desk.js'

// THE SWITCH (prometheus-company-layer.md §9.6; step 6): his queue, his runs, the reads that show his trade.

/** A tiny collection: upsert on { symbol, status }, find by status (+ tried_on / ran_on), sorted by p desc. */
function fakeDb() {
    const rows = []
    const match = (r, q) => Object.entries(q).every(([k, v]) => {
        if (k === '$or') return v.some(x => match(r, x))
        if (v && typeof v === 'object' && '$exists' in v) return (k in r) === v.$exists
        if (v && typeof v === 'object' && '$ne' in v) return r[k] !== v.$ne
        return r[k] === v
    })
    const coll = {
        rows,
        updateOne: async (q, u, o = {}) => {
            const r = rows.find(x => match(x, q))
            if (r) { Object.assign(r, u.$set ?? {}); return { upsertedCount: 0, matchedCount: 1 } }
            if (!o.upsert) return { upsertedCount: 0, matchedCount: 0 }
            rows.push({ ...q, ...(u.$setOnInsert ?? {}), ...(u.$set ?? {}) })
            return { upsertedCount: 1 }
        },
        find: (q) => ({
            sort: () => ({ toArray: async () => rows.filter(r => match(r, q)).sort((a, b) => (b.p ?? 0) - (a.p ?? 0)) }),
            toArray: async () => rows.filter(r => match(r, q)),
        }),
    }
    return { coll, db: async () => ({ collection: () => coll }) }
}

const row = (over) => ({ p_win: 0.2, p_lose: 0.2, paths: [], ...over })
const HEAD = {
    run_id: 'run_9',
    companies: new Map([['AAA', row({ p_win: 0.7, held: { p_win: 0.7 } })], ['BBB', row({ p_lose: 0.8, held: { p_lose: 0.8 } })], ['CCC', row({})]]),
    rows: new Map([['451020', row({ code: '451020', level: 'industry', name: 'Software', p_win: 0.65, held: { p_win: 0.65 } })], ['T1', row({ code: 'T1', level: 'theme', name: 'Quantum (theme)', far: row({ p_lose: 0.9, held: { p_lose: 0.9 } }) })]]),
    themes: [{ code: 'T1', members: ['QQ1', 'QQ2'] }],
}

test('the flag; callsOf: win and lose, near and far', () => {
    const was = process.env.PROMETHEUS_LAYER
    delete process.env.PROMETHEUS_LAYER
    assert.equal(layerOn(), false)
    process.env.PROMETHEUS_LAYER = 'true'
    assert.equal(layerOn(), true)
    if (was === undefined) delete process.env.PROMETHEUS_LAYER; else process.env.PROMETHEUS_LAYER = was
    assert.deepEqual(callsOf(HEAD.companies.get('BBB')).map(c => [c.window, c.call]), [['near', 'lose']])
    assert.deepEqual(callsOf(HEAD.rows.get('T1')).map(c => [c.window, c.call]), [['far', 'lose']])
    assert.deepEqual(callsOf(HEAD.companies.get('CCC')), [])
})

test('the plan: companies by odds (LOSE too), then each called basket\'s names, no name twice', async () => {
    const members = async (code) => (code === 'T1' ? ['QQ1', 'QQ2', 'AAA'] : ['SW1', 'AAA', 'SW2', 'SW3', 'SW4'])
    const names = await planNames(HEAD, members)
    assert.deepEqual(names.map(n => n.symbol), ['BBB', 'AAA', 'QQ1', 'QQ2', 'SW1', 'SW2', 'SW3'])
    assert.match(names[0].context, /calls BBB to LOSE \(80%, near/)
    assert.match(names.find(n => n.symbol === 'QQ1').context, /the theme Quantum to LOSE .* QQ1 is one of its names/)
    assert.equal(names.find(n => n.symbol === 'SW1').from, '451020')
})

test('the feed queues the names with no live trade; one already queued keeps its place', async () => {
    const f = fakeDb()
    const deps = { db: f.db, now: () => new Date('2026-12-07T08:00:00Z'), head: async () => HEAD, members: async () => [], live: async () => [{ symbol: 'AAA' }] }
    const r = await queueFeed(deps)
    assert.deepEqual(r.queued, ['BBB'])
    assert.equal(r.held, 1)
    const again = await queueFeed(deps)
    assert.deepEqual(again.queued, [])
    assert.equal(again.waiting, 1)
    assert.equal(f.coll.rows.length, 1)
    assert.equal((await queueFeed({ ...deps, head: async () => null })).ok, false)
})

test('the runs: strongest first, a few a tick, a failure tried the next day then dropped, under the day\'s ceiling', async () => {
    const f = fakeDb()
    f.coll.rows.push({ symbol: 'LOW', status: 'queued', p: 0.6, from: 'company', context: 'c', tries: 0 },
        { symbol: 'HIGH', status: 'queued', p: 0.9, from: '451020', context: 'c2', tries: 0 },
        { symbol: 'BAD', status: 'queued', p: 0.8, from: 'company', context: 'c3', tries: MAX_TRIES - 1 })
    const calls = []
    const run = async (s, o) => { calls.push([s, o.trigger]); return s === 'BAD' ? { ok: false, reason: 'no price', cost_usd: 0.01 } : { ok: true, trade: { id: `trd_${s}` }, cost_usd: 0.4 } }
    const r = await drainQueue({ max: 2 }, { db: f.db, now: () => new Date('2026-12-07T08:00:00Z'), run })
    assert.deepEqual(calls, [['HIGH', { kind: 'named', detail: 'via 451020' }], ['BAD', { kind: 'named', detail: null }]])
    assert.equal(r.ran.length, 2)
    assert.equal(f.coll.rows.find(x => x.symbol === 'HIGH').status, 'done')
    assert.equal(f.coll.rows.find(x => x.symbol === 'BAD').status, 'failed', 'its last try')
    const more = await drainQueue({ max: 5 }, { db: f.db, now: () => new Date('2026-12-07T08:10:00Z'), run })
    assert.deepEqual(more.ran.map(x => x.symbol), ['LOW'])
    // The day's ceiling: $5 spent today stops the next.
    f.coll.rows.push({ symbol: 'NEXT', status: 'queued', p: 0.5, tries: 0 }, { symbol: 'SPENT', status: 'done', ran_on: '2026-12-07', ran_cost_usd: 5 })
    const capped = await drainQueue({}, { db: f.db, now: () => new Date('2026-12-07T09:00:00Z'), run })
    assert.equal(capped.ran.length, 0)
    assert.match(capped.waiting_on, /ceiling/)
})

test('PROMETHEUS_DAILY_USD: unset or junk is the default, a number the ceiling, "0" his runs off', async () => {
    const was = process.env.PROMETHEUS_DAILY_USD
    try {
        delete process.env.PROMETHEUS_DAILY_USD
        assert.equal(dailyUsd(), MAX_USD_DAY)
        process.env.PROMETHEUS_DAILY_USD = 'x'
        assert.equal(dailyUsd(), MAX_USD_DAY)
        process.env.PROMETHEUS_DAILY_USD = '2.5'
        assert.equal(dailyUsd(), 2.5)
        process.env.PROMETHEUS_DAILY_USD = '0'
        assert.equal(dailyUsd(), 0)
        const f = fakeDb()
        f.coll.rows.push({ symbol: 'ANY', status: 'queued', p: 0.9, tries: 0 })
        const r = await drainQueue({}, { db: f.db, now: () => new Date('2026-12-07T08:00:00Z'), run: async () => { throw new Error('no run with "0"') } })
        assert.equal(r.ran.length, 0)
        assert.match(r.waiting_on, /ceiling \(\$0\)/)
    } finally {
        if (was === undefined) delete process.env.PROMETHEUS_DAILY_USD
        else process.env.PROMETHEUS_DAILY_USD = was
    }
})

test('a user\'s ask: a trade under 7 days answers it; else a run (a revision when one is live)', async () => {
    const now = () => new Date('2026-12-07T08:00:00Z')
    const runs = []
    const run = async (s, o) => { runs.push([s, o.trigger.kind, o.context]); return { ok: true, trade: { id: 'new' }, cost_usd: 0.3 } }
    const fresh = await askCompany('aaa', 'is it a buy?', { now, run, liveOf: async () => ({ id: 'x', made_at: '2026-12-05T00:00:00Z' }) })
    assert.equal(fresh.fresh, true)
    assert.equal(runs.length, 0)
    await askCompany('aaa', 'is it a buy?', { now, run, liveOf: async () => ({ id: 'x', made_at: '2026-11-20T00:00:00Z' }) })
    await askCompany('bbb', 'and this?', { now, run, liveOf: async () => null })
    assert.deepEqual(runs, [['AAA', 'asked', 'is it a buy?'], ['BBB', 'asked', 'and this?']])
    const f = fakeDb()
    assert.deepEqual(await queueName('zzz', 'asked', {}, { db: f.db, now }), { ok: true, queued: true })
    assert.deepEqual(await queueName('ZZZ', 'asked', {}, { db: f.db, now }), { ok: true, queued: false })
    assert.equal(f.coll.rows[0].from, 'user')
    let wrote = null
    await queueName('W', 'asked', {}, { db: async () => { throw new Error('read handle') }, wdb: async () => { wrote = true; return { collection: () => f.coll } }, now })
    assert.equal(wrote, true, 'through the write handle')
})

test('the tick: off without the flag; the runs every tick, the revisions once a day after the hour', async () => {
    _resetDay()
    assert.deepEqual(await prometheusTick({ on: () => false }), { off: true })
    const f = fakeDb()
    let revised = 0
    const deps = { on: () => true, db: f.db, run: async () => ({ ok: true }), revise: async () => { revised++; return { ok: true } } }
    await prometheusTick({ ...deps, now: () => new Date('2026-12-07T05:00:00Z') })
    assert.equal(revised, 0, 'before the hour')
    await prometheusTick({ ...deps, now: () => new Date('2026-12-07T08:00:00Z') })
    await prometheusTick({ ...deps, now: () => new Date('2026-12-07T09:00:00Z') })
    assert.equal(revised, 1)
    await prometheusTick({ ...deps, now: () => new Date('2026-12-08T08:00:00Z') })
    assert.equal(revised, 2)
    _resetDay()
})

const TRADE = {
    id: 'trd_1', symbol: 'AAA', made_at: '2026-12-07T08:00:00.000Z', model: 'gpt-6-luna', has_trade: true, why: 'the print should beat', story: 'AAA waits on its print.',
    trigger: { kind: 'named' }, questions: ['n1'],
    horizons: [{ ends_on: '2027-03-01', verdict: 'buy', conviction: 'high', decided_by: 'the Q4 print', breaks: 'a miss', pt: 120, pt_low: 100, pt_high: 140, implied_pct: 20,
        scenarios: [{ key: 'beat', label: 'a beat', direction: 'up', p: 0.7, price: 130, answers: [{ node_id: 'n1', option: 'beat', p: 0.7 }] }, { key: 'rest', label: 'the rest', direction: 'flat', p: 0.3, price: 100, answers: [] }] }],
}

test('the view and the text: no question ids, the targets, the story', () => {
    const v = tradeView(TRADE)
    assert.equal(v.horizons[0].scenarios[0].answers, undefined, 'no machinery')
    assert.equal(v.by, 'prometheus')
    const t = tradeText(TRADE, { price: 100 })
    assert.match(t, /THE HOUSE'S TRADE ON AAA \(2026-12-07\): A TRADE — the print should beat/)
    assert.match(t, /to 2027-03-01: BUY · price target \$120 \(\+20%, range \$100–\$140\) · high conviction/)
    assert.match(t, /a beat — 70%, \$130/)
    assert.doesNotMatch(t, /n1/)
    assert.match(tradeText({ ...TRADE, model: 'code', modeled_at: '2026-12-01T00:00:00Z' }), /\(2026-12-01, repriced 2026-12-07/)
    assert.equal(tradeView(null), null)
})

test('Axl\'s company view with the layer on: his trade in the coverage\'s place; none → queued, said', async () => {
    let queued = null
    const base = { layer: async () => true, profile: async () => null, forecast: async () => null, coverageOf: async () => { throw new Error('not read') } }
    const withTrade = await makeCompanyView({ ...base, trade: async () => TRADE, queueName: async () => ({ ok: true }) }).view({ symbol: 'aaa' })
    assert.equal(withTrade.prometheus.trade.id, 'trd_1')
    assert.match(prometheusBlock(withTrade.prometheus), /THE HOUSE'S TRADE \(the house's analyst's trade[\s\S]*THE HOUSE'S TRADE ON AAA/)
    assert.doesNotMatch(prometheusBlock(withTrade.prometheus), /Prometheus/)
    assert.doesNotMatch(prometheusBlock(withTrade.prometheus), /waits on its print/, 'the story once: the forecast block has it')
    const none = await makeCompanyView({ ...base, trade: async () => null, queueName: async (s) => { queued = s; return { ok: true } } }).view({ symbol: 'zzz' })
    assert.equal(queued, 'ZZZ')
    assert.match(prometheusBlock(none.prometheus), /none yet\. The house's analyst is working it up/)
    const quiet = await makeCompanyView({ ...base, trade: async () => null, queueName: async () => { throw new Error('x') } }).view({ symbol: 'zzz', kick: false })
    assert.equal(quiet.prometheus.building, false)
})

test('the Forecast mode with the layer on: a company question is his trade, the week\'s question kept', async () => {
    let spent = false
    const deps = {
        check: async () => ({ ok: true, verdict: 'company', company: 'AAA' }), ownPart: async () => false,
        layer: async () => true, ask: async () => ({ ok: true, trade: TRADE }), tradeText: async (t) => tradeText(t),
        canAsk: async () => { spent = true; return { ok: true } },
    }
    const r = await forecastRun({ state: { question: { text: 'is AAA a buy?' } }, common: { userId: 'u1' } }, deps)
    assert.match(r.reply, /worked AAA up just now[\s\S]*THE HOUSE'S TRADE ON AAA/)
    assert.deepEqual(r.draft, { kind: 'answer', verdict: 'company', trade: 'trd_1' })
    assert.equal(spent, false)
    const busy = await forecastRun({ state: { question: { text: 'is AAA a buy?' } }, common: {} }, { ...deps, ask: async () => ({ ok: false, reason: 'busy' }) })
    assert.match(busy.reply, /^NOT BUILT — .*he is on it already/)
})
