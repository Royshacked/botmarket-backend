// DOES THE HOUSE ALREADY TRACK IT? (docs/design/forecast-questions.md §2; Roy, 2026-11-29). A user's question to the
// forecast, checked against the network's LIVE questions before anything is built:
//   1. CODE gathers the candidates — every live open question of the latest run (all layers) and of the open company
//      parts — ranked by the words they share with the user's question (and a company's ticker / name);
//   2. ONE small model call (Sonnet, low) reads the question against the top CANDIDATES and says what it is:
//        same            the house asks it — answered from it now; nothing is built
//        close           the house asks a near one (another date or threshold) — answered from it, with what differs
//        new             the house does not track it — the Forecast mode builds it (§4)
//        company         about ONE company's prospects ("is QUBT good for investment") — the company's read (§3)
//        not_a_question  advice or opinion ("should I buy?") — said plainly
//        refused         the network's own refusals: does an industry beat the market (that IS what it forecasts),
//                        nothing that could be decided by a date
// Never throws: a failed check is `{ ok: false }` and the caller says it could not check.
import { callAnthropicStructured } from '../../providers/anthropic.provider.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { situationDb } from './sourceDb.js'
import { latestRun, readRunKept } from './store.js'
import { PARTS, CNODES } from './companyParts.js'
import { NOT_PROTEUS } from './companyNetDb.js'
import { testModel } from './testModel.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.questionCheck]'
export const CHECK_MODEL = 'claude-sonnet-5-5', CHECK_EFFORT = 'low'
/** The candidates the judge reads. */
export const CANDIDATES = 25
// 'group' (Roy, 2026-11-30): how an industry, a sector, a theme or a group of companies will do — what the network forecasts,
// so it is ANSWERED from its rows; a group it does not track is proposed as a theme (themes.proposeUserTheme).
export const VERDICTS = Object.freeze(['same', 'close', 'new', 'company', 'group', 'not_a_question', 'refused'])
/** The nearest scored groups named for a group the house does not track. */
export const RELATED_MAX = 4

const TOKEN = /[a-z]{3,}|\d+(?:\.\d+)?/g
const STOP = new Set(['the', 'and', 'any', 'its', 'for', 'does', 'did', 'will', 'what', 'how', 'who', 'are', 'was', 'with', 'from', 'than',
    'again', 'still', 'this', 'that', 'there', 'about', 'into', 'over', 'would', 'could', 'should', 'happen', 'happens', 'going', 'next', 'year'])
const tokens = (s) => new Set((String(s ?? '').toLowerCase().match(TOKEN) ?? []).filter(w => !STOP.has(w)))
const pct = (p) => `${Math.round((p ?? 0) * 100)}%`

/**
 * The network's live open questions → `[{ ref, question, options: [{ label, p, moves }], resolve_by, reasoning, part, given }]`.
 * `run` a read run; `cnodes` the open parts' live questions (`{ part, part_name, … }`); `names` code → industry name.
 * A FOLLOW-UP hangs under one answer of another question: its odds hold only on that branch — `given` says which
 * (`{ question, answer }`), so it is never reported as plain odds (bug hunt 2026-11-29). Pure.
 */
export function liveQuestions(run, cnodes = [], names = new Map()) {
    const byId = new Map([...(run?.nodes ?? []), ...cnodes].map(n => [n.node_id, n]))
    const givenOf = (n) => {
        const g = n.given, parent = g ? byId.get(g.node_id) : null
        if (!parent) return null
        return { question: parent.question, answer: parent.options?.find(o => o.key === g.option)?.label ?? g.option }
    }
    const shape = (n, part = null) => ({
        ref: `${part ? 'c' : 'n'}:${n.node_id}`, question: n.question, resolve_by: n.resolve_by ?? null, reasoning: String(n.reasoning ?? '').slice(0, 500),
        part, given: givenOf(n), options: (n.options ?? []).filter(o => !o.dormant).map(o => ({ label: o.label, p: o.p,
            moves: (o.effects ?? []).slice(0, 6).map(e => `${names.get(String(e.code)) ?? e.code} ${e.direction === 'up' ? '↑' : '↓'}`) })),
    })
    return [
        ...(run?.nodes ?? []).filter(n => n.status === 'live' && (n.kind ?? 'open') === 'open').map(n => shape(n)),
        ...cnodes.filter(n => n.status === 'live').map(n => shape(n, n.part_name ?? n.part)),
    ]
}

/**
 * The live questions nearest the user's: first by the share of the user's words the QUESTION itself holds, then by its
 * context — its company part and the INDUSTRIES and themes its answers move (so "airlines" or "banks" finds a question
 * worded without them; bug hunt 2026-11-29). A follow-up's parent is NOT its words: carrying them let every follow-up of
 * a Fed question outrank the Fed question itself (dev, 2026-11-29). Then a question that stands alone before a follow-up,
 * then the network's order. Pure.
 */
export function rankCandidates(text, list, k = CANDIDATES) {
    const want = tokens(text)
    if (!want.size) return list.slice(0, k)
    const share = (s) => { const t = tokens(s); return [...want].filter(w => t.has(w)).length / want.size }
    const scored = list.map((q, i) => ({ q, i, own: share(q.question), ctx: share(`${q.part ?? ''} ${q.options.flatMap(o => o.moves).join(' ')}`) }))
    return scored.sort((a, b) => b.own - a.own || b.ctx - a.ctx || Number(Boolean(a.q.given)) - Number(Boolean(b.q.given)) || a.i - b.i).slice(0, k).map(x => x.q)
}

/** The groups the house scores, for the judge: every row but the market → `[{ code, name, level }]`. Pure. */
export function scoredGroups(run) {
    return (run?.industries ?? []).filter(r => r.level !== 'market').map(r => ({ code: String(r.code), name: String(r.name), level: r.level ?? 'sub_industry' }))
}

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

export const CHECK_SYSTEM = `You check a user's question against the open questions a forecasting network tracks. The network asks questions about what happens next in the world (the economy, policy, wars, trade, industries, single companies) — each with answers and odds — and scores industries and companies over them. Read the user's question and the numbered candidates, and say what it is:
- "same": a candidate asks the same thing (the same event and, near enough, the same date and threshold) — give its number.
- "close": a candidate asks a near thing (the same event at another date or threshold, or a narrower / wider version) — give its number and say in "differs" how it differs.
- "new": no candidate covers it, and it is a real question about something that will be decided by a date and could move markets, industries or companies.
- "company": it asks how ONE company will do, or whether it is a good investment ("is QUBT good for investment", "what could move NVDA this year") — give the ticker. A question about one company's specific event ("does Apple raise its dividend in 2027?") is an event: "same", "close" or "new".
- "group": how an INDUSTRY, a SECTOR, a THEME or a GROUP of companies will do, or whether it is interesting or worth watching ("will nuclear power companies be interesting over time?", "how will banks do next year?", "do semiconductors beat the market?") — that is what the network forecasts. Name the group in "group"; "group_code": the code of THE GROUPS entry that IS that group, if one is; "related": up to 4 codes of THE GROUPS nearest it (where its companies sit).
- "not_a_question": advice or opinion, nothing to forecast ("should I buy?", "what do you think of the market?").
- "refused": nothing that could ever be decided, and no group or company to read.
Only what is given. One verdict.`

/** The judge's user turn. Pure. */
export function checkPrompt(text, candidates, groups = []) {
    return [`THE USER'S QUESTION: ${String(text).trim()}`, '',
        ...(groups.length ? [`THE GROUPS THE HOUSE SCORES (${groups.length}: code, name):`, ...groups.map(g => `${g.code} ${g.name}`), ''] : []),
        `THE CANDIDATES (${candidates.length} of the network's open questions, nearest first):`,
        ...candidates.map((c, i) => `${i + 1}. ${c.given ? `[only if "${c.given.question}" → ${c.given.answer}] ` : ''}${c.question}${c.resolve_by ? ` (decided by ${c.resolve_by})` : ''}${c.part ? ` [company part: ${c.part}]` : ''} — ${c.options.map(o => o.label).join(' / ')}`),
    ].join('\n')
}

const _deps = {
    latest: () => latestRun(), read: (id) => readRunKept(id),
    cnodes: async () => {
        const db = await situationDb()
        const parts = await db.collection(PARTS).find({ status: 'open' }, { projection: { _id: 0, key: 1, name: 1, symbol: 1 } }).toArray()
        if (!parts.length) return []
        const name = new Map(parts.map(p => [p.key, p.symbol ? `${p.symbol}${p.name ? ` (${p.name})` : ''}` : p.name ?? p.key]))
        const rows = await db.collection(CNODES).find({ part: { $in: parts.map(p => p.key) }, status: 'live', ...NOT_PROTEUS }, { projection: { _id: 0, node_id: 1, part: 1, question: 1, options: 1, resolve_by: 1, reasoning: 1, status: 1 } }).toArray()
        return rows.map(r => ({ ...r, part_name: name.get(r.part) }))
    },
    call: (args) => callAnthropicStructured(args),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * Check one question → `{ ok: true, verdict, match: candidate | null, differs, company, reason, as_of, cost_usd }`, or
 * `{ ok: false, reason }`. A match is a liveQuestions row (its answers with odds and what each moves). Never throws.
 */
export async function checkQuestion(text, deps = _deps) {
    const q = String(text ?? '').trim()
    if (q.length < 8) return { ok: false, reason: 'no question' }
    try {
        const head = await deps.latest()
        if (!head) return { ok: false, reason: 'the house has no forecast yet' }
        const run = await deps.read(head.run_id)
        const names = new Map((run?.industries ?? []).map(r => [String(r.code), String(r.name).replace(/ \(theme\)$/, ' (theme)')]))
        const cnodes = await Promise.resolve(deps.cnodes()).catch(() => [])
        const candidates = rankCandidates(q, liveQuestions(run, cnodes, names))
        let payer = null
        try { payer = await deps.payer() } catch { /* unbooked */ }
        let cost = 0
        const groups = scoredGroups(run), known = new Set(groups.map(g => g.code))
        const res = await deps.call({ model: testModel() ?? CHECK_MODEL, effort: CHECK_EFFORT, systemPrompt: CHECK_SYSTEM, user: checkPrompt(q, candidates, groups), schema: checkSchema(),
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) deps.record(payer, m, usage).catch(() => {}) } })
        const d = res?.data ?? {}
        let verdict = VERDICTS.includes(d.verdict) ? d.verdict : 'new'
        const match = Number.isInteger(d.match) ? candidates[d.match - 1] ?? null : null
        // A same / close with no candidate it points at is no match: the question is the house's to build.
        if ((verdict === 'same' || verdict === 'close') && !match) verdict = 'new'
        const company = verdict === 'company' ? String(d.company ?? '').toUpperCase().replace(/[^A-Z0-9.-]/g, '').slice(0, 12) || null : null
        if (verdict === 'company' && !company) verdict = 'new'
        // A GROUP: its name, the row that IS it (only a code the house scores), the nearest rows. With no name and no row there
        // is nothing to read: the question is the house's to judge as new.
        const gname = String(d.group ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
        const gcode = known.has(String(d.group_code ?? '')) ? String(d.group_code) : null
        if (verdict === 'group' && !gname && !gcode) verdict = 'new'
        const group = verdict === 'group' ? { name: gname || groups.find(g => g.code === gcode)?.name || null, code: gcode,
            related: [...new Set((Array.isArray(d.related) ? d.related : []).map(String).filter(c => known.has(c) && c !== gcode))].slice(0, RELATED_MAX) } : null
        return { ok: true, verdict, match: verdict === 'same' || verdict === 'close' ? match : null, differs: verdict === 'close' ? String(d.differs ?? '').slice(0, 300) : '',
            company, group, reason: String(d.reason ?? '').slice(0, 300), as_of: run?.run?.as_of ?? head.as_of ?? null, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'the check failed', err.message)
        return { ok: false, reason: err.message }
    }
}

/** A matched question as the house's answer, in words (its answers with odds, what each moves, the date). Pure. */
export function matchText(m) {
    if (!m) return null
    return [`${m.question}${m.resolve_by ? ` — decided by ${m.resolve_by}` : ''}${m.part ? ` (the house's read on ${m.part})` : ''}`,
        m.given ? `  ONLY IF "${m.given.question}" → ${m.given.answer}: these odds hold on that branch alone — say so, never as plain odds.` : null,
        ...m.options.map(o => `  • ${o.label}: ${pct(o.p)}${o.moves.length ? ` → moves ${o.moves.join(', ')}` : ''}`),
        m.reasoning ? `  why: ${m.reasoning}` : null].filter(Boolean).join('\n')
}
