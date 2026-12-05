// THE TRADER'S READS (docs/design/argus-rework.md §2 step 3; Roy, 2026-11-11) — since 2026-12-05 the house analyst's TRADE
// (prometheus-company-layer.md §11: the old coverage ended).
//
// Before the trader builds a trade, the house's read on the name FOR THE HORIZON must be in front of him. Whether it
// exists, and asking for the missing one, is CODE — never his call, never a tool he may forget:
//
//   swing / long term   → his trade's horizon on that book (asCoverage.horizonOn)
//   short term swing    → none since 2026-11-29 (the catalyst read went with the Hotlist)
//   intraday / day      → none (a 10:30 move has nothing for him to judge)
//   NO HORIZON YET      → his trade, to DECIDE it (argus-rework.md §2.3): his first horizon that is not a HOLD
//
// A missing read is QUEUED in his queue (prometheus/layer.js queueName), the build's session on the row; his tick runs it
// and settles the waiting reads (settlePending → the chain runner's hook, which hands the trader the read and runs his
// turn). A run that failed is said as one, held a day. ONE PROCESS, IN MEMORY — a restart does not lose the hand-off:
// the session rides on his queue row, and `resumePending` (at boot) finds the waiting reads again.

import { bookFacts } from './houseBook.service.js'
import { normalizeBuild, activeName } from './mentorBuild.util.js'
import { logger } from './logger.service.js'

const LOG = '[mentorReads]'

/** The read each horizon needs; a horizon not here needs none. */
export const READ_OF = Object.freeze({ swing: 'coverage', 'long term': 'coverage' })
/** The book a build's horizon reads. */
const BOOK_OF_HORIZON = Object.freeze({ swing: 'swing', 'long term': 'long_term' })
const BUY = new Set(['buy', 'strong_buy'])
const DAY_MS = 86_400_000

const _deps = {
    trade:        async (s) => (await import('./prometheus/store.js')).liveTrade(s),
    queueState:   async (s) => (await import('./prometheus/layer.js')).queueState(s),
    queueName:    async (s, context, who) => (await import('./prometheus/layer.js')).queueName(s, context, who),
    waitingSessions: async () => (await import('./prometheus/layer.js')).waitingSessions(),
    now:          () => Date.now(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/** The read a horizon needs: 'coverage' · null. No horizon yet (null) is the DECIDING read. Pure. */
export const readKindFor = (horizon) => (horizon == null ? 'coverage' : READ_OF[String(horizon).toLowerCase()] ?? null)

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

/** Coverage → `{ facts, against }`. Against: not a Buy, or its thesis broken / target already hit. Pure. */
export function coverageRead(cov) {
    const status = cov.status === 'thesis_broken' ? 'his thesis is BROKEN' : cov.status === 'target_hit' ? 'the target is already HIT' : null
    const thesis = _first(cov.thesis)
    return {
        facts: [bookFacts(cov), status, thesis ? `thesis: ${thesis}` : null].filter(Boolean).join('; '),
        against: !BUY.has(cov.rating) || cov.status === 'thesis_broken' || cov.status === 'target_hit',
    }
}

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

/**
 * Where the house's read on `symbol` for `horizon` stands. Never throws: a failed lookup reads as `unknown` (the trader is
 * told the read could not be checked, and nothing is queued on a guess).
 * → `{ kind: null }` (the horizon needs none) · `{ kind, state: 'ready', facts, against }` · `{ kind, state: 'waiting', ahead }`
 *   · `{ kind, state: 'missing' }` · `{ kind, state: 'unknown' }` · `{ kind, state: 'failed', at }` — his run failed, or it
 *   landed nothing for this session; not asked again until FAILED_HOLD_MS has passed. `opts.sessionId` scopes the second
 *   kind to the session it happened to (CR: one user's failure must not silently change another's build).
 */
export async function readFor(symbol, horizon, deps = _deps, { sessionId = null } = {}) {
    const kind = readKindFor(horizon)
    const sym = _sym(symbol)
    if (!kind || !sym) return { kind: null }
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
        const failedAt = sessionId ? _failed.get(`${sessionId}|${sym}|${kind}`) : null
        if (failedAt && deps.now() - failedAt < FAILED_HOLD_MS) return { kind, state: 'failed', at: failedAt }
        return { kind, state: 'missing', ...(decide ? { decide: true } : {}) }
    } catch (err) {
        logger.warn(LOG, 'read check failed', { symbol: sym, horizon, error: err.message })
        return { kind, state: 'unknown' }
    }
}

// ─── Asking for a read ────────────────────────────────────────────────────────

const _pending = new Map()   // `${sessionId}|${symbol}|${kind}` → { sessionId, userId, symbol, horizon, kind, at }
// A read a run took and made nothing of, for ONE session: `${sessionId}|${symbol}|${kind}` → when. Held a day, so the user who was told "no read — build
// without it?" is not put back in line on the next turn, and the Generate gate (readPending) opens for them. In memory: a
// restart forgets it, and the next turn simply asks again.
const _failed = new Map()
export const FAILED_HOLD_MS = DAY_MS
let _settledHook = null
let _waitingHook = null
/** The chain runner's hook: `(pending, read) → Promise<boolean>`. */
export function onReadSettled(fn) { _settledHook = fn }
/** The chain runner's hook for a read STILL waiting after a run settled: `(pending, read)` — the chat's status line keeps its count. */
export function onReadWaiting(fn) { _waitingHook = fn }
/** Test seams. */
export function pendingReads() { return [..._pending.values()] }
export function _resetPending() { _pending.clear(); _failed.clear(); _settledHook = null; _waitingHook = null; _settleChain = Promise.resolve() }

/**
 * Ask for the read a trader's build on `symbol` / `horizon` needs, for this session: the name goes in his queue, first in
 * line, the session on the row, unless it is ready or held; his tick runs it and the read is handed on when it lands.
 * Never throws. → the read's state after asking (readFor's shape, plus `asked: true` when this call queued it), or
 * `{ kind: null }`.
 */
export async function requestRead({ symbol, horizon, sessionId, userId }, deps = _deps) {
    const kind = readKindFor(horizon)
    const sym = _sym(symbol)
    if (!kind || !sym) return { kind: null }
    const before = await readFor(sym, horizon, deps, { sessionId })
    // A failure is held a day; after it, the name is asked again.
    const retry = before.state === 'failed' && deps.now() - (before.at ?? 0) >= FAILED_HOLD_MS
    if (['ready', 'unknown'].includes(before.state) || (before.state === 'failed' && !retry)) return before
    const q = await Promise.resolve(deps.queueName(sym, `A trader is building a ${horizon ?? 'new'} trade on ${sym} and needs your view.`, { sessionId, userId, horizon })).catch(() => null)
    if (!q?.ok) { logger.warn(LOG, 'read not queued', { symbol: sym, reason: q?.reason ?? null }); return { kind, state: 'unknown' } }
    if (sessionId) { _pending.set(`${sessionId}|${sym}|${kind}`, { sessionId, userId: userId ? String(userId) : null, symbol: sym, horizon, kind, at: deps.now() }); _failed.delete(`${sessionId}|${sym}|${kind}`) }
    logger.info(LOG, 'read asked for', { symbol: sym, kind, horizon })
    // `asked`: this call queued it — the one time the chat is told the read is running (not on every turn after).
    return { ...(await readFor(sym, horizon, deps, { sessionId })), asked: before.state === 'missing' || retry }
}

let _settleChain = Promise.resolve()

/**
 * After his runs: every pending read that landed (ready) or failed goes to the hook and is forgotten; one still waiting
 * updates the chat's line; one that is neither (his run made nothing of it) is told as failed, once. An `unknown` (a
 * failed lookup) is kept for the next pass. Passes run ONE AT A TIME (two quick settles would hand one read on twice).
 * Called by his tick (layer.drainQueue). Exported for tests.
 */
export function settlePending(deps = _deps) {
    const next = _settleChain.then(() => _settleOnce(deps))
    _settleChain = next.catch(() => {})
    return next
}

async function _settleOnce(deps) {
    for (const [key, p] of [..._pending]) {
        const r = await readFor(p.symbol, p.horizon, deps, { sessionId: p.sessionId })
        if (r.state === 'ready' || r.state === 'failed') {
            _pending.delete(key)
            const taken = await Promise.resolve(_settledHook?.(p, r)).catch(err => { logger.warn(LOG, 'read hand-off failed', { symbol: p.symbol, error: err.message }); return false })
            if (!taken) logger.info(LOG, 'read landed with no session to take it', { symbol: p.symbol, sessionId: p.sessionId })
        } else if (r.state === 'waiting') {
            // NOT awaited (CR 2026-11-14): the hook takes the session's lock — the line is a status, never a gate.
            Promise.resolve().then(() => _waitingHook?.(p, r))
                .catch(err => logger.warn(LOG, 'waiting line not updated', { symbol: p.symbol, error: err.message }))
        } else if (r.state === 'missing') {
            // Neither answered nor waiting: his run took the row and made nothing of it. The trader is told, once.
            _pending.delete(key)
            _failed.set(`${p.sessionId}|${p.symbol}|${p.kind}`, deps.now())
            await Promise.resolve(_settledHook?.(p, { kind: r.kind, state: 'failed' })).catch(() => false)
        }
    }
}

/**
 * Is the build's read still running (waiting, or about to be asked)? The Generate gate (Roy, 2026-11-11): the trader's
 * readiness goes dark and a Generate press is refused while it is. A read that is in, failed or could not be checked does
 * not hold anything — then it is the user's call. Never throws.
 */
export async function readPending(state, deps = _deps, { sessionId = null } = {}) {
    const t = readTarget(state)
    if (!t) return false
    const r = await readFor(t.symbol, t.horizon, deps, { sessionId })
    return r.state === 'waiting' || r.state === 'missing'
}

/** At boot: the reads trader builds were waiting on before a restart, found again on his queue rows. Never throws. */
export async function resumePending(deps = _deps) {
    try {
        const rows = await deps.waitingSessions()
        for (const r of rows) _pending.set(`${r.sessionId}|${r.symbol}|coverage`, { sessionId: r.sessionId, userId: r.userId ?? null, symbol: r.symbol, horizon: r.horizon ?? null, kind: 'coverage', at: deps.now() })
        if (rows.length) logger.info(LOG, 'pending reads resumed after a restart', { resumed: rows.length })
        return { resumed: rows.length }
    } catch (err) {
        logger.warn(LOG, 'pending reads not resumed', { error: err.message })
        return { resumed: 0 }
    }
}

export const mentorReadsService = { readFor, requestRead, readKindFor, readTarget, readPending, resumePending, onReadSettled, onReadWaiting }
