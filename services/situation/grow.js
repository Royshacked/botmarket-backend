// WRITING THE TREES (docs/design/situation-network-trees.md §3, steps 3–5), from the joined state (join.js):
//   stories — ONE call: the starting questions, macro or sector.
//   grow    — level by level, a few branches a call: every answer gets follow-ups, or `ends` with the reason.
//   gaps    — one call per sector: each industry no question names is covered by one it points to, by a new question, or
//             has nothing open now. The questions it adds are grown too.
// What comes out are QUESTIONS, not nodes: no odds (network.js gives them, conditional on the branch). `rough` is the
// writer's guess at an answer's chance: it only says which branches are worth growing, and is never an odd.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callAnthropicStructured } from '../../providers/anthropic.provider.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { KEY, snake, STORY_ROLES } from './model.js'
import { LEVELS } from './state.js'
import { SECTORS, MACRO, isLayer, sectorOf, sectorByCode } from './sectors.js'
import { saysNotHappened, sameWords, sameQuestion } from './trees.js'
import { CORE_TREES } from './layers.js'
import { effectEnded } from './horizon.js'
import { logger } from '../logger.service.js'
import { modelFor } from './testModel.js'
import { MAX_DEPTH } from './followups.js'

const LOG = '[situation.grow]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompts = {
    stories: makePromptLoader(join(__dirname, '../../prompts/situation_stories.md'), LOG),
    grow: makePromptLoader(join(__dirname, '../../prompts/situation_grow.md'), LOG),
    gaps: makePromptLoader(join(__dirname, '../../prompts/situation_gaps.md'), LOG),
    contract: makePromptLoader(join(__dirname, '../../prompts/situation_contract.md'), LOG),
}

export const GROW_MODEL = 'claude-opus-5-5'
export const EFFORT = Object.freeze({ stories: 'high', grow: 'high', gaps: 'medium', contract: 'medium' })
// The depth limit is THE ONE FOLLOW-UP RULE's (followups.js, one-source.md §2.6).
export { MAX_DEPTH }
/**
 * At most this many follow-ups under one answer (Roy, 2026-11-27: several, each pointing at one industry or a few — one per
 * channel through which the branch helps or hurts).
 */
export const PER_BRANCH = 4
/** Branches per grow call. */
export const BATCH = 20
export const CONCURRENCY = 3
/** A GUARD on a runaway run, never a target (one-source.md §5b, Roy 2026-12-07: content is not capped): 10× the most a run
 *  has written (163, 2026-11-30); hit, it logs as an error. */
export const MAX_QUESTIONS_GROWN = 2000
/** What a run's growing may spend (§5b: the cost the old 200-question stop protected; 2026-11-30 grew 163 for $6.38). Past
 *  it, the rest of the branches wait for the next run, said in the gaps. SITUATION_GROW_MAX_USD overrides. */
export const GROW_MAX_USD = 15
const growMaxUsd = () => { const v = Number(process.env.SITUATION_GROW_MAX_USD); return v > 0 ? v : GROW_MAX_USD }
const IMPACT = Object.freeze({ low: 1, medium: 2, high: 3 })
/** The near window in months (horizons §4): the gaps step counts an industry covered only by a question answered within it. */
export const NEAR_MONTHS = 6
/** A trend's two companion stories (trees §5.1). */
export const COMPANIONS = Object.freeze(['cause', 'rival'])

const _io = {
    call: (args) => callAnthropicStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: (k) => _prompts[k](),
}
export function _setIO(io) { Object.assign(_io, io) }

/** How many questions a sector may add: one per three of its industries, two at least. Pure. */
export const gapPlaces = (industries) => Math.max(2, Math.ceil(industries / 3))

// ─── the schemas ───
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const list = (items) => ({ type: 'array', items })
const str = { type: 'string' }, int = { type: 'integer' }
const asked = () => ({
    question: str, layer: { type: 'string', enum: [MACRO, ...SECTORS.map(s => s.code)] },
    options: list(obj({ key: str, label: str, rough: int })),
    impact: { type: 'string', enum: [...LEVELS] }, uncertainty: { type: 'string', enum: [...LEVELS] }, why: str, industries: list(str), months: int,
    // EXTENDS (Roy, 2026-11-30): the SAME event as a question already shown, over a longer window — its number and the
    // answer this one continues ('not by January'); code hangs it there (extendsBranch). Null when it is no such question.
    extends_question: { type: ['integer', 'null'] }, extends_option: { type: ['string', 'null'] },
})
export const storiesSchema = () => obj({ stories: list(obj({ ...asked(), tree: str, core: { type: 'string', enum: [...CORE_TREES, 'none'] }, from_answered: { type: ['integer', 'null'] },
    role: { type: 'string', enum: [...STORY_ROLES] }, of: { type: ['string', 'null'] } })) })
/** Follow-ups this alike under two answers of ONE question are the same question asked twice: counted, not removed. */
export const REPEATED = 0.8
export const growSchema = () => obj({ branches: list(obj({ branch: int, follow_ups: list(obj(asked())), ends: { type: ['string', 'null'] } })) })
export const gapsSchema = () => obj({
    industries: list(obj({ code: str, covered_by: { type: ['integer', 'null'] }, nothing_open: { type: ['string', 'null'] } })),
    questions: list(obj({ ...asked(), tree: str, under: { type: ['integer', 'null'] } })),
})

/**
 * One written question → `{ question, layer, options: [{ key, label, rough, ends: null }], impact, uncertainty, why,
 * industries, months }` (`months`: until it is answered, from the as-of date; null when not given), or `{ refused }`. A follow-up loses an answer saying its branch never came; under two left, it is refused. Pure.
 */
export function shapeQuestion(q, codes, { followUp = false } = {}) {
    const question = String(q?.question ?? '').replace(/\s+/g, ' ').trim()
    if (!question) return { refused: 'no question' }
    if (asksPerformance(question)) return { refused: 'it asks whether an industry beats the market: that is what the network forecasts' }
    let options = (q.options ?? []).map(o => ({ key: KEY.test(o?.key) ? o.key : snake(o?.key || o?.label), label: String(o?.label ?? '').trim(), rough: Math.max(0, Math.min(100, Number(o?.rough) || 0)), ends: null })).filter(o => o.key && o.label)
    if (followUp) options = options.filter(o => !saysNotHappened(o))
    if (options.length < 2 || options.length > 4 || new Set(options.map(o => o.key)).size !== options.length) return { refused: `it needs 2–4 answers (${options.length} usable)` }
    if (!LEVELS.includes(q.impact) || !LEVELS.includes(q.uncertainty)) return { refused: 'no impact or uncertainty' }
    const sum = options.reduce((s, o) => s + o.rough, 0)
    for (const o of options) o.rough = sum > 0 ? o.rough / sum : 1 / options.length
    return { question, layer: isLayer(q.layer) ? q.layer : MACRO, options, impact: q.impact, uncertainty: q.uncertainty, why: String(q.why ?? '').trim(),
        industries: [...new Set((q.industries ?? []).map(String))].filter(c => codes.has(c)),
        months: Number.isFinite(Number(q.months)) && q.months !== null && q.months !== '' ? Math.max(0, Math.min(36, Math.round(Number(q.months)))) : null }
}

/**
 * EXTENDS (Roy, 2026-11-30): a written question that asks the SAME event as a question already shown (`shown`, in the
 * numbers the call saw) over a longer window — "10-year above 5% by May" after "by January" — hangs under that question's
 * answer it continues ("not by January"), so the two are ONE path and their effects count once. The dev weekly of that
 * day counted the 10-year twice against the Russell 2000. → `{ q, option }` or null (no such claim, or one naming no
 * question or answer). Pure.
 */
export function extendsBranch(x, shown = []) {
    const t = Number.isInteger(x?.extends_question) ? shown[x.extends_question - 1] : null
    const option = t?.options.find(o => o.key === x?.extends_option)?.key ?? null
    return t && option ? { q: t, option } : null
}

// AN INDUSTRY'S OWN PERFORMANCE (dev build 2026-11-27: "Do Semiconductors beat the S&P 500 by February?"): the network
// forecasts it, so a question about it explains nothing. The clear cases only; the prompts say the rest.
const PERFORMANCE = /\b(?:beat|beats|outperform\w*|underperform\w*|trail|trails|lag|lags)\b[^?]*\b(?:S&P|the market|market index|benchmark|index|Nasdaq|Dow|Russell)\b/i
/** Does the question ask whether an industry or group beats the market? Pure. */
export const asksPerformance = (question) => PERFORMANCE.test(String(question ?? ''))

/** Is it answered inside the near window? A question with no `months` is not counted as near. Pure. */
export const isNearQ = (q) => q.months != null && q.months <= NEAR_MONTHS

/**
 * Was this question WRITTEN FOR the theme (Roy, 2026-11-30)? A question in the network carries the themes it was written
 * for (`themes`, kept on the node); one written this run names them in its `industries`. A question the MAPPING put an
 * effect on the theme does not count: the broad drivers (rates, AI capex) touch every theme, and counting them left a theme
 * made live with nothing of its own asked (dev, "Nuclear power companies": its read was AI capex and the 10-year only). Pure.
 */
export const ownsTheme = (q, code) => (Array.isArray(q?.themes) ? q.themes : (q?.industries ?? [])).map(String).includes(code)
/** The live themes with no question of their OWN → `[theme]`. Pure. */
export const themesWithoutOwn = (questions, themes = []) => themes.filter(t => !questions.some(q => ownsTheme(q, t.code)))

/** The trends whose cause or rival story is missing → `[{ q, want: ['cause' | 'rival'] }]`. Pure. */
export function lackingCompanions(questions) {
    return questions.filter(q => q.role === 'trend' && !q.given).map(q => ({ q, want: COMPANIONS.filter(r => !questions.some(x => x.role === r && x.role_of === q.tree)) })).filter(x => x.want.length)
}

/** How many questions up to and including this one, from its start. Pure. */
export function levelOf(q, byId) { let d = 1; for (let g = q.given; g; g = byId.get(g.q)?.given) d++; return d }
/** A branch's rough chance from the start of its story. Pure. */
export function pathChance(q, option, byId) {
    let p = q.options.find(o => o.key === option)?.rough ?? 0
    for (let g = q.given; g; g = byId.get(g.q)?.given) p *= byId.get(g.q)?.options.find(o => o.key === g.option)?.rough ?? 0
    return p
}
/** What growing a branch is worth: its rough chance from the start × its question's impact. Pure. */
export const worth = (b, byId) => pathChance(b.q, b.option, byId) * IMPACT[b.q.impact]

const pct = (p) => `${Math.round(p * 100)}%`
/** The chain above a branch, in words. Pure. */
export function chainText(q, option, byId) {
    const parts = []
    for (let cur = q, o = option; cur; o = cur.given?.option, cur = cur.given ? byId.get(cur.given.q) : null) parts.unshift(`"${cur.question}" → ${cur.options.find(x => x.key === o)?.label ?? o}`)
    return parts.join('  ⇒  ')
}
/** Every question, numbered, indented under its branch. Pure. */
export function treeText(questions, { months = false } = {}) {
    const kids = new Map()
    for (const q of questions) { const k = q.given?.q ?? null; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(q) }
    const num = new Map(questions.map((q, i) => [q.id, i + 1])), out = []
    const walk = (q, d) => {
        const under = q.given ? `[if ${questions.find(x => x.id === q.given.q)?.options.find(o => o.key === q.given.option)?.label}] ` : ''
        const when = months ? (q.months != null ? ` [answered in about ${q.months} months]` : ' [when unknown]') : ''
        out.push(`${'  '.repeat(d)}${num.get(q.id)}. (${q.layer}) ${under}${q.question} — ${q.options.map(o => o.label).join(' / ')}${when}`)
        for (const c of kids.get(q.id) ?? []) walk(c, d + 1)
    }
    for (const q of kids.get(null) ?? []) walk(q, 0)
    return out.join('\n')
}
const industryLines = (inds) => inds.map(i => `${i.code} ${i.name}`).join('\n')

// ─── the calls ───
/** A meter over one writing: books each call, sums its cost. */
async function meter() {
    let payer = null
    try { payer = await _io.payer() } catch { /* unbooked; the cost is still returned */ }
    const m = { cost: 0, calls: { stories: 0, grow: 0, gaps: 0, contract: 0 } }
    m.ask = async (kind, user, schema) => {
        m.calls[kind]++
        try {
            const r = await _io.call({ model: modelFor(GROW_MODEL), effort: EFFORT[kind], systemPrompt: _io.system(kind), user, schema,
                onUsage: (usage, model) => { m.cost += calcCost(model, usage); if (payer) _io.record(payer, model, usage).catch(() => {}) } })
            return r?.data ? { data: r.data } : { reason: `no answer (${r?.stopReason ?? 'unknown'})` }
        } catch (err) { return { reason: err.message } }
    }
    return m
}
async function inBatches(xs, k, fn) { const out = []; for (let i = 0; i < xs.length; i += k) out.push(...await Promise.all(xs.slice(i, i + k).map(fn))); return out }

/** The branches of these questions still to handle, below the depth limit — THE ONE FOLLOW-UP RULE (followups.openBranches)
 *  over the Grow's question shape: no `ends`, nothing under it; no floor on the odds here (the Grow's worth ranks them). Pure. */
export function openOf(questions, all, maxDepth) {
    const byId = new Map(all.map(q => [q.id, q])), grown = new Set(all.filter(q => q.given).map(q => `${q.given.q}|${q.given.option}`))
    return questions.filter(q => levelOf(q, byId) < maxDepth).flatMap(q => q.options.filter(o => !o.ends && !grown.has(`${q.id}|${o.key}`)).map(o => ({ q, option: o.key })))
}

/**
 * Grow `from` level by level; changes `questions` in place. `minWorth` leaves the weaker branches ungrown. Each branch is
 * asked once. Counts into `stats`, problems into `gaps`.
 */
async function growAll({ text, questions, from, codes, inds, m, stats, gaps, maxDepth, minWorth, nextId, maxQuestions, maxUsd, base = 0, minReach = 0, ungated = new Set() }) {
    let frontier = from
    while (frontier.length) {
        const byId = new Map(questions.map(q => [q.id, q]))
        const all = openOf(frontier, questions, maxDepth).sort((a, b) => worth(b, byId) - worth(a, byId))
        const worthy = all.filter(b => worth(b, byId) >= minWorth)
        stats.not_worth += all.length - worthy.length
        // THE LIMITS' LINE (treeBuild.limitLine, Roy 2026-11-30): a branch whose chance is at or under `minReach` could only
        // write a follow-up the limits cut — not asked. A branch of a question due soon is never held back (the limits keep it).
        const ask = minReach > 0 ? worthy.filter(b => ungated.has(b.q.id) || pathChance(b.q, b.option, byId) > minReach) : worthy
        stats.below_line = (stats.below_line ?? 0) + worthy.length - ask.length
        // The stop caps what ONE RUN writes (`base`: the questions the run started with), never the network's size (dev weekly
        // 2026-11-30: a 217-question network had room 0, and 254 branches went ungrown).
        const room = Math.max(0, maxQuestions - (questions.length - base))
        const doing = ask.slice(0, room)
        if (ask.length > doing.length) {
            stats.no_room += ask.length - doing.length
            gaps.push(`${ask.length - doing.length} branches were not grown: the guard of ${maxQuestions} new questions a run was hit`)
            logger.error(LOG, 'THE RUNAWAY GUARD WAS HIT: a run wrote the guard\'s number of questions', { guard: maxQuestions, left: ask.length - doing.length })
        }
        const batches = []
        for (let i = 0; i < doing.length; i += BATCH) batches.push(doing.slice(i, i + BATCH))
        // ONE BATCH AFTER ANOTHER (dev build 2026-11-27: batches run side by side each asked "the Fed in January" in a
        // different story): each sees the questions the batches before it wrote. A follow-up that still asks what the
        // network asks already (strictly, trees.sameQuestion) is dropped, counted; one under another answer of the SAME
        // question is left to `repeated`, as before.
        const added = []
        for (const [bi, batch] of batches.entries()) {
            // THE COST (§5b): past the run's growing budget the rest wait for the next run, said.
            if (m.cost >= maxUsd) {
                const left = batches.slice(bi).reduce((a, b) => a + b.length, 0)
                stats.over_budget = (stats.over_budget ?? 0) + left
                gaps.push(`${left} branches were not grown: the run's growing budget ($${maxUsd}) was spent; they wait for the next run`)
                logger.warn(LOG, 'the growing budget was spent', { usd: m.cost.toFixed(2), budget: maxUsd, left })
                return
            }
            const user = [text, '', 'THE INDUSTRIES (code, name):', industryLines(inds), '', 'THE WHOLE TREE SO FAR:', treeText([...questions, ...added]), '', `THE BRANCHES TO HANDLE (${batch.length}):`,
                ...batch.map((b, i) => `${i + 1}. ${chainText(b.q, b.option, byId)}   (layer ${b.q.layer}; ${b.q.happened ? `this HAPPENED on ${b.q.happened}: ask what comes next on it` : `about ${pct(pathChance(b.q, b.option, byId))} from the start`})`), '', 'Handle every branch.'].join('\n')
            stats.asked += batch.length
            const r = await m.ask('grow', user, growSchema())
            if (!r.data) { gaps.push(`${batch.length} branches were not grown: ${r.reason}`); stats.failed += batch.length; continue }
            const answered = new Set()
            for (const a of r.data.branches ?? []) {
                const b = batch[a.branch - 1]
                if (!b || answered.has(a.branch)) continue
                answered.add(a.branch)
                const opt = b.q.options.find(o => o.key === b.option)
                const kids = []
                let same = null
                for (const f of (a.follow_ups ?? []).slice(0, PER_BRANCH)) {
                    const s = shapeQuestion(f, codes, { followUp: true })
                    if (s.refused) { stats.refused.push({ question: String(f?.question ?? '').slice(0, 200), reason: s.refused }); continue }
                    const dup = [...questions, ...added, ...kids].find(x => !(x.given && x.given.q === b.q.id) && sameQuestion(x, s))
                    if (dup) { stats.duplicates.push([s.question, dup.question]); same = same ?? dup; continue }
                    kids.push({ ...s, tree: b.q.tree, given: { q: b.q.id, option: b.option } })
                }
                if (kids.length) { stats.grown++; added.push(...kids.map(q => ({ id: nextId(), ...q }))) }
                else if (String(a.ends ?? '').trim()) { opt.ends = String(a.ends).trim().slice(0, 240); stats.ended++ }
                else if (same) { opt.ends = `Asked already in the network: "${same.question.slice(0, 180)}"`; stats.ended++ }
                else stats.failed++
            }
            stats.failed += batch.length - answered.size
        }
        questions.push(...added)
        frontier = added
    }
}

/**
 * A sector with fewer live questions OF ITS OWN than this is THIN. Dev 2026-11-27: a build lost all 19 Information
 * Technology questions (their odds came back empty), and the weekly's gaps step saw nothing to fill — it looks only at
 * sectors with news, and counted each IT industry covered by any question naming it (a macro one's small effect). So a
 * thin sector is looked at every weekly, and only its own near questions cover it.
 */
export const THIN_SECTOR = 3
/** How many of `questions` are the sector's own (its layer). Pure. */
export const ownQuestions = (questions, code) => questions.filter(q => q.layer === code).length
/** The sectors (codes) with fewer than THIN_SECTOR questions of their own. Pure. */
export const thinSectors = (questions) => SECTORS.map(s => s.code).filter(c => ownQuestions(questions, c) < THIN_SECTOR)

/**
 * THE GAPS STEP over `questions` as they stand (changed in place: industries told, ended answers reopened, the new
 * questions pushed) → the questions it added, ungrown. `sectors`: the codes to look at. Counts into `stats`.
 */
async function fillGaps({ text, questions, codes, inds: industries, m, stats, gaps, nextId, sectors, thinOn = new Set() }) {
    // The gaps: what no question answered in the NEAR window names, sector by sector, over the tree as it stands (all
    // sectors see the same one). A question further out stays in the tree; it does not cover the near window.
    const named = new Set(questions.filter(isNearQ).flatMap(q => q.industries)), tree = treeText(questions, { months: true }), before = [...questions]
    const byId = new Map(before.map(q => [q.id, q]))
    const extra = (await inBatches(sectors.map(sectorByCode).filter(Boolean), CONCURRENCY, async (sector) => {
        // A THIN sector (thinSectors): only its OWN near questions cover its industries — another layer's question naming one
        // (a macro question's small effect) does not.
        const own = ownQuestions(questions, sector.code), thin = thinOn.has(sector.code)
        const cover = thin ? new Set(questions.filter(q => isNearQ(q) && q.layer === sector.code).flatMap(q => q.industries)) : named
        const mine = industries.filter(i => sectorOf(i.code) === sector.code), open = mine.filter(i => !cover.has(i.code))
        if (!open.length) { stats.coverage.push({ sector: sector.code, industries: mine.length, open: 0, ...(thin ? { thin: own } : {}) }); return [] }
        const places = gapPlaces(mine.length)
        const branches = before.flatMap(q => q.options.map(o => ({ q, option: o.key })))
        const user = [text, '', `YOUR SECTOR: ${sector.name} (${sector.code}).`, 'THE WHOLE TREE:', tree, '', 'THE BRANCHES (to hang a question under):', ...branches.map((b, i) => `${i + 1}. ${chainText(b.q, b.option, byId)}`), '',
            ...(thin ? [`THE NETWORK ASKS ONLY ${own} QUESTION${own === 1 ? '' : 'S'} OF THIS SECTOR'S OWN: its industries are listed even where another sector's or the macro picture's question names them. Ask this sector's own questions — what decides its industries in the next ${NEAR_MONTHS} months and beyond.`, ''] : []),
            `ITS INDUSTRIES THAT NO QUESTION ANSWERED WITHIN ${NEAR_MONTHS} MONTHS NAMES (${open.length}):`, industryLines(open), '', `Account for every one. At most ${places} new questions.`].join('\n')
        const g = await m.ask('gaps', user, gapsSchema())
        if (!g.data) { gaps.push(`${sector.name}: its uncovered industries were not looked at (${g.reason})`); stats.coverage.push({ sector: sector.code, industries: mine.length, open: open.length, failed: true }); return [] }
        const out = []
        for (const x of (g.data.questions ?? []).slice(0, places)) {
            const ext = extendsBranch(x, before)
            if (ext) stats.extended = (stats.extended ?? 0) + 1
            const b = ext ?? (Number.isInteger(x.under) ? branches[x.under - 1] : null)
            const s = shapeQuestion(x, codes, { followUp: Boolean(b) })
            if (s.refused) { stats.refused.push({ question: String(x?.question ?? '').slice(0, 200), reason: s.refused }); continue }
            out.push({ ...s, tree: b ? b.q.tree : snake(x.tree) || 'other', given: b ? { q: b.q.id, option: b.option } : null, answered: null })
        }
        const isOpen = new Set(open.map(i => i.code)), by = new Set(out.filter(isNearQ).flatMap(q => q.industries)), rows = (g.data.industries ?? []).filter(i => isOpen.has(String(i.code)))
        // An industry a new NEAR question names is covered by it; one the sector points to a near tree question is told to
        // that question. A pointer to a question further out does not cover it.
        const near = (i) => { const q = before[i.covered_by - 1]; return q && isNearQ(q) ? q : null }
        for (const i of rows) { const q = near(i); if (q && !q.industries.includes(String(i.code))) q.industries.push(String(i.code)) }
        stats.coverage.push({ sector: sector.code, industries: mine.length, open: open.length, ...(thin ? { thin: own } : {}), by_new: open.filter(i => by.has(i.code)).length,
            by_tree: rows.filter(i => near(i) && !by.has(String(i.code))).length, nothing: rows.filter(i => !near(i) && String(i.nothing_open ?? '').trim() && !by.has(String(i.code))).length })
        return out
    })).flat().map(q => ({ id: nextId(), ...q }))
    // The sectors look side by side: a gap question that asks what the tree, or another sector's gap question, asks
    // already (strictly) is dropped, counted.
    for (let i = extra.length - 1; i >= 0; i--) {
        const dup = [...before, ...extra.slice(0, i)].find(x => x.id !== extra[i].given?.q && sameQuestion(x, extra[i]))
        if (dup) { stats.duplicates.push([extra[i].question, dup.question]); extra.splice(i, 1) }
    }
    // A gap question under an answer that had ended opens it again.
    for (const q of extra) if (q.given) { const o = byId.get(q.given.q)?.options.find(x => x.key === q.given.option); if (o) o.ends = null }
    stats.gap_questions = extra.length
    questions.push(...extra)
    return extra
}

// ─── the coverage contract (coverage §3) ───
export const CONTRACT_MAX = 8
/** How many new questions one group of empty places may add: one for each three places, two at least, CONTRACT_MAX at most. Pure. */
export const contractPlaces = (places) => Math.min(CONTRACT_MAX, Math.max(2, Math.ceil(places / 3)))
const SIDE_WORD = Object.freeze({ win: 'WIN (go up)', lose: 'LOSE (go down)' })
const WINDOW_WORD = Object.freeze({ near: 'NEAR (the effect starts within 6 months)', far: 'FAR (the effect starts 6–24 months out)' })
/** What the writer says of each place: filled by its NEW question, by an EXISTING one the mapping missed, or QUIET. */
export const PLACE_ANSWERS = Object.freeze(['new', 'existing', 'quiet'])
export const contractSchema = () => obj({
    places: list(obj({ code: str, side: { type: 'string', enum: ['win', 'lose'] }, window: { type: 'string', enum: ['near', 'far'] },
        answer: { type: 'string', enum: [...PLACE_ANSWERS] }, question: { type: ['integer', 'null'] }, why: { type: ['string', 'null'] } })),
    questions: list(obj({ ...asked(), tree: str, under: { type: ['integer', 'null'] } })),
})

/** One group's empty places, as lines for the prompt: one line an entity. Pure. */
export function placeLines(places) {
    const by = new Map()
    for (const p of places) { const k = `${p.code} ${p.name}`; if (!by.has(k)) by.set(k, []); by.get(k).push(`${SIDE_WORD[p.side]}, ${WINDOW_WORD[p.window]}`) }
    return [...by.entries()].map(([k, xs]) => `- ${k}: ${xs.join('; ')}`).join('\n')
}

/**
 * One group's answer → `{ made, claims, quiet, unanswered }`. `made`: its new questions, shaped (the refused ones counted
 * into `stats`); `claims`: `[{ code, side, window, id }]` — the question (a new one's id, or an existing one's) the writer
 * says fills each place; `quiet`: `[{ code, side, window, why }]`; `unanswered`: the places it gave no usable answer for.
 * `snapshot`: the questions the call was shown, in their numbers; `branches` likewise. Pure apart from the ids.
 */
export function readContractAnswer(data, g, { snapshot, branches, codes, room, nextId, stats }) {
    const made = [], byNumber = new Map()
    ;(data?.questions ?? []).forEach((x, i) => {
        if (i >= room) return
        const ext = extendsBranch(x, snapshot)
        if (ext) stats.extended = (stats.extended ?? 0) + 1
        const b = ext ?? (Number.isInteger(x.under) ? branches[x.under - 1] : null)
        const s = shapeQuestion(x, codes, { followUp: Boolean(b) })
        if (s.refused) { stats.refused.push({ question: String(x?.question ?? '').slice(0, 200), reason: s.refused }); return }
        const q = { id: nextId(), ...s, tree: b ? b.q.tree : snake(x.tree) || 'other', given: b ? { q: b.q.id, option: b.option } : null, answered: null }
        made.push(q)
        byNumber.set(i + 1, q.id)
    })
    const asked = new Map(g.places.map(p => [`${p.code}|${p.side}|${p.window}`, p])), claims = [], quiet = [], seen = new Set()
    for (const p of data?.places ?? []) {
        const k = `${p.code}|${p.side}|${p.window}`
        if (!asked.has(k) || seen.has(k)) continue
        const id = p.answer === 'new' ? byNumber.get(p.question) : p.answer === 'existing' ? snapshot[p.question - 1]?.id : null
        const why = String(p.why ?? '').trim()
        if (id) { claims.push({ code: String(p.code), side: p.side, window: p.window, id }); seen.add(k) }
        else if (p.answer === 'quiet' && why) { quiet.push({ code: String(p.code), side: p.side, window: p.window, why: why.slice(0, 300) }); seen.add(k) }
    }
    return { made, claims, quiet, unanswered: [...asked.keys()].filter(k => !seen.has(k)).length }
}

/**
 * THE CONTRACT STEP's writing (coverage §3): the empty places, group by group (a sector's industries and its row; the
 * market and the themes), each answered EXPLICITLY — a NEW question (a start, or under a branch that leads there), an
 * EXISTING question whose answers move it (the mapping missed it: contract.js maps that pair again), or QUIET with a
 * reason. The MARKET group writes first and every sector sees its questions (they are the economy-wide drivers: written
 * once, never again per sector). `nodes`: the network as it stands, mapped; `groups`: coverage.placeGroups. → `{ ok,
 * questions, added, claims, quiet, stats, gaps, cost_usd }` (`added`: the new questions, parents first, a `given.q` naming
 * a node_id or another added question). Never throws.
 */
export async function writeContract({ text, nodes, groups, industries, asOf }) {
    const gaps = [], stats = { calls: 0, asked_places: 0, questions: 0, claims: 0, quiet: 0, unanswered: 0, refused: [], duplicates: [] }
    const m = await meter()
    try {
        const codes = new Set(industries.map(i => i.code))
        const questions = nodesAsQuestions(nodes, asOf)
        let n = 0
        const nextId = () => `c${++n}`
        const claims = [], quiet = [], added = []
        // One phase: the groups side by side over the same snapshot of the network (with what earlier phases added).
        const phase = async (gs) => {
            const snapshot = [...questions], byId = new Map(snapshot.map(q => [q.id, q]))
            const tree = treeText(snapshot, { months: true })
            const branches = snapshot.flatMap(q => q.options.map(o => ({ q, option: o.key })))
            const branchText = branches.map((b, i) => `${i + 1}. ${chainText(b.q, b.option, byId)}`).join('\n')
            const out = await inBatches(gs, CONCURRENCY, async (g) => {
                const room = contractPlaces(g.places.length), sector = g.sector ? sectorByCode(g.sector) : null
                stats.asked_places += g.places.length
                const user = [text, '', 'THE WHOLE NETWORK (numbered: an EXISTING question is named by its number):', tree, '', 'THE BRANCHES (to hang a new question under):', branchText, '',
                    sector ? `YOUR GROUP: the ${sector.name} sector (${sector.code}) — its industries and the sector as a whole.` : 'YOUR GROUP: the US stock market as a whole (its indexes) and the themes.',
                    `ITS EMPTY PLACES (${g.places.length}) — no question in the network is mapped to move these by a medium or large amount, that way, in that window:`, placeLines(g.places), '',
                    `Answer EVERY place. At most ${room} new questions.`].join('\n')
                const r = await m.ask('contract', user, contractSchema())
                stats.calls++
                if (!r.data) { gaps.push(`${sector?.name ?? 'the market and themes'}: its empty places were not looked at (${r.reason})`); return { made: [], claims: [], quiet: [], unanswered: g.places.length } }
                return readContractAnswer(r.data, g, { snapshot, branches, codes, room, nextId, stats })
            })
            const made = out.flatMap(x => x.made)
            // A new question the network (or another group of this phase) already asks, strictly, is dropped, counted; a claim on
            // it moves to the question it repeats.
            const moved = new Map()
            for (let i = made.length - 1; i >= 0; i--) {
                const dup = [...questions, ...made.slice(0, i)].find(x => x.id !== made[i].given?.q && sameQuestion(x, made[i]))
                if (dup) { stats.duplicates.push([made[i].question, dup.question]); moved.set(made[i].id, dup.id); made.splice(i, 1) }
            }
            const final = (id) => { let x = id; for (let k = 0; moved.has(x) && k < 10; k++) x = moved.get(x); return x }
            claims.push(...out.flatMap(x => x.claims).map(c => ({ ...c, id: final(c.id) })))
            quiet.push(...out.flatMap(x => x.quiet))
            stats.unanswered += out.reduce((s, x) => s + x.unanswered, 0)
            questions.push(...made)
            added.push(...made)
        }
        const first = groups.filter(g => g.group === 'market'), rest = groups.filter(g => g.group !== 'market')
        if (first.length) await phase(first)
        if (rest.length) await phase(rest)
        Object.assign(stats, { questions: added.length, claims: claims.length, quiet: quiet.length })
        if (stats.unanswered) gaps.push(`the contract writer left ${stats.unanswered} places unanswered`)
        logger.info(LOG, 'the contract step asked', { groups: groups.length, places: stats.asked_places, questions: added.length, claims: claims.length, quiet: quiet.length, unanswered: stats.unanswered, cost_usd: m.cost.toFixed(2) })
        return { ok: true, questions, added, claims, quiet, stats, gaps, cost_usd: m.cost }
    } catch (err) {
        logger.warn(LOG, 'the contract step failed', { error: err.message })
        return { ok: false, reason: err.message, gaps, stats, cost_usd: m.cost }
    }
}

/**
 * The stories a call wrote, shaped and pushed onto `ctx.questions` as starting questions with their role. A cause or rival
 * naming no trend written becomes a decision; a companion gets its own tree. Changes `ctx` in place.
 */
function takeStories(xs, { questions, codes, answered = [], stats, nextId, shown = null }) {
    for (const x of xs ?? []) {
        // A REBUILD's new story that EXTENDS a question the network shows (`shown`) hangs under it, as a follow-up.
        const ext = shown ? extendsBranch(x, shown) : null
        if (ext) {
            const f = shapeQuestion(x, codes, { followUp: true })
            if (f.refused) { stats.refused.push({ question: String(x?.question ?? '').slice(0, 200), reason: f.refused }); continue }
            stats.extended = (stats.extended ?? 0) + 1
            const o = ext.q.options.find(y => y.key === ext.option)
            if (o) o.ends = null
            questions.push({ id: nextId(), ...f, tree: ext.q.tree, core: null, given: { q: ext.q.id, option: ext.option }, answered: null, role: null, role_of: null })
            continue
        }
        const s = shapeQuestion(x, codes)
        if (s.refused) { stats.refused.push({ question: String(x?.question ?? '').slice(0, 200), reason: s.refused }); continue }
        const from = Number.isInteger(x.from_answered) ? answered[x.from_answered - 1] : null
        const role = STORY_ROLES.includes(x.role) ? x.role : 'decision'
        questions.push({ id: nextId(), ...s, tree: snake(x.tree) || 'other', core: CORE_TREES.includes(x.core) ? x.core : null, given: null, answered: from ? { node_id: from.node_id, option: from.resolved?.option } : null,
            role, role_of: COMPANIONS.includes(role) ? snake(x.of) || null : null })
    }
    // A cause or rival must name a trend that was written; otherwise it is a story of its own (a decision).
    const trends = new Set(questions.filter(q => q.role === 'trend').map(q => q.tree))
    for (const q of questions) if (COMPANIONS.includes(q.role) && !trends.has(q.role_of)) { q.role = 'decision'; q.role_of = null }
    // A companion is its own story with its own tree name, never its trend's.
    for (const q of questions) if (COMPANIONS.includes(q.role) && !q.given && !String(q.tree).startsWith(`${q.role_of}_`)) q.tree = `${q.role_of}_${q.role}`.slice(0, 40)
}

/**
 * What is missing, asked for ONCE more in one call, and only that taken: the core subjects with no story (`core: true`, the
 * build) and every trend lacking its cause or rival — only the trends among `only` when given (a rebuild's new stories).
 * Changes `ctx` in place; what is still missing is a gap.
 */
async function askMissing(ctx, { core = false, only = null } = {}) {
    const { questions, m, gaps } = ctx
    const lacking = () => (core ? CORE_TREES.filter(t => !questions.some(q => q.core === t)) : [])
    const trendsLacking = () => lackingCompanions(questions).filter(t => !only || only.has(t.q.id))
    // Every live THEME is decided by at least one story of its OWN (layers §8.4; ownsTheme, Roy 2026-11-30).
    const themesLacking = () => themesWithoutOwn(questions, ctx.themes ?? [])
    if (!lacking().length && !trendsLacking().length && !themesLacking().length) return
    const want = lacking(), trends = trendsLacking(), themes = themesLacking()
    const NAMED = { cause: 'cause (why it keeps going)', rival: 'rival (what could break it: technology, demand or competition)' }
    const asks = [
        ...(want.length ? [`Write ONE story for each of these core subjects: ${want.join(', ')}. Set its \`core\`.`] : []),
        ...(trends.length ? ['These TRENDS lack a companion story. Write exactly the ones named, each with its `role` as named and `of` set to the trend\'s tree:',
            ...trends.map(t => `- tree ${t.q.tree}: "${t.q.question}" needs: ${t.want.map(r => NAMED[r]).join(' and ')}`)] : []),
        ...(themes.length ? ['These THEMES have no story of their OWN. Write ONE story for each about what decides THAT group specifically — its own orders, approvals, rules, supply, prices, milestones or rivals — not the broad drivers that move it with everything else (rates, the economy, AI spending in general). Put its code in `industries`:',
            ...themes.map(t => `- ${t.code} ${t.name}`)] : []),
    ]
    const again = await m.ask('stories', [...ctx.ask, 'THE STORIES ALREADY WRITTEN:', treeText(questions), '', ...asks, 'Nothing else.'].join('\n'), storiesSchema())
    if (again.data) {
        const xs = again.data.stories ?? [], wanted = new Map(trends.map(t => [t.q.tree, t.want]))
        const cores = xs.filter(x => want.includes(x.core) && !COMPANIONS.includes(x.role)).filter((x, i, ys) => ys.findIndex(y => y.core === x.core) === i)
        const comp = xs.filter(x => COMPANIONS.includes(x.role) && (wanted.get(snake(x.of)) ?? []).includes(x.role))
            .filter((x, i, ys) => ys.findIndex(y => y.role === x.role && snake(y.of) === snake(x.of)) === i)
        const themeOf = (x) => themes.find(t => (x.industries ?? []).map(String).includes(t.code)) ?? null
        const forThemes = xs.filter(x => !COMPANIONS.includes(x.role) && !want.includes(x.core) && themeOf(x)).filter((x, i, ys) => ys.findIndex(y => themeOf(y) === themeOf(x)) === i)
        takeStories([...cores, ...comp, ...forThemes], ctx)
    }
    if (lacking().length) gaps.push(`no story on ${lacking().join(', ')}${again.data ? '' : ` (${again.reason})`}`)
    for (const t of themesLacking()) gaps.push(`the theme ${t.name} has no story deciding it${again.data ? '' : ` (${again.reason})`}`)
    for (const t of trendsLacking()) gaps.push(`the trend ${t.q.tree} has no ${t.want.join(' or ')} story${again.data ? '' : ` (${again.reason})`}`)
}

/**
 * Write the trees →`{ ok: true, questions, stats, gaps, cost_usd }` or `{ ok: false, reason, gaps, cost_usd }`. `text` is
 * the joined state; `industries` `[{ code, name }]`; `answered` the answered questions still at work, in the order the text
 * numbers them: a story may start from one (`from_answered` becomes `given: { answered, option }`). A question is
 * `{ id, question, tree, layer, options, impact, uncertainty, why, industries, given: { q, option } | null, answered }`, parents
 * first. Never throws.
 */
export async function writeTrees({ text, industries, answered = [], maxDepth = MAX_DEPTH, minWorth = 0, maxQuestions = MAX_QUESTIONS_GROWN, maxUsd = growMaxUsd(), sectors = SECTORS.map(s => s.code), themes = [] }) {
    const gaps = [], questions = []
    const stats = { stories: 0, asked: 0, grown: 0, ended: 0, failed: 0, not_worth: 0, no_room: 0, refused: [], duplicates: [], gap_questions: 0, coverage: [] }
    const m = await meter()
    try {
        const codes = new Set(industries.map(i => i.code))
        let n = 0
        const nextId = () => `q${++n}`
        const ctx = { questions, codes, answered, stats, nextId, m, gaps, themes, ask: [text, '', 'THE INDUSTRIES (code, name):', industryLines(industries), ''] }
        const r = await m.ask('stories', [...ctx.ask, 'Write the stories.'].join('\n'), storiesSchema())
        if (!r.data) return { ok: false, reason: `the stories were not written: ${r.reason}`, gaps, cost_usd: m.cost }
        takeStories(r.data.stories, ctx)
        // The core stories are always heard, and every trend has its cause and its rival (trees §5.1).
        if (questions.length) await askMissing(ctx, { core: true })
        stats.stories = questions.length
        stats.roles = Object.fromEntries(STORY_ROLES.map(r => [r, questions.filter(q => q.role === r).length]))
        if (!questions.length) return { ok: false, reason: 'no usable story was written', gaps, cost_usd: m.cost }
        const shared = { text, questions, codes, inds: industries, m, stats, gaps, maxDepth, minWorth, nextId, maxQuestions, maxUsd }
        await growAll({ ...shared, from: [...questions] })
        const extra = await fillGaps({ ...shared, sectors })
        await growAll({ ...shared, from: extra })
        for (const q of questions) q.answered ??= null
        const kids = questions.filter(q => q.given)
        stats.repeated = kids.flatMap((a, i) => kids.slice(i + 1).filter(b => b.given.q === a.given.q && b.given.option !== a.given.option && sameWords(a.question, b.question) >= REPEATED).map(b => [a.question, b.question]))
        logger.info(LOG, 'trees written', { questions: questions.length, stories: stats.stories, grown: stats.grown, ended: stats.ended, failed: stats.failed, calls: m.calls, cost_usd: m.cost.toFixed(2) })
        return { ok: true, questions, stats: { ...stats, calls: m.calls }, gaps, cost_usd: m.cost }
    } catch (err) {
        logger.warn(LOG, 'writing the trees failed', { error: err.message })
        return { ok: false, reason: err.message, gaps, cost_usd: m.cost }
    }
}

// ─── THE WEEKLY GROW (situation-network-trees.md §6) ───
// The live network as questions, grown with the SAME calls as the build: every unhandled answer gets follow-ups or `ends`,
// and the gaps step runs for the sectors that had news. Depth counts from the first question still OPEN: a follow-up of an
// answer that happened starts a level of its own, so its branch can grow again.

const DAY = 864e5
/**
 * The live nodes as the writer's questions: `id` = node_id, `rough` = the odds, `given` only under a live parent (under an
 * answered one the chain starts again), `industries` from the mapped effects, `months` from `resolve_by`. Pure.
 */
export function nodesAsQuestions(nodes, asOf) {
    const live = nodes.filter(n => n.status === 'live'), ids = new Set(live.map(n => n.node_id))
    const months = (n) => (n.resolve_by ? Math.max(0, Math.round((Date.parse(`${n.resolve_by}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / (30.4 * DAY))) : null)
    const asked = live.map(n => ({
        id: n.node_id, question: n.question, tree: n.tree, layer: isLayer(n.layer) ? n.layer : MACRO, impact: n.impact ?? 'medium', uncertainty: 'medium',
        why: String(n.reasoning ?? '').slice(0, 300), months: months(n), role: n.role ?? null, role_of: n.role_of ?? null, answered: null,
        industries: [...new Set([...(n.themes ?? []), ...n.options.flatMap(o => (o.effects ?? []).map(e => String(e.code)))])], themes: n.themes ?? [],
        options: n.options.map(o => ({ key: o.key, label: o.label, rough: o.p, ends: o.ends ?? null })),
        given: n.given && ids.has(n.given.node_id) ? { q: n.given.node_id, option: n.given.option } : null,
    }))
    return [...asked, ...loneAnswered(nodes, asOf).map(({ n, o }) => ({
        id: n.node_id, question: n.question, tree: n.tree, layer: isLayer(n.layer) ? n.layer : MACRO, impact: n.impact ?? 'medium', uncertainty: 'medium',
        why: String(n.resolved?.evidence ?? '').slice(0, 300), months: 0, role: n.role ?? null, role_of: n.role_of ?? null, answered: null,
        industries: [...new Set((o.effects ?? []).map(e => String(e.code)))], themes: n.themes ?? [],
        options: [{ key: o.key, label: o.label, rough: 1, ends: null }], given: null, happened: n.resolved?.on ?? null,
    }))]
}

/**
 * The LONE answered questions (Roy, 2026-11-27, trees §6.0): answered, the answer that happened has nothing under it (no
 * live follow-up, no `ends`) and its effect still counts → `[{ n, o }]`. The weekly Grow asks their follow-ups; where it
 * ends them instead, their path closes (horizon.pathClosed). Pure.
 */
export function loneAnswered(nodes, asOf) {
    const under = new Set(nodes.filter(n => n.status === 'live' && n.given).map(n => `${n.given.node_id}|${n.given.option}`))
    return nodes.filter(n => n.status === 'resolved' && n.resolved?.option && !under.has(`${n.node_id}|${n.resolved.option}`))
        .map(n => ({ n, o: n.options.find(o => o.key === n.resolved.option) }))
        .filter(({ n, o }) => o && !o.ends && (o.effects ?? []).some(e => !effectEnded(n, e, asOf)))
}

/**
 * Grow the live network → `{ ok: true, questions, added, ends, stats, gaps, cost_usd }`: `added` the new questions (parents
 * first; a `given.q` names a node_id or another added question), `ends` the existing answers whose `ends` changed (ended
 * now, or reopened by a gap question). `sectors`: the codes the gaps step looks at (those with news). Never throws.
 */
export async function growNetwork({ text, nodes, industries, asOf, maxDepth = MAX_DEPTH, minWorth = 0, maxQuestions = MAX_QUESTIONS_GROWN, maxUsd = growMaxUsd(), sectors = [], newStories = false, themes = [], minReach = 0, ungated = new Set(), themesOnly = false }) {
    const gaps = []
    const stats = { asked: 0, grown: 0, ended: 0, failed: 0, not_worth: 0, no_room: 0, refused: [], duplicates: [], gap_questions: 0, coverage: [], new_stories: 0 }
    const m = await meter()
    try {
        const codes = new Set(industries.map(i => i.code))
        const questions = nodesAsQuestions(nodes, asOf), had = new Set(questions.map(q => q.id))
        const was = new Map(questions.map(q => [q.id, new Map(q.options.map(o => [o.key, o.ends]))]))
        let n = 0
        const nextId = () => `g${++n}`
        const shared = { text, questions, codes, inds: industries, m, stats, gaps, maxDepth, minWorth, nextId, maxQuestions, maxUsd, base: questions.length, minReach, ungated }
        // THE REBUILD (trees §6, Roy 2026-11-26, "B"): the stories call sees the whole network and writes only what the fresh
        // description shows that it does not ask yet; a new trend gets its cause and rival. Failed → a gap; the rest goes on.
        const ctx = { questions, codes, stats, nextId, m, gaps, themes, ask: [text, '', 'THE INDUSTRIES (code, name):', industryLines(industries), ''] }
        if (newStories) {
            const r = await m.ask('stories', [...ctx.ask, 'THE NETWORK ALREADY ASKS (never ask these again, nor what they already cover):', treeText(questions), '',
                'Write only the NEW stories: what this description shows that the network does not ask yet. They are added to the stories above, so a few, or none, is a good answer.'].join('\n'), storiesSchema())
            if (r.data) {
                takeStories(r.data.stories, { ...ctx, shown: [...questions] })
                // A new story the network already asks (in other words) is dropped, counted: it would push one story twice.
                const old = questions.filter(q => had.has(q.id))
                const same = questions.filter(q => !had.has(q.id) && old.some(o => o.id !== q.given?.q && sameQuestion(o, q)))
                if (same.length) { stats.repeated_stories = same.map(q => q.question); for (const q of same) questions.splice(questions.indexOf(q), 1) }
                const fresh = new Set(questions.filter(q => !had.has(q.id)).map(q => q.id))
                await askMissing(ctx, { only: fresh })
            } else gaps.push(`the rebuild wrote no new stories (${r.reason})`)
            stats.new_stories = questions.filter(q => !had.has(q.id)).length
        } else if (themesWithoutOwn(questions, themes).length) {
            // A WEEKLY: a live theme no question decides yet (one just confirmed) gets its story now, not at the rebuild.
            await askMissing(ctx, { only: new Set() })
            stats.new_stories = questions.filter(q => !had.has(q.id)).length
        }
        // THEMES ONLY (a theme made live, themeNow): its own stories and their follow-ups, nothing else grown.
        if (themesOnly) {
            await growAll({ ...shared, from: questions.filter(q => !had.has(q.id)) })
            const added = questions.filter(q => !had.has(q.id))
            const ends = questions.filter(q => had.has(q.id)).flatMap(q => q.options.filter(o => o.ends !== was.get(q.id).get(o.key)).map(o => ({ node_id: q.id, option: o.key, ends: o.ends })))
            return { ok: true, questions, added, ends, stats: { ...stats, calls: m.calls }, gaps, cost_usd: m.cost }
        }
        await growAll({ ...shared, from: [...questions] })
        // The sectors with news, and every THIN one, news or not (thinSectors).
        const thin = thinSectors(questions)
        if (thin.length) stats.thin = thin
        const look = [...new Set([...sectors, ...thin])]
        const extra = look.length ? await fillGaps({ ...shared, sectors: look, thinOn: new Set(thin) }) : []
        await growAll({ ...shared, from: extra })
        const added = questions.filter(q => !had.has(q.id))
        const ends = questions.filter(q => had.has(q.id)).flatMap(q => q.options.filter(o => o.ends !== was.get(q.id).get(o.key)).map(o => ({ node_id: q.id, option: o.key, ends: o.ends })))
        logger.info(LOG, 'the network grown', { added: added.length, grown: stats.grown, ended: stats.ended, failed: stats.failed, calls: m.calls, cost_usd: m.cost.toFixed(2) })
        return { ok: true, questions, added, ends, stats: { ...stats, calls: m.calls }, gaps, cost_usd: m.cost }
    } catch (err) {
        logger.warn(LOG, 'growing the network failed', { error: err.message })
        return { ok: false, reason: err.message, gaps, cost_usd: m.cost }
    }
}
