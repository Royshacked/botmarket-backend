// STEP 5, ODDS (docs/design/network-architecture.md §8, §9): every open question gets fresh odds every week, not only those
// the news touched. One call per entity prices all its open questions (prompts/network_odds.md), from its NOW, its measured
// series and those above it with their past (§5), and the OUTLOOK of its NEIGHBOURS — never its own (the circle guard, §4).
// For each question the base rate comes first, then the week's news as a change from it. A follow-up's odds assume what it
// hangs under happened; code multiplies the chain in (part 6).
//
// Code holds: one chance per answer, each between 0 and 1, adding up to 1 (a sum a little off is scaled; far off is refused),
// a base rate written, every question priced. A broken answer is asked again once. `runsFor('odds')` independent runs are
// agreed: the median of each answer's chance, scaled to 1; a question needs `neededOf(runs)` runs that priced it.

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
import { neighboursOutlook, outlookLines } from './outlook.js'
import { roundsOf } from './entities.js'
import { daysBetween, refuseRedo } from './windows.js'
import { refOf, answerOf } from './refs.js'

const LOG = '[network.odds]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_odds.md'), LOG)
/** Entities priced at the same time. */
export const CONCURRENCY = 6
/** A sum of chances this far from 1 is scaled to 1; farther, it is refused. */
export const SUM_SLACK = 0.05

const _io = {
    call: (args) => callStructured(args),
    system: () => _system(),
    read: (...a) => read(...a), save: (...a) => save(...a), series: (ids, asOf) => readSeries(ids, asOf),
}
export function _setIO(io) { Object.assign(_io, io) }

const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const str = { type: 'string' }
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const list = (properties) => ({ type: 'array', items: obj(properties) })
const round = (x) => Math.round(x * 1000) / 1000

/** The answer's schema. Pure. */
export const oddsSchema = () => obj({ odds: list({ question: str, base_rate: str, reasoning: str, p: list({ answer: str, p: { type: 'number' } }) }) })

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

/** One question to price, in lines: its reference, date, chain and answers. Pure. */
function questionLines(ref, q, week, byId) {
    const chain = chainOf(q, byId).reverse()
    return [`${ref}. by ${q.by} (${daysBetween(week, q.by)} days; date ${q.date ?? 'set'}${q.decided_by ? `: ${q.decided_by}` : ''})${q.timing ? ' TIMING' : ''}`,
        ...chain.map(c => `    IF "${c.q.text}" → ${c.answer?.label ?? '?'}`),
        `    ${q.text}`, `    today: ${q.today ?? 'unknown'}`,
        ...q.answers.map(a => `    - ${a.key}: ${a.label}${a.key === q.as_today ? ' [as today]' : ''}`)]
}

/**
 * The user message, the same for every kind. `questions`: its open questions; `outlooks`: its neighbours' (never its own);
 * `refused`: what the first answer broke. Pure.
 */
export function oddsPrompt(entity, week, { state, measured = [], questions, outlooks = [], names = new Map(), byId = new Map(questions.map(q => [q.id, q])), refused = [] }) {
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK'S DATE: ${week}. Nothing after it exists.`,
        entity.about ? `WHAT IT IS: ${entity.about}` : null, '',
        'ITS STATE:', ...stateLines({ ...state, measured }, names), '',
        `ITS NEIGHBOURS' OUTLOOK (${outlooks.length}):`, ...(outlooks.length ? outlooks.flatMap(o => outlookLines(o, names)) : ['(none yet)']), '',
        `ITS QUESTIONS TO PRICE (${questions.length}):`, ...questions.flatMap((q, i) => questionLines(`Q${i + 1}`, q, week, byId)), '',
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
        priced.set(q.id, { p: Object.fromEntries(q.answers.map(a => [a.key, round(p.get(a.key) / sum)])), base_rate: clean(o.base_rate, 800) })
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
        out.set(id, { p, base_rate: [...got].sort((a, b) => off(a) - off(b))[0].base_rate, runs: got.length })
    }
    return out
}

/**
 * One entity's open questions priced → `{ ok: true, odds: [Odds record], gaps, cost_usd }` or `{ ok: false, reason, cost_usd }`.
 * Each run is asked again once when it broke a rule; what is still wrong is a gap. Never throws.
 */
export async function oddsEntity(entity, week, { state, measured = [], questions, outlooks = [], names = new Map(), byId, run = null }) {
    let cost = 0, model = null
    const runs = runsFor('odds'), needed = neededOf(runs), gaps = []
    const one = async () => {
        let best = null, why = null
        for (let turn = 0; turn < 2 && (!best || best.refused.length); turn++) {
            try {
                const r = await stepCall('odds', { system: _io.system(), schema: oddsSchema(), strict: true, call: _io.call,
                    user: oddsPrompt(entity, week, { state, measured, questions, outlooks, names, byId, refused: best?.refused ?? [] }) })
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
    const odds = [...priced].map(([question, o]) => ({ question, week, p: o.p, base_rate: o.base_rate, runs: o.runs, model, run }))
    return { ok: true, odds, gaps: [...new Set(gaps)], cost_usd: cost }
}

/**
 * The week's odds for `codes` (default: every entity with open questions and a NOW this week), from the top down (roundsOf),
 * so each entity reads the odds just given above it → `{ priced, questions, failed: [{ code, reason }], gaps, cost_usd }`. An
 * entity whose open questions all have odds this week is left alone unless `redo`. Saved as each entity is priced. `apply:
 * false` writes nothing. Never stops on one's failure.
 */
export async function oddsWeek(week, { codes = null, redo = false, apply = true, why = 'the week\'s odds' } = {}) {
    refuseRedo(week, redo)
    const all = await _io.read('entity', { active_until: null }), byCode = new Map(all.map(e => [e.code, e])), names = new Map(all.map(e => [e.code, e.name]))
    const states = new Map((await _io.read('state', { week })).map(s => [s.entity, s]))
    const open = (await _io.read('question', { status: 'open' })).filter(q => q.asked_week <= week)
    const done = new Set((await _io.read('odds', { week })).map(o => o.question))
    const want = all.filter(e => states.has(e.code) && (!codes || codes.includes(e.code))
        && open.some(q => q.entity === e.code && (redo || !done.has(q.id))))
    const ids = new Map(want.map(e => [e.code, seriesOf(e, byCode)]))
    const { measured } = await _io.series([...new Set([...ids.values()].flat())], week)
    const influences = await _io.read('influence', {}), byId = new Map(open.map(q => [q.id, q]))
    const run = `run_${randomUUID()}`, out = { priced: 0, questions: 0, failed: [], gaps: 0, cost_usd: 0 }
    for (const round of roundsOf(want, byCode)) {
        const queue = [...round]
        const worker = async () => {
            for (let e = queue.shift(); e; e = queue.shift()) {
                // Read fresh: the odds just given above it and beside it are in its neighbours' outlook.
                const odds = await _io.read('odds', {})
                const outlooks = neighboursOutlook(e, byCode, week, { questions: open, odds, influences })
                const questions = open.filter(q => q.entity === e.code)
                const r = await oddsEntity(e, week, { state: states.get(e.code), measured: ids.get(e.code).filter(id => measured.has(id)).map(id => measured.get(id)),
                    questions, outlooks, names, byId, run })
                out.cost_usd += r.cost_usd
                if (!r.ok) { out.failed.push({ code: e.code, reason: r.reason }); continue }
                if (apply) {
                    try { await _io.save('odds', r.odds, { why, run, model: r.odds[0]?.model ?? null }) } catch (err) { out.failed.push({ code: e.code, reason: `not saved: ${err.message}` }); continue }
                }
                out.priced++; out.questions += r.odds.length; out.gaps += r.gaps.length
                if (r.gaps.length) logger.info(LOG, `${e.name}: still wrong after asking again`, { gaps: r.gaps })
            }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, worker))
        logger.info(LOG, 'a round priced', { entities: round.length, layer: round[0].layer })
    }
    out.failed.sort((a, b) => a.code.localeCompare(b.code))
    return out
}
