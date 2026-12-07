import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resolveQuestion, baseRate, gradeHorizon, gradeQuestion, trackCut, summary, gradePass, uponDay, underState, MIN_REPLAYS, UPON_GRACE_DAYS } from '../../services/proteus/grading.js'
import { nodeScores } from '../../services/situation/grades.js'
import { blindSetups } from '../../services/proteus/run.js'

// His grades (docs/design/proteus-setup-layer.md §6 7; build step 6).

/** Weekday rows from `start`: each [open, high, low, close]. */
function rows(bars, start = '2026-12-07') {
    const out = []
    let t = Date.parse(`${start}T12:00:00Z`)
    for (const [o, h, l, c] of bars) {
        while ([0, 6].includes(new Date(t).getUTCDay())) t += 86400000
        out.push({ date: new Date(t).toISOString().slice(0, 10), open: o, high: h, low: l, close: c })
        t += 86400000
    }
    return out
}
const flat = (p, n) => Array.from({ length: n }, () => [p, p + 1, p - 1, p])
let seed = 11
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5 }
/** A year and a half of history before 2026-12-07, then `after`. */
function history(after = []) {
    const before = []
    let p = 100
    for (let i = 0; i < 1500; i++) { p *= 1 + 0.02 * rnd(); before.push([p, p * 1.01, p * 0.99, p]) }
    const r = rows([...before, ...after], '2021-01-04')
    return r
}
const FIRST = { id: 'q1', kind: 'first', text: 'which first', by: '2026-12-31', answers: [
    { id: 'a', chart: 'day', dir: 'over', level: 110, odds: 0.4 }, { id: 'b', chart: 'day', dir: 'under', level: 90, odds: 0.3 }, { id: 'c', none: true, odds: 0.3 }] }

test('a "first" question resolves on the first close past a level; neither by the date → none; open before it', () => {
    const as_of = '2026-12-04'
    assert.equal(resolveQuestion(FIRST, rows([...flat(100, 3), [100, 112, 99, 111]]), as_of, '2026-12-11'), 'a')
    assert.equal(resolveQuestion(FIRST, rows([...flat(100, 2), [100, 112, 99, 105]]), as_of, '2026-12-10'), null, 'a wick over is no close over')
    assert.equal(resolveQuestion(FIRST, rows(flat(100, 20)), as_of, '2027-01-02'), 'c')
    assert.equal(resolveQuestion(FIRST, rows([...flat(100, 2), [95, 96, 88, 89]]), as_of, '2026-12-10'), 'b')
})

test('a reaction resolves on its day\'s close against the one before, in ATRs; calm on the ATR ratio', () => {
    const base = history()
    const last = base.at(-1)
    const as_of = last.date
    const day = rows([[last.close, last.close * 1.2, last.close, last.close * 1.15]], '2026-12-07')[0]
    const q = { id: 'q2', kind: 'reaction', text: 'r', by: day.date, on: day.date, answers: [{ id: 'up' }, { id: 'within' }, { id: 'down' }] }
    assert.equal(resolveQuestion(q, [...base, day], as_of, day.date), 'up')
    assert.equal(resolveQuestion(q, base, as_of, day.date), null)
    const calm = { id: 'q3', kind: 'calm', text: 'c', by: '2027-01-29', answers: [{ id: 'yes' }, { id: 'no' }] }
    assert.equal(resolveQuestion(calm, [...base, ...rows(flat(last.close, 5), '2026-12-07')], as_of, '2026-12-14'), 'yes', 'a quiet tape is calm')
})

test('the blind base rate replays the same question, the same % levels and length, on the stock\'s own past', () => {
    const r = history()
    const as_of = r.at(-1).date
    const close = r.at(-1).close
    const q = { ...FIRST, by: '2027-01-29', answers: [{ id: 'a', chart: 'day', dir: 'over', level: close * 1.5, odds: 0.1 }, { id: 'b', chart: 'day', dir: 'under', level: close * 0.5, odds: 0.1 }, { id: 'c', none: true, odds: 0.8 }] }
    const b = baseRate(q, r, as_of)
    assert.ok(b.n >= MIN_REPLAYS)
    assert.ok(b.p.c > 0.9, `±50% in two months is rare on a 2% daily stock: ${JSON.stringify(b.p)}`)
    const near = { ...q, answers: [{ id: 'a', chart: 'day', dir: 'over', level: close * 1.001, odds: 0.5 }, { id: 'b', chart: 'day', dir: 'under', level: close * 0.999, odds: 0.5 }, { id: 'c', none: true, odds: 0 }] }
    assert.equal(baseRate(near, r, as_of).p.c, 0, 'levels a hair away are always crossed')
    assert.equal(baseRate(q, r.slice(0, 30), r[29].date), null, 'too little past')
})

const sc = (over = {}) => ({ id: 'A', entry: { kind: 'limit', price: 95 }, stop: { price: 90, chart: 'day' }, targets: [{ price: 110 }], when: { kind: 'now' }, valid_until: '2027-03-31', odds: { fill: 0.5, target_first: 0.5, stop_first: 0.5 }, ev: 1, ...over })
const blind = { id: 'blind', entry: { kind: 'now', price: 100 }, stop: { price: 90, chart: 'day' }, targets: [{ price: 110 }], when: { kind: 'now' }, valid_until: '2027-03-31' }
const DOC = (h, over = {}) => ({ id: 'd1', symbol: 'ACME', as_of: '2026-12-04', made_at: '2026-12-05T10:00:00Z', status: 'live', horizons: [h], ...over })
const H = (over = {}) => ({ key: 'h1', side: 'long', scale: 'swing', setup: true, ends_on: '2027-03-31', time_exit: '2027-03-31', relation: null, scenarios: [sc()], questions: [], blind, ...over })

test('a horizon graded once every scenario and the blind are over: his R, the blind\'s, what his judgment added', () => {
    const r = rows([...flat(100, 1), [98, 99, 94, 96], [100, 111, 99, 109]])
    const g = gradeHorizon(DOC(H()), H(), r, '2026-12-10')
    assert.equal(g.his_r, 3)
    assert.equal(g.blind_r, 1)
    assert.equal(g.added, 2)
    assert.equal(g.scenarios.A.target_first, true)
    assert.equal(gradeHorizon(DOC(H()), H(), rows(flat(100, 3)), '2026-12-10'), null, 'still going')
})

test('no setup is 0R against the blind; alternatives take the first fill; together the mean', () => {
    const r = rows([...flat(100, 1), [98, 99, 94, 96], [100, 111, 99, 109]])
    const none = H({ setup: false, scenarios: [] })
    assert.equal(gradeHorizon(DOC(none), none, r, '2026-12-10').added, -1, 'standing aside missed the blind\'s +1R')
    const two = [sc(), sc({ id: 'B', entry: { kind: 'limit', price: 99 }, stop: { price: 90, chart: 'day' } })]
    const alt = H({ scenarios: two, relation: 'alternatives' })
    assert.equal(gradeHorizon(DOC(alt), alt, r, '2026-12-10').his_r, 1.22, 'B filled first (99, the 8th): (110 − 99) ÷ 9')
    const tog = H({ scenarios: two, relation: 'together' })
    assert.equal(gradeHorizon(DOC(tog), tog, r, '2026-12-10').his_r, r2((3 + 11 / 9) / 2))
})
const r2 = (x) => Math.round(x * 100) / 100

test('a superseded doc: unfilled scenarios are cancelled that day; a filled one runs to its exit', () => {
    const r = rows([...flat(100, 3), [98, 99, 94, 96], [100, 111, 99, 109]])
    assert.equal(trackCut(sc(), r, { as_of: '2026-12-04', side: 'long', time_exit: '2027-03-31', cut: '2026-12-08' }).state, 'cancelled')
    assert.equal(trackCut(sc(), r, { as_of: '2026-12-04', side: 'long', time_exit: '2027-03-31', cut: '2026-12-11' }).state, 'closed')
})

test('a question\'s row carries his odds, the blind base rate and both Briers; the summary keeps sides and kinds apart', () => {
    const r = history(flat(100, 30))
    const close = r.find(b => b.date === '2026-12-04')?.close ?? r[1499].close
    const q = { ...FIRST, by: '2026-12-31', answers: [{ id: 'a', chart: 'day', dir: 'over', level: close * 1.3, odds: 0.2 }, { id: 'b', chart: 'day', dir: 'under', level: close * 0.7, odds: 0.2 }, { id: 'c', none: true, odds: 0.6 }] }
    const as_of = r[1499].date
    const g = gradeQuestion(DOC(H(), { as_of }), H(), q, r, '2027-02-01', [])
    assert.ok(g.answer)
    assert.ok(g.base)
    // One row an answer, his odds and the base rate beside — the one question table's (one-source step 1).
    assert.deepEqual(g.rows.map(x => [x.option, x.p, x.outcome, x.writer]), q.answers.map(a => [a.id, a.odds, a.id === g.answer ? 1 : 0, 'proteus']))
    assert.ok(g.rows.every(x => typeof x.base === 'number'))
    const sc1 = nodeScores(g.rows).all
    const want = q.answers.reduce((t, a) => t + (a.odds - (a.id === g.answer ? 1 : 0)) ** 2, 0) / q.answers.length
    assert.ok(Math.abs(sc1.brier - want) < 1e-9)
    assert.ok(sc1.base && sc1.base.brier_base != null)
    const s = summary([{ type: 'horizon', side: 'long', scale: 'swing', setup: true, his_r: 1, blind_r: 0.5, added: 0.5, scenarios: {} }, { type: 'horizon', side: 'short', scale: 'long', setup: false, his_r: 0, blind_r: -1, added: 1, scenarios: {} }], g.rows)
    assert.equal(s.horizons.long.added, 0.5)
    assert.equal(s.horizons.short.added, 1)
    assert.equal(s.horizons.by_scale.long.n, 1)
    assert.equal(s.questions.by_kind.first.questions, 1)
    assert.equal(s.questions.questions, 1)
})

test('the pass grades once and leaves the open ones waiting', async () => {
    const store = new Map()
    const docs = [DOC(H())]
    const coll = (name) => ({
        find: () => ({ toArray: async () => (name === 'situation_setups' ? docs : [...store.keys()].map(k => ({ _id: k }))) }),
        replaceOne: async (q, doc) => { store.set(q._id, doc) },
    })
    const deps = {
        read: async () => ({ collection: coll }), write: async () => ({ collection: coll }),
        bars: async () => rows([...flat(100, 1), [98, 99, 94, 96], [100, 111, 99, 109]]).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })),
        reports: async () => [], now: () => new Date('2026-12-11T23:00:00Z'),
    }
    assert.deepEqual(await gradePass(deps), { ok: true, graded: 1, waiting: 0 })
    assert.deepEqual(await gradePass(deps), { ok: true, graded: 0, waiting: 0 })
})

test('blindSetups: in at the close, the default scale\'s chart base stop, its nearest target', () => {
    const cands = { close: 100, horizons: [{ key: 'h1', default_scale: 'long', ends_on: '2027-06-30',
        stops: [{ id: 'S1', price: 92, chart: 'day' }, { id: 'S2', price: 88, chart: 'week' }], targets: [{ id: 'T1', price: 112 }, { id: 'T2', price: 120 }],
        scenarios: [{ id: 'day_base', stop: 'S1', targets: ['T1'] }, { id: 'week_base', stop: 'S2', targets: ['T2', 'T1'] }] }] }
    const b = blindSetups(cands).h1
    assert.equal(b.stop.price, 88)
    assert.equal(b.targets[0].price, 120)
    assert.equal(b.entry.kind, 'now')
})

test('a doc superseded in the ET evening is cut on that ET day, not the UTC one', () => {
    // Superseded 2026-12-08 20:30 ET = 2026-12-09 01:30 UTC. The dip to 94 on the 9th must not fill the withdrawn limit.
    const r = rows([...flat(100, 2), [98, 99, 94, 96], [100, 111, 99, 109]])
    const h = H()
    const g = gradeHorizon(DOC(h, { status: 'superseded', superseded_at: '2026-12-09T01:30:00Z' }), h, r, '2026-12-11')
    assert.equal(g.scenarios.A.state, 'cancelled')
    assert.equal(g.his_r, 0)
})

test('the base rate replays the question\'s whole length, even when it resolved early', () => {
    const r = history(flat(100, 60))
    const as_of = r[1499].date
    const close = r[1499].close
    const q = { ...FIRST, by: '2027-03-31', answers: [{ id: 'a', chart: 'day', dir: 'over', level: close * 1.15, odds: 0.3 }, { id: 'b', chart: 'day', dir: 'under', level: close * 0.85, odds: 0.3 }, { id: 'c', none: true, odds: 0.4 }] }
    const early = baseRate(q, r.slice(0, 1503), as_of)
    const later = baseRate(q, r, as_of)
    assert.deepEqual(early.p, later.p, 'the same window whatever is known yet')
})

test('a report reaction\'s base rate reads each past report on its own first close — by its hour', () => {
    // Quiet days, with a +20% jump on the session AFTER each report day: an after-the-close report reads it (up);
    // a before-the-open one reads the report day itself (within).
    const bars = []
    let p = 100
    const jumps = new Set()
    for (let i = 0; i < 1500; i++) {
        const j = i > 100 && i % 50 === 1
        if (j) jumps.add(i)
        p *= j ? 1.2 : 1 + 0.004 * rnd()
        bars.push([p, p * 1.005, p * 0.995, p])
    }
    const r = rows(bars, '2021-01-04')
    const days = [...jumps].map(i => r[i - 1].date)
    const q = { id: 'q2', kind: 'reaction', report: true, text: 'r', by: '2027-01-21', on: '2027-01-21', answers: [{ id: 'up' }, { id: 'within' }, { id: 'down' }] }
    const amc = baseRate(q, r, r.at(-1).date, { reports: days.map(date => ({ date, hour: 'amc' })) })
    assert.equal(amc.n, days.length)
    assert.equal(amc.p.up, 1)
    const bmo = baseRate(q, r, r.at(-1).date, { reports: days.map(date => ({ date, hour: 'bmo' })) })
    assert.equal(bmo.p.within, 1)
})

test('a horizon carried into a later doc is graded once — on the doc that made it', async () => {
    const store = new Map()
    const carried = { ...DOC(H({ carried: true }), { id: 'd2' }) }
    const docs = [carried]
    const coll = (name) => ({
        find: () => ({ toArray: async () => (name === 'situation_setups' ? docs : [...store.keys()].map(k => ({ _id: k }))) }),
        replaceOne: async (q, doc) => { store.set(q._id, doc) },
    })
    const deps = {
        read: async () => ({ collection: coll }), write: async () => ({ collection: coll }),
        bars: async () => rows([...flat(100, 1), [98, 99, 94, 96], [100, 111, 99, 109]]).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })),
        reports: async () => [], now: () => new Date('2026-12-11T23:00:00Z'),
    }
    assert.deepEqual(await gradePass(deps), { ok: true, graded: 0, waiting: 0 })
})

test('a fill still open when the trade\'s revision ended its horizon exits at that day\'s close — revised', () => {
    const r = rows([...flat(100, 1), [98, 99, 94, 96], [100, 103, 99, 102], ...flat(102, 3)])
    const h = H({ blind: null })
    const g = gradeHorizon(DOC(h, { status: 'superseded', superseded_at: '2026-12-09T23:00:00Z', closed_at: { h1: '2026-12-09T23:00:00Z' } }), h, r, '2026-12-14')
    assert.deepEqual(g.scenarios.A.exit, { date: '2026-12-09', price: 102, why: 'revised' })
    assert.equal(g.his_r, 1.4, '(102 − 95) ÷ 5')
})

test('the doc\'s questions (once a name): graded once, horizon-less, after their node is resolved in the network', async () => {
    const store = new Map(), resolved = [], qrows = []
    const q = { ...FIRST, node_id: 'n_his', by: '2026-12-31' }
    const docs = [DOC(H({ scenarios: [] , setup: false }), { questions: [q] })]
    const coll = (name) => ({
        find: () => ({ toArray: async () => (name === 'situation_setups' ? docs : name === 'situation_forecasts' ? qrows.map(r => ({ run_id: r.run_id })) : [...store.keys()].map(k => ({ _id: k }))) }),
        replaceOne: async (x, doc) => { store.set(x._id, doc) },
    })
    let fail = true
    const deps = {
        read: async () => ({ collection: coll }), write: async () => ({ collection: coll }),
        bars: async () => rows([...flat(100, 3), [100, 112, 99, 111]]).map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })),
        reports: async () => [], now: () => new Date('2026-12-11T23:00:00Z'),
        // The one answer path: the first call fails (the question waits), then it answers and grades there.
        answer: async (id, option, ctx) => { if (fail) { fail = false; throw new Error('db down') } resolved.push([id, option, ctx.on]); qrows.push({ run_id: `q|${id}`, node_id: id, option, outcome: 1, writer: 'proteus' }); return { ok: true, answered: true } },
        putRows: async (rs) => { qrows.push(...rs) },
    }
    const first = await gradePass(deps)
    assert.equal(qrows.length, 0, 'the node not resolved: the question waits')
    assert.equal(first.waiting >= 1, true)
    await gradePass(deps)
    assert.deepEqual(resolved, [['n_his', 'a', '2026-12-11']])
    // Graded by the one answer path (not again here), keyed by its node.
    assert.deepEqual(qrows.map(r => [r.run_id, r.option]), [['q|n_his', 'a']])
    await gradePass(deps)
    assert.equal(resolved.length, 1, 'once')
})

// ─── one-source step 4: a reaction to an event with no day, read on the day its question is answered ───
const UPON = { id: 'q2', kind: 'reaction', text: 'how the deal lands', by: '2027-03-01', upon: 'n_deal', node_id: 'n_his', answers: [{ id: 'up', odds: 0.5 }, { id: 'within', odds: 0.3 }, { id: 'down', odds: 0.2 }] }

test(`uponDay: the answer's day (a weekend's, the next session); waiting while live; void when gone or ${UPON_GRACE_DAYS} days past its deadline`, () => {
    assert.equal(uponDay(UPON, { status: 'resolved', resolved: { on: '2027-01-13' } }, '2027-01-14').q.on, '2027-01-13')
    assert.equal(uponDay(UPON, { status: 'resolved', resolved: { on: '2027-01-16' } }, '2027-01-18').q.on, '2027-01-18', 'a Saturday: Monday')
    assert.deepEqual(uponDay(UPON, { status: 'live' }, '2027-03-11'), { wait: true })
    assert.match(uponDay(UPON, { status: 'live' }, '2027-03-12').void, /not answered by 2027-03-01/)
    assert.match(uponDay(UPON, { status: 'dropped' }, '2027-01-01').void, /gone/)
    assert.match(uponDay(UPON, null, '2027-01-01').void, /gone/)
})

test("gradePass: an event with no day is graded on its answer's day; void ones dropped, never graded; a failed read waits", async () => {
    const bars = rows([...flat(100, 60), [100, 112, 99, 111]], '2026-09-07')
    const day = bars.at(-1).date
    const qrows = [], answered = [], dropped = []
    const docs = [DOC(H({ scenarios: [], setup: false }), { as_of: '2026-11-02', questions: [UPON, { ...UPON, id: 'q3', node_id: 'n_his2', upon: 'n_gone' }, { ...UPON, id: 'q4', node_id: 'n_his3', upon: 'n_err' }] })]
    const coll = (name) => ({
        find: () => ({ toArray: async () => (name === 'situation_setups' ? docs : name === 'situation_forecasts' ? qrows.map(r => ({ run_id: r.run_id })) : []) }),
        replaceOne: async () => {},
    })
    const deps = {
        read: async () => ({ collection: coll }), write: async () => ({ collection: coll }),
        bars: async () => bars.map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })),
        reports: async () => [], now: () => new Date(`${day}T23:00:00Z`),
        node: async (id) => { if (id === 'n_err') throw new Error('down'); return id === 'n_deal' ? { node_id: id, status: 'resolved', resolved: { on: day } } : null },
        drop: async (id, ctx) => { dropped.push([id, ctx.why]) },
        answer: async (id, option) => { answered.push([id, option]); qrows.push({ run_id: `q|${id}` }); return { ok: true, answered: true } },
        putRows: async (rs) => { qrows.push(...rs) },
    }
    const r = await gradePass(deps)
    assert.deepEqual(answered, [['n_his', 'up']], "read on the answer's day: a jump of over a normal day")
    assert.deepEqual(dropped, [['n_his2', "its event's question is gone"]])
    assert.equal(r.waiting, 1, 'the failed read waits')
})

test('underState: THE MAIN RULE on his follow-ups — under the answer that happened it goes; another answer or a question gone drops it; live waits', () => {
    const q = { id: 'c', under: { q: 'p', option: 'up' } }
    assert.deepEqual(underState({ id: 'x' }, null), { go: true }, 'not a follow-up')
    assert.deepEqual(underState(q, { status: 'live' }), { wait: true })
    assert.deepEqual(underState(q, { status: 'resolved', resolved: { option: 'up' } }), { go: true })
    assert.match(underState(q, { status: 'resolved', resolved: { option: 'down' } }).drop, /answered down, not up/)
    assert.match(underState(q, { status: 'dropped' }).drop, /gone/)
    assert.match(underState(q, null).drop, /gone/)
})

test('gradePass: a follow-up of his waits for the question above it, is graded under the answer that happened, dropped under another', async () => {
    const bars = rows([...flat(100, 60), [100, 112, 99, 111]], '2026-09-07')
    const day = bars.at(-1).date
    const R = (id, node_id, under) => ({ id, kind: 'reaction', text: 'how it lands', by: '2027-03-01', on: day, node_id, under, answers: [{ id: 'up', odds: 0.5 }, { id: 'within', odds: 0.3 }, { id: 'down', odds: 0.2 }] })
    // The parents were graded before (their rows are in): only the follow-ups are left.
    const qrows = [{ run_id: 'q|n_p1' }, { run_id: 'q|n_p2' }, { run_id: 'q|n_p3' }], answered = [], dropped = []
    const docs = [DOC(H({ scenarios: [], setup: false }), { as_of: '2026-11-02', questions: [
        R('p1', 'n_p1'), R('p2', 'n_p2'), R('p3', 'n_p3'),
        R('c1', 'n_c1', { q: 'p1', option: 'up' }), R('c2', 'n_c2', { q: 'p2', option: 'up' }), R('c3', 'n_c3', { q: 'p3', option: 'up' })] })]
    const coll = (name) => ({
        find: () => ({ toArray: async () => (name === 'situation_setups' ? docs : name === 'situation_forecasts' ? qrows.map(r => ({ run_id: r.run_id })) : []) }),
        replaceOne: async () => {},
    })
    const parents = { n_p1: { status: 'resolved', resolved: { option: 'up' } }, n_p2: { status: 'resolved', resolved: { option: 'down' } }, n_p3: { status: 'live' } }
    const deps = {
        read: async () => ({ collection: coll }), write: async () => ({ collection: coll }),
        bars: async () => bars.map(b => ({ ...b, timestamp: Date.parse(`${b.date}T21:00:00Z`) / 1000 })),
        reports: async () => [], now: () => new Date(`${day}T23:00:00Z`),
        node: async (id) => parents[id] ?? null,
        drop: async (id, ctx) => { dropped.push([id, ctx.why]) },
        answer: async (id, option) => { answered.push([id, option]); return { ok: true, answered: true } },
        putRows: async (rs) => { qrows.push(...rs) },
    }
    const r = await gradePass(deps)
    assert.deepEqual(answered, [['n_c1', 'up']], 'under the answer that happened: graded as any')
    assert.deepEqual(dropped, [['n_c2', 'the question it hung under was answered down, not up']])
    assert.equal(r.waiting, 1, 'under a live question: waits')
})

test('gradePass refits HIS correction once a pass (situation/calibration.js); a failed refit is named, never fatal', async () => {
    const coll = () => ({ find: () => ({ toArray: async () => [] }), replaceOne: async () => {} })
    const base = { read: async () => ({ collection: coll }), write: async () => ({ collection: coll }), now: () => new Date('2027-01-10T23:00:00Z') }
    const r = await gradePass({ ...base, refit: async () => ({ writer: 'proteus', applies: false }) })
    assert.deepEqual(r.calibration, { writer: 'proteus', applies: false })
    const bad = await gradePass({ ...base, refit: async () => { throw new Error('down') } })
    assert.deepEqual([bad.ok, bad.calibration], [true, { error: 'down' }])
})
