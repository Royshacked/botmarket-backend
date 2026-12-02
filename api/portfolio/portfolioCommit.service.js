// What saving a book DOES — one service for the HTTP routes and Atlas's session actions (unified-chat plan phase
// 8, K2), so the button in the drawer and the route behind the old panel can never commit two different ways.
//
//   createBook       a new book from Atlas's plan (POST /trade-ideas/batch) — the AVOID ask, then the batch
//   recordConstruction  the new book's document: the mandate, the construction thesis
//                    (POST /portfolio/chat-state)
//   replacePlan      a re-plan of an existing book, in place (was MainPage.handleUpdatePlan) — save first, then
//                    retire the old legs, refused while a leg is live
//   rebindAccounts   no re-plan, but the accounts changed (was planAccountRebind on the client)
//   closeReview      the review clock advances and the card resolves (POST /portfolio/:id/complete-review)
//   acceptRebalance  a review's changes applied and the card resolves (POST /portfolio/:id/rebalance)
//
// Refusals answer `{ ok:false, reason }` on the shared vocabulary; the callers judge what to say.

import { ideaService as defaultIdeas } from '../trade-ideas/tradeIdeas.service.js'
import { avoidNames, avoidOkCovers } from '../../services/industryLimits.service.js'
import { listPortfolioItems, invalidatePortfolioState } from '../../services/portfolioState.service.js'
import { portfolioChatService } from './portfolioChat.service.js'
import { applyRebalance, snapshotConvictions } from './portfolioRebalance.service.js'
import { resolvePortfolioReviewCard } from '../chat/chat.service.js'
import { parseStringList as _ids } from '../_shared/parse.util.js'
import { planSchedule, bookSchedule, trancheChanges, WAIT_DAYS, DAY_MS } from '../../services/entrySchedule.service.js'
import { logger } from '../../services/logger.service.js'

const LOG = '[portfolioCommit]'

// A leg with a broker position cannot be deleted, so a book holding one cannot be re-planned in place.
const LIVE = ['long', 'short']
// An order has been placed (pending confirm or in position): the accounts it routes by are no longer the plan's.
const POST_ORDER = ['hit', 'long', 'short']


export function makePortfolioCommit({
    ideas = defaultIdeas, avoid = avoidNames, items = listPortfolioItems, chat = portfolioChatService,
    rebalance = applyRebalance, snapshot = snapshotConvictions, resolveCard = resolvePortfolioReviewCard,
    invalidate = invalidatePortfolioState,
} = {}) {

    /**
     * A book holding a name in an industry Pythia rates AVOID is saved only with the user's explicit OK (step 7,
     * Roy 2026-10-11) — checked from the symbols, never from the plan's own `limits`, which the client carries.
     * @returns {Promise<{ ok:false, reason:'avoid_needs_ok', avoid:object[] } | { ok:true, ideas:object[], failed:object[], portfolioId:string }>}
     */
    async function createBook(plan, userId, { accounts = [], mainAccountId = null, portfolioId = null, avoidOk = [] } = {}) {
        if (!plan?.ideas?.length) return { ok: false, reason: 'no_ideas' }
        const names = await avoid(plan.ideas.map(i => i.asset))
        // The OK names the symbols the user said yes to — a name turned AVOID after they were asked is not covered.
        if (names.length && !avoidOkCovers(names, avoidOk)) return { ok: false, reason: 'avoid_needs_ok', avoid: names }
        // Construction stays LENIENT about a failed leg (`failed`): the book is a proposal the user is about to
        // review, where a missing line is visible and fixable. Adoption reads the same field and refuses.
        // ENTRY IN TRANCHES (atlas-on-network.md 6d, step 7): each holding is saved at its FIRST tranche's count; the
        // later tranches ride on the book's record for Themis to ring. Recomputed here from the plan's quantities —
        // the plan's schedule gives only the days and shares (a client's tranche counts are never trusted).
        const schedule = planSchedule(plan.ideas, { schedule: plan.schedule?.tranches ? {
            tranches: plan.schedule.tranches.map(t => ({ day: t.day, share: t.share })), why: plan.schedule.why ?? null,
        } : null })
        const first = new Map(schedule.tranches[0]?.items.map(i => [i.asset, i.quantity]) ?? [])
        const toSave = first.size > 0 && schedule.tranches.length > 1
            ? { ...plan, ideas: plan.ideas.map(i => (first.has(i.asset) ? { ...i, quantity: first.get(i.asset) } : i)) }
            : plan
        const out = await ideas.saveBatchIdeas(toSave, userId, { accounts: _ids(accounts), mainAccountId, portfolioId })
        if (!out.ok) return { ok: false, reason: 'save_failed' }
        // The record first (its lifecycle defaults are written only when it is created), then the schedule — null for a
        // book that goes in at once, so a re-plan never keeps the old book's tranches.
        const kept = bookSchedule({ ...schedule, by: plan.schedule?.by ?? schedule.by })
        await Promise.resolve(chat.recordBook?.(out.portfolioId, userId)).catch(() => null)
        await Promise.resolve(chat.setPortfolioLifecycle?.(out.portfolioId, userId, { entrySchedule: kept })).catch(() => null)
        return { ok: true, ideas: out.ideas, failed: out.failed ?? [], portfolioId: out.portfolioId, schedule: kept }
    }

    /**
     * The book's document once the book exists: the mandate the user established with Atlas and the construction
     * thesis. The conversation is not here — the session seals it onto the book (agent_contexts). The thesis write is
     * best-effort: the book is saved either way.
     */
    async function recordConstruction(portfolioId, userId, { mandate = null, thesis = null } = {}) {
        const out = await chat.recordBook(portfolioId, userId, mandate && typeof mandate === 'object' ? mandate : null)
        if (!out.ok) return out
        if (thesis && typeof thesis === 'object') await chat.setThesis(portfolioId, userId, thesis, 'construction').catch(() => {})
        return { ok: true }
    }

    /**
     * Replace a book's plan in place, keeping its portfolioId. SAVE FIRST, then delete the old legs (code review
     * 2026-10-11): a save the server refuses used to land after the delete and leave the book empty. Every
     * delete is settled and the leftovers SAID — one failed delete used to leave old and new together, silently.
     * @returns {Promise<{ ok:false, reason:string, live?:number, avoid?:object[] } | { ok:true, ideas:object[], left:object[] }>}
     */
    async function replacePlan(portfolioId, plan, userId, opts = {}) {
        const existing = await items(portfolioId, userId)
        const live = existing.filter(i => LIVE.includes(i.status))
        if (live.length) return { ok: false, reason: 'book_live', live: live.length }
        const saved = await createBook(plan, userId, { ...opts, portfolioId })
        if (!saved.ok) return saved
        // Each delete settles to "gone or not" — a throw and a refusal are the same leftover.
        const gone = await Promise.all(existing.map(i => ideas.deleteIdea(i.id, userId).then(r => r?.ok !== false, () => false)))
        const left = existing.filter((_, k) => !gone[k])
        return { ok: true, ideas: saved.ideas, left: left.map(i => ({ id: i.id, asset: i.asset ?? null })) }
    }

    /**
     * No re-plan, but the account selection may have changed while editing: push it onto the legs that can still
     * take it. A leg with an order placed keeps the accounts it routes by — writing over a live holding's broker
     * id is how an exit lands nowhere. Nothing marked → nothing pushed (an empty selection never wipes a book).
     */
    async function rebindAccounts(portfolioId, userId, { accounts = [], mainAccountId = null } = {}) {
        const ids = _ids(accounts)
        if (!ids.length) return { ok: true, updated: 0 }
        const targets = (await items(portfolioId, userId)).filter(i => !POST_ORDER.includes(i.status))
        const main = ids.includes(mainAccountId) ? mainAccountId : null
        for (const i of targets) await ideas.updateIdea(i.id, { accounts: ids, mainAccountId: main }, userId)
        return { ok: true, updated: targets.length }
    }

    /**
     * The review is done without changes: a conviction point is recorded, the (cadence-aware) clock advances, and
     * the Atlas card flips — `reviewed` (the user accepted a hold) or `dismissed` (skipped).
     */
    async function closeReview(portfolioId, userId, { outcome = 'dismissed', reviewCadence = null } = {}) {
        if (reviewCadence) await chat.setPortfolioLifecycle(portfolioId, userId, { reviewCadence })
        await snapshot(portfolioId, userId)
        const result = await chat.completeReview(portfolioId, userId)
        const nextReviewAt = result?.nextReviewAt ?? null
        await resolveCard(userId, portfolioId, { nextReviewAt, outcome: outcome === 'reviewed' ? 'reviewed' : 'dismissed' })
        // Review done — drop the snapshot so the next review computes fresh.
        invalidate(portfolioId, userId)
        return { ok: true, nextReviewAt }
    }

    /**
     * A due tranche's card answered (atlas-on-network.md 6d, M5). `wait`: put off WAIT_DAYS, then it rings again.
     * `confirm`: its entries go in as the review's adds (applyRebalance → add_to_item: the market gate, the industry cap,
     * a Fill card on manual), outside a review — a due review stays due. The tranche is claimed first (rung|waiting →
     * placing, atomically), so a second Confirm is refused; a confirm that placed nothing goes back to `rung`.
     * @returns {Promise<{ ok:false, reason:string } | { ok:true, waitUntil?:number, results?:object[], skipped?:string[] }>}
     */
    async function tranche(portfolioId, userId, { n, action } = {}, now = Date.now()) {
        if (!['confirm', 'wait'].includes(action)) return { ok: false, reason: 'invalid_action' }
        if (!(Number(n) >= 2)) return { ok: false, reason: 'tranche_not_due' }
        if (action === 'wait') {
            const waitUntil = now + WAIT_DAYS * DAY_MS
            const t = await chat.moveTranche(portfolioId, userId, n, ['rung', 'waiting'], { state: 'waiting', waitUntil })
            return t ? { ok: true, waitUntil } : { ok: false, reason: 'tranche_not_due' }
        }
        const t = await chat.moveTranche(portfolioId, userId, n, ['rung', 'waiting'], { state: 'placing', placingAt: now })
        if (!t) return { ok: false, reason: 'tranche_not_due' }
        const { changes, skipped } = trancheChanges(t, await items(portfolioId, userId).catch(() => []))
        // Every holding it names has closed since (a stop, a sale): nothing is left to buy, and ringing it again would not
        // change that — it is done, and says why.
        if (!changes.length) {
            await finish({ placed: [], queued: [], failed: [], skipped })
            return { ok: true, placed: [], queued: [], failed: [], skipped, results: [] }
        }
        const result = await rebalance(portfolioId, userId, { changes }, { closeReview: false })
        // Named by applyRebalance. A change the market could not take yet is QUEUED for the open (the queue owns it from
        // here); one refused (too small, the venue, the industry cap) is FAILED — recorded, never silently dropped.
        const rows = result.results ?? []
        const took = (r) => r.ok === true || (r.deferred && r.ok !== false)
        const placed = rows.filter(r => took(r) && !r.deferred).map(r => r.asset).filter(Boolean)
        const queued = rows.filter(r => took(r) && r.deferred).map(r => r.asset).filter(Boolean)
        const failed = rows.filter(r => !took(r)).map(r => ({ asset: r.asset ?? null, reason: r.reason ?? r.error ?? 'failed' }))
        if (!result.ok || (!placed.length && !queued.length)) {
            await chat.moveTranche(portfolioId, userId, n, ['placing'], { state: 'rung' })
            return { ok: false, reason: result.reason ?? 'nothing_applied', results: rows, skipped, failed }
        }
        await finish({ placed, queued, failed, skipped })
        invalidate(portfolioId, userId)
        return { ok: true, placed, queued, failed, skipped, results: rows }

        // The claim's last move. It cannot miss while nothing else moves a `placing` tranche (Themis claims only planned /
        // waiting) — if it does, the entries still went in, and the log says the record did not follow.
        async function finish(record) {
            const done = await chat.moveTranche(portfolioId, userId, n, ['placing'], { state: 'done', doneAt: now, ...record })
            if (!done) logger.error(LOG, `tranche ${n} of ${portfolioId} was placed but could not be recorded done`)
        }
    }

    /**
     * Changes applied (routed by mode/position in the rebalance service). In a review (`closeReview`, the default —
     * the route's) the review closes and its card says "Updated"; outside one the moves apply and a due review stays due.
     */
    async function acceptRebalance(portfolioId, userId, update, { closeReview = true } = {}) {
        const result = await rebalance(portfolioId, userId, update, { closeReview })
        if (!result.ok) return result
        if (closeReview) await resolveCard(userId, portfolioId, { nextReviewAt: result.nextReviewAt ?? null, outcome: 'updated' })
        return result
    }

    return { createBook, recordConstruction, replacePlan, rebindAccounts, closeReview, acceptRebalance, tranche }
}

export const portfolioCommit = makePortfolioCommit()
