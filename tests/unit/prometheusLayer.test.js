import { test } from 'node:test'
import assert from 'node:assert/strict'

import { planNames, queueFeed, drainQueue, askCompany, queueName, prometheusTick, _resetDay, _resetIndexed, MAX_TRIES, dailyUsd, MAX_USD_DAY, writesOff, QUEUE } from '../../services/prometheus/layer.js'
import { tradeView, tradeText } from '../../services/prometheus/view.js'
import { makeCompanyView, prometheusBlock } from '../../services/companyView.service.js'
import { _run as forecastRun } from '../../services/desks/forecast.desk.js'

// THE SWITCH (prometheus-company-layer.md §9.6; step 6): his queue, his runs, the reads that show his trade.

/** A tiny collection: upsert on { symbol, status }, find by status (+ tried_on / ran_on), sorted by p desc; ids, $lt, null. */
function fakeDb() {
    const rows = []
    let n = 0
    const id = (r) => { r._id ??= `r${++n}`; return r }
    const match = (r, q) => Object.entries(q).every(([k, v]) => {
        if (k === '$or') return v.some(x => match(r, x))
        if (v && typeof v === 'object' && '$exists' in v) return (k in r) === v.$exists
        if (v && typeof v === 'object' && '$ne' in v) return r[k] !== v.$ne
        if (v && typeof v === 'object' && '$lt' in v) return r[k] != null && r[k] < v.$lt
        if (v === null) return r[k] == null
        return r[k] === v
    })
    const coll = {
        rows,
        createIndex: async () => 'ok',
        insertOne: async (d) => { rows.push(id({ ...d })); return { insertedId: d._id } },
        updateOne: async (q, u, o = {}) => {
            rows.forEach(id)
            const r = rows.find(x => match(x, q))
            if (r) { Object.assign(r, u.$set ?? {}); return { upsertedCount: 0, matchedCount: 1, modifiedCount: 1 } }
            if (!o.upsert) return { upsertedCount: 0, matchedCount: 0, modifiedCount: 0 }
            rows.push(id({ ...q, ...(u.$setOnInsert ?? {}), ...(u.$set ?? {}) }))
            return { upsertedCount: 1, matchedCount: 0, modifiedCount: 0 }
        },
        find: (q) => ({
            sort: () => ({ toArray: async () => rows.map(id).filter(r => match(r, q)).sort((a, b) => (b.p ?? 0) - (a.p ?? 0)) }),
            toArray: async () => rows.map(id).filter(r => match(r, q)),
        }),
    }
    return { coll, db: async () => ({ collection: () => coll }) }
}

/** PROMETHEUS_DAILY_USD for the body, restored after. */
async function withDaily(v, body) {
    const was = process.env.PROMETHEUS_DAILY_USD
    try { if (v == null) delete process.env.PROMETHEUS_DAILY_USD; else process.env.PROMETHEUS_DAILY_USD = v; return await body() } finally {
        if (was === undefined) delete process.env.PROMETHEUS_DAILY_USD; else process.env.PROMETHEUS_DAILY_USD = was
    }
}

// The new network: its entities and the latest week's scored States (planNames reads them).
const m = (call, win = [0.7, 0.3, 0.1], lose = [0.1, 0.05, 0.01]) => ({ from: '2026-12-12', to: '2027-06-12', call, win, lose })
const ENTITIES = [
    { code: '451020', kind: 'industry', name: 'Software', parents: ['45'] },
    { code: 'T1', kind: 'theme', name: 'Quantum', parents: [] },
    { code: '10', kind: 'industry', name: 'Oil', parents: ['S_10'] },
    { code: 'C_AAA', kind: 'company', name: 'Aaa', parents: ['451020'], facts: { symbol: 'AAA' } },
    { code: 'C_QQ1', kind: 'company', name: 'Qq1', parents: ['T1', '451020'], facts: { symbol: 'QQ1' } },
    { code: 'C_OIL', kind: 'company', name: 'Oil co', parents: ['10'], facts: { symbol: 'OIL' } },
]
const STATES = [
    { entity: '451020', week: '2026-12-12', scored: { near: m(null), far: m({ side: 'up', size: 'small' }, [0.65, 0.3, 0.1]) } },
    { entity: 'T1', week: '2026-12-12', scored: { near: m({ side: 'up', size: 'medium' }, [0.9, 0.82, 0.2]), far: null } },
    { entity: '10', week: '2026-12-12', scored: { near: m({ side: 'down', size: 'small' }, [0.1, 0.05, 0], [0.7, 0.2, 0]), far: null } },
    { entity: 'T1', week: '2026-12-05', scored: { near: m({ side: 'down', size: 'large' }), far: null } },
]

test('the plan: the companies the network\'s gate lets through, the strongest parent call first (Roy, 2026-12-13)', () => {
    const names = planNames(ENTITIES, STATES, { gate: ['up'], windows: ['near', 'far'] })
    assert.deepEqual(names.map(n => [n.symbol, n.p, n.from]), [['QQ1', 0.82, 'T1'], ['AAA', 0.65, '451020']], 'OIL\'s industry is called down: not gated in')
    assert.match(names[0].context, /its theme Quantum up medium near term \(swing\), 2026-12-12 to 2027-06-12 \(82%\) — the week of 2026-12-12/)
    assert.deepEqual(planNames(ENTITIES, STATES, { gate: ['up', 'down'], windows: ['near', 'far'] }).map(n => n.symbol), ['QQ1', 'OIL', 'AAA'], 'the .env gate decides')
    assert.deepEqual(planNames(ENTITIES, STATES, { gate: ['up'], windows: ['near'] }).map(n => n.symbol), ['QQ1'], 'in its windows only (AAA\'s up call is far)')
    assert.equal(planNames(ENTITIES, STATES, { gate: null }).length, 3, 'the gate off: every company')
})

test('the feed queues the gate\'s names with no live trade; one already queued keeps its place', async () => {
    const f = fakeDb()
    const deps = { db: f.db, now: () => new Date('2026-12-13T08:00:00Z'), network: async () => ({ entities: ENTITIES, states: STATES }), live: async () => [{ symbol: 'AAA' }] }
    const r = await queueFeed(deps)
    assert.deepEqual(r.queued, ['QQ1'])
    assert.equal(r.held, 1)
    const again = await queueFeed(deps)
    assert.deepEqual(again.queued, [])
    assert.equal(again.waiting, 1)
    assert.equal(f.coll.rows.length, 1)
    assert.equal(f.coll.rows[0].week, '2026-12-12')
    assert.equal((await queueFeed({ ...deps, network: async () => { throw new Error('down') } })).ok, false)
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
        assert.equal(writesOff(), true)
        // "0" — NOTHING of his written (Roy, 2026-12-04): no run, no queue row, no feed, the tick does nothing (no light
        // update, no grade) — the Forecast question's run neither.
        const f = fakeDb()
        f.coll.rows.push({ symbol: 'ANY', status: 'queued', p: 0.9, tries: 0 })
        const now = () => new Date('2026-12-07T08:00:00Z')
        const never = async () => { throw new Error('nothing with "0"') }
        const off = { db: f.db, wdb: f.db, now, run: never, revise: never, grade: never, head: never, off: () => writesOff(), on: () => true }
        const r = await drainQueue({}, off)
        assert.equal(r.ran.length, 0)
        assert.match(r.waiting_on, /ceiling \(\$0\)/)
        _resetDay()
        assert.deepEqual(await prometheusTick(off), { off: true, reason: 'PROMETHEUS_DAILY_USD=0' })
        assert.deepEqual(await queueName('NEW', 'asked', {}, off), { ok: false, reason: 'off' })
        assert.deepEqual(await askCompany('NEW', 'is it a buy?', { ...off, liveOf: async () => null }), { ok: false, reason: 'off' })
        assert.equal((await queueFeed(off)).ok, false)
        assert.deepEqual(f.coll.rows.map(x => x.symbol), ['ANY'], 'nothing written')
        // A trade he modelled in the week still answers (a read).
        assert.equal((await askCompany('OLD', 'q', { ...off, liveOf: async () => ({ id: 'x', made_at: '2026-12-06T00:00:00Z' }) })).fresh, true)
    } finally {
        if (was === undefined) delete process.env.PROMETHEUS_DAILY_USD
        else process.env.PROMETHEUS_DAILY_USD = was
    }
})

test('a user\'s ask: a trade under 7 days answers it; else a run (a revision when one is live)', async () => {
    const now = () => new Date('2026-12-07T08:00:00Z')
    const runs = []
    const run = async (s, o) => { runs.push([s, o.trigger.kind, o.context]); return { ok: true, trade: { id: `trd_${s}` }, cost_usd: 0.3 } }
    const q = fakeDb()
    let settled = 0
    const ask = { now, run, db: q.db, wdb: q.db, settled: () => { settled++ } }
    const fresh = await askCompany('aaa', 'is it a buy?', { ...ask, liveOf: async () => ({ id: 'x', made_at: '2026-12-05T00:00:00Z' }) })
    assert.equal(fresh.fresh, true)
    assert.equal(runs.length, 0)
    // A code reprice yesterday is no look of his: modelled 3 weeks ago, it is run.
    await askCompany('aaa', 'is it a buy?', { ...ask, liveOf: async () => ({ id: 'x', made_at: '2026-12-06T00:00:00Z', modeled_at: '2026-11-15T00:00:00Z' }) })
    // A name waiting in his queue: the asked run does it — the row done, the build waiting on it told.
    q.coll.rows.push({ symbol: 'BBB', status: 'queued', p: 1, tries: 0, mentor: [{ sessionId: 's1' }] })
    await askCompany('bbb', 'and this?', { ...ask, liveOf: async () => null })
    assert.deepEqual(runs, [['AAA', 'asked', 'is it a buy?'], ['BBB', 'asked', 'and this?']])
    assert.equal(q.coll.rows.find(r => r.symbol === 'BBB').status, 'done')
    assert.equal(settled, 1)
    // Its spend counts toward the day's ceiling: AAA's row and BBB's, $0.60 — a $0.5 ceiling refuses the next.
    assert.equal(q.coll.rows.filter(r => r.ran_on === '2026-12-07').reduce((t, r) => t + r.ran_cost_usd, 0), 0.6)
    await withDaily('0.5', async () => assert.deepEqual(await askCompany('ccc', 'q', { ...ask, liveOf: async () => null }), { ok: false, reason: 'ceiling' }))
    assert.equal(runs.length, 2)
    // A user's ANALYSIS (axl-analysis-offer.md §2 1: no cap): the ceiling does not refuse it.
    await withDaily('0.5', async () => assert.equal((await askCompany('ccc', 'q', { ...ask, liveOf: async () => null }, { ceiling: false })).ok, true))
    assert.equal(runs.length, 3)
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
    let fed = 0
    const feed = { ...deps, feed: async () => { fed++ } }
    await prometheusTick({ ...feed, now: () => new Date('2026-12-09T05:00:00Z') })
    await prometheusTick({ ...feed, now: () => new Date('2026-12-09T06:00:00Z') })
    assert.equal(fed, 1, 'the feed once a day, before the runs')
    _resetDay()
})

test('a READER runs nothing of his: its tick only hands the waiting reads on; his queue is a situation_ collection (the source\'s on a reader)', async () => {
    assert.match(QUEUE, /^situation_/, 'sourceDb routes situation_* to the source')
    let settled = 0
    const never = async () => { throw new Error('a reader runs nothing') }
    const out = await prometheusTick({ reader: () => true, on: never, run: never, revise: never, settled: () => { settled++ } })
    assert.deepEqual(out, { off: true, reader: true })
    assert.equal(settled, 1)
    assert.deepEqual(await prometheusTick({ reader: () => false, on: () => false }), { off: true }, 'not his process: nothing')
})

test('the runs CLAIM a row: one process runs it; a claim a dead process left is taken again after CLAIM_STALE_MS', async () => {
    _resetIndexed()
    const f = fakeDb()
    const now = new Date('2026-12-07T08:00:00Z')
    f.coll.rows.push({ symbol: 'HELD', status: 'queued', p: 0.9, tries: 0, claimed_at: new Date(now.getTime() - 60_000).toISOString() },
        { symbol: 'DEAD', status: 'queued', p: 0.8, tries: 0, claimed_at: new Date(now.getTime() - 3_600_000).toISOString() })
    const ran = []
    await withDaily(null, () => drainQueue({ max: 5 }, { db: f.db, now: () => now, run: async (s) => { ran.push(s); return { ok: false, reason: 'x', cost_usd: 0 } } }))
    assert.deepEqual(ran, ['DEAD'], 'HELD is another process\'s')
    const dead = f.coll.rows.find(r => r.symbol === 'DEAD')
    assert.equal(dead.claimed_at, null, 'released after its try')
    assert.equal(dead.tried_at, now.toISOString(), 'the failure hold counts from the try')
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

test('Axl\'s company view with the layer on: his trade in the coverage\'s place; none → the OFFER, nothing queued (§10, Roy 2026-12-04)', async () => {
    const base = { profile: async () => null, forecast: async () => null }
    const withTrade = await makeCompanyView({ ...base, trade: async () => TRADE, queueName: async () => ({ ok: true }) }).view({ symbol: 'aaa' })
    assert.equal(withTrade.prometheus.trade.id, 'trd_1')
    assert.match(prometheusBlock(withTrade.prometheus), /THE HOUSE'S TRADE \(the house's analyst's trade[\s\S]*THE HOUSE'S TRADE ON AAA/)
    assert.doesNotMatch(prometheusBlock(withTrade.prometheus), /Prometheus/)
    assert.doesNotMatch(prometheusBlock(withTrade.prometheus), /waits on its print/, 'the story once: the forecast block has it')
    // Not covered: plain facts and the offer to ask the forecast — no paid run started from a question to Axl.
    const none = await makeCompanyView({ ...base, trade: async () => null, queueName: async () => { throw new Error('Axl queues nothing') } }).view({ symbol: 'zzz' })
    const said = prometheusBlock(none.prometheus)
    assert.match(said, /none — the house's analyst has not worked this company up/)
    assert.match(said, /OFFER to ask the forecast/)
    assert.doesNotMatch(said, /working it up now/)
    // A read that failed is said as one, never as "not covered".
    const down = await makeCompanyView({ ...base, trade: async () => { throw new Error('db down') } }).view({ symbol: 'zzz' })
    assert.match(prometheusBlock(down.prometheus), /could not be read just now \(db down\)/)
})

test('the Forecast mode with the layer on: a company question is his trade, the week\'s question kept', async () => {
    let spent = false
    const deps = {
        check: async () => ({ ok: true, verdict: 'company', company: 'AAA' }), ownPart: async () => false,
        ask: async () => ({ ok: true, trade: TRADE }), tradeText: async (t) => tradeText(t),
        canAsk: async () => { spent = true; return { ok: true } },
    }
    const r = await forecastRun({ state: { question: { text: 'is AAA a buy?' } }, common: { userId: 'u1' } }, deps)
    assert.match(r.reply, /worked AAA up just now[\s\S]*THE HOUSE'S TRADE ON AAA/)
    assert.deepEqual(r.draft, { kind: 'answer', verdict: 'company', trade: 'trd_1' })
    assert.equal(spent, false)
    const busy = await forecastRun({ state: { question: { text: 'is AAA a buy?' } }, common: {} }, { ...deps, ask: async () => ({ ok: false, reason: 'busy' }) })
    assert.match(busy.reply, /^NOT BUILT — .*he is on it already/)
    // The layer's guards in the user's words, never a code.
    const ceiling = await forecastRun({ state: { question: { text: 'is AAA a buy?' } }, common: {} }, { ...deps, ask: async () => ({ ok: false, reason: 'ceiling' }) })
    assert.match(ceiling.reply, /done the day's work-ups; ask again tomorrow/)
    const off = await forecastRun({ state: { question: { text: 'is AAA a buy?' } }, common: {} }, { ...deps, ask: async () => ({ ok: false, reason: 'off' }) })
    assert.match(off.reply, /not taking new names just now/)
    assert.doesNotMatch(`${ceiling.reply} ${off.reply}`, /\((off|ceiling)\)/)
})

test('what waits on his runs is settled on EVERY tick: layer off, writes off, a tick with no runs (CR 2026-12-05)', async () => {
    _resetDay()
    let settled = 0
    const settle = () => { settled++ }
    await prometheusTick({ on: () => false, settled: settle })
    await prometheusTick({ on: () => true, off: () => true, settled: settle })
    const f = fakeDb()
    await prometheusTick({ on: () => true, db: f.db, run: async () => ({ ok: true }), revise: async () => ({ ok: true }), settled: settle, now: () => new Date('2026-12-07T05:00:00Z') })
    assert.equal(settled, 3)
    // A settle that throws never breaks the tick.
    assert.deepEqual(await prometheusTick({ on: () => false, settled: async () => { throw new Error('boom') } }), { off: true })
    _resetDay()
})
