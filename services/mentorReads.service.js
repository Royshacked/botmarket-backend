// MENTOR'S READS — the chain's code half of step 3 (docs/design/argus-rework.md §2, step 3; Roy, 2026-11-11).
//
// Before Mentor builds a trade, Prometheus's read on the name FOR THE HORIZON must be in front of him. Whether it exists,
// and running the missing one, is CODE — never Mentor's call, never a tool he may forget:
//
//   swing / long term   → Prometheus's COVERAGE (it is the 3–6 / 12–24 month target)
//   short term swing    → none since 2026-11-29 (his catalyst read went with the Hotlist — Roy: delete it everywhere)
//   intraday / day      → none (a 10:30 move has nothing for him to judge)
//   NO HORIZON YET      → his COVERAGE, to DECIDE the trade (argus-rework.md §2.3, Roy 2026-11-12: "let's trade TSLA" —
//                         Mentor says the direction and the horizon from Prometheus's and Proteus's reads). Fresh means
//                         researched within FRESH_RESEARCH_DAYS and no report since; older, it is re-researched first
//                         (the run's `reinit` path, in place).
//
// A missing read is QUEUED on the research queue (source `mentor`) and the house's run is started — as the HOUSE, not the
// user, the sleeve rule (sleeveSource.service): coverage is a house artifact. It WAITS IN LINE (Roy, 2026-11-11): one
// shared run, no priority, no second lane — Mentor says how many names are ahead. When a run settles (onRunSettled) each
// pending read is checked; a landed one goes to the settle hook (the chain runner's `readSettled`, which hands Mentor
// the read and runs his turn); one still waiting starts the next run if none is going.
//
// A PASS IS AN ANSWER. Coverage passed on (no edge) is the read — "against the trade"
// — and is not asked for again: Mentor states it and asks the user once (Roy: the user decides).
//
// ONE PROCESS, IN MEMORY, like the sleeves — but a restart does not lose the hand-off: the session rides on the queue row,
// and `resumePending` (at boot) finds the waiting reads again.

import { coverageService, VIEW_HORIZONS } from '../api/analyst/coverage.service.js'
import { researchQueueService, PASS_REASONS, PASS_FRESH_DAYS as PASS_DAYS } from './researchQueue.service.js'
import { researchRunService, onRunSettled, getRun } from './researchRun.service.js'
import { bookFacts } from './houseBook.service.js'
import { getEarningsRowsRaw } from '../providers/fmp.provider.js'
import { normalizeBuild, activeName } from './mentorBuild.util.js'
import { logger } from './logger.service.js'

const LOG = '[mentorReads]'
export const SOURCE = 'mentor'

/** The read each horizon needs; a horizon not here needs none. */
export const READ_OF = Object.freeze({ swing: 'coverage', 'long term': 'coverage' })
/** Coverage that is the read. Retired and `watchlist` (watched, never rated) are not: they are re-researched (`reinit`). */
const COVERAGE_LIVE = ['active', 'target_hit', 'thesis_broken']
const COVERAGE_STALE = ['retired', 'watchlist']
/** The book a build's horizon reads; and the target horizons each book takes (coverage.service VIEW_HORIZONS). */
const BOOK_OF_HORIZON = Object.freeze({ swing: 'swing', 'long term': 'long_term' })
/** A second-horizon view stands this long; then the name is asked again (two targets, stage 1). */
export const VIEW_FRESH_DAYS = 30
const BUY = new Set(['buy', 'strong_buy'])
/** How long a PASS stands as the answer before it may be asked again. */
export const PASS_FRESH_DAYS = Object.freeze({ coverage: PASS_DAYS })   // the queue's one rule (researchQueue)
const DAY_MS = 86_400_000
/** A coverage that DECIDES a trade must have been researched this recently, with no report since (Roy, 2026-11-12). */
export const FRESH_RESEARCH_DAYS = 30
/** The revisions that are a full research (coverage.service / researchRun / coverageRefresh revision kinds). */
const RESEARCH_KINDS = new Set(['remodel', 'remodel_pass', 'reinitiate'])

const _deps = {
    coverage:     (s) => coverageService.getCoverageBySymbol(s),
    listQueue:    (q) => researchQueueService.listQueue(q),
    enqueue:      (row) => researchQueueService.enqueue(row),
    requeue:      (id) => researchQueueService.requeue(id),
    startRun:     (args) => researchRunService.startRun(args),
    // PROMETHEUS AS THE COMPANY LAYER (PROMETHEUS_LAYER; prometheus-company-layer.md §9.6): the read is his live TRADE, and
    // a missing one waits in HIS queue (prometheus/layer.js), whose runs settle the waiting reads (settlePending).
    layer:        async () => (await import('./prometheus/layer.js')).layerOn(),
    trade:        async (s) => (await import('./prometheus/store.js')).liveTrade(s),
    queueState:   async (s) => (await import('./prometheus/layer.js')).queueState(s),
    queueName:    async (s, context, who) => (await import('./prometheus/layer.js')).queueName(s, context, who),
    waitingSessions: async () => (await import('./prometheus/layer.js')).waitingSessions(),
    getRun:       () => getRun(),
    now:          () => Date.now(),
    // The last REPORTED quarter's date (YYYY-MM-DD) or null — a report since the research makes it stale.
    lastReport:   async (s) => {
        const rows = await getEarningsRowsRaw(s, 8)
        return (Array.isArray(rows) ? rows : []).filter(r => r?.date && r.epsActual != null).map(r => r.date).sort().pop() ?? null
    },
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/** The read a horizon needs: 'coverage' · null. No horizon yet (null) is the DECIDING read: coverage. Pure. */
export const readKindFor = (horizon) => (horizon == null ? 'coverage' : READ_OF[String(horizon).toLowerCase()] ?? null)

/** When a coverage was last RESEARCHED in full (its initiation, a re-model, a re-initiation) — ISO, or null. Pure. */
export function researchedAt(cov) {
    const at = [cov?.created_at, cov?.monitor?.last_remodel_at,
        ...(cov?.revisions ?? []).filter(r => RESEARCH_KINDS.has(r?.kind)).map(r => r.at)].filter(Boolean).map(String).sort()
    return at.pop() ?? null
}

/**
 * Is a coverage fresh enough to DECIDE a trade on (Roy, 2026-11-12)? Researched within FRESH_RESEARCH_DAYS, and no
 * report (`lastReport`, YYYY-MM-DD) after the research. → `{ fresh, researched, stale? }`. Pure.
 */
export function freshness(cov, lastReport, nowMs) {
    const researched = researchedAt(cov)
    if (!researched) return { fresh: false, researched: null, stale: 'never researched' }
    if (nowMs - Date.parse(researched) > FRESH_RESEARCH_DAYS * DAY_MS) return { fresh: false, researched, stale: `researched ${researched.slice(0, 10)}, over ${FRESH_RESEARCH_DAYS} days ago` }
    if (lastReport && lastReport > researched.slice(0, 10)) return { fresh: false, researched, stale: `a report on ${lastReport}, after the research on ${researched.slice(0, 10)}` }
    return { fresh: true, researched }
}

/**
 * The DECIDING read → `{ facts, against }`: his coverage (rating, target and its date, thesis), his OTHER horizon's view
 * when he has one, and when it was researched. Pure.
 */
export function decisionRead(cov, researched) {
    const views = Object.values(cov.horizon_views ?? {}).filter(Boolean)
        .map(v => `his ${v.book === 'long_term' ? 'long-term' : 'swing'} view: ${String(v.rating ?? 'unrated').replace('_', ' ')}, target ${Number(v.target?.value).toFixed(2)} by ${v.target?.target_date ?? '?'}`)
    const base = coverageRead(cov)
    return { facts: [base.facts, ...views, researched ? `researched ${String(researched).slice(0, 10)}` : null].filter(Boolean).join('; '), against: base.against }
}

const _sym = (s) => String(s ?? '').toUpperCase().trim()
const _first = (t, n = 240) => { const s = String(t ?? '').trim(); const m = s.match(/^.{20,400}?[.!?](\s|$)/); return (m ? m[0] : s.slice(0, n)).trim() || null }

/**
 * The name and horizon Mentor's build is on — from his LEDGER (mentorBuild.util): the active name and its SETTLED
 * horizon, the one the user confirmed (a claimed horizon is a guess, and a full coverage run is too dear to start on one).
 * Null when either is missing, or the horizon needs no read. Pure.
 */
export function readTarget(state) {
    const build = state?.draft?.build
    const name = build ? activeName(normalizeBuild(build)) : null
    const symbol = _sym(name?.asset || state?.active_asset)
    if (!symbol) return null
    const horizon = name?.settled?.horizon ?? null
    if (horizon) return readKindFor(horizon) ? { symbol, horizon } : null
    // No horizon settled yet: the DECIDING read (argus-rework.md §2.3) — unless the name came as a day trade (a day board's
    // hand-off claims intraday), which needs no Prometheus read.
    const c = name?.claimed?.horizon
    const claimed = String(c?.value ?? c ?? state?.seed_horizon ?? '').toLowerCase()
    if (claimed === 'intraday' || claimed === 'day') return null
    return { symbol, horizon: null }
}

/** The book a coverage's MAIN target sits in, by its horizon — or null. Pure. */
export function mainBookOf(cov) {
    return Object.keys(VIEW_HORIZONS).find(b => VIEW_HORIZONS[b].includes(cov?.price_target?.horizon)) ?? null
}

/**
 * A second-horizon view as the read → `{ facts, against }`: the view for the build's book first, the main coverage after
 * it as context. Against: the view is not a Buy, or the coverage's thesis is broken. Pure.
 */
export function viewRead(cov, view) {
    const t = view.target ?? {}
    const which = view.book === 'long_term' ? 'long-term' : 'swing'
    const head = `the analyst's ${which} view: ${String(view.rating ?? 'unrated').replace('_', ' ')}, target ${Number(t.value).toFixed(2)} by ${t.target_date ?? '?'} (a ${t.horizon ?? '?'} target)`
    return {
        facts: [head, view.why ? `why: ${_first(view.why, 300)}` : null, view.kill?.length ? `what breaks it: ${view.kill.slice(0, 2).join('; ')}` : null,
            `his coverage (the main target): ${coverageRead(cov).facts}`].filter(Boolean).join('; '),
        against: !BUY.has(view.rating) || cov.status === 'thesis_broken',
    }
}

/** Coverage → `{ facts, against }`. Against: not a Buy, or its thesis broken / target already hit. Pure. */
export function coverageRead(cov) {
    const status = cov.status === 'thesis_broken' ? 'his thesis is BROKEN' : cov.status === 'target_hit' ? 'the target is already HIT' : null
    const thesis = _first(cov.thesis)
    return {
        facts: [bookFacts(cov).replace(/; researched at the desk$/, ''), status, thesis ? `thesis: ${thesis}` : null].filter(Boolean).join('; '),
        against: !BUY.has(cov.rating) || cov.status === 'thesis_broken' || cov.status === 'target_hit',
    }
}

/**
 * Where Prometheus's read on `symbol` for `horizon` stands. Never throws: a failed lookup reads as `unknown` (Mentor is
 * told the read could not be checked, and nothing is queued on a guess).
 * → `{ kind: null }` (the horizon needs none) · `{ kind, state: 'ready' | 'passed', facts, against }` ·
 *   `{ kind, state: 'waiting', ahead, running }` · `{ kind, state: 'missing' }` · `{ kind, state: 'unknown' }` ·
 *   `{ kind, state: 'failed', at, rowId? }` — the run claimed it and made nothing (a failed turn or save, a Stop, a
 *   claim a dead process left — CR 2026-11-11), or it vanished from this session's pending reads; not asked again
 *   until FAILED_HOLD_MS has passed. `opts.sessionId` scopes the second kind to the session it happened to (CR: one
 *   user's failure must not silently change another's build).
 */
export async function readFor(symbol, horizon, deps = _deps, { sessionId = null } = {}) {
    const kind = readKindFor(horizon)
    const sym = _sym(symbol)
    if (!kind || !sym) return { kind: null }
    const decide = horizon == null
    if (await _layer(deps)) return _tradeRead(sym, horizon, kind, deps)
    try {
        const since = deps.now() - PASS_FRESH_DAYS[kind] * DAY_MS
        // What a coverage read NEEDS when it is not ready: `new` (no coverage), `view` (the coverage's target is on the
        // other book — two targets, stage 1) or `reinit` (retired / watchlist). It picks the queue rows that answer it.
        let need = null
        if (decide) {
            // The DECIDING read: any live coverage, if it is fresh; older, or a report since, it is re-researched first.
            const cov = await deps.coverage(sym)
            if (cov && COVERAGE_LIVE.includes(cov.status)) {
                const f = freshness(cov, await deps.lastReport(sym).catch(() => null), deps.now())
                if (f.fresh) return { kind, state: 'ready', decide: true, researched: f.researched, ...decisionRead(cov, f.researched) }
                need = 'reinit'
            } else need = cov && COVERAGE_STALE.includes(cov.status) ? 'reinit' : 'new'
        } else {
            const book = BOOK_OF_HORIZON[String(horizon).toLowerCase()]
            const cov = await deps.coverage(sym)
            if (cov && COVERAGE_LIVE.includes(cov.status)) {
                if (mainBookOf(cov) === book) return { kind, state: 'ready', ...coverageRead(cov) }
                const v = cov.horizon_views?.[book]
                if (v && deps.now() - Date.parse(v.set_at) < VIEW_FRESH_DAYS * DAY_MS) return { kind, state: 'ready', view: true, ...viewRead(cov, v) }
                need = 'view'
            } else need = cov && COVERAGE_STALE.includes(cov.status) ? 'reinit' : 'new'
        }
        const rows = await deps.listQueue({ symbols: [sym], status: ['queued', 'in_research', 'rejected'], limit: 50 })
        if (rows === null) return { kind, state: 'unknown' }
        const book = decide ? null : BOOK_OF_HORIZON[String(horizon).toLowerCase()]
        const answers = (r) => (need === 'view' ? r.context?.view === book : need === 'reinit' ? r.context?.reinit === true : need === 'new' ? !r.context?.view && !r.context?.reinit : true)
        const mine = rows.filter(r => !r.context?.hotlist && answers(r))
        // A claim that carries a reason was decided against (researchRun leaves a failed turn, a failed save or a Stop
        // `in_research` with its reason), and one untouched past STALE_CLAIM_MS is a dead process's: neither is coming.
        const dead = mine.find(r => r.status === 'in_research' && (r.reason || deps.now() - Date.parse(r.updated_at ?? r.created_at) > STALE_CLAIM_MS))
        if (dead) return { kind, state: 'failed', at: Date.parse(dead.updated_at ?? dead.created_at), rowId: dead.id }
        const waiting = mine.find(r => r.status === 'queued' || r.status === 'in_research')
        if (waiting) return { kind, state: 'waiting', ...(decide ? { decide: true } : {}), ...(need ? { need } : {}), ...(await _ahead(waiting, deps)) }
        const passed = mine.filter(r => r.status === 'rejected' && PASS_REASONS.has(r.reason) && Date.parse(r.updated_at ?? r.created_at) >= since).pop()
        if (passed) {
            return { kind, state: 'passed', against: true,
                facts: `The analyst researched ${sym} on ${String(passed.updated_at ?? passed.created_at).slice(0, 10)} and passed — ${passed.detail ? `"${String(passed.detail).slice(0, 400)}"` : String(passed.reason).replace(/_/g, ' ')}; no coverage` }
        }
        const failedAt = sessionId ? _failed.get(`${sessionId}|${sym}|${kind}`) : null
        if (failedAt && deps.now() - failedAt < FAILED_HOLD_MS) return { kind, state: 'failed', at: failedAt, ...(need ? { need } : {}) }
        return { kind, state: 'missing', ...(decide ? { decide: true } : {}), ...(need ? { need } : {}) }
    } catch (err) {
        logger.warn(LOG, 'read check failed', { symbol: sym, horizon, error: err.message })
        return { kind, state: 'unknown' }
    }
}

const _layer = (deps) => Promise.resolve(deps.layer?.()).catch(() => false)

/**
 * HIS TRADE as Mentor's read → `{ facts, against }`: the horizon on the build's book (`book` null: the deciding read —
 * his first horizon that is not a HOLD) as the coverage line Mentor knows, then every horizon of his in one line.
 * Against: that horizon is not a BUY, or the book has no horizon of his. Pure.
 */
export function tradeRead(trade, book, { horizonOn, coverageOfHorizon, coverageOfTrade }) {
    const h = book ? horizonOn(trade, book) : null
    const cov = h ? coverageOfHorizon(trade, h, book) : book ? null : coverageOfTrade(trade)
    const all = `his horizons: ${trade.horizons.map(x => `to ${x.ends_on} ${String(x.verdict).toUpperCase()}${x.pt ? ` (target ${Number(x.pt).toFixed(2)})` : ''}`).join('; ')}`
    if (!cov) return { facts: `the analyst has no ${book === 'long_term' ? 'long-term' : 'swing'} horizon on ${trade.symbol}; ${all}; why: ${trade.why}`, against: true }
    const base = coverageRead(cov)
    return { facts: [base.facts, all, trade.illiquid ? 'ILLIQUID: under the liquidity floor' : null].filter(Boolean).join('; '), against: base.against }
}

/** readFor with the layer on: his trade, else his queue. Never throws. */
async function _tradeRead(sym, horizon, kind, deps) {
    const decide = horizon == null
    try {
        const t = await deps.trade(sym)
        if (t) {
            const ac = await import('./prometheus/asCoverage.js')
            const book = decide ? null : BOOK_OF_HORIZON[String(horizon).toLowerCase()]
            return { kind, state: 'ready', ...(decide ? { decide: true, researched: t.modeled_at ?? t.made_at } : {}), ...tradeRead(t, book, ac) }
        }
        const q = await deps.queueState(sym)
        if (q?.status === 'queued') return { kind, state: 'waiting', ...(decide ? { decide: true } : {}), ahead: q.ahead, running: false }
        if (q?.status === 'failed') return { kind, state: 'failed', at: Date.parse(q.at ?? '') || deps.now() }
        return { kind, state: 'missing', ...(decide ? { decide: true } : {}) }
    } catch (err) {
        logger.warn(LOG, 'read check failed (his trade)', { symbol: sym, horizon, error: err.message })
        return { kind, state: 'unknown' }
    }
}

/** How many names are ahead of a waiting row: what the running run has left, and the queued rows before it. */
async function _ahead(row, deps) {
    const run = deps.getRun()
    const running = run?.status === 'running'
    const inRun = running ? Math.max(0, (run.total ?? 0) - (run.position ?? 0)) : 0
    if (row.status === 'in_research') return { ahead: 0, running: true }
    const queued = await deps.listQueue({ status: 'queued', limit: 1000 }) ?? []
    // An old Hotlist catalyst row (deleted 2026-11-29) is no one's wait: a run skips it as `read_deleted`.
    const before = queued.filter(q => !q.context?.hotlist && String(q.created_at) < String(row.created_at)).length
    return { ahead: inRun + before, running }
}

// ─── Asking for a read ────────────────────────────────────────────────────────

const _pending = new Map()   // `${sessionId}|${symbol}|${kind}` → { sessionId, userId, symbol, horizon, kind, at }
// A read a run took and made nothing of, for ONE session: `${sessionId}|${symbol}|${kind}` → when. Held a day, so the user who was told "no read — build
// without it?" is not put back in line on the next turn, and the Generate gate (readPending) opens for them. In memory: a
// restart forgets it, and the next turn simply asks again.
const _failed = new Map()
export const FAILED_HOLD_MS = DAY_MS
/** A research claim untouched this long is a dead process's (a name takes ~4 minutes; requeueStale's own limit is longer). */
export const STALE_CLAIM_MS = 45 * 60 * 1000
let _subscribed = false
let _settledHook = null
let _waitingHook = null
/** The chain runner's hook: `(pending, read) → Promise<boolean>`. */
export function onReadSettled(fn) { _settledHook = fn }
/** The chain runner's hook for a read STILL waiting after a run settled: `(pending, read)` — the chat's status line keeps its count. */
export function onReadWaiting(fn) { _waitingHook = fn }
/** Test seams. */
export function pendingReads() { return [..._pending.values()] }
export function _resetPending() { _pending.clear(); _failed.clear(); _subscribed = false; _settledHook = null; _waitingHook = null; _settleChain = Promise.resolve() }

/**
 * Ask for the read a Mentor build on `symbol` / `horizon` needs, for this session: queue it unless it is already waiting,
 * start the run unless one is going, and remember the session so the read is handed to Mentor when it lands. Never throws.
 * → the read's state after asking (readFor's shape, plus `asked: true` when this call queued it), or `{ kind: null }`.
 */
export async function requestRead({ symbol, horizon, sessionId, userId }, deps = _deps) {
    const kind = readKindFor(horizon)
    const sym = _sym(symbol)
    if (!kind || !sym) return { kind: null }
    const before = await readFor(sym, horizon, deps, { sessionId })
    // A failure is held a day; after it, the name is asked again — its dead claim put back in line, or a new row.
    const retry = before.state === 'failed' && deps.now() - (before.at ?? 0) >= FAILED_HOLD_MS
    if (['ready', 'passed', 'unknown'].includes(before.state) || (before.state === 'failed' && !retry)) return before
    if (await _layer(deps)) {
        // His queue: the name first in line, the build's session on the row; his tick runs it and settles the read.
        const q = await Promise.resolve(deps.queueName(sym, `A trader is building a ${horizon ?? 'new'} trade on ${sym} and needs your view.`, { sessionId, userId, horizon })).catch(() => null)
        if (!q?.ok) { logger.warn(LOG, 'read not queued (his queue)', { symbol: sym, reason: q?.reason ?? null }); return { kind, state: 'unknown' } }
        if (sessionId) { _pending.set(`${sessionId}|${sym}|${kind}`, { sessionId, userId: userId ? String(userId) : null, symbol: sym, horizon, kind, at: deps.now() }); _failed.delete(`${sessionId}|${sym}|${kind}`) }
        logger.info(LOG, 'read asked for (his queue)', { symbol: sym, kind, horizon })
        return { ...(await readFor(sym, horizon, deps, { sessionId })), asked: before.state === 'missing' || retry }
    }
    try {
        if (retry && before.rowId) {
            const back = await deps.requeue(before.rowId)
            if (back?.ok === false) { logger.warn(LOG, 'failed read not requeued', { symbol: sym, kind }); return before }
        }
        if (before.state === 'missing' || (retry && !before.rowId)) {
            // The session rides on the row, so a restart can find who was waiting (resumePending).
            const base = { mentor: true, horizon, ...(horizon == null ? { decide: true } : {}), ...(sessionId ? { sessionId: String(sessionId) } : {}),
                // A covered name's OTHER horizon (a <horizon_view>), or a retired / watchlist coverage re-researched.
                ...(before.need === 'view' ? { view: BOOK_OF_HORIZON[String(horizon ?? '').toLowerCase()] } : before.need === 'reinit' ? { reinit: true } : {}) }
            const res = await deps.enqueue({ symbol: sym, source: SOURCE, requestedBy: userId ? String(userId) : 'house', context: base })
            if (!res?.ok) { logger.warn(LOG, 'read not queued', { symbol: sym, kind, reason: res?.reason ?? null }); return { kind, state: 'unknown' } }
        }
        if (sessionId) _pending.set(`${sessionId}|${sym}|${kind}`, { sessionId, userId: userId ? String(userId) : null, symbol: sym, horizon, kind, at: deps.now() })
        _subscribe(deps)
        // The house runs it (userId null — sleeveSource's rule); a busy run is fine: it waits in line, and the settle
        // listener starts the next run. BY SYMBOL, NOT SOURCE: the row waiting may be another chain's (Pythia's week queued
        // the same name) — the user's read is that row's answer, so it is run, not left for its own chain's next run.
        const started = await deps.startRun({ userId: null, symbols: [sym] })
        if (!started?.ok && started?.reason !== 'already_running') logger.warn(LOG, 'read run not started', { symbol: sym, reason: started?.reason ?? null })
        logger.info(LOG, 'read asked for', { symbol: sym, kind, horizon, started: Boolean(started?.ok) })
    } catch (err) {
        logger.warn(LOG, 'read request failed', { symbol: sym, error: err.message })
        return { kind, state: 'unknown' }
    }
    // `asked`: this call queued it — the one time the chat is told the read is running (not on every turn after).
    if (sessionId) _failed.delete(`${sessionId}|${sym}|${kind}`)
    return { ...(await readFor(sym, horizon, deps, { sessionId })), asked: before.state === 'missing' || retry }
}

function _subscribe(deps) {
    if (_subscribed) return
    _subscribed = true
    // The settled run rides in (CR 2026-11-11): only a run that finished cleanly may start the next — a run that failed
    // on the ACCOUNT (no credit, a bad key) requeues its row, and restarting on it was an endless loop of paid calls;
    // a Stop is the admin's. Passes run ONE AT A TIME (the chain below), or two quick settles hand one read on twice.
    onRunSettled((run) => { settlePending(deps, run).catch(err => logger.warn(LOG, 'settle pass failed', { error: err.message })) })
}

let _settleChain = Promise.resolve()

/**
 * After a run settles: every pending read that landed (ready or passed) goes to the hook and is forgotten, and so does
 * one the run left with nothing (`failed`); if any still wait and no run is going, the next run is started for them.
 * An `unknown` (a failed lookup) is kept for the next settle. Exported for tests.
 */
export function settlePending(deps = _deps, run = { status: 'done' }) {
    const next = _settleChain.then(() => _settleOnce(deps, run))
    _settleChain = next.catch(() => {})
    return next
}

async function _settleOnce(deps, run) {
    const waiting = []
    for (const [key, p] of [..._pending]) {
        const r = await readFor(p.symbol, p.horizon, deps, { sessionId: p.sessionId })
        // A dead claim (a failed turn or save) is told as failed — like a row that vanished, below.
        if (r.state === 'ready' || r.state === 'passed' || r.state === 'failed') {
            _pending.delete(key)
            const taken = await Promise.resolve(_settledHook?.(p, r)).catch(err => { logger.warn(LOG, 'read hand-off failed', { symbol: p.symbol, error: err.message }); return false })
            if (!taken) logger.info(LOG, 'read landed with no session to take it', { symbol: p.symbol, sessionId: p.sessionId })
        } else if (r.state === 'waiting') {
            waiting.push(p.symbol)
            // NOT awaited (CR 2026-11-14): the hook takes the session's lock, and a turn running there would hold every
            // other session's landed read — and the next run's start — behind it. The line is a status, never a gate.
            Promise.resolve().then(() => _waitingHook?.(p, r))
                .catch(err => logger.warn(LOG, 'waiting line not updated', { symbol: p.symbol, error: err.message }))
        } else if (r.state === 'missing') {
            // Neither answered nor waiting after a run: the run took the row and made nothing of it (it failed to save,
            // or was stopped and cleared). Mentor is told, once, instead of the read waiting forever.
            _pending.delete(key)
            _failed.set(`${p.sessionId}|${p.symbol}|${p.kind}`, deps.now())
            await Promise.resolve(_settledHook?.(p, { kind: r.kind, state: 'failed' })).catch(() => false)
        }
    }
    // With the layer, his tick runs the queue — no research run is started.
    if (waiting.length && run?.status === 'done' && deps.getRun()?.status !== 'running' && !(await _layer(deps))) {
        await deps.startRun({ userId: null, symbols: [...new Set(waiting)] }).catch(() => null)
    }
}

/**
 * Is the build's read still running (waiting, or about to be asked)? The Generate gate (Roy, 2026-11-11: "fix the rest" —
 * the prompt alone did not hold it): Mentor's readiness goes dark and a Generate press is refused while it is. A read
 * that is in, passed, failed or could not be checked does not hold anything — then it is the user's call. Never throws.
 */
export async function readPending(state, deps = _deps, { sessionId = null } = {}) {
    const t = readTarget(state)
    if (!t) return false
    const r = await readFor(t.symbol, t.horizon, deps, { sessionId })
    return r.state === 'waiting' || r.state === 'missing'
}

/**
 * At boot: the reads Mentor builds were waiting on before a restart, found again from their queue rows (the session rides
 * on the row), so they are handed on when they land — and the run is started for them if none is going. Never throws.
 */
export async function resumePending(deps = _deps) {
    if (await _layer(deps)) {
        try {
            const rows = await deps.waitingSessions()
            for (const r of rows) _pending.set(`${r.sessionId}|${r.symbol}|coverage`, { sessionId: r.sessionId, userId: r.userId ?? null, symbol: r.symbol, horizon: r.horizon ?? null, kind: 'coverage', at: deps.now() })
            if (rows.length) logger.info(LOG, 'pending reads resumed after a restart (his queue)', { resumed: rows.length })
            return { resumed: rows.length }
        } catch (err) {
            logger.warn(LOG, 'pending reads not resumed', { error: err.message })
            return { resumed: 0 }
        }
    }
    try {
        const rows = await deps.listQueue({ source: SOURCE, status: ['queued', 'in_research'], limit: 500 })
        let n = 0
        for (const r of rows ?? []) {
            const sessionId = r.context?.sessionId
            if (!sessionId) continue
            if (r.context?.hotlist) continue   // an old catalyst row (the read was deleted 2026-11-29): nothing will answer it
            const kind = 'coverage'
            _pending.set(`${sessionId}|${r.symbol}|${kind}`, { sessionId, userId: r.requestedBy === 'house' ? null : r.requestedBy ?? null,
                symbol: r.symbol, horizon: r.context?.decide ? null : r.context?.horizon ?? 'swing', kind, at: deps.now() })
            n++
        }
        if (!n) return { resumed: 0 }
        _subscribe(deps)
        if (deps.getRun()?.status !== 'running') await deps.startRun({ userId: null, symbols: [...new Set([..._pending.values()].map(p => p.symbol))] }).catch(() => null)
        logger.info(LOG, 'pending reads resumed after a restart', { resumed: n })
        return { resumed: n }
    } catch (err) {
        logger.warn(LOG, 'pending reads not resumed', { error: err.message })
        return { resumed: 0 }
    }
}

export const mentorReadsService = { readFor, requestRead, readKindFor, readTarget, readPending, resumePending, onReadSettled, onReadWaiting, freshness, researchedAt }
