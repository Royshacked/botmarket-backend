import { getDb }                             from '../providers/mongodb.provider.js'
import { LIVE_POSITION, PRE_ENTRY, STATUS } from './entity/vocabulary.js'
import { ENTITIES }                          from './entity/entityCollection.js'
import { brokerService }                     from '../api/broker/broker.service.js'
import { getEarningsCalendarRaw, getSectorRaw } from '../providers/fmp.provider.js'
import { createTtlCache }                    from './ttlCache.util.js'
import { logger }                            from './logger.service.js'
import { resolveMode }                       from './venue.resolve.service.js'
import { earningsWindow, earningsBySymbol }  from './earningsWindow.util.js'
import { _firstAccountId, _deriveMode, _accountLabel, _virtualAccountNames, BROKER_LABELS } from './portfolioMode.util.js'

const LOG = '[portfolioState]'

const LIVE_STATUSES    = new Set(LIVE_POSITION)
const PENDING_STATUSES = new Set([...PRE_ENTRY, STATUS.HIT])

// ── Short-TTL snapshot cache ──────────────────────────────────────────────
// A review conversation sends several follow-up turns. Recomputing the state
// each turn repeats broker getPositions + FMP calls AND re-sends a freshly
// timestamped block that can never be prompt-cached. Snapshotting for a few
// minutes both kills the repeated round-trips and makes the dynamic context
// byte-identical across turns so it can sit behind a cache_control breakpoint.
// Bounded so a long-lived process can't accumulate one entry per portfolio×user
// forever — snapshots hold positions + quotes, so they are not small.
const STATE_TTL_MS = 5 * 60 * 1000
const _stateCache  = createTtlCache({ ttlMs: STATE_TTL_MS, max: 200 })   // `${portfolioId}|${userId}` → state

/**
 * Cached wrapper around computePortfolioState. Returns the same snapshot for up
 * to STATE_TTL_MS so review follow-ups reuse it (prices frozen for the window).
 */
export async function getPortfolioStateCached(portfolioId, userId) {
    const key = `${portfolioId}|${userId}`
    const hit = _stateCache.get(key)
    if (hit) {
        logger.info(LOG, 'snapshot cache hit', { portfolioId })
        return hit.state
    }
    // Wrapped in an object because computePortfolioState returns NULL for an empty
    // portfolio, and a bare null would read back as a cache miss — re-querying Mongo
    // on every turn. The wrapper keeps the stored value truthy so null is cached too.
    const state = await computePortfolioState(portfolioId, userId)
    _stateCache.set(key, { state })
    return state
}

/** Drop a cached snapshot — call when the portfolio changes out-of-band. */
export function invalidatePortfolioState(portfolioId, userId) {
    _stateCache.delete(`${portfolioId}|${userId}`)
}

/**
 * The same, keyed off the DOCUMENT that changed: a holding IS an idea carrying a `portfolioId`, so
 * every write to one is a write to a book. The one call each holding write makes; a doc with no
 * book is a no-op.
 *
 * Until 2026-09-16 only the review paths invalidated, and it did not matter: the client sent the
 * book's holdings with every Atlas turn, fresh, and the prompt read those. §4 made this snapshot
 * the ONLY description of the book — which left a holding deleted or resized from the ideas list
 * (or adopt's correct/remove) standing in Atlas's prompt, itemId and all, for up to five minutes.
 * The change Atlas then proposed against it came back `not_found` — the very failure §4 set out
 * to close, reachable through freshness instead of an empty list.
 */
export function invalidatePortfolioStateFor(doc) {
    if (doc?.portfolioId) invalidatePortfolioState(doc.portfolioId, doc.userId)
}

/**
 * The user's portfolios — just the books, newest first. No prices, no broker calls.
 *
 * Until now only the CLIENT could answer "which portfolios do I have": it derives the list by
 * grouping ideas on portfolioId (botmarket-frontend tradeIdea.utils.js `portfoliosFromIdeas`).
 * That makes it a general app fact with no server-side home, so anything else that needs it —
 * a chat report, a future route, a mobile client — would have written its own copy. It lives
 * here because this module already owns the read-side truth about a portfolio; enumerating the
 * books is the same mechanism one level up.
 *
 * Deliberately CHEAP. `computePortfolioState` costs a broker `getPositions` plus FMP round-trips
 * per book; doing that inside an enumeration would put N of them behind one question. Names and
 * counts come from the projection alone — per-book P&L stays an explicit second read.
 *
 * The sort matches the client's (`savedAt` desc) so the two orderings never disagree.
 *
 * @returns {Promise<Array<{portfolioId, name, holdings, savedAt, statuses}>>}
 */
export async function listPortfolios(userId) {
    if (!userId) return []
    const db = await getDb()
    const rows = await db.collection(ENTITIES)
        .find(
            { userId, portfolioId: { $ne: null } },
            // The venue fields ride along so a book can be scoped to the workspace it belongs to.
            // Free — same document, same query — and without them a book is the one watched kind
            // with nothing to scope BY, so paper books listed alongside real-money ones.
            { projection: { _id: 0, portfolioId: 1, portfolioName: 1, savedAt: 1, status: 1, asset: 1, mode: 1, broker: 1, mainAccountId: 1, accounts: 1 } },
        )
        .toArray()

    const books = new Map()
    for (const row of rows) {
        // `$ne: null` already excludes both null and a missing field; this catches the empty
        // string, which would otherwise group every unassigned holding into one nameless book.
        if (!row.portfolioId) continue
        let book = books.get(row.portfolioId)
        if (!book) {
            book = { portfolioId: row.portfolioId, name: row.portfolioName || 'Portfolio', holdings: 0, savedAt: row.savedAt ?? 0, statuses: {}, symbols: [], modes: [] }
            books.set(row.portfolioId, book)
        }
        book.holdings++
        // A count per status, so a reader can say "4 held, 2 waiting" without a second query.
        if (row.status) book.statuses[row.status] = (book.statuses[row.status] ?? 0) + 1
        // The names in the book. Free here (already projected) and it is what an events lookup
        // joins against — without it every caller wanting "what's coming up on my holdings" would
        // re-query the same documents.
        if (row.asset && !book.symbols.includes(row.asset)) book.symbols.push(row.asset)
        // Keep the newest savedAt in the book, so ordering matches the client's newest-first.
        if ((row.savedAt ?? 0) > book.savedAt) book.savedAt = row.savedAt ?? 0
        // Which workspace(s) this book has holdings in. A SET rather than one value because a book
        // is normally uniform — the venue is chosen once at save — but appending to the same
        // portfolioId across a workspace switch produces a mixed one, and the frontend already
        // shows such a book in each workspace it has holdings in (the ideas are filtered, so the
        // groups rebuild per mode). Listing it in only one would make the other half unreachable.
        // NOTE: `holdings` stays the TOTAL across modes, so a mixed book over-counts in each — the
        // same approximation the client makes, and mixed books remain a deferred edge case.
        const mode = resolveMode(row)
        if (!book.modes.includes(mode)) book.modes.push(mode)
    }

    return [...books.values()].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
}

// The one query that reads a book's holdings, and the one place ownership is enforced on them.
// A portfolio is not a document — it exists as the items carrying its id — so "get the portfolio"
// is this, and every caller that needs the book's rows comes through here rather than writing the
// find() again with its own idea of what `{ portfolioId, userId }` means.
//
// The projection is the caller's business, not the query's: the state computation wants a narrow
// slice it can afford to recompute per turn, while a client opening the book for review needs the
// whole document (conditions, quantities, accounts). Same rows, same authorization, different cut.
// `db` is injectable for the same reason _exitItem takes its gate: so the query's scoping can be
// asserted without a live connection.
export async function listPortfolioItems(portfolioId, userId, { projection = null, db = null } = {}) {
    const conn = db ?? await getDb()
    return conn.collection(ENTITIES)
        .find({ portfolioId, userId })
        .project(projection ?? { _id: 0 })
        .toArray()
}

// What computePortfolioState reads. Narrow on purpose — see listPortfolioItems.
//
// `conviction_history` earns its place despite the narrowness: `_lastConviction` reads it, and
// without it `convictionPrev` was null on every holding — which silently switched OFF the
// conviction trigger (portfolioReview.util, the one it calls the highest-signal early warning) and
// the "(was medium)" trend in the prompt. snapshotConvictions had been writing the array on every
// review close the whole time. Capped at 12 entries by the writer, so it is cheap to carry.
//
// `quantity` + the two condition arrays are here because this block is now the ONLY rendering of the
// book. It used to have a twin — an EDIT MODE block built from the ideas list the CLIENT sent — and
// carrying those fields is what let that twin go.
//
// `rebalance_history` is the SECOND writer-without-reader found in this collection, and it failed
// the same way conviction_history did. originRegistry appends to it every time a user cancels a
// queued change, explicitly so the next review can see the refusal — its comment: "Atlas proposes
// from the book's current state, so a cancelled trim is invisible to it and comes back next week
// identically — the user says no, and the desk asks again, which reads as not listening." Nothing
// read it. Capped at 12 by the writer.
//
// EXPORTED so a test can assert it covers every field the mappers below read. That coverage is the
// invariant this bug broke, and an invariant no check enforces is a comment: a projection that
// silently omits a field does not fail, it just reads null forever.
export const STATE_PROJECTION = { id: 1, asset: 1, direction: 1, allocationRatio: 1, quantity: 1, conviction: 1, conviction_history: 1, rebalance_history: 1, notes: 1, status: 1, type: 1, activatedAt: 1, entry_conditions: 1, stop_conditions: 1, brokerOrders: 1, portfolioName: 1, broker: 1, mainAccountId: 1, accounts: 1, research_basis: 1, book: 1 }

/**
 * Compute the live state of a portfolio: actual weights, drift vs target,
 * unrealized P&L, thesis age, and upcoming earnings per holding.
 *
 * Live ideas (long/short) are matched to open broker positions.
 * Pending ideas (looking/waiting/resting/hit) are included with what is known.
 *
 * Returns null when no ideas exist for the given portfolioId.
 *
 * @param {string} portfolioId
 * @param {string} userId
 * @returns {Promise<object|null>}
 */
export async function computePortfolioState(portfolioId, userId) {
    const ideas = await listPortfolioItems(portfolioId, userId, { projection: STATE_PROJECTION })

    if (!ideas.length) return null

    const liveIdeas    = ideas.filter(i => LIVE_STATUSES.has(i.status))
    const pendingIdeas = ideas.filter(i => PENDING_STATUSES.has(i.status))
    const portfolioName = ideas[0]?.portfolioName ?? null

    // ── Fetch broker positions (one call per broker, spans all accounts) ───────
    const brokersNeeded = new Set()
    for (const idea of liveIdeas) {
        for (const link of (idea.brokerOrders ?? [])) {
            if (link.positionId && link.broker) brokersNeeded.add(link.broker)
        }
    }

    const positionsByBroker = {}
    await Promise.all([...brokersNeeded].map(async broker => {
        try {
            positionsByBroker[broker] = await brokerService.getPositions(broker, userId)
        } catch (err) {
            logger.warn(LOG, `getPositions failed broker=${broker}`, err.message)
            positionsByBroker[broker] = []
        }
    }))

    // ── Match positions → ideas, accumulate notional and P&L ──────────────────
    let totalNotional = 0
    let totalPnl      = 0
    // Every position this book claims, and every account it holds them in — read back below to find
    // what ELSE sits in those accounts (sharedAccountExposure).
    const matchedKeys  = new Set()
    const bookAccounts = new Set()

    const liveStates = liveIdeas.map(idea => {
        let notional        = 0
        let pnlSum          = 0
        // WEIGHTED sums, over the position's own size. A holding can span several positions — a
        // multi-account book, or a scale-in on a hedging venue that opened a sibling — and a plain
        // mean of their prices answers "what did I pay" wrong the moment the slices differ in size:
        // 10 @ 987 plus 3 @ 1018 is 994.42, not 1002.82. It feeds pnlPct and the entry price the
        // coverage gate holds its own revised target against, so the error is not cosmetic.
        let entryValueSum   = 0
        let currentValueSum = 0
        let volumeSum       = 0
        // Unweighted companions, kept ONLY for the degenerate case where a broker reports an open
        // position with no size: the weighted sums are price×volume, so they collapse to 0 there and
        // dividing them would report a cost of nothing rather than falling back.
        let entryPriceSum   = 0
        let currentPriceSum = 0
        let matched         = 0

        for (const link of (idea.brokerOrders ?? [])) {
            if (!link.positionId || !link.broker) continue
            const pos = (positionsByBroker[link.broker] ?? []).find(
                p => String(p.id) === String(link.positionId) &&
                     String(p.accountId) === String(link.accountId)
            )
            if (!pos) continue
            matchedKeys.add(_positionKey(link.broker, pos))
            bookAccounts.add(`${link.broker}|${pos.accountId}`)

            const vol = pos.volume ?? 0
            const cur = pos.currentPrice ?? pos.entryPrice ?? 0
            notional        += vol * cur
            pnlSum          += pos.pnl ?? 0
            entryValueSum   += (pos.entryPrice ?? 0) * vol
            currentValueSum += cur * vol
            volumeSum       += vol
            entryPriceSum   += pos.entryPrice ?? 0
            currentPriceSum += cur
            matched++
        }

        const avgEntry = volumeSum > 0 ? entryValueSum   / volumeSum
            : matched > 0 ? entryPriceSum   / matched : null
        const avgCurrent = volumeSum > 0 ? currentValueSum / volumeSum
            : matched > 0 ? currentPriceSum / matched : null
        const pnlPct = (avgEntry && avgCurrent)
            ? ((avgCurrent - avgEntry) / avgEntry * 100) * (idea.direction === 'short' ? -1 : 1)
            : null

        totalNotional += notional
        totalPnl      += pnlSum

        return {
            _notional:       notional,
            ideaId:          idea.id,
            asset:           idea.asset,
            direction:       idea.direction,
            status:          idea.status,
            type:            idea.type ?? null,
            allocationRatio: idea.allocationRatio ?? null,
            quantity:        idea.quantity ?? null,
            actualWeight:    null,
            drift:           null,
            pnl:             matched > 0 ? pnlSum : null,
            pnlPct,
            // What we actually paid, already computed for pnlPct above. Exposed because the coverage
            // gate asks whether our own revised price target still clears our own cost.
            entryPrice:      avgEntry,
            // The price now (size-weighted over its positions), null when no position was read — live risk's R1 steps
            // the book's return index on each holding's own price move, so a sale or a tranche is never read as a gain.
            currentPrice:    matched > 0 ? avgCurrent : null,
            // The research frozen at entry (coverageId + the PT we bought on), or null.
            researchBasis:   idea.research_basis ?? null,
            // The holding's place in the book (part, sleeve, story, the call at entry) — live risk's R3 reads it.
            book:            idea.book ?? null,
            thesisAgeDays:   idea.activatedAt ? Math.floor((Date.now() - idea.activatedAt) / 86400000) : null,
            conviction:      idea.conviction ?? null,
            convictionPrev:  _lastConviction(idea),
            notes:           idea.notes ?? null,
            // The authored condition trees, raw. Rendered by the agent (which owns how a holding
            // reads), carried here because this is the only read of the book. A live holding is past
            // its entry, so only the stop still says anything — but both travel, and the renderer
            // decides, rather than this file guessing what a caller wants.
            entryConditions: _conditions(idea.entry_conditions),
            stopConditions:  _conditions(idea.stop_conditions),
            // What the user has already said no to on this name — so the review does not re-propose it.
            declinedChanges: _declinedChanges(idea),
            upcomingEarnings: null,
        }
    })

    // Back-fill actual weights and drift once totalNotional is settled.
    // Normalize drift against live-only allocation so pending positions don't
    // make live ones appear overweight (pending have no notional in totalNotional).
    const liveAllocTotal = liveIdeas.reduce((sum, i) => sum + (i.allocationRatio ?? 0), 0)
    for (const s of liveStates) {
        if (totalNotional > 0) {
            s.actualWeight = s._notional / totalNotional
            s.drift = (s.allocationRatio != null && liveAllocTotal > 0)
                ? s.actualWeight - (s.allocationRatio / liveAllocTotal)
                : null
        }
        delete s._notional
    }

    const pendingStates = pendingIdeas.map(idea => ({
        ideaId:          idea.id,
        asset:           idea.asset,
        direction:       idea.direction,
        status:          idea.status,
        type:            idea.type ?? null,
        allocationRatio: idea.allocationRatio ?? null,
        quantity:        idea.quantity ?? null,
        actualWeight:    null,
        drift:           null,
        pnl:             null,
        pnlPct:          null,
        thesisAgeDays:   idea.activatedAt ? Math.floor((Date.now() - idea.activatedAt) / 86400000) : null,
        conviction:      idea.conviction ?? null,
        convictionPrev:  _lastConviction(idea),
        notes:           idea.notes ?? null,
        entryConditions: _conditions(idea.entry_conditions),
        stopConditions:  _conditions(idea.stop_conditions),
        declinedChanges: _declinedChanges(idea),
        upcomingEarnings: null,
    }))

    const allStates = [...liveStates, ...pendingStates]

    // ── Sector lookup for all tickers (cached 24h via FMP) ───────────────────
    const tickers = [...new Set(allStates.map(s => s.asset).filter(Boolean))]
    const sectorResults = await Promise.all(
        tickers.map(async asset => {
            const raw = await getSectorRaw(asset).catch(() => null)
            return { asset: asset.toUpperCase(), sector: raw?.sector ?? null }
        })
    )
    const sectorByAsset = Object.fromEntries(sectorResults.map(r => [r.asset, r.sector]))
    for (const s of allStates) {
        s.sector = sectorByAsset[String(s.asset ?? '').toUpperCase()] ?? null
    }

    // ── Sector weight aggregates ──────────────────────────────────────────────
    // Use live positions only (actualWeight != null) so pending ideas don't
    // inflate targets and make deployed sectors look underweight.
    const sectorTargets = {}
    const sectorActuals = {}
    for (const s of allStates) {
        if (!s.sector || s.actualWeight == null) continue
        if (s.allocationRatio != null && liveAllocTotal > 0)
            sectorTargets[s.sector] = (sectorTargets[s.sector] ?? 0) + (s.allocationRatio / liveAllocTotal)
        sectorActuals[s.sector] = (sectorActuals[s.sector] ?? 0) + s.actualWeight
    }
    const sectors = [...new Set([...Object.keys(sectorTargets), ...Object.keys(sectorActuals)])].map(sector => ({
        sector,
        targetWeight: sectorTargets[sector] ?? null,
        actualWeight: sectorActuals[sector] ?? null,
        drift:        (sectorTargets[sector] != null && sectorActuals[sector] != null)
                          ? sectorActuals[sector] - sectorTargets[sector]
                          : null,
    })).sort((a, b) => (b.targetWeight ?? 0) - (a.targetWeight ?? 0))

    // ── Upcoming earnings for all tickers ─────────────────────────────────────
    // The window and the by-symbol indexing are shared with upcomingEvents (earningsWindow.util);
    // the FETCH is not, because the failure means different things there — see that file's header.
    // Here it is swallowed: a holding's row is worth rendering without its earnings date.
    try {
        const { from, to } = earningsWindow()
        const bySymbol = earningsBySymbol(await getEarningsCalendarRaw(from, to, tickers))
        for (const s of allStates) {
            s.upcomingEarnings = bySymbol.get(String(s.asset ?? '').toUpperCase()) ?? null
        }
    } catch (err) {
        logger.warn(LOG, 'earnings fetch failed', err.message)
    }

    // P&L % relative to cost basis (totalNotional - totalPnl = cost basis)
    const costBasis = totalNotional - totalPnl
    const totalPnlPct = costBasis > 0 ? (totalPnl / costBasis) * 100 : 0

    const workspace = await _deriveWorkspace(ideas, userId)
    const sharedAccount = sharedAccountExposure(positionsByBroker, bookAccounts, matchedKeys)

    logger.info(LOG, 'computed', { portfolioId, live: liveStates.length, pending: pendingStates.length, totalNotional, mode: workspace.mode })

    return {
        portfolioId,
        portfolioName,
        computedAt:    Date.now(),
        workspace,
        totalNotional,
        totalPnl,
        totalPnlPct,
        ideas:         allStates,
        sectors,
        sharedAccount,
    }
}

function _positionKey(broker, pos) {
    return `${broker}|${pos.accountId}|${pos.id}`
}

/**
 * WHAT ELSE SITS IN THE ACCOUNTS THIS BOOK TRADES IN — positions held there that are not this book's.
 *
 * Why it exists (2026-10-03): two Atlas books had been built on ONE $100k paper account, ~$145k of
 * positions between them. The account's "available to deploy" was correctly $0, and a review of the
 * smaller book read that $0 as ITS OWN cash and proposed six trims to raise some — while the book sat
 * ~$38k under the capital it was built for. The free-cash figure is the ACCOUNT's, net of every
 * position in it; without this, nothing told the desk that most of what used it up was not its book.
 *
 * Read off the positions the state ALREADY fetched (one call per broker, every account), so it costs
 * nothing. Only brokers this book has a matched position at are seen — a book with nothing live has
 * no account to share yet. Exported for tests.
 *
 * @returns {{ positions: number, notional: number, symbols: string[] } | null}  null = nothing else there
 */
export function sharedAccountExposure(positionsByBroker, bookAccounts, matchedKeys) {
    let positions = 0
    let notional  = 0
    const symbols = new Set()
    for (const [broker, list] of Object.entries(positionsByBroker ?? {})) {
        for (const p of (list ?? [])) {
            if (!bookAccounts.has(`${broker}|${p.accountId}`)) continue
            if (matchedKeys.has(_positionKey(broker, p))) continue
            positions++
            notional += Math.abs((p.volume ?? 0) * (p.currentPrice ?? p.entryPrice ?? 0))
            if (p.symbol) symbols.add(String(p.symbol).toUpperCase())
        }
    }
    return positions ? { positions, notional, symbols: [...symbols] } : null
}

/**
 * Where this book trades — the mode (paper/live/manual), the broker (live only), and the
 * distinct account(s) across the portfolio's ideas. Mode is a uniform per-batch property
 * (stamped at save time), so the first idea carrying a broker/account speaks for the batch;
 * accounts are unioned so a multi-account book shows every account.
 *
 * @returns {Promise<{ mode: string, broker: string|null, brokerLabel: string|null, accounts: {id:string,label:string}[] }>}
 */
async function _deriveWorkspace(ideas, userId) {
    const primaryBroker    = ideas.find(i => i.broker)?.broker ?? null
    const primaryAccountId = ideas.find(i => i.mainAccountId)?.mainAccountId
        ?? _firstAccountId(ideas.find(i => (i.accounts ?? []).length)?.accounts)
        ?? null
    const mode = _deriveMode(primaryBroker, primaryAccountId)

    // Union of every account id the portfolio's ideas reference (mainAccountId + accounts[]).
    const accountIds = new Set()
    for (const idea of ideas) {
        if (idea.mainAccountId) accountIds.add(String(idea.mainAccountId))
        for (const a of (idea.accounts ?? [])) {
            const id = a && typeof a === 'object' ? a.id : a
            if (id) accountIds.add(String(id))
        }
    }

    const nameByAccount = await _virtualAccountNames([userId])
    const accounts = [...accountIds].map(id => ({ id, label: _accountLabel(mode, id, nameByAccount, primaryBroker) }))

    return {
        mode,
        broker:      mode === 'live' ? primaryBroker : null,
        brokerLabel: mode === 'live' ? (BROKER_LABELS[primaryBroker] ?? primaryBroker ?? 'Live') : null,
        accounts,
    }
}

/**
 * CHANGES THIS USER HAS ALREADY TURNED DOWN on this holding, newest first.
 *
 * Filtered to `cancelled` because that is the only outcome that is a PREFERENCE. The record also
 * carries `queued` — why the change was parked in the first place — and the distinction matters:
 * "you declined it" is the user telling the desk no, while "it expired unexecuted" is the market
 * never opening in time, which says nothing about what they want.
 *
 * Capped at 4. The stored array holds 12, but this is prompt text beside every holding, and a
 * review needs the recent refusals, not a ledger.
 *
 * Exported for its test, like STATE_PROJECTION: the FILTER is the judgment here, and a mapper that
 * quietly stopped filtering would turn "the market never opened" into "the user said no" — an
 * opinion they never held, stated to the desk as if they had.
 */
export function _declinedChanges(idea) {
    return (Array.isArray(idea?.rebalance_history) ? idea.rebalance_history : [])
        .filter(r => r?.outcome === 'cancelled' && r?.action)
        .slice(-4)
        .reverse()
        .map(r => ({ action: r.action, at: r.at ?? null }))
}

/**
 * The condition SENTENCES off an authored tree — what the user wrote, not the parsed structure.
 * `[]` for a holding with none, so a renderer can say "none set" without re-checking the shape.
 */
function _conditions(tree) {
    return (Array.isArray(tree) ? tree : [])
        .map(c => (typeof c?.condition === 'string' ? c.condition.trim() : ''))
        .filter(Boolean)
}

// Most recent conviction snapshot taken at a prior review (for the trajectory shown
// in the review state). Snapshots are appended to idea.conviction_history on review.
function _lastConviction(idea) {
    const h = idea.conviction_history
    return (Array.isArray(h) && h.length) ? h[h.length - 1] : null
}
