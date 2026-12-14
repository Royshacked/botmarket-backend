// THE SWITCH — PROMETHEUS IS THE COMPANY LAYER (docs/design/prometheus-company-layer.md §9.6; build step 6).
//
// No flag since 2026-12-05 (§11: the old coverage ended, his trades are the house's coverage). It runs on a process that
// runs the company layer (SITUATION_NETWORK + SITUATION_COMPANY, not a reader — the gate companyWatch's tick has). A
// READER (prod on dev's network) runs nothing of his: its tick only hands the trader's waiting reads on as his trades land
// (mentorReads.settlePending). The company parts write nothing of their own (no openings, follow-ups or stories):
//
//   THE FEED (queueFeed, once a day from his tick) — the NEW network's companies that pass ITS GATE (network/policy.js:
//     NETWORK_COMPANY_GATE / _MONTHS in .env — Roy, 2026-12-13: "promotheus gets whatever companies passing the gate I've
//     set"), each with the strongest gated call of its industry or themes, go into his queue (`prometheus_queue`), the
//     strongest first. A name that already has a live trade is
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

import { situationDb, situationWriteDb, readsElsewhere } from '../house/sourceDb.js'
import { read } from '../network/store.js'
import { policy, companyOpen } from '../network/policy.js'
import { liveTrades } from './store.js'
import { runTrade } from './run.js'
import { revisePass } from './revision.js'
import { gradePass } from './grading.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusLayer]'
export const QUEUE = 'situation_prometheus_queue'
/** A claimed row a dead process left is taken again after this long. */
export const CLAIM_STALE_MS = 30 * 60 * 1000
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

/**
 * The week's names from the NEW network → `[{ symbol, p, from, context }]`, the strongest first: every company entity
 * that passes the gate (`gate`: policy().companies), with its parent's strongest gated call in the gate's windows (near / far).
 * `entities` the active entities, `states` the latest week's States. Pure.
 */
export function planNames(entities, states, gate = policy().companies) {
    const byCode = new Map(entities.map(e => [e.code, e]))
    const week = states.map(s => s.week).sort().at(-1)
    const scored = new Map(states.filter(s => s.week === week && s.scored).map(s => [s.entity, s.scored]))
    const out = []
    for (const c of entities.filter(e => e.kind === 'company' && e.facts?.symbol)) {
        if (!companyOpen(c, scored, gate)) continue
        let best = null
        for (const p of c.parents) {
            for (const w of gate.windows ?? ['near', 'far']) {
                const m = scored.get(p)?.[w]
                if (!m?.call || (gate.gate && !gate.gate.includes(m.call.side))) continue
                const k = ['small', 'medium', 'large'].indexOf(m.call.size)
                const pr = m.call.side === 'up' ? m.win[k] : m.lose[k]
                if (!best || pr > best.p) best = { p: pr, parent: p, side: m.call.side, size: m.call.size, window: w, from: m.from, to: m.to }
            }
        }
        const sym = up(c.facts.symbol), name = (code) => byCode.get(code)?.name ?? code
        const context = best ? `The network calls its ${byCode.get(best.parent)?.kind ?? 'parent'} ${name(best.parent)} ${best.side} ${best.size} ${best.window === 'near' ? 'near term (swing)' : 'long term'}, ${best.from} to ${best.to} (${Math.round(best.p * 100)}%) — the week of ${week}.` : `The network runs it (the gate is off) — the week of ${week}.`
        out.push({ symbol: sym, p: best?.p ?? 0, from: best?.parent ?? 'network', context, week })
    }
    // THE INDICES (Roy, 2026-12-14: "straight to Prometheus"): every index the network scored this week, no gate — its fund
    // traded (SPY, QQQ, IWM, DIA), first in the queue.
    for (const ix of entities.filter(e => e.kind === 'index' && e.facts?.symbol && scored.has(e.code))) {
        out.push({ symbol: up(ix.facts.symbol), p: 1, from: ix.code, context: `The network scored the ${ix.name} this week (its sectors' moves, weighted, and its own questions); its fund ${up(ix.facts.symbol)} is traded.`, week })
    }
    return out.sort((a, b) => b.p - a.p)
}

const _deps = {
    db: () => situationDb(), now: () => new Date(),
    // A reader (prod) queues a name on the SOURCE's network through the narrow write (store.js's rule).
    wdb: () => situationWriteDb(),
    // The company layer's own gate (companyWatch): a process that runs the network's companies, not a reader.
    on: async () => !readsElsewhere() && (await import('../network/policy.js')).layersOn(),   // HOUSE_LAYERS (network/policy.js)
    reader: () => readsElsewhere(),
    off: () => writesOff(),
    // The new network: its active entities and its States (the latest week's scores — planNames).
    network: async () => { const [entities, states] = await Promise.all([read('entity', { active_until: null }), read('state', {})]); return { entities, states } },
    feed: () => queueFeed(),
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
 * THE FEED → `{ ok, queued: [symbol], held: n (a live trade), waiting: n (already queued) }`. Never throws.
 */
export async function queueFeed(deps = _deps) {
    if (deps.off?.()) return { ok: false, reason: 'off (PROMETHEUS_DAILY_USD=0)', queued: [] }
    try {
        const { entities, states } = await deps.network()
        const names = planNames(entities, states)
        if (!names.length) return { ok: true, queued: [], held: 0, waiting: 0 }
        const held = new Set((await deps.live()).map(t => up(t.symbol)))
        const coll = (await deps.db()).collection(QUEUE)
        const queued = []
        let waiting = 0, heldN = 0
        const at = deps.now().toISOString()
        for (const n of names) {
            if (held.has(n.symbol)) { heldN++; continue }
            const r = await coll.updateOne({ symbol: n.symbol, status: 'queued' },
                { $setOnInsert: { symbol: n.symbol, status: 'queued', queued_at: at, tries: 0 }, $set: { p: n.p, from: n.from, context: n.context, week: n.week } }, { upsert: true })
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

let _reviseDay = null, _feedDay = null
/** THE TICK (the company loop's, every CHECK_INTERVAL): the runs, then the day's revision pass. Never throws. */
export async function prometheusTick(deps = _deps) {
    // What waits on his runs (the trader's reads, the manager's sleeves) is settled on EVERY tick — a reader's, one with
    // the layer off, one whose runs were refused or failed (CR 2026-12-05: a sleeve whose name fails waits otherwise).
    const settle = () => Promise.resolve(deps.settled?.()).catch(err => logger.warn(LOG, 'the waiting reads were not settled', err.message))
    // A READER runs nothing of his; the trader's builds waiting there get their reads as his trades land on the source.
    if (deps.reader?.()) { await settle(); return { off: true, reader: true } }
    if (!(await deps.on())) { await settle(); return { off: true } }
    if (deps.off?.()) { await settle(); return { off: true, reason: 'PROMETHEUS_DAILY_USD=0' } }
    // The feed once a day, before the runs: the gate's companies (cheap — the records only).
    if (_feedDay !== day(deps.now())) { _feedDay = day(deps.now()); await Promise.resolve(deps.feed?.()).catch(err => logger.warn(LOG, 'the feed failed', err.message)) }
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
export function _resetDay() { _reviseDay = null; _feedDay = null }
