import { test } from 'node:test'
import assert from 'node:assert/strict'

import { combineSetups, COMBINED_KEY, MERGE_OF_RISK } from '../../services/proteus/combine.js'
import { setupsView } from '../../services/proteus/view.js'
import { gradeHorizon } from '../../services/proteus/grading.js'

// The combined setup (proteus/combine.js; Roy, 2026-12-13): his horizons' setups taken together where they face one way.

const sc = (id, entry, stop, target, over = {}) => ({ id, entry: { kind: 'limit', price: entry, ...(over.entry ?? {}) }, stop: { price: stop, chart: 'day' }, targets: [{ price: target, rr: 2 }], when: { kind: 'now' }, valid_until: over.valid_until ?? '2027-12-31', ev: over.ev ?? 0.5 })
const H = (key, side, ends_on, scenarios, over = {}) => ({ key, side, ends_on, time_exit: ends_on, setup: true, scenarios, ...over })
const doc = (horizons) => ({ id: 'd1', symbol: 'ACME', trade_id: 't1', as_of: '2026-12-04', made_at: '2026-12-05T10:00:00Z', horizons })

test('one entry, one stop, two exits: entries within a quarter of the risk are one — the one that fills first; each part keeps its stop, target and end', () => {
    // NSC on dev: 322.95 and 321.86, the stop 307.24 on both.
    const r = combineSetups(doc([H('h2', 'long', '2027-09-30', [sc('A', 322.95, 307.24, 346.51)]), H('h3', 'long', '2028-02-15', [sc('A', 321.86, 307.24, 365.43)])]))
    const c = r.combined
    assert.deepEqual([c.key, c.side, c.relation, c.ends_on, c.time_exit], [COMBINED_KEY, 'long', 'together', '2028-02-15', '2028-02-15'])
    assert.deepEqual(c.scenarios.map(s => [s.id, s.entry.price, s.stop.price, s.targets[0].price, s.time_exit]), [['h2', 322.95, 307.24, 346.51, '2027-09-30'], ['h3', 322.95, 307.24, 365.43, '2028-02-15']], 'a buy on a dip: the higher limit fills first')
    assert.deepEqual(c.scenarios[0].merged, ['h2', 'h3'])
    assert.deepEqual(c.scenarios.map(s => s.targets[0].rr), [1.5, 2.7], "risk : reward on the shared entry (h3's 321.86 → 322.95)")
    assert.equal(MERGE_OF_RISK, 0.25)
})

test('a staged entry: entries apart, or of different kinds, stay each its own', () => {
    // SNDK on dev: a break over 90.63, or a limit on a dip to 81.07.
    const c = combineSetups(doc([H('h1', 'long', '2027-02-11', [sc('A', 90.63, 70.67, 120.4, { entry: { kind: 'break' } })]), H('h2', 'long', '2027-07-30', [sc('A', 81.07, 64.67, 130.29)])])).combined
    assert.deepEqual(c.scenarios.map(s => [s.id, s.entry.kind, s.entry.price, s.merged]), [['h1', 'break', 90.63, null], ['h2', 'limit', 81.07, null]])
    const apart = combineSetups(doc([H('h1', 'long', '2027-07-15', [sc('A', 118.49, 108.54, 133.42)]), H('h2', 'long', '2027-12-31', [sc('A', 112.45, 99.82, 137.71)])])).combined
    assert.deepEqual(apart.scenarios.map(s => s.entry.price), [118.49, 112.45], 'BX: 6 apart against risks of ~10 and ~13')
})

test('a short mirrors: a sell on a rise — its lower limit is reached first; a horizon\'s alternatives give their best by expected value', () => {
    const c = combineSetups(doc([H('h1', 'short', '2027-03-01', [sc('A', 10.3, 11.4, 8.7, { ev: 0.2 }), sc('B', 10.34, 11.4, 8.74, { ev: 0.6 })]), H('h2', 'short', '2027-09-30', [sc('A', 10.32, 11.4, 8.5)])])).combined
    assert.equal(c.scenarios[0].label, null)
    assert.deepEqual(c.scenarios.map(s => s.entry.price), [10.32, 10.32], 'B (the better EV) at 10.34 and 10.32: the lower is reached first on a rise')
})

test('nothing to combine: fewer than two set up, a carried horizon (already a position); opposite sides → the conflict named', () => {
    assert.equal(combineSetups(doc([H('h1', 'long', '2027-03-01', [sc('A', 10, 9, 12)]), H('h2', 'long', '2027-09-30', [], { setup: false })])), null)
    assert.equal(combineSetups(doc([H('h1', 'long', '2027-03-01', [sc('A', 10, 9, 12)]), H('h2', 'long', '2027-09-30', [sc('A', 10, 9, 14)], { carried: true })])), null)
    assert.equal(combineSetups(null), null)
    const r = combineSetups(doc([H('h1', 'short', '2027-03-01', [sc('A', 10, 11, 8)]), H('h2', 'long', '2027-09-30', [sc('A', 10, 9, 14)])]))
    assert.deepEqual(r, { conflict: [{ key: 'h1', side: 'short', ends_on: '2027-03-01' }, { key: 'h2', side: 'long', ends_on: '2027-09-30' }] })
})

test('the page shows the horizons and, beside them, the combined plan (or the conflict)', () => {
    const d = doc([H('h2', 'long', '2027-09-30', [sc('A', 322.95, 307.24, 346.51)]), H('h3', 'long', '2028-02-15', [sc('A', 321.86, 307.24, 365.43)])])
    Object.assign(d, combineSetups(d))
    const v = setupsView(d, { id: 't1' })
    assert.equal(v.horizons.length, 2)
    assert.deepEqual(v.combined.parts.map(p => [p.entry.price, p.stop, p.targets[0], p.horizon_ends_on, p.shared_entry]), [[322.95, 307.24, 346.51, '2027-09-30', true], [322.95, 307.24, 365.43, '2028-02-15', true]])
    assert.equal(v.conflict, null)
    assert.equal(setupsView(doc([H('h1', 'long', '2027-03-01', [sc('A', 10, 9, 12)])]), { id: 't1' }).combined, null)
})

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

test('graded as one plan: its R the parts\' mean (equal risk); each part exits on its own horizon\'s time exit', () => {
    // Both fill at 100 on day 1; part h1 hits its target 110 (+2R); part h2 (target 130) is still open at its time exit
    // and closes at 104 (+0.8R).
    const d = doc([H('h1', 'long', '2026-12-11', [sc('A', 100, 95, 110, { valid_until: '2026-12-11' })]), H('h2', 'long', '2026-12-16', [sc('A', 100, 95, 130, { valid_until: '2026-12-16' })])])
    Object.assign(d, combineSetups(d))
    const r = rows([[101, 101, 99, 100], [100, 103, 99, 102], [102, 111, 101, 104], [104, 105, 103, 104], [104, 105, 103, 104], [104, 105, 103, 104], [104, 105, 103, 104], [104, 105, 103, 104]])
    const g = gradeHorizon(d, d.combined, r, '2026-12-17')
    assert.equal(g.key, COMBINED_KEY)
    assert.deepEqual([g.scenarios.h1.r, g.scenarios.h1.exit.why], [2, 'target'])
    assert.equal(g.scenarios.h2.exit.date, '2026-12-16', "its own horizon's time exit")
    assert.equal(g.his_r, Math.round(((2 + g.scenarios.h2.r) / 2) * 100) / 100)
})
