// THE HOUSE'S SETUP → THE USER'S (docs/design/mentor-house-setups.md §3; Roy, 2026-12-13: "mentor stop building setups").
// Proteus's plan for one horizon — or the combined plan — becomes the `setup` payload Talos monitors (setup.schema.js,
// docs/desks/mentor-talos.md), the same plan he is paper-tracked and graded on (proteus/track.js):
//
//   limit            → an entry leg at its price, resting (a limit setup: no conditions of its own)
//   break            → an entry TRIGGER "a daily / weekly close above X" read on that close, `about` X (at market)
//   now              → an entry trigger "enter at market now", `about` the house's price
//   when             → a primary condition: not before a date (live — a date stays past), or after a close past a
//                      level (latching, its level the scenario's `arm_close`)
//   stop, targets    → legs at their prices, resting at the broker (his tracker: a session trading through them)
//   ran before a fill→ the validity range's away edge at the first target, `on_away: pass` (his `died: ran`);
//                      the stop its lower edge (a long), `on_break: close`
//   valid_until, time_exit → the same fields. The trade's event exit is NOT a condition Talos judges: it is a house
//                      question; when it lands, Prometheus re-models, Proteus redraws, and the user's setup hears of
//                      it through its `house` link (mentor-house-setups.md §3)
//   alternatives     → scenarios (the first to fill takes the trade); the user confirms none (Roy, 2026-12-13)
//   the combined plan → one setup a part (its own stop, target and time exit), linked by `group`, equal risk
//
// No size here: the user's answer is laid on by mentorSummary.sizePlan (splitSize for a combined plan's parts).
// Pure.

import { normalizeSetup, setupReadiness } from './setup.schema.js'
import { COMBINED_KEY } from './proteus/combine.js'
import { sizePlan } from './mentorSummary.util.js'

/** Proteus's scales → the setup's horizon. */
export const HORIZON_OF = Object.freeze({ short: 'short term swing', swing: 'swing', long: 'long term', year: 'long term' })

const chartOf = (c) => (c === 'week' ? 'week' : 'day')
const word = (c) => (c === 'week' ? 'weekly' : 'daily')

function entryLeg(s, side) {
    const e = s.entry
    if (e.kind === 'limit') return { price: e.price }
    if (e.kind === 'break') {
        const chart = chartOf(e.chart ?? s.stop?.chart)
        return { trigger: `a ${word(chart)} close ${side === 'short' ? 'below' : 'above'} ${e.price}`, timeframe: chart, about: e.price }
    }
    return { trigger: 'enter at market now (the house plan enters at once)', timeframe: 'day', about: e.price }
}

function whenCondition(w, id) {
    if (!w || w.kind === 'now') return null
    if (w.kind === 'date') return { id, text: `not before the ${w.on} session${w.why ? ` (${w.why})` : ''}`, weight: 'primary', mode: 'measured', persistence: 'live' }
    if (w.kind === 'close') return { id, text: `only after a ${word(w.chart)} close ${w.dir === 'under' ? 'below' : 'above'} ${w.level}${w.why ? ` (${w.why})` : ''}`, weight: 'primary', mode: 'measured', persistence: 'latching' }
    return null
}

function scenarioOf(s, side, i) {
    const t = s.targets?.[0]?.price
    const leg = entryLeg(s, side)
    // A trigger entry is judged as a condition too (a conditional setup must carry one).
    const conds = [whenCondition(s.when, `w${i + 1}`), leg.trigger ? { id: `t${i + 1}`, text: leg.trigger, weight: 'primary', mode: 'measured', persistence: 'live' } : null].filter(Boolean)
    const stop = s.stop.price
    return {
        id: s.id ?? `s${i + 1}`, name: s.label ?? null,
        entry_legs: [leg],
        stop_legs: [{ price: stop, anchor: 'structure' }],
        target_legs: (s.targets ?? []).map(x => ({ price: x.price })),
        conditions: conds,
        // His tracker: a session through the stop kills it; through the target before a fill, it ran (his `died: ran`).
        // A wait on a close past a level: its level, and the floor that sends it back before then — his stop.
        ...(s.when?.kind === 'close' && Number.isFinite(s.when.level) ? { arm_close: s.when.level, arm_floor: stop } : {}),
        validity: side === 'short'
            ? { upper: stop, lower: Number.isFinite(t) ? t : null, approach: Number.isFinite(t) ? t : null, timeframe: 'day', on_break: 'close', on_away: 'pass' }
            : { lower: stop, upper: Number.isFinite(t) ? t : null, approach: Number.isFinite(t) ? t : null, timeframe: 'day', on_break: 'close', on_away: 'pass' },
        valid_until: s.valid_until ?? null,
    }
}

function setupOf(doc, h, scenarios, { time_exit, valid_until }) {
    const allLimit = scenarios.every(s => s.entry.kind === 'limit' && (!s.when || s.when.kind === 'now'))
    const raw = {
        asset: doc.symbol, asset_class: 'stocks', direction: h.side, type: HORIZON_OF[h.scale] ?? 'swing',
        trade_mode: 'thesis', timeframe: 'day',
        thesis: h.why ?? '',
        conditions: [],
        scenarios: scenarios.map((s, i) => scenarioOf(s, h.side, i)),
        entry_mode: allLimit ? 'limit' : 'conditional',
        time_exit: time_exit ? `${time_exit}T20:00:00Z` : null,
        valid_until: valid_until ? `${valid_until}T20:00:00Z` : null,
    }
    const setup = normalizeSetup(raw)
    return { ...setup, house: { setup_id: doc.id, trade_id: doc.trade_id, horizon: h.key, made_at: doc.made_at } }
}

/**
 * A house setup doc + the plan the user pressed (`horizon` key, or COMBINED_KEY) → `{ ok: true, setups: [...], group }` —
 * the normalized setups to size and confirm (one; or one a part of the combined plan, `group` linking them) — or
 * `{ ok: false, reason }`.
 */
export function toUserSetups(doc, which) {
    if (!doc?.symbol) return { ok: false, reason: 'no house setup' }
    if (which === COMBINED_KEY) {
        const c = doc.combined
        if (!c?.scenarios?.length) return { ok: false, reason: doc.conflict ? 'the horizons face both ways: no combined plan' : 'no combined plan on this name' }
        const byKey = new Map((doc.horizons ?? []).map(h => [h.key, h]))
        const group = { id: `${doc.id}|${COMBINED_KEY}`, parts: c.scenarios.length }
        const setups = c.scenarios.map(p => {
            const h = byKey.get(p.from) ?? { key: p.from, side: c.side, scale: 'swing' }
            const s = setupOf(doc, h, [p], { time_exit: p.time_exit, valid_until: p.valid_until })
            return { ...s, group: { ...group, part: p.from } }
        })
        return { ok: true, setups, group }
    }
    const h = (doc.horizons ?? []).find(x => x.key === which)
    if (!h) return { ok: false, reason: `no horizon ${which} on this setup` }
    if (!h.setup || !h.scenarios?.length) return { ok: false, reason: h.why ? `no setup on this horizon: ${h.why}` : 'no setup on this horizon' }
    return { ok: true, setups: [setupOf(doc, h, h.scenarios, { time_exit: h.time_exit ?? h.ends_on, valid_until: h.scenarios.map(s => s.valid_until).filter(Boolean).sort().at(-1) })], group: null }
}

/** The user's size for one part of `n` (a combined plan: equal risk — the same share of a risk or a size; shares split down). */
export function splitSize(sizing, n) {
    if (!sizing || !(n > 1)) return sizing
    const v = Number(sizing.value)
    if (!Number.isFinite(v)) return sizing
    return { ...sizing, value: sizing.unit === 'shares' ? Math.floor(v / n) : Math.round((v / n) * 100) / 100 }
}

const _io = {
    setups: async (sym) => (await import('./proteus/store.js')).liveSetups(sym),
    ask: async (a) => (await import('./proteus/store.js')).askSetup(a),
    run: (sym, o) => import('./proteus/run.js').then(m => m.runSetups(sym, o)),
    trade: async (sym) => (await import('./prometheus/store.js')).liveTrade(sym),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

/**
 * THE COMPANY PAGE'S "BUILD WITH MENTOR" (flow A): the name's live house setup — only on its LIVE trade, as the page
 * shows it (proteus/view.js) — and the plan pressed, converted; sized when `sizing` is given (a combined plan's parts each
 * an equal share) → `{ ok, setups, group, readiness: [...], problems }` or `{ ok: false, reason }`. Reads only; the server
 * rebuilds this on the confirm, so a client never hands in levels.
 */
export async function houseSetupsFor(symbol, plan, { sizing = null, balance = null, hasAccount = false } = {}) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym || !plan) return { ok: false, reason: 'a name and a plan' }
    const [doc, trade] = await Promise.all([_io.setups(sym), _io.trade(sym)])
    if (!doc || !trade || doc.trade_id !== trade.id) return { ok: false, reason: 'no house setup on this name now' }
    const r = toUserSetups(doc, plan)
    if (!r.ok) return r
    const n = r.setups.length, problems = []
    const setups = r.setups.map(s => {
        if (!sizing) return s
        const sized = sizePlan(s, splitSize(sizing, n), { balance })
        problems.push(...sized.problems)
        return { ...s, scenarios: sized.plan.scenarios }
    })
    const readiness = setups.map(s => setupReadiness(normalizeSetup(s), hasAccount))
    return { ok: true, setups, group: r.group, readiness, problems }
}

/**
 * FLOW C: a user asks for a horizon of the live trade on a side the house does not take (a HOLD, or against a SELL /
 * BUY) → the ask kept (store.askSetup, lapsing with the horizon) and Proteus's run started in the background (its
 * failure logged by his run) → `{ ok, status: 'building' }` or `{ ok: false, reason }`. A horizon the house already draws
 * on that side needs no ask.
 */
export async function askHouseSetup({ symbol, horizon, side, user_id = null }) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym || !horizon || !['long', 'short'].includes(side)) return { ok: false, reason: 'a name, a horizon and a side (long or short)' }
    const trade = await _io.trade(sym)
    const h = (trade?.horizons ?? []).find(x => x.key === horizon)
    if (!h) return { ok: false, reason: 'no such horizon on the house\'s trade now' }
    const today = new Date().toISOString().slice(0, 10)
    if (h.ends_on && h.ends_on <= today) return { ok: false, reason: 'that horizon has ended' }
    if ((h.verdict === 'buy' && side === 'long') || (h.verdict === 'sell' && side === 'short')) {
        const doc = await _io.setups(sym)
        if (doc?.trade_id === trade.id && (doc.horizons ?? []).some(x => x.key === horizon)) return { ok: false, reason: 'the house already draws that horizon on that side' }
    }
    const saved = await _io.ask({ symbol: sym, key: horizon, side, user_id, ends_on: h.ends_on ?? null })
    if (!saved.ok) return saved
    Promise.resolve(_io.run(sym, { trigger: { kind: 'asked', detail: `a user asked for ${horizon} on the ${side} side (the house: ${String(h.verdict).toUpperCase()})` } })).catch(() => {})
    return { ok: true, status: 'building' }
}
