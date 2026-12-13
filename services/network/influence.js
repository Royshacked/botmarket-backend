// STEP 6, INFLUENCES (docs/design/network-architecture.md §7, §9): where the answers of an entity's open questions reach — a
// NEIGHBOUR'S value (direction, size, when it starts, how long it lasts) or ANOTHER QUESTION'S answer (more or less likely,
// a chain across entities). One call per entity maps all its questions (prompts/network_influence.md).
//
// CODE HOLDS THE REACH (§7): a verdict for every question and every neighbour with a value (none is a verdict: nothing left
// out by silence); a value influence only to a neighbour with a value of its own, at least small; one under it with a
// measured ratio only where the effect is not what the ratio already carries; answers equally far from today reach it the
// opposite ways at one size, or say why not; never from an "as today" answer; never to itself; a link from a question to
// one decided later, by at least MIN_SHIFT. Each influence carries its EVENT, the first question of its chain. A broken answer is asked again once;
// what is still wrong is a gap. `runsFor('influence')` independent maps are agreed verdict by verdict, by the middle
// (agreeInfluences); a map that fails is left out, and `neededOf` maps must come back.
//
// An influence's id is where it goes from and to, so mapping again replaces it; one an entity no longer names is ENDED
// (`ended`: the week), never deleted. What was mapped (its gaps, model, run) is kept on the entity's State (`mapped`).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { randomUUID } from 'crypto'
import { callStructured } from '../llmStructured.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { runsFor, neededOf } from './models.js'
import { stepCall } from './call.js'
import { KINDS } from './kinds.js'
import { SIZES, STARTS, LASTS } from './records.js'
import { read, save } from './store.js'
import { stateLines } from './state.js'
import { latestOdds } from './outlook.js'
import { neighboursOf, roundsOf } from './entities.js'
import { SIZE_WEIGHT } from './score.js'
import { refOf, answerOf } from './refs.js'
import { refuseRedo } from './windows.js'

const LOG = '[network.influence]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_influence.md'), LOG)
export const CONCURRENCY = 6
const MOVES = Object.freeze(['up', 'down'])
const SIZED = SIZES.filter(s => s !== 'none')

const _io = {
    call: (args) => callStructured(args),
    system: () => _system(),
    read: (...a) => read(...a), save: (...a) => save(...a),
}
export function _setIO(io) { Object.assign(_io, io) }

const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const str = { type: 'string' }, maybe = { type: ['string', 'null'] }, maybeOne = (xs) => ({ type: ['string', 'null'], enum: [...xs, null] })
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const list = (properties) => ({ type: 'array', items: obj(properties) })

/** A link moves its target's chance by at least this much (Roy's rule for links, 2026-12-12). */
export const MIN_SHIFT = 0.1

/** A question is mapped again when the odds of one of its answers moved this far since it was mapped. */
export const REMAP_AT = 0.1

/**
 * Which of an entity's open questions to map this week (§9 step 6: "new questions, and those whose odds or NOW changed") →
 * Set(id): a question not mapped before; one whose odds moved by REMAP_AT or more on any answer since (what in the NOW
 * matters to a question moves its odds: the odds step reads the NOW); every one when its neighbours changed, when `last`
 * (its latest `mapped`) has no record of them, or on `redo`. Pure.
 */
export function toMap(own, last, odds, neighbours, redo = false) {
    const same = last?.questions && JSON.stringify([...(last.neighbours ?? [])].sort()) === JSON.stringify([...neighbours].sort())
    if (redo || !same) return new Set(own.map(q => q.id))
    const moved = (now, then) => !now || !then || Object.keys(now).some(k => Math.abs(now[k] - (then[k] ?? 0)) >= REMAP_AT - 1e-9)
    return new Set(own.filter(q => !(q.id in last.questions) || moved(odds.get(q.id)?.p, last.questions[q.id])).map(q => q.id))
}

/**
 * The answer's schema, built for the entity (`context`): every question (Q1, ...) a required field, and in it every neighbour
 * with a value a required verdict, so nothing is left out by silence; the answers an effect or a link names are only that
 * question's answers that are not "as today". Pure.
 */
export function influenceSchema(context) {
    const { own, valued } = context
    const fields = (xs, each) => obj(Object.fromEntries(xs.map(x => [x, each(x)])))
    return obj({ questions: fields(own.map((_, i) => `Q${i + 1}`), (ref) => {
        const q = own[Number(ref.slice(1)) - 1], keys = q.answers.filter(a => a.key !== q.as_today).map(a => a.key)
        return obj({
            channels: list({ name: str, moves: list({ answer: one(keys), direction: one(MOVES) }), asked_as: maybe, how: str }),
            neighbours: fields(valued.map(n => n.code), () => obj({ effects: list({ answer: one(keys), direction: one(MOVES), size: one(SIZED), channel: str }),
                starts: maybeOne(STARTS), lasts: maybeOne(LASTS), one_sided: maybe, why: maybe })),
            links: list({ answer: one(keys), to_question: str, to_answer: str, shift: { type: 'number' }, why: str }),
        })
    }) })
}
const one = (xs) => ({ type: 'string', enum: [...xs] })

/** An influence's id: where it goes from and to. Pure. */
export const influenceId = (i) => `${i.from.question}:${i.from.answer}>${i.to.entity ?? `${i.to.question}:${i.to.answer}`}`

/** The size a move of `v` comes to (small 1, medium 2, large 3), or null below half a small. Pure. */
export const sizeOf = (v) => { const a = Math.abs(v); return a < 0.5 ? null : SIZED[Math.min(SIZED.length, Math.round(a)) - 1] }

/**
 * What an entity maps onto → `{ own, neighbours, valued, targets, ratios }`: its own open questions (Q1, ...); its neighbours
 * (§2: above, under, beside); those of them with a value of their own (`calls`, a layer: what a value influence may reach);
 * their open questions and its own not mapped this time (T1, ...); and, for each one under it, the measured ratio its move passes down by (`ratios`: Map(code →
 * ratio), from the States' parent moves, §7a). Pure.
 */
export function mapContext(entity, byCode, questions, parentMoves = new Map(), only = null) {
    const neighbours = neighboursOf(entity, byCode).map(c => byCode.get(c))
    const near = new Set(neighbours.map(n => n.code))
    const valued = neighbours.filter(n => KINDS[n.kind].calls && KINDS[n.kind].layer !== null)
    const ratios = new Map(neighbours.filter(n => n.parents.includes(entity.code)).flatMap(n => {
        const m = (parentMoves.get(n.code) ?? []).find(x => x.with === entity.code)
        return m && Number.isFinite(m.ratio) ? [[n.code, m.ratio]] : []
    }))
    // `only`: the ids of its questions to map this time (toMap); its other open questions are then link targets beside its
    // neighbours'.
    const mine = questions.filter(q => q.entity === entity.code), own = only ? mine.filter(q => only.has(q.id)) : mine
    const rest = mine.filter(q => !own.includes(q))
    return { own, neighbours, valued, targets: [...rest, ...questions.filter(q => near.has(q.entity))], ratios }
}

const pct = (p) => (p == null ? '' : ` (${Math.round(p * 100)}%)`)
const answerLine = (a, q, odds) => `    - ${a.key}: ${a.label}${a.key === q.as_today ? ' [as today]' : a.moves === 'none' ? '' : ` [${a.moves}, ${a.size}]`}${pct(odds.get(q.id)?.p?.[a.key])}`
const where = (entity, n) => (n.parents.includes(entity.code) ? 'under it' : entity.parents.includes(n.code) ? 'above it' : 'beside it')

/** The user message, the same for every kind. `odds`: latestOdds. Pure. */
export function influencePrompt(entity, week, { state, context, names = new Map(), odds = new Map(), refused = [] }) {
    const { own, valued, targets, ratios } = context, name = (c) => names.get(c) ?? c
    // What the ratio already carries down: this entity's own sizes × the ratio, as a size (§7a).
    const passes = (n) => {
        if (!ratios.has(n.code)) return where(entity, n) === 'under it' ? '; NO measured link: only an influence reaches it' : ''
        const r = ratios.get(n.code)
        return `; measured ratio ${r}: what passes down already — small here → ${sizeOf(r) ?? 'less than small'}, medium → ${sizeOf(2 * r) ?? 'less than small'}, large → ${sizeOf(3 * r) ?? 'less than small'}`
    }
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK'S DATE: ${week}.`,
        entity.about ? `WHAT IT IS: ${entity.about}` : null, '',
        'ITS STATE:', ...stateLines(state, names), '',
        `ITS OPEN QUESTIONS (${own.length}), WHERE THE INFLUENCES COME FROM:`,
        ...own.flatMap((q, i) => [`Q${i + 1}. by ${q.by}: ${q.text}`, ...q.answers.map(a => answerLine(a, q, odds))]), '',
        `ITS NEIGHBOURS WITH A VALUE (${valued.length}): give EVERY question a verdict for EVERY one of them:`,
        ...valued.map(n => `- ${n.code}: ${n.name} (${KINDS[n.kind].word}, ${where(entity, n)}${passes(n)})${n.about ? `: ${n.about}` : ''}`), '',
        `QUESTIONS A LINK MAY GO TO: its own (Q..) and its neighbours' (${targets.length}), each only from a question decided before it:`,
        ...(targets.length ? targets.flatMap((q, i) => [`T${i + 1}. [${name(q.entity)}] by ${q.by}: ${q.text}`, ...q.answers.map(a => answerLine(a, q, odds))]) : ['(none)']), '',
        ...(refused.length ? ['YOUR LAST ANSWER BROKE THESE RULES. Write the WHOLE answer again, with these put right:', ...refused.map(r => `- ${r}`), ''] : []),
        'Map where its answers reach.'].filter(x => x !== null).join('\n')
}

/**
 * A question's CHANNELS read → Map(lower-cased name → { name, moves: Map(answer key → 'up' | 'down'), asked }): what each of
 * its answers changes first, a measurable thing and which way. Answers equally far from today the opposite ways move a
 * channel the opposite ways; `asked`: the question that already asks it (T.., Q..; never itself), or null. What breaks a
 * rule is said through `no`. Pure.
 */
export function readChannels(q, given, ref, no) {
    const out = new Map(), moving = q.answers.filter(a => a.moves !== 'none' && a.key !== q.as_today)
    for (const c of Array.isArray(given) ? given : []) {
        const name = clean(c?.name, 80)
        if (!name || !clean(c?.how)) { no(`channel "${name || '?'}" has no name or no how`); continue }
        const moves = new Map((Array.isArray(c.moves) ? c.moves : []).map(m => [answerOf(q, m?.answer)?.key, m?.direction]).filter(([k, d]) => k && k !== q.as_today && MOVES.includes(d)))
        if (!moves.size) { no(`channel "${name}" is moved by none of its answers`); continue }
        const pair = moving.flatMap(a => moving.filter(b => b.moves === 'up' && a.moves === 'down' && a.size === b.size).map(b => [b, a]))
            .find(([u, d]) => moves.has(u.key) && moves.has(d.key) && moves.get(u.key) === moves.get(d.key))
        if (pair) { no(`channel "${name}": "${pair[0].key}" and "${pair[1].key}" are opposite answers but move it the same way`); continue }
        const asked = c.asked_as ? ref(c.asked_as) : null
        out.set(name.toLowerCase(), { name, moves, asked: asked && asked.id !== q.id ? asked : null })
    }
    return out
}

/**
 * One answer held to the rules → `{ influences, refused: [text] }`, the influences without their id, event or week. Every
 * question needs a verdict for every neighbour with a value; what reaches one comes from a moving answer, at least small;
 * one under it with a measured ratio only where the effect differs from what the ratio carries; answers moving its own
 * value equally far the opposite ways reach it the opposite ways at one size, or `one_sided` says why not. A link goes to a
 * question decided later, by at least MIN_SHIFT. Pure.
 */
export function readInfluences(data, context, code) {
    const refused = [], out = [], { own, valued, targets, ratios } = context
    const ref = (r) => { const x = refOf(r); return x ? (x.list === 'Q' ? own : targets)[x.n - 1] ?? null : null }
    const given = data?.questions && typeof data.questions === 'object' ? data.questions : {}
    own.forEach((q, qi) => {
        const name = `Q${qi + 1} ("${clean(q.text, 60)}")`, x = given[`Q${qi + 1}`]
        if (!x) { refused.push(`${name} has no verdicts.`); return }
        const channels = readChannels(q, x.channels, ref, (why) => refused.push(`${name}, ${why}.`))
        const linksTo = new Set((Array.isArray(x.links) ? x.links : []).map(l => `${answerOf(q, l?.answer)?.key}>${ref(l?.to_question)?.id}`))
        const verdicts = new Map(Object.entries(x.neighbours && typeof x.neighbours === 'object' ? x.neighbours : {}))
        const missing = valued.filter(n => !verdicts.has(n.code))
        if (missing.length) refused.push(`${name} has no verdict for ${missing.map(n => n.code).join(', ')}: give one for every neighbour, an empty list when it does not reach it.`)
        for (const [to, v] of verdicts) {
            const no = (why) => refused.push(`${name} → ${to}: ${why}.`)
            const effects = (Array.isArray(v?.effects) ? v.effects : []).map(e => ({ ...e, a: answerOf(q, e?.answer) }))
            if (!effects.length) continue
            if (to === code) { no('the entity itself: its own effect is written in the question'); continue }
            if (!valued.some(n => n.code === to)) { no('not a neighbour with a value of its own: an influence never skips a layer, and one with no value moves nothing'); continue }
            if (!STARTS.includes(v.starts) || !LASTS.includes(v.lasts) || !clean(v.why)) { no('no start, length or why'); continue }
            const bad = effects.find(e => !e.a || e.a.key === q.as_today)
            if (bad) { no(`"${clean(bad.answer, 40)}" ${!bad.a ? 'is not an answer of it' : 'is "as today", which moves nothing'}`); continue }
            // Each effect travels through one of its channels, and the same way along it for every answer: an answer that
            // moves the channel up and one that moves it down reach this neighbour the opposite ways.
            const off = effects.find(e => !channels.has(clean(e.channel, 80).toLowerCase()) || !channels.get(clean(e.channel, 80).toLowerCase()).moves.has(e.a.key))
            if (off) { no(`"${off.a.key}" names no channel of this question that it moves ("${clean(off.channel, 60)}"): name the channel it travels through`); continue }
            const signs = new Map()
            const crossed = effects.find(e => {
                const c = channels.get(clean(e.channel, 80).toLowerCase()), s = (e.direction === 'up' ? 1 : -1) * (c.moves.get(e.a.key) === 'up' ? 1 : -1)
                if (signs.has(c.name) && signs.get(c.name) !== s) return true
                signs.set(c.name, s); return false
            })
            if (crossed) { no(`through "${crossed.channel}", one answer moves the channel and this neighbour the same way and another the opposite way: a channel reaches a neighbour one way`); continue }
            const byKey = new Map(effects.map(e => [e.a.key, e]))
            // One measure: answers equally far from today, opposite ways for its own value, reach it the opposite ways at one size.
            const moving = q.answers.filter(a => a.moves !== 'none' && a.key !== q.as_today)
            const pairs = moving.flatMap(a => moving.filter(b => b.moves === 'up' && a.moves === 'down' && a.size === b.size).map(b => [b, a]))
            const uneven = pairs.find(([u, d]) => { const eu = byKey.get(u.key), ed = byKey.get(d.key); return !eu !== !ed || (eu && (eu.direction === ed.direction || eu.size !== ed.size)) })
            if (uneven && !clean(v.one_sided)) { no(`"${uneven[0].key}" and "${uneven[1].key}" are equally far from today but do not reach it the opposite ways at one size: mirror them, or say in one_sided why not`); continue }
            // Down a measured ratio: only where the effect is not what the ratio already carries.
            if (ratios.has(to)) {
                const r = ratios.get(to), flip = { up: 'down', down: 'up' }
                const carried = effects.filter(e => e.a.moves !== 'none' && sizeOf(SIZE_WEIGHT[e.a.size] * r) === e.size && e.direction === (r >= 0 ? e.a.moves : flip[e.a.moves]))
                if (carried.length === effects.length) { no(`the ratio already carries this down (${effects.map(e => `${e.a.key}: ${e.a.moves} ${e.size}`).join(', ')}); map it only where it hits differently`); continue }
            }
            // Through a channel a later question asks, AND linked to it: the link and that question's own influences carry
            // it, so the direct effect would count it twice — left out. Not linked: the direct effect stands.
            const linked = (e) => { const c = channels.get(clean(e.channel, 80).toLowerCase()); return c.asked && c.asked.by > q.by && linksTo.has(`${e.a.key}>${c.asked.id}`) }
            for (const e of effects.filter(e => !linked(e))) out.push({ from: { question: q.id, answer: e.a.key }, to: { entity: to }, direction: e.direction, size: e.size, starts: v.starts, lasts: v.lasts, shift: null, channel: channels.get(clean(e.channel, 80).toLowerCase()).name, why: clean(v.why) })
        }
        for (const [n, l] of (Array.isArray(x.links) ? x.links : []).entries()) {
            const no = (why) => refused.push(`${name}, link ${n + 1}: ${why}.`)
            const a = answerOf(q, l?.answer), toQ = ref(l?.to_question), b = answerOf(toQ, l?.to_answer)
            if (!a || a.key === q.as_today) { no(`"${clean(l?.answer, 40)}" is not one of its answers that is not as today`); continue }
            if (!toQ || toQ.id === q.id) { no(`${clean(l?.to_question, 12)} is not a question it may reach`); continue }
            if (!b) { no(`"${clean(l?.to_answer, 40)}" is not an answer of ${clean(l?.to_question, 12)}`); continue }
            if (toQ.by <= q.by) { no(`${clean(l.to_question, 12)} is decided ${toQ.by}, not after this one (${q.by}): a link goes from the question decided first`); continue }
            if (!(typeof l.shift === 'number' && Math.abs(l.shift) >= MIN_SHIFT && Math.abs(l.shift) <= 1)) { no(`its shift is not between ${MIN_SHIFT} and 1 either way`); continue }
            if (!clean(l.why)) { no('it does not say why'); continue }
            out.push({ from: { question: q.id, answer: a.key }, to: { question: toQ.id, answer: b.key }, direction: null, size: null, starts: null, lasts: null, shift: Math.round(l.shift * 100) / 100, why: clean(l.why) })
        }
    })
    return { influences: out, refused }
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/**
 * Independent maps agreed → `[influence]`, verdict by verdict: for each answer and where it goes, the MIDDLE of what the maps
 * gave, a map that did not name it counting as nothing — a size signed by its direction (none 0, small 1, medium 2, large 3),
 * a link's shift. Kept when the middle is not nothing (a link: at least MIN_SHIFT); its start and length the middle ones of
 * the maps that named it; its why the first. A borderline verdict settles instead of flipping. `runs`: the maps asked for —
 * a map that failed counts as naming nothing, so one map alone of two that came back never decides. Pure.
 */
export function agreeInfluences(maps, runs = maps.length) {
    const n = Math.max(runs, maps.length), by = new Map()
    for (const m of maps) for (const i of new Map(m.map(x => [influenceId(x), x])).values()) by.set(influenceId(i), [...(by.get(influenceId(i)) ?? []), i])
    const middle = (xs) => median([...xs, ...Array(n - xs.length).fill(0)])
    const mid = (xs, order) => order[Math.round(median(xs.map(x => order.indexOf(x))))]
    const out = []
    for (const xs of by.values()) {
        if (xs[0].to.question) {
            const shift = Math.round(middle(xs.map(x => x.shift)) * 100) / 100
            if (Math.abs(shift) >= MIN_SHIFT) out.push({ ...xs[0], shift })
            continue
        }
        const v = middle(xs.map(x => (x.direction === 'up' ? 1 : -1) * (SIZED.indexOf(x.size) + 1)))
        if (Math.abs(v) < 0.5) continue
        out.push({ ...xs[0], direction: v > 0 ? 'up' : 'down', size: SIZED[Math.min(SIZED.length, Math.round(Math.abs(v))) - 1], starts: mid(xs.map(x => x.starts), STARTS), lasts: mid(xs.map(x => x.lasts), LASTS) })
    }
    return out
}

/**
 * One entity's influences mapped → `{ ok: true, influences, gaps, model, cost_usd }` (ready to save, with their id, event and
 * week) or `{ ok: false, reason, cost_usd }`. Never throws.
 */
export async function influenceEntity(entity, week, { state, context, names = new Map(), odds = new Map() }) {
    let cost = 0, model = null
    const runs = runsFor('influence'), needed = neededOf(runs), gaps = [], failures = []
    const one = async () => {
        let best = null, why = null
        for (let turn = 0; turn < 2 && (!best || best.refused.length); turn++) {
            try {
                const r = await stepCall('influence', { system: _io.system(), schema: influenceSchema(context), strict: true, call: _io.call,
                    user: influencePrompt(entity, week, { state, context, names, odds, refused: best?.refused ?? [] }) })
                cost += r.cost_usd; model = r.model
                if (!r.data) { why = `no answer (${r.stopReason ?? 'unknown'})`; continue }
                const a = readInfluences(r.data, context, entity.code)
                if (!best || a.refused.length < best.refused.length) best = a
            } catch (err) { cost += err.cost_usd ?? 0; why = err.message }
        }
        if (!best) { failures.push(why); gaps.push(`a run failed: ${why}`); return null }
        gaps.push(...best.refused)
        return best.influences
    }
    const maps = (await Promise.all(Array.from({ length: runs }, one))).filter(Boolean)
    // The runs' own errors, not a rule a map that came back broke.
    if (maps.length < needed) return { ok: false, reason: `${maps.length} of ${runs} maps came back, ${needed} needed: ${[...new Set(failures)].join('; ') || 'no map'}`, cost_usd: cost }
    const byId = new Map(context.own.map(q => [q.id, q]))
    const influences = agreeInfluences(maps, runs).map(i => ({ ...i, id: influenceId(i), event: byId.get(i.from.question).event, week, ended: null }))
    // Each map as it came, kept with what was agreed, so a verdict that turns can be traced to the maps behind it.
    const raw = maps.map(m => m.map(i => `${influenceId(i)}=${i.to.question ? i.shift : `${i.direction} ${i.size}${i.channel ? ` [${i.channel}]` : ''}`}`))
    return { ok: true, influences, maps: raw, gaps: [...new Set(gaps)], model, cost_usd: cost }
}

/** How many of an entity's questions one map covers: a company with 16 questions ran past the call's output (2026-12-12). */
export const MAP_BATCH = 8

/**
 * One entity's questions `only` mapped MAP_BATCH at a time, in order of their date, each batch with the others as link
 * targets → influenceEntity's answer for them all. One batch that fails fails the entity: half a map is not saved.
 */
export async function mapInBatches(entity, week, { state, only, mine, names, odds, contextOf }) {
    const ids = mine.filter(q => only.has(q.id)).sort((a, b) => a.by.localeCompare(b.by)).map(q => q.id)
    const out = { ok: true, influences: [], maps: [], gaps: [], model: null, cost_usd: 0 }
    for (let i = 0; i < ids.length; i += MAP_BATCH) {
        const r = await influenceEntity(entity, week, { state, context: contextOf(new Set(ids.slice(i, i + MAP_BATCH))), names, odds })
        out.cost_usd += r.cost_usd
        if (!r.ok) return { ...r, cost_usd: out.cost_usd }
        out.influences.push(...r.influences); out.gaps.push(...r.gaps); out.model = r.model
        r.maps.forEach((m, k) => { out.maps[k] = [...(out.maps[k] ?? []), ...m] })
    }
    return out
}

/**
 * The week's influences for `codes` (default: every entity with open questions and a NOW this week), from the top down →
 * `{ mapped, questions, kept, influences, ended, failed, gaps, cost_usd }`. Only the questions `toMap` names are mapped
 * (`questions`); the others keep their influences (`kept`). An entity already mapped this week is left alone unless `redo`,
 * which maps all its questions again. Saved as each entity is mapped. `apply: false` writes nothing.
 */
export async function influenceWeek(week, { codes = null, redo = false, apply = true, why = 'the week\'s influences' } = {}) {
    refuseRedo(week, redo)
    const all = await _io.read('entity', { active_until: null }), byCode = new Map(all.map(e => [e.code, e])), names = new Map(all.map(e => [e.code, e.name]))
    const allStates = await _io.read('state', {}), states = new Map(allStates.filter(s => s.week === week).map(s => [s.entity, s]))
    // Its latest record of what was mapped, this week or before.
    const lastMapped = new Map()
    for (const st of [...allStates].filter(x => x.week <= week && x.mapped).sort((a, b) => a.week.localeCompare(b.week))) lastMapped.set(st.entity, st.mapped)
    const asked = await _io.read('question', {}), whose = new Map(asked.map(q => [q.id, q.entity]))
    const open = asked.filter(q => q.status === 'open' && q.asked_week <= week), openIds = new Set(open.map(q => q.id))
    // Every entity with open questions: toMap says what is new or moved since it was last mapped (this week too), and one
    // with nothing new costs no call and writes nothing.
    const want = all.filter(e => states.has(e.code) && (!codes || codes.includes(e.code)) && open.some(q => q.entity === e.code))
    const odds = latestOdds(await _io.read('odds', {}), week), had = await _io.read('influence', { ended: null })
    // Each entity's latest measured ratios, this week or before: a round is mapped before the round under it writes its NOW.
    const parentMoves = new Map()
    for (const st of [...allStates].filter(x => x.week <= week && x.parent_moves?.length).sort((a, b) => a.week.localeCompare(b.week))) parentMoves.set(st.entity, st.parent_moves)
    const run = `run_${randomUUID()}`, out = { mapped: 0, questions: 0, kept: 0, influences: 0, ended: 0, failed: [], gaps: 0, cost_usd: 0 }
    for (const round of roundsOf(want, byCode)) {
        const queue = [...round]
        const worker = async () => {
            for (let e = queue.shift(); e; e = queue.shift()) {
                const mine = open.filter(q => q.entity === e.code), last = lastMapped.get(e.code) ?? null
                const neighbours = neighboursOf(e, byCode), only = toMap(mine, last, odds, neighbours, redo)
                let r = { ok: true, influences: [], gaps: [], model: last?.model ?? null, cost_usd: 0 }
                if (only.size) r = await mapInBatches(e, week, { state: states.get(e.code), only, mine, names, odds, contextOf: (ids) => mapContext(e, byCode, open, parentMoves, ids) })
                out.cost_usd += r.cost_usd
                if (!r.ok) { out.failed.push({ code: e.code, reason: r.reason }); continue }
                // Ended: one from a question mapped again that it no longer names, or from one no longer open (answered,
                // dropped, asked again). Those of the questions not mapped again stay as they were.
                const now = new Set(r.influences.map(i => i.id))
                const ended = had.filter(i => whose.get(i.from.question) === e.code && ((only.has(i.from.question) && !now.has(i.id)) || !openIds.has(i.from.question))).map(i => ({ ...i, ended: week }))
                if (!only.size && !ended.length) { out.kept += mine.length; continue }
                // What was mapped, question by question: its odds when its influences were drawn.
                const questions = Object.fromEntries(mine.map(q => [q.id, only.has(q.id) ? odds.get(q.id)?.p ?? null : last.questions[q.id]]))
                if (apply) {
                    try {
                        if (r.influences.length || ended.length) await _io.save('influence', [...r.influences, ...ended], { why, run, model: r.model })
                        await _io.save('state', [{ ...states.get(e.code), scored: null, mapped: { gaps: r.gaps, model: r.model, run, questions, neighbours, remapped: only.size, maps: r.maps ?? last?.maps ?? [] } }], { why: 'what it mapped this week', run, model: r.model })
                    } catch (err) { out.failed.push({ code: e.code, reason: `not saved: ${err.message}` }); continue }
                }
                out.mapped++; out.questions += only.size; out.kept += mine.length - only.size
                out.influences += r.influences.length; out.ended += ended.length; out.gaps += r.gaps.length
                if (r.gaps.length) logger.info(LOG, `${e.name}: still wrong after asking again`, { gaps: r.gaps })
            }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, worker))
        logger.info(LOG, 'a round mapped', { entities: round.length, layer: round[0].layer })
    }
    out.failed.sort((a, b) => a.code.localeCompare(b.code))
    return out
}
