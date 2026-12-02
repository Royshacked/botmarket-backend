/**
 * Portfolio rebalance execution.
 *
 * Applies an accepted `portfolio_update` (the agent's review proposal, confirmed by
 * the user) to the live book. This is the only path that turns a review into real
 * orders. Nothing here runs autonomously — the user confirms the whole block first.
 *
 * Action vocabulary (see portfolio_system_prompt.md "Portfolio Edit Output"). A holding is a
 * `portfolio_item` entity, so the actions are `_item`:
 *   update_item  — patch a holding's fields in place (no broker touch)
 *   remove_item  — delete a NON-live holding doc (pending/waiting only)
 *   exit_item    — fully close a LIVE position across all its accounts
 *   trim_item    — partially close a LIVE position (reduceFraction of current size)
 *   add_item     — open a new holding: sized here, then handed to the order-confirm dialog
 *   add_to_item  — scale INTO a LIVE position (addFraction of current size)
 *   (swap = exit/trim + add in the same changes array)
 *
 * Per-leg sizing: every close/trim is computed per `brokerOrders[]` entry (account +
 * positionId), never on aggregate. Trim/exit only work on brokers whose
 * capabilities().closePosition is true (cTrader today; IBKR is not).
 *
 * After the moves: snapshot conviction (trajectory point), persist a thesis change if
 * the proposal carried one (reason 'accepted-rebalance'), and advance the review clock.
 */

import { getDb }                    from '../../providers/mongodb.provider.js'
import { PAST_ENTRY, LIVE_POSITION, TERMINAL } from '../../services/entity/vocabulary.js'
import { logger }                   from '../../services/logger.service.js'
import { ideaService }              from '../trade-ideas/tradeIdeas.service.js'
import { brokerService }            from '../broker/broker.service.js'
import { portfolioChatService }     from './portfolioChat.service.js'
import { invalidatePortfolioState, computePortfolioState, listPortfolioItems } from '../../services/portfolioState.service.js'
import { getNumericQuote }          from '../../providers/yahoofinance.provider.js'
import { notifyManualExit, notifyManualEntry, exitLegFromIdea, entryLegFromIdea } from '../../services/manualNotify.service.js'
import { ENTITIES }               from '../../services/entity/entityCollection.js'
import { makeEntityRepo }         from '../../services/entity/entityRepo.service.js'
import { orderSymbol }            from '../../services/exitOrders.util.js'
import { routeExits }             from '../../services/protectionPlan.service.js'
import { armExitsInPosition }     from '../trade-ideas/exitOrders.service.js'
import { deferIfClosed }          from '../../services/pendingAction/executionGate.js'
import { isSelfExecuted }         from '../../services/venue.resolve.service.js'
import { notifyRebalanceApplied } from '../../services/rebalanceNotify.service.js'
import { industriesFor, isSingleIndustry, INDUSTRY_CAP, HYPE_FACTOR, SINGLE_INDUSTRY_MIN } from '../../services/industryLimits.service.js'

const LOG        = '[portfolio:rebalance]'
const COLLECTION = ENTITIES

// PAST ENTRY, not "live" — it was called LIVE, and a `hit` holding is not live: the order is placed
// or awaiting the user's confirm, and nothing is held yet. The distinction is what the two readers
// below actually need, and naming it wrong is what made remove_item send a `hit` holding to a verb
// that also refuses it (see _applyOne).
const PAST_ENTRY_SET = new Set(PAST_ENTRY)
const LIVE_SET       = new Set(LIVE_POSITION)

// The entity facade, built over the db THIS CALL was handed rather than the module singleton — every
// function here takes its `db` (the queue replays them with one, and the tests hand them a fake), so
// a repo that reached for getDb() would send half of one trim to a different database. Same shape
// the desks use. Book-SCOPED reads go through listPortfolioItems instead: that is the one query that
// reads a book’s holdings and the one place ownership is enforced on them.
const _repo = (db) => makeEntityRepo({ coll: async () => db.collection(COLLECTION) })

/**
 * The hours gate, in the shape this file needs it.
 *
 * Every change below that reaches a broker asks this FIRST. A closed market no longer means "fire
 * anyway and let the paper venue fill it at yesterday's close" — the action is queued and the user
 * executes it from the list at the open (docs/architecture/off-hours-queue.md).
 *
 * `label` is stamped here rather than at the open because THIS is the only moment that knows the
 * item came from a review of this book. Manual books never reach it: they place no orders at all,
 * so their Fill card is an instruction rather than an execution and hours don't gate it.
 */
async function _gate(item, action) {
    return deferIfClosed({
        userId:     item.userId,
        asset:      item.asset,
        assetClass: item.asset_class ?? null,
        direction:  item.direction ?? null,
        origin: {
            kind:     'portfolio_item',
            entityId: item.id,
            ref:      item.portfolioId ?? null,
            label:    `${item.portfolioName || 'Portfolio'} review`,
        },
        action,
    })
}

/** The shared answer a change gives when the gate parked it — accepted, not executed, not failed. */
const _deferred = (gate, extra = {}) => ({
    ok: gate.ok !== false, deferred: true, queuedId: gate.id ?? null,
    nextOpenMs: gate.nextOpenMs ?? null,
    ...(gate.ok === false ? { reason: gate.reason ?? 'queue_failed' } : {}),
    ...extra,
})

/**
 * The asset a change names, when the change itself knows it. Only an add carries one (its holding
 * does not exist yet); every other verb points at an itemId, and `_nameResults` resolves those.
 */
const _specAsset = change => change.item?.asset ?? null

/**
 * Every result NAMED — `asset` from the change itself (a new holding), else from its holding's doc (`docs` =
 * `[{ id, asset }]`). applyRebalance returns them named, so every caller (the receipt card, a tranche's record, the
 * toast) reads the same names; they used to be resolved inside the receipt alone, and a caller reading `results`
 * got `asset: null` for every verb but add_item. Pure.
 */
export function _nameResults(results, docs = []) {
    const assetById = new Map((docs ?? []).map(d => [d.id, d.asset]))
    return results.map(r => ({ ...r, asset: r.asset ?? assetById.get(r.itemId) ?? null }))
}

/** The holdings' names for a batch of results, one read. Best-effort: a failed read leaves them as they were. */
async function _withNames(results) {
    const ids = [...new Set(results.filter(r => !r.asset).map(r => r.itemId).filter(Boolean))]
    if (!ids.length) return results
    try {
        const docs = await _repo(await getDb()).listByIds(ids, { id: 1, asset: 1 })
        return _nameResults(results, docs)
    } catch (err) {
        logger.warn(LOG, 'results could not be named', err.message)
        return results
    }
}

/**
 * The book's display name, off any one of its holdings — a portfolio is not a document, so its name
 * lives on the rows carrying its id. Both cards this file posts need it, and they were reading it
 * separately: one read per request now, taken once and handed down.
 */
async function _portfolioName(db, portfolioId, userId) {
    // A findOne rather than listPortfolioItems: the name is on every row, so reading the whole book
    // to take the first one's would be a page of documents for one string.
    const sib = await db.collection(COLLECTION).findOne({ portfolioId, userId }, { projection: { portfolioName: 1 } })
    return sib?.portfolioName ?? null
}

/**
 * Post the review receipt — the record the user goes looking for when the toast is gone.
 *
 * Resolves the missing asset names in ONE read: a change identifies its holding by id, and a card
 * that says "trimmed a holding" is barely better than no card. An add already carried its asset
 * down from the spec; an add that SUCCEEDED also has a brand-new itemId, so both are looked up.
 *
 * Best-effort throughout. The moves are already done and the review is already closed — a receipt
 * that cannot be built must not turn a completed rebalance into a failed one.
 */
async function _postReceipt(portfolioId, userId, results, portfolioName) {
    try {
        await notifyRebalanceApplied(userId, {
            portfolioId,
            // Resolved by the caller when a manual card already needed it; otherwise read here.
            portfolioName: portfolioName !== undefined ? portfolioName : await _portfolioName(await getDb(), portfolioId, userId),
            results,   // already named (applyRebalance → _withNames)
        })
    } catch (err) {
        logger.warn(LOG, 'receipt card could not be built', err.message)
    }
}

/**
 * `closeReview` (default true — the review card's Accept): the moves close the review — a conviction point, the
 * clock advanced. False for changes accepted OUTSIDE a review (an edit of the book from the session): the moves and
 * the receipt are the same, but a review that is due stays due (Roy 2026-10-17, phase 8a bug hunt #3).
 */
export async function applyRebalance(portfolioId, userId, update, { closeReview = true } = {}) {
    if (!portfolioId) return { ok: false, reason: 'missing_portfolioId' }
    if (!update || !Array.isArray(update.changes) || update.changes.length === 0) {
        return { ok: false, reason: 'no_changes' }
    }

    // Sizing base for any NEW holding, measured ONCE up front. A review that exits or trims in the
    // same block must not shrink the base its own adds are sized against — and a leg closed a
    // moment ago still shows in the broker's position list, so reading it per-change would make the
    // size depend on change order and fill latency. Skipped entirely when nothing is being added.
    const adds = update.changes.some(c => c.action === 'add_item' || c.action === 'add_to_item')
    const bookValue = adds ? await _bookValue(portfolioId, userId) : null
    // The mandate, for the single-industry exception to the house's cap (step 7) — read once, for every add.
    const mandate = adds ? await portfolioChatService.getMandate(portfolioId, userId).catch(() => null) : null

    let results = []
    const manualExitLegs  = []   // manual close/trim legs → one exit Fill card
    const manualEntryLegs = []   // manual add (scale-in) + new-holding legs → one entry Fill card
    for (const change of update.changes) {
        try {
            const r = await _applyOne(portfolioId, userId, change, bookValue, { mandate })
            if (r?.manualExitLeg)  manualExitLegs.push(r.manualExitLeg)
            if (r?.manualEntryLeg) manualEntryLegs.push(r.manualEntryLeg)
            // `asset` rides along so every reader can NAME what moved. An add carries it on the spec
            // (the holding does not exist yet); everything else is resolved from the docs right after
            // the loop in one read (_withNames) rather than a lookup per change.
            results.push({ action: change.action, itemId: change.itemId ?? null, asset: _specAsset(change), ...r })
        } catch (err) {
            logger.error(LOG, `change failed (${change.action})`, err.message)
            results.push({ action: change.action, itemId: change.itemId ?? null, asset: _specAsset(change), ok: false, error: err.message })
        }
    }
    results = await _withNames(results)

    // Manual mode: the user reports real fills, so close/trim legs post ONE N-leg exit Fill card and
    // entry legs (a scale-in or a brand-new holding) post ONE entry Fill card (the confirm endpoints
    // apply each as its price is submitted) instead of placing broker orders. See docs/architecture/virtual-venue.md, "Manual — the user is the venue".
    let manualExitPosted = false, manualEntryPosted = false
    // undefined = not looked up. The receipt below re-uses it when the manual branch already paid
    // for the read, and does its own when it didn't.
    let portfolioName
    if (manualExitLegs.length || manualEntryLegs.length) {
        portfolioName = await _portfolioName(await getDb(), portfolioId, userId)
        if (manualExitLegs.length) {
            await notifyManualExit(userId, { portfolioId, portfolioName, reason: 'rebalance', legs: manualExitLegs })
            manualExitPosted = true
        }
        if (manualEntryLegs.length) {
            await notifyManualEntry(userId, { portfolioId, portfolioName, legs: manualEntryLegs })
            manualEntryPosted = true
        }
    }

    // THREE outcomes, not two. A change that the market couldn't take is neither applied nor
    // failed — it is queued, and saying so is the difference between "Changes applied" over a
    // no-op and "3 changes queued for the open".
    // `deferred && ok:false` is a change whose QUEUE WRITE failed — the market was shut and the row
    // was lost, so the decision is gone. That is a failure, not a queued item, and must not be
    // counted in both buckets (which would let a review complete on nothing but lost rows).
    const deferred = results.filter(r => r?.deferred && r?.ok !== false)
    const failed   = results.filter(r => !r?.ok)
    const applied  = results.filter(r => r?.ok && !r?.deferred)

    // Nothing landed and nothing queued → the review was NOT carried out. Refuse, so the caller
    // keeps the proposal for a retry (the FE already does exactly that on a falsy result) and the
    // clock does not advance over work that never happened.
    if (!applied.length && !deferred.length) {
        logger.warn(LOG, 'rebalance applied NOTHING', { portfolioId, reasons: failed.map(f => f.reason ?? f.error ?? '?') })
        return { ok: false, reason: 'nothing_applied', results, failed }
    }

    // Trajectory point, then deliberate thesis update (if any), then advance the clock — the point and the clock
    // only when these moves close a review.
    if (closeReview) await snapshotConvictions(portfolioId, userId)
    if (update.thesis && typeof update.thesis === 'object') {
        await portfolioChatService.setThesis(portfolioId, userId, update.thesis, 'accepted-rebalance')
    }
    // The review itself IS done even when every change is queued — the decisions were taken, and
    // the queue owns their execution from here. Only a total failure (above) leaves it open.
    const rev = closeReview ? await portfolioChatService.completeReview(portfolioId, userId) : null
    invalidatePortfolioState(portfolioId, userId)

    logger.info(LOG, 'rebalance applied', {
        portfolioId, applied: applied.length, deferred: deferred.length, failed: failed.length,
        manualExitPosted, manualEntryPosted,
    })

    // The receipt. Posted LAST, after every write and after the clock: a card is an alert about a
    // state change, never part of it, so nothing above may depend on it — and `postCard` cannot
    // throw back into this function even if delivery fails.
    await _postReceipt(portfolioId, userId, results, portfolioName)
    return {
        ok: true, results, manualExitPosted, manualEntryPosted,
        nextReviewAt: rev?.nextReviewAt ?? null,
        // The counts the UI speaks from; `deferredItems` carries enough to name them in the toast.
        applied:  applied.length,
        failed:   failed.map(f => ({ action: f.action, itemId: f.itemId, reason: f.reason ?? f.error ?? 'failed' })),
        deferredItems: deferred.map(d => ({ action: d.action, itemId: d.itemId, queuedId: d.queuedId ?? null })),
        nextOpenMs: deferred.find(d => d.nextOpenMs != null)?.nextOpenMs ?? null,
    }
}

// The `_idea` verbs and the `ideaId`/`idea` field names were accepted here as aliases through the
// portfolio_item rename, so an in-flight review block could not break on it. Removed 2026-08-19
// after checking the data rather than assuming: a raw scan of all 508 documents across
// chat_messages, threads, portfolio_chats, pending_actions, entities, ideas and objectives found
// ZERO carrying a legacy verb or field, and portfolio_system_prompt.md teaches only `_item` (14
// uses, none of the old spelling). Nothing produces them and nothing stored holds one.
async function _applyOne(portfolioId, userId, change, bookValue = null, ctx = {}) {
    const db     = await getDb()
    const action = change.action
    const itemId = change.itemId
    const spec   = change.item
    switch (action) {
        case 'update_item':
            return ideaService.updateIdea(itemId, change.patch ?? {}, userId)

        case 'remove_item': {
            const item = await _repo(db).getById(itemId)
            // TWO refusals, not one. Both are past entry and neither may be deleted out from under a
            // broker, but they need different answers: a LIVE holding is closed with exit_item, while
            // a `hit` one has an order placed or awaiting confirm and nothing held — exit_item would
            // refuse it too, with `no_position`, so naming that verb was a dead end. Cancel the order
            // (or let it fill) and the holding becomes removable or exitable on its own.
            if (item && LIVE_SET.has(item.status))      return { ok: false, reason: 'live_use_exit_item' }
            if (item && PAST_ENTRY_SET.has(item.status)) return { ok: false, reason: 'order_pending_cancel_first' }
            return ideaService.deleteIdea(itemId, userId)
        }

        case 'exit_item':
            return _exitItem(db, itemId, userId, change.reason ?? 'rebalance')

        case 'trim_item':
            return _trimItem(db, itemId, userId, change)

        case 'add_item':
            return _addItem(db, portfolioId, userId, spec, bookValue, { mandate: ctx.mandate ?? null })

        case 'add_to_item':
            return _addToItem(db, itemId, userId, change, undefined, undefined, { bookValue, mandate: ctx.mandate ?? null })

        default:
            return { ok: false, reason: 'unknown_action' }
    }
}

/**
 * THE PREAMBLE EVERY POSITION-MOVING VERB OPENS WITH.
 *
 * Exit, trim and scale-in each begin by asking the same four questions in the same order — does the
 * holding exist, is it this user's, (for a scale-in) is it actually on, and does it have legs at a
 * broker to move. Three copies of that is three chances for one of them to drift, and the answers
 * are the shared refusal vocabulary, so the copies had to agree anyway.
 *
 * What stays with each caller is what it does NEXT — the manual branch, the hours gate, the per-leg
 * arithmetic. This only decides whether there is anything to act on.
 *
 * @returns {Promise<{item, legs}|{refusal}>}  `refusal` is the caller's own return value
 */
async function _positionedItem(db, itemId, userId, { requirePastEntry = false } = {}) {
    const item = await _repo(db).getById(itemId)
    if (!item) return { refusal: { ok: false, reason: 'not_found' } }
    if (item.userId && item.userId !== userId) return { refusal: { ok: false, reason: 'forbidden' } }
    // Only the scale-in asks: growing a holding that is not on is add_item's job, not this one's.
    // PAST ENTRY, deliberately, not live. A pre-entry or closed holding is `not_live` — "use
    // add_item" — while a `hit` one falls through to the legs check below and refuses with the more
    // precise `no_position`: the order is placed, there is simply nothing yet to grow.
    if (requirePastEntry && !PAST_ENTRY_SET.has(item.status)) return { refusal: { ok: false, reason: 'not_live' } }

    const legs = (item.brokerOrders ?? []).filter(b => b.positionId != null)
    if (legs.length === 0) return { refusal: { ok: false, reason: 'no_position' } }
    return { item, legs }
}

/** Is any of these legs at a venue the user executes themselves (a manual book)? */
const _manualLeg = legs => legs.find(l => isSelfExecuted(l.broker)) ?? null

// Fully close every live leg of a holding. The execution reconciler finalizes the
// idea to 'closed' as the broker reports the closes.
// Exported since 2026-08-07: the queue replays a released exit through the SAME function that
// first tried it, so an off-hours decision executes on exactly the path it would have taken had
// the market been open — not a second implementation that can drift from this one.
export async function _exitItem(db, itemId, userId, reason, gate = _gate) {
    const { item, legs, refusal } = await _positionedItem(db, itemId, userId)
    if (refusal) return refusal

    // Manual: can't place a broker close — hand the exit leg back so applyRebalance posts
    // ONE Fill card; the user confirms the real exit price (confirmManualExit finalizes it).
    if (_manualLeg(legs)) {
        await _repo(db).patch(itemId, { pendingCloseReason: reason })
        return { ok: true, manual: true, manualExitLeg: exitLegFromIdea(item) }
    }

    // Hours gate AFTER the manual branch (nothing is placed there) and BEFORE the first close.
    const g = await gate(item, { type: 'exit', reason })
    if (g.deferred) return _deferred(g)

    let closed = 0, skipped = 0
    for (const leg of legs) {
        if (!brokerService.capabilities(leg.broker)?.closePosition) { skipped++; continue }
        await brokerService.closePosition(leg.broker, userId, leg.accountId, leg.positionId)
        closed++
    }
    await _repo(db).patch(itemId, { pendingCloseReason: reason })
    // Same unnamed-refusal shape as the scale-in below: every leg sits at a broker that cannot close
    // a position programmatically (IBKR today), so nothing was closed and the user must be told WHY
    // rather than handed a bare "couldn't be applied".
    if (!closed && skipped) return { ok: false, reason: 'broker_cannot_close', legsSkipped: skipped }
    return { ok: closed > 0, legsClosed: closed, legsSkipped: skipped }
}

// Partially close a holding: close `reduceFraction` of each leg's volume. Records the
// new intended weight (targetAllocationRatio) but leaves quantity to the broker truth
// (the reconciler reconciles the reduce). targetAllocationRatio is advisory only.
// `broker` is injectable for the same reason `_addToItem`'s is: without it a test can only assert
// that the trim REFUSED, never what a successful one records. Appended rather than slotted in
// beside the others so every existing caller (and the queue's replay) keeps its argument positions.
export async function _trimItem(db, itemId, userId, change, gate = _gate, broker = brokerService) {
    // The fraction is the CALLER'S OWN input and pure to check, so it is checked before the read —
    // the same reasoning originRegistry gives for its verb check: answering "that is not a fraction"
    // should not open a database connection.
    const f = Number(change.reduceFraction)
    if (!(f > 0 && f < 1)) return { ok: false, reason: 'bad_reduceFraction' }

    const { item, legs, refusal } = await _positionedItem(db, itemId, userId)
    if (refusal) return refusal

    // Manual: no broker to hit — hand the trim back as a PARTIAL exit leg so applyRebalance posts a
    // Fill card. confirmManualExit reduces the position (not full close) using the reported size, or the
    // pendingTrimQty stamped here if the FE doesn't forward a quantity. Stamp both so the confirm is
    // robust. (A manual holding is a single manual leg.)
    const manualLeg = _manualLeg(legs)
    if (manualLeg) {
        const openQty = manualLeg.quantity ?? item.quantity ?? 0
        const trimQty = Math.floor(openQty * f)
        if (trimQty <= 0) return { ok: false, reason: 'trim_too_small' }
        await _repo(db).patch(itemId, { pendingCloseReason: 'trim', pendingTrimQty: trimQty })
        return { ok: true, manual: true, manualExitLeg: {
            ideaId:       item.id,
            asset:        item.asset,
            direction:    item.direction,
            positionId:   manualLeg.positionId,
            quantity:     trimQty,
            partial:      true,
            remainingQty: openQty - trimQty,
        } }
    }

    const g = await gate(item, { type: 'trim', reduceFraction: f, targetAllocationRatio: change.targetAllocationRatio ?? null })
    if (g.deferred) return _deferred(g)

    let trimmed = 0, skipped = 0
    for (const leg of legs) {
        if (!broker.capabilities(leg.broker)?.closePosition) { skipped++; continue }
        const qty = Math.floor((leg.quantity ?? 0) * f)
        if (qty <= 0) { skipped++; continue }
        await broker.closePosition(leg.broker, userId, leg.accountId, leg.positionId, { quantity: qty })
        // Write the reduction down. Without this the leg keeps its pre-trim size forever: a review
        // trim places no tracked exit order, and that is exactly the case the reconciler says it
        // cannot size — so the number every later fraction is measured against reached NEITHER
        // writer. A holding recorded as 126 while 63 was held made the next "trim half" close it all.
        //
        // COMPARE-AND-SET on the size we just sized off (`ifQuantity`). The paper venue emits its
        // reduce synchronously inside closePosition, so the reconciler may already have stamped this
        // leg from the broker's own volume — which is the authoritative answer, and a plain write
        // here would overwrite it with our arithmetic. Guarding on the old value means the late
        // writer simply matches nothing. The write itself is entityRepo's, shared with the
        // reconciler; only the decision to yield is ours.
        const before = Number(leg.quantity) || 0
        const wrote  = await _repo(db).setLegQuantity(itemId, {
            accountId:  leg.accountId,
            positionId: leg.positionId,
            quantity:   Math.max(0, before - qty),
            ifQuantity: before,
        })
        // Declining is the NORMAL outcome of losing the race, not a failure — so this is info, not a
        // warning. It is logged at all because the guard makes the write silent either way, and a
        // resize that never lands is the shape of the bug it was added to prevent: worth being able
        // to tell "the reconciler got there first" from "nothing matched".
        if (!wrote) logger.info(LOG, 'leg resize declined — already written by the reconciler', { itemId, positionId: leg.positionId, sizedOff: before })
        trimmed++
    }
    if (trimmed) await _syncItemQuantity(db, itemId)

    if (change.targetAllocationRatio != null && Number.isFinite(Number(change.targetAllocationRatio))) {
        await _repo(db).patch(itemId, { allocationRatio: Number(change.targetAllocationRatio) })
    }
    // Every leg rounded to nothing is a REFUSAL, not a quiet success. `floor(qty * fraction)` is 0
    // for any fraction under 1/qty — a 12% trim of an 8-share leg — and reporting ok:false with no
    // reason is what let a whole review land as "Changes applied" having done nothing at all.
    if (!trimmed && skipped) return { ok: false, reason: 'trim_too_small', legsSkipped: skipped }
    return { ok: trimmed > 0, legsTrimmed: trimmed, legsSkipped: skipped }
}

/**
 * Open a NEW holding in the portfolio, and put it in front of the user as an order.
 *
 * A review's add is a decision to enter NOW: the book being reviewed is already live, so a plain
 * 'waiting' doc would sit there until somebody separately re-activated the whole book — the
 * accepted recommendation would silently never trade. So the new holding enters through the SAME
 * path a "go in at market" idea takes (saveIdea's `immediate` → _attachImmediatePlan): status
 * 'hit' + `pendingOrder.plan` from buildOrderPlanForIdea + orderState 'awaiting_confirm', which is
 * exactly what surfaces the OrderConfirmDialog. Nothing is placed here — the user confirms, and
 * POST /api/trade-ideas/:id/orders → placeOrdersForIdea does the placing (and with it the exit
 * routing, reconciler linkage and double-place guard we'd lose by calling placeOrder directly).
 * Market closed → the plan parks as 'awaiting_market' and the market-open sweep
 * (monitoring/marketOpen.monitor.js) surfaces it at the open.
 *
 * Sizing: Atlas emits a WEIGHT, never a share count (the same contract construction has, where
 * _sizePlan does the arithmetic) — so the quantity is computed here from the book's live value.
 * An explicit `spec.quantity` still wins.
 *
 * Manual (broker-less) books have nothing to plan against: mirror activateManualPortfolio — mark
 * the leg awaiting the user's reported fill and hand it back so applyRebalance posts ONE entry
 * Fill card for the whole accepted block.
 *
 * `deps` is injectable for tests. Exported for the same reason.
 */
export async function _addItem(db, portfolioId, userId, spec, bookValue = null, deps = {}) {
    const {
        saveItem   = ideaService.saveIdea,
        updateItem = ideaService.updateIdea,
        quote      = getNumericQuote,
        industries = industriesFor,
        mandate    = null,
    } = deps

    if (!spec?.asset) return { ok: false, reason: 'no_asset' }

    // Inherit the book's identity + execution binding. Read the whole sibling set rather than one
    // doc: `broker` is what tells us this is a manual book, and one arbitrary sibling could be the
    // wrong partition of a forked (multi-broker) book.
    const siblings = await listPortfolioItems(portfolioId, userId, {
        db, projection: { asset: 1, direction: 1, status: 1, portfolioName: 1, accounts: 1, mainAccountId: 1, broker: 1, quantity: 1 },
    })
    const base     = siblings[0] ?? null
    const isManual = siblings.some(s => isSelfExecuted(s.broker))

    // add_item on a name the book already holds would open a SECOND position in it — which now
    // means a real duplicate order, not just a stray doc. add_to_item is how you grow a holding.
    // Matched on direction too, so a deliberate opposite-side leg isn't blocked.
    if (siblings.some(s => _sameHolding(s, spec))) return { ok: false, reason: 'already_held_use_add_to_item' }

    // The house's industry limits (step 7, services/industryLimits.service.js) — the same three as construction.
    const limits = await _industryLimitsForAdd(spec, siblings, bookValue, { quote, industries, mandate })
    if (!limits.ok) return limits
    const quantity = limits.quantity !== undefined ? limits.quantity : await _sizeNewItem(limits.spec, bookValue, quote)

    const res = await saveItem({
        // The braked weight is what is stored: the next review reads it as the target, and the original would read as
        // drift and buy the brake back (code review 2026-10-11). The user's OK is not part of the holding.
        ...Object.fromEntries(Object.entries(limits.spec).filter(([k]) => k !== 'avoid_ok')),
        ...(quantity != null ? { quantity } : {}),
        // A manual book can't carry a broker order plan — it goes through the Fill card below.
        // Set explicitly either way: a spec that carried its own `immediate` must never decide this.
        immediate: !isManual,
        portfolioId,
        portfolioName: base?.portfolioName ?? spec.portfolioName ?? null,
        accounts:      Array.isArray(base?.accounts) ? base.accounts : [],
        mainAccountId: base?.mainAccountId ?? null,
    }, userId)
    if (!res?.ok) return { ok: false, reason: 'save_failed' }

    const items  = (Array.isArray(res.ideas) && res.ideas.length) ? res.ideas : [res.idea].filter(Boolean)
    const itemId = res.idea?.id ?? null
    if (!items.length) return { ok: false, reason: 'save_failed' }

    if (isManual) {
        // A manual book is a single manual partition, so there is exactly one leg to report.
        const item = items[0]
        await _repo(db).patch(item.id, { status: 'hit', entryTriggeredAt: Date.now(), orderState: 'awaiting_manual_fill' })
        logger.info(LOG, 'new holding awaiting manual fill', { itemId: item.id, asset: item.asset, quantity: item.quantity ?? null })
        return { ok: true, itemId: item.id, manual: true, unsized: quantity == null && item.quantity == null, manualEntryLeg: entryLegFromIdea(item) }
    }

    // saveIdea already built the plan when the add is a straight market entry. If the spec carried
    // gating entry conditions, resolveImmediate refused the immediate path and saved it 'waiting'
    // instead — ARM it, so a conditional add is monitored from now rather than parked until the
    // book is re-activated. Either way the user still confirms before anything is placed — the
    // OrderConfirmDialog now.
    //
    // The conditional path has a sender again as of 2026-08-18: monitoring/entry.monitor.js, the
    // kind-blind entry loop. Between the deletion of the `idea` monitor that morning and that loop
    // the same afternoon, arming to 'looking' PARKED the add rather than monitoring it — this line
    // promised a card nothing could send. It is a holding, so the loop selects it: kind-blind means
    // `portfolio_item` too, and only `setup` is left to Talos.
    const parked = items.filter(i => i.status === 'waiting')
    for (const i of parked) await updateItem(i.id, { status: 'looking' }, userId)

    const awaitingConfirm = items.some(i => i.orderState === 'awaiting_confirm')
    // A NEW holding takes its own deferral route: saveIdea's immediate plan parks at
    // orderState 'awaiting_market' when the venue is shut, and the market-open sweep surfaces it.
    // Different mechanism from the queue above (phase 2 merges them), but the SAME thing happened
    // as far as the user is concerned — so it reports as deferred rather than as applied. Calling
    // a parked order "applied" is the exact lie this pass exists to remove.
    const awaitingMarket = items.some(i => i.orderState === 'awaiting_market')
    logger.info(LOG, `new holding ${awaitingMarket ? 'parked for the open' : 'opened for confirmation'}`, {
        itemId, asset: items[0].asset, quantity: items[0].quantity ?? null,
        legs: items.length, armed: parked.length, awaitingConfirm, awaitingMarket,
    })
    return {
        ok: true,
        itemId,
        ...(items.length > 1 ? { itemIds: items.map(i => i.id) } : {}),
        ...(awaitingMarket ? { deferred: true, queuedId: null } : {}),
        armed:          parked.length > 0,
        awaitingConfirm,
        orderState:     items[0].orderState ?? null,
        // No resolvable accounts → buildOrderPlan returns [] and there is nothing to confirm. The
        // holding is recorded, but say so rather than implying an order is waiting.
        planned:        items.some(i => i.pendingOrder?.plan?.length > 0),
        unsized:        quantity == null && items[0].quantity == null,
    }
}

// Is this existing holding the same exposure the spec wants to open? A closed holding doesn't
// count — re-entering a name the book has been out of is a legitimate add.
function _sameHolding(held, spec) {
    if (!held?.asset || held.status === 'closed') return false
    const dir = d => String(d ?? 'long').toLowerCase()
    return String(held.asset).toUpperCase() === String(spec.asset).toUpperCase()
        && dir(held.direction) === dir(spec.direction)
}

/**
 * Re-derive a holding's own `quantity` from its legs, after a trim or a scale-in changed them.
 *
 * `quantity` is the holding's size in IDEA UNITS — the number a single account carries — not the sum
 * across a multi-account book (saveIdea stamps the same figure on each account's leg). So it is read
 * off the MAIN account, summing that account's legs because a hedging scale-in can leave two.
 * Accounts other than the main one are left to their own leg quantities, which is where every
 * per-account calculation already reads from.
 *
 * Called from the two review paths that move real size. The reconciler deliberately does NOT do
 * this: it runs for every kind, and `quantity` on a setup is the desk's number, not
 * something a fill should quietly rewrite.
 */
async function _syncItemQuantity(db, itemId) {
    try {
        const item = await _repo(db).getById(itemId)
        const legs = (item?.brokerOrders ?? []).filter(b => b.positionId != null)
        if (!legs.length) return
        // No mainAccountId (a book saved before it existed) → the first linked leg's account speaks
        // for the holding, which is the same fallback _deriveWorkspace makes.
        const acct  = String(item.mainAccountId ?? legs[0].accountId)
        const mine  = legs.filter(l => String(l.accountId) === acct)
        const total = (mine.length ? mine : legs).reduce((s, l) => s + (Number(l.quantity) || 0), 0)
        if (!(total > 0)) return
        await _repo(db).patch(itemId, { quantity: total })
    } catch (err) {
        // Advisory: the legs are the load-bearing record, and this is the holding's display size.
        logger.warn(LOG, `quantity resync failed for ${itemId}`, err.message)
    }
}

/**
 * The book's live market value — the capital base a new holding's weight is sized against.
 * Never throws: an unavailable book value just leaves the add unsized (recorded, not sized).
 */
async function _bookValue(portfolioId, userId) {
    try {
        const state = await computePortfolioState(portfolioId, userId)
        const value = Number(state?.totalNotional)
        return value > 0 ? value : null
    } catch (err) {
        logger.warn(LOG, 'book value unavailable — new holdings will be unsized', err.message)
        return null
    }
}

/** A sibling in a terminal status holds nothing — it does not count toward its industry's share. */
const _GONE = new Set(TERMINAL)

/**
 * The house's limits on ONE added name (pythia-assessment.md §10): AVOID refused unless the update carries the user's
 * OK (`avoid_ok: true` — Atlas sets it only after the user said yes); HYPE halves its weight; and the one-third
 * sub-industry CAP counts what the book already holds there at live prices. An explicit quantity is the user's own
 * size: braking it would override them, so it is only capped. → `{ ok:true, spec, quantity? }` — `quantity` set when
 * the cap had to cut it — or `{ ok:false, reason, detail }`. Exported for tests.
 */
export async function _industryLimitsForAdd(spec, siblings, bookValue, { quote, industries, mandate = null }) {
    const asset = String(spec.asset).toUpperCase()
    const held = siblings.filter(s => !_GONE.has(s.status))
    const views = await industries([asset, ...held.map(s => s.asset)])
    const mine = views[asset]
    if (!mine?.code) return { ok: true, spec }
    if (mine.assessment?.verdict === 'avoid' && spec.avoid_ok !== true) {
        const industry = mine.name ?? mine.code
        // `avoid` rides on the refusal so the card can ask and retry — a verdict that turned after the proposal was
        // never marked, and the add could otherwise be refused forever (code review 2026-10-11).
        return { ok: false, reason: 'avoid_industry', detail: `The industry strategist rates ${industry} AVOID — add ${asset} only with the user's explicit OK`, avoid: [{ asset, industry }] }
    }
    const explicit = Number(spec.quantity) > 0
    const sized = !explicit && mine.assessment?.hype && Number(spec.allocationRatio) > 0
        ? { ...spec, allocationRatio: Number(spec.allocationRatio) * HYPE_FACTOR } : spec
    if (!(bookValue > 0)) return { ok: true, spec: sized }
    const price = Number((await quote(asset).catch(() => null))?.price)
    if (!(price > 0)) return { ok: true, spec: sized }
    const already = await _heldIn(mine.code, held, views, quote)
    // A single-industry mandate lifts the cap only for a book that IS one industry (industryLimits.capFor's rule).
    if (isSingleIndustry(mandate) && already >= SINGLE_INDUSTRY_MIN * bookValue) return { ok: true, spec: sized }
    const room = INDUSTRY_CAP * bookValue - already
    const want = explicit ? Math.floor(Number(spec.quantity)) : Math.floor(bookValue * Number(sized.allocationRatio || 0) / price)
    if (room < price) return { ok: false, reason: 'industry_cap', detail: `${mine.name ?? mine.code} already holds a third of the book` }
    if (want * price > room) return { ok: true, spec: sized, quantity: Math.floor(room / price) }
    return { ok: true, spec: sized }
}

/** What the book holds in one sub-industry, at live prices. */
async function _heldIn(code, held, views, quote) {
    let v = 0
    for (const s of held) {
        if (views[String(s.asset).toUpperCase()]?.code !== code || !(Number(s.quantity) > 0)) continue
        const p = Number((await quote(s.asset).catch(() => null))?.price)
        if (p > 0) v += Number(s.quantity) * p
    }
    return v
}

/**
 * The house's limits on SCALING INTO a holding (code review 2026-10-11: add_to_item grew a holding past the cap, or
 * into an industry turned AVOID, unchecked). AVOID needs the user's OK (`change.avoid_ok`); HYPE halves the add; the
 * cap counts the whole sub-industry, this holding included. → `{ ok:true, addFraction }` (possibly cut) or a refusal.
 * Exported for tests.
 */
export async function _industryLimitsForScaleIn(item, legs, change, { bookValue, siblings, quote, industries, mandate = null }) {
    const f = Number(change.addFraction)
    const asset = String(item.asset ?? '').toUpperCase()
    const held = (siblings ?? []).filter(s => !_GONE.has(s.status))
    const views = await industries([asset, ...held.map(s => s.asset)])
    const mine = views[asset]
    if (!mine?.code) return { ok: true, addFraction: f }
    if (mine.assessment?.verdict === 'avoid' && change.avoid_ok !== true) {
        const industry = mine.name ?? mine.code
        return { ok: false, reason: 'avoid_industry', detail: `The industry strategist rates ${industry} AVOID — add to ${asset} only with the user's explicit OK`, avoid: [{ asset, industry }] }
    }
    let frac = mine.assessment?.hype ? f * HYPE_FACTOR : f
    if (!(bookValue > 0)) return { ok: true, addFraction: frac }
    const price = Number((await quote(asset).catch(() => null))?.price)
    const qty = (legs ?? []).reduce((s, l) => s + (Number(l.quantity) || 0), 0) || Number(item.quantity) || 0
    if (!(price > 0) || !(qty > 0)) return { ok: true, addFraction: frac }
    const already = await _heldIn(mine.code, held, views, quote)
    if (isSingleIndustry(mandate) && already >= SINGLE_INDUSTRY_MIN * bookValue) return { ok: true, addFraction: frac }
    const room = INDUSTRY_CAP * bookValue - already
    const maxF = room / (qty * price)
    if (maxF <= 1e-9) return { ok: false, reason: 'industry_cap', detail: `${mine.name ?? mine.code} already holds a third of the book` }
    if (frac > maxF) frac = maxF
    return { ok: true, addFraction: frac }
}

/**
 * Share count for a new holding: floor(bookValue × allocationRatio / livePrice), the same
 * arithmetic construction does in portfolio.agent.service `_sizePlan` (there the base is the
 * plan's positionSize; at review time the only base that exists is what the book is worth now).
 * A sub-1 result rounds up to 1, as it does there. Returns null when it can't be computed —
 * the caller records the holding unsized rather than inventing a size.
 */
async function _sizeNewItem(spec, bookValue, quote) {
    const explicit = Number(spec.quantity)
    if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit)

    const ratio = Number(spec.allocationRatio)
    if (!(ratio > 0) || !(bookValue > 0)) return null

    let price = null
    try {
        price = Number((await quote(spec.asset))?.price)
    } catch (err) {
        logger.warn(LOG, `sizing: price fetch failed for ${spec.asset}`, err.message)
        return null
    }
    if (!(price > 0)) return null

    const raw = Math.floor((bookValue * ratio) / price)
    return raw > 0 ? raw : 1
}

/**
 * Re-place a holding's broker-resting exits at its size NOW, after an add grew it (a tranche, a scale-in). Through the
 * same two functions an in-position stop edit uses — routeExits sizes the levels off the holding's quantity, and
 * armExitsInPosition cancels the working orders and places them again per open position. A holding with nothing resting
 * at the broker is left alone (core holdings carry no stop; the monitor's exits read the holding whole). Best-effort:
 * the add has happened either way, and a failure is logged loudly. A sibling leg a hedging venue opened whose position
 * id is not back yet is armed by nobody here — said in the log. `route`/`arm` injectable for tests.
 */
export async function _rearmExitsAfterAdd(db, itemId, { route = routeExits, arm = armExitsInPosition } = {}) {
    try {
        const item = await _repo(db).getById(itemId)
        const native = (item?.nativeExit?.stop?.length ?? 0) + (item?.nativeExit?.tp?.length ?? 0)
        const resting = (item?.exitOrders ?? []).some(o => o.status === 'working')
        if (!item || (!native && !resting)) return { rearmed: false }
        const routed = await route(item)
        const { exitOrders } = await arm(item, routed)
        await _repo(db).patch(itemId, { exitOrders, nativeExit: { stop: routed.stop.nativeOrders, tp: routed.tp.nativeOrders } })
        const pending = (item.brokerOrders ?? []).filter(l => l.positionId == null && l.orderId != null)
        if (pending.length) logger.warn(LOG, 'exits re-placed, but a new leg has no position yet — it rests without its stop', { itemId, legs: pending.length })
        return { rearmed: true, exitOrders }
    } catch (err) {
        logger.error(LOG, `exits NOT re-placed after an add (item ${itemId}) — the stop covers the old size`, err.message)
        return { rearmed: false, error: err.message }
    }
}

/**
 * Scale INTO a live holding: a same-direction market order per leg, to increase exposure. A new name
 * uses add_item (a fresh holding); this grows one that is already on.
 *
 * The order carries `increasePositionId` — "grow THIS position" — and what comes back says how the
 * venue actually took it (see broker.interface):
 *
 *   • echoed the same positionId → the venue NETTED (paper, manual, a netting live broker). There is
 *     no new leg; the existing one is now bigger, and its recorded quantity is raised to match.
 *   • a NEW positionId → a hedging venue (cTrader/MT5) could not net, so it opened a sibling
 *     position. That becomes a second leg on the same holding, which trim/exit already iterate and
 *     computePortfolioState already sums.
 *
 * Branching on the returned id rather than the broker's name is what keeps both venues correct
 * without this file knowing which is which. What it must NOT do either way is leave the leg's
 * `quantity` at the pre-add size: that number is the base the NEXT fraction is measured against.
 *
 * A holding with exits resting at the broker (a tactical holding's stop) has them re-placed at the new size
 * (_rearmExitsAfterAdd). `broker` is injectable for tests. targetAllocationRatio is advisory.
 */
export async function _addToItem(db, itemId, userId, change, broker = brokerService, gate = _gate, limitsCtx = null) {
    // Checked before the read, for the same reason the trim's fraction is: it is the caller's own
    // input and answering it costs nothing.
    let f = Number(change.addFraction)
    if (!(f > 0)) return { ok: false, reason: 'bad_addFraction' }

    // Past entry only: a pre-entry or closed holding belongs to add_item, not to this verb.
    const { item, legs, refusal } = await _positionedItem(db, itemId, userId, { requirePastEntry: true })
    if (refusal) return refusal

    // The house's industry limits on a scale-in (step 7) — before either branch, manual or broker.
    if (limitsCtx) {
        const siblings = item.portfolioId ? await listPortfolioItems(item.portfolioId, userId, { db, projection: { asset: 1, status: 1, quantity: 1 } }).catch(() => []) : []
        const lim = await _industryLimitsForScaleIn(item, legs, change, {
            bookValue: limitsCtx.bookValue, siblings, mandate: limitsCtx.mandate,
            quote: limitsCtx.quote ?? getNumericQuote, industries: limitsCtx.industries ?? industriesFor,
        })
        if (!lim.ok) return lim
        f = lim.addFraction
    }

    // Manual: no broker to hit — hand the add back as an entry leg so applyRebalance posts a Fill card.
    // confirmManualAdd grows the live position using the reported size, or the pendingAddQty stamped
    // here. (Unlike trim, an add can't reuse the entry-confirm endpoint — the FE must route add legs to
    // /:id/manual-add; the stamp still records intent. A manual holding is a single manual leg.)
    const manualLeg = _manualLeg(legs)
    if (manualLeg) {
        const addQty = Math.floor((manualLeg.quantity ?? item.quantity ?? 0) * f)
        if (addQty <= 0) return { ok: false, reason: 'add_too_small' }
        await _repo(db).patch(itemId, { pendingAddQty: addQty })
        return { ok: true, manual: true, manualEntryLeg: {
            ideaId:    item.id,
            asset:     item.asset,
            direction: item.direction,
            quantity:  addQty,
            add:       true,
        } }
    }

    // The path that started all this: this used to place a market order with no idea whether the
    // market was open, and the paper venue filled it at the previous close without complaint.
    const g = await gate(item, { type: 'add_to', addFraction: f, targetAllocationRatio: change.targetAllocationRatio ?? null })
    if (g.deferred) return _deferred(g)

    const direction = item.direction === 'short' ? 'short' : 'long'
    const symbol    = orderSymbol(item)

    let added = 0, skipped = 0, failed = 0
    const newLegs = []   // hedging venue: a sibling position to track as its own leg
    const grown   = []   // netting venue: an existing leg whose size went up in place
    for (const leg of legs) {
        if (!broker.capabilities(leg.broker)?.trading) { skipped++; continue }
        const qty = Math.floor((leg.quantity ?? 0) * f)
        if (qty <= 0) { skipped++; continue }
        // Per-leg guard (mirrors placeOrdersForIdea): a failure on one account must NOT abandon a
        // sibling leg whose order already went in unlinked — each success is collected independently.
        try {
            const res = await broker.placeOrder(leg.broker, userId, leg.accountId, {
                symbol, direction, quantity: qty, type: 'market',
                // "Grow this one." A netting venue obliges and blends the average; a hedging one
                // ignores it and hands back a new position. Either answer is handled below.
                increasePositionId: leg.positionId,
            })
            const netted = res?.positionId != null && String(res.positionId) === String(leg.positionId)
            if (netted) {
                grown.push({ accountId: leg.accountId, positionId: leg.positionId, before: Number(leg.quantity) || 0, quantity: (Number(leg.quantity) || 0) + qty })
            } else {
                newLegs.push({
                    broker:     leg.broker,
                    accountId:  res?.accountId  ?? leg.accountId,
                    orderId:    res?.orderId    ?? null,
                    positionId: res?.positionId ?? null,
                    quantity:   qty,
                })
            }
            added++
        } catch (err) {
            logger.error(LOG, `add leg failed (${leg.broker}/${leg.accountId})`, err.message)
            failed++
        }
    }

    if (added) {
        // Link the new legs so the reconciler backfills their positionId on fill (matched by orderId),
        // and make sure we're listening for those fills.
        if (newLegs.length) {
            await _repo(db).update(itemId, { $push: { brokerOrders: { $each: newLegs } } })
            for (const l of newLegs) broker.startExecutionFeed?.(l.broker, userId, l.accountId)?.catch?.(() => {})
        }
        // A netted add created no leg — it made one bigger. Raise its recorded size, or every later
        // fraction is measured against a position that no longer exists at that size. Guarded on the
        // size we sized off (`ifQuantity`), like the trim's write and through the same shared one:
        // whoever wrote in between (a reconciler stamping the broker's own volume) knows better than
        // this arithmetic does.
        for (const leg of grown) {
            const wrote = await _repo(db).setLegQuantity(itemId, {
                accountId:  leg.accountId,
                positionId: leg.positionId,
                quantity:   leg.quantity,
                ifQuantity: leg.before,
            })
            if (!wrote) logger.info(LOG, 'leg resize declined — already written by the reconciler', { itemId, positionId: leg.positionId, sizedOff: leg.before })
        }
        await _syncItemQuantity(db, itemId)
        // A holding with exits resting at the broker (a tactical holding's stop, liveRisk R2) grew: they are re-placed at
        // the new size, or its later tranches would ride unprotected.
        await _rearmExitsAfterAdd(db, itemId)
        // Record the intended new weight (advisory) only when exposure actually changed.
        if (change.targetAllocationRatio != null && Number.isFinite(Number(change.targetAllocationRatio))) {
            await _repo(db).patch(itemId, { allocationRatio: Number(change.targetAllocationRatio) })
        }
    }
    // Same refusal as trim: a scale-in too small to round up to one share did not happen, and must
    // not read as though it did. This is the exact shape of the MU add that reported success.
    if (!added && skipped && !failed) return { ok: false, reason: 'add_too_small', legsSkipped: skipped }
    // Every leg was REJECTED by the venue. Without a `reason` this returned ok:false carrying only
    // `legsFailed`, and the toast's REASON_COPY had nothing to look up — so an EME scale-in the
    // paper venue refused for want of a price reached the user as a bare "1 change couldn't be
    // applied". The per-leg cause is already in the log line above; this names the CLASS, which is
    // what the toast can say.
    if (!added && failed) return { ok: false, reason: 'broker_rejected', legsFailed: failed, legsSkipped: skipped }
    return { ok: added > 0, legsAdded: added, legsSkipped: skipped, ...(failed ? { legsFailed: failed } : {}) }
}

// Append a conviction snapshot to each holding so the next review can show the
// trajectory (current vs prior). Called on every review close (accept or dismiss).
export async function snapshotConvictions(portfolioId, userId) {
    try {
        const db = await getDb()
        const holdings = await listPortfolioItems(portfolioId, userId, { db, projection: { id: 1, conviction: 1 } })
        const now  = Date.now()
        const repo = _repo(db)
        for (const h of holdings) {
            if (!h.conviction) continue
            await repo.update(h.id, {
                $push: { conviction_history: { $each: [{ at: now, level: h.conviction.level ?? null, score: h.conviction.score ?? null }], $slice: -12 } },
            })
        }
        return { ok: true }
    } catch (err) {
        logger.error(LOG, 'snapshotConvictions failed', err.message)
        return { ok: false }
    }
}
