import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
    defaultTranches, ownTranches, planSchedule, scheduleLine, bookSchedule, dueTranche, trancheChanges, DAY_MS, WAIT_DAYS,
} from '../../services/entrySchedule.service.js'
import { makePortfolioCommit } from '../../api/portfolio/portfolioCommit.service.js'
import { _checkBook, _trancheContent, _windowOf } from '../../monitoring/themis.monitor.service.js'

// ENTRY IN TRANCHES (atlas-on-network.md §7 6d, §10 step 7; Roy 2026-12-02: graded, proportional, a code card).

// ── the schedule ──────────────────────────────────────────────────────────────

test('the default schedule by horizon — graded (Roy): at once / halves / thirds over two months / thirds over three', () => {
    assert.deepEqual(defaultTranches('Under a year').map(t => t.day), [0])
    assert.deepEqual(defaultTranches('1–3 years').map(t => t.day), [0, 30])
    assert.deepEqual(defaultTranches('3–10 years').map(t => t.day), [0, 30, 60])
    assert.deepEqual(defaultTranches('10 years or more').map(t => t.day), [0, 45, 90])
    assert.deepEqual(defaultTranches(null).map(t => t.day), [0], 'an unread horizon goes in at once')
})

test('Atlas\'s own schedule is taken only when well formed', () => {
    assert.deepEqual(ownTranches({ tranches: [{ day: 0, share: 0.5 }, { day: 21, share: 0.5 }] }), [{ day: 0, share: 0.5 }, { day: 21, share: 0.5 }])
    assert.equal(ownTranches({ tranches: [{ day: 5, share: 1 }] }), null, 'the first is on day 0')
    assert.equal(ownTranches({ tranches: [{ day: 0, share: 0.5 }, { day: 0, share: 0.5 }] }), null, 'days rise')
    assert.equal(ownTranches({ tranches: [{ day: 0, share: 0.5 }, { day: 30, share: 0.3 }] }), null, 'shares sum to 1')
    assert.equal(ownTranches({ tranches: [{ day: 0, share: 0.5 }, { day: 200, share: 0.5 }] }), null, 'by day 180')
    assert.equal(ownTranches({ tranches: Array.from({ length: 5 }, (_, k) => ({ day: k * 10, share: 0.2 })) }), null, 'at most four')
    assert.equal(ownTranches(null), null)
})

test('planSchedule: every holding takes its share of every tranche; the first takes the rest, so the total is exact', () => {
    const s = planSchedule([{ asset: 'VOO', quantity: 100 }, { asset: 'IEF', quantity: 10 }, { asset: 'TINY', quantity: 1 }], { horizon: '10 years or more' })
    assert.equal(s.by, 'horizon')
    assert.deepEqual(s.tranches.map(t => t.day), [0, 45, 90])
    assert.deepEqual(s.tranches[0].items, [{ asset: 'VOO', quantity: 34 }, { asset: 'IEF', quantity: 4 }, { asset: 'TINY', quantity: 1 }])
    assert.deepEqual(s.tranches[1].items, [{ asset: 'VOO', quantity: 33 }, { asset: 'IEF', quantity: 3 }])
    for (const sym of ['VOO', 'IEF', 'TINY']) {
        const total = s.tranches.flatMap(t => t.items).filter(i => i.asset === sym).reduce((a, i) => a + i.quantity, 0)
        assert.equal(total, { VOO: 100, IEF: 10, TINY: 1 }[sym])
    }
    const own = planSchedule([{ asset: 'VOO', quantity: 10 }], { horizon: '10 years or more', schedule: { tranches: [{ day: 0, share: 0.5 }, { day: 14, share: 0.5 }], why: 'near odds' } })
    assert.equal(own.by, 'atlas')
    assert.equal(own.why, 'near odds')
    assert.match(scheduleLine(own), /2 tranches: 50% now, 50% on day 14 — each later one waits for your confirm \(Atlas: near odds\)/)
    assert.equal(scheduleLine(planSchedule([{ asset: 'VOO', quantity: 5 }], { horizon: 'Under a year' })), 'The book goes in at once.')
})

test('the book keeps the schedule: the first tranche is the save (bought), the rest planned; at once → none', () => {
    const b = bookSchedule(planSchedule([{ asset: 'VOO', quantity: 9 }], { horizon: '3–10 years' }))
    assert.deepEqual(b.tranches.map(t => t.state), ['bought', 'planned', 'planned'])
    assert.equal(b.startedAt, null)
    assert.equal(bookSchedule(planSchedule([{ asset: 'VOO', quantity: 9 }], { horizon: 'Under a year' })), null)
})

test('dueTranche: in order, from the day the book went in; rung rings once; a put-off waits its week', () => {
    const start = 1_800_000_000_000
    const s = { startedAt: start, tranches: [{ n: 1, day: 0, state: 'bought' }, { n: 2, day: 30, state: 'planned' }, { n: 3, day: 60, state: 'planned' }] }
    assert.equal(dueTranche({ ...s, startedAt: null }, start + 99 * DAY_MS), null, 'not in position yet')
    assert.equal(dueTranche(s, start + 29 * DAY_MS), null)
    assert.equal(dueTranche(s, start + 30 * DAY_MS).n, 2)
    const rung = { ...s, tranches: [s.tranches[0], { ...s.tranches[1], state: 'rung' }, s.tranches[2]] }
    assert.equal(dueTranche(rung, start + 70 * DAY_MS), null, 'rung: no second ring, and the third waits behind it')
    const put = { ...s, tranches: [s.tranches[0], { ...s.tranches[1], state: 'waiting', waitUntil: start + 37 * DAY_MS }, s.tranches[2]] }
    assert.equal(dueTranche(put, start + 36 * DAY_MS), null)
    assert.equal(dueTranche(put, start + 37 * DAY_MS).n, 2)
    const done = { ...s, tranches: [s.tranches[0], { ...s.tranches[1], state: 'done' }, s.tranches[2]] }
    assert.equal(dueTranche(done, start + 60 * DAY_MS).n, 3)
    const placing = { ...s, tranches: [s.tranches[0], { ...s.tranches[1], state: 'placing' }, s.tranches[2]] }
    assert.equal(dueTranche(placing, start + 70 * DAY_MS), null, 'a Confirm in flight is never rung again — a second card would buy it twice')
})

test('trancheChanges: adds to the live holdings, sized to the tranche\'s count; one not in position is skipped, never opened', () => {
    const { changes, skipped } = trancheChanges({ n: 2, items: [{ asset: 'VOO', quantity: 33 }, { asset: 'IEF', quantity: 3 }, { asset: 'GONE', quantity: 2 }] },
        [{ id: 'i1', asset: 'VOO', status: 'long', quantity: 34 }, { id: 'i2', asset: 'IEF', status: 'long', quantity: 4 }, { id: 'i3', asset: 'GONE', status: 'closed', quantity: 0 }])
    assert.deepEqual(changes.map(c => [c.action, c.itemId]), [['add_to_item', 'i1'], ['add_to_item', 'i2']])
    assert.equal(Math.floor(34 * changes[0].addFraction), 33)
    assert.equal(Math.floor(4 * changes[1].addFraction), 3)
    assert.deepEqual(skipped, ['GONE'])
})

// ── saving the book ───────────────────────────────────────────────────────────

function commitRig({ items = [], moves = null, rebalance = null } = {}) {
    const calls = { save: [], lifecycle: [], record: [], rebalance: [], moves: [] }
    const state = { tranche: moves }
    const commit = makePortfolioCommit({
        ideas: { saveBatchIdeas: async (plan, uid, opts) => { calls.save.push(plan); return { ok: true, ideas: plan.ideas.map((i, k) => ({ id: `n${k}`, asset: i.asset })), failed: [], portfolioId: opts.portfolioId ?? 'p1' } } },
        avoid: async () => [],
        items: async () => items,
        chat: {
            recordBook: async (pid) => { calls.record.push(pid); return { ok: true } },
            setPortfolioLifecycle: async (pid, uid, p) => { calls.lifecycle.push(p) },
            moveTranche: async (pid, uid, n, from, set) => {
                calls.moves.push({ n, from, set })
                if (!state.tranche || !from.includes(state.tranche.state)) return null
                state.tranche = { ...state.tranche, ...set }
                return state.tranche
            },
        },
        rebalance: async (pid, uid, update, o) => { calls.rebalance.push({ update, o }); return rebalance ? rebalance(update) : { ok: true, results: update.changes.map(c => ({ action: c.action, itemId: c.itemId, asset: (items ?? []).find(i => i.id === c.itemId)?.asset ?? null, ok: true })) } },
        invalidate: () => {},
    })
    return { commit, calls, state }
}

test('createBook: each holding is saved at its FIRST tranche, the rest kept on the book — recomputed, never the client\'s counts', async () => {
    const { commit, calls } = commitRig()
    const plan = { ideas: [{ asset: 'VOO', quantity: 90 }, { asset: 'IEF', quantity: 30 }],
        schedule: { by: 'horizon', tranches: [{ n: 1, day: 0, share: 1 / 3, items: [{ asset: 'VOO', quantity: 90 }] }, { n: 2, day: 45, share: 1 / 3, items: [] }, { n: 3, day: 90, share: 1 / 3, items: [] }] } }
    const out = await commit.createBook(plan, 'u1')
    assert.equal(out.ok, true)
    assert.deepEqual(calls.save[0].ideas.map(i => [i.asset, i.quantity]), [['VOO', 30], ['IEF', 10]])
    assert.deepEqual(calls.record, ['p1'], 'the record exists before the schedule is written')
    const kept = calls.lifecycle.at(-1).entrySchedule
    assert.deepEqual(kept.tranches.map(t => [t.n, t.day, t.state]), [[1, 0, 'bought'], [2, 45, 'planned'], [3, 90, 'planned']])
    assert.deepEqual(kept.tranches[1].items, [{ asset: 'VOO', quantity: 30 }, { asset: 'IEF', quantity: 10 }])
    assert.equal(plan.ideas[0].quantity, 90, 'the plan on the table is not changed')
})

test('createBook: a plan with no schedule (or at once) saves whole, and writes no tranches — a re-plan never keeps old ones', async () => {
    const { commit, calls } = commitRig()
    await commit.createBook({ ideas: [{ asset: 'VOO', quantity: 90 }] }, 'u1')
    assert.equal(calls.save[0].ideas[0].quantity, 90)
    assert.equal(calls.lifecycle.at(-1).entrySchedule, null)
})

// ── the card answered ─────────────────────────────────────────────────────────

const T2 = { n: 2, day: 30, state: 'rung', items: [{ asset: 'VOO', quantity: 30 }, { asset: 'IEF', quantity: 10 }] }
const LIVE = [{ id: 'i1', asset: 'VOO', status: 'long', quantity: 30 }, { id: 'i2', asset: 'IEF', status: 'long', quantity: 10 }]

test('Confirm: the tranche is claimed, its entries go in as adds outside a review, and it is done', async () => {
    const { commit, calls, state } = commitRig({ items: LIVE, moves: T2 })
    const r = await commit.tranche('p1', 'u1', { n: 2, action: 'confirm' })
    assert.equal(r.ok, true)
    assert.deepEqual(calls.rebalance[0].update.changes.map(c => c.itemId), ['i1', 'i2'])
    assert.deepEqual(calls.rebalance[0].o, { closeReview: false }, 'a due review stays due')
    assert.equal(state.tranche.state, 'done')
    assert.deepEqual(state.tranche.placed, ['VOO', 'IEF'])
    assert.deepEqual(state.tranche.queued, [])
    const again = await commit.tranche('p1', 'u1', { n: 2, action: 'confirm' })
    assert.equal(again.reason, 'tranche_not_due', 'a second Confirm places nothing')
    assert.equal(calls.rebalance.length, 1)
})

// The rig's rebalance answers as applyRebalance does: results carry the action and itemId, and the asset it names.
test('Confirm while the market is shut: an add queued for the open is recorded as queued, not placed', async () => {
    const { commit, state } = commitRig({ items: LIVE, moves: T2, rebalance: (u) => ({ ok: true, results: [
        { action: 'add_to_item', itemId: 'i1', asset: 'VOO', ok: true },
        { action: 'add_to_item', itemId: 'i2', asset: 'IEF', ok: true, deferred: true, queuedId: 'q1' },
    ] }) })
    await commit.tranche('p1', 'u1', { n: 2, action: 'confirm' })
    assert.equal(state.tranche.state, 'done')
    assert.deepEqual([state.tranche.placed, state.tranche.queued], [['VOO'], ['IEF']])
})

test('Confirm: a change the venue refused is recorded as failed; when nothing went in at all, it goes back to rung', async () => {
    const part = commitRig({ items: LIVE, moves: T2, rebalance: () => ({ ok: true, results: [
        { action: 'add_to_item', itemId: 'i1', asset: 'VOO', ok: true },
        { action: 'add_to_item', itemId: 'i2', asset: 'IEF', ok: false, reason: 'add_too_small' },
    ] }) })
    const r = await part.commit.tranche('p1', 'u1', { n: 2, action: 'confirm' })
    assert.deepEqual([r.ok, r.placed, r.failed], [true, ['VOO'], [{ asset: 'IEF', reason: 'add_too_small' }]])
    assert.deepEqual(part.state.tranche.failed, [{ asset: 'IEF', reason: 'add_too_small' }])

    const none = commitRig({ items: LIVE, moves: T2, rebalance: () => ({ ok: true, results: [{ action: 'add_to_item', itemId: 'i1', asset: 'VOO', ok: false, reason: 'broker_rejected' }] }) })
    const n = await none.commit.tranche('p1', 'u1', { n: 2, action: 'confirm' })
    assert.deepEqual([n.ok, n.reason, none.state.tranche.state], [false, 'nothing_applied', 'rung'])
})

test('Confirm when every holding it names has closed: done, nothing bought, and it says why', async () => {
    const { commit, calls, state } = commitRig({ items: [{ id: 'i1', asset: 'VOO', status: 'closed', quantity: 0 }], moves: T2 })
    const r = await commit.tranche('p1', 'u1', { n: 2, action: 'confirm' })
    assert.deepEqual([r.ok, r.placed, r.skipped], [true, [], ['VOO', 'IEF']])
    assert.equal(calls.rebalance.length, 0)
    assert.equal(state.tranche.state, 'done')
})

test('Confirm that places nothing goes back to rung; Wait puts it off a week; a bad answer is refused', async () => {
    const failed = commitRig({ items: LIVE, moves: T2, rebalance: () => ({ ok: false, reason: 'nothing_applied', results: [] }) })
    const r = await failed.commit.tranche('p1', 'u1', { n: 2, action: 'confirm' })
    assert.equal(r.reason, 'nothing_applied')
    assert.equal(failed.state.tranche.state, 'rung')
    const w = commitRig({ moves: T2 })
    const now = 1_800_000_000_000
    const out = await w.commit.tranche('p1', 'u1', { n: 2, action: 'wait' }, now)
    assert.equal(out.waitUntil, now + WAIT_DAYS * DAY_MS)
    assert.equal(w.state.tranche.state, 'waiting')
    assert.equal((await w.commit.tranche('p1', 'u1', { n: 2, action: 'sell' })).reason, 'invalid_action')
    assert.equal((await w.commit.tranche('p1', 'u1', { n: 1, action: 'confirm' })).reason, 'tranche_not_due', 'the first tranche is the save')
})

// ── Themis rings it ───────────────────────────────────────────────────────────

// The stored tranche lives apart from the book Themis read (`stored`), as in Mongo: the claim moves it only from the
// state named, the way moveTranche's $elemMatch does.
function themis({ schedule, crisis = [], stored = null, cardFails = false }) {
    const rung = [], patches = [], claims = []
    const db = { tranches: structuredClone(stored ?? schedule.tranches) }
    const deps = {
        computeSignals: async () => ({ triggers: [] }),
        notify: async () => {},
        setLifecycle: async (pid, uid, patch) => { patches.push(patch) },
        notifyTranche: async (book, t, o) => { if (cardFails) throw new Error('down'); rung.push({ n: t.n, ...o }) },
        marketCrisis: async () => crisis,
        claimTranche: async (pid, uid, n, from, set) => {
            claims.push({ n, from, set })
            const t = db.tranches.find(x => x.n === n && from.includes(x.state))
            if (!t) return null
            Object.assign(t, set)
            return t
        },
    }
    return { deps, rung, patches, claims, db, book: { portfolioId: 'p1', userId: 'u1', portfolioName: 'Core', reviewCadence: 'monthly', nextReviewAt: Date.now() * 2, entrySchedule: schedule, mandate: { horizon: '10 years or more' } } }
}

test('Themis: the first check in position starts the clock; a due tranche rings once with its own card', async () => {
    const start = 1_800_000_000_000
    const fresh = themis({ schedule: { startedAt: null, tranches: [{ n: 1, day: 0, state: 'bought' }, { n: 2, day: 45, state: 'planned', items: [] }] } })
    await _checkBook(fresh.book, start, fresh.deps)
    assert.equal(fresh.patches[0]['entrySchedule.startedAt'], start)
    assert.equal(fresh.rung.length, 0)

    const due = themis({ schedule: { startedAt: start, tranches: [{ n: 1, day: 0, state: 'bought' }, { n: 2, day: 45, state: 'planned', items: [{ asset: 'VOO', quantity: 3 }] }] } })
    const r = await _checkBook(due.book, start + 45 * DAY_MS, due.deps)
    assert.equal(r.tranche, 2)
    assert.deepEqual(due.rung, [{ n: 2, of: 2, crisis: [] }])
    assert.deepEqual([due.db.tranches[1].state, due.db.tranches[1].paused], ['rung', false])
    assert.deepEqual(due.claims[0].from, ['planned'], 'claimed only from the state it read')
    assert.equal(Object.keys(due.patches[0]).some(k => k.startsWith('entrySchedule.tranches')), false, 'never written by the lifecycle patch')
})

test('Themis: a tranche a Confirm moved since the read is not rung again — the race that bought it twice', async () => {
    const start = 1_800_000_000_000
    // Themis read it `waiting` past its week; the user pressed Confirm on the old card meanwhile (now `placing`).
    const read = [{ n: 1, day: 0, state: 'bought' }, { n: 2, day: 45, state: 'waiting', waitUntil: start + 50 * DAY_MS, items: [] }]
    const h = themis({ schedule: { startedAt: start, tranches: read }, stored: [read[0], { ...read[1], state: 'placing' }] })
    const r = await _checkBook(h.book, start + 51 * DAY_MS, h.deps)
    assert.equal(r.tranche, null)
    assert.equal(h.rung.length, 0, 'no second card')
    assert.equal(h.db.tranches[1].state, 'placing', 'the Confirm in flight is left to finish')
})

test('Themis: a card that could not be sent puts the tranche back, so the next check rings it', async () => {
    const start = 1_800_000_000_000
    const h = themis({ schedule: { startedAt: start, tranches: [{ n: 1, day: 0, state: 'bought' }, { n: 2, day: 45, state: 'planned', items: [] }] }, cardFails: true })
    const r = await _checkBook(h.book, start + 45 * DAY_MS, h.deps)
    assert.equal(r.tranche, null)
    assert.equal(h.db.tranches[1].state, 'planned')
})

test('Themis: a crisis flag on the market for the book\'s window PAUSES the tranche — said first, the user decides', async () => {
    const start = 1_800_000_000_000
    const h = themis({ schedule: { startedAt: start, tranches: [{ n: 1, day: 0, state: 'bought' }, { n: 2, day: 45, state: 'planned', items: [{ asset: 'VOO', quantity: 3 }] }] },
        crisis: [{ code: 'IWM', name: 'US small caps', p: 0.32, line: 'US small caps 32%' }] })
    await _checkBook(h.book, start + 46 * DAY_MS, h.deps)
    assert.equal(h.db.tranches[1].paused, true)
    const words = _trancheContent(h.book, { n: 2, items: [{ asset: 'VOO', quantity: 3 }] }, { of: 3, crisis: h.rung[0].crisis })
    assert.match(words, /^Tranche 2 of 3 for "Core" is due: VOO ×3\. PAUSED — the house flags a possible large fall: US small caps 32%\./)
    assert.equal(_windowOf({ mandate: { horizon: 'Under a year' } }), 'near')
    assert.equal(_windowOf({ mandate: { horizon: '10 years or more' } }), 'far')
})
