// STEP 2, DID IT HAPPEN? (docs/design/network-architecture.md §9): an entity's open questions checked against the week's news
// and its measured levels (prompts/network_answer.md). One that is due (its date came) is answered when the material shows
// what happened; one not due only when the news shows it settled early. CHECKED TWICE: two independent calls must give the
// same answer, else it stays open and is checked again next week.
//
// An answered question becomes part of the NOW (step 3 reads it) and leaves the simulation. Its follow-ups that hang under
// another answer can no longer happen: they are DROPPED, with their own follow-ups. One due and still open is a gap.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { randomUUID } from 'crypto'
import { callStructured } from '../llmStructured.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { stepCall } from './call.js'
import { KINDS } from './kinds.js'
import { read, save } from './store.js'
import { isDay } from './records.js'
import { articleLines } from './news.js'
import { measuredText } from './series.js'
import { refOf, answerOf } from './refs.js'
import { chainOf } from './odds.js'

const LOG = '[network.answered]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_answer.md'), LOG)
/** How many independent calls must agree on an answer. */
export const CHECKS = 2
/** Entities checked at the same time. */
export const CONCURRENCY = 6

const _io = {
    call: (args) => callStructured(args),
    system: () => _system(),
    read: (...a) => read(...a), save: (...a) => save(...a),
}
export function _setIO(io) { Object.assign(_io, io) }

const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const maybe = { type: ['string', 'null'] }
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })

/** The answer's schema. Pure. */
export const answerSchema = () => obj({ answers: { type: 'array', items: obj({ question: { type: 'string' }, answer: maybe, on: maybe, source: maybe }) } })

/** The user message. `read`: step 1's for this entity (`articles`, `measured`). Pure. */
export function answerPrompt(entity, week, { read: got = {}, questions, byId = new Map(questions.map(q => [q.id, q])) }) {
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK'S DATE: ${week}. Nothing after it exists.`, '',
        'THE WEEK\'S NEWS:', ...(got.articles?.length ? articleLines(got.articles) : ['(none)']), '',
        'MEASURED LEVELS:', measuredText(got.measured ?? []) || '(none)', '',
        `ITS OPEN QUESTIONS (${questions.length}):`,
        ...questions.flatMap((q, i) => [`Q${i + 1}. by ${q.by}${q.by <= week ? ' DUE' : ''}${q.timing ? ' TIMING' : ''}: ${q.text}`,
            ...chainOf(q, byId).reverse().map(c => `    (asked IF "${c.q.text}" → ${c.answer?.label ?? '?'})`),
            ...q.answers.map(a => `    - ${a.key}: ${a.label}${a.key === q.as_today ? ' [as today]' : ''}`)]), '',
        'Which are answered?'].join('\n')
}

/** One call's answers held to the rules → Map(question id → { answer, on, source }). Pure. */
export function readAnswers(data, questions, week) {
    const out = new Map()
    for (const a of Array.isArray(data?.answers) ? data.answers : []) {
        const q = questions[(refOf(a?.question, 'Q')?.n ?? 0) - 1], ans = answerOf(q, a?.answer)
        if (!q || !ans || !isDay(a.on) || a.on > week || a.on < q.asked_week || !clean(a.source)) continue
        out.set(q.id, { answer: ans.key, on: a.on, source: clean(a.source, 400) })
    }
    return out
}

/** Answers that `checks` calls agree on (the same answer key; the earliest day). Pure. */
export function agreeAnswers(checks) {
    if (!checks.length) return new Map()
    const out = new Map()
    for (const [id, a] of checks[0]) {
        const all = checks.map(c => c.get(id))
        if (all.every(x => x?.answer === a.answer)) out.set(id, { ...a, on: all.map(x => x.on).sort()[0] })
    }
    return out
}

/**
 * The questions an answer settles → `[Question]` to save: the answered one, and every follow-up that can no longer happen
 * (it hangs under another answer of an answered question, or under a dropped one), dropped. `open`: every open question. Pure.
 */
export function settle(answers, open, week) {
    const out = new Map()
    for (const q of open) { const a = answers.get(q.id); if (a) out.set(q.id, { ...q, status: 'answered', answered: { answer: a.answer, on: a.on, source: a.source, week } }) }
    for (let changed = true; changed;) {
        changed = false
        for (const q of open) {
            if (out.has(q.id) || !q.after) continue
            const up = out.get(q.after.question)
            if (up && (up.status === 'dropped' || up.answered.answer !== q.after.answer)) {
                out.set(q.id, { ...q, status: 'dropped', dropped: { on: week, why: up.status === 'dropped' ? 'what it hangs under was dropped' : `"${up.text.slice(0, 80)}" was answered otherwise` } })
                changed = true
            }
        }
    }
    return [...out.values()]
}

/**
 * One entity's questions checked → `{ ok: true, answers: Map, due: [id still open], cost_usd }` or `{ ok: false, reason,
 * cost_usd }`. Never throws.
 */
export async function answerEntity(entity, week, { read: got, questions, byId }) {
    let cost = 0, why = null
    const one = async () => {
        try {
            const r = await stepCall('answer', { system: _io.system(), schema: answerSchema(), strict: true, call: _io.call, user: answerPrompt(entity, week, { read: got, questions, byId }) })
            cost += r.cost_usd
            if (!r.data) { why = `no answer (${r.stopReason ?? 'unknown'})`; return null }
            return readAnswers(r.data, questions, week)
        } catch (err) { cost += err.cost_usd ?? 0; why = err.message; return null }
    }
    const checks = await Promise.all(Array.from({ length: CHECKS }, one))
    if (checks.some(c => !c)) return { ok: false, reason: `a check failed: ${why}`, cost_usd: cost }
    const answers = agreeAnswers(checks)
    return { ok: true, answers, due: questions.filter(q => q.by <= week && !answers.has(q.id)).map(q => q.id), cost_usd: cost }
}

/**
 * The week's answers for `codes` (default: every entity with open questions asked before this week, and news this week or a
 * question due) → `{ checked, answered,
 * dropped, due, failed, cost_usd }`. `read`: step 1's Map(code → { articles, measured }); an entity not read is checked on its
 * measured levels alone. `apply: false` writes nothing.
 */
export async function answerWeek(week, { codes = null, read: got = new Map(), apply = true, why = 'the week\'s answers' } = {}) {
    const all = await _io.read('entity', { active_until: null })
    // Checked: what was asked before this week. Settled: every open one, so a follow-up asked this week under an answer that
    // did not come is dropped too.
    const everyOpen = (await _io.read('question', { status: 'open' })).filter(q => q.asked_week <= week)
    const open = everyOpen.filter(q => q.asked_week < week)
    const byId = new Map(everyOpen.map(q => [q.id, q]))
    // Worth a check: news this week, or a question whose date came.
    const want = all.filter(e => (!codes || codes.includes(e.code)) && open.some(q => q.entity === e.code)
        && (got.get(e.code)?.articles?.length || open.some(q => q.entity === e.code && q.by <= week)))
    const run = `run_${randomUUID()}`, out = { checked: 0, answered: 0, dropped: 0, due: [], failed: [], cost_usd: 0 }
    const answers = new Map()
    const queue = [...want]
    const worker = async () => {
        for (let e = queue.shift(); e; e = queue.shift()) {
            const r = await answerEntity(e, week, { read: got.get(e.code) ?? {}, questions: open.filter(q => q.entity === e.code), byId })
            out.cost_usd += r.cost_usd
            if (!r.ok) { out.failed.push({ code: e.code, reason: r.reason }); continue }
            out.checked++
            for (const [id, a] of r.answers) answers.set(id, a)
            out.due.push(...r.due)
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    const docs = settle(answers, everyOpen, week)
    out.answered = docs.filter(d => d.status === 'answered').length
    out.dropped = docs.filter(d => d.status === 'dropped').length
    if (apply && docs.length) {
        try { await _io.save('question', docs, { why, run, model: null }) } catch (err) { out.failed.push({ code: '*', reason: `not saved: ${err.message}` }) }
    }
    if (out.due.length) logger.info(LOG, 'due and still open', { questions: out.due.length })
    out.failed.sort((a, b) => a.code.localeCompare(b.code))
    return out
}
