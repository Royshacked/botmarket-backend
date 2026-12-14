// THE TRADE'S RECORD — Prometheus as the network's company layer (docs/design/prometheus-company-layer.md §4, §6;
// build step 1). Pure: the shapes and their checks. No I/O (store.js writes them). Every check returns `{ ok: true, value }`
// or `{ ok: false, reason }`; the reason is said to the model that wrote the draft, so it can fix it.
//
// Two shapes:
//   DRAFT  what HE writes — per horizon: the date it ends on, what decides it, its scenarios (each a path: the answers it
//          needs, its valuation inputs, its odds), conviction, what breaks it; or QUIET with the reason. Plus the
//          questions he wrote or linked, one line (the trade, or why there is none), and the story.
//   TRADE  what is STORED — the draft completed by code: each scenario priced, the horizon's PT (Σ odds × price), its σ
//          band, the band against SPY and the verdict (BUY · HOLD · SELL; a SELL is a short trade), whether there is a
//          trade at all, the input it read (the state diff compares against it, §7.1), and what made it (§7.2).
//
// The pricing itself (compute_valuation over the scenarios, §5) is pricing.js; this file only holds the result to its shape.

import { randomUUID } from 'node:crypto'
import { realDate, KEY } from '../house/dates.js'
import { VALUATION_METHODS } from '../valuation.engine.js'
import { STOCK } from '../assets/index.js'
import { checkEffects, BINS } from './worlds.js'

/** The verdict on a horizon (Roy: "like the analysts' verdict today — buy/hold/sell"; a SELL is a short). */
export const VERDICTS = Object.freeze(['buy', 'hold', 'sell'])
/** The band against SPY in the stock's σ (ratingBands.js) — the verdict is its side. */
export const BANDS = Object.freeze(['strong_buy', 'buy', 'hold', 'sell', 'strong_sell'])
export const VERDICT_OF = Object.freeze({ strong_buy: 'buy', buy: 'buy', hold: 'hold', sell: 'sell', strong_sell: 'sell' })
export const CONVICTION = Object.freeze(['low', 'medium', 'high'])
/** Which way a scenario takes the company from today's value: `flat` is the rest of the world (§5). */
export const DIRECTIONS = Object.freeze(['up', 'down', 'flat'])
/** What starts a run: a FIRST look (or a name named again, its trade past the guard) … */
export const START_TRIGGERS = Object.freeze(['named', 'asked', 'switch'])
/** … or a REVISION of a live trade (§7.2), always with `prev`. */
// `event_unasked` (state-chain.md §11.2): a known event of his name without its question — the register's gap wakes him.
// `follow_up_gap` (one-source.md §2.6): an answer of his question at 20%+ with no follow-up and no end — inside the caps.
export const REVISION_TRIGGERS = Object.freeze(['event_unasked', 'follow_up_gap', 'question_resolved', 'company_event', 'analyst_action', 'call_flipped',
    'paths_changed', 'calendar_changed', 'target_reached', 'adverse_move', 'horizon_ended', 'max_age', 'odds_moved', 'split', 'rule_changed'])
/** The revisions code makes alone (the light update, §7; a stock split, prometheus/split.js; a house rule applied to the
 *  stored horizons, pricing.ruleRevision): no model, his horizons and story kept. */
export const LIGHT_TRIGGERS = Object.freeze(['odds_moved', 'split', 'rule_changed'])
export const TRIGGERS = Object.freeze([...START_TRIGGERS, ...REVISION_TRIGGERS])
export const STATUSES = Object.freeze(['live', 'superseded'])

export const MIN_HORIZONS = 1
/** "Usually one to three" (§4.2); four at most. */
export const MAX_HORIZONS = 4
/** A horizon ends 1–24 months out (§4.2): no sooner than a week, no later than 24 months and a week. */
export const MIN_HORIZON_DAYS = 7
export const MAX_HORIZON_DAYS = 738
export const MIN_SCENARIOS = 2
export const MAX_SCENARIOS = 8
export const MAX_ANSWERS = 6
/** A horizon's scenarios' odds sum to 1 within this (the network's tolerance). */
export const SUM_TOLERANCE = 0.011
/** The input snapshot's bounds — the collection sits under the cluster's 512 MB (project_atlas_quota). */
export const MAX_PATHS = 300
export const MAX_CALENDAR = 60
// GUARDS, not caps (one-source.md §5b, Roy 2026-12-07: content is not capped): 10× the old limit, never reached by real use.
export const MAX_QUESTIONS = 400
/** THE COMPANY'S KNOWN EVENTS (one-source.md §3.1; Roy, 2026-12-07: "any known event of the company — reports, merge, FDA
 *  approval, contract etc."): the kinds his hand-in names them by. The report is code's own (reportRefusal), never listed. */
// The kinds are the STOCK's (assets/stock.js — one-source.md §4: another class names its own).
export const EVENT_KINDS = STOCK.EVENTS.kinds
export const MAX_EVENTS = 120

/** A ticker: upper case, 1–12, letters first (themes.js's rule). */
export const TICKER = /^[A-Z][A-Z0-9.-]{0,11}$/
const DAY_MS = 86_400_000

const ok = (value) => ({ ok: true, value })
const bad = (reason) => ({ ok: false, reason })
const text = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const isProb = (p) => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1
const isPos = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0
const isNum = (n) => typeof n === 'number' && Number.isFinite(n)
const days = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

export const newTradeId = () => `trd_${randomUUID()}`

/** One answer a scenario rests on: a network question and one of its options. */
function checkAnswer(a = {}, where, { stored = false } = {}) {
    const node_id = text(a.node_id, 80)
    if (!node_id) return bad(`${where}: an answer needs its question (node_id)`)
    if (!KEY.test(String(a.option ?? ''))) return bad(`${where}: answer on ${node_id} needs one of that question's answer KEYS as listed (lower_snake), not its words`)
    if (!stored) return ok({ node_id, option: a.option })
    // Stored: the chance the answer had when the scenario was priced (pricing.js) — the light update rescales from it (§7).
    if (a.p != null && !isProb(a.p)) return bad(`${where}: answer on ${node_id}: p must be a probability 0–1`)
    return ok({ node_id, option: a.option, p: a.p ?? null })
}

/**
 * One scenario of a horizon (§5): a path — the answers it needs, its valuation inputs, its odds. An `up` or `down` path
 * rests on at least one answer (predict the EVENT); `flat` (the rest of the world) may rest on none. Pure.
 */
export function checkScenario(s = {}, where = 'scenario', { stored = false, worlds = false } = {}) {
    if (!KEY.test(String(s.key ?? ''))) return bad(`${where}: key must be lower_snake (1–40)`)
    const at = `${where} "${s.key}"`
    const label = text(s.label, 200)
    if (!label) return bad(`${at}: needs its label — the path in words`)
    if (!DIRECTIONS.includes(s.direction)) return bad(`${at}: direction must be up, down or flat`)
    if (!isProb(s.p)) return bad(`${at}: p must be a probability 0–1`)
    const raw = Array.isArray(s.answers) ? s.answers : []
    if (raw.length > MAX_ANSWERS) return bad(`${at}: at most ${MAX_ANSWERS} answers`)
    const answers = []
    for (const a of raw) {
        const c = checkAnswer(a, at, { stored })
        if (!c.ok) return c
        if (answers.some(x => x.node_id === c.value.node_id)) return bad(`${at}: two answers on ${c.value.node_id}`)
        answers.push(c.value)
    }
    // A path summed from the worlds (worlds.js) may hold no named answer: today's price moved past the value with none.
    if (!worlds && s.direction !== 'flat' && answers.length === 0) return bad(`${at}: an ${s.direction} path rests on at least one answer — the event that moves it`)
    const method = s.method == null ? 'pe' : s.method
    if (!VALUATION_METHODS.includes(method)) return bad(`${at}: method must be one of ${VALUATION_METHODS.join(', ')}`)
    if (s.multiple != null && !isPos(s.multiple)) return bad(`${at}: multiple must be a positive number`)
    if (s.forward_metric != null && !isNum(s.forward_metric)) return bad(`${at}: forward_metric must be a number`)
    const value = { key: s.key, label, direction: s.direction, answers, method, multiple: s.multiple ?? null, forward_metric: s.forward_metric ?? null, p: s.p }
    if (stored) {   // priced by code (pricing.js); a draft's own `price` is ignored — the price is code's
        if (!isPos(s.price)) return bad(`${at}: price must be a positive number`)
        value.price = s.price
        // What it was priced on: the multiple and the forward metric used (his, else today's — pricing.priceScenario), and
        // the joint chance of its answers then (null: none, or one unknown) — the light update's base (§7).
        if (s.valued != null && (!isPos(s.valued?.multiple) || !isNum(s.valued?.forward_metric))) return bad(`${at}: valued is { multiple, forward_metric }`)
        if (s.joint != null && !isProb(s.joint)) return bad(`${at}: joint must be a probability 0–1`)
        value.valued = s.valued ? { multiple: s.valued.multiple, forward_metric: s.valued.forward_metric } : null
        value.joint = s.joint ?? null
        if (s.p_his != null && !isProb(s.p_his)) return bad(`${at}: p_his must be a probability 0–1`)
        value.p_his = 'p_his' in s ? s.p_his : s.p
    }
    return ok(value)
}

/**
 * One horizon as HE writes it: `ends_on` (a real date, 1 week – 24 months after `today`), `decided_by` (what decides it),
 * then EITHER `quiet` (the reason there is no path) OR 2–8 scenarios whose odds sum to 1 with at least one up and one
 * down (§3: "every horizon has at least one path up and one path down, or it is quiet"); `conviction` and `breaks`. Pure.
 */
export function checkHorizonDraft(h = {}, { today, where = 'horizon', stored = false } = {}) {
    if (!realDate(h.ends_on)) return bad(`${where}: ends_on must be a real YYYY-MM-DD date`)
    const at = `${where} (${h.ends_on})`
    if (realDate(today)) {
        const d = days(today, h.ends_on)
        if (d < MIN_HORIZON_DAYS) return bad(`${at}: ends too soon — at least ${MIN_HORIZON_DAYS} days out`)
        if (d > MAX_HORIZON_DAYS) return bad(`${at}: ends too far — 24 months at most`)
    }
    const decided_by = text(h.decided_by, 300)
    if (!decided_by) return bad(`${at}: decided_by — what decides this horizon (the print, the readout, the cycle)`)
    const quiet = h.quiet == null ? null : text(h.quiet, 400) || null
    const conviction = h.conviction == null && quiet ? null : h.conviction
    if (!quiet && !CONVICTION.includes(conviction)) return bad(`${at}: conviction must be low, medium or high`)
    const raw = Array.isArray(h.scenarios) ? h.scenarios : []
    if (quiet && raw.length) return bad(`${at}: a quiet horizon has no scenarios — drop them or drop quiet`)
    // PRICED ON THE WORLDS (prometheus-world-pricing.md): he writes what each answer does to the value (`effects`); the
    // paths are code's summary of the worlds — none from him in a draft; stored, 1–5 summing to 1, either side or none.
    const hasEffects = Array.isArray(h.effects) && h.effects.length > 0
    if (quiet && hasEffects) return bad(`${at}: a quiet horizon has no effects — drop them or drop quiet`)
    if (!quiet && hasEffects) {
        const e = checkEffects(h.effects, at)
        if (!e.ok) return e
        const method = h.method == null ? 'pe' : h.method
        if (!VALUATION_METHODS.includes(method)) return bad(`${at}: method must be one of ${VALUATION_METHODS.join(', ')}`)
        const scenarios = []
        if (stored) {
            if (!raw.length || raw.length > BINS.length) return bad(`${at}: 1–${BINS.length} paths summed from the worlds`)
            for (const s of raw) { const c = checkScenario(s, at, { stored, worlds: true }); if (!c.ok) return c; scenarios.push(c.value) }
            const sum = scenarios.reduce((t, s) => t + s.p, 0)
            if (Math.abs(sum - 1) > SUM_TOLERANCE) return bad(`${at}: the paths' shares sum to ${sum.toFixed(3)}, not 1`)
        } else if (raw.length) return bad(`${at}: no scenarios — write effects (what each answer does to the value); code prices the worlds into paths`)
        const breaks = text(h.breaks, 400)
        if (!breaks) return bad(`${at}: breaks — the answer that, if it lands, ends this horizon's call`)
        return ok({ ends_on: h.ends_on, decided_by, quiet: null, conviction, breaks, method, effects: e.value, scenarios, ...(stored && h.worlds ? { worlds: h.worlds } : {}) })
    }
    const scenarios = []
    if (!quiet) {
        if (raw.length < MIN_SCENARIOS || raw.length > MAX_SCENARIOS) return bad(`${at}: ${MIN_SCENARIOS}–${MAX_SCENARIOS} scenarios, or quiet with the reason`)
        for (const s of raw) {
            const c = checkScenario(s, at, { stored })
            if (!c.ok) return c
            if (scenarios.some(x => x.key === c.value.key)) return bad(`${at}: two scenarios share the key "${c.value.key}"`)
            scenarios.push(c.value)
        }
        const sum = scenarios.reduce((t, s) => t + s.p, 0)
        if (Math.abs(sum - 1) > SUM_TOLERANCE) return bad(`${at}: the scenarios' odds sum to ${sum.toFixed(3)}, not 1 — add a flat "rest of the world" scenario or fix the odds`)
        if (!scenarios.some(s => s.direction === 'up') || !scenarios.some(s => s.direction === 'down')) {
            return bad(`${at}: at least one path up and one down — or quiet, with the reason`)
        }
    }
    const breaks = text(h.breaks, 400)
    if (!quiet && !breaks) return bad(`${at}: breaks — the answer that, if it lands, ends this horizon's call`)
    return ok({ ends_on: h.ends_on, decided_by, quiet, conviction: quiet ? null : conviction, breaks: breaks || null, scenarios })
}

/**
 * HIS DRAFT for one company → `{ ok, value }`: 1–4 horizons in date order, the questions he wrote or linked, `why` (one
 * line — the trade, or why there is none) and the story. `today` (YYYY-MM-DD) dates the horizons. Pure.
 */
export function checkDraft(d = {}, { today, stored = false } = {}) {
    const raw = Array.isArray(d.horizons) ? d.horizons : []
    if (raw.length < MIN_HORIZONS || raw.length > MAX_HORIZONS) return bad(`${MIN_HORIZONS}–${MAX_HORIZONS} horizons, set for this company`)
    const horizons = []
    for (const [i, h] of raw.entries()) {
        const c = checkHorizonDraft(h, { today, where: `horizon ${i + 1}`, stored })
        if (!c.ok) return c
        const last = horizons.at(-1)
        if (last && c.value.ends_on <= last.ends_on) return bad(`horizon ${i + 1}: horizons in date order, each ending after the one before`)
        horizons.push(c.value)
    }
    const qs = Array.isArray(d.questions) ? d.questions.map(q => text(q, 80)).filter(Boolean) : []
    const why = text(d.why, 400)
    if (!why) return bad('why — one line: the trade, or why there is none')
    const story = String(d.story ?? '').trim().slice(0, 6000)
    if (!story) return bad('the story — what could lift it, what could sink it, the odds and the dates, what breaks the trade')
    const ev = checkEvents(d.events, { today, searched: d.searched, stored })
    if (!ev.ok) return ev
    // An event's question is one the trade rests on. The guard counts them merged (review 2026-12-06: checked before the
    // merge, a hand-in passed and its save was then refused).
    const questions = [...new Set([...qs, ...ev.value.events.map(e => e.question)])]
    if (questions.length > MAX_QUESTIONS) return bad(`at most ${MAX_QUESTIONS} questions, the events' included (a guard on a runaway)`)
    return ok({ horizons, questions, why, story, ...ev.value })
}

/**
 * HIS COMPANY'S KNOWN EVENTS (one-source.md §3.1) → `{ ok, value: { events, searched } }`: each `{ what, kind, on | by,
 * question }` — `on` the scheduled day when one is set, else `by` the deadline; `question` the question that asks it (a
 * name, translated to the network's id before the save). None found is said with where he looked (`searched`) — at the
 * hand-in; a stored trade (`stored`) from before them has neither. `today` dates them (none: not checked). Pure.
 */
export function checkEvents(raw, { today = null, searched = null, stored = false } = {}) {
    const list = Array.isArray(raw) ? raw : []
    if (list.length > MAX_EVENTS) return bad(`events: at most ${MAX_EVENTS}`)
    const events = []
    for (const [i, e] of list.entries()) {
        const at = `event ${i + 1}`
        const what = text(e?.what, 200)
        if (!what) return bad(`${at}: what — the event in a few words`)
        if (!EVENT_KINDS.includes(e.kind)) return bad(`${at} (${what}): kind — one of ${EVENT_KINDS.join(', ')} (the report is code's, never listed)`)
        const on = e.on ?? null, by = e.by ?? null
        if ((on == null) === (by == null)) return bad(`${at} (${what}): on — its scheduled day — OR by — the deadline when no day is set; one of the two`)
        const day = on ?? by
        if (!realDate(day)) return bad(`${at} (${what}): ${on ? 'on' : 'by'} must be a date (YYYY-MM-DD)`)
        if (today && (day <= today || days(today, day) > MAX_HORIZON_DAYS)) return bad(`${at} (${what}): its date must be after ${today} and within 24 months`)
        const question = text(e.question, 80)
        if (!question) return bad(`${at} (${what}): question — the name of the question that asks it (N…, or the pq id of one you wrote)`)
        events.push({ what, kind: e.kind, on, by, question })
    }
    const said = text(searched, 300) || null
    if (!events.length && !said && !stored) return bad("events: the company's known events within your horizons (an FDA date, a vote, a deal, a court date, a contract, a trial readout…), each with its question — or, when there are none, `searched`: where you looked (its filings, its news, the web)")
    return ok({ events, searched: said })
}

/** The input a trade read, kept so the state diff (§7.1) has something to compare against. Bounded. Pure. */
export function checkInput(input = {}) {
    if (!isPos(input.price)) return bad('input: the price it was made at')
    const paths = Array.isArray(input.paths) ? input.paths : []
    if (paths.length > MAX_PATHS) return bad(`input: at most ${MAX_PATHS} paths`)
    for (const p of paths) {
        if (!text(p?.node_id, 80) || !KEY.test(String(p?.option ?? '')) || !isProb(p?.p)) return bad('input: a path is { node_id, option, p, effect? }')
        if (p.effect != null && !isNum(p.effect)) return bad(`input: path ${p.node_id}: effect must be a number`)
    }
    const calendar = Array.isArray(input.calendar) ? input.calendar : []
    if (calendar.length > MAX_CALENDAR) return bad(`input: at most ${MAX_CALENDAR} calendar events`)
    for (const e of calendar) {
        if (!realDate(e?.date) || !text(e?.kind, 40)) return bad('input: a calendar event is { date, kind, what? }')
    }
    const sigma = input.sigma ?? null
    if (sigma != null && (typeof sigma !== 'object' || Object.values(sigma).some(v => v != null && !isPos(v)))) return bad('input: sigma is { day, swing, long } as positive fractions')
    return ok({
        run_id: input.run_id ?? null,
        network_call: input.network_call ?? null,
        street: input.street ?? null,
        price: input.price,
        sigma,
        paths: paths.map(p => ({ node_id: p.node_id, option: p.option, p: p.p, effect: p.effect ?? null })),
        calendar: calendar.map(e => ({ date: e.date, kind: text(e.kind, 40), what: text(e.what, 200) || null, ...(e.node_id ? { node_id: text(e.node_id, 80) } : {}) })),
    })
}

/** One STORED horizon: the draft's, plus code's PT, σ band, band and verdict. A quiet horizon is a HOLD with no PT. Pure. */
function checkStoredHorizon(h = {}, { today, where }) {
    const c = checkHorizonDraft(h, { today, where, stored: true })
    if (!c.ok) return c
    const at = `${where} (${h.ends_on})`
    if (!/^h[1-9]$/.test(String(h.key ?? ''))) return bad(`${at}: key must be h1…h${MAX_HORIZONS}`)
    if (!BANDS.includes(h.band)) return bad(`${at}: band must be one of ${BANDS.join(', ')}`)
    if (VERDICT_OF[h.band] !== h.verdict) return bad(`${at}: the verdict ${h.verdict} is not the band ${h.band}'s side`)
    if (c.value.quiet) {
        if (h.verdict !== 'hold') return bad(`${at}: a quiet horizon is a hold`)
        return ok({ key: h.key, ...c.value, pt: null, pt_low: null, pt_high: null, sigma_pct: null, implied_pct: null, band: 'hold', verdict: 'hold' })
    }
    if (!isPos(h.pt)) return bad(`${at}: pt must be a positive number`)
    if (!isPos(h.pt_low) || !isPos(h.pt_high) || !(h.pt_low <= h.pt && h.pt <= h.pt_high)) return bad(`${at}: the σ band must hold the PT (pt_low ≤ pt ≤ pt_high)`)
    if (h.sigma_pct != null && !isPos(h.sigma_pct)) return bad(`${at}: sigma_pct must be positive`)
    if (!isNum(h.implied_pct)) return bad(`${at}: implied_pct must be a number`)
    return ok({ key: h.key, ...c.value, pt: h.pt, pt_low: h.pt_low, pt_high: h.pt_high, sigma_pct: h.sigma_pct ?? null, implied_pct: h.implied_pct, band: h.band, verdict: h.verdict })
}

/**
 * A STORED TRADE → `{ ok, value }`: who and when, what made it (a revision trigger needs `prev`), the input it read, the
 * horizons completed by code, `has_trade` true exactly when a horizon is not a hold, the illiquid mark (a mark, never a
 * block — Roy, 2026-12-04), the story. Pure.
 */
export function checkTrade(t = {}) {
    if (!/^trd_[0-9a-f-]{36}$/.test(String(t.id ?? ''))) return bad('id: trd_<uuid>')
    if (!TICKER.test(String(t.symbol ?? ''))) return bad('symbol: an upper-case ticker')
    if (Number.isNaN(Date.parse(t.made_at ?? '')) || !String(t.made_at).includes('T')) return bad('made_at: an ISO timestamp')
    // `modeled_at`: when HE last set the horizons (a full run) — a light update (code, `odds_moved`) keeps his horizons
    // and his day; the horizons' bounds are checked against it.
    const modeled_at = t.modeled_at ?? t.made_at
    if (Number.isNaN(Date.parse(modeled_at)) || modeled_at > t.made_at) return bad('modeled_at: an ISO timestamp, not after made_at')
    const today = String(modeled_at).slice(0, 10)
    if (!text(t.model, 80)) return bad('model: which model made it')
    if (!TRIGGERS.includes(t.trigger?.kind)) return bad(`trigger.kind must be one of ${TRIGGERS.join(', ')}`)
    const prev = t.prev ?? null
    if (prev != null && !/^trd_[0-9a-f-]{36}$/.test(String(prev))) return bad('prev: the trade it revises (trd_<uuid>) or null')
    if (REVISION_TRIGGERS.includes(t.trigger.kind) && !prev) return bad(`trigger ${t.trigger.kind} revises a trade — prev is needed`)
    if (prev === t.id) return bad('prev: a trade does not revise itself')
    if (!STATUSES.includes(t.status)) return bad('status: live or superseded')
    if (t.status === 'superseded' && Number.isNaN(Date.parse(t.superseded_at ?? ''))) return bad('superseded_at: when it was superseded')
    const input = checkInput(t.input)
    if (!input.ok) return input
    const raw = Array.isArray(t.horizons) ? t.horizons : []
    if (raw.length < MIN_HORIZONS || raw.length > MAX_HORIZONS) return bad(`${MIN_HORIZONS}–${MAX_HORIZONS} horizons`)
    const horizons = []
    for (const [i, h] of raw.entries()) {
        // A stored horizon is checked against its own day, not today: a trade is never re-judged for having aged.
        const c = checkStoredHorizon(h, { today, where: `horizon ${i + 1}` })
        if (!c.ok) return c
        if (horizons.some(x => x.key === c.value.key)) return bad(`horizon ${i + 1}: two horizons share ${c.value.key}`)
        const last = horizons.at(-1)
        if (last && c.value.ends_on <= last.ends_on) return bad(`horizon ${i + 1}: horizons in date order`)
        horizons.push(c.value)
    }
    const has = horizons.some(h => h.verdict !== 'hold')
    if (t.has_trade !== has) return bad(`has_trade must be ${has}: ${has ? 'a horizon is not a hold' : 'every horizon is a hold'}`)
    const draft = checkDraft({ horizons: raw.map(h => ({ ...h })), questions: t.questions, why: t.why, story: t.story, events: t.events, searched: t.searched }, { stored: true })
    if (!draft.ok) return draft
    return ok({
        id: t.id, symbol: t.symbol, made_at: t.made_at, modeled_at, model: text(t.model, 80),
        trigger: { kind: t.trigger.kind, detail: text(t.trigger.detail, 300) || null },
        prev, status: t.status, superseded_at: t.status === 'superseded' ? t.superseded_at : null,
        illiquid: t.illiquid === true,
        input: input.value, horizons, has_trade: has,
        // A light update's reprice (revision.lightRevision): the input above stays what he modelled.
        repriced: t.repriced && !Number.isNaN(Date.parse(t.repriced.at ?? '')) && t.repriced.price > 0 ? { at: t.repriced.at, price: t.repriced.price } : null,
        // The last stock split its per-share numbers were restated for (prometheus/split.js) — applied once.
        split_through: realDate(t.split_through) ? t.split_through : null,
        questions: draft.value.questions, why: draft.value.why, story: draft.value.story,
        events: draft.value.events, searched: draft.value.searched,
    })
}
