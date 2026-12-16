// STEP 5, ODDS (docs/design/network-architecture.md §8, §9): every open question gets fresh odds every week, not only those
// the news touched. One call per entity prices all its open questions (prompts/network_odds.md), from its NOW, its measured
// series and those above it with their past (§5), and the OUTLOOK of its NEIGHBOURS — never its own (the circle guard, §4).
// For each question the base rate comes first, then the week's news as a change from it. A follow-up's odds assume what it
// hangs under happened; code multiplies the chain in (part 6).
//
// Code holds: one chance per answer, each between 0 and 1, adding up to 1 (a sum a little off is scaled; far off is refused),
// a base rate written, every question priced. A broken answer is asked again once. `runsFor('odds')` independent runs are
// agreed: the median of each answer's chance, scaled to 1; a question needs `neededOf(runs)` runs that priced it.
//
// THE WEEK IS AN UPDATE (§9a; Roy, 2026-12-15: "we need to anchor all things - weekly run isn't re mapping everything, it's
// an update"). Every odds record carries its ANCHOR (`anchor_week`: when its numbers were last set) and what its entity SAW
// of its neighbours then (`seen`: their near / far chances). A week prices a question only when there is a reason: new (no
// odds yet), something dated after its anchor in its entity's NOW, its date close (TIME_DAYS: time alone moves it), a
// neighbour that moved (the ripple, ripple.js), or `redo`. Every other question is CARRIED: last week's numbers, no call.
// A priced question sees its last odds; a move needs `changed` (what moved it), and a move inside DEAD_BAND stays at the
// anchor: the same questions priced a day apart with nothing new moved 3.4 points at the median (2026-12-11 / 12).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { randomUUID } from 'crypto'
import { callStructured } from '../llmStructured.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { runsFor, neededOf } from './models.js'
import { stepCall } from './call.js'
import { KINDS } from './kinds.js'
import { read, save } from './store.js'
import { seriesOf } from './read.js'
import { readSeries } from './series.js'
import { stateLines } from './state.js'
import { neighboursOutlook, outlookLines, latestOdds } from './outlook.js'
import { roundsOf, neighboursOf } from './entities.js'
import { daysBetween, refuseRedo } from './windows.js'
import { refOf, answerOf } from './refs.js'
import { memoryBlock } from './memory.js'

const LOG = '[network.odds]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_odds.md'), LOG)
/** Entities priced at the same time. */
export const CONCURRENCY = 6
/** A sum of chances this far from 1 is scaled to 1; farther, it is refused. */
export const SUM_SLACK = 0.05
/** A re-priced question whose answers all move less than this keeps its anchor (§9a: within the measured noise). A setting. */
export const DEAD_BAND = 0.04
/** A question decided within this many days is priced every week: time alone moves it (§9a). */
export const TIME_DAYS = 30

const _io = {
    call: (args) => callStructured(args),
    system: () => _system(),
    read: (...a) => read(...a), save: (...a) => save(...a), series: (ids, asOf) => readSeries(ids, asOf),
    // THE MEMORY (memory.js, §9d): each entity's dated past, as lines. A failed read is none.
    memory: async (codes, week) => (await import('./memory.js')).memoryLinesOf(codes, week),
    // A COMPANY'S NUMBERS (factSheet.js, §9e): its quarters, its next report and the Street's path, as lines. A failed read is none.
    numbers: async (entities, week) => (await import('./factSheet.js')).sheetLinesOf(entities, week, KINDS),
}
export function _setIO(io) { Object.assign(_io, io) }

const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const str = { type: 'string' }
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const list = (properties) => ({ type: 'array', items: obj(properties) })
const round = (x) => Math.round(x * 1000) / 1000

/** The answer's schema. Pure. */
export const oddsSchema = () => obj({ odds: list({ question: str, base_rate: str, reasoning: str, changed: str, p: list({ answer: str, p: { type: 'number' } }) }) })

/** The chain a follow-up hangs under, nearest first → `[{ q, answer }]`. `byId`: Map(id → question). Pure. */
export function chainOf(q, byId) {
    const out = [], seen = new Set()
    for (let at = q; at?.after && !seen.has(at.id);) {
        seen.add(at.id)
        const up = byId.get(at.after.question)
        if (!up) break
        out.push({ q: up, answer: up.answers.find(a => a.key === at.after.answer) })
        at = up
    }
    return out
}

/** One question to price, in lines: its reference, date, chain, answers and its LAST odds (§9a). Pure. */
function questionLines(ref, q, week, byId, last = null) {
    const chain = chainOf(q, byId).reverse()
    const was = last?.p ? `    LAST ODDS (set ${anchorOf(last)}): ${q.answers.map(a => `${a.key} ${Math.round((last.p[a.key] ?? 0) * 100)}%`).join(' · ')}` : null
    return [`${ref}. by ${q.by} (${daysBetween(week, q.by)} days; date ${q.date ?? 'set'}${q.decided_by ? `: ${q.decided_by}` : ''})${q.timing ? ' TIMING' : ''}`,
        ...chain.map(c => `    IF "${c.q.text}" → ${c.answer?.label ?? '?'}`),
        `    ${q.text}`, `    today: ${q.today ?? 'unknown'}`,
        ...q.answers.map(a => `    - ${a.key}: ${a.label}${a.key === q.as_today ? ' [as today]' : ''}`),
        ...(was ? [was] : [])]
}

/**
 * The user message, the same for every kind. `questions`: its open questions; `outlooks`: its neighbours' (never its own);
 * `refused`: what the first answer broke. Pure.
 */
export function oddsPrompt(entity, week, { state, measured = [], questions, outlooks = [], names = new Map(), byId = new Map(questions.map(q => [q.id, q])), refused = [], last = new Map(), moved = [], memory = [], numbers = [] }) {
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK'S DATE: ${week}. Nothing after it exists.`,
        entity.about ? `WHAT IT IS: ${entity.about}` : null, '',
        'ITS STATE:', ...stateLines({ ...state, measured }, names), '',
        // ITS PAST, a base rate (§9d): its record against the Street, what moved it and how much.
        ...memoryBlock(memory),
        ...numbers,
        `ITS NEIGHBOURS' OUTLOOK (${outlooks.length}):`, ...(outlooks.length ? outlooks.flatMap(o => outlookLines(o, names)) : ['(none yet)']), '',
        ...(moved.length ? ['WHAT MOVED AROUND IT SINCE ITS ODDS WERE SET (code):', ...moved.map(m => `- ${m}`), ''] : []),
        `ITS QUESTIONS TO PRICE (${questions.length}):`, ...questions.flatMap((q, i) => questionLines(`Q${i + 1}`, q, week, byId, last.get(q.id) ?? null)), '',
        ...(refused.length ? ['YOUR LAST ANSWER BROKE THESE RULES. Write the WHOLE answer again, with these put right:', ...refused.map(r => `- ${r}`), ''] : []),
        'Give the odds of every question: its base rate first, then this week.'].filter(x => x !== null).join('\n')
}

/**
 * One answer held to the rules → `{ priced: Map(id → { p, base_rate }), refused: [text] }`. `questions`: in the order the
 * model saw them (Q1 first). Pure.
 */
export function readOdds(data, questions) {
    const refused = [], priced = new Map()
    const given = new Map((Array.isArray(data?.odds) ? data.odds : []).map(o => [refOf(o?.question, 'Q')?.n, o]))
    questions.forEach((q, i) => {
        const ref = `Q${i + 1}`, o = given.get(i + 1), name = `${ref} ("${clean(q.text, 70)}")`
        if (!o) { refused.push(`${name} has no odds.`); return }
        const p = new Map((Array.isArray(o.p) ? o.p : []).map(x => [answerOf(q, x?.answer)?.key, x?.p]))
        const missing = q.answers.filter(a => !(typeof p.get(a.key) === 'number' && p.get(a.key) >= 0 && p.get(a.key) <= 1))
        if (missing.length) { refused.push(`${name}: no chance between 0 and 1 for ${missing.map(a => `"${a.key}"`).join(', ')}.`); return }
        const sum = q.answers.reduce((s, a) => s + p.get(a.key), 0)
        if (Math.abs(sum - 1) > SUM_SLACK) { refused.push(`${name}: its chances add up to ${round(sum)}, not 1.`); return }
        if (!clean(o.base_rate)) { refused.push(`${name}: no base rate.`); return }
        priced.set(q.id, { p: Object.fromEntries(q.answers.map(a => [a.key, round(p.get(a.key) / sum)])), base_rate: clean(o.base_rate, 800), changed: clean(o.changed, 400) })
    })
    return { priced, refused }
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/**
 * Independent runs agreed → `Map(id → { p, base_rate, runs })`: a question priced by at least `needed` runs gets the median of
 * each answer's chance, scaled to add up to 1, and the base rate of the run nearest that median. Pure.
 */
export function agreeOdds(runs, needed) {
    const out = new Map(), ids = new Set(runs.flatMap(r => [...r.keys()]))
    for (const id of ids) {
        const got = runs.map(r => r.get(id)).filter(Boolean)
        if (got.length < needed) continue
        const keys = Object.keys(got[0].p), mid = Object.fromEntries(keys.map(k => [k, median(got.map(g => g.p[k]))]))
        const sum = keys.reduce((s, k) => s + mid[k], 0) || 1
        const p = Object.fromEntries(keys.map(k => [k, round(mid[k] / sum)]))
        const off = (g) => keys.reduce((s, k) => s + Math.abs(g.p[k] - p[k]), 0)
        const nearest = [...got].sort((a, b) => off(a) - off(b))[0]
        out.set(id, { p, base_rate: nearest.base_rate, changed: nearest.changed ?? '', runs: got.length })
    }
    return out
}

// ─── THE ANCHORS (§9a) — pure ───────────────────────────────────────────────────────────────────────────────────────

/** When an odds record's numbers were last SET (a carried or kept record keeps its anchor). Pure. */
export const anchorOf = (o) => o?.anchor_week ?? o?.week ?? null

/** An entity's score as the ripple compares it → `[near win, near lose, far win, far lose]` at the smallest size, or null. Pure. */
export function snapOf(scored) {
    if (!scored) return null
    const at = (w, side) => (w?.[side]?.[0] == null ? null : round(w[side][0]))
    return [at(scored.near, 'win'), at(scored.near, 'lose'), at(scored.far, 'win'), at(scored.far, 'lose')]
}

/** What an entity sees of its neighbours when it is priced → `{ code: snapOf }`. `scored`: Map(code → latest scored). Pure. */
export function seenOf(entity, byCode, scored) {
    return Object.fromEntries(neighboursOf(entity, byCode).map(c => [c, snapOf(scored.get(c))]))
}

/**
 * Which of an entity's questions to price this week (§9a) → `{ price: [q], carry: [q] }`. A question is priced when it has no
 * odds yet, `redo`, the entity is RECHECKED (a neighbour moved: the ripple), its date is within TIME_DAYS, or its entity's
 * NOW holds an item dated after its anchor. Every other question is carried. `prior`: Map(id → its latest odds before the
 * week). Pure.
 */
export function toPrice(questions, { prior, state, week, redo = false, recheck = false }) {
    const price = [], carry = []
    const items = state?.now?.happening ?? []
    for (const q of questions) {
        const last = prior.get(q.id), anchor = anchorOf(last)
        const why = redo || recheck || !last?.p
            || (q.by && daysBetween(week, q.by) <= TIME_DAYS)
            || items.some(i => i.as_of && anchor && i.as_of > anchor)
        ;(why ? price : carry).push(q)
    }
    return { price, carry }
}

/**
 * A priced question against its anchor (§9a) → the record to save. No last odds: set now. A move with no `changed`, or every
 * answer inside DEAD_BAND: the last odds stand, anchored where they were (the check is told it). Otherwise the new odds,
 * anchored this week. `seen`: what its entity saw. Pure.
 */
export function settle(o, last, week, seen = null) {
    if (!last?.p) return { ...o, anchor_week: week, seen }
    const keys = Object.keys(o.p), moved = keys.some(k => Math.abs(o.p[k] - (last.p[k] ?? 0)) >= DEAD_BAND - 1e-9)
    if (!moved || !String(o.changed ?? '').trim()) {
        return { ...o, p: { ...last.p }, base_rate: last.base_rate ?? o.base_rate, anchor_week: anchorOf(last), seen, kept: true,
            changed: moved ? '' : o.changed ?? '' }
    }
    return { ...o, anchor_week: week, seen }
}

/** A question carried with no call → its record this week: the last odds, anchor and what was seen, unchanged. Pure. */
export const carried = (last, week, run) => ({ question: last.question, week, p: { ...last.p }, base_rate: last.base_rate, runs: 0, model: last.model ?? null,
    run, anchor_week: anchorOf(last), seen: last.seen ?? null, carried: true, changed: '' })

/**
 * One entity's open questions priced → `{ ok: true, odds: [Odds record], gaps, cost_usd }` or `{ ok: false, reason, cost_usd }`.
 * Each run is asked again once when it broke a rule; what is still wrong is a gap. Never throws.
 */
export async function oddsEntity(entity, week, { state, measured = [], questions, outlooks = [], names = new Map(), byId, run = null, last = new Map(), moved = [], memory = [], numbers = [] }) {
    let cost = 0, model = null
    const runs = runsFor('odds'), needed = neededOf(runs), gaps = []
    const one = async () => {
        let best = null, why = null
        for (let turn = 0; turn < 2 && (!best || best.refused.length); turn++) {
            try {
                const r = await stepCall('odds', { system: _io.system(), schema: oddsSchema(), strict: true, call: _io.call,
                    user: oddsPrompt(entity, week, { state, measured, questions, outlooks, names, byId, refused: best?.refused ?? [], last, moved, memory, numbers }) })
                cost += r.cost_usd; model = r.model
                if (!r.data) { why = `no answer (${r.stopReason ?? 'unknown'})`; continue }
                const a = readOdds(r.data, questions)
                if (!best || a.priced.size > best.priced.size) best = a
            } catch (err) { cost += err.cost_usd ?? 0; why = err.message }
        }
        if (!best) { gaps.push(`a run failed: ${why}`); return new Map() }
        gaps.push(...best.refused)
        return best.priced
    }
    const priced = agreeOdds(await Promise.all(Array.from({ length: runs }, one)), needed)
    if (!priced.size) return { ok: false, reason: gaps.at(-1) ?? 'no odds', cost_usd: cost }
    for (const q of questions) if (!priced.has(q.id)) gaps.push(`"${clean(q.text, 70)}" has no odds from ${needed} run${needed === 1 ? '' : 's'}`)
    const odds = [...priced].map(([question, o]) => ({ question, week, p: o.p, base_rate: o.base_rate, runs: o.runs, model, run, changed: o.changed ?? '' }))
    return { ok: true, odds, gaps: [...new Set(gaps)], cost_usd: cost }
}

/**
 * The week's odds for `codes` (default: every entity with open questions and a NOW this week), from the top down (roundsOf),
 * so each entity reads the odds just given above it → `{ priced, carried, kept, moved, questions, failed: [{ code, reason }],
 * gaps, cost_usd }`. AN UPDATE (§9a): each question is priced only with a reason (toPrice), the rest carried with no call; a
 * priced question settles against its anchor (settle). An entity whose open questions all have odds this week is left alone
 * unless `redo` or RECHECKED: `recheck` Map(code → what moved around it, in lines — the ripple's). Saved as each entity is
 * priced. `apply: false` writes nothing. Never stops on one's failure.
 */
export async function oddsWeek(week, { codes = null, redo = false, apply = true, why = 'the week\'s odds', recheck = new Map() } = {}) {
    refuseRedo(week, redo)
    const all = await _io.read('entity', { active_until: null }), byCode = new Map(all.map(e => [e.code, e])), names = new Map(all.map(e => [e.code, e.name]))
    const allStates = await _io.read('state', {})
    const states = new Map(allStates.filter(s => s.week === week).map(s => [s.entity, s]))
    // Each entity's latest score this week or before: what its neighbours see of it.
    const scored = new Map()
    for (const s of [...allStates].filter(x => x.week <= week && x.scored).sort((a, b) => a.week.localeCompare(b.week))) scored.set(s.entity, s.scored)
    const open = (await _io.read('question', { status: 'open' })).filter(q => q.asked_week <= week)
    const allOdds = await _io.read('odds', {})
    const done = new Set(allOdds.filter(o => o.week === week).map(o => o.question))
    const prior = latestOdds(allOdds.filter(o => o.week < week), week)
    const want = all.filter(e => states.has(e.code) && (!codes || codes.includes(e.code))
        && open.some(q => q.entity === e.code && (redo || recheck.has(e.code) || !done.has(q.id))))
    const ids = new Map(want.map(e => [e.code, seriesOf(e, byCode)]))
    const { measured } = await _io.series([...new Set([...ids.values()].flat())], week)
    const influences = await _io.read('influence', {}), byId = new Map(open.map(q => [q.id, q]))
    const run = `run_${randomUUID()}`, out = { priced: 0, carried: 0, kept: 0, moved: 0, questions: 0, failed: [], gaps: 0, cost_usd: 0 }
    const memory = want.length ? await _io.memory(want.map(e => e.code), week).catch(() => new Map()) : new Map()
    const numbers = want.length ? await _io.numbers(want, week).catch(() => new Map()) : new Map()
    for (const round of roundsOf(want, byCode)) {
        const queue = [...round]
        const worker = async () => {
            for (let e = queue.shift(); e; e = queue.shift()) {
                const mine = open.filter(q => q.entity === e.code), again = recheck.has(e.code)
                // A question already priced this week is left as it is, unless redo or rechecked.
                const todo = mine.filter(q => redo || again || !done.has(q.id))
                const { price, carry } = toPrice(todo, { prior, state: states.get(e.code), week, redo, recheck: again })
                const seen = seenOf(e, byCode, scored)
                // A carried record with nothing seen yet (made before §9a) takes what is seen now, so a later move can recheck it.
                const docs = carry.map(q => { const c = carried(prior.get(q.id), week, run); return c.seen ? c : { ...c, seen } })
                if (price.length) {
                    // Read fresh: the odds just given above it and beside it are in its neighbours' outlook.
                    const odds = latestOdds(await _io.read('odds', {}), week)
                    const outlooks = neighboursOutlook(e, byCode, week, { questions: open, odds: [...odds.values()], influences })
                    const r = await oddsEntity(e, week, { state: states.get(e.code), measured: ids.get(e.code).filter(id => measured.has(id)).map(id => measured.get(id)),
                        questions: price, outlooks, names, byId, run, last: prior, moved: recheck.get(e.code) ?? [], memory: memory.get(e.code) ?? [], numbers: numbers.get(e.code) ?? [] })
                    out.cost_usd += r.cost_usd
                    if (!r.ok) { out.failed.push({ code: e.code, reason: r.reason }); if (!docs.length) continue }
                    else {
                        const settled = r.odds.map(o => settle(o, prior.get(o.question), week, seen))
                        out.kept += settled.filter(o => o.kept).length
                        out.moved += settled.filter(o => !o.kept && prior.get(o.question)?.p).length
                        docs.push(...settled)
                        out.gaps += r.gaps.length
                        if (r.gaps.length) logger.info(LOG, `${e.name}: still wrong after asking again`, { gaps: r.gaps })
                    }
                }
                if (!docs.length) continue
                if (apply) {
                    try { await _io.save('odds', docs, { why, run, model: docs.find(d => !d.carried)?.model ?? null }) } catch (err) { out.failed.push({ code: e.code, reason: `not saved: ${err.message}` }); continue }
                }
                out.priced += docs.some(d => !d.carried) ? 1 : 0; out.carried += carry.length; out.questions += docs.length
            }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, worker))
        logger.info(LOG, 'a round priced', { entities: round.length, layer: round[0].layer })
    }
    out.failed.sort((a, b) => a.code.localeCompare(b.code))
    logger.info(LOG, 'the week\'s odds (an update)', { priced: out.priced, carried: out.carried, kept: out.kept, moved: out.moved, cost_usd: out.cost_usd.toFixed(2) })
    return out
}
