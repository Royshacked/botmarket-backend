// THE SWITCH — PROMETHEUS IS THE COMPANY LAYER (docs/design/prometheus-company-layer.md §9.6; build step 6).
//
// No flag since 2026-12-05 (§11: the old coverage ended, his trades are the house's coverage). It runs on a process that
// runs the company layer (SITUATION_NETWORK + SITUATION_COMPANY, not a reader — the gate companyWatch's tick has). A
// READER (prod on dev's network) runs nothing of his: its tick only hands the trader's waiting reads on as his trades land
// (mentorReads.settlePending). The company parts write nothing of their own (no openings, follow-ups or stories):
//
//   THE FEED (queueFeed, from companyWatch's weekly 'feed' step) — every name the network CALLS, WIN or LOSE (Roy,
//     2026-12-04), goes into his queue (`prometheus_queue`): the companies its parts call first, then up to PER_BASKET
//     names of each called industry / theme (the code's order, as the old feed). A name that already has a live trade is
//     NOT queued — the revision watcher (revision.js) re-judges it; one queued and not run yet keeps its place. The queue
//     is a `situation_` collection: on a reader it is the SOURCE's (sourceDb's prefix rule) — read there, and a name
//     queued there through the narrow write, so the process that runs him runs it.
//   THE RUNS (drainQueue, every tick) — at most RUNS_PER_TICK names a tick, the strongest call first, under the day's
//     ceiling (MAX_USD_DAY, PROMETHEUS_DAILY_USD — "0" turns his runs off); the rest wait, logged. A failed run is tried again the next day, up
//     to MAX_TRIES.
//   THE REVISIONS (revision.revisePass) — once a day, after the runs of the hour; then his GRADES and his calibration's
//     refit (grading.gradePass).
//
// A user's company question in the Forecast mode is a run of his (askCompany), under the same day's ceiling.
//
// PROMETHEUS_DAILY_USD="0" (Roy, 2026-12-04: "nothing at all"): NOTHING of his is written — no run (the Forecast
// question's neither), no light update, no grade, no queue row. His trades are read only. A local drive on the network
// prod reads cannot touch it.
// Never throws.

import { situationDb, situationWriteDb, readsElsewhere } from '../situation/sourceDb.js'
import { readHead } from '../situation/networkView.js'
import { callSide } from '../situation/industries.js'
import { THEME_LEVEL, plainName } from '../situation/entities.js'
import { industryCandidates } from '../houseScan.candidates.js'
import { liveTrades } from './store.js'
import { runTrade } from './run.js'
import { revisePass } from './revision.js'
import { gradePass } from './grading.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusLayer]'
export const QUEUE = 'situation_prometheus_queue'
/** A claimed row a dead process left is taken again after this long. */
export const CLAIM_STALE_MS = 30 * 60 * 1000
/** Names an industry or a theme sends. */
export const PER_BASKET = 3
/** Names run in one tick (a run takes a minute or two). */
export const RUNS_PER_TICK = 3
/** The day's ceiling on new names' runs, $ (the revisions have their own, revision.MAX_USD). Measured in the first week. */
export const MAX_USD_DAY = 5
/** A name whose run failed this many times leaves the queue. */
export const MAX_TRIES = 3
/** The hour (UTC) after which the day's revision pass runs. */
export const REVISE_HOUR_UTC = 7

// PROMETHEUS_DAILY_USD: the day's ceiling on his runs, $. "0": nothing of his is written at all (the top of this file).
// Unset or not a number: MAX_USD_DAY.
export const dailyUsd = () => {
    const raw = process.env.PROMETHEUS_DAILY_USD
    const v = Number(raw)
    return raw != null && raw.trim() !== '' && Number.isFinite(v) && v >= 0 ? v : MAX_USD_DAY
}

/** "0": nothing of his written (the top of this file). */
export const writesOff = () => dailyUsd() === 0

const up = (s) => String(s ?? '').toUpperCase().trim()
const day = (d) => d.toISOString().slice(0, 10)

/** Every window a row is CALLED on (win or lose) → `[{ window, call, p, paths }]`, near first. Pure. */
export function callsOf(r) {
    const out = []
    const near = callSide(r)
    if (near) out.push({ window: 'near', call: near, p: near === 'win' ? r.p_win : r.p_lose, paths: r.paths ?? [] })
    const far = r?.far ? callSide(r.far) : null
    if (far) out.push({ window: 'far', call: far, p: far === 'win' ? r.far.p_win : r.far.p_lose, paths: r.far.paths ?? [] })
    return out
}

/** What the run is told about why the network named it. Pure. */
export function calledText(c, subject) {
    const behind = behindOf((c.paths ?? []).map(p => ({ ...p, weight: Math.abs(p.weight ?? 0) })))
    return `The network calls ${subject} to ${c.call.toUpperCase()} (${Math.round(c.p * 100)}%, ${c.window === 'near' ? 'near: 0–6 months' : 'far: 6–24 months'})${behind.length ? ` — behind it: ${behind.map(b => `"${b.question}" → ${b.label}`).join('; ')}` : ''}.`
}

/**
 * The week's names from the network's read → `[{ symbol, p, from, context }]`, the strongest first: the companies its
 * parts call, then each called basket's names (`members(code, level)` → symbols in the code's order). Pure but for
 * `members`.
 */
export async function planNames(head, members, perBasket = PER_BASKET) {
    if (!head) return []
    const out = new Map()
    const add = (symbol, p, from, context) => { const s = up(symbol); if (s && !out.has(s)) out.set(s, { symbol: s, p, from, context }) }
    const companies = [...head.companies].flatMap(([symbol, r]) => callsOf(r).slice(0, 1).map(c => ({ symbol, c })))
    for (const { symbol, c } of companies.sort((a, b) => b.c.p - a.c.p)) add(symbol, c.p, 'company', calledText(c, symbol))
    const baskets = [...head.rows.values()].flatMap(r => callsOf(r).map(c => ({ r, c }))).sort((a, b) => b.c.p - a.c.p)
    for (const { r, c } of baskets) {
        let names = []
        try { names = (await members(String(r.code), r.level, c)) ?? [] } catch (err) { logger.warn(LOG, 'a basket\'s names could not be read', { code: r.code, error: err.message }); continue }
        let sent = 0
        const subject = `${r.level === THEME_LEVEL ? 'the theme' : 'the industry'} ${r.level === THEME_LEVEL ? plainName(r) : r.name ?? r.code}`
        for (const s of names) {
            if (sent >= perBasket) break
            if (!out.has(up(s))) { add(s, c.p, String(r.code), `${calledText(c, subject)} ${up(s)} is one of its names.`); sent++ }
        }
    }
    return [...out.values()]
}

/** How many of a call's paths travel with a name (was situation/feed.js's, deleted 2026-12-05). */
export const BEHIND = 3
/** A call's strongest paths that help it → `[{ question, label, helps }]`, at most BEHIND. Pure. */
export function behindOf(paths = []) {
    return [...paths].filter(p => p.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, BEHIND)
        .map(p => ({ question: String(p.question ?? '').slice(0, 200), label: String(p.label ?? '').slice(0, 120), helps: true }))
}

const _deps = {
    db: () => situationDb(), now: () => new Date(),
    // A reader (prod) queues a name on the SOURCE's network through the narrow write (store.js's rule).
    wdb: () => situationWriteDb(),
    // The company layer's own gate (companyWatch): a process that runs the network's companies, not a reader.
    on: async () => !readsElsewhere() && (await import('../situation/companyWatch.js')).companyOn() && (await import('../config.js')).config.situationNetwork,
    reader: () => readsElsewhere(),
    off: () => writesOff(),
    head: () => readHead(undefined, { fresh: true }),
    members: async (code, level, c) => {
        if (level === THEME_LEVEL) { const head = await readHead(); return head?.themes.find(t => String(t.code) === code)?.members ?? [] }
        return ((await industryCandidates({ code }, c.window === 'far' ? 'long_term' : 'swing', { level }))?.rows ?? []).map(r => r.symbol)
    },
    live: () => liveTrades(),
    run: (s, o) => runTrade(s, o),
    revise: () => revisePass(),
    // After his runs: the trader's waiting reads, then the portfolio manager's sleeves (sleeveSource.settleSleeves) — each
    // on its own: one failing never holds up the other (CR 2026-12-05).
    settled: async () => {
        await (await import('../mentorReads.service.js')).settlePending().catch(err => logger.warn(LOG, 'the waiting reads were not settled', err.message))
        await (await import('../sleeveSource.service.js')).settleSleeves().catch(err => logger.warn(LOG, 'the sleeves were not settled', err.message))
    },
    grade: () => gradePass(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * THE FEED → `{ ok, queued: [symbol], held: n (a live trade), waiting: n (already queued) }`. Replaces situation/feed.js's
 * when the layer is on. Never throws.
 */
export async function queueFeed(deps = _deps) {
    if (deps.off?.()) return { ok: false, reason: 'off (PROMETHEUS_DAILY_USD=0)', queued: [] }
    try {
        const head = await deps.head()
        if (!head) return { ok: false, reason: 'no run', queued: [] }
        const names = await planNames(head, deps.members)
        const held = new Set((await deps.live()).map(t => up(t.symbol)))
        const coll = (await deps.db()).collection(QUEUE)
        const queued = []
        let waiting = 0, heldN = 0
        const at = deps.now().toISOString()
        for (const n of names) {
            if (held.has(n.symbol)) { heldN++; continue }
            const r = await coll.updateOne({ symbol: n.symbol, status: 'queued' },
                { $setOnInsert: { symbol: n.symbol, status: 'queued', queued_at: at, tries: 0 }, $set: { p: n.p, from: n.from, context: n.context, run_id: head.run_id ?? null } }, { upsert: true })
            if (r.upsertedCount) queued.push(n.symbol); else waiting++
        }
        logger.info(LOG, 'feed', { named: names.length, queued: queued.length, held: heldN, waiting })
        return { ok: true, queued, held: heldN, waiting }
    } catch (err) {
        logger.warn(LOG, 'the feed failed', err.message)
        return { ok: false, reason: err.message, queued: [] }
    }
}

let _indexed = false
/** One queued row a name (CR 2026-12-04: two queueing at once could insert two). A failure is logged, not fatal. */
async function ensureQueueIndex(coll) {
    if (_indexed) return
    _indexed = true
    await coll.createIndex({ symbol: 1 }, { unique: true, partialFilterExpression: { status: 'queued' }, name: 'one_queued_a_name' })
        .catch(err => logger.warn(LOG, 'the queue\'s one-a-name index was not made', err.message))
}
/** Test seam. */
export function _resetIndexed() { _indexed = false }

/** The day's spend on new names' runs, kept on the queue's rows. */
async function spentToday(coll, today) {
    const rows = await coll.find({ ran_on: today }, { projection: { _id: 0, ran_cost_usd: 1 } }).toArray()
    return rows.reduce((s, r) => s + (r.ran_cost_usd ?? 0), 0)
}

/**
 * THE RUNS: up to `max` queued names, the strongest call first, under the day's ceiling → `{ ran: [{ symbol, ok }],
 * left, waiting_on }`. Never throws.
 */
export async function drainQueue({ max = RUNS_PER_TICK } = {}, deps = _deps) {
    const out = { ran: [], left: 0, waiting_on: null }
    try {
        const now = deps.now(), today = day(now)
        const coll = (await deps.db()).collection(QUEUE)
        await ensureQueueIndex(coll)
        const rows = await coll.find({ status: 'queued', $or: [{ tried_on: { $exists: false } }, { tried_on: { $ne: today } }] }).sort({ p: -1, queued_at: 1 }).toArray()
        out.left = rows.length
        for (const r of rows) {
            if (out.ran.length >= max) break
            if ((await spentToday(coll, today)) >= dailyUsd()) { out.waiting_on = `the day's ceiling ($${dailyUsd()})`; break }
            // THE CLAIM (CR 2026-12-04): one process runs a row. The row stays `queued` — a waiter added meanwhile rides on it.
            const stale = new Date(now.getTime() - CLAIM_STALE_MS).toISOString()
            const claim = await coll.updateOne({ _id: r._id, status: 'queued', $or: [{ claimed_at: null }, { claimed_at: { $lt: stale } }] }, { $set: { claimed_at: now.toISOString() } })
            if (!claim.modifiedCount) continue
            const res = await deps.run(r.symbol, { trigger: { kind: r.from === 'user' ? 'asked' : 'named', detail: r.from === 'company' || r.from === 'user' ? null : `via ${r.from}` }, context: r.context })
            if (res.reason === 'busy') { await coll.updateOne({ _id: r._id }, { $set: { claimed_at: null } }); continue }
            const tries = (r.tries ?? 0) + 1
            // `tried_at`: when this try ended — a failure's day hold counts from it (mentorReads), not from the queueing.
            const set = { ran_on: today, tried_on: today, tried_at: now.toISOString(), tries, claimed_at: null, ran_cost_usd: res.cost_usd ?? 0, cost_usd: (r.cost_usd ?? 0) + (res.cost_usd ?? 0) }
            if (res.ok) Object.assign(set, { status: 'done', trade: res.trade.id, done_at: now.toISOString() })
            else Object.assign(set, { last_error: res.reason, ...(tries >= MAX_TRIES ? { status: 'failed' } : {}) })
            await coll.updateOne({ _id: r._id }, { $set: set })
            out.ran.push({ symbol: r.symbol, ok: res.ok, ...(res.ok ? {} : { reason: res.reason }) })
            out.left--
        }
        // A Mentor build waiting on one of these names gets its read now (mentorReads.settlePending — as a research run's
        // settle did before).
        if (out.ran.length) await Promise.resolve(deps.settled?.()).catch(err => logger.warn(LOG, 'the waiting reads were not settled', err.message))
        if (out.ran.length || out.waiting_on) logger.info(LOG, 'runs', out)
        return out
    } catch (err) {
        logger.warn(LOG, 'the runs failed', err.message)
        return { ...out, error: err.message }
    }
}

/**
 * A USER'S COMPANY QUESTION (the Forecast mode): a run of his now, the question as the caller's words. A name he MODELLED
 * in the last 7 days is answered from its trade (no run; a code reprice is no look of his). Under the day's ceiling, with
 * the queue's runs (its spend goes on a queue row); "0": none. The name's queued row, if any, is done by it. → runTrade's
 * result, `{ ok: true, trade, fresh: true }`, or `{ ok: false, reason: 'off' | 'ceiling' }`. `ceiling: false` — a user's
 * analysis (axl-analysis-offer.md §2 1: no cap): the day's ceiling does not refuse it (its spend still counts toward it).
 */
export async function askCompany(symbol, question, deps = { ..._deps, liveOf: async (s) => (await import('./store.js')).liveTrade(s) }, { ceiling = true } = {}) {
    const s = up(symbol)
    const live = await deps.liveOf(s).catch(() => null)
    if (live && deps.now() - Date.parse(live.modeled_at ?? live.made_at) < 7 * 86_400_000) return { ok: true, trade: live, fresh: true, cost_usd: 0 }
    if (deps.off?.()) return { ok: false, reason: 'off' }
    const coll = (await (deps.wdb ?? deps.db)()).collection(QUEUE)
    const now = deps.now(), today = day(now)
    if (ceiling && (await spentToday(coll, today)) >= dailyUsd()) return { ok: false, reason: 'ceiling' }
    // 'asked' either way: with a live trade the run revises it (run.js reads `prev` from the state).
    const res = await deps.run(s, { trigger: { kind: 'asked', ...(live ? { detail: 'a user asked about it' } : {}) }, context: question })
    if (res?.reason === 'busy') return res
    const spent = { ran_on: today, ran_cost_usd: res?.cost_usd ?? 0 }
    try {
        if (res?.ok) {
            const done = { status: 'done', trade: res.trade.id, done_at: now.toISOString(), claimed_at: null, ...spent }
            const r = await coll.updateOne({ symbol: s, status: 'queued' }, { $set: done })
            if (!r.matchedCount) await coll.insertOne({ symbol: s, from: 'asked', queued_at: now.toISOString(), tries: 1, ...done })
            // A trader's build waiting on the name gets its read now.
            if (r.matchedCount) await Promise.resolve(deps.settled?.()).catch(() => {})
        } else {
            await coll.insertOne({ symbol: s, from: 'asked', status: 'failed', queued_at: now.toISOString(), tried_at: now.toISOString(), last_error: res?.reason ?? null, ...spent })
        }
    } catch (err) { logger.warn(LOG, 'an asked run\'s spend was not kept', { symbol: s, error: err.message }) }
    return res
}

/**
 * A name a user's read found with NO trade of his (Axl's get_company_view, a Mentor build): queued FIRST (`p` 1), run at
 * the next tick. `sessionId` / `userId`: a Mentor build waiting on it — kept on the row, so a restart finds who waits
 * (mentorReads.resumePending). → `{ ok, queued: boolean }` (false: already in line). Never throws.
 */
export async function queueName(symbol, context = 'A user asked about this company.', { sessionId = null, userId = null, horizon = null } = {}, deps = _deps) {
    if (deps.off?.()) return { ok: false, reason: 'off' }
    try {
        const s = up(symbol), at = deps.now().toISOString()
        const coll = (await (deps.wdb ?? deps.db)()).collection(QUEUE)
        const put = () => coll.updateOne({ symbol: s, status: 'queued' },
            { $setOnInsert: { symbol: s, status: 'queued', queued_at: at, tries: 0, from: 'user', context }, $set: { p: 1 },
                ...(sessionId ? { $addToSet: { mentor: { sessionId: String(sessionId), userId: userId ? String(userId) : null, horizon: horizon ?? null } } } : {}) }, { upsert: true })
        // Two at once: the one-a-name index refuses the second insert — it then joins the row the first made.
        const r = await put().catch(err => (err?.code === 11000 ? put() : Promise.reject(err)))
        return { ok: true, queued: Boolean(r.upsertedCount) }
    } catch (err) {
        logger.warn(LOG, 'a name could not be queued', { symbol, error: err.message })
        return { ok: false, reason: err.message }
    }
}

/**
 * Where a name stands in his queue → `{ status: 'queued' | 'failed' | 'done', ahead, at, error }` (its latest row), or
 * null (never queued). `ahead`: the queued names that run before it. Throws on a failed read (the caller says unknown).
 */
export async function queueState(symbol, deps = _deps) {
    const coll = (await deps.db()).collection(QUEUE)
    const rows = await coll.find({ symbol: up(symbol) }).sort({ queued_at: -1 }).toArray()
    const r = rows[0]
    if (!r) return null
    const ahead = r.status === 'queued' ? (await coll.find({ status: 'queued' }).sort({ p: -1, queued_at: 1 }).toArray()).findIndex(x => x.symbol === r.symbol) : 0
    return { status: r.status, ahead: Math.max(0, ahead), at: r.done_at ?? r.tried_at ?? r.queued_at ?? null, error: r.last_error ?? null }
}

/** The Mentor builds waiting on his queue (resumePending at boot) → `[{ symbol, sessionId, userId }]`. */
export async function waitingSessions(deps = _deps) {
    const rows = await (await deps.db()).collection(QUEUE).find({ status: 'queued', 'mentor.0': { $exists: true } }).toArray()
    return rows.flatMap(r => (r.mentor ?? []).map(m => ({ symbol: r.symbol, ...m })))
}

let _reviseDay = null
/** THE TICK (the company loop's, every CHECK_INTERVAL): the runs, then the day's revision pass. Never throws. */
export async function prometheusTick(deps = _deps) {
    // What waits on his runs (the trader's reads, the manager's sleeves) is settled on EVERY tick — a reader's, one with
    // the layer off, one whose runs were refused or failed (CR 2026-12-05: a sleeve whose name fails waits otherwise).
    const settle = () => Promise.resolve(deps.settled?.()).catch(err => logger.warn(LOG, 'the waiting reads were not settled', err.message))
    // A READER runs nothing of his; the trader's builds waiting there get their reads as his trades land on the source.
    if (deps.reader?.()) { await settle(); return { off: true, reader: true } }
    if (!(await deps.on())) { await settle(); return { off: true } }
    if (deps.off?.()) { await settle(); return { off: true, reason: 'PROMETHEUS_DAILY_USD=0' } }
    const runs = await drainQueue({}, deps)
    if (!runs?.ran?.length) await settle()   // drainQueue settles after a run of its own
    const now = deps.now()
    let revised = null, graded = null
    if (now.getUTCHours() >= REVISE_HOUR_UTC && _reviseDay !== day(now)) {
        _reviseDay = day(now)
        revised = await deps.revise().catch(err => ({ ok: false, reason: err.message }))
        // His grades and his calibration's refit, once a day after the revisions (grading.js, §8).
        graded = await Promise.resolve(deps.grade?.()).catch(err => ({ ok: false, reason: err.message })) ?? null
    }
    return { runs, revised, graded }
}
/** Test seam. */
export function _resetDay() { _reviseDay = null }
