import { randomUUID }       from 'crypto'
import { LIVE_POSITION, statusesFor, isRestingEntry, isArmed } from '../../services/entity/vocabulary.js'
import { getDb, stripId }  from '../../providers/mongodb.provider.js'
import { logger }          from '../../services/logger.service.js'
import { preflightEntry }   from '../../monitoring/preflightEntry.js'
import { clearsEntrySchedule, ENTRY_SCHEDULE_FIELD } from '../../monitoring/entry.monitor.js'
import { brokerService }   from '../broker/broker.service.js'
import { buildOrderPlanForIdea, resolveUserAccounts, pendingOrderFields } from '../../services/orderPlan.service.js'
import { routeExits, detectNativeEntryLevel, touchLeaf } from '../../services/protectionPlan.service.js'
import { isAssetOpen } from '../../services/market.service.js'
import { toBrokerSymbol, normSymbol } from '../../services/brokerSymbol.service.js'
import { computeBasisOffset }         from '../broker/brokerPrice.service.js'
import { resolveMode }                from '../../services/venue.resolve.service.js'
import { resolveConditionTree, extractLeaves, topOperator } from '../../services/conditionTree.service.js'
import { cleanConviction } from '../../services/conviction.util.js'
import { placeOrdersForIdea, placeRestingEntryForIdea, triggerEntryNow } from './ideaExecution.service.js'
import { armExitsInPosition } from './exitOrders.service.js'
import { entityRepo }         from '../../services/entity/entityRepo.service.js'
import { invalidatePortfolioStateFor } from '../../services/portfolioState.service.js'
import { cancelRestingEntryOrders } from '../../services/restingOrders.service.js'
import { makeEntityCrud, ownsEntity } from '../../services/entity/entityCrud.service.js'
import { kindForDoc, KINDS }  from '../../services/entity/envelope.js'
import { placedStamp }        from './entryStamp.util.js'
import { ENTITIES }           from '../../services/entity/entityCollection.js'

const LOG = '[idea]'
const COLLECTION = ENTITIES

const VALID_STATUSES = new Set(statusesFor('idea'))

// Owner-scoped CRUD (the shared mechanism) for list / get / delete: ideas AND portfolio legs
// (kind:'portfolio_item'), plus a legacy doc written before `kind` existed (`null` matches a missing
// field — such a doc is an idea, the same reading kindForDoc and the exit monitor give it).
//
// NEVER A SETUP (2026-11-10). With no filter here a setup came through: GET returned it as an idea,
// and DELETE removed it past Mentor's own guards (setups.service owns that). A setup still reaches
// this ROUTE on purpose — its confirm, resting arm and level edits go through placeOrdersForIdea /
// updateIdea, which are the shared execution path and stay kind-blind.
//
// Only a LIVE position is delete-locked; 'hit' stays deletable (confirm-gated).
export const IDEA_CRUD_KINDS = Object.freeze([KINDS.IDEA, KINDS.PORTFOLIO_ITEM, null])
const crud = makeEntityCrud({
    kind:       { $in: IDEA_CRUD_KINDS },
    deleteLock: LIVE_POSITION,
    log:        LOG,
})
/** The scope the crud was actually built with — a test pins it, so dropping the line above fails loudly. */
export const _ideaCrudKind = crud.kind

// A pending idea can be flipped to an immediate market entry ("go in now") from the
// edit/build flow. Guard it tightly: only an explicit immediate flag on a still-pending
// (waiting/looking) idea — never an in-position, resting, hit, or closed one, and never a
// plain update that happened to carry the flag along (those strip it client-side).
export function shouldMarketEnterOnUpdate(patch, existingStatus) {
    return patch?.immediate === true && (existingStatus === 'waiting' || existingStatus === 'looking')
}

export const ideaService = {
    saveIdea,
    saveBatchIdeas,
    getIdeas,
    enrichPositions: _enrichPositions,
    getIdeaById,
    deleteIdea,
    updateIdea,
    placeOrdersForIdea,
    triggerEntryNow,
}

export async function ensureIdeaIndexes() {
    try {
        const db = await getDb()
        await db.collection(COLLECTION).createIndex({ id: 1 }, { unique: true })
        await db.collection(COLLECTION).createIndex({ userId: 1 })
        await db.collection(COLLECTION).createIndex({ status: 1 })
    } catch (err) {
        logger.warn(LOG, 'ensureIdeaIndexes failed:', err.message)
    }
}

// True when an entry tree carries any gating leaf (price, indicator, TIME, news, …).
// resolveConditionTree returns null when there are truly no entry conditions, so a
// non-null tree always yields ≥1 leaf — but count leaves directly to stay correct
// under any future nesting change.
export function hasEntryConditions(tree) {
    return extractLeaves(tree).length > 0
}

// `immediate` means "fire a market order now, no entry conditions". A gating entry
// condition (a price level, an indicator, or a scheduled TIME leaf) makes the idea
// conditional by definition, so immediate only truly applies when the entry tree is
// empty. Backstops an agent that mislabels a scheduled/gated entry as immediate — which
// would otherwise bypass the monitor and enter at save time. See project_timestamp_ideas.
export function resolveImmediate(immediateFlag, entryTree) {
    return immediateFlag === true && !hasEntryConditions(entryTree)
}

// A 'closed' idea is terminal — a later status patch must never resurrect it. Guards against a
// stale write reverting a closed idea (e.g. Dismiss on an entry-confirm card that lingered in
// social chat and was clicked after the idea had already entered and closed, which would leave a
// mangled waiting-but-closed doc). See project_timestamp_ideas (Issue 2).
export function isClosedIdeaFrozen(existingStatus, patchStatus) {
    return existingStatus === 'closed' && patchStatus != null && patchStatus !== 'closed'
}

/**
 * The post-fill stamps for a leg born ALREADY AT A VENUE — the terminal state a book that wasn't
 * built here arrives in (docs/design/adopted-book.md), where the fill happened before the app ever
 * saw the name.
 *
 * The generate path writes a PROPOSAL: `waiting`, unactivated, gated by the pre-activation review
 * before anything becomes real. A born-live leg skips all of that, because there is nothing to
 * activate — offering it would invite the user to buy what they already own. One writer, one
 * parameter, two terminal states.
 *
 * Pure, and `at` is SUPPLIED rather than read from the clock: an adopted lot is routinely years old,
 * and holding period, the timeline and the ledger all measure from the real date.
 *
 * @param {{ direction:string|null,
 *           fill:{ broker:string, accountId:string, positionId:string, quantity:number, at:number } }} args
 */
export function bornLiveStamp({ direction, fill }) {
    const at = fill.at
    return {
        ...placedStamp({
            direction, at,
            brokerOrders: [{
                broker:     fill.broker,
                accountId:  String(fill.accountId),
                // No broker order ever existed, so the position IS the record. Both ids point at it, which
                // is what every downstream reader (exit routing, capture, the positions join) expects.
                orderId:    String(fill.positionId),
                positionId: String(fill.positionId),
                quantity:   Number(fill.quantity),
            }],
        }),
        entryTriggeredAt: at,
        immediate:        undefined,
    }
}

// Legs that can be stated as a BARE PRICE, with the numeric field a caller may send instead of
// a condition. Ordered entry → stop → tp only for readable logs; the mapping is what matters.
const PRICE_LEVEL_LEGS = [
    ['entry_price', 'entry_conditions'],
    ['stop_price',  'stop_conditions'],
    ['tp_price',    'tp_conditions'],
]

/**
 * Accept a bare NUMBER — or a LADDER of them — for any exit/entry leg and expand it into the
 * `touch` leaves the rest of the system already speaks. The order ticket states its levels as
 * prices; that is the whole gesture, and a client should not have to know the sentence the
 * condition parser expects, nor which leaf `type` makes a level rest at the broker rather than
 * sit on the monitor.
 *
 * A leg accepts, in one field, every shape the same statement comes in:
 *   `185.5`                              one level, the whole position
 *   `[185.5, 182]`                       two rungs, the position split evenly between them
 *   `[{price:185.5, quantity:60}, 182]`  a rung that names its slice, and one that takes the rest
 *   `null` or `[]`                       no leg — clears whatever was there
 *
 * ONE field per leg rather than a second `*_levels` array: a ladder and a single level are the
 * same claim ("where this leg comes off"), and two ways to say it is two things to keep agreeing.
 * The per-rung quantities are an ASK, not a grant — routeExits caps the leg at the position size.
 *
 * An explicit `*_conditions` always WINS: a caller that authored real conditions (the agents, the
 * chat build path) is saying something a price can't, so a stray price field must not overwrite it.
 * Returns a NEW object — the input is a request body and stays untouched.
 *
 * @param {object} input
 * @returns {object}
 */
export function applyPriceLevels(input = {}) {
    const out = { ...input }
    for (const [priceKey, condKey] of PRICE_LEVEL_LEGS) {
        if (out[priceKey] === undefined) continue
        const level = out[priceKey]
        delete out[priceKey]
        if (out[condKey] !== undefined) continue          // authored conditions win

        // An EMPTY statement clears the leg (remove a stop) — null and [] are the same sentence.
        if (level === null || (Array.isArray(level) && level.length === 0)) { out[condKey] = []; continue }

        // Anything unreadable is ignored rather than persisted as a leg nothing can evaluate — and
        // that is per rung, so one bad row can't take a ladder's good rows down with it.
        const leaves = _levelLeaves(level)
        if (leaves.length) out[condKey] = leaves
    }
    return out
}

/** One `touch` leaf per readable rung. A rung is a bare price, or `{ price, quantity }`. */
function _levelLeaves(level) {
    const rungs = Array.isArray(level) ? level : [level]
    const out   = []
    for (const rung of rungs) {
        const isObj = rung != null && typeof rung === 'object'
        const price = Number(isObj ? (rung.price ?? rung.level) : rung)
        if (!Number.isFinite(price)) continue
        out.push(touchLeaf(price, isObj ? rung.quantity : undefined))
    }
    return out
}

/**
 * Enrich + broker-partition an idea input into its child doc(s) — WITHOUT inserting. This is the
 * idea-creation engine (condition trees, brokerSymbol resolution, basisOffset, immediate plan)
 * used by saveIdea (which inserts). Returns
 * { ok, children, forked } or { ok:false, reason?, error }.
 */
async function buildIdeaChildren(rawIdea, userId, { born = 'proposed' } = {}) {
    const tradeIdea = applyPriceLevels(rawIdea)
    const entryTree = resolveConditionTree(tradeIdea.entry_condition,  tradeIdea.entry_conditions, tradeIdea.entry_logic ?? 'AND')
    const stopTree  = resolveConditionTree(tradeIdea.stop_loss,        tradeIdea.stop_conditions,  tradeIdea.stop_logic  ?? 'OR')
    const tpTree    = resolveConditionTree(tradeIdea.take_profit,      tradeIdea.tp_conditions,    tradeIdea.tp_logic    ?? 'OR')

    const additionalEntries = (tradeIdea.additional_entries ?? []).map(ae => {
        const tree = resolveConditionTree(ae.condition_tree, ae.conditions, ae.logic ?? 'AND')
        return {
            condition_tree: tree ?? null,
            conditions:     extractLeaves(tree),
            logic:          ae.logic ?? 'AND',
            quantity:       ae.quantity != null ? Number(ae.quantity) : null,
            triggeredAt:    null,
            filledAt:       null,
        }
    })

    // Explicit "go in now" (shouldMarketEnterOnUpdate) is a separate, deliberate user
    // gesture and is not affected by this — only the agent-emitted save path is guarded.
    const isImmediate = resolveImmediate(tradeIdea.immediate, entryTree)
    if (tradeIdea.immediate === true && !isImmediate) {
        logger.warn(LOG, 'immediate:true ignored — idea has gating entry conditions; saving as monitored', { asset: tradeIdea.asset ?? tradeIdea.ticker })
    }

    const enriched = {
        id:              randomUUID(),
        // Entity discriminator (P2): a holding (carries portfolioId) is a portfolio_item, else an idea.
        kind:            kindForDoc(tradeIdea),
        parentId:        tradeIdea.portfolioId ?? null,
        savedAt:         Date.now(),
        status:          isImmediate ? 'hit' : 'waiting',
        entryTriggeredAt: isImmediate ? Date.now() : undefined,
        immediate:       isImmediate || undefined,
        asset:           tradeIdea.asset           ?? tradeIdea.ticker ?? '',
        asset_class:     tradeIdea.asset_class     ?? null,
        direction:       tradeIdea.direction       ?? null,
        type:            tradeIdea.type            ?? null,
        quantity:        tradeIdea.quantity        != null ? Number(tradeIdea.quantity) : null,

        // Which broker order type the entry rests as. 'stop' is the breakout entry (trigger
        // ABOVE for a long); 'limit' is the pullback entry (trigger BELOW). Both rest at the
        // broker rather than on the monitor, so both need a bare price level — resolved below.
        entryOrderType:    isRestingEntry(tradeIdea.entry_order_type) ? tradeIdea.entry_order_type : null,
        entryTriggerPrice: null,

        entry_timeframe: tradeIdea.entry_timeframe ?? null,
        stop_timeframe:  tradeIdea.stop_timeframe  ?? null,
        tp_timeframe:    tradeIdea.tp_timeframe    ?? null,

        entry_condition_tree: entryTree  ?? null,
        stop_condition_tree:  stopTree   ?? null,
        tp_condition_tree:    tpTree     ?? null,

        entry_conditions: extractLeaves(entryTree),
        entry_logic:      topOperator(entryTree) ?? 'AND',
        stop_conditions:  extractLeaves(stopTree),
        stop_logic:       topOperator(stopTree)  ?? 'OR',
        tp_conditions:    extractLeaves(tpTree),
        tp_logic:         topOperator(tpTree)    ?? 'OR',

        additional_entries: additionalEntries,
        notes:      tradeIdea.notes      ?? null,

        invalidation:        _normalizeInvalidation(tradeIdea.invalidation),
        invalidation_status: null,
        invalidation_reason: null,
        invalidation_edge:   null,
        // Vestigial: the price-envelope watcher that read these was deleted 2026-08-18 (nothing
        // authored the band). Still written so existing documents keep one shape.
        invalidation_armed:  false,

        accounts:      Array.isArray(tradeIdea.accounts) ? tradeIdea.accounts : [],
        mainAccountId: tradeIdea.mainAccountId ?? null,
        userId:        userId               ?? null,
        portfolioId:     tradeIdea.portfolioId     ?? undefined,
        portfolioName:   tradeIdea.portfolioName   ?? undefined,
        allocationRatio: tradeIdea.allocationRatio ?? undefined,
        conviction:      cleanConviction(tradeIdea.conviction),
        // A book holding's place (atlas-on-network.md §10 step 6) — the review's ratchet and stops-by-part read it.
        book:            bookOfIdea(tradeIdea.book),
        // We RECORDED this position but never DECIDED it — the entry was made at a bank before we saw
        // the name. Orthogonal to `born` (a future broker-read import is born live and NOT adopted),
        // and it rides to the ledger's origin block so the track record can't claim the entry.
        adopted:         tradeIdea.adopted === true ? true : undefined,
        adoptedAt:       tradeIdea.adopted === true ? (tradeIdea.adoptedAt ?? Date.now()) : undefined,
    }

    try {
        if (enriched.entryOrderType) {
            const level = await detectNativeEntryLevel(enriched)
            if (level != null) {
                enriched.entryTriggerPrice = level
            } else {
                logger.warn(LOG, `entry_order_type=${enriched.entryOrderType} but entry is not a bare price level — falling back to monitored`, { asset: enriched.asset })
                enriched.entryOrderType = null
            }
        }

        const partitions = await _partitionByBroker(enriched, userId)

        // Gate #5: every monitored idea needs a trading venue (a real broker or paper).
        // A null-broker partition = no account resolved and paper off → reject rather than
        // persist a dead idea the monitor can never act on. The PRIMARY gate is agent-level
        // (it won't reach setup without a marked venue); this is the defensive backstop.
        if (partitions.every(p => p.broker == null)) {
            logger.warn(LOG, 'Idea has no trading venue — not saved', { asset: enriched.asset })
            return { ok: false, reason: 'no_venue', error: new Error('No trading venue — connect a broker or enable paper') }
        }

        const forked  = partitions.length > 1
        const groupId = forked ? `grp_${enriched.id}` : null

        // A born-live leg carries ONE position, on ONE account. Forking would stamp that single
        // positionId onto two documents, and both would then believe they own the same position —
        // so this refuses rather than half-recording a real holding.
        if (born === 'live') {
            if (!enriched.quantity) return { ok: false, reason: 'bad_quantity', error: new Error('born-live leg needs a quantity') }
            if (rawIdea.fill?.positionId == null) return { ok: false, reason: 'no_fill', error: new Error('born-live leg needs a fill') }
            if (forked) return { ok: false, reason: 'fill_spans_accounts', error: new Error('a born-live leg cannot fork across accounts') }
        }

        const children = []
        for (let i = 0; i < partitions.length; i++) {
            const part         = partitions[i]
            const accountId    = part.mainAccountId ?? part.accountIds[0] ?? null
            const brokerSymbol = await _resolveBrokerSymbol(part.broker, userId, accountId, enriched.asset)
            const child = {
                ...enriched,
                id:            forked ? `${enriched.id}-${i + 1}` : enriched.id,
                accounts:      part.accountIds,
                mainAccountId: part.mainAccountId,
                groupId,
                broker:        part.broker,
                // The workspace, FROZEN at bind. This is the moment mode becomes knowable — the
                // venue is decided right here — and it never changes afterwards, so it is stamped
                // rather than re-derived. Per PARTITION, because a forked idea can straddle
                // workspaces (a paper leg and a live leg are different modes of the same idea).
                // Lets the frontend read `idea.mode` instead of re-implementing the rule.
                mode:          resolveMode({ broker: part.broker, accounts: part.accountIds, mainAccountId: part.mainAccountId }),
                brokerSymbol,
                // Basis offset measured ONCE, here. Downstream (monitor candle-shift, order
                // placement) apply this stored scalar; 0 for everything but aliased index
                // futures, so the shift is a no-op elsewhere. See brokerPrice.service.
                basisOffset:   await _basisOffset(brokerSymbol, enriched.asset),
            }

            // Born live → the post-fill stamps and NO order plan: the fill already happened, so
            // building one would be an order for a position we are holding.
            if (born === 'live') {
                Object.assign(child, bornLiveStamp({
                    direction: child.direction,
                    fill: {
                        ...rawIdea.fill,
                        broker:    rawIdea.fill.broker    ?? child.broker,
                        accountId: rawIdea.fill.accountId ?? accountId,
                        quantity:  rawIdea.fill.quantity  ?? child.quantity,
                        at:        rawIdea.fill.at        ?? Date.now(),
                    },
                }))
            } else if (isImmediate) {
                await _attachImmediatePlan(child)
            }
            children.push(child)
        }

        return { ok: true, children, forked }
    } catch (err) {
        logger.error(LOG, 'Failed to build idea children', err)
        return { ok: false, error: err }
    }
}

async function saveIdea(tradeIdea, userId, opts = {}) {
    const built = await buildIdeaChildren(tradeIdea, userId, opts)
    if (!built.ok) return built
    try {
        const { children } = built
        const db = await getDb()
        await db.collection(COLLECTION).insertMany(children)
        logger.info(LOG, 'Idea saved', { id: children[0].id, asset: children[0].asset, forked: built.forked, children: children.length })

        return { ok: true, idea: stripId(children[0]), ideas: children.map(stripId) }
    } catch (err) {
        logger.error(LOG, 'Failed to save idea', err)
        return { ok: false, error: err }
    }
}

async function _attachImmediatePlan(idea) {
    const plan = await buildOrderPlanForIdea(idea)
    Object.assign(idea, pendingOrderFields(plan, isAssetOpen(idea.asset, idea.asset_class)))
}

// Crud shape `{ ok, doc }` straight through; the route's `{ idea: … }` envelope is applied at the
// HTTP tier, where the rest of this route's legacy body shapes already live.
async function getIdeaById(id, userId) {
    return crud.getOwnedStripped(id, userId)
}

async function getIdeas(userId) {
    return crud.list(userId)
}

async function getAssetClassMap(userId) {
    try {
        const db = await getDb()
        const rows = await db.collection(COLLECTION)
            .find({ userId, asset_class: { $ne: null } }, { projection: { asset: 1, asset_class: 1 } })
            .toArray()
        const map = {}
        for (const r of rows) if (r.asset) map[normSymbol(r.asset)] = r.asset_class
        return map
    } catch (err) {
        logger.warn(LOG, 'getAssetClassMap failed', err.message)
        return {}
    }
}

/**
 * WHAT THE TRADE TIER KNOWS ABOUT A BROKER'S POSITIONS.
 *
 * A broker hands back positions; it does not know which of them the app authored, what asset class
 * the author declared, or which desk owns them. One thing the client needs is an answer only this
 * tier can give:
 *
 *   • `assetClass` — the AUTHORED one, so the client's market-hours gate is exact rather than
 *     guessing from the symbol, which cannot tell a forex pair from a stock. Null when no idea
 *     matches, which is the signal to fall back to the heuristic.
 *
 * This lived in broker.controller, which §1 flagged as a cross-feature enrichment with no home and
 * handed to a later section to place. It is NOT the portfolio's: computePortfolioState does its own
 * position→holding join off brokerOrders and does not want it. It is the trade tier's, because
 * the map is a read of this tier's own documents — so the join belongs beside them, where it can
 * be tested without a controller and where a second caller (a mobile client, a report) can reach it.
 *
 * `broker` is the venue whose positions these are (kept in the signature for the route's sake).
 * Pure apart from the read, which is injectable (and exported under `_enrichPositions`) so the join
 * can be asserted without a database. Never throws — the map degrades to {}, and the positions are
 * the answer here: the enrichment is a bonus that must not fail the request.
 */
export async function _enrichPositions(userId, _broker, positions, deps = {}) {
    const { assetClasses = getAssetClassMap } = deps
    const rows = Array.isArray(positions) ? positions : []
    // An empty list costs no reads: there is nothing to join to.
    if (!rows.length) return []
    const classMap = await assetClasses(userId)
    return rows.map(p => ({
        ...p,
        assetClass: p.assetClass ?? (p.symbol ? classMap[normSymbol(p.symbol)] ?? null : null),
    }))
}

async function deleteIdea(id, userId) {
    // Resting broker orders are cancelled only once the guards pass — remove() runs the hook
    // after not_found / forbidden / in_position have all been cleared. The book's snapshot is
    // dropped in the same hook: a holding leaving its book is a change to the book, and the next
    // Atlas turn must read it without this leg.
    return crud.remove(id, userId, {
        onBeforeDelete: async (idea) => {
            await _cancelRestingOrders(idea, idea.userId ?? userId)
            invalidatePortfolioStateFor(idea)
        },
    })
}

/**
 * THE fields a caller may change on an idea after it exists — one list, in the service, so it holds
 * for every writer. It used to live in the HTTP controller, which meant it held for the ticket and
 * the edit dialog and NOT for the Atlas `update_item` path, which handed an agent-authored patch
 * straight to updateIdea: any field, `userId` and `brokerOrders` included. A model whitelist is the
 * model's, not a transport's.
 *
 * Notes on select fields: `invalidation` re-arms the watcher (updateIdea normalizes + resets the
 * latch); `accounts`/`mainAccountId` attach broker accounts to a re-activated idea; `immediate`
 * market-enters a pending idea; `resetWindow`/`resetPreEntry` are control flags stripped before the
 * write. The bare-price legs (`entry_price`/`stop_price`/`tp_price`) are here so a ticket that
 * states a level as a NUMBER is not refused as "nothing to update" — applyPriceLevels expands them.
 * `conviction` and `allocationRatio` are the holding fields the portfolio prompt lets Atlas edit.
 */
export const EDITABLE_FIELDS = [
    'status', 'type', 'quantity', 'additional_entries',
    'timeframe', 'entry_timeframe', 'stop_timeframe', 'tp_timeframe',
    'entry_conditions', 'entry_logic', 'entry_condition_tree',
    'stop_conditions',  'stop_logic',  'stop_condition_tree',
    'tp_conditions',    'tp_logic',    'tp_condition_tree',
    'entry_price', 'stop_price', 'tp_price',
    'notes', 'invalidation', 'accounts', 'mainAccountId',
    'conviction', 'allocationRatio',
    'immediate', 'resetWindow', 'resetPreEntry',
]

/** The editable subset of a patch body — `undefined` values are "not sent", `null` is an edit. Pure. */
export function pickEditable(body = {}) {
    const patch = {}
    for (const f of EDITABLE_FIELDS) if (body?.[f] !== undefined) patch[f] = body[f]
    return patch
}

/**
 * PHASE 1 of an edit: the patch shaped from the BODY ALONE, before the stored document is read.
 *
 * Everything here is a property of what was SENT — the editable subset, bare price levels expanded
 * into touch leaves, conviction cleaned, an edited invalidation range re-arming its watcher, each
 * touched leg's condition tree re-resolved, and the stamps a status word implies on its own. None
 * of it needs to know what the idea currently IS; the rules that do are phase 2, inside updateIdea,
 * which reads `existing.status`. The split is what makes the shaping assertable without a database
 * — and makes it visible at a glance which rules depend on the current state and which do not.
 *
 * Returns `{ patch }`, or `{ reason }` for a refusal the shaping itself can decide.
 *
 * @param {object} body  the raw request / agent body
 * @returns {{ patch?: object, reason?: 'nothing_to_patch'|'invalid_status' }}
 */
export function normalizeIdeaPatch(body) {
    // Whitelist first, then expand bare price levels to touch leaves BEFORE anything reads the legs
    // — the in-position exit-arming branch in phase 2 keys off `patch.stop_conditions !== undefined`,
    // so a ticket that sent only `stop_price` would otherwise be seen as touching no exits at all.
    const patch = applyPriceLevels(pickEditable(body))
    if (Object.keys(patch).length === 0) return { reason: 'nothing_to_patch' }

    if (patch.status !== undefined && !VALID_STATUSES.has(patch.status)) return { reason: 'invalid_status' }

    if (patch.conviction !== undefined) patch.conviction = cleanConviction(patch.conviction)

    if (patch.invalidation !== undefined) {
        patch.invalidation = _normalizeInvalidation(patch.invalidation)
        // Editing the range re-arms the watcher from scratch (back to waiting).
        if (patch.invalidation_status === undefined) patch.invalidation_status = null
        if (patch.invalidation_reason === undefined) patch.invalidation_reason = null
        if (patch.invalidation_edge   === undefined) patch.invalidation_edge   = null
        if (patch.invalidation_armed  === undefined) patch.invalidation_armed  = false
    }

    if (patch.entry_conditions !== undefined || patch.stop_conditions !== undefined || patch.tp_conditions !== undefined) {
        for (const [leg, defaultLogic] of [['entry', 'AND'], ['stop', 'OR'], ['tp', 'OR']]) {
            const condKey = `${leg}_conditions`
            const treeKey = `${leg}_condition_tree`
            const tree    = resolveConditionTree(patch[treeKey], patch[condKey], patch[`${leg}_logic`] ?? defaultLogic)
            if (tree) {
                patch[treeKey] = tree
                patch[condKey] = extractLeaves(tree)
            } else if (Array.isArray(patch[condKey]) && patch[condKey].length === 0) {
                // CLEARING A LEG HAS TO CLEAR ITS TREE TOO. The TREE is what routeExits reads;
                // emptying only the flat list left the old one standing, so "remove my stop"
                // wrote a document that showed no stop while handing the broker back the very
                // order the user had just taken off — and the two disagreed from then on.
                patch[treeKey] = null
            }
        }
    }

    // The stamps a status word implies BY ITSELF. A transition that also depends on where the idea
    // is coming from (resting→waiting, hit→waiting, the in-position clamp) belongs to phase 2.
    if (isArmed(patch.status)) {
        patch.monitorPhase     = 'entry'
        patch.entryTriggeredAt = null
        patch.activatedAt      = Date.now()
    }
    if (patch.status === 'hit') patch.entryTriggeredAt = Date.now()

    return { patch }
}

async function updateIdea(id, body, userId) {
    // PHASE 1 — shape the patch from the body alone.
    const shaped = normalizeIdeaPatch(body)
    if (shaped.reason) return { ok: false, reason: shaped.reason }
    const patch = shaped.patch

    // Not an edit at all: 'resting' ARMS a broker-native entry, which is its own operation with its
    // own refusals. Checked before the read below because that operation does its own.
    if (patch.status === 'resting') return placeRestingEntryForIdea(id, userId)

    // A split this idea has not been restated for is restated FIRST (splitSweep ensureRestated, code review 2026-11-22):
    // the edit's levels are post-split, and the sweep must not divide them again. Never blocks the edit.
    try { await (await import('../../monitoring/splitSweep.service.js')).ensureRestated(id) } catch { /* the sweep retries */ }

    // PHASE 2 — the transitions, every one of which needs to know what the idea currently IS.
    try {
        const db = await getDb()

        const existing = await db.collection(COLLECTION).findOne(
            { id },
            { projection: { userId: 1, status: 1, brokerOrders: 1, stop_condition_tree: 1, tp_condition_tree: 1 } },
        )
        if (!existing) return { ok: false, reason: 'not_found' }
        if (!ownsEntity(existing, userId)) return { ok: false, reason: 'forbidden' }

        if (isClosedIdeaFrozen(existing.status, patch.status)) {
            logger.info(LOG, `[${id}] Ignoring status→${patch.status} on a closed idea (terminal)`)
            return { ok: false, reason: 'already_closed', idea: null }
        }

        const inPosition = existing.status === 'long' || existing.status === 'short'
        if (inPosition && patch.status !== 'closed') {
            if (patch.status != null && patch.status !== existing.status) {
                patch.status = existing.status
                delete patch.entryTriggeredAt
                delete patch.monitorPhase
                delete patch.activatedAt
            }
            const editsExits = patch.stop_conditions !== undefined || patch.tp_conditions !== undefined
            if (editsExits) {
                const full   = await db.collection(COLLECTION).findOne({ id })
                const merged = { ...full, ...patch }

                const broker = (full.brokerOrders ?? []).find(b => b.positionId != null)?.broker
                if (broker) { merged.brokerSymbol = toBrokerSymbol(broker, merged.asset); patch.brokerSymbol = merged.brokerSymbol }

                const route = await routeExits(merged)
                const { exitOrders } = await armExitsInPosition(merged, route)

                patch.exitOrders = exitOrders
                patch.nativeExit = {
                    stop: route.stop.nativeOrders,
                    tp:   route.tp.nativeOrders,
                }
                patch.monitorStop     = route.stop.monitorTree != null
                patch.monitorTp       = route.tp.monitorTree   != null
                patch.stopMonitorTree = route.stop.monitorTree
                patch.tpMonitorTree   = route.tp.monitorTree
                patch.firedExits      = []
            }
        }

        if (existing.status === 'resting' && patch.status === 'waiting') {
            await _cancelRestingOrders({ id, status: 'resting', brokerOrders: existing.brokerOrders }, existing.userId ?? userId)
            patch.orderState      = null
            patch.brokerOrders    = null
            patch.restingPlacedAt = null
        }

        if (existing.status === 'hit' && patch.status === 'waiting') {
            patch.entryTriggeredAt = null
            patch.pendingOrder     = null
            patch.orderState       = null
            if (patch.resetWindow === true) {
                patch.entryFloorAt          = Date.now()
                patch.triggeredWhileWaiting = false
                patch.triggerEventAt        = null
            }
        }

        // "Reset" from the arm-time pre-flight prompt: keep the idea 'looking' but
        // push the entry floor forward to now, so a level that's already held is
        // ignored and only a fresh cross from here on fires.
        if (patch.resetPreEntry) {
            patch.entryFloorAt = Date.now()
        }
        delete patch.resetPreEntry

        delete patch.resetWindow

        // "Go in at market now" from the edit/build flow: flip a still-pending idea
        // to immediate. Mirrors saveIdea's immediate path — transition to 'hit' and
        // attach the order plan so the OrderConfirm dialog surfaces. In-position,
        // resting, hit and closed ideas are left untouched (can't market-enter them).
        if (shouldMarketEnterOnUpdate(patch, existing.status)) {
            patch.status           = 'hit'
            patch.entryTriggeredAt = Date.now()
            const merged = { ...(await entityRepo.getById(id)), ...patch }
            const plan   = await buildOrderPlanForIdea(merged)
            Object.assign(patch, pendingOrderFields(plan, isAssetOpen(merged.asset, merged.asset_class)))
        }

        // ARM MEANS CHECK IT NOW — the entry monitor's cadence is persisted, so a stale wake-up
        // time would have it sleep straight through the arm. Both the rule and the field it clears
        // belong to that monitor (entry.monitor.clearsEntrySchedule), so this cannot drift if the
        // loop ever moves where it keeps its schedule. Setups do the same on re-arm.
        if (clearsEntrySchedule(patch)) patch[ENTRY_SCHEDULE_FIELD] = null

        // Ownership guard: you may only patch your own idea (legacy ownerless ideas pass an
        // empty guard). The write funnels through entityRepo (P1b).
        const ownerGuard = existing.userId ? { userId } : {}

        const result = await entityRepo.patchAndGet(id, patch, ownerGuard)
        if (!result) return { ok: false, reason: 'not_found' }
        invalidatePortfolioStateFor(result)   // a holding's edit is its book's edit
        logger.info(LOG, 'Idea updated', { id, patch })

        // Arm-time pre-flight: if the entry level is already satisfied on the last
        // closed candle (so the monitor's rising-edge will never fire), tell the
        // client to prompt the user (Buy now / Edit / Reset). Best-effort — never
        // blocks or fails the update.
        let preEntry
        if (isArmed(patch.status)) {
            preEntry = await preflightEntry(result)
        }

        return { ok: true, idea: stripId(result), ...(preEntry && { preEntry }) }
    } catch (err) {
        logger.error(LOG, 'Failed to update idea', err)
        return { ok: false, error: err }
    }
}

/**
 * A book holding's place, cleaned (atlas-on-network.md §10 step 6): `{ part, sleeve, story, call_at_entry }` — part core /
 * tactical, the call at entry `{ on, name, call, p, window, as_of }` as the house's forecast said it. Undefined without a
 * part or a sleeve (a holding from before, an adopted one). Pure; exported for tests.
 */
export function bookOfIdea(b) {
    if (!b || typeof b !== 'object') return undefined
    const part = ['core', 'tactical'].includes(b.part) ? b.part : null
    const sleeve = typeof b.sleeve === 'string' && b.sleeve.trim() ? b.sleeve.trim().slice(0, 40) : null
    if (!part && !sleeve) return undefined
    const c = b.call_at_entry
    const call = c && ['win', 'lose'].includes(c.call) && Number.isFinite(c.p)
        // Every field bounded: the batch route hands a client's plan here (the Milestone A review).
        ? { on: String(c.on ?? '').slice(0, 20), name: String(c.name ?? '').slice(0, 120), call: c.call, p: Math.min(1, Math.max(0, c.p)), window: c.window === 'near' ? 'near' : 'far',
            as_of: typeof c.as_of === 'string' && /^\d{4}-\d{2}-\d{2}/.test(c.as_of) ? c.as_of.slice(0, 25) : null }
        : null
    return { part, sleeve, story: typeof b.story === 'string' ? b.story.slice(0, 240) : null, call_at_entry: call }
}

/**
 * Write a whole book: one entity per leg, under one portfolioId. The ONE writer for a portfolio,
 * whoever assembled it.
 *
 * `born` is the terminal state, and it is the only thing that differs between a book Atlas
 * constructed and a book that already exists somewhere (docs/design/adopted-book.md):
 *   • `'proposed'` (default) — legs at `waiting`, gated by the pre-activation review. Today's path,
 *     byte-identical.
 *   • `'live'` — legs born in position, each leg carrying its own `fill` (see bornLiveStamp).
 *
 * PER-LEG OUTCOMES, not a blanket ok. A failed leg used to be a `logger.warn` inside a call that
 * returned `ok: true` regardless — fine for a proposal the user is about to review, and not fine for
 * a book of real positions, where a half-written result reported as success is how someone ends up
 * with holdings the app doesn't know it holds. So the mechanism REPORTS and the caller JUDGES:
 * construction stays lenient, adoption refuses on any `failed`.
 *
 * @param {{ name?:string, ideas:object[] }} plan
 * @param {{ accounts?:string[], mainAccountId?:string|null, portfolioId?:string|null,
 *           born?:'proposed'|'live' }} [opts]
 * @returns {Promise<{ ok:boolean, ideas:object[], failed:Array<{asset:string, reason:string}>, portfolioId:string }>}
 */
async function saveBatchIdeas(plan, userId, opts = {}) {
    const { accounts = [], mainAccountId = null, portfolioId = null, born = 'proposed' } = opts
    const pid    = portfolioId || `portfolio_${Date.now()}`
    const saved  = []
    const failed = []

    for (const idea of plan.ideas) {
        const result = await saveIdea({
            asset:           idea.asset,
            asset_class:     idea.asset_class,
            direction:       idea.direction,
            type:            idea.type,
            quantity:        idea.quantity,
            notes:           idea.notes,
            allocationRatio: idea.allocationRatio,
            // The holding's place in the book (atlas-on-network.md §10 step 6): part, sleeve, story, the call at entry.
            book:            idea.book,
            // A TACTICAL holding's stop (liveRisk R2, step 8) — a bare price, expanded into its stop leg by applyPriceLevels.
            ...(Number(idea.stop_price) > 0 && idea.book?.part === 'tactical' ? { stop_price: Number(idea.stop_price) } : {}),
            portfolioId:     pid,
            portfolioName:   plan.name,
            accounts,
            mainAccountId,
            // Born-live extras — inert on the proposal path, where a plan leg carries neither.
            adopted:         idea.adopted,
            adoptedAt:       idea.adoptedAt,
            fill:            idea.fill,
        }, userId, { born })
        if (result.ok) saved.push(...(result.ideas ?? [result.idea]))
        else {
            const reason = result.reason ?? 'save_failed'
            failed.push({ asset: idea.asset, reason })
            logger.warn(LOG, 'Batch idea save failed', { asset: idea.asset, reason, error: result.error })
        }
    }

    logger.info(LOG, 'Batch saved', { portfolioId: pid, born, total: plan.ideas.length, saved: saved.length, failed: failed.length })
    return { ok: true, ideas: saved, failed, portfolioId: pid }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * WHEN an idea has a working entry order to pull: only while it is `resting`, which is the status
 * that means exactly that. The cancel itself is the shared one (restingOrders.service) — the loop
 * was identical here and in the setup's two disarm paths.
 */
async function _cancelRestingOrders(idea, userId) {
    if (idea?.status !== 'resting') return
    await cancelRestingEntryOrders(idea, userId, { log: LOG })
}

/**
 * Resolve the broker's tradable symbol for an idea ("getTicker") — ask the broker's live
 * symbol list so the persisted brokerSymbol is the broker's real name (e.g. 'US100.cash').
 * Falls back to the static alias map when the broker can't resolve (unsupported), can't be
 * reached (transport error), or genuinely doesn't list the instrument. Never throws — a
 * failure just yields the static-map guess, so save never breaks on a symbol lookup.
 * @returns {Promise<string|null>}
 */
async function _resolveBrokerSymbol(broker, userId, accountId, asset) {
    if (!broker) return null
    // Static map first: bridge the semantic gap the broker CAN'T (NQ→US100) — the broker's
    // symbol list only knows its own names. Then ask the broker to resolve that base to its
    // exact tradable name (US100→US100.cash) and confirm it's listed.
    const mapped = toBrokerSymbol(broker, asset)
    try {
        const res = await brokerService.resolveSymbol(broker, userId, accountId, mapped)
        if (res?.found && res.symbol) return res.symbol
    } catch (err) {
        logger.warn(LOG, `getTicker ${asset}→${mapped} on ${broker} failed — using static map: ${err.message}`)
    }
    return mapped
}

/**
 * Measure the basis offset for an idea ONCE, at fork time (see brokerPrice.service).
 * A non-zero scalar only for aliased index futures; 0 for everything else. Persisted on
 * the idea so the monitor (candle-shift) and execution (order-price shift) apply it
 * without re-measuring. Never throws — a failure yields 0 (no shift, place at authored).
 * @returns {Promise<number>}
 */
async function _basisOffset(brokerSymbol, asset) {
    try {
        const { offset } = await computeBasisOffset({ brokerSymbol, asset })
        return offset || 0
    } catch (err) {
        logger.warn(LOG, `basis offset failed for ${asset}→${brokerSymbol}: ${err.message}`)
        return 0
    }
}

async function _partitionByBroker(idea, userId) {
    const accountIds = (idea.accounts ?? []).map(a => String(typeof a === 'object' ? a.id : a))
    const globalMain = idea.mainAccountId != null ? String(idea.mainAccountId) : null

    // Account binding is per-idea and explicit: the account(s) the user picked (paper or
    // real broker) route the idea via resolveUserAccounts below. There is NO silent global
    // default — the paper toggle is a workspace VIEW switch only, never a router. An idea
    // with no account bound resolves to a null-broker (no venue); the idea agent prompts
    // the user to pick an account before it gets that far.
    if (accountIds.length === 0) return [{ broker: null, accountIds: [], mainAccountId: globalMain }]

    const brokerById = new Map()
    try {
        const resolved = await resolveUserAccounts(userId, accountIds)
        for (const [id, acct] of resolved) brokerById.set(id, acct.broker)
    } catch (err) {
        logger.warn(LOG, `fork: account→broker resolve failed, not forking: ${err.message}`)
        return [{ broker: null, accountIds, mainAccountId: globalMain }]
    }

    const { partitions, unresolved } = _groupByBroker(accountIds, brokerById, globalMain)
    if (unresolved.length) logger.warn(LOG, 'fork: dropping accounts with no resolved broker', { ids: unresolved })
    return partitions
}

export function _groupByBroker(accountIds, brokerById, globalMain) {
    const byBroker = new Map()
    for (const id of accountIds) {
        const broker = brokerById.get(id) ?? null
        if (!byBroker.has(broker)) byBroker.set(broker, [])
        byBroker.get(broker).push(id)
    }

    const known = [...byBroker.keys()].filter(b => b != null)
    if (known.length <= 1) {
        return {
            partitions: [{ broker: known[0] ?? null, accountIds, mainAccountId: globalMain }],
            unresolved: [],
        }
    }

    const partitions = known.map(broker => {
        const ids = byBroker.get(broker)
        return { broker, accountIds: ids, mainAccountId: ids.includes(globalMain) ? globalMain : null }
    })
    return { partitions, unresolved: byBroker.get(null) ?? [] }
}

// Invalidation = the actionable entry price RANGE (what breaks the setup). The
// idea is invalidated when price closes outside [lower, upper] on either edge.
// `conditions` is reserved for the full condition-type taxonomy (news/earnings/
// chart/indicator) used by portfolio long-horizon mode — stored, not monitored in v1.
function _normalizeInvalidation(raw) {
    if (!raw || typeof raw !== 'object') return null

    const r   = raw.range && typeof raw.range === 'object' ? raw.range : raw
    const num = v => (v != null && Number.isFinite(Number(v))) ? Number(v) : null
    const str = v => (typeof v === 'string' && v.trim()) ? v.trim() : null

    const lower = num(r.lower)
    const upper = num(r.upper)
    const range = (lower != null || upper != null) ? {
        lower,
        upper,
        lowerAnchor: str(r.lowerAnchor),
        upperAnchor: str(r.upperAnchor),
        // Away pivot for a distant entry: the structural level, on the side price
        // must travel FROM, past which the setup is drifting away (see the approach
        // guard, deleted 2026-08-18). Optional — only when entry is far from spot.
        approach:       num(r.approach),
        approachAnchor: str(r.approachAnchor),
    } : null

    const conditions = Array.isArray(raw.conditions) ? raw.conditions : []

    if (!range && conditions.length === 0) return null
    return { range, conditions }
}
