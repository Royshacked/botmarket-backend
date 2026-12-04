import { test } from 'node:test'
import assert from 'node:assert/strict'

import { calibrate, recordRows, plattFit, fitCalibration, loadCalibration, refitCalibration, _setParams, MIN_QUESTIONS, COLLECTION } from '../../services/prometheus/calibration.js'

// His odds, calibrated by his record (prometheus-company-layer.md §3, §10; state-chain.md §8.1).

const TODAY = '2026-12-04'
/** n resolved two-answer questions where he said `said` for `a`, and `a` came true `came` of the time. */
function record(n, said, came, on = TODAY) {
    return Array.from({ length: n }, (_, i) => ({ status: 'resolved', resolved: { option: i < Math.round(n * came) ? 'a' : 'b', on }, p_raw: { a: said, b: Math.round((1 - said) * 100) / 100 } }))
}

test('no correction in force: his odds pass as written', () => {
    _setParams(null)
    assert.equal(calibrate(0.7), 0.7)
    assert.equal(calibrate(0), 0)
    assert.equal(calibrate(1), 1)
})

test('a correction in force: Platt on the logit, clamped off certainty', () => {
    assert.equal(calibrate(0.7, { a: 1, b: 0 }), 0.7)
    assert.ok(calibrate(0.7, { a: 0.5, b: 0 }) < 0.7 && calibrate(0.7, { a: 0.5, b: 0 }) > 0.5, 'a < 1 pulls toward even')
    assert.ok(calibrate(0.3, { a: 0.5, b: 0 }) > 0.3)
    assert.ok(calibrate(0.999, { a: 5, b: 3 }) <= 0.99)
})

test('the record: one row an answer of a resolved question, recent weighing more', () => {
    const rows = recordRows([...record(2, 0.7, 0.5), ...record(1, 0.7, 1, '2026-06-07'), { status: 'live', p_raw: { a: 0.5 } }], TODAY)
    assert.equal(rows.length, 6)
    assert.deepEqual(rows.slice(0, 2).map(r => r.hit), [1, 0])
    assert.ok(Math.abs(rows[4].w - 0.5) < 0.01, 'a half-life back')
})

test('the fit: overconfident 70s that come true 55% are pulled down; a one-sided record is no fit', () => {
    const fit = plattFit(recordRows(record(200, 0.7, 0.55), TODAY))
    assert.ok(fit)
    assert.ok(Math.abs(calibrate(0.7, fit) - 0.55) < 0.02, `0.7 → ${calibrate(0.7, fit)}`)
    assert.equal(plattFit(recordRows(record(10, 0.7, 1).map(n => ({ ...n, p_raw: { a: 0.7 } })), TODAY)), null)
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

function fakeDbs(nodes = [], doc = null) {
    const docs = doc ? [{ _id: 'questions', ...doc }] : []
    const own = { collection: (n) => { assert.equal(n, COLLECTION); return {
        findOne: async () => structuredClone(docs[0] ?? null),
        updateOne: async (q, u) => { if (docs[0]) Object.assign(docs[0], u.$set); else docs.push({ _id: q._id, ...u.$set }) },
    } } }
    // The network's database: his resolved questions, and (a `situation_` collection) the correction a run loads — a
    // reader loads the source's.
    const net = { collection: (n) => (n === COLLECTION ? own.collection(n) : { find: () => ({ toArray: async () => structuredClone(nodes) }) }) }
    return { deps: { own: async () => own, net: async () => net, today: () => TODAY }, docs }
}

test('refit stores the fit and the one before; load puts it in force unless Roy turned it off', async () => {
    const { deps, docs } = fakeDbs(record(100, 0.7, 0.55))
    const first = await refitCalibration(deps)
    assert.equal(first.applies, true)
    assert.equal(docs[0].prev, null)
    await refitCalibration(deps)
    assert.equal(docs[0].prev.a, first.a)
    const p = await loadCalibration(deps)
    assert.ok(p && p.a < 1)
    assert.ok(calibrate(0.7) < 0.7)
    docs[0].off = true
    assert.equal(await loadCalibration(deps), null)
    assert.equal(calibrate(0.7), 0.7)
    const broken = { own: async () => { throw new Error('down') }, net: async () => { throw new Error('down') }, today: () => TODAY }
    assert.equal(await loadCalibration(broken), null)
    assert.equal(await refitCalibration(broken), null)
    _setParams(null)
})
