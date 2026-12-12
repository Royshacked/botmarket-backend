// A GROUP'S OWN QUESTIONS (docs/design/network-architecture.md §9 step 3; 2026-12-11): what decides an industry or a theme
// that nobody above it asks. askOwn(): one structured call (prompts/situation_ask_own.md) on its state; CODE holds each
// question to the rules, asks once more when one was broken, and keeps the better answer.
//
// The rules code holds (Roy, 2026-12-11): every question names the answer that means "as today", and that answer pushes
// nothing; something has to push; it is answered within 24 months; and the four places (win / lose, near / far) are each
// filled by a question that can fill them, or carry the reason nothing can.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { realDate, newId } from './model.js'
import { NEAR_MONTHS, asksPerformance } from './grow.js'
import { groupHeader, stateLines } from './groupState.js'
import { logger } from '../logger.service.js'
import { callOf } from '../network/models.js'

const LOG = '[situation.ownQuestions]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/situation_ask_own.md'), LOG)

export const FAR_MONTHS = 24
export const MOVES_TO = Object.freeze(['up', 'down', 'none'])
export const SIZES = Object.freeze(['none', 'small', 'medium', 'large'])
export const PLACE_ANSWERS = Object.freeze(['new', 'existing', 'quiet'])
/** The four places of an entity: which way, and when. */
export const PLACES = Object.freeze([['win', 'near'], ['lose', 'near'], ['win', 'far'], ['lose', 'far']])

const _io = {
    call: (args) => callStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: () => _system(),
}
export function _setIO(io) { Object.assign(_io, io) }

const str = { type: 'string' }, one = (xs) => ({ type: 'string', enum: [...xs] })
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const list = (properties) => ({ type: 'array', items: obj(properties) })
const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
/** Months from one day to another, with the fraction. Pure. */
const monthsTo = (from, to) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (864e5 * 30.4375)

/** The answer's schema. Pure. */
export const askSchema = () => obj({
    questions: list({ question: str, driver: str, today: str, options: list({ key: str, label: str, moves: one(MOVES_TO), size: one(SIZES) }), as_today: str, by: str, why: str }),
    places: list({ side: one(['win', 'lose']), window: one(['near', 'far']), answer: one(PLACE_ANSWERS), question: { type: ['integer', 'null'] }, why: str }),
})

/** The questions already asked, numbered as the model sees them: the group's own open ones, then the others'. Pure. */
function askedLines(own, others) {
    const line = (q, n, from = '') => `${n}. ${from}${q.question} (by ${q.resolve_by ?? 'no date'}; ${q.options.map(o => o.label).join(' / ')})`
    return [`ITS OWN QUESTIONS STILL OPEN (${own.length}):`, ...(own.length ? own.map((q, i) => line(q, i + 1)) : ['(none)']), '',
        `ASKED ELSEWHERE, REACHING IT (${others.length}):`, ...(others.length ? others.map((q, i) => line(q, own.length + i + 1, `[${q.from}] `)) : ['(none)'])]
}

/** The user message. `refused`: what the first answer broke, on the second. Pure. */
export function askPrompt(g, asOf, state, { own = [], others = [], refused = [] } = {}) {
    return [...groupHeader(g, asOf), '', `ITS STATE (${state.as_of}):`, ...stateLines(state), '', ...askedLines(own, others), '',
        ...(refused.length ? ['YOUR LAST ANSWER BROKE THESE RULES. Write the WHOLE answer again, with these put right:', ...refused.map(r => `- ${r}`), ''] : []),
        "Write the group's own questions and its four places."].join('\n')
}

/** One written question held to the rules → `{ ok: true, value }` or `{ ok: false, reason }`. Pure. */
export function checkOwn(q, asOf) {
    const no = (reason) => ({ ok: false, reason })
    const question = clean(q?.question), options = (q?.options ?? []).map(o => ({ key: clean(o?.key, 60), label: clean(o?.label, 300), moves: o?.moves, size: o?.size }))
    if (!question) return no('it has no text')
    if (asksPerformance(question)) return no('it asks whether the group beats the market, which the forecast answers')
    if (options.length < 2 || options.some(o => !o.key || !o.label || !MOVES_TO.includes(o.moves) || !SIZES.includes(o.size))) return no('it needs 2 to 4 full answers')
    if (new Set(options.map(o => o.key)).size !== options.length) return no('two answers have the same key')
    const today = options.find(o => o.key === clean(q.as_today, 60))
    if (!today) return no('`as_today` is not the key of one of its answers')
    if (today.moves !== 'none') return no(`its "as today" answer ("${today.label}") pushes ${today.moves}; as today pushes nothing`)
    if (!options.some(o => o.moves !== 'none' && o.size !== 'none')) return no('none of its answers moves the group')
    if (!realDate(q.by) || q.by <= asOf) return no('`by` is not a day after the as-of date')
    const months = monthsTo(asOf, q.by)
    if (months > FAR_MONTHS + 1) return no(`it is answered more than ${FAR_MONTHS} months out`)
    // An answer that moves nothing has no size, and one with no size moves nothing.
    const still = (o) => o.moves === 'none' || o.size === 'none'
    return { ok: true, value: { question, driver: clean(q.driver, 120), today: clean(q.today), as_today: today.key, resolve_by: q.by, months: Math.round(months * 10) / 10, why: clean(q.why),
        options: options.map(o => (still(o) ? { ...o, moves: 'none', size: 'none' } : o)) } }
}

/**
 * The four places read against the questions → `[{ side, window, answer, question_id, why, filled, reason? }]`, always four.
 * `named(answer, n)`: the question a place names. A new question fills a place only if one of its answers moves the group
 * that way and, for FAR, it is answered past the near window; an existing one is taken at its word (its effects are mapped
 * apart). Quiet needs its reason. Pure.
 */
export function readPlaces(places, named) {
    return PLACES.map(([side, window]) => {
        const p = (places ?? []).find(x => x?.side === side && x?.window === window), why = clean(p?.why)
        const none = (reason) => ({ side, window, answer: p?.answer ?? null, question_id: null, why, filled: false, reason })
        if (!p) return none('it was not answered')
        if (p.answer === 'quiet') return why ? { side, window, answer: 'quiet', question_id: null, why, filled: true } : none('quiet without a reason')
        const q = named(p.answer, p.question), way = side === 'win' ? 'up' : 'down'
        if (!q) return none(`it names no ${p.answer} question that stands`)
        if (p.answer === 'new' && !q.options.some(o => o.moves === way)) return none(`no answer of "${q.question.slice(0, 80)}" moves the group ${way}`)
        if (p.answer === 'new' && window === 'far' && q.months <= NEAR_MONTHS) return none(`"${q.question.slice(0, 80)}" is answered within ${NEAR_MONTHS} months: that is the near window`)
        return { side, window, answer: p.answer, question_id: q.question_id, why, filled: true }
    })
}

/** One answer → `{ questions, places, refused: [text] }`. Pure but for the new ids. */
export function readAsked(data, asOf, { own = [], others = [] } = {}) {
    const refused = [], written = new Map(), asked = [...own, ...others]
    const same = (text) => clean(text).toLowerCase(), seen = new Set(asked.map(q => same(q.question)))
    for (const [i, q] of (data?.questions ?? []).entries()) {
        const c = checkOwn(q, asOf), name = `Question ${i + 1} ("${clean(q?.question, 80)}")`
        if (!c.ok) refused.push(`${name}: ${c.reason}.`)
        else if (seen.has(same(c.value.question))) refused.push(`${name} is already asked.`)
        else { seen.add(same(c.value.question)); written.set(i + 1, { question_id: newId('own'), ...c.value }) }
    }
    const places = readPlaces(data?.places, (answer, n) => (answer === 'new' ? written.get(n) : asked[n - 1]))
    for (const p of places) if (!p.filled) refused.push(`The place ${p.side} / ${p.window}: ${p.reason}.`)
    return { questions: [...written.values()], places, refused }
}

/** Is answer `a` better than `b`: more places filled, then less refused? Pure. */
function better(a, b) {
    const filled = (x) => x.places.filter(p => p.filled).length
    return filled(a) !== filled(b) ? filled(a) > filled(b) : a.refused.length < b.refused.length
}

/**
 * A group's new questions → `{ ok: true, questions, places, gaps, cost_usd }` or `{ ok: false, reason, cost_usd }`. An answer
 * that broke a rule, or none, is asked again ONCE; the better one is kept and what is still wrong is a gap. `own`: its open
 * questions; `others`: those asked elsewhere that reach it, each with `from` (whose it is). Never throws.
 */
export async function askOwn(g, asOf, state, { own = [], others = [] } = {}) {
    let cost = 0, payer = null, best = null, why = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    for (let turn = 0; turn < 2 && (!best || best.refused.length); turn++) {
        try {
            const r = await _io.call({ ...callOf('ask_own'), systemPrompt: _io.system(), user: askPrompt(g, asOf, state, { own, others, refused: best?.refused ?? [] }), schema: askSchema(),
                onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
            if (!r?.data) { why = `no answer (${r?.stopReason ?? 'unknown'})`; continue }
            const a = readAsked(r.data, asOf, { own, others })
            if (!best || better(a, best)) best = a
        } catch (err) { why = err.message }
    }
    if (!best) {
        logger.warn(LOG, `${g.name}: its questions were not written`, { error: why })
        return { ok: false, reason: `the question call failed: ${why}`, cost_usd: cost }
    }
    return { ok: true, questions: best.questions, places: best.places, gaps: best.refused, cost_usd: cost }
}
