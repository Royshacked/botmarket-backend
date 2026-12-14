/**
 * Themis — the portfolio (book-level) monitor, Atlas's own loop. Standalone: its OWN
 * self-scheduling poll loop, sharing no state with any other monitor. The portfolio-review check
 * used to ride inside the `idea` monitor's tick; giving it its own loop is what kept it alive when
 * that one was deleted.
 *
 * DOORBELL model (LLM-free by design): Themis decides WHEN and WHY to look; Atlas — opened in review
 * mode from the card — decides WHAT to do. It runs ONLY for in-position books (the due-selection
 * filters to liveCount ≥ 1) and is mostly asleep — long-term holds must not be intrabar-monitored.
 *
 * Two-plus gates, all cheap + deterministic:
 *   • scheduled     — the review cadence (weekly/monthly/quarterly) via `nextReviewAt`.
 *   • event (EOD)   — a once-daily read of the cheap trigger panel (earnings imminent / adverse book
 *                     move / regime flip / drift / conviction drop) via computeReviewSignals.
 *   • coverage-delta — a held name's Prometheus coverage flipped terminal (folded into the trigger
 *                      panel by computeReviewSignals, artifact-mediated).
 * Any gate → ONE `portfolio_review` notification to social chat (Atlas bot) → routes to review mode.
 *
 * Self-scheduling: each book leases its own `themis.next_check_at` forward to the next EOD anchor, so
 * the gate is evaluated ~once a day at settled end-of-day state — not on intraday noise. The hourly
 * loop just catches that boundary; the per-book clock is the real cadence. A future, more automated
 * Themis slots an assessment step in AFTER a gate trips ("gate → assess → notify") without reshaping
 * the loop — today the reaction is simply "notify."
 */

import { portfolioChatService } from '../api/portfolio/portfolioChat.service.js'
import { cardActions } from '../api/chat/chat.service.js'
import { postCard } from '../services/notifyCard.js'
import { createPollLoop } from './pollLoop.js'
import { withTimeout } from '../services/timeout.util.js'
import { logger } from '../services/logger.service.js'
import { dueTranche } from '../services/entrySchedule.service.js'
import { ringing } from '../services/networkTriggers.service.js'
import { HORIZONS, normalizeHorizon } from '../services/bookSplit.service.js'

/** A tranche still `placing` this long after its Confirm did not finish. */
const STUCK_PLACING_MS = 60 * 60 * 1000

const LOG = '[themis.monitor]'

// Tick hourly; each book self-gates to ~daily via themis.next_check_at (the EOD anchor).
const POLL_INTERVAL_MS = 60 * 60 * 1000
// A single book's check must never wedge the loop (computeReviewSignals hits broker + FMP).
const CHECK_TIMEOUT_MS = 60_000
// EOD anchor (UTC hour). ~US regular-session close (16:00 ET = 20:00 UTC in EDT / 21:00 UTC in EST);
// 21:00 UTC lands at-or-after the bell year-round. The ±1h DST drift is immaterial for a daily gate.
const EOD_ANCHOR_HOUR_UTC = 21

// How long after nextReviewAt a scheduled notification is still considered "already sent this cycle"
// (matches the review cadences) — prevents re-nudging every EOD until the user completes the review.
const CADENCE_WINDOW_MS = { weekly: 7 * 86400000, monthly: 30 * 86400000, quarterly: 90 * 86400000 }

const _loop = createPollLoop({ intervalMs: POLL_INTERVAL_MS, tick: _tick, eager: true, log: LOG, name: 'themis monitor' })

export const themisService = { start: _loop.start, stop: _loop.stop }

// ─── Poll loop ──────────────────────────────────────────────────────────────────
async function _tick() {
    const now   = Date.now()
    const books = await portfolioChatService.getPendingThemisChecks(now)
    if (!books.length) return

    logger.info(LOG, `${books.length} in-position book(s) due for a Themis check`)
    for (const book of books) {
        try { await withTimeout(_checkBook(book, now, _deps), CHECK_TIMEOUT_MS) }
        catch (err) { logger.error(LOG, `Themis check failed for ${book.portfolioId}:`, err.message) }
    }
}

// Evaluate both gates for ONE in-position book and re-lease its EOD clock. Injectable deps so tests
// exercise the branching (scheduled / event / dedup / quiet) without real signals / notify / DB.
// Pure control flow around three effects: compute signals, (maybe) notify, persist the clock.
export async function _checkBook(book, nowMs, deps = _deps) {
    const { triggers = [], sectors = [] } = await deps.computeSignals(book.portfolioId, book.userId).catch(() => ({ triggers: [] }))
    // A NOTE (networkTriggers: a sleeve no longer called, a core name called to lose) is said at the review; it never
    // rings the doorbell, and it does not move the signature either (step 9, atlas-on-network.md M1).

    const scheduledDue = _scheduledDue(book, nowMs)
    const bell         = ringing(triggers)
    const sig          = _eventSig(bell)
    // The event gate fires only when triggers exist AND the signature changed since the last event
    // notification — so a persistent condition doesn't re-notify every EOD (anti-spam).
    const eventFired   = bell.length > 0 && sig !== (book.themis?.last_event_sig ?? null)
    // Scheduled takes precedence in the card's framing; event triggers still enrich either card.
    const reason = scheduledDue ? 'scheduled' : (eventFired ? 'event' : null)

    const patch = {
        'themis.next_check_at': _nextEodMs(nowMs, EOD_ANCHOR_HOUR_UTC),
        'themis.last_checked':  nowMs,
        'themis.checks':        (book.themis?.checks ?? 0) + 1,
    }

    // ENTRY IN TRANCHES (atlas-on-network.md 6d, M5): the book's days count from the first check that sees it in position;
    // a later tranche whose day has come rings its OWN card (the user confirms its entries) — once, then it waits on them.
    const schedule = book.entrySchedule ?? null
    if (schedule && !schedule.startedAt) patch['entrySchedule.startedAt'] = nowMs
    const due = schedule?.startedAt ? dueTranche(schedule, nowMs) : null
    let claimed = null
    // A Confirm that never finished (the process died between its claim and its record) holds the rest of the schedule.
    // Not rung again — what reached the broker is unknown, and a second Confirm could buy it twice — but said in the log.
    const stuck = (schedule?.tranches ?? []).find(t => t.state === 'placing' && nowMs - (t.placingAt ?? 0) > STUCK_PLACING_MS)
    if (stuck) logger.warn(LOG, `tranche ${stuck.n} of ${book.portfolioId} has been placing since ${new Date(stuck.placingAt).toISOString()} — check its holdings, then set its state by hand`)
    if (due) {
        const crisis = await Promise.resolve(deps.marketCrisis(_windowOf(book), sectors)).catch(() => [])
        // CLAIMED before the card, atomically and only from the state this read saw (planned / waiting): the book was
        // read at the start of the tick, maybe minutes ago, and a Confirm may have moved the tranche since — a plain
        // write would put a tranche being placed back to rung, and its new card would buy it a second time.
        claimed = await Promise.resolve(deps.claimTranche(book.portfolioId, book.userId, due.n, [due.state], { state: 'rung', rungAt: nowMs, paused: crisis.length > 0 })).catch(() => null)
        if (claimed) {
            try { await deps.notifyTranche(book, due, { of: schedule.tranches.length, crisis }) }
            catch (err) {
                claimed = null
                logger.warn(LOG, `tranche card failed for ${book.portfolioId}:`, err.message)
                // No card went out: put it back so the next check rings it.
                await Promise.resolve(deps.claimTranche(book.portfolioId, book.userId, due.n, ['rung'], { state: due.state })).catch(() => null)
            }
        }
    }

    if (reason) {
        let notified = false
        try { await deps.notify(book, { reason, triggers }); notified = true }
        catch (err) { logger.warn(LOG, `notify failed for ${book.portfolioId}:`, err.message) }
        // Only record the dedup markers when the card actually went out — a dropped notify stays
        // "unsent" and re-rings on the next EOD (the clock still advances regardless). On success:
        if (notified) {
            if (scheduledDue) patch.notifiedAt = nowMs                     // scheduled-cadence dedup
            // ANY card that displays these triggers has surfaced them → stamp the signature so the
            // event gate won't re-ring the same persisting set (scheduled or event ring alike).
            if (triggers.length) patch['themis.last_event_sig'] = sig
        }
    }

    await deps.setLifecycle(book.portfolioId, book.userId, patch)
    logger.info(LOG, `checked ${book.portfolioId} ("${book.portfolioName}") — reason=${reason ?? 'quiet'}, triggers=${triggers.length}${claimed ? `, tranche ${due.n} due` : ''}`)
    return { reason, triggers: triggers.length, tranche: claimed ? due.n : null }
}

/** The forecast window a book is judged on — its horizon's (bookSplit.HORIZONS): near under a year, else far. Pure. */
export function _windowOf(book) {
    return HORIZONS[normalizeHorizon(book?.mandate?.horizon ?? null)]?.window ?? 'far'
}

/** A tranche card's words. A crisis flag on the market PAUSES it: said first, and the user decides. Pure. */
export function _trancheContent(book, tranche, { of, crisis = [] }) {
    const entries = tranche.items.map(i => `${i.asset} ×${i.quantity}`).join(', ')
    const head = `Tranche ${tranche.n} of ${of} for "${book.portfolioName}" is due: ${entries}.`
    return crisis.length
        ? `${head} PAUSED — the house flags a possible large fall: ${crisis.map(c => c.line ?? c.name).join('; ')}. Confirm to buy it anyway, or wait a week.`
        : `${head} Confirm to place these entries, or wait a week.`
}

// ─── Pure decision helpers (unit-tested) ──────────────────────────────────────────

// Is the scheduled review due AND not already notified for this cycle? Mirrors the historical
// checkPortfolioReviews dedup: notifiedAt within (nextReviewAt − cadence window) means the current
// cycle's nudge already went out; a completed/dismissed review clears notifiedAt (completeReview). Pure.
export function _scheduledDue(book, nowMs) {
    const { nextReviewAt, notifiedAt, reviewCadence } = book
    if (nextReviewAt == null || nextReviewAt > nowMs) return false
    const window = CADENCE_WINDOW_MS[reviewCadence] ?? CADENCE_WINDOW_MS.monthly
    if (notifiedAt != null && notifiedAt >= nextReviewAt - window) return false
    return true
}

// Stable signature of a trigger set — sorted `${kind}:${label}` pairs — so the event gate can tell a
// changed condition from a persisting one (dedup). Empty set → null (no event). Pure.
export function _eventSig(triggers) {
    if (!Array.isArray(triggers) || triggers.length === 0) return null
    return triggers.map(t => `${t.kind}:${t.label}`).sort().join('|')
}

// Next EOD anchor as epoch ms: the next occurrence of `anchorHourUtc:00` UTC strictly after nowMs.
// Kept epoch-ms to match the rest of the portfolio lifecycle clock (nextReviewAt/notifiedAt). Pure.
export function _nextEodMs(nowMs, anchorHourUtc = EOD_ANCHOR_HOUR_UTC) {
    const d   = new Date(nowMs)
    const eod = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), anchorHourUtc, 0, 0, 0)
    return eod > nowMs ? eod : eod + 86400000
}

// ─── Notification (the doorbell ring) ─────────────────────────────────────────────

// The card copy. A scheduled cycle reads as a routine "time to review"; an event cycle leads with
// "heads up" — but both carry the flagged triggers and both route to Atlas review mode. Pure.
export function _cardContent(book, reason, triggers) {
    const modeLabel = book.mode ? book.mode.charAt(0).toUpperCase() + book.mode.slice(1) : ''
    const scope     = [modeLabel, book.account].filter(Boolean).join(' · ')
    const scopeTxt  = scope ? ` (${scope})` : ''
    const flagged   = triggers.length
        ? `Flagged: ${triggers.slice(0, 4).map(t => t.label).join('; ')}.`
        : 'Nothing jumped out on a quick check — a look to confirm the thesis still holds.'
    return reason === 'event'
        ? `Heads up on "${book.portfolioName}"${scopeTxt}. ${flagged}`
        : `Time to review your portfolio "${book.portfolioName}"${scopeTxt}. ${flagged}`
}

// ─── Default IO deps ──────────────────────────────────────────────────────────────
const _deps = {
    computeSignals: (portfolioId, userId) => portfolioChatService.computeReviewSignals(portfolioId, userId),
    setLifecycle:   (portfolioId, userId, patch) => portfolioChatService.setPortfolioLifecycle(portfolioId, userId, patch),
    notify:         _defaultNotify,
    notifyTranche:  _defaultNotifyTranche,
    claimTranche:   (portfolioId, userId, n, from, set) => portfolioChatService.moveTranche(portfolioId, userId, n, from, set),
    marketCrisis:   _marketCrisis,
    post:           postCard,
}

// The network's CRISIS WARNINGS on the MARKET (an index) or a HELD SECTOR (`sectors` = its rows, S_45) for a window — on
// the new network since the old one went off (2026-12-14: network/houseRead's warnings; no model). Either pauses the
// next tranche (atlas-on-network.md M1).
export async function _marketCrisis(window, sectors = [], read = async () => (await import('../services/network/houseRead.js')).houseRead()) {
    const r = await read()
    const held = new Set(sectors ?? [])
    return (r?.warnings ?? []).filter(f => f.warning === 'crisis' && f.window === window && (f.kind === 'index' || (f.kind === 'sector' && held.has(f.code))))
        .map(f => ({ code: f.code, name: f.name ?? null, p: f.p ?? null, line: `${f.name ?? f.code} ${Math.round((f.p ?? 0) * 100)}%` }))
}

// The tranche card (M5): its own type, beside any review card — Confirm places the entries (POST
// /portfolio/:id/tranche), Wait puts it off a week. Through postCard like every card.
export async function _defaultNotifyTranche(book, tranche, { of, crisis }) {
    logger.info(LOG, 'TRANCHE CARD', { portfolioId: book.portfolioId, n: tranche.n, of, paused: crisis.length > 0 })
    await _deps.post({
        userId:  book.userId,
        content: _trancheContent(book, tranche, { of, crisis }),
        type:    'portfolio_tranche',
        payload: {
            portfolioId:   book.portfolioId,
            portfolioName: book.portfolioName,
            mode:          book.mode    ?? null,
            account:       book.account ?? null,
            n:             tranche.n,
            of,
            entries:       tranche.items,
            paused:        crisis.length ? crisis : null,
        },
        botId:   'portfolio',
        actions: cardActions('Confirm entries'),
    }, { tag: 'Tranche card', log: LOG })
}
export function _setDeps(d) { Object.assign(_deps, d) }

// Post the review card to social chat under the Atlas (portfolio) bot. The card action routes the
// user into Atlas review mode. Best-effort — a notify failure must never wedge the loop.
export async function _defaultNotify(book, { reason, triggers }) {
    logger.info(LOG, 'REVIEW CARD', { portfolioId: book.portfolioId, reason, triggers: triggers.length })
    // Through postCard like every desk card — one transport, no exceptions (unified-chat plan phase 6).
    await _deps.post({
        userId:  book.userId,
        content: _cardContent(book, reason, triggers),
        type:    'portfolio_review',
        payload: {
            portfolioId:   book.portfolioId,
            portfolioName: book.portfolioName,
            mode:          book.mode    ?? null,
            account:       book.account ?? null,
            reviewCadence: book.reviewCadence,
            lastReviewAt:  book.lastReviewAt ?? null,
            reason,
            triggers,
        },
        botId:   'portfolio',
        actions: cardActions('Review portfolio'),
    }, { tag: 'Review card', log: LOG })
}
