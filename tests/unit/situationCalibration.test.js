import { test } from 'node:test'
import assert from 'node:assert/strict'

import { calibrate, calibrateAnswers, paramsOf, recordRows, plattFit, fitCalibration, loadCalibration, refitCalibration, _setParams, MIN_QUESTIONS, COLLECTION } from '../../services/situation/calibration.js'
import { nodeRows } from '../../services/situation/grades.js'

// A writer's own odds, calibrated by his own record — ONE step for every writer (one-source.md §2.2, step 6; first
// Prometheus's: prometheus-company-layer.md §3, §10).

const TODAY = '2026-12-04'
/** n resolved two-answer questions where he said `said` for `a`, and `a` came true `came` of the time (as nodes). */
function nodes(n, said, came, on = TODAY) {
    return Array.from({ length: n }, (_, i) => {
        const p = { a: said, b: Math.round((1 - said) * 100) / 100 }
        return { node_id: `n_${on}_${said}_${i}`, by: 'prometheus', status: 'resolved', resolved: { option: i < Math.round(n * came) ? 'a' : 'b', on }, first_p: p, p_raw: p }
    })
}
/** ...as his graded rows in the one question table (one-source step 1: the record is read from there). */
const record = (n, said, came, on) => nodes(n, said, came, on).flatMap(nodeRows)

test('no correction in force: his odds pass as written', () => {
    _setParams('prometheus', null)
    assert.equal(calibrate(0.7, paramsOf('prometheus')), 0.7)
    assert.equal(calibrate(0.7), 0.7)
    assert.deepEqual(calibrateAnswers([0.6, 0.3, 0.1], null), [0.6, 0.3, 0.1])
    assert.equal(calibrate(0), 0)
    assert.equal(calibrate(1), 1)
})

test('a correction in force: Platt on the logit, clamped off certainty', () => {
    assert.equal(calibrate(0.7, { a: 1, b: 0 }), 0.7)
    assert.ok(calibrate(0.7, { a: 0.5, b: 0 }) < 0.7 && calibrate(0.7, { a: 0.5, b: 0 }) > 0.5, 'a < 1 pulls toward even')
    assert.ok(calibrate(0.3, { a: 0.5, b: 0 }) > 0.3)
    assert.ok(calibrate(0.999, { a: 5, b: 3 }) <= 0.99)
    const c = calibrateAnswers([0.6, 0.3, 0.1], { a: 0.5, b: 0 })
    assert.ok(Math.abs(c.reduce((t, p) => t + p, 0) - 1) < 1e-3, 'a question\'s answers sum back to 1')
    assert.ok(c[0] < 0.6 && c[2] > 0.1, 'pulled toward even')
})

test('the record: one row an answer of a resolved question, recent weighing more', () => {
    const rows = recordRows([...record(2, 0.7, 0.5), ...record(1, 0.7, 1, '2026-06-07'), ...nodeRows({ status: 'live', p_raw: { a: 0.5 } })], TODAY)
    assert.equal(rows.length, 6)
    assert.deepEqual(rows.slice(0, 2).map(r => r.hit), [1, 0])
    assert.ok(Math.abs(rows[4].w - 0.5) < 0.01, 'a half-life back')
})

test('the fit: overconfident 70s that come true 55% are pulled down; a one-sided record is no fit', () => {
    const fit = plattFit(recordRows(record(200, 0.7, 0.55), TODAY))
    assert.ok(fit)
    assert.ok(Math.abs(calibrate(0.7, fit) - 0.55) < 0.02, `0.7 → ${calibrate(0.7, fit)}`)
    assert.equal(plattFit(recordRows(nodes(10, 0.7, 1).map(n => ({ ...n, first_p: { a: 0.7 }, p_raw: { a: 0.7 } })).flatMap(nodeRows), TODAY)), null)
    assert.equal(plattFit([]), null)
})

test('the gate and the shrink: nothing applies under the minimum; a small record moves it less', () => {
    const few = fitCalibration(record(MIN_QUESTIONS - 1, 0.7, 0.55), TODAY)
    assert.equal(few.applies, false)
    const enough = fitCalibration(record(MIN_QUESTIONS, 0.7, 0.55), TODAY)
    assert.equal(enough.applies, true)
    const many = fitCalibration(record(400, 0.7, 0.55), TODAY)
    const d = (f) => Math.abs(calibrate(0.7, f) - 0.7)
    assert.ok(d(enough) < d(many), 'shrunk while the record is small')
    assert.ok(Math.abs(calibrate(0.7, many) - 0.55) < 0.03)
})

function fakeDbs(rows = [], doc = null) {
    const docs = doc ? [{ _id: 'prometheus', ...doc }] : []
    const asked = []
    const own = { collection: (n) => { assert.equal(n, COLLECTION); return {
        findOne: async (q) => structuredClone(docs.find(d => d._id === q._id) ?? null),
        updateOne: async (q, u) => { const d = docs.find(x => x._id === q._id); if (d) Object.assign(d, u.$set); else docs.push({ _id: q._id, ...u.$set }) },
    } } }
    // The network's database: each writer's graded rows, and (a `situation_` collection) the correction a run loads — a
    // reader loads the source's.
    const net = { collection: (n) => (n === COLLECTION ? own.collection(n) : { find: (q) => { asked.push(q.writer); return { toArray: async () => structuredClone(rows.filter(r => !r.writer || r.writer === q.writer)) } } }) }
    return { deps: { own: async () => own, net: async () => net, today: () => TODAY }, docs, asked }
}

test('refit stores the fit and the one before; load puts it in force unless Roy turned it off', async () => {
    const { deps, docs } = fakeDbs(record(100, 0.7, 0.55))
    const first = await refitCalibration('prometheus', deps)
    assert.equal(first.applies, true)
    assert.equal(docs[0].prev, null)
    await refitCalibration('prometheus', deps)
    assert.equal(docs[0].prev.a, first.a)
    const p = await loadCalibration('prometheus', deps)
    assert.ok(p && p.a < 1)
    assert.ok(calibrate(0.7, paramsOf('prometheus')) < 0.7)
    docs[0].off = true
    assert.equal(await loadCalibration('prometheus', deps), null)
    assert.equal(paramsOf('prometheus'), null)
    const broken = { own: async () => { throw new Error('down') }, net: async () => { throw new Error('down') }, today: () => TODAY }
    assert.equal(await loadCalibration('prometheus', broken), null)
    assert.equal(await refitCalibration('prometheus', broken), null)
    assert.equal(await refitCalibration('nobody', deps), null, 'only the writers who give their own odds')
    _setParams('prometheus', null)
})

test('one step, a fit EACH writer: his own rows, his own document — one writer\'s record never corrects another', async () => {
    const rows = [...record(100, 0.7, 0.55).map(r => ({ ...r, writer: 'prometheus' })), ...record(10, 0.7, 0.55).map(r => ({ ...r, writer: 'proteus' }))]
    const { deps, docs, asked } = fakeDbs(rows)
    const a = await refitCalibration('prometheus', deps), b = await refitCalibration('proteus', deps)
    assert.deepEqual(asked, ['prometheus', 'proteus'])
    assert.deepEqual([a.applies, b.applies, b.questions], [true, false, 10], 'Proteus under the minimum: his odds pass as written')
    assert.deepEqual(docs.map(d => d._id), ['prometheus', 'proteus'])
    await loadCalibration('prometheus', deps); await loadCalibration('proteus', deps)
    assert.ok(paramsOf('prometheus'))
    assert.equal(paramsOf('proteus'), null)
    _setParams('prometheus', null)
})
