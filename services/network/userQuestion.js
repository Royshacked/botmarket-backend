// A USER'S QUESTION ON THE NEW NETWORK (the Forecast mode — docs/design/forecast-questions.md; Roy 2026-12-13: "the analysis
// build mode allows to build questions, companies analysis, themes analysis. I want to keep it"). In place of the old
// network's (situation/questionCheck + situation/userQuestion):
//   checkUserQuestion(text)   DOES THE HOUSE ALREADY TRACK IT? Code ranks the open questions by the words they share with the
//                             user's; ONE small model call says what it is: same / close (a candidate), new, company (one
//                             company's prospects), group (a sector, industry, theme or group of companies), not_a_question,
//                             refused. Never throws.
//   buildUserQuestion(...)    A NEW ONE, built the network's way on ONE entity, nothing saved: framed by a model into an
//                             ordinary question held to the asking step's rules (ask.checkQuestion), priced by the odds step
//                             (that question alone), mapped by the influence step (that question alone), and previewed —
//                             the week's score with it against the week's score without it (the same seed).
//   saveUserQuestion(draft)   CONFIRM: the question, its odds and its influences saved, in the week it was built. From then
//                             on it is a question like any other: priced, mapped, answered and graded every week. The
//                             house's score counts it from the next weekly run.
// No other question is priced or mapped again, and no State is written: a frozen week's record stays as it was.

import { readsElsewhere } from '../house/sourceDb.js'
import { randomUUID } from 'crypto'
import { stepCall } from './call.js'
import { read, save } from './store.js'
import { latestOdds, neighboursOutlook } from './outlook.js'
import { askSchema, checkQuestion } from './ask.js'
import { oddsEntity } from './odds.js'
import { mapInBatches, mapContext } from './influence.js'
import { previewScores } from './score.js'
import { KINDS } from './kinds.js'
import { NEAR_MONTHS, FAR_MONTHS } from '../today/gather.js'
import { logger } from '../logger.service.js'

const LOG = '[network:userQuestion]'
/** The candidates the check reads. */
export const CANDIDATES = 25
export const VERDICTS = Object.freeze(['same', 'close', 'new', 'company', 'group', 'not_a_question', 'refused'])
/** The nearest groups named for a group the house does not follow. */
export const RELATED_MAX = 4
/** A change in the preview worth naming (a call changed, or a side's chance moved this much), and how many are named. */
export const MOVE_SHOWN = 0.05, MOVES_NAMED = 12
/** Who wrote a user's question (the question record's `by_writer`). */
export const WRITER = 'user'

const _io = {
    read: (...a) => read(...a), save: (...a) => save(...a),
    call: undefined,                                   // stepCall's own call (tests: a seam)
    odds: (...a) => oddsEntity(...a), map: (...a) => mapInBatches(...a), preview: (...a) => previewScores(...a),
    id: () => `q_${randomUUID()}`,
}
export function _setIO(io) { Object.assign(_io, io) }

const TOKEN = /[a-z]{3,}|\d+(?:\.\d+)?/g
const STOP = new Set(['the', 'and', 'any', 'its', 'for', 'does', 'did', 'will', 'what', 'how', 'who', 'are', 'was', 'with', 'from', 'than',
    'again', 'still', 'this', 'that', 'there', 'about', 'into', 'over', 'would', 'could', 'should', 'happen', 'happens', 'going', 'next', 'year'])
const tokens = (s) => new Set((String(s ?? '').toLowerCase().match(TOKEN) ?? []).filter(w => !STOP.has(w)))
const pct = (p) => (typeof p === 'number' ? `${Math.round(p * 100)}%` : 'n/a')
const clean = (s, n = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** The network's records the check and the build read → `{ entities, byCode, open, odds, influences, states, week }`. */
async function snapshot() {
    const [entities, open, allOdds, influences, states] = await Promise.all([_io.read('entity', { active_until: null }), _io.read('question', { status: 'open' }),
        _io.read('odds', {}), _io.read('influence', { ended: null }), _io.read('state', {}, { projection: { entity: 1, week: 1, now: 1, measured: 1, parent_moves: 1 } })])
    const week = states.map(s => s.week).sort().at(-1) ?? null
    return { entities, byCode: new Map(entities.map(e => [e.code, e])), open, allOdds, odds: latestOdds(allOdds, week ?? '9999-12-31'), influences, states, week }
}

/** An open question as a candidate → `{ id, entity, entity_name, text, by, date, answers: [{ label, p, moves, size }], after }`. Pure. */
export function candidateOf(q, { names, odds, byId }) {
    const p = odds.get(q.id)?.p ?? {}
    const parent = q.after ? byId.get(q.after.question) : null
    return { id: q.id, entity: q.entity, entity_name: names.get(q.entity) ?? q.entity, text: q.text, by: q.by ?? null, date: q.date === 'set' ? 'set' : 'assessed',
        answers: q.answers.map(a => ({ label: a.label, p: p[a.key] ?? null, moves: a.moves, size: a.size })),
        after: parent ? { text: parent.text, answer: parent.answers.find(a => a.key === q.after.answer)?.label ?? q.after.answer } : null }
}

/**
 * The candidates nearest the user's question: by the share of its words each question holds, then the words of its entity and
 * its answers; one that stands alone before a follow-up. Pure.
 */
export function rankCandidates(text, list, k = CANDIDATES) {
    const want = tokens(text)
    if (!want.size) return list.slice(0, k)
    const share = (s) => { const t = tokens(s); return [...want].filter(w => t.has(w)).length / want.size }
    return list.map((c, i) => ({ c, i, own: share(c.text), ctx: share(`${c.entity_name} ${c.answers.map(a => a.label).join(' ')}`) }))
        .sort((a, b) => b.own - a.own || b.ctx - a.ctx || Number(Boolean(a.c.after)) - Number(Boolean(b.c.after)) || a.i - b.i).slice(0, k).map(x => x.c)
}

/** The groups the network scores, for the check → `[{ code, name }]` (sectors, industries, themes). Pure. */
export const groupsOf = (entities) => entities.filter(e => ['sector', 'industry', 'theme'].includes(e.kind)).map(e => ({ code: e.code, name: e.name }))

export function checkSchema() {
    return { type: 'object', additionalProperties: false, required: ['verdict', 'match', 'differs', 'company', 'group', 'group_code', 'related', 'reason'], properties: {
        verdict: { type: 'string', enum: [...VERDICTS] },
        match: { type: ['integer', 'null'], description: 'the candidate number for same / close; else null' },
        differs: { type: 'string', description: 'close: how the house\'s question differs from the user\'s, in one line; else ""' },
        company: { type: ['string', 'null'], description: 'company: its ticker; else null' },
        group: { type: ['string', 'null'], description: 'group: the group of companies asked about, in a few words ("Nuclear power"); else null' },
        group_code: { type: ['string', 'null'], description: 'group: the code from THE GROUPS when one IS that group; else null' },
        related: { type: 'array', items: { type: 'string' }, description: 'group: up to 4 codes from THE GROUPS nearest it (where its companies sit); else []' },
        reason: { type: 'string', description: 'one line on why this verdict' },
    } }
}

export const CHECK_SYSTEM = `You check a user's question against the open questions a forecasting network tracks. The network asks questions about what happens next in the world (the economy, policy, wars, trade, sectors, industries, themes, single companies) — each with answers and odds — and scores sectors, industries, themes and companies over them. Read the user's question and the numbered candidates, and say what it is:
- "same": a candidate asks the same thing (the same event and, near enough, the same date and threshold) — give its number.
- "close": a candidate asks a near thing (the same event at another date or threshold, or a narrower / wider version) — give its number and say in "differs" how it differs.
- "new": no candidate covers it, and it is a real question about something that will be decided by a date and could move markets, industries or companies.
- "company": it asks how ONE company will do, or whether it is a good investment ("is QUBT good for investment", "what could move NVDA this year") — give the ticker. A question about one company's specific event ("does Apple raise its dividend in 2027?") is an event: "same", "close" or "new".
- "group": how a SECTOR, an INDUSTRY, a THEME or a GROUP of companies will do, or whether it is interesting or worth watching ("will nuclear power companies be interesting over time?", "how will banks do next year?") — that is what the network forecasts. Name the group in "group"; "group_code": the code of THE GROUPS entry that IS that group, if one is; "related": up to 4 codes of THE GROUPS nearest it.
- "not_a_question": advice or opinion, nothing to forecast ("should I buy?", "what do you think of the market?").
- "refused": nothing that could ever be decided, and no group or company to read.
Only what is given. One verdict.`

/** The check's user turn. Pure. */
export function checkPrompt(text, candidates, groups = []) {
    return [`THE USER'S QUESTION: ${clean(text, 600)}`, '',
        ...(groups.length ? [`THE GROUPS THE HOUSE SCORES (${groups.length}: code, name):`, ...groups.map(g => `${g.code} ${g.name}`), ''] : []),
        `THE CANDIDATES (${candidates.length} of the network's open questions, nearest first):`,
        ...candidates.map((c, i) => `${i + 1}. ${c.after ? `[only if "${c.after.text}" → ${c.after.answer}] ` : ''}${c.text}${c.by ? ` (decided ${c.date === 'set' ? 'on' : 'about'} ${c.by})` : ''} [asked at ${c.entity_name}] — ${c.answers.map(a => a.label).join(' / ')}`),
    ].join('\n')
}

/**
 * Check one question → `{ ok: true, verdict, match, differs, company, group, reason, as_of, cost_usd }` or `{ ok: false, reason }`.
 * `match` a candidate (candidateOf). Never throws.
 */
export async function checkUserQuestion(text) {
    const q = clean(text, 600)
    if (q.length < 8) return { ok: false, reason: 'no question' }
    try {
        const snap = await snapshot()
        if (!snap.week) return { ok: false, reason: 'the house has no forecast yet' }
        const names = new Map(snap.entities.map(e => [e.code, e.name])), byId = new Map(snap.open.map(x => [x.id, x]))
        const candidates = rankCandidates(q, snap.open.filter(x => x.asked_week <= snap.week).map(x => candidateOf(x, { names, odds: snap.odds, byId })))
        const groups = groupsOf(snap.entities), known = new Set(groups.map(g => g.code))
        const r = await stepCall('same_question', { system: CHECK_SYSTEM, user: checkPrompt(q, candidates, groups), schema: checkSchema(), strict: true, ...(_io.call ? { call: _io.call } : {}) })
        return { ...readCheck(r.data ?? {}, candidates, known, groups), as_of: snap.week, cost_usd: r.cost_usd }
    } catch (err) {
        logger.warn(LOG, 'the check failed', err.message)
        return { ok: false, reason: err.message }
    }
}

/** The check's answer read → `{ ok: true, verdict, match, differs, company, group, reason }`: what it points at that does not exist is dropped. Pure. */
export function readCheck(d, candidates, known, groups = []) {
    let verdict = VERDICTS.includes(d.verdict) ? d.verdict : 'new'
    const match = Number.isInteger(d.match) ? candidates[d.match - 1] ?? null : null
    if ((verdict === 'same' || verdict === 'close') && !match) verdict = 'new'
    const company = verdict === 'company' ? String(d.company ?? '').toUpperCase().replace(/[^A-Z0-9.-]/g, '').slice(0, 12) || null : null
    if (verdict === 'company' && !company) verdict = 'new'
    const gname = clean(d.group, 60), gcode = known.has(String(d.group_code ?? '')) ? String(d.group_code) : null
    if (verdict === 'group' && !gname && !gcode) verdict = 'new'
    const group = verdict === 'group' ? { name: gname || groups.find(g => g.code === gcode)?.name || null, code: gcode,
        related: [...new Set((Array.isArray(d.related) ? d.related : []).map(String).filter(c => known.has(c) && c !== gcode))].slice(0, RELATED_MAX) } : null
    return { ok: true, verdict, match: verdict === 'same' || verdict === 'close' ? match : null, differs: verdict === 'close' ? clean(d.differs) : '',
        company, group, reason: clean(d.reason) }
}

/** A matched question as the house's answer, in words. Pure. */
export function matchText(m) {
    if (!m) return null
    return [`${m.text}${m.by ? ` — decided ${m.date === 'set' ? 'on' : 'about'} ${m.by}` : ''} (asked at ${m.entity_name})`,
        m.after ? `  Only if "${m.after.text}" → ${m.after.answer}: these odds hold only on that branch.` : null,
        ...m.answers.map(a => `  • ${a.label}: ${pct(a.p)}${a.moves && a.moves !== 'none' ? ` → moves ${m.entity_name} ${a.moves} (${a.size})` : ''}`)].filter(Boolean).join('\n')
}

// ─── The build ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The frame's schema: the entity and ONE question in the asking step's own shape (no follow-up), or why it cannot be asked. */
export function frameSchema() {
    const item = structuredClone(askSchema().properties.questions.items)
    for (const k of ['after', 'after_answer', 'because']) { delete item.properties[k]; item.required = item.required.filter(r => r !== k) }
    return { type: 'object', additionalProperties: false, required: ['entity', 'question', 'refused'], properties: {
        entity: { type: 'string', description: 'the code of the entity whose value it moves most directly, from THE ENTITIES; a company: C_ and its ticker' },
        question: item,
        refused: { type: ['string', 'null'], description: 'why it cannot be a question of the network (it asks whether something rises, falls or beats another; nothing decides it by a date); else null' },
    } }
}

export const FRAME_SYSTEM = `You turn a user's question into ONE question of the house's forecasting network, on the ONE entity whose value it moves most directly: the US economy (macro), the world, a sector, an industry, a theme, or a company (C_ and its ticker). Keep the user's question: their event, their date and their threshold, made exact.
The network's rules for a question:
- 2 to 4 answers that between them cover what can happen; one of them is "as today" (\`as_today\`, its key): what happens if nothing changes, and it moves nothing (moves "none", size "none").
- Every other answer says how it moves the entity's value: up (good for it) or down (bad), small, medium or large, when that starts (\`starts\`) and how long it lasts (\`lasts\`). A better and a worse answer than today, or \`one_sided\` says why one side cannot happen.
- \`by\`: the day it is answered, after THE WEEK. \`date\`: "set" when that day is fixed (a meeting, a report, a vote), "assessed" when it is your estimate. \`timing\` true only for "does this event happen by the date" (two answers).
- \`asks\`: "measure" (a number always there: growth, a price, a rate) or "event" (a one-off outcome). \`today\`: where it stands now; \`decided_by\`: what happens on that day that answers it; \`driver\`: what it is about, in a few words; \`then\`: for each moving answer, in a few words, why nothing as important follows it.
- NEVER whether a sector, an industry, a stock or an index rises, falls or beats another — that is what the network answers: then \`refused\` says so.
Only what is given; your own knowledge for where things stand.`

/** The frame's user turn. Pure. */
export function framePrompt(question, by, week, entities, refused = []) {
    const of = (kind) => entities.filter(e => e.kind === kind).map(e => `${e.code} ${e.name}`)
    return [`THE WEEK: ${week}. Nothing after it exists.`, `THE USER'S QUESTION: ${clean(question, 600)}`, by ? `THE USER'S DATE: ${by}` : null, '',
        'THE ENTITIES (code, name):', ...of('economy'), ...of('world'), ...of('sector'), ...of('industry'), ...of('theme'), '(a company: C_ and its ticker)', '',
        ...(refused.length ? ['YOUR LAST ANSWER BROKE THESE RULES. Write it again with them put right:', ...refused.map(r => `- ${r}`), ''] : []),
        'Write the entity and the question.'].filter(x => x !== null).join('\n')
}

/** The entity a frame names → the entity, or null (a company: its ticker, upper case). Pure. */
export function entityOf(code, byCode) {
    const c = clean(code, 20)
    return byCode.get(c) ?? byCode.get(c.toUpperCase()) ?? (/^c_/i.test(c) ? byCode.get(`C_${c.slice(2).toUpperCase()}`) : null) ?? null
}

/** A call at a month, as a line part. Pure. */
const callAt = (m) => (!m ? 'no reading' : m.call ? `${m.call.side.toUpperCase()} ${m.call.size}` : 'no call')
const sideP = (m) => ({ win: m?.win?.[0] ?? 0, lose: m?.lose?.[0] ?? 0 })

/**
 * What the question changes → `[{ code, name, month, before, after, moved }]`, the biggest first: each scored entity's
 * reading near and far, where its call changed or a side moved MOVE_SHOWN or more. `before` / `after`: Map(code → score). Pure.
 */
export function previewMoves(before, after, names) {
    const out = []
    for (const [code, a] of after) {
        const b = before.get(code)
        for (const month of [NEAR_MONTHS, FAR_MONTHS]) {
            const mb = b?.months?.[month - 1], ma = a.months?.[month - 1]
            if (!ma) continue
            const pb = sideP(mb), pa = sideP(ma), moved = Math.max(Math.abs(pa.win - pb.win), Math.abs(pa.lose - pb.lose))
            if (callAt(mb) === callAt(ma) && moved < MOVE_SHOWN) continue
            out.push({ code, name: names.get(code) ?? code, month, before: mb ?? null, after: ma, moved: callAt(mb) !== callAt(ma) ? 1 + moved : moved })
        }
    }
    return out.sort((x, y) => y.moved - x.moved).slice(0, MOVES_NAMED)
}

/** The build's summary, for the user. Pure. */
export function buildSummary(q, entityName, odds, moves) {
    const p = odds?.p ?? {}
    const line = (m) => `- ${m.name}, by ${m.month} months: ${callAt(m.before)} → ${callAt(m.after)} (up ${pct(sideP(m.before).win)} → ${pct(sideP(m.after).win)}, down ${pct(sideP(m.before).lose)} → ${pct(sideP(m.after).lose)})`
    return [`**Your question, built for the house's forecast** — on ${entityName}, decided ${q.date === 'set' ? 'on' : 'about'} ${q.by}.`, '',
        `**${q.text}**`, ...q.answers.map(a => `- ${a.label}: ${pct(p[a.key])}${a.moves !== 'none' ? ` — moves ${entityName} ${a.moves} (${a.size})` : ' — as today'}`), '',
        moves.length ? '**What it changes in the forecast:**' : '**It changes no call in the forecast** (nothing moves 5 points or more).', ...moves.map(line), '',
        'Confirm to add it: from the next weekly run the house prices it, follows it and counts it like its own questions.'].join('\n')
}

/**
 * Build a new question (see the top) → `{ ok: true, draft, summary, cost_usd }` or `{ ok: false, reason, cost_usd }`. `by`:
 * the user's date, if they gave one. Nothing is saved. Never throws.
 */
export async function buildUserQuestion({ question, by = null } = {}) {
    let cost = 0
    try {
        const snap = await snapshot()
        if (!snap.week) return { ok: false, reason: 'the house has no forecast yet', cost_usd: 0 }
        const { week, byCode } = snap
        // 1. Framed, held to the asking step's rules: asked again once with what it broke.
        let framed = null, refused = []
        for (let turn = 0; turn < 2 && !framed; turn++) {
            const r = await stepCall('ask', { system: FRAME_SYSTEM, user: framePrompt(question, by, week, snap.entities, refused), schema: frameSchema(), strict: true, ...(_io.call ? { call: _io.call } : {}) })
            cost += r.cost_usd
            const d = r.data ?? {}
            if (d.refused) return { ok: false, reason: clean(d.refused), cost_usd: cost }
            const entity = entityOf(d.entity, byCode)
            const checked = checkQuestion(d.question ?? {}, week)
            refused = [...(entity ? [] : [`"${d.entity}" is no entity of THE ENTITIES`]), ...(checked.ok ? [] : [checked.reason])]
            if (!refused.length) framed = { entity, value: checked.value }
        }
        if (!framed) return { ok: false, reason: `it could not be framed as a question of the network (${refused.join('; ')})`, cost_usd: cost }
        const { entity, value } = framed
        if (KINDS[entity.kind]?.calls === false && !['economy', 'world'].includes(entity.kind)) return { ok: false, reason: `${entity.name} is not scored`, cost_usd: cost }
        const id = _io.id()
        const q = { id, text: value.text, driver: value.driver, today: value.today, by: value.by, answers: value.answers, as_today: value.as_today, one_sided: value.one_sided,
            date: value.date, asks: value.asks, timing: value.timing, decided_by: value.decided_by, after: null, event: id, why: value.why || `a user asked: "${clean(question, 200)}"`,
            entity: entity.code, asked_week: week, status: 'open', answered: null, by_writer: WRITER }
        // 2. Priced: that question alone, with the entity's latest State.
        const state = [...snap.states].filter(s => s.entity === entity.code).sort((a, b) => b.week.localeCompare(a.week))[0] ?? { entity: entity.code, week, now: { happening: [], decides: [], undecided: [] } }
        const names = new Map(snap.entities.map(e => [e.code, e.name])), open = [...snap.open, q], byId = new Map(open.map(x => [x.id, x]))
        const outlooks = neighboursOutlook(entity, byCode, week, { questions: open, odds: snap.allOdds, influences: snap.influences })
        const priced = await _io.odds(entity, week, { state, measured: [], questions: [q], outlooks, names, byId })
        cost += priced.cost_usd ?? 0
        if (!priced.ok || !priced.odds?.length) return { ok: false, reason: `it could not be priced (${priced.reason ?? 'no odds'})`, cost_usd: cost }
        // 3. Mapped: that question alone.
        const odds = latestOdds([...snap.allOdds, ...priced.odds], week)
        const parentMoves = new Map(snap.states.filter(s => s.parent_moves?.length).sort((a, b) => a.week.localeCompare(b.week)).map(s => [s.entity, s.parent_moves]))
        const mapped = await _io.map(entity, week, { state, only: new Set([id]), mine: open.filter(x => x.entity === entity.code), names, odds,
            contextOf: (ids) => mapContext(entity, byCode, open, parentMoves, ids) })
        cost += mapped.cost_usd ?? 0
        if (!mapped.ok) return { ok: false, reason: `what it moves could not be mapped (${mapped.reason ?? 'no map'})`, cost_usd: cost }
        // 4. Previewed: the week's score with it against without it (the same seed).
        const extra = { questions: [q], odds: priced.odds, influences: mapped.influences }
        const [before, after] = await Promise.all([_io.preview(week, {}), _io.preview(week, extra)])
        const moves = previewMoves(before, after, names)
        const draft = { kind: 'question', week, entity: entity.code, question: q, odds: priced.odds, influences: mapped.influences }
        logger.info(LOG, 'a user\'s question built', { entity: entity.code, influences: mapped.influences.length, moves: moves.length, cost_usd: cost.toFixed(3) })
        return { ok: true, draft, summary: buildSummary(q, entity.name, priced.odds[0], moves), cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'a user\'s question not built', err.message)
        return { ok: false, reason: 'it could not be built just now', cost_usd: cost }
    }
}

/**
 * Confirm: the draft saved → `{ ok: true, question, entity }` or `{ ok: false, reason }`. Its entity must still be in the
 * network; saved once (a second Confirm of the same draft saves nothing again). Never throws.
 */
export async function saveUserQuestion(draft) {
    try {
        if (draft?.kind !== 'question' || !draft.question?.id) return { ok: false, reason: 'nothing_to_commit' }
        const ent = await _io.read('entity', { code: draft.entity, active_until: null })
        if (!ent.length) return { ok: false, reason: 'head_moved' }
        // Every part saved each time: the store writes only what is new or different, so a Confirm that failed half way is
        // finished by the next one (code review 2026-12-13).
        await _io.save('question', [draft.question], { why: 'a user\'s question, confirmed (the Forecast mode)', toSource: true })
        await _io.save('odds', draft.odds, { why: 'the odds of a user\'s question', toSource: true })
        if (draft.influences?.length) await _io.save('influence', draft.influences, { why: 'what a user\'s question moves', toSource: true })
        return { ok: true, question: draft.question.id, entity: draft.entity }
    } catch (err) {
        logger.warn(LOG, 'a user\'s question not saved', err.message)
        return { ok: false, reason: 'not_built' }
    }
}

// ─── A theme ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A theme made live (situation/themes.addUserTheme) into the network now → `{ ok, code, week, cost_usd }` or `{ ok: false,
 * reason }`: its entity and its companies recorded (that theme alone — nothing else is ended or changed), then its week run.
 * Never throws.
 */
export async function runNewTheme(code, deps = {}) {
    // A READER (prod on dev's network) runs no network: the theme is kept on the source, and the source's next weekly run
    // brings it in (its entities are refreshed first).
    if ((deps.reader ?? readsElsewhere)()) return { ok: false, reason: 'this server reads the house\'s network: the theme is run in its next weekly run', cost_usd: 0 }
    try {
        const { refreshEntities } = await import('./entities.js')
        const { runWeek } = await import('./week.js')
        const states = await _io.read('state', {}, { projection: { week: 1 } })
        const week = states.map(s => s.week).sort().at(-1)
        if (!week) return { ok: false, reason: 'the network has not run a week yet', cost_usd: 0 }
        await (deps.refresh ?? refreshEntities)({ day: new Date().toISOString().slice(0, 10), apply: true, only: code, why: `a theme a user asked for (${code})` })
        const r = await (deps.runWeek ?? runWeek)(week, { codes: [code] })
        return { ok: true, code, week, cost_usd: Number(r?.cost_usd ?? 0) }
    } catch (err) {
        logger.warn(LOG, 'a new theme not run', { code, error: err.message })
        return { ok: false, reason: err.message, cost_usd: 0 }
    }
}
