// ENTRY IN TRANCHES (atlas-on-network.md §7 6d, §10 step 7; Roy 2026-12-02).
//
// A book goes in over time, not at once: a schedule of tranches, set by CODE from the mandate's horizon (Atlas may
// replace it and say why; the user confirms it with the plan). Every holding takes its share of every tranche
// (proportional — Roy: per-name timing later). The FIRST tranche is the book as saved: each holding's quantity is its
// first share. A LATER tranche, when its day comes, rings Themis's doorbell as its own card (M5); the USER confirms its
// entries, and they go in through the review's add step (applyRebalance → add_to_item: the market gate, the industry
// cap, a Fill card on manual) — one entry mechanism, every workspace. A crisis flag on the market for the book's
// window pauses the tranche: the card says so and asks.
//
// The schedule lives on the BOOK's record (the portfolio chat state, beside Themis's clock), not on each holding: a
// tranche is one decision across the book. Its days count from the first time Themis sees the book in position.
//
// Pure, except nothing: every function here is a calculation; the reads and writes are the callers'.

import { normalizeHorizon } from './bookSplit.service.js'

export const DAY_MS = 24 * 60 * 60 * 1000

/** The default schedule per horizon (Roy, 2026-12-02: "Graded"). `day` counts from the book going in. */
export const TRANCHE_PLANS = Object.freeze({
    under_1y:   [{ day: 0, share: 1 }],
    '1_3y':     [{ day: 0, share: 1 / 2 }, { day: 30, share: 1 / 2 }],
    '3_10y':    [{ day: 0, share: 1 / 3 }, { day: 30, share: 1 / 3 }, { day: 60, share: 1 / 3 }],
    '10y_plus': [{ day: 0, share: 1 / 3 }, { day: 45, share: 1 / 3 }, { day: 90, share: 1 / 3 }],
})
/** Atlas's own schedule is bounded: at most this many tranches, the last no later than this. */
export const MAX_TRANCHES = 4
export const MAX_DAY = 180
/** A tranche the user put off ("Wait") rings again this many days later. */
export const WAIT_DAYS = 7

/** The default tranches for a mandate's horizon (any phrasing normalizeHorizon reads); an unread horizon → at once. */
export function defaultTranches(horizon) {
    const key = normalizeHorizon(horizon)
    return (TRANCHE_PLANS[key] ?? TRANCHE_PLANS.under_1y).map(t => ({ ...t }))
}

/**
 * Atlas's own schedule (`plan.schedule = { tranches: [{ day, share }], why }`) when it is well formed, else null:
 * 1..MAX_TRANCHES tranches, the first on day 0, days rising and ≤ MAX_DAY, shares > 0 summing to 1 (±1%). Pure.
 */
export function ownTranches(schedule) {
    const t = Array.isArray(schedule?.tranches) ? schedule.tranches : null
    if (!t || !t.length || t.length > MAX_TRANCHES) return null
    const rows = t.map(x => ({ day: Number(x?.day), share: Number(x?.share) }))
    if (rows.some(r => !Number.isFinite(r.day) || !Number.isFinite(r.share) || r.share <= 0 || r.day < 0 || r.day > MAX_DAY)) return null
    if (rows[0].day !== 0) return null
    if (rows.some((r, k) => k > 0 && r.day <= rows[k - 1].day)) return null
    const sum = rows.reduce((s, r) => s + r.share, 0)
    if (Math.abs(sum - 1) > 0.01) return null
    return rows.map(r => ({ day: Math.round(r.day), share: r.share / sum }))
}

/**
 * The plan's schedule: Atlas's when well formed, else the horizon's default — and each holding's share count per
 * tranche. A later tranche takes floor(total × share); the FIRST takes the rest, so the book's total is exact and a
 * holding too small to split goes in whole at once. `{ tranches: [{ n, day, share, items:[{asset, quantity}] }], by,
 * why }` — `by`: 'atlas' | 'horizon'. Ideas without a quantity are left out (nothing to split). Pure.
 */
export function planSchedule(ideas = [], { horizon = null, schedule = null } = {}) {
    const own = ownTranches(schedule)
    const base = own ?? defaultTranches(horizon)
    const sized = (ideas ?? []).filter(i => i?.asset && Number(i.quantity) > 0)
    const tranches = base.map((t, k) => ({ n: k + 1, day: t.day, share: Number(t.share.toFixed(4)), items: [] }))
    for (const idea of sized) {
        const total = Math.floor(Number(idea.quantity))
        const later = base.slice(1).map(t => Math.floor(total * t.share))
        const first = total - later.reduce((s, q) => s + q, 0)
        tranches[0].items.push({ asset: idea.asset, quantity: first })
        later.forEach((q, k) => { if (q > 0) tranches[k + 1].items.push({ asset: idea.asset, quantity: q }) })
    }
    return {
        tranches: tranches.filter((t, k) => k === 0 || t.items.length),
        by: own ? 'atlas' : 'horizon',
        why: own && typeof schedule?.why === 'string' ? schedule.why.slice(0, 300) : null,
    }
}

/** One line for the plan's notes (and the summary): how the book goes in. Pure. */
export function scheduleLine(s) {
    const t = s?.tranches ?? []
    if (t.length <= 1) return 'The book goes in at once.'
    const parts = t.map(x => (x.day === 0 ? `${Math.round(x.share * 100)}% now` : `${Math.round(x.share * 100)}% on day ${x.day}`))
    return `The book goes in over ${t.length} tranches: ${parts.join(', ')} — each later one waits for your confirm${s.by === 'atlas' && s.why ? ` (Atlas: ${s.why})` : ''}.`
}

/**
 * The schedule as the BOOK keeps it (at save): the first tranche is the save itself (`bought`), the rest `planned`.
 * States (`state`, not an entity status): planned → rung (the card is out) → done | waiting (put off; rings again after `waitUntil`). Pure.
 */
export function bookSchedule(s) {
    const t = s?.tranches ?? []
    if (t.length <= 1) return null
    return {
        by: s.by ?? 'horizon', why: s.why ?? null, startedAt: null,
        tranches: t.map(x => ({ n: x.n, day: x.day, share: x.share, items: x.items, state: x.n === 1 ? 'bought' : 'planned' })),
    }
}

/**
 * The tranche to ring now, or null: the FIRST not yet done, provided it is the next in line (an earlier one rung or
 * waiting holds the rest — tranches go in order), its day has come since the book went in, and a put-off has run out.
 * Only a tranche `planned`, or `waiting` past its put-off, can ring: one rung waits on its card, and one `placing` is a
 * Confirm in flight (ringing it again would let a second Confirm buy it twice). Pure.
 */
export const RINGABLE = ['planned', 'waiting']
export function dueTranche(schedule, now = Date.now()) {
    if (!schedule?.startedAt || !Array.isArray(schedule.tranches)) return null
    const next = schedule.tranches.find(t => t.state !== 'bought' && t.state !== 'done')
    if (!next) return null
    if (!RINGABLE.includes(next.state)) return null
    if (now < schedule.startedAt + next.day * DAY_MS) return null
    if (next.state === 'waiting' && now < (next.waitUntil ?? 0)) return null
    return next
}

/**
 * A tranche's entries → the review's add changes against the book's live holdings. `addFraction` is the tranche's
 * share count over what the holding holds now (a hair over, so the floor on the other side lands on the count). A
 * holding not in position (never filled, closed) is SKIPPED and named — the tranche never opens a new one. Pure.
 */
export function trancheChanges(tranche, items = []) {
    const live = new Map()
    for (const i of items) {
        if (!['long', 'short'].includes(i?.status)) continue
        const sym = String(i.asset ?? '').toUpperCase()
        if (sym && !live.has(sym)) live.set(sym, i)
    }
    const changes = [], skipped = []
    for (const e of tranche?.items ?? []) {
        const held = live.get(String(e.asset).toUpperCase())
        const now = Number(held?.quantity)
        if (!held || !(now > 0)) { skipped.push(e.asset); continue }
        changes.push({ action: 'add_to_item', itemId: held.id, addFraction: (e.quantity / now) * (1 + 1e-9), asset: e.asset, rationale: `tranche ${tranche.n}` })
    }
    return { changes, skipped }
}
