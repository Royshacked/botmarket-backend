// STEP 4, ASK (docs/design/network-architecture.md §6, §9): an entity's new questions — what decides its value over the next
// 24 months that nobody above it or beside it asks — written by a model from its NOW, its OUTLOOK, what is already asked and
// what is under it. The same for every kind (one prompt, prompts/network_ask.md); an entity is asked when it has a NOW this week.
//
// CODE HOLDS THE RULES it can check (§6): 2 to 4 answers, one "as today" that moves nothing, a better and a worse answer (or why
// one side cannot happen), a date inside the windows and what happens on it, SET or ASSESSED (an assessed one is a timing
// question's, its outcome hanging under "it happens" on the same day), a follow-up hanging under a moving answer and
// answered later (Roy, 2026-12-12: follow-ups only where needed), every
// moving answer followed up or said why not, the four places filled, everything under it accounted for. A broken rule sends
// the whole answer back ONCE with what was broken; the better answer is kept and what is still wrong is a gap. What it asked
// (its places, what is under it, its gaps) is kept on its State for the week.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { randomUUID } from 'crypto'
import { callStructured } from '../llmStructured.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { stepCall } from './call.js'
import { KINDS } from './kinds.js'
import { DIRECTIONS, SIZES, PLACES, STARTS, LASTS, isDay } from './records.js'
import { read, save } from './store.js'
import { seriesOf } from './read.js'
import { readSeries } from './series.js'
import { stateLines } from './state.js'
import { outlookOf, outlookLines, latestOdds } from './outlook.js'
import { neighboursOf, roundsOf } from './entities.js'
import { getEarningsRowsRaw } from '../../providers/fmp.provider.js'
import { refuseRedo } from './windows.js'
import { policy } from './policy.js'
import { memoryBlock } from './memory.js'

const LOG = '[network.ask]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_ask.md'), LOG)
/** Entities asked at the same time. */
export const CONCURRENCY = 6
export const PLACE_ANSWERS = Object.freeze(['new', 'existing', 'quiet'])
/** How the entity a possibility of the finder's moves most highly accounts for it (Roy, 2026-12-14). */
export const POSSIBILITY_ANSWERS = Object.freeze(['new', 'existing', 'none'])
/** A question's date (Roy, 2026-12-12): SET (a calendar, a law, a contract) or ASSESSED (our estimate of when it happens). */
export const DATES = Object.freeze(['set', 'assessed'])
/** What a question asks about: a MEASURE that is always there (growth, a price, stocks) or a one-off EVENT (a readout, a
 * ruling, a vote, an announcement). A measure's as today is its pace; an event's expected good outcome moves ([Roy], 2026-12-12). */
export const ASKS = Object.freeze(['measure', 'event'])

// WHETHER IT RISES OR BEATS (§6): the network answers that, so a question asking it explains nothing. The clear cases only; the
// prompt says the rest. (dev build 2026-11-27: "Do Semiconductors beat the S&P 500 by February?")
const BEATS = /\b(?:beat|beats|outperform\w*|underperform\w*|trail|trails|lag|lags)\b[^?]*(?:\bS&P\b|S&P|\bthe (?:broad |stock )?market\b|\b(?:stock )?market index\b|\bbenchmark\b|\bNasdaq\b|\bDow\b|\bRussell\b|\bSPY\b|\bQQQ\b)/i
const RISES = /\b(?:S&P 500|Nasdaq(?:-100)?|Russell 2000|stock price|share price|ETF)\s+(?:index\s+)?(?:rise|rises|fall|falls|gain|gains|drop|drops|decline|declines|rally|rallies|close|closes|end|ends|trade|trades)\b/i
/**
 * The references of this answer's lists (N1, A2) written into a question's text → [token]. Only a token naming an item the
 * lists have (`counts`: { N, A }) and that is not also a name in the entity's material (TSMC's N2, Apple's A18) counts; Q is
 * left out, "Q1" is also a quarter. Pure.
 */
export function refsIn(text, counts, material = '') {
    return [...String(text ?? '').matchAll(/\b([NA])(\d{1,2})\b/g)]
        .filter(([tok, l, n]) => Number(n) >= 1 && Number(n) <= (counts[l] ?? 0) && !new RegExp(`\\b${tok}\\b`).test(material))
        .map(([tok]) => tok)
}
/** Does the question ask whether something beats the market? Pure. (The old network's rule too: it may still ask an index's level.) */
export const asksBeating = (question) => BEATS.test(String(question ?? ''))
/** Does the question ask whether an entity, a stock or an index rises, falls or beats another? Pure. */
export const asksPerformance = (question) => asksBeating(question) || RISES.test(String(question ?? ''))

const _io = {
    call: (args) => callStructured(args),
    system: () => _system(),
    read: (...a) => read(...a), save: (...a) => save(...a), series: (ids, asOf) => readSeries(ids, asOf),
    id: () => `q_${randomUUID()}`,
    results: (symbol, week) => nextResults(symbol, week),
    // THE MEMORY (memory.js, §9d): each entity's dated past, as lines. A failed read is none.
    memory: async (codes, week) => (await import('./memory.js')).memoryLinesOf(codes, week),
    // A COMPANY'S NUMBERS (factSheet.js, §9e): its quarters, its next report and the Street's path, as lines. A failed read is none.
    numbers: async (entities, week) => (await import('./factSheet.js')).sheetLinesOf(entities, week, KINDS),
}

/**
 * The day a company next reports its results after `week`, from the earnings calendar → 'YYYY-MM-DD', or null when the
 * calendar has none or cannot be read (then nothing is required of it, and the miss is logged).
 */
export async function nextResults(symbol, week) {
    try {
        const rows = await getEarningsRowsRaw(symbol, 8)
        return rows.map(r => String(r?.date ?? '').slice(0, 10)).filter(d => isDay(d) && d > week).sort()[0] ?? null
    } catch (err) {
        logger.warn(LOG, `${symbol}: its next results date was not read`, { error: err.message })
        return null
    }
}
export function _setIO(io) { Object.assign(_io, io) }

const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const same = (text) => clean(text).toLowerCase().replace(/[^a-z0-9%$ ]/g, '')
const str = { type: 'string' }, maybe = { type: ['string', 'null'] }, one = (xs) => ({ type: 'string', enum: [...xs] })
const maybeOne = (xs) => ({ type: ['string', 'null'], enum: [...xs, null] })
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const list = (properties) => ({ type: 'array', items: obj(properties) })

/** The answer's schema. Pure. */
export const askSchema = () => obj({
    questions: list({ text: str, driver: str, today: str, answers: list({ key: str, label: str, moves: one(DIRECTIONS), size: one(SIZES), starts: maybeOne(STARTS), lasts: maybeOne(LASTS), then: str }),
        as_today: str, one_sided: str, by: str, date: one(DATES), asks: one(ASKS), timing: { type: 'boolean' }, decided_by: str, after: maybe, after_answer: maybe, because: str, why: str }),
    places: list({ side: one(PLACES), answer: one(PLACE_ANSWERS), question: maybe, why: str }),
    possibilities: list({ ref: str, answer: one(POSSIBILITY_ANSWERS), question: maybe, why: str }),
    under: list({ entity: str, questions: { type: 'array', items: str }, why: str }),
})

/** Every entity above one, nearest first, each once → `[code]`. Pure. */
export function aboveOf(entity, byCode) {
    const out = [], walk = (e) => { for (const p of e?.parents ?? []) if (!out.includes(p)) { out.push(p); walk(byCode.get(p)) } }
    walk(entity)
    return out.filter(c => byCode.has(c))
}

/**
 * What an entity is asked against → `{ own, others: [{ q, from }], reaching, under }`: its own open questions; those open
 * above it (every entity above, so nothing asked higher is asked again) and beside it; what reaches it from others' questions
 * (its OUTLOOK's influences); the entities under it. `records`: `{ questions, odds, influences }`. Pure.
 */
export function askContext(entity, byCode, week, records) {
    const open = records.questions.filter(q => q.status === 'open' && q.asked_week <= week)
    const above = aboveOf(entity, byCode), parents = new Set(entity.parents), under = new Set(entity.under)
    const beside = neighboursOf(entity, byCode).filter(c => !parents.has(c) && !under.has(c))
    const others = [...above, ...beside].flatMap(c => open.filter(q => q.entity === c).map(q => ({ q, from: c })))
    return { minOwn: entity.kind === 'sector' ? policy().own.sector : 0, own: open.filter(q => q.entity === entity.code), others, reaching: outlookOf(entity.code, week, records).reaching,
        under: entity.under.filter(c => byCode.has(c)), possibilities: possibilitiesOf(entity, byCode, records.possibilities ?? []) }
}

/**
 * THE FINDER'S POSSIBILITIES that move an entity (finder.js; Roy, 2026-12-14) → `[{ p, why, top, by }]`: `top` when it is
 * the ONE entity to ask it: of those it moves in the highest layer, the first the finder named (the most moved), so it is
 * asked once and the others use that question, as an event asked above is never asked again. `why`: how it moves this
 * one; `by`: the entity that asks it. Pure.
 */
export function possibilitiesOf(entity, byCode, possibilities) {
    return possibilities.filter(p => p.status === 'open' && p.touches.some(t => t.entity === entity.code)).map(p => {
        const known = p.touches.filter(t => byCode.has(t.entity)), layer = Math.min(...known.map(t => byCode.get(t.entity).layer))
        const owner = known.find(t => byCode.get(t.entity).layer === layer)?.entity
        return { p, why: p.touches.find(t => t.entity === entity.code).why, top: owner === entity.code, by: owner ? [owner] : [] }
    })
}

const pct = (p) => (p == null ? '' : ` ${Math.round(p * 100)}%`)
/** One asked question in a line, its answers after it. Pure. */
const askedLine = (ref, q, p = new Map(), from = '') => `${ref}. ${from}by ${q.by}: ${q.text} — ${q.answers.map(a =>
    `${a.label}${a.key === q.as_today ? ' [as today]' : ` [${a.moves}, ${a.size}]`}${pct(p.get(q.id)?.p?.[a.key])}`).join(' / ')}`

/** What a company is asked about (§9e): what its analyst would ask, from its numbers. Code writes its reports' questions. */
export const ANALYST = [
    'A COMPANY: ASK AS ITS ANALYST WOULD. Start from ITS NUMBERS and its state: what the market is debating about it, and what',
    'would settle that debate. Ask about: whether its growth goes on, speeds up or slows against its last reports and against',
    'the Street\'s path; its margins; its biggest customers, orders and competitors; supply, capacity and execution; its capital',
    '(spending, buybacks, debt) and its management; and the dated catalysts ahead (a product, a ruling, a contract, a launch).',
    'Each question rests on a number or a fact in the material, with the number in its `today`. CODE ALREADY ASKS its reports:',
    'every report\'s revenue growth against the Street\'s path, and the next report\'s EPS against the estimate and its guidance —',
    'never ask those again; ask what lies behind them (what drives the growth, what could break it).',
].join(' ')

/**
 * The user message, the same for every kind. `state`: its State this week; `measured`: its series and those above it;
 * `refused`: what the first answer broke, on the second. Pure.
 */
export function askPrompt(entity, week, { state, measured = [], context, names = new Map(), odds = new Map(), refused = [], since = null, results = null, memory = [], numbers = [] }) {
    const name = (c) => names.get(c) ?? c, { own, others, reaching, under } = context
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK'S DATE: ${week}. Nothing after it exists.`,
        entity.about ? `WHAT IT IS: ${entity.about}` : null,
        KINDS[entity.kind].calls ? null : 'IT HAS NO VALUE OF ITS OWN: an answer moves the value of the US companies it moves.',
        `THE TIMELINE: a question is answered on a day after ${week}, as far ahead as it is decided; its value moves on the day the answer is known.`,
        results ? `ITS NEXT RESULTS: reported on ${results}. One question, its own or asked above, is answered on that day.` : null,
        since ? `LAST ASKED: ${since}. A new question of its own needs an item of its state dated after that, or a place none of its questions fills.` : 'ASKED FOR THE FIRST TIME.',
        // THE SECTORS' OWN VIEW (Roy, 2026-12-14): a sector stands on questions of its own, the economy one input among several.
        context.minOwn && own.length < context.minOwn ? `ITS OWN VIEW: a sector keeps at least ${context.minOwn} open questions of its OWN business — its earnings and margins, demand and prices, its rules and regulators, what its biggest companies decide — beyond what the economy and the world send it. It has ${own.length}: add ${context.minOwn - own.length} or more (\`because\`: "own view").` : null,
        // THE ECONOMY'S MEASURES ON THEIR NORMAL RANGE (Roy, 2026-12-14): a return to the usual is not news.
        // THE INDICES (Roy, 2026-12-14): their move is their sectors', weighted; their own questions are what the sectors cannot see.
        // A COMPANY ASKED AS ITS ANALYST WOULD (Roy, 2026-12-16; §9e): companies first, the other kinds later if it works.
        KINDS[entity.kind].reports ? ANALYST : null,
        entity.kind === 'index' ? 'AN INDEX: its move is its sectors\' moves, weighted by its fund (its state shows the weights), so everything its sectors, the economy and the world ask already reaches it — never ask it again here. Its OWN questions are only what no sector sees: how concentrated it is in its largest names, index events (rebalances, entries and exits, fast-entry rules, a big listing joining), and rules on index funds themselves. Few or none is fine.' : null,
        entity.kind === 'economy' && policy().economyNormal ? 'ITS MEASURES ARE SET ON THEIR NORMAL RANGE, NOT TODAY\'S PACE: for growth, jobs, inflation, productivity, yields, oil and every other measure of the economy, the "as today" answer is the band where it USUALLY sits, by its past (MEASURED LEVELS AND THEIR PAST) — not this quarter\'s reading. A reading inside the usual band moves nothing, however far it is from the last one; only a clearly unusual reading moves, up or down. A strong last print that falls back to normal is "as today".' : null, '',
        'ITS STATE:', ...stateLines({ ...state, measured }, names), '',
        ...memoryBlock(memory),
        ...numbers,
        `ITS OWN QUESTIONS STILL OPEN (${own.length}):`, ...(own.length ? own.map((q, i) => askedLine(`Q${i + 1}`, q, odds)) : ['(none)']), '',
        `ASKED ABOVE IT AND BESIDE IT (${others.length}):`, ...(others.length ? others.map((o, i) => askedLine(`A${i + 1}`, o.q, odds, `[${name(o.from)}] `)) : ['(none)']), '',
        'WHAT REACHES IT FROM OTHERS\' QUESTIONS:', ...(reaching.length ? outlookLines({ entity: entity.code, questions: [], reaching }, names).slice(1) : ['(none)']), '',
        ...possibilityLines(context.possibilities ?? [], name),
        `WHAT IS UNDER IT (${under.length}):`, ...(under.length ? under.map(c => `- ${c}: ${name(c)}`) : ['(nothing)']), '',
        ...(refused.length ? ['YOUR LAST ANSWER BROKE THESE RULES. Write the WHOLE answer again, with these put right:', ...refused.map(r => `- ${r}`), ''] : []),
        'Write its new questions, its two places and what is under it.'].filter(x => x !== null).join('\n')
}

/**
 * The finder's possibilities in the prompt: what might happen, its date, why it moves this entity, and whose it is to ask.
 * Pure.
 */
export function possibilityLines(possibilities, name = (c) => c) {
    if (!possibilities.length) return []
    const mine = possibilities.some(x => x.top)
    return [`THE FINDER'S POSSIBILITIES (${possibilities.length}): big things that MIGHT happen, found on the web this week or before; not decided.`,
        ...possibilities.map((x, i) => `P${i + 1}. ${x.p.name}: ${x.p.what} — ${x.p.date === 'set' ? `on ${x.p.on}` : 'no date: whether and when it happens is open'}; it moves this entity: ${x.why}${x.top ? ' [YOURS TO ASK]' : ` [asked by ${x.by.map(name).join(', ')}: use its question]`}`),
        ...(mine ? ['Each one marked YOURS TO ASK is accounted for in `possibilities` (`ref` P1, P2, ...): `new` and the reference of your new question that asks it (no date: a TIMING question, "by <a day you assess>, will it have happened?", and its OUTCOME question under "it happens"; a set date: one question on that day; `because`: "finder: <its name>"); `existing` and a question already asked that asks it; or `none` and why it would not move its value after all.'] : []), '']
}

/** One written question held to the rules that need nothing but itself → `{ ok: true, value }` or `{ ok: false, reason }`. Pure. */
export function checkQuestion(q, week) {
    const no = (reason) => ({ ok: false, reason }), text = clean(q?.text)
    const answers = (Array.isArray(q?.answers) ? q.answers : []).map(a => ({ key: clean(a?.key, 60), label: clean(a?.label, 300), moves: a?.moves, size: a?.size, starts: a?.starts ?? null, lasts: a?.lasts ?? null, then: clean(a?.then) }))
    if (!text) return no('it has no text')
    if (asksPerformance(text)) return no('it asks whether something rises, falls or beats another, which the network answers')
    if (answers.length < 2 || answers.length > 4) return no('it needs 2 to 4 answers')
    const broken = answers.find(a => !a.key || !a.label || !DIRECTIONS.includes(a.moves) || !SIZES.includes(a.size))
    if (broken) return no(`the answer "${broken.label || broken.key}" is not whole`)
    const unsized = answers.find(a => (a.moves === 'none') !== (a.size === 'none'))
    if (unsized) return no(`the answer "${unsized.label}" ${unsized.moves === 'none' ? 'moves nothing but has a size' : `moves ${unsized.moves} with no size`}`)
    // A moving answer says when its effect on the entity's value starts and how long it lasts (§6, the same as an influence).
    const untimed = answers.find(a => a.moves !== 'none' && (!STARTS.includes(a.starts) || !LASTS.includes(a.lasts)))
    if (untimed) return no(`the answer "${untimed.label}" moves ${untimed.moves} but does not say when that starts and how long it lasts`)
    for (const a of answers) if (a.moves === 'none') { a.starts = null; a.lasts = null }
    if (new Set(answers.map(a => a.key)).size !== answers.length) return no('two answers have one key')
    const today = answers.find(a => a.key === clean(q?.as_today, 60))
    if (!today) return no('`as_today` is not the key of one of its answers')
    if (today.moves !== 'none') return no(`its "as today" answer ("${today.label}") moves ${today.moves}; as today moves nothing`)
    const date = q?.date, timing = q?.timing === true, one_sided = clean(q?.one_sided)
    if (!DATES.includes(date)) return no('its date is neither set nor assessed')
    const asks = q?.asks
    if (!ASKS.includes(asks)) return no('it does not say whether it asks a measure or an event (`asks`)')
    if (timing && asks !== 'event') return no('a timing question asks whether an event happens: `asks` is "event"')
    if (timing) {
        // A TIMING question: does an event with no set date happen by the assessed date? "Not by then" is as today; "it
        // happens" moves nothing when its outcome question carries the move, or is the move itself (a strait closes).
        if (date !== 'assessed') return no('a timing question is about an assessed date')
        if (answers.length !== 2) return no('a timing question has two answers: it happens by the date, or not')
    } else {
        if (answers.filter(a => a.moves === 'none').length > 1) return no('more than one answer moves nothing: only "as today" does')
        if (!(answers.some(a => a.moves === 'up') && answers.some(a => a.moves === 'down')) && !one_sided) return no('it has no better answer and worse answer than today, and does not say why one side cannot happen')
    }
    if (!isDay(q?.by) || !(q.by > week)) return no(`its date ${q?.by ?? 'none'} is not a day after ${week}`)
    if (!clean(q?.today)) return no('it does not say where it stands today')
    if (!clean(q?.decided_by)) return no('it does not say what happens on its date that answers it (`decided_by`)')
    return { ok: true, value: { text, driver: clean(q.driver, 120), today: clean(q.today), answers, as_today: today.key, one_sided, by: q.by, date, asks, timing, decided_by: clean(q.decided_by, 200), why: clean(q.why),
        after: clean(q.after, 12) || null, after_answer: clean(q.after_answer, 60) || null } }
}

/** The moving answers of a question. Pure. */
const moving = (q) => q.answers.filter(a => a.moves !== 'none')

/**
 * Why a new question is asked now (Roy, 2026-12-12: one day of news added 28) → null, or what is wrong. `because`: the day of
 * an item of its NOW that came since it was last asked ("2026-12-12: ..."); a side none of its own open questions moves it to
 * ("place: win"); or a stretch of its timeline none of them is decided in ("gap: 2027-06-30": nothing of its own before it,
 * and this one is). An entity never asked before (`since` null) may ask anything. Pure.
 */
export function whyNew(because, { week, since, happening = [], own = [], by = null, minOwn = 0, finder = [] }) {
    if (!since) return null
    const b = clean(because, 200)
    // A sector short of its own view may add to it (Roy, 2026-12-14).
    // A possibility the finder found and that is this entity's to ask (Roy, 2026-12-14): no news item needed.
    if (/^finder\s*:/i.test(b)) return finder.length ? null : 'it names no possibility of the finder\'s that is yours to ask: ask a new question only for what is new, or to fill an empty place'
    if (/^own view\b/i.test(b)) return minOwn && own.length < minOwn ? null : 'it already has the questions of its own it needs: ask a new question only for what is new, or to fill an empty place'
    const day = b.match(/^(\d{4}-\d{2}-\d{2})/)?.[1], place = b.match(/^place:\s*(win|lose)\b/i), gap = b.match(/^gap:\s*(\d{4}-\d{2}-\d{2})/i)
    if (day) return day > since && happening.some(i => i.as_of === day) ? null
        : `its reason (${day}) is no item of its NOW that came since it was last asked (${since}): ask a new question only for what is new, or to fill an empty place`
    if (place) {
        const side = place[1].toLowerCase()
        return own.some(q => q.answers.some(a => a.key !== q.as_today && a.moves === (side === 'win' ? 'up' : 'down')))
            ? `its own questions already have an answer that makes it ${side}: ask a new question only for what is new, or to fill an empty place` : null
    }
    if (gap) {
        const until = gap[1]
        if (own.some(q => q.by < until)) return `its own questions are not empty until ${until}: one is decided before it`
        return by && by < until ? null : `it fills the gap until ${until} only when it is decided before ${until}`
    }
    return 'it says no reason to be asked now: give the day of the NOW item that is new ("2026-12-12: ..."), the side none of its questions moves ("place: win"), or the empty stretch of its timeline it fills ("gap: 2027-06-30")'
}

/**
 * One answer read against the rules → `{ questions, places, under, refused: [text] }`. The questions come back with their
 * ids, `after` as `{ question: id, answer }` and their `event` (§7: a follow-up's is the first question above it); a question
 * that breaks a rule of its own is left out, one whose follow-ups are not said is kept with the rule in `refused`.
 * `context`: askContext's. Pure but for the new ids.
 */
export function readAsked(data, week, context, material = '') {
    const refused = [], { own, others, under, since = null, happening = [], results = null } = context
    const counts = { N: Array.isArray(data?.questions) ? data.questions.length : 0, A: others.length }
    const seen = new Set([...own, ...others.map(o => o.q)].map(q => same(q.text)))
    const written = (Array.isArray(data?.questions) ? data.questions : []).map((q, i) => {
        const c = checkQuestion(q, week), name = `N${i + 1} ("${clean(q?.text, 80)}")`
        if (!c.ok) { refused.push(`${name}: ${c.reason}.`); return null }
        const refs = refsIn(c.value.text, counts, material)
        if (refs.length) { refused.push(`${name}: its text names a reference (${refs.join(', ')}): a question is read without this list, so say what it hangs under in words.`); return null }
        const stale = c.value.after ? null : whyNew(q?.because, { week, since, happening, own, by: c.value.by, minOwn: context.minOwn ?? 0, finder: (context.possibilities ?? []).filter(x => x.top) })
        if (stale) { refused.push(`${name}: ${stale}.`); return null }
        if (seen.has(same(c.value.text))) { refused.push(`${name} is already asked.`); return null }
        seen.add(same(c.value.text))
        return { ref: `N${i + 1}`, name, ...c.value }
    })
    const byRef = new Map([...written.filter(Boolean).map(q => [q.ref, q]), ...own.map((q, i) => [`Q${i + 1}`, { ...q, ref: `Q${i + 1}`, old: true }])])
    // Follow-ups, read in order of what they hang under: one stands when what it hangs under stands.
    const stands = new Map(own.map((q, i) => [`Q${i + 1}`, { id: q.id, event: q.event }]))
    let pending = written.filter(Boolean)
    for (let moved = true; moved;) {
        moved = false
        for (const q of pending) {
            if (q.after && !stands.has(q.after)) continue
            if (q.after) {
                const up = byRef.get(q.after), a = up.answers.find(x => x.key === q.after_answer)
                // Under a timing question's "it happens": its outcome, on the same date. Under any other answer: a later decision.
                const fault = !a ? `it hangs under "${q.after_answer}", which is not an answer of ${q.after}`
                    : a.key === up.as_today ? `it hangs under the "as today" answer of ${q.after}; a follow-up hangs under a better or worse one, or under "it happens"`
                        : up.timing ? (q.by !== up.by ? `it is the outcome of a timing question, so it is answered on its date (${up.by}), not ${q.by}` : null)
                            : q.by <= up.by ? `it is answered (${q.by}) no later than what it hangs under (${up.by}); a follow-up is a later decision` : null
                if (fault) { refused.push(`${q.name}: ${fault}.`); pending = pending.filter(x => x !== q); moved = true; continue }
            }
            const id = _io.id(), parent = q.after ? stands.get(q.after) : null
            stands.set(q.ref, { id, event: parent ? parent.event : id })
            q.id = id; q.event = stands.get(q.ref).event; q.parent = parent ? { question: parent.id, answer: q.after_answer } : null
            pending = pending.filter(x => x !== q); moved = true
        }
    }
    for (const q of pending) refused.push(`${q.name}: it hangs under ${q.after}, which is not a question that stands${byRef.has(q.after) || !q.after ? '' : ' (a follow-up hangs under its own questions)'}.`)
    const kept = written.filter(q => q?.id)
    // An assessed date is the date of a timing question: an outcome on an assessed date hangs under its "it happens".
    for (const q of kept) if (q.date === 'assessed' && !q.timing && !byRef.get(q.after)?.timing) refused.push(`${q.name}: its date is assessed, so it needs a timing question (does it happen by ${q.by}?) and hangs under its "it happens" answer.`)
    // A timing question's "it happens" that moves nothing has its outcome under it.
    for (const q of kept.filter(x => x.timing)) for (const a of q.answers.filter(x => x.key !== q.as_today && x.moves === 'none')) {
        if (!kept.some(f => f.after === q.ref && f.after_answer === a.key)) refused.push(`${q.name}: its answer "${a.label}" moves nothing and has no outcome question under it.`)
    }
    // Every better or worse answer is followed up, or says why not.
    for (const q of kept) for (const a of moving(q)) {
        if (!a.then && !kept.some(f => f.after === q.ref && f.after_answer === a.key)) refused.push(`${q.name}: its answer "${a.label}" is neither followed up nor says why nothing that matters as much comes next.`)
    }
    // A company's next results (§6): the one event every company has on a set day.
    if (context.minOwn && own.length + kept.length < context.minOwn) refused.push(`It has ${own.length + kept.length} questions of its own; a sector keeps at least ${context.minOwn} on its OWN business (its earnings and margins, demand and prices, its rules, what its biggest companies decide) — add ${context.minOwn - own.length - kept.length} more.`)
    if (results && ![...own, ...others.map(o => o.q), ...kept].some(q => q.by === results)) refused.push(`No question is answered on its next results day (${results}): ask what those results will show, answered that day.`)
    const questions = kept.map(q => ({ id: q.id, text: q.text, driver: q.driver, today: q.today, by: q.by, answers: q.answers, as_today: q.as_today,
        one_sided: q.one_sided, date: q.date, asks: q.asks, timing: q.timing, decided_by: q.decided_by, after: q.parent, event: q.event, why: q.why }))
    // A reference to a question that stands → { id, q } or null.
    const named = (ref) => {
        const r = clean(ref, 12)
        if (/^A\d+$/.test(r)) { const o = others[Number(r.slice(1)) - 1]; return o ? { id: o.q.id, q: o.q } : null }
        const q = byRef.get(r), s = stands.get(r)
        return q && s ? { id: s.id, q } : null
    }
    const places = PLACES.map((side) => {
        const p = (Array.isArray(data?.places) ? data.places : []).find(x => x?.side === side), why = clean(p?.why)
        const none = (reason) => { refused.push(`The place ${side}: ${reason}.`); return { side, answer: p?.answer ?? null, question: null, why, filled: false } }
        if (!p) return none('it was not answered')
        if (p.answer === 'quiet') return why ? { side, answer: 'quiet', question: null, why, filled: true } : none('quiet without a reason')
        const hit = named(p.question), way = side === 'win' ? 'up' : 'down'
        if (!hit || (p.answer === 'new') !== /^N\d+$/.test(clean(p.question, 12))) return none(`it names no ${p.answer === 'new' ? 'new' : 'existing'} question that stands`)
        // An own question says which way its answers move it; one asked above or beside is taken at its word (its reach is mapped, §7).
        if (hit.q.entity === undefined || hit.q.entity === context.code) {
            if (!hit.q.answers.some(a => a.moves === way)) return none(`no answer of "${clean(hit.q.text, 80)}" moves it ${way}`)
        }
        return { side, answer: p.answer, question: hit.id, why, filled: true }
    })
    // An entity under it, named by its code ("5510" or "5510: Utilities"), and the questions that move it.
    const told = new Map((Array.isArray(data?.under) ? data.under : []).map(u => [clean(u?.entity, 80).split(/[:\s]/)[0], u]))
    const below = under.map(code => {
        const u = told.get(code), why = clean(u?.why), refs = (Array.isArray(u?.questions) ? u.questions : []).flatMap(r => String(r).split(/[,\s]+/)).filter(Boolean)
        const hits = refs.map(named), lost = refs.filter((r, i) => !hits[i])
        if (!u) { refused.push(`${code}, under it, is not accounted for.`); return { entity: code, questions: [], why: '', accounted: false } }
        if (lost.length) refused.push(`${code}, under it: ${lost.join(', ')} ${lost.length === 1 ? 'is not a question' : 'are not questions'} that stand${lost.length === 1 ? 's' : ''}.`)
        const ids = [...new Set(hits.filter(Boolean).map(h => h.id))]
        if (!ids.length && !why) { refused.push(`${code}, under it: neither a question nor why its own are enough.`); return { entity: code, questions: [], why, accounted: false } }
        return { entity: code, questions: ids, why, accounted: true }
    })
    // THE FINDER'S POSSIBILITIES (Roy, 2026-12-14): each one this entity is the highest to move is accounted for.
    const found = (context.possibilities ?? []).map((x, i) => ({ ...x, ref: `P${i + 1}` })).filter(x => x.top).map(x => {
        const a = (Array.isArray(data?.possibilities) ? data.possibilities : []).find(y => clean(y?.ref, 8) === x.ref), why = clean(a?.why)
        const none = (reason) => { refused.push(`${x.ref} (${x.p.name}): ${reason}.`); return { possibility: x.p.id, answer: a?.answer ?? null, question: null, why, accounted: false } }
        if (!a) return none('it is yours to ask and was not accounted for')
        if (a.answer === 'none') return why ? { possibility: x.p.id, answer: 'none', question: null, why, accounted: true } : none('none without a reason')
        const hit = named(a.question)
        if (!hit || (a.answer === 'new') !== /^N\d+$/.test(clean(a.question, 12))) return none(`it names no ${a.answer === 'new' ? 'new' : 'existing'} question that stands`)
        return { possibility: x.p.id, answer: a.answer, question: hit.id, why, accounted: true }
    })
    return { questions, places, under: below, possibilities: found, refused }
}

/** Is answer `a` better than `b`: more places filled, then more under accounted for, then less refused? Pure. */
function better(a, b) {
    const filled = (x) => x.places.filter(p => p.filled).length, told = (x) => x.under.filter(u => u.accounted).length
    if (filled(a) !== filled(b)) return filled(a) > filled(b)
    if (told(a) !== told(b)) return told(a) > told(b)
    return a.refused.length < b.refused.length
}

/**
 * One entity asked → `{ ok: true, questions, asked: { places, under, gaps, model, run }, cost_usd }` (the questions ready to save)
 * or `{ ok: false, reason, cost_usd }`. An answer that broke a rule, or none, is asked again ONCE. Never throws.
 */
export async function askEntity(entity, week, { state, measured = [], context, names = new Map(), odds = new Map(), run = null, since = null, results = null, told = [], memory = [], numbers = [] }) {
    let cost = 0, best = null, why = null, model = null
    const ctx = { ...context, code: entity.code, since, results, happening: state?.now?.happening ?? [] }
    for (let turn = 0; turn < 2 && (!best || best.refused.length); turn++) {
        try {
            const r = await stepCall('ask', { system: _io.system(), schema: askSchema(), strict: true, call: _io.call,
                user: askPrompt(entity, week, { state, measured, context, names, odds, refused: best?.refused ?? told, since, results, memory, numbers }) })
            cost += r.cost_usd; model = r.model
            if (!r.data) { why = `no answer (${r.stopReason ?? 'unknown'})`; continue }
            const a = readAsked(r.data, week, ctx, JSON.stringify(state ?? {}))
            if (!best || better(a, best)) best = a
        } catch (err) { cost += err.cost_usd ?? 0; why = err.message }
    }
    if (!best) {
        logger.warn(LOG, `${entity.name}: its questions were not written`, { error: why })
        return { ok: false, reason: `the asking call failed: ${why}`, cost_usd: cost }
    }
    const questions = best.questions.map(q => ({ ...q, entity: entity.code, asked_week: week, status: 'open', answered: null }))
    return { ok: true, questions, asked: { places: best.places, under: best.under.map(({ accounted: _, ...u }) => u), possibilities: (best.possibilities ?? []).map(({ accounted: _, ...p }) => p), gaps: best.refused, model, run }, cost_usd: cost }
}

/**
 * A measure priced off its middle → `[{ q, answer, p }]`: a question of its own about a MEASURE (not an event, not a timing
 * question, not a follow-up) whose better or worse answer is priced over half. Its as today is then not where the measure is
 * likely to go on (its pace, the usual for that time of year: §6), so its likely path would be scored as a move. An EVENT's
 * expected good outcome moves ([Roy], 2026-12-12: "good as expected should move"), so events are not held to this; a
 * question from before `asks` was written is read as a measure. `odds`: Map(question → { p }). Pure.
 */
export function offCentre(questions, odds) {
    // A question a layer below wrote (by_writer: Prometheus's) is its writer's: the network prices it, never drops it.
    return questions.filter(q => !q.timing && !q.after && q.asks !== 'event' && !q.by_writer).flatMap(q => {
        const p = odds.get(q.id)?.p, a = p && q.answers.find(x => x.key !== q.as_today && x.moves !== 'none' && (p[x.key] ?? 0) > 0.5)
        return a ? [{ q, answer: a, p: p[a.key] }] : []
    })
}

/** Questions and every follow-up under them, at any depth → Set(id). Pure. */
function withFollowUps(ids, questions) {
    const out = new Set(ids)
    for (let grew = true; grew;) {
        grew = false
        for (const q of questions) if (q.after && out.has(q.after.question) && !out.has(q.id)) { out.add(q.id); grew = true }
    }
    return out
}

/**
 * The week's asking for `codes` (default: every entity with a NOW this week), from the top down (roundsOf), so each entity
 * asks after everything above it asked and sees their questions (§9) → `{ asked, questions, failed: [{ code, reason }], gaps, cost_usd }`.
 * One already asked this week is left alone unless `redo`; then what it asked this week is dropped first. Each entity's
 * questions and what it asked are saved as soon as it is asked. `apply: false` writes nothing. Never stops on one's failure.
 */
export async function askWeek(week, { codes = null, redo = false, recentre = false, apply = true, why = 'the week\'s questions' } = {}) {
    refuseRedo(week, redo)
    const all = await _io.read('entity', { active_until: null }), byCode = new Map(all.map(e => [e.code, e])), names = new Map(all.map(e => [e.code, e.name]))
    const allStates = await _io.read('state', {}), states = new Map(allStates.filter(s => s.week === week).map(s => [s.entity, s]))
    // The week each entity was last asked before this one: what is new is what came since.
    const since = new Map()
    for (const s of allStates) if (s.week < week && s.asked && !(since.get(s.entity) >= s.week)) since.set(s.entity, s.week)
    const [influences, oddsAll, possibilities] = await Promise.all([_io.read('influence', {}), _io.read('odds', {}), _io.read('possibility', {}).catch(() => [])])
    const odds = latestOdds(oddsAll, week)
    // `recentre`: once its questions are priced, an entity with a range question off its middle is asked again (offCentre).
    const off = recentre ? Map.groupBy(offCentre((await _io.read('question', { status: 'open' })).filter(q => q.asked_week <= week), odds), o => o.q.entity) : null
    const want = all.filter(e => states.has(e.code) && (!codes || codes.includes(e.code)) && (recentre ? off.has(e.code) : redo || !states.get(e.code).asked))
    const ids = new Map(want.map(e => [e.code, seriesOf(e, byCode)]))
    const { measured } = await _io.series([...new Set([...ids.values()].flat())], week)
    const run = `run_${randomUUID()}`, out = { asked: 0, questions: 0, failed: [], gaps: 0, cost_usd: 0 }
    const memory = want.length ? await _io.memory(want.map(e => e.code), week).catch(() => new Map()) : new Map()
    const numbers = want.length ? await _io.numbers(want, week).catch(() => new Map()) : new Map()
    for (const round of roundsOf(want, byCode)) {
        const queue = [...round]
        const worker = async () => {
            for (let e = queue.shift(); e; e = queue.shift()) {
                // Read fresh for each: what was asked above, and beside it a moment ago, is seen.
                let questions = await _io.read('question', { status: 'open' })
                const mine = off?.get(e.code) ?? [], gone = withFollowUps(mine.map(o => o.q.id), questions)
                const again = recentre ? questions.filter(q => gone.has(q.id) && !q.by_writer) : redo ? questions.filter(q => q.entity === e.code && q.asked_week === week && !q.by_writer) : []
                questions = questions.filter(q => !again.includes(q))
                const context = askContext(e, byCode, week, { questions, odds: oddsAll, influences, possibilities })
                const told = mine.map(o => `"${clean(o.q.text, 160)}" was dropped: its answer "${o.answer.label}" is priced ${Math.round(o.p * 100)}%, so its as-today range is not where it is likely to go on. Ask it again with as today on the path it is most likely on (its pace, the usual for that time of year) and the better and worse answers past it.`)
                // With no open question of its own there is nothing to pile onto, and one asked again is not new: asked as if for the first time.
                const symbol = KINDS[e.kind].reports ? e.facts?.symbol : null, results = symbol ? await _io.results(symbol, week) : null
                const r = await askEntity(e, week, { results, told, since: context.own.length && !recentre ? since.get(e.code) ?? null : null, state: states.get(e.code), measured: ids.get(e.code).filter(id => measured.has(id)).map(id => measured.get(id)), context, names, odds, run, memory: memory.get(e.code) ?? [], numbers: numbers.get(e.code) ?? [] })
                out.cost_usd += r.cost_usd
                if (!r.ok) { out.failed.push({ code: e.code, reason: r.reason }); continue }
                if (apply) {
                    try {
                        // Asked again (`redo`): the old ones are dropped only now that the new ones are here, in one write.
                        const replaced = again.map(q => ({ ...q, status: 'dropped' }))
                        if (r.questions.length || replaced.length) await _io.save('question', [...replaced, ...r.questions], { why, run, model: r.asked.model })
                        await _io.save('state', [{ ...states.get(e.code), asked: r.asked, scored: null }], { why: 'what it asked this week', run, model: r.asked.model })
                    } catch (err) { out.failed.push({ code: e.code, reason: `not saved: ${err.message}` }); continue }
                }
                out.asked++; out.questions += r.questions.length; out.gaps += r.asked.gaps.length
                if (r.asked.gaps.length) logger.info(LOG, `${e.name}: still wrong after asking again`, { gaps: r.asked.gaps })
            }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, worker))
        logger.info(LOG, 'a round asked', { entities: round.length, layer: round[0].layer })
    }
    out.failed.sort((a, b) => a.code.localeCompare(b.code))
    return out
}
