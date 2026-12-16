// STEPS 7–8, THE PASS, THE SCORE, THE CALL (docs/design/network-architecture.md §10): a simulation, run by code once on the
// whole network. In each world every open question gets one answer, drawn by its odds (shifted by the answers already drawn
// that influence it, §7); a follow-up is drawn only when what it hangs under was. Then the moves, once:
//   - an entity's move = its own answers + the influences reaching it from its neighbours' answers + each parent's move × the
//     measured ratio (§7a), from the top down;
//   - nothing sent up came from above: an influence always starts at an ANSWER, never at a move, so what goes up is only
//     the sender's own;
//   - one event counts once per entity: when it arrives by several routes only the most direct counts (its own question,
//     then a direct influence, then a parent's move);
//   - each part lands on the day its answer is known, in whole MONTHS from the week (windows.monthOf; Roy, 2026-12-12: the
//     move is on the day, and no division into near and far, no limit on how far ahead). `starts` / `lasts` describe the
//     business effect and do not move the day.
// The score is a TIMELINE: for every month up to the last answer's, the share of worlds where the entity's own value has
// risen by at least a size (small 1, medium 2, large 3) by then, and fallen by at least it — counting every answer known by
// then (Prometheus reads it at his horizons' dates). The call at a reading: the largest size where one side is above 60% and
// 40 points ahead. Read at any date (readingAt).
// NEAR / FAR (Roy, 2026-12-13) — what every user sees, what the gate opens on and what is graded: an entity's story starts
// at its FIRST effect (the earliest month any effect on it can start), not today; NEAR is what acts in its first
// policy().windows.near months (swing), FAR what acts after them, to the windows' end (long term). An effect counts only
// WHILE IT ACTS: from its answer's month plus its `starts`, for its `lasts` (policy().timing; an answer with no timing — asked
// before 2026-12-12 — acts in its own month only). FAR with nothing acting after the near window is null ("not clear").

import { randomUUID } from 'crypto'
import { logger } from '../logger.service.js'
import { KINDS } from './kinds.js'
import { read, save } from './store.js'
import { latestOdds } from './outlook.js'
import { roundsOf } from './entities.js'
import { monthOf, dayAfter, MONTH_DAYS, frozen, stillAhead } from './windows.js'
import { policy } from './policy.js'
import { sigmaOfUnits } from '../sizes.js'

const LOG = '[network.score]'
/** A size's weight in a move, and the sizes a call can have. */
export const SIZE_WEIGHT = Object.freeze({ small: 1, medium: 2, large: 3 })
export const CALL_SIZES = Object.freeze(['small', 'medium', 'large'])
/** When an effect starts, in days after its answer happens. */
export const START_DAYS = Object.freeze({ now: 0, months: 90, next_year: 365 })
export const SAMPLES = 5000
export const SEED = 20261212
/** Events kept on a score, largest first: why it moves. */
export const TOP_EVENTS = 8
/** Routes of a part, most direct first (§10.3). */
const ROUTE = Object.freeze({ own: 0, influence: 1, parent: 2 })

const _io = { read: (...a) => read(...a), save: (...a) => save(...a) }
export function _setIO(io) { Object.assign(_io, io) }

/** A small seeded random generator (mulberry32), moved from the old network's sampler (§13). Pure. */
export function rng(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6D2B79F5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/**
 * The open questions as the score draws them: a follow-up whose question above was ANSWERED with the answer it hangs under
 * is a root now (an outcome whose event happened); one hanging under an answer that did not come is left out. `answered`:
 * the answered questions. Pure.
 */
export function liveQuestions(open, answered) {
    const done = new Map(answered.map(q => [q.id, q.answered?.answer]))
    return open.flatMap(q => !q.after || !done.has(q.after.question) ? [q] : done.get(q.after.question) === q.after.answer ? [{ ...q, after: null }] : [])
}

/**
 * Questions in drawing order: what a follow-up hangs under always before it; a link's source before its target where it can
 * be (`links`: [[from id, to id]]), a loop of links broken at the earliest date. One whose chain never reaches a root (a loop,
 * a missing parent) is left out, so a world always ends. Pure.
 */
export function drawOrder(questions, links = []) {
    const ids = new Set(questions.map(q => q.id)), placed = new Set(), out = []
    const before = new Map(questions.map(q => [q.id, new Set()]))
    for (const [from, to] of links) if (ids.has(from) && ids.has(to) && from !== to) before.get(to).add(from)
    const ready = (q, soft) => (!q.after || placed.has(q.after.question)) && (!soft || [...before.get(q.id)].every(f => placed.has(f)))
    let pending = [...questions].filter(q => !q.after || ids.has(q.after.question)).sort((a, b) => a.by.localeCompare(b.by) || a.id.localeCompare(b.id))
    while (pending.length) {
        const q = pending.find(x => ready(x, true)) ?? pending.find(x => ready(x, false))
        if (!q) break
        out.push(q); placed.add(q.id)
        pending = pending.filter(x => x !== q)
    }
    return out
}

/**
 * WHAT A WORLD IS DRAWN FROM → `{ order, odds, links, byId, marginal }`: the priced questions in drawing order and the links
 * between their answers (each with `m`, the chance its source answer happens at all). The one draw — the score's worlds
 * and Prometheus's priced worlds (prometheus/worlds.js) read it. Pure.
 */
export function drawPlanOf({ questions, odds, influences }) {
    const priced = questions.filter(q => odds.has(q.id))
    const order = drawOrder(priced, influences.filter(i => i.to.question).map(i => [i.from.question, i.to.question])), byId = new Map(order.map(q => [q.id, q]))
    const answerOf = (id, key) => byId.get(id)?.answers.find(a => a.key === key)
    // The chance an answer happens at all: its own odds × the chain it hangs under.
    const marginal = (id, key) => { let p = odds.get(id)?.p[key] ?? 0; for (let q = byId.get(id); q?.after; q = byId.get(q.after.question)) p *= odds.get(q.after.question)?.p[q.after.answer] ?? 0; return p }
    const links = new Map()
    for (const i of influences) {
        if (!i.to.question || !byId.has(i.from.question) || !answerOf(i.from.question, i.from.answer) || !byId.has(i.to.question)) continue
        links.set(i.to.question, [...(links.get(i.to.question) ?? []), { ...i, m: marginal(i.from.question, i.from.answer) }])
    }
    return { order, odds, links, byId, marginal, answerOf }
}

/**
 * Everything a world needs, read once → the plan. `questions`: the open ones; `odds`: latestOdds; `influences`: the live ones;
 * `ratios`: Map(code → [{ with, ratio }]) from its State. Pure.
 */
export function planOf(week, { entities, questions, odds, influences, ratios = new Map(), timing = policy().timing, solved = [] }) {
    const byCode = new Map(entities.map(e => [e.code, e]))
    const { order, links, byId, answerOf } = drawPlanOf({ questions, odds, influences })
    const reach = new Map(), gaps = []
    for (const i of influences) {
        if (!byId.has(i.from.question) || !answerOf(i.from.question, i.from.answer)) continue
        if (i.to.question) continue
        if (byCode.has(i.to.entity)) {
            const m = monthOf(week, byId.get(i.from.question).by)
            reach.set(`${i.from.question}|${i.from.answer}`, [...(reach.get(`${i.from.question}|${i.from.answer}`) ?? []), { code: i.to.entity, v: (i.direction === 'up' ? 1 : -1) * SIZE_WEIGHT[i.size], m, event: i.event, ...actsOf(i, timing) }])
        }
    }
    // A link acts only when its source is drawn first.
    const at = new Map(order.map((q, n) => [q.id, n]))
    for (const [to, ls] of links) for (const l of ls) if (at.get(l.from.question) > at.get(to)) gaps.push(`a link from "${byId.get(l.from.question).text.slice(0, 50)}" comes after its target and does not act`)
    const own = new Map()
    for (const q of order) for (const a of q.answers) {
        if (a.moves === 'none' || a.key === q.as_today) continue
        own.set(`${q.id}|${a.key}`, { code: q.entity, v: (a.moves === 'up' ? 1 : -1) * SIZE_WEIGHT[a.size], m: monthOf(week, q.by), event: q.event, ...actsOf(a, timing) })
    }
    const rounds = roundsOf(entities, byCode)
    const parents = new Map(entities.map(e => [e.code, (ratios.get(e.code) ?? []).filter(r => e.parents.includes(r.with) && Number.isFinite(r.ratio)).map(r => ({ ...r, ratio: passOf(r) }))]))
    const months = Math.max(1, ...[...own.values()].map(o => o.m), ...[...reach.values()].flat().map(r => r.m))
    // Solved answers still acting (solvedParts) do not start its near / far clock: that is its first FUTURE effect.
    return { week, order, odds, links, own, reach, rounds, parents, byId, gaps, months, solved: solved.filter(x => byCode.has(x.code)), first: firstEffects(own, reach, rounds, parents) }
}

/**
 * THE NETWORK'S OWN ANSWERED QUESTIONS STILL ACTING (Roy, 2026-12-16: "questions that are still open or solved but still
 * effect") → `[{ code, event, route, v, s, L }]`: each answer that came, on its entity (route own) and on each entity its
 * influences reached (route influence), counted by its size × the share of its period still ahead (windows.stillAhead, from
 * the answer's day + when it starts, for as long as it lasts). Certain — it happened. Passed down to children like any answer.
 * `answered`: the answered questions; `influences`: theirs, the ones in force when each was answered. An "as today" answer
 * moves nothing, as when open. Pure.
 */
export function solvedParts(week, { answered, influences = [], timing = policy().timing }) {
    const out = []
    const part = (code, event, route, x, on, sign, size) => {
        const L = timing.lasts[x?.lasts], s = timing.starts[x?.starts]
        const a = stillAhead(on, week, { starts: s ?? 0, lasts: L ?? 1 })
        if (a && SIZE_WEIGHT[size]) out.push({ code, event, route, v: Math.round(sign * SIZE_WEIGHT[size] * a.share * 1000) / 1000, s: a.delay, L: a.months })
    }
    for (const q of answered) {
        const on = q.answered?.on, key = q.answered?.answer
        const a = q.answers?.find(x => x.key === key)
        if (!on || on > week || !a) continue
        if (a.moves !== 'none' && key !== q.as_today) part(q.entity, q.event, 'own', a, on, a.moves === 'up' ? 1 : -1, a.size)
        for (const i of influences) if (i.from?.question === q.id && i.from.answer === key && !i.to?.question && i.to?.entity) part(i.to.entity, i.event ?? q.event, 'influence', i, on, i.direction === 'up' ? 1 : -1, i.size)
    }
    return out.filter(x => x.v)
}

/**
 * How much of a parent's move passes to the child IN THE CHILD'S OWN SIZES (Roy, 2026-12-15: "do the correlations"). A size is
 * a share of each entity's own normal move (sizes.js), so a parent's medium becomes, for the child, its medium × the
 * CORRELATION (the ratio × σ parent ÷ σ child) — never the ratio, which is in percent (0.57% for each 1%) and passed about 1.6×
 * too much (the route check: industry ← sector ratio 0.92 against correlation 0.60). The correlation is the sign of the ratio ×
 * √fit (moves.js keeps fit = r²). No fit (a weight, an unmeasured pair): the ratio as it is. Pure.
 */
export function passOf({ ratio, fit }) {
    if (!Number.isFinite(fit) || fit == null) return ratio
    return Math.sign(ratio || 1) * Math.sqrt(Math.max(0, Math.min(1, fit)))
}

/** An answer's or influence's effect timing in months → `{ s, L }` (L Infinity: to the end). No timing: its own month only. Pure. */
export function actsOf(x, timing = policy().timing) {
    const s = timing.starts[x?.starts], L = timing.lasts[x?.lasts]
    return s == null || L == null ? { s: 0, L: 1 } : { s, L }
}

/**
 * Each entity's FIRST effect → Map(code → month): the earliest month any effect on it can start — its own answers, the
 * influences sent to it, and its parents' (top down). Where its near / far clock starts. Pure.
 */
export function firstEffects(own, reach, rounds, parents) {
    const first = new Map()
    const at = (code, m) => { if (!first.has(code) || m < first.get(code)) first.set(code, m) }
    for (const o of own.values()) at(o.code, o.m + o.s)
    for (const r of [...reach.values()].flat()) at(r.code, r.m + r.s)
    for (const round of rounds) for (const e of round) for (const { with: p } of parents.get(e.code) ?? []) if (first.has(p)) at(e.code, first.get(p))
    return first
}

/**
 * The near and far windows of an entity whose first effect is in month `first` → `{ near: [a, b], far: [a, b] }` (months).
 * Far ends at the windows' `end` (NETWORK_FAR_END_MONTHS from the week) — never at a question decided years out, which would
 * put its grading years away — and is one month at least. Pure.
 */
export function windowsOf(first, { near, end } = policy().windows) {
    return { near: [first, first + near - 1], far: [first + near, Math.max(first + near, end)] }
}

/** Does an effect starting in month `start` for `L` months (Infinity: to the end) act in the window [a, b]? Pure. */
export const actsIn = (start, L, [a, b]) => start <= b && start + L - 1 >= a

/** One world's answers → Map(question id → answer key). `rand`: the random stream. Pure but for `rand`. */
export function drawWorld(plan, rand) {
    const drawn = new Map()
    for (const q of plan.order) {
        if (q.after && drawn.get(q.after.question) !== q.after.answer) continue
        const p = { ...plan.odds.get(q.id).p }
        for (const l of plan.links.get(q.id) ?? []) {
            if (!(l.to.answer in p)) continue
            const happened = drawn.get(l.from.question) === l.from.answer
            // `shift`: the change in its chance when the source answer happens; the other way, by as much as keeps, over all
            // worlds, the odds it was given (m: the chance the source answer happens).
            const by = happened ? l.shift : -l.shift * l.m / Math.max(1e-6, 1 - l.m)
            const target = Math.min(0.999, Math.max(0.001, p[l.to.answer] + by))
            const rest = 1 - p[l.to.answer], scale = rest > 0 ? (1 - target) / rest : 0
            for (const k of Object.keys(p)) p[k] = k === l.to.answer ? target : p[k] * scale
        }
        let r = rand(), pick = q.answers.at(-1).key
        for (const a of q.answers) { r -= p[a.key] ?? 0; if (r <= 0) { pick = a.key; break } }
        drawn.set(q.id, pick)
    }
    return drawn
}

/**
 * One world's moves → Map(code → Map(event → [{ m, v }])): each event's parts, each on its month. Own answers and influences
 * first, then each parent's move × its ratio, from the top down. ONE EVENT, ONCE PER ENTITY, along the whole timeline: a part
 * on a less direct route than the event's best is dropped (own, then influence, then parent), so an entity's own answer sent
 * up never comes back down through its parent; parts on one route add up, except through parents, where the larger is kept.
 * Pure.
 */
export function movesOf(plan, drawn) {
    const parts = new Map()   // code → event → { route, items: [{ m, v }] }
    const total = (items) => items.reduce((t, x) => t + x.v, 0)
    const add = (code, event, route, items) => {
        if (!parts.has(code)) parts.set(code, new Map())
        const m = parts.get(code), had = m.get(event)
        if (!had || route < had.route) m.set(event, { route, items })
        else if (route === had.route) m.set(event, route === ROUTE.parent ? (Math.abs(total(items)) > Math.abs(total(had.items)) ? { route, items } : had) : { route, items: [...had.items, ...items] })
    }
    for (const [id, key] of drawn) {
        const o = plan.own.get(`${id}|${key}`)
        if (o) add(o.code, o.event, ROUTE.own, [{ m: o.m, v: o.v, s: o.s ?? 0, L: o.L ?? 1 }])
        for (const r of plan.reach.get(`${id}|${key}`) ?? []) add(r.code, r.event, ROUTE.influence, [{ m: r.m, v: r.v, s: r.s ?? 0, L: r.L ?? 1 }])
    }
    // Answered questions still acting: certain, on their routes, passed down like any answer (solvedParts).
    for (const x of plan.solved ?? []) add(x.code, x.event, ROUTE[x.route], [{ m: 1, v: x.v, s: x.s ?? 0, L: x.L ?? 1 }])
    for (const round of plan.rounds) for (const e of round) for (const { with: p, ratio } of plan.parents.get(e.code) ?? []) {
        for (const [event, items] of parts.get(p) ?? []) add(e.code, event, ROUTE.parent, items.items.map(i => ({ ...i, v: i.v * ratio })))
    }
    return new Map([...parts].map(([code, m]) => [code, new Map([...m].map(([event, x]) => [event, x.items]))]))
}

/**
 * The call from the chances at each size → `{ side: 'up'|'down', size }` or null (flat): the largest size at which one side is
 * above `at` and/or (`rule`) `lead` ahead of the other (policy.js; [Roy], 2026-12-12: "above 60% or above 40 diff"). Pure.
 */
export function callOf(win, lose, { at, lead, rule } = policy().call) {
    const holds = (a, b) => (rule === 'and' ? a > at && a - b > lead : a > at || a - b > lead)
    for (let k = CALL_SIZES.length - 1; k >= 0; k--) {
        if (holds(win[k], lose[k])) return { side: 'up', size: CALL_SIZES[k] }
        if (holds(lose[k], win[k])) return { side: 'down', size: CALL_SIZES[k] }
    }
    return null
}

/**
 * The simulation → Map(code → { months: [{ by, win: [p at small, medium, large], lose: [...], call, expected }], events:
 * [{ event, v }] }), for the entities that make a call: one reading a month, from the week to the last answer's month, each
 * counting every answer known by then. Pure.
 */
export function simulate(plan, { samples = SAMPLES, seed = SEED, entities, windows = policy().windows }) {
    const calls = new Set(entities.filter(e => KINDS[e.kind].calls && KINDS[e.kind].layer !== null).map(e => e.code))
    const M = plan.months, tally = new Map(), rand = rng(seed)
    const span = new Map([...(plan.first ?? new Map())].map(([code, f]) => [code, windowsOf(f, windows)]))
    const blank = () => ({ win: [0, 0, 0], lose: [0, 0, 0], sum: 0, sumS: 0, acts: 0, events: new Map() })
    for (let s = 0; s < samples; s++) {
        for (const [code, events] of movesOf(plan, drawWorld(plan, rand))) {
            if (!calls.has(code)) continue
            if (!tally.has(code)) tally.set(code, { win: Array.from({ length: M }, () => [0, 0, 0]), lose: Array.from({ length: M }, () => [0, 0, 0]), sum: new Array(M).fill(0), sumS: new Array(M).fill(0), events: new Map(), near: blank(), far: blank() })
            const t = tally.get(code), step = new Array(M + 1).fill(0), stepS = new Array(M + 1).fill(0)
            // The expected move in σ adds each part's own (sizes.sigmaOfUnits: one event's size on its measured span), never the sum's.
            for (const [event, items] of events) for (const { m, v } of items) { step[m] += v; stepS[m] += sigmaOfUnits(v); t.events.set(event, (t.events.get(event) ?? 0) + v) }
            // Near / far: what acts in each window of its story (from its first effect).
            const w = span.get(code)
            if (w) for (const key of ['near', 'far']) {
                let v = 0, acts = false
                const x = t[key]
                // What moves it IN THIS WINDOW (Roy, 2026-12-14, SPCX: near and far warnings named the same questions).
                for (const [event, items] of events) for (const i of items) if (actsIn(i.m + (i.s ?? 0), i.L ?? 1, w[key])) { v += i.v; x.sumS += sigmaOfUnits(i.v); acts = true; x.events.set(event, (x.events.get(event) ?? 0) + i.v) }
                if (acts) x.acts++
                x.sum += v
                for (let k = 0; k < CALL_SIZES.length; k++) { if (v >= k + 1 - 1e-9) x.win[k]++; else if (v <= -(k + 1) + 1e-9) x.lose[k]++ }
            }
            let v = 0, vs = 0
            for (let m = 1; m <= M; m++) {
                v += step[m]; vs += stepS[m]; t.sum[m - 1] += v; t.sumS[m - 1] += vs
                for (let k = 0; k < CALL_SIZES.length; k++) { if (v >= k + 1 - 1e-9) t.win[m - 1][k]++; else if (v <= -(k + 1) + 1e-9) t.lose[m - 1][k]++ }
            }
        }
    }
    const share = (xs) => xs.map(x => Math.round(x / samples * 1000) / 1000)
    const day = (m) => dayAfter(plan.week, Math.round((m - 1) * MONTH_DAYS))
    // A window nothing acts in, in any world: null ("not clear").
    const windowOf = (t, code, key) => {
        const w = span.get(code), x = t[key]
        if (!w || !x.acts) return null
        const win = share(x.win), lose = share(x.lose)
        return { from: day(w[key][0]), to: day(w[key][1] + 1), win, lose, call: callOf(win, lose), expected: Math.round(x.sum / samples * 1000) / 1000,
            expected_sigma: Math.round(x.sumS / samples * 1000) / 1000,
            events: eventsOf(x.events, samples) }
    }
    return new Map([...tally].map(([code, t]) => [code, {
        near: windowOf(t, code, 'near'), far: windowOf(t, code, 'far'),
        months: t.win.map((w, i) => {
            const win = share(w), lose = share(t.lose[i])
            return { by: dayAfter(plan.week, Math.round((i + 1) * MONTH_DAYS)), win, lose, call: callOf(win, lose), expected: Math.round(t.sum[i] / samples * 1000) / 1000,
                expected_sigma: Math.round(t.sumS[i] / samples * 1000) / 1000 }
        }),
        events: eventsOf(t.events, samples),
    }]))
}

/** A tally's events → `[{ event, v }]` (v: its mean push a world), the strongest TOP_EVENTS. Pure. */
const eventsOf = (m, samples) => [...m].map(([event, v]) => ({ event, v: Math.round(v / samples * 1000) / 1000 })).filter(x => x.v !== 0)
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, TOP_EVENTS)

/**
 * A score read at a date → its reading (`{ by, win, lose, call, expected }`): the month the date falls in, or the last month
 * when the date is past it (nothing more is decided after). `week`: the score's week. Pure.
 */
export function readingAt(scored, week, date) {
    const months = scored?.months ?? []
    return months.length ? months[Math.min(months.length, monthOf(week, date)) - 1] : null
}

/** The week's records as the score reads them, with `extra` (`{ questions, odds, influences }`, not saved) added. */
async function gather(week, extra = {}) {
    const entities = await _io.read('entity', { active_until: null })
    const states = new Map((await _io.read('state', { week })).map(s => [s.entity, s]))
    const answered = await _io.read('question', { status: 'answered' })
    const questions = liveQuestions([...(await _io.read('question', { status: 'open' })), ...(extra.questions ?? [])].filter(q => q.asked_week <= week), answered)
    const odds = latestOdds([...(await _io.read('odds', {})), ...(extra.odds ?? [])], week)
    const influences = [...(await _io.read('influence', { ended: null })), ...(extra.influences ?? [])].filter(i => i.week <= week)
    const ratios = new Map([...states].map(([c, s]) => [c, s.parent_moves ?? []]))
    const solved = solvedParts(week, { answered, influences: await answeredInfluences(answered) })
    return { entities, states, questions, plan: planOf(week, { entities, questions, odds, influences, ratios, solved }) }
}

/**
 * The influences of the answered questions that were in force when each was answered → the latest of each: one still live, or
 * one ended on or after a week before its answer (a mapping ends them when their question closes); one ended earlier (mapped
 * away while it was open) is left out. Never throws (a failed read: none).
 */
async function answeredInfluences(answered) {
    try {
        const on = new Map(answered.filter(q => q.answered?.on).map(q => [q.id, q.answered.on]))
        if (!on.size) return []
        const last = new Map()
        for (const i of await _io.read('influence', { 'from.question': { $in: [...on.keys()] } })) {
            const since = dayAfter(on.get(i.from.question), -7)
            if (i.ended && i.ended < since) continue
            if (!last.has(i.id) || String(i.week) > String(last.get(i.id).week)) last.set(i.id, i)
        }
        return [...last.values()]
    } catch (err) {
        logger.warn(LOG, 'the answered questions\' influences were not read (their answers count on their own entities only)', err.message)
        return []
    }
}

/**
 * What the week's score WOULD be with `extra` records added (a user's question before it is confirmed) → Map(code → score).
 * Nothing is saved. The same seed as the week's own score, so what differs is the records.
 */
export async function previewScores(week, extra = {}, { samples = SAMPLES, seed = SEED } = {}) {
    const { entities, plan } = await gather(week, extra)
    return simulate(plan, { samples, seed, entities })
}

/**
 * The week scored → `{ scored, called, saved, unsaved, gaps, run }`: the simulation over every open question with odds and
 * every live influence; each score saved on its entity's State (`scored`). A step before this one that rewrites a State (asking, mapping)
 * clears its score: what it changed makes the old score stale until this step writes it again. An entity with no State this week is scored but
 * not saved (`unsaved`). `apply: false` writes nothing.
 */
export async function scoreWeek(week, { apply = true, final = false, samples = SAMPLES, seed = SEED, why = 'the week\'s score' } = {}) {
    const { entities, states, questions, plan } = await gather(week)
    const scores = simulate(plan, { samples, seed, entities })
    const run = `run_${randomUUID()}`, docs = [], unsaved = []
    const kept = []
    for (const [code, s] of scores) {
        if (!states.has(code)) { unsaved.push(code); continue }
        // A frozen week's FINAL score is written once (grade.js): a State with one keeps it. The gate's score in the middle of
        // a run (week.js) is not final, so the end of the run writes over it.
        if (frozen(week) && states.get(code).scored?.final) { kept.push(code); continue }
        docs.push({ ...states.get(code), scored: { ...s, samples, seed, run, final } })
    }
    if (apply && docs.length) await _io.save('state', docs, { why, run, model: null })
    const called = [...scores.values()].filter(s => s.near?.call || s.far?.call).length
    logger.info(LOG, 'the week scored', { scored: scores.size, called, questions: plan.order.length, unpriced: questions.length - plan.order.length })
    return { scored: scores.size, called, saved: apply ? docs.length : 0, kept, unsaved, unpriced: questions.length - plan.order.length, gaps: [...new Set(plan.gaps)], run }
}
