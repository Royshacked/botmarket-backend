// PROMETHEUS PRICES ANSWERS, CODE PRICES THE WORLDS (docs/design/prometheus-world-pricing.md; Roy, 2026-12-14: "it depends
// on the relation between answers — and / or / nor — and on what happens if one happens and the other doesn't"). Pure.
//
// He says what each answer does to the company's value (`effects`: on its forward EPS, its multiple, or its price); code
// draws the network's worlds — THE score's draw (network/score.js drawPlanOf + drawWorld: follow-ups only under what they
// hang on, links shifting odds) — applies the effects of the answers decided by each horizon's end, prices every world
// (pricing.priceScenario: the same valuation), and sums the worlds up as up to five paths. "And / or / not", partial
// cases and dependence are counted, never multiplied.

import { drawPlanOf, drawWorld, rng, SEED } from '../network/score.js'
import { KEY } from '../house/dates.js'
import { SIZE_SIGMA } from '../sizes.js'

/** What an answer moves. */
export const EFFECT_ON = Object.freeze(['eps', 'multiple', 'price'])
/** `adds`: combines with the others (EPS effects multiply, multiple effects add in points); `sets`: overrides. */
export const EFFECT_MODES = Object.freeze(['adds', 'sets'])
export const MIN_EFFECTS = 2
export const MAX_EFFECTS = 16
/** Bounds an `adds` effect may not pass (a guard on a slip, not a judgment): EPS ±80%, the multiple ±50% of today's. */
export const EPS_BOUND = 80
export const MULTIPLE_BOUND = 0.5
/** The worlds a trade is priced on — fewer than the score's (a pass prices every live trade), same seed. */
export const WORLD_SAMPLES = 2000
/** No world prices at nothing: a floor, said in the summary. */
export const MIN_PRICE = 0.01
/** A path's margin when σ is unknown (a fraction of today's price). */
export const DEFAULT_MARGIN = 0.05
/** The paths (bins) in order, their direction and their bounds in margins of today's price. */
// ANY RISE COUNTS (Roy, 2026-12-14, option a): a world above today's price is UP, below is DOWN — the worlds carry no noise,
// so a +3% world is the news adding 3%, not ordinary movement; the S&P bar stays the size test. FLAT is a world AT today's
// price (none of his answers moving it, no normal path). The margin (in m) only splits a side into its large part.
export const BINS = Object.freeze([
    { key: 'large_down', direction: 'down', below: -2 },
    { key: 'down', direction: 'down', below: 0 },
    { key: 'flat', direction: 'flat', below: 1e-9 },
    { key: 'up', direction: 'up', below: 2 },
    { key: 'large_up', direction: 'up', below: Infinity },
])
/** An answer is named on a path when it landed in at least this share of the path's worlds (always the most common one). */
export const NAMED_SHARE = 0.5

const ok = (value) => ({ ok: true, value }), bad = (reason) => ({ ok: false, reason })
const r2 = (x) => Math.round(x * 100) / 100, r4 = (x) => Math.round(x * 10000) / 10000
const isNum = (x) => typeof x === 'number' && Number.isFinite(x)

/**
 * His effects on one horizon → `{ ok, value }`: 2–16, each `{ node_id, option, on, mode, by | to, why }` — at least one
 * that lifts the value and one that lowers it (a `sets` counts as either), one effect per answer. Pure.
 */
export function checkEffects(raw, at) {
    const list = Array.isArray(raw) ? raw : []
    if (list.length < MIN_EFFECTS || list.length > MAX_EFFECTS) return bad(`${at}: ${MIN_EFFECTS}–${MAX_EFFECTS} effects — what each answer does to the value — or quiet, with the reason`)
    const out = []
    for (const [i, e] of list.entries()) {
        const where = `${at}, effect ${i + 1}`
        const node_id = String(e?.node_id ?? '').trim().slice(0, 80), option = String(e?.option ?? '')
        if (!node_id || !KEY.test(option)) return bad(`${where}: node_id and option — the answer (N…, or your pq id, and one of its answer keys)`)
        if (out.some(x => x.node_id === node_id && x.option === option)) return bad(`${where}: two effects on ${node_id} = ${option} — one per answer`)
        if (!EFFECT_ON.includes(e.on)) return bad(`${where}: on — eps, multiple or price`)
        const mode = e.mode ?? 'adds'
        if (!EFFECT_MODES.includes(mode)) return bad(`${where}: mode — adds or sets`)
        const why = String(e.why ?? '').trim().slice(0, 300)
        if (!why) return bad(`${where}: why — one line`)
        if (mode === 'adds') {
            if (e.on === 'price') return bad(`${where}: a price is only ever set (mode sets, to: the price) — an answer that adds moves the EPS or the multiple`)
            if (!isNum(e.by) || e.by === 0) return bad(`${where}: by — the change (eps: % of forward EPS, +12 or −8; multiple: points, +2 or −3)`)
            if (e.on === 'eps' && Math.abs(e.by) > EPS_BOUND) return bad(`${where}: an EPS change of ${e.by}% is past ±${EPS_BOUND}% — set the EPS (mode sets) if the business really changes that much`)
            out.push({ node_id, option, on: e.on, mode, by: e.by, to: null, why })
        } else {
            if (!isNum(e.to) || (e.on !== 'eps' && e.to < 0)) return bad(`${where}: to — the value it sets (a price, an EPS, a multiple)`)
            out.push({ node_id, option, on: e.on, mode, by: null, to: e.to, why })
        }
    }
    const lifts = out.some(e => e.mode === 'sets' || e.by > 0), lowers = out.some(e => e.mode === 'sets' || e.by < 0)
    if (!lifts || !lowers) return bad(`${at}: at least one answer that lifts the value and one that lowers it — or quiet, with the reason`)
    return ok(out)
}

/**
 * The draw a trade needs → score.drawPlanOf's plan over ONLY the questions it reaches: the ones its effects name, what they
 * hang under, and the sources of the links into them (a pass over hundreds of trades draws tens of questions each, not the
 * whole network). `inputs` network/company.worldInputs'; `pending` his questions not yet written (questionBook's), drawn
 * on their own odds under what they hang on. Pure.
 */
export function planFor(inputs, ids, pending = []) {
    const questions = [...(inputs?.questions ?? [])], odds = new Map(inputs?.odds ?? [])
    // AN ANSWER THAT LANDED lands in every world, on the day it landed (a trade priced before it is redrawn with it).
    const live = new Set(questions.map(q => q.id))
    for (const q of inputs?.answered ?? []) {
        if (live.has(q.id) || !q.answered?.answer) continue
        questions.push({ ...q, after: null, by: q.answered.on && q.answered.on < q.by ? q.answered.on : q.by })
        odds.set(q.id, { question: q.id, p: Object.fromEntries(q.answers.map(a => [a.key, a.key === q.answered.answer ? 1 : 0])) })
    }
    for (const q of pending) {
        questions.push({ id: q.id, by: q.decided_by, after: q.under ? { question: q.under.node_id, answer: q.under.option } : null,
            answers: q.options.map(o => ({ key: o.key, label: o.label })) })
        odds.set(q.id, { question: q.id, p: Object.fromEntries(q.options.map(o => [o.key, o.p])) })
    }
    const byId = new Map(questions.map(q => [q.id, q])), influences = inputs?.influences ?? []
    const need = new Set(), stack = [...ids]
    while (stack.length) {
        const id = stack.pop()
        if (need.has(id) || !byId.has(id)) continue
        need.add(id)
        const q = byId.get(id)
        if (q.after) stack.push(q.after.question)
        for (const i of influences) if (i.to?.question === id) stack.push(i.from.question)
    }
    return drawPlanOf({ questions: questions.filter(q => need.has(q.id)), odds, influences: influences.filter(i => i.to?.question && need.has(i.to.question) && need.has(i.from.question)) })
}

/** One world's value under the effects that landed → `{ multiple, eps, price }` (price only when one was set). Pure. */
export function applyEffects(landed, base) {
    let eps = base.eps, multiple = base.multiple, price = null
    for (const e of landed) if (e.mode === 'sets') { if (e.on === 'price') price = e.to; else if (e.on === 'eps') eps = e.to; else multiple = e.to }
    for (const e of landed) if (e.mode === 'adds') { if (e.on === 'eps') eps *= 1 + e.by / 100; else multiple += e.by }
    return { eps, multiple, price }
}

/**
 * The trade's horizons priced on ONE set of worlds → Map(key → `{ scenarios, worlds }`) for the horizons with effects.
 * `horizons` `[{ key, ends_on, effects, base: { eps, multiple, method }, value, margin, drift }]` — `value(multiple, metric)` a
 * price or null (pricing's valuation), `margin` the path margin (a fraction of today's price); `plan` planFor's; `price`
 * today's. Every horizon reads the same worlds, so a path's answers mean the same on each. Pure: the same plan and seed
 * give the same worlds.
 */
export function priceWorlds(horizons, { plan, price, samples = WORLD_SAMPLES, seed = SEED }) {
    const priced = horizons.filter(h => h.effects?.length)
    const rand = rng(seed), out = new Map()
    const tally = new Map(priced.map(h => [h.key, []]))
    const caches = new Map(priced.map(h => [h.key, new Map()]))
    // The normal path (pricing.driftOf, the market's expected move): a valued world moves with it; a set price does not.
    const priceOf = (h, v) => {
        if (v.price != null) return Math.max(MIN_PRICE, v.price)
        const k = `${v.multiple.toFixed(4)}|${v.eps.toFixed(4)}`, cache = caches.get(h.key)
        if (!cache.has(k)) cache.set(k, Math.max(MIN_PRICE, (h.value(v.multiple, v.eps) ?? MIN_PRICE) * (h.drift ?? 1)))
        return cache.get(k)
    }
    for (let n = 0; n < samples; n++) {
        const drawn = drawWorld(plan, rand)
        for (const h of priced) {
            // An answer counts on a horizon only when its question is decided by the horizon's end.
            const landed = h.effects.filter(e => drawn.get(e.node_id) === e.option && (plan.byId.get(e.node_id)?.by ?? '9999') <= h.ends_on)
            tally.get(h.key).push({ price: priceOf(h, applyEffects(landed, h.base)), landed })
        }
    }
    // Up and down are counted against the normal path (a world beating the market is UP); the paths' prices stay in dollars.
    for (const h of priced) out.set(h.key, summary(tally.get(h.key), { price, path: price * (h.drift ?? 1), base: h.base, plan, m: h.margin > 0 ? h.margin : DEFAULT_MARGIN, samples, seed }))
    return out
}

/** A horizon's worlds as up to five paths (BINS), each with its share, its MEAN price (so Σ p × price is the mean) and its answers. Pure. */
export function summary(worlds, { price, path = price, base, plan, m, samples, seed }) {
    const n = worlds.length, bins = BINS.map(b => ({ ...b, worlds: [] }))
    for (const w of worlds) {
        const move = Math.abs(w.price / path - 1) < 1e-6 ? 0 : (w.price / path - 1) / m
        bins.find(b => move < b.below).worlds.push(w)
    }
    const label = (e) => plan.answerOf?.(e.node_id, e.option)?.label ?? `${e.node_id} = ${e.option}`
    const scenarios = bins.filter(b => b.worlds.length).map(b => {
        const count = new Map()
        for (const w of b.worlds) for (const e of w.landed) { const k = `${e.node_id}|${e.option}`; count.set(k, { e, c: (count.get(k)?.c ?? 0) + 1 }) }
        const ranked = [...count.values()].sort((x, y) => y.c - x.c)
        // One answer per question: a bin's worlds can land either side of one (the commoner is named).
        const named = ranked.filter((x, i) => i === 0 || x.c / b.worlds.length >= NAMED_SHARE).map(x => x.e)
            .filter((e, i, all) => all.findIndex(o => o.node_id === e.node_id) === i)
        return { key: b.key, direction: b.direction, p: r4(b.worlds.length / n), price: r2(b.worlds.reduce((t, w) => t + w.price, 0) / b.worlds.length),
            label: named.length ? named.map(label).join(' · ') : 'none of the named answers lands by then',
            answers: named.map(e => ({ node_id: e.node_id, option: e.option, p: r4(plan.marginal?.(e.node_id, e.option) ?? 0) })),
            method: base.method ?? 'pe', multiple: null, forward_metric: null, valued: null, joint: null, p_his: null }
    })
    return { scenarios, worlds: { samples, seed, margin: r4(m), price, path: r2(path), base: { method: base.method ?? 'pe', eps: r4(base.eps), multiple: r4(base.multiple), bridge: base.bridge ?? null } } }
}

/**
 * SIZING, ANCHORED ON THE NETWORK (Roy, 2026-12-14, on SPY's 47% "large fall" from two geopolitical answers: "fix the sizing"):
 * the network already reads each answer for this name — its direction and its size (small · medium · large). In the stock's
 * own σ over the horizon that size is a move of about SIZE_SIGMA × σ; an `adds` effect may go to SIZE_ROOM × that, no
 * further — past it, set a value (a deal's price) or it is refused. A direction against the network's is said, not refused
 * (he may disagree, saying why).
 */
// The size guide is the shared one (services/sizes.js, §9b): trades and the network read the same numbers.
export { SIZE_SIGMA }
export const SIZE_ROOM = 2

/** The network's reading of each answer for this name → Map(`node|option` → { direction, size }): his state's lines from above
 *  and the company's own, and his pending questions' answers (as he wrote them). Pure. */
export function readingsOf(state, pending = []) {
    const out = new Map()
    for (const l of [...(state?.above ?? []), ...(state?.company?.up ?? []), ...(state?.company?.down ?? [])]) {
        const k = `${l.node_id}|${l.option}`
        if (!out.has(k)) out.set(k, { direction: l.direction, size: l.size ?? 'small' })
    }
    for (const q of pending) for (const o of q.options ?? []) out.set(`${q.id}|${o.key}`, { direction: o.moves ?? 'none', size: o.moves === 'none' ? 'none' : o.size ?? 'small' })
    return out
}

/** An `adds` effect's move of the price on its own → a fraction (an EPS change is the price's on a held multiple). Pure. */
export const effectMove = (e, base) => (e.mode !== 'adds' ? null : e.on === 'eps' ? e.by / 100 : e.on === 'multiple' ? e.by / base.multiple : null)

/**
 * His effects against the network's reading → `{ lines, refusal }`: per effect its move and the reading's guide; a refusal
 * (said to him) for the first `adds` effect past SIZE_ROOM × its guide. `sigmaH` the stock's σ over the horizon (none: no
 * guide, nothing refused). Pure.
 */
export function sizeCheck(effects, { readings = new Map(), base, sigmaH, name = (id) => id }) {
    const lines = []
    let refusal = null
    for (const e of effects) {
        const move = effectMove(e, base), r = readings.get(`${e.node_id}|${e.option}`) ?? null
        const said = `${name(e.node_id)} / ${e.option}`
        if (move == null) { lines.push(`- ${said}: sets ${e.on} to ${e.to}`); continue }
        const pctOf = (x) => `${x >= 0 ? '+' : ''}${Math.round(x * 1000) / 10}%`
        if (!r || !(sigmaH > 0)) { lines.push(`- ${said}: ${pctOf(move)} of the price (no reading of it for this name — your size)`); continue }
        const guide = SIZE_SIGMA[r.size] * sigmaH
        const against = r.direction === 'none' ? ' — the network reads it as moving nothing here' : (r.direction === 'up') !== (move > 0) ? ` — AGAINST the network, which reads it ${r.direction}: say why in its why` : ''
        lines.push(`- ${said}: ${pctOf(move)} of the price · the network reads it ${r.direction === 'none' ? 'as no move' : `${r.direction}, ${r.size}`} for this name: about ±${Math.round(guide * 1000) / 10}% (${SIZE_SIGMA[r.size]}σ)${against}`)
        if (!refusal && Math.abs(move) > SIZE_ROOM * guide) refusal = `${said} moves the price ${pctOf(move)} — past ${SIZE_ROOM}× the network's ${r.size === 'none' ? 'reading of no move' : `${r.size} reading`} for this name (about ±${Math.round(guide * 1000) / 10}%, the stock's σ over the horizon × ${SIZE_SIGMA[r.size]}). Size it nearer: an effect is the SURPRISE against what today's price already expects. If the answer truly re-prices the company (a deal's price, a delisting), set the value (mode sets).`
    }
    return { lines, refusal }
}

/** Every answer a horizon's effects name → their node ids (for planFor). Pure. */
export const effectIds = (horizons) => [...new Set(horizons.flatMap(h => (h.effects ?? []).map(e => e.node_id)))]
