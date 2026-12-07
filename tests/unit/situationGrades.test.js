// ONE GRADING SYSTEM (services/situation/grades.js; docs/design/one-source.md §2.8, build step 1): every layer's answered
// questions as rows of one table on one scorer; every writer's calls as rows of one table on one summary.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nodeScores, questionRows, nodeRows, putQuestionRows, gradeNodes, gradedKeys, questionCard, callRow, callSummary, gradesCard, writerOf, FORECASTS, CALLS } from '../../services/situation/grades.js'

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`)

/** A fake database: `updateOne` with $setOnInsert upserts once (by the query's key), `replaceOne` replaces, `find` filters equal fields. */
function fakeDb() {
    const colls = new Map()
    const c = (name) => {
        if (!colls.has(name)) colls.set(name, [])
        const rows = colls.get(name)
        const match = (q) => (r) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && '$in' in v ? v.$in.includes(r[k]) : r[k] === v))
        return {
            updateOne: async (q, u, o) => {
                if (rows.some(match(q))) return { upsertedCount: 0, matchedCount: 1 }
                if (o?.upsert) { rows.push({ ...q, ...u.$setOnInsert }); return { upsertedCount: 1, matchedCount: 0 } }
                return { upsertedCount: 0, matchedCount: 0 }
            },
            replaceOne: async (q, doc) => { const i = rows.findIndex(match(q)); if (i >= 0) rows[i] = doc; else rows.push(doc) },
            find: (q = {}) => ({ toArray: async () => rows.filter(match(q)).map(r => ({ ...r })) }),
        }
    }
    const db = { collection: c }
    return { deps: { read: async () => db, write: async () => db }, colls }
}

test('nodeScores: Brier against equal odds, a question once however many rows; a base rate scored beside where a row has one', () => {
    const rows = [
        { run_id: 'q|a', node_id: 'a', option: 'yes', p: 0.8, set_by: 'llm', outcome: 1, base: 0.5 },
        { run_id: 'q|a', node_id: 'a', option: 'no', p: 0.2, set_by: 'llm', outcome: 0, base: 0.5 },
        { run_id: 'q|b', node_id: 'b', option: 'yes', p: 0.4, set_by: 'llm', outcome: 0 },
        { run_id: 'q|b', node_id: 'b', option: 'no', p: 0.6, set_by: 'llm', outcome: 1 },
    ]
    const s = nodeScores(rows).all
    assert.deepEqual([s.questions, s.rows], [2, 4])
    near(s.brier, (0.04 + 0.04 + 0.16 + 0.16) / 4)
    near(s.equal_odds, 0.25)
    assert.deepEqual([s.base.questions, s.base.rows], [1, 2])
    near(s.base.brier, 0.04)
    near(s.base.brier_base, 0.25)
    assert.equal(nodeScores(rows.slice(2)).all.base, undefined, 'no base column, no base score')
})

test('questionRows: one row an option, keyed for good; an answer the odds lacked is one more row at 0 (absent); a bad input none', () => {
    const r = questionRows({ key: 'n1', node_id: 'n1', writer: 'company', odds: { up: 0.6, down: 0.4 }, raw: { up: 0.7 }, option: 'up', on: '2026-12-07' })
    assert.deepEqual(r.map(x => [x.forecast_id, x.run_id, x.option, x.p, x.outcome, x.p_raw, x.writer, x.resolved_on]),
        [['q|n1|up', 'q|n1', 'up', 0.6, 1, 0.7, 'company', '2026-12-07'], ['q|n1|down', 'q|n1', 'down', 0.4, 0, null, 'company', '2026-12-07']])
    near(r[0].brier, 0.16)
    const missed = questionRows({ key: 'n2', writer: 'company', odds: { a: 1 }, option: 'b', on: 'x' })
    assert.deepEqual(missed.map(x => [x.option, x.p, x.outcome, x.absent ?? false]), [['a', 1, 0, false], ['b', 0, 1, true]])
    assert.deepEqual(questionRows({ key: 'n3', writer: 'nobody', odds: { a: 1 }, option: 'a' }), [])
    assert.deepEqual(questionRows({ key: 'n3', writer: 'company', odds: { a: 1 }, option: null }), [])
})

test('nodeRows: a company-side question answered → its writer (Prometheus, Proteus, else the company), its first odds as published', () => {
    const n = (over) => ({ node_id: 'n', status: 'resolved', resolved: { option: 'yes', on: '2026-12-07' }, options: [{ key: 'yes', p: 1 }, { key: 'no', p: 0 }], first_p: { yes: 0.3, no: 0.7 }, ...over })
    assert.equal(nodeRows(n({ by: 'prometheus' }))[0].writer, 'prometheus')
    assert.equal(nodeRows(n({ by: 'proteus' }))[0].writer, 'proteus')
    assert.equal(nodeRows(n({}))[0].writer, 'company')
    assert.deepEqual(nodeRows(n({})).map(x => x.p), [0.3, 0.7], 'the odds first published, not the answered 1 / 0')
    assert.equal(nodeRows(n({ earnings: { kind: 'eps', symbol: 'DAL' } }))[0].kind, 'eps')
    assert.deepEqual(nodeRows(n({ status: 'live' })), [])
    assert.deepEqual(nodeRows(n({ first_p: null })).map(x => x.p), [1, 0], 'no first odds kept: the odds it has')
})

test('putQuestionRows / gradeNodes: each row once; a second pass writes nothing; a failed write is said, never thrown', async () => {
    const { deps, colls } = fakeDb()
    const node = { node_id: 'n1', by: 'prometheus', status: 'resolved', resolved: { option: 'yes', on: 'd' }, first_p: { yes: 0.6, no: 0.4 }, p_raw: { yes: 0.7, no: 0.3 } }
    assert.equal(await gradeNodes([node, { ...node, node_id: 'n2', status: 'live' }], deps), 2)
    assert.equal(await gradeNodes([node], deps), 0, 'graded once')
    assert.equal(colls.get(FORECASTS).length, 2)
    assert.deepEqual([...(await gradedKeys('prometheus', deps))], ['n1'])
    assert.equal(await gradeNodes([node], { write: async () => { throw new Error('down') } }), 0)
    assert.equal(await putQuestionRows([], deps), 0)
})

test('questionCard: all, per writer (a main row without one is the network\'s) and per layer', () => {
    const rows = [
        ...questionRows({ key: 'p', writer: 'proteus', odds: { a: 0.9, b: 0.1 }, option: 'a', on: 'd' }),
        { run_id: 'r1', node_id: 'm', option: 'x', p: 0.5, set_by: 'llm', outcome: 1, layer: 'macro' },
        { run_id: 'r1', node_id: 'm', option: 'y', p: 0.5, set_by: 'llm', outcome: 0, layer: 'macro' },
    ]
    assert.equal(writerOf(rows[2]), 'network')
    const c = questionCard(rows)
    assert.equal(c.all.questions, 2)
    assert.deepEqual(Object.keys(c.by_writer).sort(), ['network', 'proteus'])
    near(c.by_writer.proteus.brier, 0.01)
    assert.deepEqual(Object.keys(c.by_layer).sort(), ['company', 'macro'])
})

test('callRow / callSummary: one shape; right = an edge over the benchmark on the call\'s side; a hold no side; writers apart', () => {
    const a = callRow({ id: 'x|1', writer: 'prometheus', kind: 'trade_horizon', symbol: 'A', made_on: '2026-01-01', side: 'long', horizon: 'h', edge: 0.02, ret: 0.03, benchmark: { name: 'SPY', ret: 0.01 } })
    assert.deepEqual([a._id, a.right, a.unit], ['prometheus|x|1', true, 'return'])
    const hold = callRow({ id: 'x|2', writer: 'prometheus', kind: 'trade_horizon', side: 'neither', horizon: 'h', edge: 0.5 })
    assert.deepEqual([hold.side, hold.right], [null, null])
    const rows = [
        a, hold,
        callRow({ id: 'x|3', writer: 'prometheus', kind: 'trade_horizon', made_on: '2026-02-01', side: 'short', horizon: 'h', edge: -0.01 }),
        callRow({ id: 'x|4', writer: 'prometheus', kind: 'trade_horizon', side: 'long', horizon: 'h', status: 'unpriced' }),
        callRow({ id: 's|1', writer: 'proteus', kind: 'setup', side: 'long', horizon: 'h1', unit: 'R', edge: 1.5 }),
        callRow({ id: 'c|1', writer: 'company', kind: 'company_call', side: 'long', horizon: 'm3', status: 'open' }),
    ]
    const s = callSummary(rows)
    assert.deepEqual([s.prometheus.n, s.prometheus.called, s.prometheus.right, s.prometheus.hit_rate, s.prometheus.holds, s.prometheus.lost], [3, 2, 1, 0.5, 1, 1])
    near(s.prometheus.edge.mean, 0.005)
    assert.deepEqual([s.prometheus.long.n, s.prometheus.short.n], [1, 1])
    assert.deepEqual([s.proteus.unit, s.proteus.edge.mean], ['R', 1.5], 'R never averaged with returns')
    assert.deepEqual([s.company.n, s.company.open], [0, 1])
})

test('gradesCard: every writer\'s questions and calls in one read; a part that cannot be read says so', async () => {
    const { deps } = fakeDb()
    await putQuestionRows(questionRows({ key: 'p', writer: 'proteus', odds: { a: 0.9, b: 0.1 }, option: 'a', on: 'd' }), deps)
    await (await deps.write()).collection(CALLS).replaceOne({ _id: 'proteus|s' }, callRow({ id: 's', writer: 'proteus', kind: 'setup', side: 'long', horizon: 'h1', unit: 'R', edge: 1 }))
    const card = await gradesCard(deps)
    assert.equal(card.questions.by_writer.proteus.questions, 1)
    assert.equal(card.calls.proteus.right, 1)
    const broken = await gradesCard({ read: async () => { throw new Error('down') }, write: async () => { throw new Error('down') } })
    assert.deepEqual(broken, { questions: { error: 'down' }, calls: { error: 'down' } })
})
