// THE SITUATION NETWORK'S RECORDS (docs/design/situation-network.md; plan step 1).
//
// Pure: the shapes, their checks and their ids. No I/O (store.js writes them). Every check returns
// `{ ok: true, value }` or `{ ok: false, reason }`; the reason is said to the model that wrote the record, so it can fix it.
//
// A RUN is one build or one update. Everything a run writes carries its `run_id`, so any week can be read back whole:
//   state     the dated snapshot (§2): six sections of items + the articles used
//   node      a question with 2–4 options (§3): open or settled, a dormant minority branch with its signpost, a lag
//   link      branch → node across trees (§4): a log-odds shift on one target option, weighted by its branch
//   dropped   the questions considered and not kept, with reasons and the counts (§3)
//   industry  an industry's score over every live path (§6), its early warning (§11.9) and would-be entries (§11.4)
//   forecast  one probability as set, for the scorecard (§9): who set it, the resolve date, the outcome
//   outside   an event that hits one industry and no node (§11.11)

import { randomUUID } from 'node:crypto'
import { isLayer, MACRO } from './sectors.js'

// 'question' (2026-11-29, forecast-questions.md §4): a user's question added to the latest run — no news, no update.
export const RUN_KINDS = Object.freeze(['build', 'rebuild', 'weekly', 'event', 'sectors', 'question'])
export const SECTIONS = Object.freeze(['regime', 'policy', 'money', 'stories', 'prices', 'calendar'])
export const TAGS = Object.freeze(['fact', 'reading'])
export const NODE_KINDS = Object.freeze(['open', 'settled'])
export const NODE_STATUSES = Object.freeze(['live', 'resolved', 'dropped', 'split'])
export const SET_BY = Object.freeze(['llm', 'roy'])
export const CONFIDENCE = Object.freeze(['low', 'high'])
export const BUCKETS = Object.freeze(['small', 'medium', 'large'])
/** When an effect starts after its branch happens, and how long it lasts — in order (horizon.js has the days). */
export const STARTS = Object.freeze(['now', 'months', 'next_year'])
export const LASTS = Object.freeze(['weeks', 'quarters', 'years'])
export const DROP_REASONS = Object.freeze(['low_impact', 'nearly_settled', 'duplicate', 'too_far_out', 'cap', 'story_full', 'long_full', 'starts_full', 'reworded', 'parent_resolved'])
/** What a starting question is (trees §5.1): a DECISION, a TREND, or a trend's CAUSE (why it keeps going) or RIVAL (what could break it). */
export const STORY_ROLES = Object.freeze(['decision', 'trend', 'cause', 'rival'])
export const EVENT_DECISIONS = Object.freeze(['moves_option', 'new_option', 'new_question', 'resolves', 'outside'])

/** A settled node has one option at or above this; below it the node is open (§3: "one option dominates"). */
export const SETTLED_AT = 0.8
/** The options of a node must sum to 1 within this. */
export const SUM_TOLERANCE = 0.011
export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 4

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** An option key: lower_snake, 1–40. */
export const KEY = /^[a-z0-9_]{1,40}$/
/** Any text → a lower_snake key (the model's "Imposed, then paused" → imposed_then_paused). Pure. */
export const snake = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)
const text = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const isProb = (p) => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1
/**
 * A REAL calendar date, YYYY-MM-DD. The ONE check every situation module uses (code review 2026-11-23: two copies
 * called toISOString on an Invalid Date and threw on "2027-06-00", killing a paid build). Never throws. Pure.
 */
export const realDate = (d) => {
    if (typeof d !== 'string' || !DATE.test(d)) return false
    const t = new Date(`${d}T00:00:00Z`)
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d
}
const ok = (value) => ({ ok: true, value })
const bad = (reason) => ({ ok: false, reason })

export const newId = (prefix) => `${prefix}_${randomUUID()}`

/** A lag in days, `{ min, max }`, 0 ≤ min ≤ max. */
export function checkLag(lag) {
    if (lag == null) return ok(null)
    const { min, max } = lag
    if (![min, max].every(n => Number.isInteger(n) && n >= 0)) return bad('lag must be { min, max } in whole days, both ≥ 0')
    if (min > max) return bad('lag.min must not exceed lag.max')
    return ok({ min, max })
}

/** One item of a state section (§2): a statement, its as-of date and source, fact or reading. */
export function checkItem(input = {}) {
    const statement = text(input.text, 400)
    if (!statement) return bad('an item needs its text')
    if (!realDate(input.as_of)) return bad(`"${statement.slice(0, 40)}": as_of must be a real YYYY-MM-DD date`)
    const source = text(input.source, 200)
    if (!source) return bad(`"${statement.slice(0, 40)}": every item needs its source`)
    if (!TAGS.includes(input.tag)) return bad(`"${statement.slice(0, 40)}": tag must be fact or reading`)
    const value = input.value == null ? null : (typeof input.value === 'number' && Number.isFinite(input.value) ? input.value : NaN)
    if (Number.isNaN(value)) return bad(`"${statement.slice(0, 40)}": value must be a number when given`)
    return ok({ text: statement, value, as_of: input.as_of, source, tag: input.tag })
}

/** A state (§2): every section present (an empty section is allowed and says so), every item checked. */
export function checkState(input = {}) {
    if (!realDate(input.as_of)) return bad('the state needs its as_of date')
    const sections = {}
    for (const name of SECTIONS) {
        const items = input.sections?.[name]
        if (!Array.isArray(items)) return bad(`section ${name} is missing (send [] if there is nothing)`)
        const out = []
        for (const it of items) {
            const c = checkItem(it)
            if (!c.ok) return bad(`${name}: ${c.reason}`)
            if (c.value.as_of > input.as_of) return bad(`${name}: "${c.value.text.slice(0, 40)}" is dated after the state's as_of`)
            out.push(c.value)
        }
        sections[name] = out
    }
    const articles = (Array.isArray(input.articles) ? input.articles : []).map(a => ({
        url: text(a?.url, 500), title: text(a?.title, 300), source: text(a?.source, 120),
        published_at: typeof a?.published_at === 'string' ? a.published_at : null,
    })).filter(a => a.url)
    const late = articles.find(a => a.published_at && a.published_at.slice(0, 10) > input.as_of)
    if (late) return bad(`article "${late.title.slice(0, 40)}" was published after the state's as_of`)
    return ok({ as_of: input.as_of, sections, articles })
}

/** A sector state's sections (situation-network-layers.md §4.2): the macro backdrop and prices by code, the rest by the model. */
export const SECTOR_SECTIONS = Object.freeze(['backdrop', 'prices', 'news', 'policy', 'calendar'])

/** A sector state: the sector's code, its date, every section checked like the macro state's, the articles it read. */
export function checkSectorState(input = {}) {
    if (!isLayer(input.sector) || input.sector === MACRO) return bad('a sector state names its sector code')
    const base = checkState({ as_of: input.as_of, sections: Object.fromEntries(SECTIONS.map(s => [s, []])), articles: input.articles })
    if (!base.ok) return bad(`sector ${input.sector}: ${base.reason}`)
    const sections = {}
    for (const name of SECTOR_SECTIONS) {
        const items = input.sections?.[name]
        if (!Array.isArray(items)) return bad(`sector ${input.sector}: section ${name} is missing (send [] if there is nothing)`)
        sections[name] = []
        for (const it of items) {
            const c = checkItem(it)
            if (!c.ok) return bad(`sector ${input.sector} ${name}: ${c.reason}`)
            if (c.value.as_of > input.as_of) return bad(`sector ${input.sector} ${name}: "${c.value.text.slice(0, 40)}" is dated after the state's as_of`)
            sections[name].push(c.value)
        }
    }
    return ok({ sector: input.sector, as_of: input.as_of, sections, articles: base.value.articles })
}

/**
 * A node (§3): 2–4 options summing to 1; open or settled DERIVED from the numbers (a settled node's top option is
 * ≥ SETTLED_AT); a settled node's minority options are dormant and each needs a signpost; a resolved node names the
 * option that happened and its evidence.
 */
export function checkNode(input = {}) {
    const question = text(input.question, 300)
    if (!question) return bad('a node needs its question')
    const tree = text(input.tree, 40)
    if (!tree) return bad(`"${question.slice(0, 40)}": a node needs its tree`)
    const raw = Array.isArray(input.options) ? input.options : []
    if (raw.length < MIN_OPTIONS || raw.length > MAX_OPTIONS) return bad(`"${question.slice(0, 40)}": a node has ${MIN_OPTIONS}–${MAX_OPTIONS} options`)
    const options = []
    for (const o of raw) {
        if (!KEY.test(String(o?.key ?? ''))) return bad(`"${question.slice(0, 40)}": option key must be lower_snake (a–z, 0–9, _)`)
        if (!text(o.label, 160)) return bad(`"${question.slice(0, 40)}": option ${o.key} needs a label`)
        if (!isProb(o.p)) return bad(`"${question.slice(0, 40)}": option ${o.key} needs p between 0 and 1`)
        // A branch's industry effects (industries.js mapBranches), kept on the branch so an update re-scores without
        // mapping again: [{ code, direction up|down, bucket, why, starts, lasts }] (no times on one mapped before 2026-11-25).
        // EVERY one is kept: a limit of 8 here (2026-11-23, before the market, the sectors and the themes were targets) cut
        // what the scoring had used, silently, the last added first (2026-12-10: the themes stored 1,048 of 1,483).
        const effects = (Array.isArray(o.effects) ? o.effects : [])
            .filter(e => e && e.code && ['up', 'down'].includes(e.direction) && BUCKETS.includes(e.bucket))
            .map(e => ({ code: String(e.code), direction: e.direction, bucket: e.bucket, why: text(e.why, 300) || null,
                ...(STARTS.includes(e.starts) ? { starts: e.starts } : {}), ...(LASTS.includes(e.lasts) ? { lasts: e.lasts } : {}) }))
        options.push({ key: o.key, label: text(o.label, 160), p: o.p, signpost: text(o.signpost, 240) || null, effects,
            ends: text(o.ends, 240) || null })   // why this answer has no follow-up (trees.js); null: it has one, or none was decided
    }
    if (new Set(options.map(o => o.key)).size !== options.length) return bad(`"${question.slice(0, 40)}": option keys must be distinct`)
    const sum = options.reduce((s, o) => s + o.p, 0)
    if (Math.abs(sum - 1) > SUM_TOLERANCE) return bad(`"${question.slice(0, 40)}": options sum to ${sum.toFixed(3)}, not 1`)
    const top = options.reduce((a, b) => (b.p > a.p ? b : a))
    const kind = top.p >= SETTLED_AT ? 'settled' : 'open'
    for (const o of options) o.dormant = kind === 'settled' && o.key !== top.key
    const missing = options.find(o => o.dormant && !o.signpost)
    if (missing) return bad(`"${question.slice(0, 40)}": dormant option ${missing.key} needs a signpost (what would show it is happening)`)
    const lag = checkLag(input.lag)
    if (!lag.ok) return bad(`"${question.slice(0, 40)}": ${lag.reason}`)
    if (input.resolve_by != null && !realDate(input.resolve_by)) return bad(`"${question.slice(0, 40)}": resolve_by must be a real date`)
    const status = input.status ?? 'live'
    if (!NODE_STATUSES.includes(status)) return bad(`status must be one of ${NODE_STATUSES.join(', ')}`)
    let resolved = null
    if (status === 'resolved') {
        const r = input.resolved ?? {}
        if (!options.some(o => o.key === r.option)) return bad(`"${question.slice(0, 40)}": a resolved node names the option that happened`)
        if (!text(r.evidence, 600)) return bad(`"${question.slice(0, 40)}": a resolution needs its evidence`)
        if (!realDate(r.on)) return bad(`"${question.slice(0, 40)}": a resolution needs its date`)
        // UNFORESEEN: what happened was not what its options assumed (situation-network-outcomes.md §3) — counted.
        resolved = { option: r.option, evidence: text(r.evidence, 600), on: r.on, by: SET_BY.includes(r.by) ? r.by : 'llm', unforeseen: r.unforeseen === true }
    }
    if (input.confidence != null && !CONFIDENCE.includes(input.confidence)) return bad('confidence must be low or high')
    // The numbers at Roy's last review — the drift rule's baseline (§11.1): the card shows a node that has moved more
    // than ~10 points since then. Null until he first reviews it.
    let review = null
    if (input.review != null) {
        const r = input.review
        if (!realDate(r.on) || typeof r.p !== 'object' || r.p === null) return bad(`"${question.slice(0, 40)}": review is { on, p: { option: p } }`)
        const keys = new Set(options.map(o => o.key))
        const p = {}
        for (const [k, v] of Object.entries(r.p)) {
            if (!keys.has(k) || !isProb(v)) return bad(`"${question.slice(0, 40)}": review.p.${k} is not an option with a probability`)
            p[k] = v
        }
        review = { on: r.on, p }
    }
    // A node can hang under ONE branch of a parent (a tree): its probabilities are then CONDITIONAL on that branch, and
    // a path's probability is the product along it (the design's 0.85 × 0.25 × 0.75 × 0.55).
    let given = null
    if (input.given != null) {
        if (!input.given.node_id || !KEY.test(String(input.given.option ?? ''))) return bad(`"${question.slice(0, 40)}": given is { node_id, option } — the branch this node hangs under`)
        given = { node_id: input.given.node_id, option: input.given.option }
    }
    // The ANCHOR: the numbers as last SET (by the model or Roy) and each incoming link's source branch at that moment.
    // Propagation moves a node from its anchor by how much its sources have moved SINCE (propagate.js).
    let anchor = null
    if (input.anchor != null) {
        const a = input.anchor
        if (typeof a.p !== 'object' || a.p === null || typeof a.src !== 'object' || a.src === null) return bad(`"${question.slice(0, 40)}": anchor is { p, src }`)
        anchor = { p: { ...a.p }, src: { ...a.src }, on: a.on ?? null }
    }
    const impact = ['low', 'medium', 'high'].includes(input.impact) ? input.impact : null
    // Dormant branches whose signposts fired (§11.9): [{ option, on, evidence }] — the early warnings' source.
    const woken = (Array.isArray(input.woken) ? input.woken : []).filter(w => options.some(o => o.key === w?.option))
        .map(w => ({ option: w.option, on: realDate(w.on) ? w.on : null, evidence: text(w.evidence, 400) || null }))
    // The LAYER (situation-network-layers.md §2): 'macro' or the sector code a sector state asked it in. A node from
    // before the sector layer is macro.
    const layer = input.layer == null ? MACRO : input.layer
    if (!isLayer(layer)) return bad(`"${question.slice(0, 40)}": layer must be macro or a sector code`)
    // Its ORIGIN: the layer it was born in (sectors.originOf) — differs from `layer` only once it was promoted.
    const origin = input.origin == null ? layer : input.origin
    if (!isLayer(origin)) return bad(`"${question.slice(0, 40)}": origin must be macro or a sector code`)
    // A starting question's ROLE (trees §5.1) and, for a cause or rival, the tree of the trend it is about. Null before trees.
    const role = STORY_ROLES.includes(input.role) ? input.role : null
    const role_of = (role === 'cause' || role === 'rival') ? (text(input.role_of, 40) || null) : null
    // The day the missing-outcomes review last CHANGED it (an option added, or this question written as a rewording):
    // the review leaves it alone for REVIEW_QUIET_DAYS after (trees §6.1, no endless rewording). Null: never changed.
    const changed_on = realDate(input.changed_on) ? input.changed_on : null
    // The day it was ASKED (Roy, 2026-11-27): only what happens on or after it answers it, never an event already
    // running ("is there a strike on Iran?" was answered by a war 267 days old). Null on a node from before.
    const asked_on = realDate(input.asked_on) ? input.asked_on : null
    // The THEMES a story was written to decide (layers §8.4): kept whatever the mapping does, so a theme stays covered.
    const themes = [...new Set((Array.isArray(input.themes) ? input.themes : []).map(String).filter(c => /^T_[a-z0-9_]+$/.test(c)))].slice(0, 4)
    // A USER's question (forecast-questions.md, 2026-11-29): who asked it and when it joined — it keeps its own places
    // beside the caps (layers / treeBuild: USER_CAP), never dropped by them.
    const asked_by = input.asked_by && typeof input.asked_by === 'object' && input.asked_by.user ? { user: String(input.asked_by.user), on: realDate(input.asked_by.on) ? input.asked_by.on : null } : null
    return ok({
        given, anchor, impact, woken, layer, origin, role, role_of, changed_on, asked_on, ...(themes.length ? { themes } : {}), ...(asked_by ? { asked_by } : {}),
        review,
        node_id: input.node_id ?? newId('node'), tree, question, kind, status, options,
        lag: lag.value, resolve_by: input.resolve_by ?? null, resolved,
        reasoning: text(input.reasoning, 2000) || null, confidence: input.confidence ?? null,
        set_by: SET_BY.includes(input.set_by) ? input.set_by : 'llm',
        split_from: input.split_from ?? null,
    })
}

/**
 * A link (§4, plan §6): from one BRANCH (node + option) to one option of another node. `shift` is in log-odds, signed
 * (+ raises the target option); propagation weights it by the probability of the branch it starts from.
 */
export function checkLink(input = {}, nodesById = null) {
    const from = input.from ?? {}, to = input.to ?? {}
    if (!from.node_id || !KEY.test(String(from.option ?? ''))) return bad('a link starts on a branch: from { node_id, option }')
    if (!to.node_id || !KEY.test(String(to.option ?? ''))) return bad('a link ends on an option: to { node_id, option }')
    if (from.node_id === to.node_id) return bad('a link joins two different nodes')
    const shift = input.shift
    if (typeof shift !== 'number' || !Number.isFinite(shift) || shift === 0 || Math.abs(shift) > 3) return bad('shift is a log-odds number, non-zero, at most 3 either way')
    const lag = checkLag(input.lag)
    if (!lag.ok) return bad(lag.reason)
    if (nodesById) {
        const f = nodesById.get(from.node_id), t = nodesById.get(to.node_id)
        if (!f || !f.options.some(o => o.key === from.option)) return bad(`link from ${from.node_id}.${from.option}: no such branch`)
        if (!t || !t.options.some(o => o.key === to.option)) return bad(`link to ${to.node_id}.${to.option}: no such option`)
    }
    return ok({
        link_id: input.link_id ?? newId('link'),
        from: { node_id: from.node_id, option: from.option }, to: { node_id: to.node_id, option: to.option },
        shift, lag: lag.value, why: text(input.why, 400) || null, live: input.live !== false,
    })
}

/** The dropped list (§3): the counts must add up, and every dropped question has its options and a reason. */
export function checkDropped(input = {}) {
    const list = Array.isArray(input.dropped) ? input.dropped : []
    const dropped = []
    for (const d of list) {
        const question = text(d?.question, 300)
        if (!question) return bad('a dropped question needs its question')
        if (!DROP_REASONS.includes(d.reason)) return bad(`"${question.slice(0, 40)}": reason must be one of ${DROP_REASONS.join(', ')}`)
        if (d.reason === 'duplicate' && !d.duplicate_of) return bad(`"${question.slice(0, 40)}": a duplicate names the node it duplicates`)
        dropped.push({
            question, reason: d.reason, note: text(d.note, 240) || null, duplicate_of: d.duplicate_of ?? null,
            options: (Array.isArray(d.options) ? d.options : []).map(o => text(o, 160)).filter(Boolean),
            flagged: d.flagged === true, layer: isLayer(d.layer) ? d.layer : MACRO,
        })
    }
    const { considered, open, settled } = input
    const resolved = input.resolved ?? 0   // questions that have been answered (they leave open/settled, and stay counted)
    if (![considered, open, settled, resolved].every(n => Number.isInteger(n) && n >= 0)) return bad('considered, open, settled and resolved are counts')
    if (considered !== open + settled + resolved + dropped.length) return bad(`counts do not add up: ${considered} considered ≠ ${open} open + ${settled} settled + ${resolved} resolved + ${dropped.length} dropped`)
    return ok({ considered, open, settled, resolved, dropped })
}

/** An industry's score for one run (§6). Chances in [0, 1], win + lose ≤ 1 (the rest is "no clear effect"). */
const macroOf = (m) => (m && isProb(m.p_win) && isProb(m.p_lose) ? { p_win: m.p_win, p_lose: m.p_lose } : null)
const heldOf = (h) => (h && isProb(h.p_win) && isProb(h.p_lose) ? { p_win: h.p_win, p_lose: h.p_lose } : null)
/** The chance of a LARGE move each way (industries.TAIL_AT; coverage §6). Null on a run from before 2026-11-30. */
const tailOf = heldOf
const farOf = (f) => (f && isProb(f.p_win) && isProb(f.p_lose) && f.p_win + f.p_lose <= 1 + SUM_TOLERANCE ? {
    p_win: f.p_win, p_lose: f.p_lose, bucket: BUCKETS.includes(f.bucket) ? f.bucket : null, agreement: isProb(f.agreement) ? f.agreement : null,
    expected: typeof f.expected === 'number' && Number.isFinite(f.expected) ? f.expected : null, paths: Array.isArray(f.paths) ? f.paths.slice(0, 50) : [], macro: macroOf(f.macro),
    open: typeof f.open === 'boolean' ? f.open : null, held: heldOf(f.held), tail: tailOf(f.tail),
} : null)

/**
 * The longest code a scored row keeps. It was 20, and a theme's code is `T_` + up to 24 (themes.themeCode): dev 2026-11-29
 * stored `T_optics_in_data_centres` as `T_optics_in_data_cen`, the effects kept the full code, so a re-score made two rows
 * that the save cut to one code — the unique index refused the user's question. Longer than any code we make.
 */
export const CODE_MAX = 40

/**
 * WHAT A RUN CARRIES from the one before when it does not make it again (one helper for every writer: an override, a reopen,
 * a user's question, an event update, a theme made live): the tree marker (update.isTreeRun), the sector layer, the targets
 * mapped onto, and the coverage contract's record — its MAPPED-SMALLER places are what the next weekly holds (2026-11-30:
 * the writers carried the first three by hand and dropped the fourth, so the weekly after one would ask ~300 places again).
 * Pure.
 */
export function carriedStats(p = {}) {
    return { ...(p?.trees ? { trees: p.trees } : {}), ...(p?.sectors ? { sectors: p.sectors } : {}), ...(p?.mapped_targets ? { mapped_targets: p.mapped_targets } : {}),
        ...(p?.coverage ? { coverage: p.coverage } : {}) }
}

export function checkIndustry(input = {}) {
    const code = text(input.code, CODE_MAX), name = text(input.name, 120)
    if (!code || !name) return bad('an industry needs its code and name')
    const { p_win, p_lose } = input
    if (!isProb(p_win) || !isProb(p_lose)) return bad(`${name}: p_win and p_lose are between 0 and 1`)
    if (p_win + p_lose > 1 + SUM_TOLERANCE) return bad(`${name}: p_win + p_lose exceed 1`)
    if (input.bucket != null && !BUCKETS.includes(input.bucket)) return bad(`${name}: bucket must be small, medium or large`)
    if (input.agreement != null && !isProb(input.agreement)) return bad(`${name}: agreement is a share between 0 and 1`)
    return ok({
        level: text(input.level, 20) || 'sub_industry', code, name, p_win, p_lose,
        bucket: input.bucket ?? null, agreement: input.agreement ?? null,
        expected: typeof input.expected === 'number' && Number.isFinite(input.expected) ? input.expected : null,
        paths: Array.isArray(input.paths) ? input.paths.slice(0, 50) : [],
        early_warning: input.early_warning ?? null,
        // A question still open acts on it in this window (industries.isCall: a call needs it). Null on a run from before.
        open: typeof input.open === 'boolean' ? input.open : null,
        // The chances over the open questions alone (industries.callSide: a call must hold there too). Null before.
        held: heldOf(input.held),
        tail: tailOf(input.tail),
        // The chances over the MACRO branches alone (layers §6): the macro layer's own industry score, kept beside.
        macro: macroOf(input.macro),
        // The FAR window's score (horizons §4): the top-level numbers are the near window's. Null on a run from before it.
        far: farOf(input.far),
    })
}

/** One logged probability (§9). `llm_p` keeps the model's number when Roy overrode it. */
export function checkForecast(input = {}) {
    if (!input.node_id || !KEY.test(String(input.option ?? ''))) return bad('a forecast names its node and option')
    if (!isProb(input.p)) return bad('a forecast needs p between 0 and 1')
    if (!SET_BY.includes(input.set_by)) return bad('set_by must be llm or roy')
    if (input.llm_p != null && !isProb(input.llm_p)) return bad('llm_p must be between 0 and 1')
    if (input.set_by === 'roy' && input.llm_p == null) return bad("an override keeps the model's number (llm_p)")
    if (input.resolve_by != null && !realDate(input.resolve_by)) return bad('resolve_by must be a real date')
    return ok({
        forecast_id: input.forecast_id ?? newId('fc'), node_id: input.node_id, option: input.option,
        p: input.p, set_by: input.set_by, llm_p: input.llm_p ?? null, reviewed: input.reviewed === true,
        resolve_by: input.resolve_by ?? null, outcome: null, resolved_on: null, layer: isLayer(input.layer) ? input.layer : MACRO,
        // Set on a FOLLOW-UP (trees §7): its odds were conditional on a branch still open, so it is graded apart from the
        // starting questions. A row from before the trees is a starting question.
        follow_up: input.follow_up === true,
    })
}

/**
 * The day a question was asked, or null when it was not recorded (a question from before 2026-11-27). NOT its review date:
 * that moves every time the question is on the card (the drift baseline), and would make an old question look newer than the
 * event that answered it. Pure.
 */
export const askedOn = (n) => n?.asked_on ?? null

/** Is this node a follow-up whose odds are CONDITIONAL now: it hangs under a branch of a question still live? Pure. */
export const isFollowUp = (n, nodes) => Boolean(n?.given) && nodes.some(p => p.node_id === n.given.node_id && p.status === 'live')

/** An event outside the network (§11.11): it hits named industries and no node. */
export function checkOutside(input = {}) {
    const what = text(input.text, 400)
    if (!what) return bad('an outside event needs its text')
    if (!realDate(input.date)) return bad('an outside event needs its date')
    const industries = (Array.isArray(input.industries) ? input.industries : []).map(i => text(i, 120)).filter(Boolean)
    if (!industries.length) return bad('an outside event names the industry it hits')
    // The sectors it hits (codes): the macro call's outside stories are ROUTED to those sectors' calls.
    const sectors = (Array.isArray(input.sectors) ? input.sectors : []).filter(x => x !== MACRO && isLayer(x))
    const routed_to = (Array.isArray(input.routed_to) ? input.routed_to : []).filter(x => sectors.includes(x))
    return ok({ event_id: input.event_id ?? newId('out'), date: input.date, text: what, industries, sectors, routed_to, source: text(input.source, 300) || null, promoted_to: null })
}

/** A run's header (plan §1). */
export function checkRun(input = {}) {
    if (!RUN_KINDS.includes(input.kind)) return bad(`run kind must be one of ${RUN_KINDS.join(', ')}`)
    if (!realDate(input.as_of)) return bad('a run needs its as_of date')
    if (input.kind === 'event' && !text(input.trigger, 300)) return bad('an event run names its trigger')
    return ok({
        run_id: input.run_id ?? newId('run'), kind: input.kind, as_of: input.as_of,
        trigger: text(input.trigger, 300) || null, parent_run_id: input.parent_run_id ?? null,
    })
}

/** A probabilities list over a node's option keys → numbers summing to 1, or null if it does not fit. Pure. */
export function fitProbabilities(keys, list) {
    const m = new Map((list ?? []).map(x => [x.option, Math.max(0, Number(x.value) || 0)]))
    const xs = keys.map(k => m.get(k) ?? 0)
    const s = xs.reduce((a, b) => a + b, 0)
    return s > 0 ? xs.map(x => x / s) : null
}

/** A live node whose numbers were just SET → its kind and dormant flags from them. Pure. */
export function withKind(n) {
    if (n.status !== 'live') return n
    const top = n.options.reduce((a, b) => (b.p > a.p ? b : a))
    const kind = top.p >= SETTLED_AT ? 'settled' : 'open'
    return { ...n, kind, options: n.options.map(o => ({ ...o, dormant: kind === 'settled' && o.key !== top.key })) }
}
