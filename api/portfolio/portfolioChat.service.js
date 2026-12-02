import { getDb, stripId }   from '../../providers/mongodb.provider.js'
import { LIVE_POSITION } from '../../services/entity/vocabulary.js'
import { ENTITIES }         from '../../services/entity/entityCollection.js'
import { logger }  from '../../services/logger.service.js'
import { getPortfolioStateCached } from '../../services/portfolioState.service.js'
import { buildFingerprint, benchmarkTicker, computeReviewDelta, computeReviewTriggers } from '../../services/portfolioReview.util.js'
import { getMacroRaw } from '../../providers/fmp.provider.js'
import { getFmpQuote } from '../../providers/fmp.price.provider.js'
import { coverageService } from '../analyst/coverage.service.js'
import { industryClassification, capFor } from '../../services/industryLimits.service.js'
import { stepTrack, trackRows, fallTriggers, liveRows, industryOver, weeklyTriggers, WEEKLY_MS } from '../../services/liveRisk.service.js'
import { runChecks, maxFallOf } from '../../services/allocationChecks.service.js'
import { withTimeout } from '../../services/timeout.util.js'
import { networkSnapshot, networkTriggers, absorbNew, coreYearly, coreYearlyDue, sectorRow, partOf } from '../../services/networkTriggers.service.js'
import { SECTOR_ROWS } from '../../services/situation/market.js'

/** The network read's own budget inside Themis's 60s per book (after live risk's 30s weekly one). */
export const NETWORK_READ_MS = 15_000
/** "What turned" for a review being opened, kept this long — every turn of the review reads the same list. */
const TURNED_KEEP_MS = 10 * 60 * 1000
const _turned = new Map()   // portfolioId → { at, triggers }
import { HORIZONS, normalizeHorizon } from '../../services/bookSplit.service.js'

/** The weekly re-check's own budget inside Themis's 60s per book: a first read of the histories can be slow. */
export const WEEKLY_CHECK_MS = 30_000
// Mode/account helpers live in a shared util (portfolioState needs them too, and importing
// them from here would be circular).
import { _firstAccountId, _deriveMode, _accountLabel, _virtualAccountNames } from '../../services/portfolioMode.util.js'

const LOG        = '[portfolioChat]'
// Exported: tradeCapture reads a portfolio's book doc to stamp origin metadata onto a trade.
//
// `portfolio_books`, renamed from `portfolio_chats` 2026-10-16 (unified-chat plan §1 q3): the document
// is the BOOK — lifecycle, mandate, thesis, reviews, fingerprint, Themis state. Its chat half (`messages`)
// is gone: Atlas's conversation is sealed onto the book (agent_contexts), and the old ones were moved there by
// scripts/migrate-unified-chat.mjs (phase 9, 2026-10-20). An existing database is renamed once by
// scripts/rename-portfolio-books.mjs.
export const COLLECTION = 'portfolio_books'

/** Every read and write here is keyed { portfolioId, userId } — one book per portfolio per user. */
export async function ensurePortfolioBookIndexes() {
    try {
        const db = await getDb()
        await db.collection(COLLECTION).createIndex({ portfolioId: 1, userId: 1 }, { unique: true })
    } catch (err) {
        logger.warn(LOG, 'ensurePortfolioBookIndexes failed', err.message)
    }
}

// Exported so a second writer of `nextReviewAt` (adoption stamps one at commit) schedules off the
// SAME cadence truth rather than its own copy of these three numbers.
export const CADENCE_MS = { weekly: 7 * 86400000, monthly: 30 * 86400000, quarterly: 90 * 86400000 }

/**
 * What a book with NO stated cadence is reviewed on.
 *
 * There were three answers to this in one file. `recordBook`'s $setOnInsert seeded 'weekly',
 * `completeReview` and the due readers fell back to 'weekly', and `getPortfolioLifecycle` — the read
 * Atlas renders its lifecycle block from — fell back to 'monthly'. So a book whose document has no
 * cadence was TOLD it was monthly and BOOKED in a week. The display has to agree with the clock, and
 * the clock is what the seed writes, so 'weekly' is the one answer.
 *
 * Adoption is not an exception to this: it STATES 'monthly' on the document at commit, because a
 * bank book is bought to be held, and a stated cadence is never a fallback.
 */
export const DEFAULT_CADENCE = 'weekly'

/** The window for a cadence, falling back to the default's for an unrecognised word. */
export const cadenceMs = (cadence) => CADENCE_MS[cadence] ?? CADENCE_MS[DEFAULT_CADENCE]

export const portfolioChatService = {
    recordBook,
    getChatState,
    deleteChatState,
    getPortfolioLifecycle,
    setPortfolioLifecycle,
    moveTranche,
    getPendingReviews,
    getMandate,
    setMandate,
    getThesis,
    setThesis,
    completeReview,
    captureFingerprint,
    computeReviewSignals,
    getPendingThemisChecks,
    loadStreamContext,
    persistStreamOutcome,
}

/**
 * Assemble the per-turn context the portfolio agent needs and resolve the effective mandate,
 * which is carried forward across turns: a fresh body mandate wins, then the stored one (edit/review). A
 * construction in progress keeps its mandate in Atlas's state on the session, not in a draft thread (phase 9).
 * Every fetch is best-effort. Returns { portfolioState, lifecycle, mandate, statedMandate, storedThesis }.
 */
async function loadStreamContext({ userId, portfolioId, isReviewMode, bodyMandate }) {
    const [portfolioState, lifecycle, storedMandate, storedThesis] = await Promise.all([
        // Position/P&L + workspace state is loaded whenever an EXISTING portfolio is open — a
        // scheduled review OR a normal update/edit — so Atlas can always see the live book it's
        // managing (mode, broker/account, per-position and total P&L). Construction (no portfolioId)
        // has no positions yet, so it stays null. The block's TITLE (review vs update) is what tells
        // the model whether to run the review sub-phases — see _buildPortfolioStateSection.
        portfolioId ? getPortfolioStateCached(portfolioId, userId).catch(() => null) : Promise.resolve(null),
        portfolioId ? getPortfolioLifecycle(portfolioId, userId).catch(() => null) : Promise.resolve(null),
        portfolioId ? getMandate(portfolioId, userId).catch(() => null) : Promise.resolve(null),
        portfolioId ? getThesis(portfolioId, userId).catch(() => null) : Promise.resolve(null),
    ])

    // ONE mandate now. `statedMandate` is what the user established WITH ATLAS, and it is also what
    // the prompt reads — the pair existed because a mandate could also be DERIVED from the intake
    // objective, which is gone (2026-08-05): what arrives now is the user's own opening message, which
    // Atlas reads as a message and answers in Phase 1.
    // `mandate` is kept as a separate name because every caller and the prompt block use it.
    const statedMandate = bodyMandate ?? storedMandate
    const mandate = statedMandate

    // In review mode, resolve the review-window delta (benchmark-relative return + regime shift)
    // against the stored fingerprint. Best-effort — a first review (no fingerprint) yields null.
    let reviewDelta = (isReviewMode && lifecycle?.lastFingerprint)
        ? await buildReviewDelta(lifecycle.lastFingerprint, portfolioState).catch(() => null)
        : null
    // M6: a review opens with WHAT TURNED since the last one - the doorbell's own triggers, read now (step 9).
    if (isReviewMode && portfolioId) {
        // Read once for the review, not on every turn of it (the whole trigger panel: coverage, the network, the book).
        const kept = _turned.get(portfolioId)
        let triggers = kept && Date.now() - kept.at < TURNED_KEEP_MS ? kept.triggers : null
        if (!triggers) {
            triggers = (await computeReviewSignals(portfolioId, userId, { weekly: false }).catch(() => ({ triggers: [] }))).triggers ?? []
            _turned.set(portfolioId, { at: Date.now(), triggers })
        }
        if (triggers.length) reviewDelta = { ...(reviewDelta ?? {}), turned: triggers }
    }

    return { portfolioState, lifecycle, mandate, statedMandate, storedThesis, reviewDelta }
}

/**
 * LIVE RISK (atlas-on-network.md §8, step 8) — R1 every read: the book's return index stepped forward and its high-water
 * mark kept on the record (`risk.track`), the fall from it against the mandate's limit. R3 once a WEEK (`risk.weeklyAt`):
 * the build's checks re-run on the live weights (the stresses, the stories, the core's band) and the industry / theme
 * caps. Only holdings IN POSITION count. → the triggers; the record is written as a side effect, best-effort.
 */
async function _liveRisk(portfolioId, userId, state, lifecycle, industries, now = Date.now(), { weekly: runWeekly = true } = {}) {
    if (!(Number(state?.totalNotional) > 0)) return []
    const mandate = await getMandate(portfolioId, userId).catch(() => null)
    const maxFall = maxFallOf(mandate)
    const risk = lifecycle?.risk ?? {}
    const track = stepTrack(risk.track ?? null, trackRows(state), now)
    const patch = { 'risk.track': track }
    const out = fallTriggers(track, maxFall)
    const standing = Array.isArray(risk.weekly) ? risk.weekly : []
    // `runWeekly` false (a review being opened): the stored findings stand in, the slow re-run waits for Themis's read.
    if (runWeekly && (!risk.weeklyAt || now - risk.weeklyAt >= WEEKLY_MS)) {
        const rows = liveRows(state)
        // Its OWN budget: a slow first read must not push the whole book's check past Themis's limit (the check would
        // fail every hour and its clock never advance). Out of time → skipped, tried again on the next daily read.
        const checks = rows.length ? await withTimeout(runChecks({ ideas: rows, cashShare: 0 }, { mandate }), WEEKLY_CHECK_MS, 'weekly limits').catch(err => {
            logger.warn(LOG, 'the weekly limits check ran out — next read', { portfolioId, error: err.message })
            return undefined
        }) : null
        if (checks !== undefined) {
            const shares = rows.map(r => ({ asset: r.asset, weight: r.allocationRatio }))
            const { cap } = capFor(mandate, shares, industries ?? {})
            const weekly = weeklyTriggers({ checks, capped: Number.isFinite(cap) ? industryOver(shares, industries ?? {}, cap) : [], maxFall, marked: rows.every(r => r.book?.part) })
            out.push(...weekly)
            patch['risk.weeklyAt'] = now
            patch['risk.weekly'] = weekly
        } else out.push(...standing)
    } else {
        // Between weekly runs the last run's findings STAND: said on every read until the next run clears them — or the
        // doorbell's signature would change each day they came and went, and ring the same breach twice a week.
        out.push(...standing)
    }
    await setPortfolioLifecycle(portfolioId, userId, patch).catch(() => null)
    return out
}

/** The holdings IN POSITION, as networkTriggers reads them (`{ asset, book }`). */
const _live = (state) => (state?.ideas ?? []).filter(i => ['long', 'short'].includes(i?.status)).map(i => ({ asset: i.asset, book: i.book ?? null }))

/**
 * The network's read for a book NOW (step 9): its holdings' views, its sleeves' and tagged preferences' baskets, the
 * market rows and the flags, on the book's window -> `{ snapshot, holdings, sectors }` (sectors = the held sector rows, for
 * the tranche pause too), or null when the network has no run or the book holds nothing. `industries` =
 * industryClassification of the holdings, when the caller already read it.
 */
async function networkRead(portfolioId, userId, state, industries = null) {
    const holdings = _live(state)
    if (!holdings.length) return null
    const mandate = await getMandate(portfolioId, userId).catch(() => null)
    const window = HORIZONS[normalizeHorizon(mandate?.horizon ?? null)]?.window ?? 'far'
    const syms = [...new Set(holdings.map(h => String(h.asset ?? '').toUpperCase()).filter(Boolean))]
    const prefs = mandate?.preferences ?? null
    const codes = [...holdings.map(h => h.book?.sleeve), ...[...(prefs?.want ?? []), ...(prefs?.avoid ?? [])].map(p => p?.code)].filter(Boolean)
    const [{ basketsAndMarket, networkViews, leadCall }, { readNetworkFlags }] = await Promise.all([
        import('../../services/situation/networkView.js'), import('../../services/situation/flags.js'),
    ])
    // A part that FAILED is not "nothing there": a snapshot made from it would become the baseline and re-ring everything
    // it missed. Any failure → no read (the caller keeps the previous snapshot). These reads swallow their own errors.
    const FAIL = Symbol('failed')
    const [read, views, flagDoc, cls] = await Promise.all([
        basketsAndMarket(codes), networkViews(syms), readNetworkFlags(null).catch(() => FAIL),
        industries ?? industryClassification(syms).catch(() => FAIL),
    ])
    if (!read || flagDoc === FAIL || cls === FAIL || Object.keys(views ?? {}).length === 0) return null
    // The held sectors — of the holdings IN POSITION only (the baseline and the doorbell must read the same set), and a
    // held sector ETF (XLK, XLE: no GICS code of its own) counts for its sector.
    const live = new Set(syms)
    const sectors = [...new Set([
        ...Object.entries(cls ?? {}).filter(([s]) => live.has(String(s).toUpperCase())).map(([, c]) => sectorRow(c?.code)),
        ...SECTOR_ROWS.filter(r => live.has(r.symbol)).map(r => r.code),
    ].filter(Boolean))]
    const snapshot = networkSnapshot({ window, as_of: read.as_of, holdings, views, baskets: read.baskets, market: read.market,
        flags: flagDoc?.flags ?? [], sectors, preferences: prefs, lead: leadCall })
    return { snapshot, holdings, sectors }
}

/**
 * Cheap pre-check for the scheduled-review nudge (S3, "pre-check only" model): compute the
 * review triggers for a due portfolio without running the LLM. Used by the monitor to enrich the
 * notification. Best-effort — returns empty triggers on any failure.
 *
 * @returns {Promise<{ triggers: Array }>}
 */
async function computeReviewSignals(portfolioId, userId, { weekly = true } = {}) {
    try {
        const [state, lifecycle] = await Promise.all([
            getPortfolioStateCached(portfolioId, userId).catch(() => null),
            getPortfolioLifecycle(portfolioId, userId).catch(() => null),
        ])
        const fingerprint = lifecycle?.lastFingerprint ?? null
        const delta = fingerprint ? await buildReviewDelta(fingerprint, state).catch(() => null) : null
        // Coverage-delta gate. Join each HELD name to its live coverage and to the research basis
        // frozen when we bought it, so the pure trigger fn can ask the only question that means
        // anything for a position: does our own revised price target still clear our own cost?
        // The crossing stays artifact-mediated (Themis reads coverage; Prometheus wrote it) — no
        // filtering on status here, because status is no longer where invalidation lives.
        const holdings = new Map()
        for (const i of (state?.ideas ?? [])) {
            const sym = String(i.asset ?? '').toUpperCase()
            if (sym && !holdings.has(sym)) holdings.set(sym, i)
        }
        let coverage = []
        if (holdings.size) {
            const rows = await coverageService.getCoverage().catch(() => [])
            coverage = (Array.isArray(rows) ? rows : [])
                .filter(c => holdings.has(String(c.symbol ?? '').toUpperCase()))
                .map(c => {
                    const h = holdings.get(String(c.symbol).toUpperCase())
                    return {
                        symbol:     c.symbol,
                        status:     c.status,
                        currentPt:  c.price_target?.value ?? null,      // live — the thing that moves
                        basisPt:    h?.researchBasis?.coveragePt ?? null, // frozen at entry
                        entryPrice: h?.entryPrice ?? null,               // what we actually paid
                    }
                })
        }
        // The book's industries — CLASSIFICATION ONLY (Pythia sleeps): the live-risk read and the network read take them.
        // Best-effort: an unreachable read means fewer checks, never a failed review.
        const industries = holdings.size ? await industryClassification([...holdings.keys()]).catch(() => null) : null
        const triggers = computeReviewTriggers({ state, fingerprint, delta, coverage })
        triggers.push(...await _liveRisk(portfolioId, userId, state, lifecycle, industries, Date.now(), { weekly }).catch(err => {
            logger.warn(LOG, 'live risk not read', err.message)
            return []
        }))
        // STEP 9 (M1-M4, P4): the network's calls on what the book holds, against the snapshot the last review kept. A book
        // with no snapshot yet (built before this, or its window changed) gets one now - the baseline - and says nothing.
        const net = await withTimeout(networkRead(portfolioId, userId, state, industries), NETWORK_READ_MS, 'network read').catch(err => {
            logger.warn(LOG, 'the network read failed - no network triggers this time', err.message)
            return null
        })
        if (net?.snapshot) {
            const then = fingerprint?.network ?? null
            if (!then || then.window !== net.snapshot.window) {
                // No fingerprint at all: write one holding only the baseline (a dotted write into a null field fails).
                const seed = fingerprint ? { 'lastFingerprint.network': net.snapshot } : { lastFingerprint: { network: net.snapshot } }
                await setPortfolioLifecycle(portfolioId, userId, seed).catch(() => null)
            } else {
                triggers.push(...networkTriggers(then, net.snapshot, net.holdings))
                // What the book holds now and the baseline does not know joins it at today's call (a later tranche, an
                // add that filled after the close) — watched from its next change, not left unwatched until the next review.
                const grown = absorbNew(then, net.snapshot)
                if (grown) await setPortfolioLifecycle(portfolioId, userId, { 'lastFingerprint.network': grown }).catch(() => null)
            }
        }
        // M3: the core's yearly review, every January.
        const yearly = coreYearly({ hasCore: (net?.holdings ?? _live(state)).some(h => partOf(h) === 'core'),
            startedAt: lifecycle?.entrySchedule?.startedAt ?? lifecycle?.savedAt ?? null, coreReviewedAt: lifecycle?.coreReviewedAt ?? null })
        if (yearly) triggers.push(yearly)
        // High first, then medium, the notes last: the card names the first few.
        const order = { high: 0, medium: 1, note: 2 }
        triggers.sort((x, y) => (order[x.severity] ?? 1) - (order[y.severity] ?? 1))
        return { triggers, sectors: net?.sectors ?? [] }
    } catch (err) {
        logger.warn(LOG, 'computeReviewSignals failed', err.message)
        return { triggers: [] }
    }
}

/**
 * Resolve the current benchmark price + macro read and diff them against a stored fingerprint.
 * Both fetches are cached (benchmark ~3s, macro 1h) and best-effort. Returns a reviewDelta or null.
 */
async function buildReviewDelta(fingerprint, state) {
    const [benchmarkNowPrice, macroNow] = await Promise.all([
        fingerprint.benchmark?.ticker ? getFmpQuote(fingerprint.benchmark.ticker).catch(() => null) : Promise.resolve(null),
        getMacroRaw().catch(() => null),
    ])
    return computeReviewDelta({ fingerprint, state, benchmarkNowPrice, macroNow })
}

/**
 * Fire-and-forget persistence after a portfolio stream turn: persist an emitted mandate (edit), and a captured
 * thesis (construction/edit only — in review mode a thesis change persists only on accepted rebalance). The
 * conversation itself is the session's (unified chat); the old draft-thread write went in phase 9. The caller
 * gates this on the client still listening (!aborted).
 */
function persistStreamOutcome({ userId, portfolioId, isReviewMode, mandate, storedThesis, result }) {
    if (result.mandate && portfolioId) {
        setMandate(portfolioId, userId, result.mandate)
            .then(r => { if (!r.ok) logger.warn(LOG, 'setMandate returned not-ok, mandate may not be persisted') })
            .catch(err => logger.warn(LOG, 'setMandate unexpected error', err))
    }
    if (result.thesis && portfolioId && !isReviewMode) {
        setThesis(portfolioId, userId, result.thesis, storedThesis ? 'mandate-edit' : 'construction')
            .catch(err => logger.warn(LOG, 'setThesis unexpected error', err))
    }
}

/**
 * A new book's document — its lifecycle defaults (on first write) and the mandate the user established with Atlas.
 * It was `saveChatState` and wrote the old panel's `messages` too; the conversation is sealed onto the book now
 * (agent_contexts), so nothing here writes it (phase 9, 2026-10-20 — a new book was still getting `messages: []`).
 */
async function recordBook(portfolioId, userId, mandate = null) {
    try {
        const db = await getDb()
        const setFields = { portfolioId, userId, savedAt: Date.now() }
        if (mandate && typeof mandate === 'object') setFields.mandate = mandate
        // M3: the tactical part's clock by the horizon (weekly under a year, monthly longer); no horizon, the default.
        const cadence = HORIZONS[normalizeHorizon(mandate?.horizon ?? null)]?.cadence ?? DEFAULT_CADENCE
        await db.collection(COLLECTION).findOneAndUpdate(
            { portfolioId, userId },
            {
                $set: setFields,
                // Lifecycle defaults — only written when the doc is first created.
                $setOnInsert: {
                    reviewCadence: cadence,
                    nextReviewAt:  Date.now() + cadenceMs(cadence),
                    lastReviewAt:  null,
                    reviewHistory: [],
                },
            },
            { upsert: true }
        )
        // The book is usually recorded FIRST without its mandate (createBook), and the mandate arrives here after — when
        // $setOnInsert has already written the default clock. Until the first review (the only place a user picks a
        // cadence) the clock is the horizon's, so it is set here; a reviewed book keeps whatever it has.
        if (mandate?.horizon && cadence !== DEFAULT_CADENCE) {
            await db.collection(COLLECTION).updateOne(
                { portfolioId, userId, lastReviewAt: null, reviewCadence: DEFAULT_CADENCE },
                { $set: { reviewCadence: cadence, nextReviewAt: Date.now() + cadenceMs(cadence) } },
            )
        }
        logger.info(LOG, 'Book recorded', { portfolioId })
        return { ok: true }
    } catch (err) {
        logger.error(LOG, 'Failed to record the book', err)
        return { ok: false }
    }
}

async function deleteChatState(portfolioId, userId) {
    try {
        const db = await getDb()
        const r = await db.collection(COLLECTION).deleteOne({ portfolioId, userId })
        logger.info(LOG, 'Chat state deleted', { portfolioId, deleted: r.deletedCount })
        // `deleted` says whether THIS user's book was there: a portfolioId that is someone else's (or
        // already gone) deletes nothing, and the caller must not treat that as the book being deleted.
        return { ok: true, deleted: r.deletedCount ?? 0 }
    } catch (err) {
        logger.error(LOG, 'Failed to delete chat state', err)
        return { ok: false }
    }
}

async function getChatState(portfolioId, userId) {
    try {
        const db  = await getDb()
        // Exclude lastFingerprint: it's internal review-delta state (carries per-holding
        // conviction.score, which is never surfaced to the client) — not for the chat-state payload.
        const doc = await db.collection(COLLECTION).findOne({ portfolioId, userId }, { projection: { lastFingerprint: 0 } })
        if (!doc) return null
        return stripId(doc)
    } catch (err) {
        logger.error(LOG, 'Failed to get chat state', err)
        return null
    }
}

async function getPortfolioLifecycle(portfolioId, userId) {
    try {
        const db  = await getDb()
        const doc = await db.collection(COLLECTION).findOne(
            { portfolioId, userId },
            { projection: { reviewCadence: 1, nextReviewAt: 1, lastReviewAt: 1, reviewHistory: 1, lastFingerprint: 1, entrySchedule: 1, risk: 1, savedAt: 1, coreReviewedAt: 1 } }
        )
        if (!doc) return null
        return {
            reviewCadence:   doc.reviewCadence ?? DEFAULT_CADENCE,
            nextReviewAt:    doc.nextReviewAt  ?? null,
            lastReviewAt:    doc.lastReviewAt  ?? null,
            reviewHistory:   doc.reviewHistory ?? [],
            lastFingerprint: doc.lastFingerprint ?? null,
            // Step 7 / 8 (atlas-on-network.md 6d, §8): the tranches still to come and the live risk read — the review sees both.
            entrySchedule:   doc.entrySchedule ?? null,
            risk:            doc.risk ?? null,
            // Step 9 (M3): when the book was recorded, and when its core last had its yearly review.
            savedAt:         doc.savedAt ?? null,
            coreReviewedAt:  doc.coreReviewedAt ?? null,
        }
    } catch (err) {
        logger.error(LOG, 'Failed to get portfolio lifecycle', err)
        return null
    }
}

async function setPortfolioLifecycle(portfolioId, userId, patch) {
    try {
        const db = await getDb()
        await db.collection(COLLECTION).updateOne(
            { portfolioId, userId },
            { $set: patch },
            { upsert: true }
        )
        return { ok: true }
    } catch (err) {
        logger.error(LOG, 'Failed to set portfolio lifecycle', err)
        return { ok: false }
    }
}

/**
 * Move one tranche of the book's entry schedule (entrySchedule.service) from one of `from` to the fields in `set` —
 * ATOMICALLY: the filter names the status it leaves, so two Confirms cannot both place it. → the tranche as it now
 * stands, or null when it was not in one of `from` (already placed, put off, never rung).
 */
async function moveTranche(portfolioId, userId, n, from, set) {
    try {
        const db = await getDb()
        const $set = Object.fromEntries(Object.entries(set).map(([k, v]) => [`entrySchedule.tranches.$.${k}`, v]))
        const doc = await db.collection(COLLECTION).findOneAndUpdate(
            { portfolioId, userId, 'entrySchedule.tranches': { $elemMatch: { n: Number(n), state: { $in: from } } } },
            { $set },
            { returnDocument: 'after', projection: { entrySchedule: 1 } },
        )
        const row = doc?.value !== undefined ? doc.value : doc
        return row?.entrySchedule?.tranches?.find(x => x.n === Number(n)) ?? null
    } catch (err) {
        logger.error(LOG, 'Failed to move a tranche', err)
        return null
    }
}

// `addReviewHistoryEntry` lived here and had no caller anywhere — backend, tests or frontend. The
// per-book narrative it would have written was superseded by the FINGERPRINT (`lastFingerprint` +
// computeReviewDelta): a review now diffs the book against a compact "then" snapshot rather than
// reading back a list of summaries, and the per-holding trajectory is snapshotConvictions'.
//
// The FIELD stays. `_buildLifecycleSection` renders the last three entries when a book has any, and
// documents written before the fingerprint landed may still carry them — so the read degrades to
// nothing rather than breaking, and no book loses a history it already has. Nothing writes one now.

async function getMandate(portfolioId, userId) {
    try {
        const db  = await getDb()
        const doc = await db.collection(COLLECTION).findOne(
            { portfolioId, userId },
            { projection: { mandate: 1 } }
        )
        return doc?.mandate ?? null
    } catch (err) {
        logger.error(LOG, 'Failed to get mandate', err)
        return null
    }
}

async function setMandate(portfolioId, userId, mandate) {
    try {
        const db = await getDb()
        // A rewritten mandate keeps the forecast CODE on a preference it repeats without one (P4 watches the code; a
        // mandate block written again without it would silently stop the watch).
        if (mandate?.preferences) {
            const stored = (await db.collection(COLLECTION).findOne({ portfolioId, userId }, { projection: { 'mandate.preferences': 1 } }))?.mandate?.preferences
            mandate = { ...mandate, preferences: keepPreferenceCodes(mandate.preferences, stored) }
        }
        await db.collection(COLLECTION).updateOne(
            { portfolioId, userId },
            { $set: { mandate } }
        )
        return { ok: true }
    } catch (err) {
        logger.error(LOG, 'Failed to set mandate', err)
        return { ok: false }
    }
}

// ─── The due-book readers, and the one read they share ──────────────────────────
//
// Two questions are asked of this collection on a clock — "which books are due a scheduled review"
// and "which in-position books are due a Themis wake" — and they are genuinely different questions:
// different due clause, different scope, different gate. What they are NOT different about is what a
// due book has to come back AS: a display name, the workspace it trades in, and a labelled account,
// all of which live on the book's holdings rather than on its chat doc.
//
// So the META READ is shared (one aggregate shape, one account-name resolve, one row shape) and the
// JUDGMENT stays with each caller — which is the same split the notification transport takes.

/** The fields a due book carries from its holdings. `liveCount` only when the caller gates on it. */
function _metaStage(portfolioIds, { scopeToUser = null, withLiveCount = false } = {}) {
    return [
        // The Themis sweep runs across every user, so it does NOT scope; the route-facing read does.
        { $match: scopeToUser
            ? { portfolioId: { $in: portfolioIds }, userId: scopeToUser }
            : { portfolioId: { $in: portfolioIds } } },
        { $sort:  { createdAt: 1 } },
        { $group: {
            _id:           '$portfolioId',
            portfolioName: { $first: '$portfolioName' },
            broker:        { $first: '$broker' },
            mainAccountId: { $first: '$mainAccountId' },
            accounts:      { $first: '$accounts' },
            // How many holdings are actually open. Only Themis asks — it monitors in-position books.
            ...(withLiveCount
                ? { liveCount: { $sum: { $cond: [{ $in: ['$status', LIVE_POSITION] }, 1, 0] } } }
                : {}),
        } },
    ]
}

/**
 * Resolve the per-book meta for a page of due chat docs: one representative idea per portfolio
 * carries the display name plus the broker/account the whole batch was saved under (paper/live/
 * manual is a uniform per-batch mode, applied at save time, so the first idea speaks for the batch),
 * and virtual accounts are resolved to their user-facing names once per user.
 *
 * @returns {Promise<{ metaMap: object, nameByAccount: object }>}
 */
async function _bookMeta(db, docs, opts = {}) {
    const metaRows = await db.collection(ENTITIES)
        .aggregate(_metaStage(docs.map(d => d.portfolioId), opts))
        .toArray()
    return {
        metaMap:       Object.fromEntries(metaRows.map(r => [r._id, r])),
        // Live accounts fall back to their raw account id (the broker login number).
        nameByAccount: await _virtualAccountNames(docs.map(d => d.userId)),
    }
}

/** One due book, in the shape both readers answer with. Pure. */
function _bookRow(doc, meta, nameByAccount) {
    const accountId = meta.mainAccountId ?? _firstAccountId(meta.accounts)
    const mode      = _deriveMode(meta.broker, accountId)
    return {
        portfolioId:   doc.portfolioId,
        userId:        doc.userId,
        portfolioName: meta.portfolioName ?? 'Portfolio',
        mode,
        account:       _accountLabel(mode, accountId, nameByAccount, meta.broker),
        accountId:     accountId ?? null,
        reviewCadence: doc.reviewCadence ?? DEFAULT_CADENCE,
        nextReviewAt:  doc.nextReviewAt ?? null,
        lastReviewAt:  doc.lastReviewAt ?? null,
        notifiedAt:    doc.notifiedAt   ?? null,
    }
}

/**
 * Returns portfolios due for review (nextReviewAt <= now), with portfolioName
 * resolved from the ideas collection.
 */
async function getPendingReviews(userId) {
    try {
        const db    = await getDb()
        const query = userId
            ? { userId, nextReviewAt: { $lte: Date.now() } }
            : { nextReviewAt: { $lte: Date.now() } }
        const docs = await db.collection(COLLECTION)
            .find(query)
            .project({ portfolioId: 1, userId: 1, reviewCadence: 1, nextReviewAt: 1, lastReviewAt: 1, notifiedAt: 1 })
            .toArray()

        if (!docs.length) return []

        const { metaMap, nameByAccount } = await _bookMeta(db, docs, { scopeToUser: userId ?? null })
        return docs.map(d => _bookRow(d, metaMap[d.portfolioId] ?? {}, nameByAccount))
    } catch (err) {
        logger.error(LOG, 'Failed to get pending reviews', err)
        return []
    }
}

/**
 * In-position books due for a Themis wake. Anchored on the Themis EOD clock (`themis.next_check_at`,
 * epoch ms — distinct from the scheduled-review clock `nextReviewAt`): a book is due when that clock
 * is missing (never checked) or has passed. Each candidate is joined to the `entities` collection for
 * display meta AND a live-holding count, then FILTERED to books that actually hold a position
 * (liveCount ≥ 1) — Themis only monitors in-position books. Returns the lifecycle + Themis sub-state
 * the monitor needs to evaluate both gates and re-lease the clock. Empty on no due books / failure.
 */
async function getPendingThemisChecks(now = Date.now()) {
    try {
        const db   = await getDb()
        const docs = await db.collection(COLLECTION)
            .find({ $or: [
                { 'themis.next_check_at': null },
                { 'themis.next_check_at': { $exists: false } },
                { 'themis.next_check_at': { $lte: now } },
            ] })
            .project({ portfolioId: 1, userId: 1, reviewCadence: 1, nextReviewAt: 1, lastReviewAt: 1, notifiedAt: 1, themis: 1, entrySchedule: 1, 'mandate.horizon': 1 })
            .toArray()

        if (!docs.length) return []

        // No user scope: this is the monitor's cross-user sweep, unlike the route-facing read above.
        const { metaMap, nameByAccount } = await _bookMeta(db, docs, { withLiveCount: true })

        return docs.map(d => {
            const meta = metaMap[d.portfolioId] ?? {}
            if ((meta.liveCount ?? 0) < 1) return null   // not in position → invisible to Themis
            // The Themis sub-state rides ON TOP of the shared row rather than inside it: the
            // scheduled-review reader has no use for it, and its clock is a different clock.
            return { ..._bookRow(d, meta, nameByAccount), themis: d.themis ?? null, entrySchedule: d.entrySchedule ?? null, mandate: d.mandate?.horizon ? { horizon: d.mandate.horizon } : null }
        }).filter(Boolean)
    } catch (err) {
        logger.error(LOG, 'Failed to get pending Themis checks', err)
        return []
    }
}

/**
 * Capture the portfolio's compact "then" fingerprint (book value, benchmark price, regime,
 * per-holding weight+conviction) and store it as `lastFingerprint`. Read by the next review to
 * compute deltas (benchmark-relative return, regime shift). Best-effort — never throws; a failed
 * capture just means the next review has no baseline. Called at construction and review completion.
 *
 * @param {'construction'|'review'} reason
 */
async function captureFingerprint(portfolioId, userId, reason) {
    try {
        const [state, mandate, macroRaw] = await Promise.all([
            getPortfolioStateCached(portfolioId, userId).catch(() => null),
            getMandate(portfolioId, userId).catch(() => null),
            getMacroRaw().catch(() => null),
        ])

        let benchmark = null
        const tk = benchmarkTicker(mandate?.benchmark)
        if (tk) {
            const price = await getFmpQuote(tk).catch(() => null)
            benchmark = { ticker: tk, price: Number.isFinite(price) ? price : null }
        }

        const fingerprint = buildFingerprint({ reason, state, macroRaw, benchmark })
        // The network's calls as they stand at this review - the baseline the doorbell's network triggers diff against
        // (M2's ratchet). An unreadable network keeps the previous snapshot rather than storing "no calls". networkRead
        // reads the holdings' industries itself.
        const net = await networkRead(portfolioId, userId, state).catch(() => null)
        fingerprint.network = net?.snapshot ?? (await getPortfolioLifecycle(portfolioId, userId).catch(() => null))?.lastFingerprint?.network ?? null
        await setPortfolioLifecycle(portfolioId, userId, { lastFingerprint: fingerprint })
        logger.info(LOG, 'fingerprint captured', { portfolioId, reason, benchmark: tk ?? null, bookValue: fingerprint.bookValue })
        return fingerprint
    } catch (err) {
        logger.warn(LOG, 'captureFingerprint failed', err.message)
        return null
    }
}

// ─── Portfolio thesis ─────────────────────────────────────────────────────────
// The explicit portfolio-level intent the weekly review validates drift against:
// strategy rationale + target exposures. Mandate stays its own field; the thesis
// is the strategy layer on top of it. Versioned so we can enforce validate-weekly
// / rewrite-only-on-deliberate-change (never auto-synced to drift).

async function getThesis(portfolioId, userId) {
    try {
        const db  = await getDb()
        const doc = await db.collection(COLLECTION).findOne(
            { portfolioId, userId },
            { projection: { thesis: 1 } }
        )
        return doc?.thesis ?? null
    } catch (err) {
        logger.error(LOG, 'Failed to get thesis', err)
        return null
    }
}

// reason: 'construction' | 'mandate-edit' | 'accepted-rebalance'. Bumps version and
// stamps updatedAt/updatedReason; preserves prior fields when a partial patch is given.
async function setThesis(portfolioId, userId, thesis, reason = 'construction') {
    try {
        const db   = await getDb()
        const prev = await db.collection(COLLECTION).findOne(
            { portfolioId, userId },
            { projection: { thesis: 1 } }
        )
        const next = {
            strategy:        typeof thesis?.strategy === 'string' ? thesis.strategy : (prev?.thesis?.strategy ?? null),
            targetExposures: Array.isArray(thesis?.targetExposures) ? thesis.targetExposures : (prev?.thesis?.targetExposures ?? []),
            version:         ((prev?.thesis?.version) ?? 0) + 1,
            updatedAt:       Date.now(),
            updatedReason:   reason,
        }
        await db.collection(COLLECTION).updateOne(
            { portfolioId, userId },
            { $set: { thesis: next } },
            { upsert: true }
        )
        logger.info(LOG, 'Thesis updated', { portfolioId, version: next.version, reason })
        // At construction, seed the baseline fingerprint so the FIRST review has a "then" to
        // delta against (regime + benchmark + target weights). Fire-and-forget.
        if (reason === 'construction') captureFingerprint(portfolioId, userId, 'construction').catch(() => {})
        return { ok: true, thesis: next }
    } catch (err) {
        logger.error(LOG, 'Failed to set thesis', err)
        return { ok: false }
    }
}

// Bump the schedule forward after a review is completed/dismissed: stamp lastReviewAt,
// advance nextReviewAt by the cadence, and clear notifiedAt so the next cycle can notify.
/** Preferences written again → the stored code carried onto the same `what` + `kind` when the new one has none. Pure. */
export function keepPreferenceCodes(next, stored) {
    const key = (p) => `${String(p?.kind ?? '').toLowerCase()}|${String(p?.what ?? '').toLowerCase().trim()}`
    const codes = new Map([...(stored?.want ?? []), ...(stored?.avoid ?? [])].filter(p => p?.code).map(p => [key(p), p.code]))
    const fill = (xs) => (Array.isArray(xs) ? xs.map(p => (p && !p.code && codes.has(key(p)) ? { ...p, code: codes.get(key(p)) } : p)) : xs)
    return { ...next, want: fill(next?.want), avoid: fill(next?.avoid) }
}

/**
 * `outcome` 'dismissed' (the user skipped the card): the clock advances and nothing else — it is not the review. Not the
 * core's yearly one, not a new baseline for the network's calls, and the doorbell's memory stays (Roy 2026-12-02:
 * "dismiss counts as nothing"). A review that was done clears the doorbell's memory, so a condition that comes back
 * after it rings again.
 */
async function completeReview(portfolioId, userId, { outcome = 'reviewed' } = {}) {
    const done = outcome !== 'dismissed'
    try {
        const db  = await getDb()
        const doc = await db.collection(COLLECTION).findOne(
            { portfolioId, userId },
            { projection: { reviewCadence: 1, savedAt: 1, coreReviewedAt: 1, 'entrySchedule.startedAt': 1 } }
        )
        const cadence = doc?.reviewCadence ?? DEFAULT_CADENCE
        const now     = Date.now()
        const next    = now + cadenceMs(cadence)
        // M3: a review closed while the core's yearly one was due IS that review (its card asked for it): this year's is done.
        const yearly  = done && coreYearlyDue({ startedAt: doc?.entrySchedule?.startedAt ?? doc?.savedAt ?? null, coreReviewedAt: doc?.coreReviewedAt ?? null, now })
        await db.collection(COLLECTION).updateOne(
            { portfolioId, userId },
            { $set: { lastReviewAt: now, nextReviewAt: next, notifiedAt: null, ...(yearly ? { coreReviewedAt: now } : {}), ...(done ? { 'themis.last_event_sig': null } : {}) } }
        )
        _turned.delete(portfolioId)
        logger.info(LOG, 'Review completed', { portfolioId, nextReviewAt: next })
        // Snapshot the book AS OF this review — the "then" the NEXT review deltas against.
        // Fire-and-forget so review completion stays snappy.
        if (done) captureFingerprint(portfolioId, userId, 'review').catch(() => {})
        return { ok: true, nextReviewAt: next }
    } catch (err) {
        logger.error(LOG, 'Failed to complete review', err)
        return { ok: false }
    }
}
