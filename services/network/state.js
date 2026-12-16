// STEP 3, THE STATE (docs/design/network-architecture.md §4, §9): an entity's NOW for the week — what is happening, what decides
// it, what is undecided — written by a model from its last NOW, its news and what was answered; its measured levels and its
// parents' moves added by code. The same for every kind (one prompt, prompts/network_state.md): only the words about what it is
// come from its kind's entry; a kind without a NOW (`hasState: false`, the index) is not written.
//
// An entity with no news and nothing answered keeps its last NOW, said by code ("nothing new since"); no model is asked.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { randomUUID } from 'crypto'
import { callStructured } from '../llmStructured.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { stepCall } from './call.js'
import { KINDS } from './kinds.js'
import { TAGS } from './records.js'
import { read, save } from './store.js'
import { readWeek } from './read.js'
import { articleLines, isNoise } from './news.js'
import { measuredText } from './series.js'
import { readMoves, parentMovesOf, moveLine } from './moves.js'
import { refuseRedo } from './windows.js'
import { memoryBlock } from './memory.js'

const LOG = '[network.state]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_state.md'), LOG)
/** States written at the same time. */
export const CONCURRENCY = 6

const _io = {
    call: (args) => callStructured(args),
    system: () => _system(),
    read: (...a) => read(...a), save: (...a) => save(...a), readWeek: (...a) => readWeek(...a), moves: () => readMoves(),
    // THE MEMORY (memory.js, §9d): each entity's dated past, as lines. A failed read is none.
    memory: async (codes, week) => (await import('./memory.js')).memoryLinesOf(codes, week),
}
export function _setIO(io) { Object.assign(_io, io) }

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const str = { type: 'string' }, cites = { type: 'array', items: { type: 'integer' } }
const list = (properties) => ({ type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } })

/** The answer's schema. Pure. */
export const stateSchema = () => ({
    type: 'object', additionalProperties: false, required: ['happening', 'decides', 'undecided'],
    properties: {
        happening: list({ text: str, as_of: str, cites, tag: { type: 'string', enum: [...TAGS] } }),
        decides: list({ driver: str, today: str, up_if: str, down_if: str, cites }),
        undecided: list({ text: str, when: str, cites }),
    },
})

/** A NOW in plain lines, as the next steps and the next week read it. Pure. */
export const nowLines = (now) => [
    'What is happening:', ...now.happening.map(i => `- ${i.as_of} [${i.tag}] ${i.text}`),
    'What decides it:', ...now.decides.map(d => `- ${d.driver}. Today: ${d.today} Up if: ${d.up_if} Down if: ${d.down_if}`),
    'Undecided:', ...(now.undecided.length ? now.undecided.map(u => `- ${u.text} (${u.when})`) : ['- nothing']),
]

/** A State in plain lines: its NOW, then its measures and its moves, by code. `names`: Map(code → name). Pure. */
export function stateLines(state, names = new Map()) {
    const measured = measuredText(state.measured)
    return [`AS OF ${state.week}${state.nothing_new_since ? ` (nothing new since ${state.nothing_new_since})` : ''}:`, ...nowLines(state.now),
        ...(measured ? [measured] : []), ...(state.parent_moves.length ? ['HOW IT MOVES WITH WHAT IS ABOVE IT (code):', ...state.parent_moves.map(m => `- ${moveLine(m, names.get(m.with))}`)] : [])]
}

/** An answered question in one line. Pure. */
const answeredLine = (q) => `- ${q.answered.on}: "${q.text}" was answered: ${q.answers.find(a => a.key === q.answered.answer)?.label ?? q.answered.answer}.`

/**
 * The user message, the same for every kind. `read`: step 1's for this entity; `last`: its last State or null; `answered`: its
 * questions answered since. Pure.
 */
export function statePrompt(entity, week, { articles, measured = [], parentMoves = [], last = null, answered = [], gaps = [], names = new Map(), memory = [] }) {
    const measures = measuredText(measured)
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK'S DATE: ${week}. Nothing after it exists.`,
        entity.about ? `WHAT IT IS: ${entity.about}` : null, '',
        ...(measures ? [measures, ''] : []),
        ...(parentMoves.length ? ['HOW IT MOVES WITH WHAT IS ABOVE IT (code, facts):', ...parentMoves.map(m => `- ${moveLine(m, names.get(m.with))}`), ''] : []),
        ...memoryBlock(memory),
        ...(last ? [`ITS LAST NOW (${last.week}):`, ...nowLines(last.now), ''] : []),
        ...(answered.length ? ['ANSWERED SINCE (now facts):', ...answered.map(answeredLine), ''] : []),
        ...(gaps.length ? [`MISSING FROM THE NEWS (say nothing that depends on these): ${gaps.join('; ')}`] : []),
        `THE ARTICLES (${articles.length}, cite by number):`, articles.length ? articleLines(articles) : '(none)', '', 'Write its NOW.'].filter(x => x !== null).join('\n')
}

/**
 * The model's answer held to the rules → `{ now, dropped }`: a cite is a real article's, a date is real and not after the week,
 * a statement with no text goes. Each item keeps the links it rests on, so the NOW stands without its articles. Pure.
 */
export function shapeNow(data, week, articles) {
    let dropped = 0
    const rests = (ns) => [...new Set(ns ?? [])].map(n => articles[n - 1]).filter(Boolean).slice(0, 4)
    const sources = (ns) => rests(ns).map(a => ({ title: a.title.slice(0, 160), source: a.source, on: a.published_at.slice(0, 10), url: a.url }))
    const keep = (xs, field, shape) => (Array.isArray(xs) ? xs : []).map(x => (clean(x?.[field]) ? shape(x) : (dropped++, null))).filter(Boolean)
    const happening = keep(data?.happening, 'text', (i) => {
        const told = rests(i.cites).map(a => a.published_at.slice(0, 10)).sort().at(-1)
        const day = isDay(i.as_of) ? i.as_of : told ?? week
        return { text: clean(i.text), as_of: day > week ? week : day, tag: TAGS.includes(i.tag) ? i.tag : 'reading', sources: sources(i.cites) }
    })
    const decides = keep(data?.decides, 'driver', (d) => ({ driver: clean(d.driver, 120), today: clean(d.today), up_if: clean(d.up_if), down_if: clean(d.down_if), sources: sources(d.cites) }))
    const undecided = keep(data?.undecided, 'text', (u) => ({ text: clean(u.text), when: clean(u.when, 160) || 'no date', sources: sources(u.cites) }))
    return { now: { happening, decides, undecided }, dropped }
}

/**
 * One entity's State for the week → `{ ok: true, state, gaps, cost_usd }` or `{ ok: false, reason, gaps, cost_usd }`. `got`: step
 * 1's read of it `{ articles, measured, gaps }` (its measures: only its OWN series are kept in its state); `moves` its parents'
 * moves. With no news and nothing answered, its last NOW is kept by code. Never throws.
 */
export async function writeState(entity, week, { got, last = null, answered = [], moves = [], names = new Map(), run = null, memory = [] }) {
    let cost = 0
    const own = new Set(entity.sources.series), measured = got.measured.filter(m => own.has(m.id))
    const base = { entity: entity.code, week, measured, parent_moves: moves, run }
    const articles = got.articles.filter(a => !isNoise(a.title)), gaps = [...got.gaps]
    if (!articles.length && !answered.length && last) {
        return { ok: true, state: { ...base, now: last.now, nothing_new_since: last.nothing_new_since ?? last.week, model: null }, gaps, cost_usd: 0 }
    }
    try {
        const r = await stepCall('state', { system: _io.system(), schema: stateSchema(), call: _io.call,
            user: statePrompt(entity, week, { articles, measured, parentMoves: moves, last, answered, gaps, names, memory }) })
        cost = r.cost_usd
        if (!r.data) return { ok: false, reason: `the state call returned no answer (${r?.stopReason ?? 'unknown'})`, gaps, cost_usd: cost }
        const { now, dropped } = shapeNow(r.data, week, articles)
        if (!now.happening.length || !now.decides.length) return { ok: false, reason: 'the NOW came back empty', gaps, cost_usd: cost }
        if (dropped) gaps.push(`${dropped} statements without text were dropped`)
        return { ok: true, state: { ...base, now, nothing_new_since: null, model: r.model }, gaps, cost_usd: cost }
    } catch (err) {
        cost = err.cost_usd ?? cost
        logger.warn(LOG, `${entity.name}: the NOW was not written`, { error: err.message })
        return { ok: false, reason: err.message, gaps, cost_usd: cost }
    }
}

/** Each entity's last State before the week → `Map(code → state)`. Pure. */
export function lastStates(states, week) {
    const last = new Map()
    for (const s of states) if (s.week < week && (!last.has(s.entity) || last.get(s.entity).week < s.week)) last.set(s.entity, s)
    return last
}

/** The layers in the order the week runs them: the top first (§9). Pure. */
export const layersOf = (entities) => [...new Set(entities.map(e => e.layer))].sort((a, b) => a - b)

/**
 * The week's States for `codes` (default: every active entity whose kind writes one), layer by layer from the top → `{ written,
 * kept, failed: [{ code, reason }], cost_usd }`. One already written for the week is left alone unless `redo`. `apply: false`
 * writes nothing. `read`: the week already read (step 1, Map(code → read)), else it is read here. Never stops on one entity's failure.
 */
export async function stateWeek(week, { codes = null, redo = false, apply = true, read: given = null, why = 'the week\'s NOW' } = {}) {
    refuseRedo(week, redo)
    const all = await _io.read('entity', { active_until: null }), byCode = new Map(all.map(e => [e.code, e])), names = new Map(all.map(e => [e.code, e.name]))
    const states = await _io.read('state', {})
    const done = new Set(states.filter(s => s.week === week).map(s => s.entity)), last = lastStates(states, week)
    const want = all.filter(e => KINDS[e.kind].hasState && (!codes || codes.includes(e.code)) && (redo || !done.has(e.code)))
    const questions = want.length ? await _io.read('question', { status: 'answered', entity: { $in: want.map(e => e.code) } }) : []
    const moves = await _io.moves(), run = `run_${randomUUID()}`, out = { written: 0, kept: 0, failed: [], cost_usd: 0 }
    const memory = want.length ? await _io.memory(want.map(e => e.code), week).catch(() => new Map()) : new Map()
    for (const layer of layersOf(want)) {
        const these = want.filter(e => e.layer === layer)
        // `read`: step 1 already run by the week (week.js), shared with step 2; else read here.
        const { read: got, cost_usd } = given ? { read: given, cost_usd: 0 } : await _io.readWeek(these, week, { byCode, lastWeeks: new Map([...last].map(([c, s]) => [c, s.week])) })
        out.cost_usd += cost_usd
        const queue = [...these]
        let saved = 0
        const worker = async () => {
            for (let e = queue.shift(); e; e = queue.shift()) {
                const prior = last.get(e.code) ?? null
                // Answered since its last NOW: by the week the answer was RECORDED (the checks can agree a week after the day it happened).
                const answered = questions.filter(q => q.entity === e.code && q.answered.on <= week && (!prior || (q.answered.week ?? q.answered.on) > prior.week))
                const r = await writeState(e, week, { got: got.get(e.code), last: prior, answered, moves: parentMovesOf(e, moves), names, run, memory: memory.get(e.code) ?? [] })
                out.cost_usd += r.cost_usd
                if (!r.ok) { out.failed.push({ code: e.code, reason: r.reason }); continue }
                // Saved as soon as it is written: a run that stops halfway keeps what it paid for.
                if (apply) {
                    try { await _io.save('state', [r.state], { why, run, model: r.state.model }) } catch (err) { out.failed.push({ code: e.code, reason: `not saved: ${err.message}` }); continue }
                    saved++
                }
                if (r.state.nothing_new_since) out.kept++; else out.written++
            }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, worker))
        logger.info(LOG, `layer ${layer}: the NOW written`, { entities: these.length, saved })
    }
    out.failed.sort((a, b) => a.code.localeCompare(b.code))
    return out
}
