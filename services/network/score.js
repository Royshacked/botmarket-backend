// STEPS 7–8, THE PASS, THE SCORE, THE CALL (docs/design/network-architecture.md §10): a simulation, run by code once on the
// whole network. In each world every open question gets one answer, drawn by its odds (shifted by the answers already drawn
// that influence it, §7); a follow-up is drawn only when what it hangs under was. Then the moves, once:
//   - an entity's move = its own answers + the influences reaching it from its neighbours' answers + each parent's move × the
//     measured ratio (§7a), from the top down;
//   - nothing sent up came from above: an influence always starts at an ANSWER, never at a move, so what goes up is only
//     the sender's own;
//   - one event counts once per entity: when it arrives by several routes only the most direct counts (its own question,
//     then a direct influence, then a parent's move);
//   - each part counts in the window its effect STARTS in (near: within 183 days; far: 184–730), from its answer's day and
//     its `starts`.
// The win, in each window: the share of worlds where the entity's own value rises by at least a size (small 1, medium 2,
// large 3) and falls by at least it. The call: the largest size where one side is above 60% and 40 points ahead.

import { randomUUID } from 'crypto'
import { logger } from '../logger.service.js'
import { KINDS } from './kinds.js'
import { read, save } from './store.js'
import { latestOdds } from './outlook.js'
import { roundsOf } from './entities.js'
import { windowOf, dayAfter } from './windows.js'

const LOG = '[network.score]'
/** A size's weight in a move, and the sizes a call can have. */
export const SIZE_WEIGHT = Object.freeze({ small: 1, medium: 2, large: 3 })
export const CALL_SIZES = Object.freeze(['small', 'medium', 'large'])
/** When an effect starts, in days after its answer happens. */
export const START_DAYS = Object.freeze({ now: 0, months: 90, next_year: 365 })
/** The call: one side above this share… */
export const CALL_AT = 0.6
/** …and this far ahead of the other. */
export const CALL_LEAD = 0.4
export const SAMPLES = 5000
export const SEED = 20261212
/** Events kept on a score, largest first: why it moves. */
export const TOP_EVENTS = 8
const WINDOWS = ['near', 'far']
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
 * The window an effect counts in: from its answer's day and when it starts → 'near' | 'far' | null. A question past its day
 * and still open (the figure not read yet, the checks not agreed) is answered from the day after the week. Pure.
 */
export const effectWindow = (week, day, starts) => windowOf(week, dayAfter(day > week ? day : dayAfter(week, 1), START_DAYS[starts] ?? 0))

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
 * Everything a world needs, read once → the plan. `questions`: the open ones; `odds`: latestOdds; `influences`: the live ones;
 * `ratios`: Map(code → [{ with, ratio }]) from its State. Pure.
 */
export function planOf(week, { entities, questions, odds, influences, ratios = new Map() }) {
    const byCode = new Map(entities.map(e => [e.code, e]))
    const priced = questions.filter(q => odds.has(q.id))
    const order = drawOrder(priced, influences.filter(i => i.to.question).map(i => [i.from.question, i.to.question])), byId = new Map(order.map(q => [q.id, q]))
    const answerOf = (id, key) => byId.get(id)?.answers.find(a => a.key === key)
    // The chance an answer happens at all: its own odds × the chain it hangs under.
    const marginal = (id, key) => { let p = odds.get(id)?.p[key] ?? 0; for (let q = byId.get(id); q?.after; q = byId.get(q.after.question)) p *= odds.get(q.after.question)?.p[q.after.answer] ?? 0; return p }
    const links = new Map(), reach = new Map(), gaps = []
    for (const i of influences) {
        if (!byId.has(i.from.question) || !answerOf(i.from.question, i.from.answer)) continue
        if (i.to.question) {
            if (!byId.has(i.to.question)) continue
            const l = { ...i, m: marginal(i.from.question, i.from.answer) }
            links.set(i.to.question, [...(links.get(i.to.question) ?? []), l])
        } else if (byCode.has(i.to.entity)) {
            const w = effectWindow(week, byId.get(i.from.question).by, i.starts)
            if (w) reach.set(`${i.from.question}|${i.from.answer}`, [...(reach.get(`${i.from.question}|${i.from.answer}`) ?? []), { code: i.to.entity, v: (i.direction === 'up' ? 1 : -1) * SIZE_WEIGHT[i.size], w, event: i.event }])
        }
    }
    // A link acts only when its source is drawn first.
    const at = new Map(order.map((q, n) => [q.id, n]))
    for (const [to, ls] of links) for (const l of ls) if (at.get(l.from.question) > at.get(to)) gaps.push(`a link from "${byId.get(l.from.question).text.slice(0, 50)}" comes after its target and does not act`)
    const own = new Map()
    for (const q of order) for (const a of q.answers) {
        if (a.moves === 'none' || a.key === q.as_today) continue
        const w = effectWindow(week, q.by, a.starts)
        if (w) own.set(`${q.id}|${a.key}`, { code: q.entity, v: (a.moves === 'up' ? 1 : -1) * SIZE_WEIGHT[a.size], w, event: q.event })
    }
    const rounds = roundsOf(entities, byCode)
    const parents = new Map(entities.map(e => [e.code, (ratios.get(e.code) ?? []).filter(r => e.parents.includes(r.with) && Number.isFinite(r.ratio))]))
    return { week, order, odds, links, own, reach, rounds, parents, byId, gaps }
}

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
 * One world's moves → Map(code → { near: Map(event → v), far: Map(event → v) }). Own answers and influences first, then each
 * parent's move × its ratio, from the top down; one event per entity by its most direct route. Pure.
 */
export function movesOf(plan, drawn) {
    const parts = new Map()   // code → window → event → { route, v }
    const add = (code, w, event, route, v) => {
        if (!parts.has(code)) parts.set(code, { near: new Map(), far: new Map() })
        const m = parts.get(code)[w], had = m.get(event)
        if (!had || route < had.route) m.set(event, { route, v })
        else if (route === had.route) m.set(event, { route, v: route === ROUTE.parent ? (Math.abs(v) > Math.abs(had.v) ? v : had.v) : had.v + v })
    }
    // ONE EVENT, ONCE PER ENTITY, in both windows: a part on a less direct route than the event's best one is dropped, so an
    // entity's own answer sent up in one window never comes back down through its parent in the other.
    const final = (code) => {
        const m = parts.get(code)
        if (!m) return null
        const best = new Map()
        for (const w of WINDOWS) for (const [event, x] of m[w]) best.set(event, Math.min(best.get(event) ?? Infinity, x.route))
        for (const w of WINDOWS) for (const [event, x] of m[w]) if (x.route > best.get(event)) m[w].delete(event)
        return m
    }
    for (const [id, key] of drawn) {
        const o = plan.own.get(`${id}|${key}`)
        if (o) add(o.code, o.w, o.event, ROUTE.own, o.v)
        for (const r of plan.reach.get(`${id}|${key}`) ?? []) add(r.code, r.w, r.event, ROUTE.influence, r.v)
    }
    for (const round of plan.rounds) for (const e of round) for (const { with: p, ratio } of plan.parents.get(e.code) ?? []) {
        const up = final(p)
        if (up) for (const w of WINDOWS) for (const [event, x] of up[w]) add(e.code, w, event, ROUTE.parent, x.v * ratio)
    }
    for (const code of parts.keys()) final(code)
    return new Map([...parts].map(([code, m]) => [code, { near: new Map([...m.near].map(([k, x]) => [k, x.v])), far: new Map([...m.far].map(([k, x]) => [k, x.v])) }]))
}

/** The call from the chances at each size → `{ side: 'up'|'down', size }` or null (flat). Pure. */
export function callOf(win, lose) {
    for (let k = CALL_SIZES.length - 1; k >= 0; k--) {
        if (win[k] > CALL_AT && win[k] - lose[k] > CALL_LEAD) return { side: 'up', size: CALL_SIZES[k] }
        if (lose[k] > CALL_AT && lose[k] - win[k] > CALL_LEAD) return { side: 'down', size: CALL_SIZES[k] }
    }
    return null
}

/**
 * The simulation → Map(code → { near, far }), each `{ win: [p at small, medium, large], lose: [...], call, expected, events:
 * [{ event, v }] }`, for the entities that make a call. Pure.
 */
export function simulate(plan, { samples = SAMPLES, seed = SEED, entities }) {
    const calls = new Set(entities.filter(e => KINDS[e.kind].calls && KINDS[e.kind].layer !== null).map(e => e.code))
    const tally = new Map()
    const rand = rng(seed)
    for (let s = 0; s < samples; s++) {
        for (const [code, m] of movesOf(plan, drawWorld(plan, rand))) {
            if (!calls.has(code)) continue
            if (!tally.has(code)) tally.set(code, Object.fromEntries(WINDOWS.map(w => [w, { win: [0, 0, 0], lose: [0, 0, 0], sum: 0, events: new Map() }])))
            for (const w of WINDOWS) {
                const t = tally.get(code)[w]
                let v = 0
                for (const [event, x] of m[w]) { v += x; t.events.set(event, (t.events.get(event) ?? 0) + x) }
                t.sum += v
                CALL_SIZES.forEach((_, k) => { if (v >= k + 1 - 1e-9) t.win[k]++; else if (v <= -(k + 1) + 1e-9) t.lose[k]++ })
            }
        }
    }
    const share = (xs) => xs.map(x => Math.round(x / samples * 1000) / 1000)
    return new Map([...tally].map(([code, t]) => [code, Object.fromEntries(WINDOWS.map(w => {
        const win = share(t[w].win), lose = share(t[w].lose)
        const events = [...t[w].events].map(([event, v]) => ({ event, v: Math.round(v / samples * 1000) / 1000 })).filter(x => x.v !== 0)
            .sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, TOP_EVENTS)
        return [w, { win, lose, call: callOf(win, lose), expected: Math.round(t[w].sum / samples * 1000) / 1000, events }]
    }))]))
}

/**
 * The week scored → `{ scored, called, saved, unsaved, gaps, run }`: the simulation over every open question with odds and
 * every live influence; each score saved on its entity's State (`scored`). An entity with no State this week is scored but
 * not saved (`unsaved`). `apply: false` writes nothing.
 */
export async function scoreWeek(week, { apply = true, samples = SAMPLES, seed = SEED, why = 'the week\'s score' } = {}) {
    const entities = await _io.read('entity', { active_until: null })
    const states = new Map((await _io.read('state', { week })).map(s => [s.entity, s]))
    const questions = liveQuestions((await _io.read('question', { status: 'open' })).filter(q => q.asked_week <= week),
        await _io.read('question', { status: 'answered' }))
    const odds = latestOdds(await _io.read('odds', {}), week)
    const influences = (await _io.read('influence', { ended: null })).filter(i => i.week <= week)
    const ratios = new Map([...states].map(([c, s]) => [c, s.parent_moves ?? []]))
    const plan = planOf(week, { entities, questions, odds, influences, ratios })
    const scores = simulate(plan, { samples, seed, entities })
    const run = `run_${randomUUID()}`, docs = [], unsaved = []
    for (const [code, s] of scores) {
        if (states.has(code)) docs.push({ ...states.get(code), scored: { ...s, samples, seed, run } }); else unsaved.push(code)
    }
    if (apply && docs.length) await _io.save('state', docs, { why, run, model: null })
    const called = [...scores.values()].filter(s => s.near.call || s.far.call).length
    logger.info(LOG, 'the week scored', { scored: scores.size, called, questions: plan.order.length, unpriced: questions.length - plan.order.length })
    return { scored: scores.size, called, saved: apply ? docs.length : 0, unsaved, unpriced: questions.length - plan.order.length, gaps: [...new Set(plan.gaps)], run }
}
