import { fileURLToPath }  from 'url'
import { parseEmitBlock, parseEmitBlocks, makePhaseCapture, runAgentStream } from '../agentIO.js'
import { toolsFor } from '../agentTools.registry.js'
import { consultDescription } from '../deepThink.service.js'
import { dirname, join }  from 'path'
import { getQuote, getQuotes, getNumericQuote } from '../../providers/yahoofinance.provider.js'
import { getRiskMetrics, getCorrelations, getVolsAndCorrelationsRaw } from '../priceAnalytics.service.js'
import { getFundamentals, getEarningsCalendar, getEarnings, getMacroSnapshot } from '../../providers/fmp.provider.js'
import { getSecFilings } from '../../providers/sec.provider.js'
import { cleanConviction } from '../conviction.util.js'
import { formatWorkspaceLine } from '../portfolioMode.util.js'
import { logger }         from '../logger.service.js'
import { COMMON_TOOL_HANDLERS, normalizeMessages, makePromptLoader, buildAccountLines, cleanReply, makeToolHandler, buildAudienceSection, attachTurnContext, LANGUAGE_RULE, VOICE_RULE, BREVITY_RULE, VENUE_RULE, buildStandingProposalRule, cachedBlock } from '../agentUtils.js'
import { makeTradingContextHandlers, buildVenueSection } from '../tools/tradingContext.tools.js'
import { makeMarketHoursHandlers, MARKET_HOURS_TOOL_SPEC } from '../tools/marketHours.tools.js'
import { makeForecastHandlers, FORECAST_TOOL_SPEC } from '../tools/forecast.tools.js'
import { makeLongRunHandlers, LONG_RUN_TOOL_SPEC } from '../tools/longRunReturns.tools.js'
import { makeChartHandler } from '../tools/marketData.tools.js'
import { readCompaniesBySymbol, readSubIndustry } from '../../api/strategy/industryData.service.js'
import { buildTagCaptures, endsAsking } from '../llmStream.util.js'
import { DESKS } from '../desks/registry.js'
import { makeRouteCapture, buildRouteRule } from '../routing.util.js'
import { buildSchoolSection, normalizeAllocation, normalizeSelection } from '../investorSchools.js'
import { splitFor, splitSection } from '../bookSplit.service.js'
import { namedSymbols } from '../sleeveSource.service.js'
import { normalizeSector } from '../entity/vocabulary.js'
import { runChecks } from '../allocationChecks.service.js'
import { checkPicks } from '../bookPicks.service.js'
import { planSchedule, scheduleLine } from '../entrySchedule.service.js'
import { stopFor } from '../liveRisk.service.js'
import { applyIndustryLimits, industriesFor, capFor } from '../industryLimits.service.js'
import { REMEMBER_DESCRIPTION } from '../tools/userProfile.tools.js'

const __dirname    = dirname(fileURLToPath(import.meta.url))
const LOG   = '[portfolioAgent]'
// Hot-reload the system prompt on file change (mtime-gated) — no restart needed.
const _systemPrompt = makePromptLoader(join(__dirname, '../../prompts/portfolio_system_prompt.md'), LOG)
const MAX_MESSAGES = DESKS.portfolio.maxMessages

export const TOOLS = toolsFor({
    web_search: '',
    get_trading_context: `The book's trading venue + accounts: which modes are available (paper / live / manual), which live brokers are connected, and every account with its balance, capabilities, whether it is selected, and what is already open in it. The capital base and existing exposure a construction or rebalance must be sized against — read it, never assume it. No arguments.`,
    check_broker_symbol: `Check whether a name is actually TRADABLE at the user's connected live broker, and what the broker calls it. A holding the broker does not list cannot be bought, so check before adding a new name to a live book. tradable null means the broker could not be reached: UNKNOWN, never treat as unavailable.`,
    get_quote: `Get current price quote for a single ticker symbol.`,
    get_quotes: `Get current prices for several tickers at once. Prefer this over calling get_quote repeatedly when sizing a multi-position portfolio.`,
    get_risk_metrics: `Get annualized volatility and ATR (from 1y of daily prices) for a ticker. Use this to size positions by risk and to set sensible stop distances.`,
    get_correlations: `Get the pairwise correlation matrix (1y daily returns) for a set of tickers. Use this to verify a portfolio is actually diversified before recommending it.`,
    get_fundamentals: `Get company fundamentals for a single ticker: sector/industry, market cap, valuation (P/E, P/B, EV/EBITDA, FCF yield, earnings yield), quality (margins, ROE, ROIC, debt/equity), growth, AND the forward analyst view — consensus price target with upside vs price, and the buy/hold/sell rating split. Use this to qualify a candidate before including it — especially for multi-month/multi-year holds. For an ETF it returns exposure/profile plus real sector look-through weights (no company statements).`,
    get_macro_snapshot: `Background macro numbers for Phase 2: the current Treasury curve (3M/2Y/10Y/30Y with the 2s10s spread — inversion flag) and key economic indicators (real GDP, CPI, inflation YoY, unemployment, Fed funds rate, consumer sentiment). It also lists today's sector rotation — IGNORE that part: last week's sector leaders are noise for a book, and no sleeve is built or tilted on them. No arguments.`,
    get_sec_filings: `Primary-source due diligence: a company's latest SEC filings — 10-K (annual) and 10-Q (quarterly) statements, plus 8-K material events (item 2.02 = the earnings release) — with dates and links. Use it to verify the fundamentals story and check for material events before committing to a multi-month/multi-year hold. US filers only; most ETFs and foreign tickers aren't in EDGAR.`,
    get_short_interest: `Short interest for a US-listed single stock/ADR: short % of float, days-to-cover (short ratio), and month-over-month change. FINRA data, reported bi-monthly with a ~2-week lag — use it as crowding/sentiment context (a heavily-shorted name carries squeeze risk in either direction), not as a live read. No data for ETFs, crypto, FX or futures.`,
    get_options_context: `Options positioning for a US equity/ETF: put/call ratio (by open interest and by volume) and at-the-money implied volatility for the nearest expiry. Use elevated IV as a flag that the market expects a large move (often around a catalyst) when sizing or timing an entry. Quotes ~15-min delayed. No data for crypto, FX or futures.`,
    get_derivatives_context: `Crypto-perp positioning from Binance: funding rate (crowding), open interest (committed leverage), and global long/short account ratio (retail skew). The crypto analog to short-interest/options sentiment — use it when a holding/candidate is a crypto perp. Crypto perps only (BTC, ETH, SOL…), not equities/FX/futures.`,
    get_earnings: `For a SINGLE ticker: its next earnings date + EPS estimate, plus the last 4 quarterly EPS actuals vs estimates (with surprise %). Use it to judge one holding/candidate — is a print imminent (gap risk), and does the company have a history of beating or missing. For the forward "who reports when" across many names, use get_earnings_calendar. US equities only — no ETFs, crypto, FX or futures.`,
    get_earnings_calendar: {
        description: `Upcoming earnings dates (with EPS/revenue estimates) between two dates (YYYY-MM-DD, window up to ~3 months). Optionally filter to specific symbols. Use it for entry timing — a candidate reporting in a few days carries gap risk, so you may size in after the print rather than before it. Pass symbols when you have them: a market-wide ask returns only the soonest rows, and says so.`,
        cache: true,
    },
    get_coverage: `The house coverage pool — every company the house analyst has a live trade on (his verdict and OUR price target on its main horizon, the gap vs the Street, his conviction = the odds of his up scenarios, and his story), GROUPED BY GICS SUB-INDUSTRY. A covered name is placeable as a PICK only when the house rates it BUY NOW (its nearest horizon). This is the ONLY source for a COMPANY in a mandate build (exempt: a MEGA CAP — $200B+ — the house does not rate SELL, as a diversifier; and ETFs: the core's asset-class ETFs that get_long_run_returns names, and a sleeve's sector / industry / theme ETF when fewer than ~3 of its names pass the school): fetch filtered by \`industry\` (the sleeve being filled — its GICS code or exact name); the mandate's selection school is YOUR judgment on each name (no tag filters it). \`sector\` is for a broad look only. An uncovered name the user explicitly asks for is not in it — emit <screen_request> with its symbol. Read-only.`,
    get_chart: `Render a candlestick chart IMAGE for ONE name and look at it directly. Your job is allocation, not entry timing, so use this for the questions a picture answers better than a number: where a candidate sits in its multi-year range, whether a holding's trend is intact or broken, how ugly a drawdown was, what a long base looks like. Prefer weekly/monthly for a multi-month or multi-year hold; a daily view is for judging whether to phase into a position now or wait. Numbers (valuation, risk metrics, correlations) still decide the WEIGHT — this only informs the read. Set show_to_user true when the picture is part of the case you're making to the user, so they see what you saw.`,
    // APPENDED, never inserted — the snapshot compares by index and prompt caching keys off the
    // array prefix.
    get_market_hours: MARKET_HOURS_TOOL_SPEC.get_market_hours,
    // Pythia's industry views and the house's industries for a book left on 2026-11-28 (forecast-view.md §5, Roy:
    // Atlas's Pythia reads switched off — Atlas is rebuilt separately).
    // ABOUT THE USER (one-axl.md step 3): a lasting fact the user states — the handler is runAgentStream's.
    remember_about_user: REMEMBER_DESCRIPTION,
    // THE HOUSE'S FORECAST for a book (atlas-on-network.md §10 step 1) — the situation network in Pythia's place. Appended
    // before `consult`, which stays last (the reasoning sidecar's rule).
    get_forecast: FORECAST_TOOL_SPEC.get_forecast_book,
    // The long-run expected returns the strategic core is built from (atlas-on-network.md §10 step 2). Before `consult` too.
    get_long_run_returns: LONG_RUN_TOOL_SPEC.get_long_run_returns,
    // P3 (atlas-on-network.md §4): a theme the forecast does not track, put to it on the user's yes. Before `consult` too.
    ask_forecast: FORECAST_TOOL_SPEC.ask_forecast_atlas,
    consult: consultDescription(`Reach for it in exactly three situations: **the final weights on a real-money book** (live or manual — the capital is at risk, and a weight is the one number here that cannot be walked back cheaply); **two names you cannot tell apart as ONE bet or two** — the correlation number is high but not decisive and the concentration call rests on your read of it; and **a rebalance where cutting the winner and adding to the laggard are both defensible** against the mandate, and you have to pick one.`),
})

const TOOL_HANDLERS = {
    get_quote: makeToolHandler('get_quote',
        ({ ticker }) => getQuote(ticker),
        (err, { ticker }) => `Could not fetch quote for ${ticker}: ${err.message}`, LOG),
    get_quotes: makeToolHandler('get_quotes',
        ({ tickers }) => getQuotes(tickers),
        (err) => `Could not fetch quotes: ${err.message}`, LOG),
    get_risk_metrics: makeToolHandler('get_risk_metrics',
        ({ ticker }) => getRiskMetrics(ticker),
        (err, { ticker }) => `Could not fetch risk metrics for ${ticker}: ${err.message}`, LOG),
    get_correlations: makeToolHandler('get_correlations',
        ({ tickers }) => getCorrelations(tickers),
        (err) => `Could not compute correlations: ${err.message}`, LOG),
    get_fundamentals: makeToolHandler('get_fundamentals',
        ({ ticker }) => getFundamentals(ticker),
        (err, { ticker }) => `Could not fetch fundamentals for ${ticker}: ${err.message}`, LOG),
    get_macro_snapshot: makeToolHandler('get_macro_snapshot',
        () => getMacroSnapshot(),
        (err) => `Could not fetch macro snapshot: ${err.message}`, LOG),
    get_sec_filings: makeToolHandler('get_sec_filings',
        ({ ticker }) => getSecFilings(ticker),
        (err, { ticker }) => `Could not fetch SEC filings for ${ticker}: ${err.message}`, LOG),
    get_earnings: makeToolHandler('get_earnings',
        ({ ticker }) => getEarnings(ticker),
        (err, { ticker }) => `Could not fetch earnings for ${ticker}: ${err.message}`, LOG),
    get_earnings_calendar: makeToolHandler('get_earnings_calendar',
        ({ from, to, symbols }) => getEarningsCalendar(from, to, Array.isArray(symbols) ? symbols : []),
        (err) => `Could not fetch earnings calendar: ${err.message}`, LOG),
    ...COMMON_TOOL_HANDLERS,
    // Unbound (market hours belong to the instrument, not the user) — so it lives in the
    // static map, unlike the venue handlers that are rebuilt per request around a userId.
    ...makeMarketHoursHandlers(),
    // Unbound too: the house's forecast is a broadcast (forecast.tools.js).
    get_forecast: makeForecastHandlers().get_forecast,
    ask_forecast: makeForecastHandlers().ask_forecast,
    ...makeLongRunHandlers(),
}

// Coverage with no industry and no sector. Its own bucket, always last: such a name is not a sleeve, and quietly
// filing it under one would be the guess this grouping exists to prevent.
const UNSECTORED = 'Unclassified'

// P4d: render the house coverage pool as an LLM-ready read for Atlas to construct from. Pure —
// exported for tests. Shows OUR PT vs the Street (the gap = the edge) and the schools each name fits,
// GROUPED BY GICS SUB-INDUSTRY — a sleeve is one sub-industry (docs/design/atlas-industry-sleeves.md, Roy 2026-10-19).
//
// `subs`: symbol → its gics_companies row ({ sub_code, sub_industry, sector }), joined at read — coverage docs keep the
// provider's sector, the sub-industry is the house's own classification. A name the table does not know falls back to
// its sector, labelled as such: it is not a sleeve until its industry is known. `industry`: the sub-industry the read
// was filtered to ({ code, name }), so an empty read can say which sleeve to source.
export function _formatCoverage(rows, { subs = null, industry = null } = {}) {
    const list = (Array.isArray(rows) ? rows : []).filter(c => c && c.symbol)
    // This message is an INSTRUCTION, not a status line — it lands late in the context right where
    // the model is deciding what to do next. The house coverage pool is the ONLY construction source.
    // An empty sleeve is SOURCED, not improvised: <screen_request> runs the Argus → Prometheus hop
    // on the server (sleeveSource.service) and the user is carded when it is done. Never screen or
    // pick names from get_fundamentals / web_search / memory.
    if (!list.length) {
        const which = industry ? ` in ${industry.name} (${industry.code})` : ''
        const code  = industry ? `"industry_code": "${industry.code}"` : '"industry_code" = the sleeve\'s GICS sub-industry code'
        return `No house coverage yet${which} for these filters — nothing researched to build from. Emit a <screen_request> for this sleeve (${code}, lens = the mandate's selection school): its companies are screened and the analyst researches them on the server, and the user gets a card to resume the build when the sleeve is decided. Say that, and finish the rest of the book meanwhile with the sleeve's ETF — or cash — holding its place (the book is generated when the research is back). A specific uncovered name the user asked for: <screen_request> with "symbols": [the ticker] — the analyst researches it and the user gets a card to resume.`
    }
    const line = (c) => {
        const pt      = c.price_target?.value
        const gap     = Number.isFinite(c.gap?.pct) ? ` (${c.gap.pct >= 0 ? '+' : ''}${c.gap.pct}% vs Street${Number.isFinite(c.gap?.consensus_pt) ? ` ${c.gap.consensus_pt}` : ''})` : ''
        const th      = typeof c.thesis === 'string' && c.thesis ? ` — ${c.thesis.length > 160 ? c.thesis.slice(0, 157) + '…' : c.thesis}` : ''
        const schools = Array.isArray(c.schools) && c.schools.length ? ` [schools: ${c.schools.join(', ')}]` : ''
        // The analyst's conviction — MEASURED, the weight formula's input (atlas-on-network.md 6b), never Atlas's own guess.
        const cv = Number.isFinite(c.conviction?.score) ? ` · conviction ${c.conviction.score}${c.conviction.level ? ` (${c.conviction.level})` : ''}` : ''
        return `- ${c.symbol} [${c.rating ?? 'unrated'}]${pt != null ? ` our PT ${pt}${gap}` : ''}${cv} · ${c.status ?? 'active'}${schools}${th}`
    }

    // GROUPED, not a flat list: "which names do I have for this sleeve" is the question Atlas actually asks here, and
    // read flat it re-derived the mapping from the tickers it happened to recognize. The heading is the house's GICS
    // sub-industry; a name the table does not know is grouped by its sector, marked, after the industries.
    const groups = new Map()
    const keyOf = (c) => {
        const g = subs?.[c.symbol]
        if (g?.sub_code) return { key: `gics:${g.sub_code}`, head: `${g.sub_industry ?? g.sub_code} (${g.sub_code}) [${g.sector ?? 'sector n/a'}]:`, rank: 0 }
        const sector = typeof c.sector === 'string' && c.sector.trim() ? c.sector.trim() : null
        return sector
            ? { key: `sector:${sector}`, head: `${sector} — industry not in the house's GICS table (check which sleeve it belongs to before placing it):`, rank: 1 }
            : { key: UNSECTORED, head: `${UNSECTORED} (no industry or sector recorded — check the name fits before placing it):`, rank: 2 }
    }
    for (const c of list) {
        const k = keyOf(c)
        if (!groups.has(k.key)) groups.set(k.key, { ...k, names: [] })
        groups.get(k.key).names.push(c)
    }
    // First-seen order within a rank: industries, then sector-only names, the unclassified last — a data gap, not a sleeve.
    const blocks = [...groups.values()].sort((a, b) => a.rank - b.rank).map(g => [g.head, ...g.names.map(line)].join('\n'))

    return [
        'House coverage pool (the analyst-researched theses — build from these; our target vs the Street is the edge).',
        'Grouped by GICS sub-industry — a sleeve is one sub-industry. A sleeve from your architecture with no heading here has nothing researched behind it yet: emit a <screen_request> for it (its industry_code + lens) — the companies are screened and the analyst researches them on the server, and the user is carded to resume when it is done. Do NOT shrink the sleeve to fit what happens to be covered, do not fill it from a neighbouring industry\'s names, and do not pick names from get_fundamentals or memory: what is already researched is a fact about our past work, not a view about this mandate. A specific uncovered name the user asked for: <screen_request> with "symbols": [the ticker] — the analyst works it up and the user is carded to resume.',
        ...blocks.flatMap(b => ['', b]),
    ].join('\n')
}

/**
 * get_coverage: sector / school as before, and `industry` — a GICS sub-industry (code or name) — for one sleeve's names.
 * Every read is grouped by sub-industry (joined from gics_companies). Exported for tests; `deps` are the reads.
 */
export function makeCoverageHandler(deps = {}) {
    const {
        // The house's coverage: the house analyst's live trades as rows (prometheus-company-layer.md §11, 2026-12-05).
        coverage = async () => {
            const [{ liveTrades }, { atlasCoverage }] = await Promise.all([import('../prometheus/store.js'), import('../prometheus/asCoverage.js')])
            return (await liveTrades()).map(atlasCoverage).filter(Boolean)
        },
        subsOf   = (symbols) => readCompaniesBySymbol(symbols),
        readSub  = (key) => readSubIndustry(key),
    } = deps
    return makeToolHandler('get_coverage',
        async ({ sector, industry } = {}) => {
            const want = typeof industry === 'string' && industry.trim() ? industry.trim() : null
            const sub  = want ? (await readSub(want))?.sub ?? null : null
            if (want && !sub) return `No GICS sub-industry "${want}" — pass an 8-digit GICS sub-industry code or its exact name.`
            // His trades carry no sector and no schools: the sector is the house's GICS table's (joined below), and the
            // mandate's school is the manager's judgment (Roy, 2026-12-05) — `school` filters nothing.
            const rows = await coverage()
            const subs = await subsOf((rows ?? []).map(r => r?.symbol).filter(Boolean)).catch(() => ({}))
            const inSleeve = (r) => (sub ? subs?.[r.symbol]?.sub_code === sub.code
                // GICS ("Information Technology") and the screener ("Technology") name a sector differently: one vocabulary.
                : sector ? normalizeSector(subs?.[r.symbol]?.sector) === (normalizeSector(sector) ?? sector) : true)
            const list = (rows ?? []).filter(inSleeve)
            const out = _formatCoverage(list, { subs, industry: sub ? { code: sub.code, name: sub.name } : null })
            // A covered name the GICS table cannot place is never silently out of a sector's pool — named, so a covered
            // name is not screened again as if it were not (CR 2026-12-05).
            const unplaced = (sector || sub) ? (rows ?? []).filter(r => r?.symbol && !subs?.[r.symbol]).map(r => r.symbol) : []
            return unplaced.length
                ? `${out}\n\nAlso covered, not in the GICS table so not placed in any sector: ${unplaced.join(', ')} — check one with get_fundamentals before calling a sleeve empty.`
                : out
        },
        (err) => `Could not fetch coverage: ${err.message}`, LOG)
}

export const portfolioAgentService = { chatStream }

async function chatStream({ messages = [], ideaAccounts = [], mainAccountId = null, portfolioId = null, portfolioState = null, isReviewMode = false, reviewDelta = null, lifecycle = null, mandate = null, thesis = null, audience = null, adoptDraft = null, model: requestedModel, reasoningEffort, userId, onToken, onTicker, onPhase, onToolStart, onReasoning, onChart, signal,
    _run = runAgentStream,   // the shared contract-test seam — see runAgentStream in agentIO.js
    _venueSection = buildVenueSection,
    _splitFor = splitFor,     // the book's split (bookSplit.service) — a seam for the contract tests
    talkFirst = false,        // the card's "Let's discuss it first" (atlas-on-network.md §4)
}) {
    // The staged book rides the USER TURN, not the system tail: it changes every time a row is
    // corrected, and a per-turn block sitting ahead of the chat is exactly what stops the conversation
    // breakpoint from being hit (see project_prompt_cache_history). The adopt INSTRUCTION is stable and
    // goes in the tail with everything else.
    // The venue (mode / broker / accounts / free cash) rides the last USER message rather than
    // the system prompt: free cash moves whenever anything fills, so a volatile system block
    // would sit ahead of the whole conversation in the cache prefix. See buildVenueSection.
    const normalized = attachTurnContext(
        attachTurnContext(normalizeMessages(messages, MAX_MESSAGES), _buildStagedBook(adoptDraft)),
        await _venueSection(userId))

    // Stable base (cached) + volatile per-request sections (accounts, edit
    // context). cache_control on the base lets Anthropic cache the
    // tools+instructions prefix across turns; only the short tail varies. The
    // OpenAI provider flattens this block array back to a plain string.
    const today = new Date().toISOString().slice(0, 10)
    const dynamicSections = [`CURRENT DATE: ${today}. Resolve relative timeframes (today, next week, this month) against this date — e.g. when calling get_earnings_calendar.`]
    if (ideaAccounts.length > 0) dynamicSections.push(_buildAccountsSection(ideaAccounts, mainAccountId))
    // Who we're talking to comes FIRST: it frames how everything below is said.
    const audienceSection = buildAudienceSection(audience)
    if (audienceSection) dynamicSections.push(audienceSection)
    // Before the mandate section, because in adopt mode it governs HOW the mandate is elicited — the
    // anchoring rule has to be read before the mandate fields are.
    if (adoptDraft) dynamicSections.push(_buildAdoptSection())
    if (mandate)    dynamicSections.push(_buildMandateSection(mandate))
    // Right after the mandate, because it IS a mandate field — and because it governs how everything
    // below is read: the selection school sets the bar for Phase 4, the allocation school sets the
    // weighting rule for Phase 5, and both set the question this book is reviewed against. Rendered
    // even with no mandate yet: with nothing chosen it is the menu Atlas picks from in Phase 1.
    const schoolSection = buildSchoolSection(mandate, { menu: !isReviewMode })
    if (schoolSection) dynamicSections.push(schoolSection)
    // THE SPLIT (atlas-on-network.md §10 step 3): core vs tactical from the horizon and the network's record — numbers, by code.
    const split = splitSection(await _splitFor(mandate))
    if (split) dynamicSections.push(split)
    if (talkFirst && !portfolioId) dynamicSections.push(TALK_FIRST_SECTION)
    if (thesis)     dynamicSections.push(_buildThesisSection(thesis))
    if (lifecycle)  dynamicSections.push(_buildLifecycleSection(lifecycle))
    if (portfolioState) dynamicSections.push(_buildPortfolioStateSection(portfolioState, isReviewMode, reviewDelta))
    // A book at a venue we cannot READ has to be re-confirmed by the only source of truth there is:
    // the user. Keyed on the venue, not on how the book arrived — see _buildUnreadableVenueSection.
    // Review mode only: it is a review ritual, not something to raise mid-construction.
    if (isReviewMode) {
        const unreadable = _buildUnreadableVenueSection(portfolioState)
        if (unreadable) dynamicSections.push(unreadable)
    }

    // Two cache breakpoints: the static instructions, and the dynamic context
    // tail. The tail (date + accounts + mandate + lifecycle + snapshotted
    // portfolio state) is byte-identical across the follow-up turns of a review
    // session, so caching it lets turns 2+ read it at ~0.1× instead of re-paying
    // full price every turn. A turn where it does change just re-writes it once.
    const systemPrompt = [
        cachedBlock(_systemPrompt() + buildRouteRule('portfolio') + LANGUAGE_RULE + VOICE_RULE + VENUE_RULE + buildStandingProposalRule('portfolio_update', 'Accept changes', 'IN A REVIEW ONLY — outside a review the block is applied the moment you emit it, so there you emit it once and never repeat it') + BREVITY_RULE),
        ...(dynamicSections.length
            ? [cachedBlock(dynamicSections.join('\n\n'))]
            : []),
    ]


    let capturedPlan    = null
    let capturedUpdate  = null
    let capturedMandate = null
    let capturedThesis  = null
    const phase = makePhaseCapture(6, onPhase)
    const onPlan    = (json) => { try { capturedPlan    = JSON.parse(json) } catch { /* malformed */ } }
    // The book's id is the SERVER's, never the model's. The schema asked the model to copy it "from
    // context" while no context carried it (the EDIT MODE block that did was deleted 2026-09-15), so
    // Atlas either guessed one or refused to propose at all — and an edit's add_item lands in whatever
    // portfolioId the block names (MainPage.handlePortfolioUpdate). Stamped over whatever it wrote.
    const onUpdate  = (json) => { try { capturedUpdate = _stampPortfolioId(JSON.parse(json), portfolioId) } catch { /* malformed */ } }
    const onMandate = (json) => { try { capturedMandate = JSON.parse(json) } catch { /* malformed */ } }

    // All known emit tags suppressed by default; this agent captures phase, ticker
    // (which keeps its inner text in the UI), the plan/update/mandate blocks, and the shared
    // routing tags (the user asked to be sent to another desk with a name).
    const route = makeRouteCapture('portfolio')
    let cutShort = false
    const tagCaptures = buildTagCaptures({
        phase:             phase.capture,
        ticker:            { onCapture: onTicker, keepText: true },
        portfolio_plan:    onPlan,
        portfolio_update:  onUpdate,
        portfolio_mandate: onMandate,
        ...route.captures,
    })

    const raw = await _run({
        log: LOG, requestedModel, userId,
        messages: normalized, systemPrompt,
        tools: TOOLS,
        // Per-session: get_coverage binds this user (coverage is per-user), get_chart closes over
        // this turn's onChart so a chart the agent flags show_to_user reaches THIS chat; the rest
        // are static.
        toolHandlers: {
            ...TOOL_HANDLERS,
            ...makeTradingContextHandlers(userId),
            get_coverage: makeCoverageHandler(),
            get_chart:    makeChartHandler({ log: LOG, onChart, readText: 'Read it as a POSITIONING question — where in the range, trend intact or broken, base or breakdown. Weights still come from the numbers.' }),
        },
        reasoningEffort, signal, onToken, tagCaptures, onToolStart, onReasoning, onChart,
        // The turn's tool budget ran out: the chain runner carries the build on (argus-rework.md §2.2).
        onBudgetSpent: () => { cutShort = true },
        meta: { accountCount: ideaAccounts.length, editMode: !!portfolioId },
    })

    // <portfolio_thesis> is suppressed from the UI stream but remains in raw — pull it here.
    const thesisMatch = raw.match(/<portfolio_thesis>([\s\S]*?)<\/portfolio_thesis>/)
    if (thesisMatch) {
        try { capturedThesis = JSON.parse(thesisMatch[1].trim()) } catch { /* malformed */ }
    }
    // P4c: Atlas hands a sleeve's mandate to Argus's INVESTING desk to source + research candidates.
    const screenRequests = _parseScreenRequests(raw)
    // G1: Atlas hands a HELD name back to Prometheus for an async re-research when its coverage is stale.
    const coverageRefresh = _parseCoverageRefresh(raw)

    const reply = cleanReply(raw)
    // Done — generate the book (argus-rework.md §2.2). A NEW book only: an edit or a review keeps its own press. CODE
    // decides whether it may (the chain runner's go step: the plan sized).
    // A book they ALREADY HOLD: the pane opens the adopt grid (portfolio.desk nextState). Not while a saved book is open.
    const adopt = !portfolioId && /<adopt>[\s\S]*?<\/adopt>/.test(raw)
    // TALK FIRST ENDS (atlas-on-network.md §4): the user said build — only while talking first, never on a saved book.
    const build = talkFirst && !portfolioId && /<build>[\s\S]*?<\/build>/.test(raw)

    if (capturedPlan) capturedPlan = await _sizePlan(capturedPlan, { mandate: capturedMandate ?? mandate, held: (portfolioState?.ideas ?? []).map(i => i.asset) })
    if (capturedUpdate) capturedUpdate = await _checkReviewAdds(_dropReviewAddCounts(capturedUpdate), { held: (portfolioState?.ideas ?? []).map(i => i.asset) })
    const go = _atlasGo({ raw, portfolioId, cutShort, plan: capturedPlan, adopt, reply, pending: screenRequests.length > 0 || !!route.result().route })

    logger.info(LOG, 'chatStream done', { go, cutShort, replyLength: reply.length, hasPlan: !!capturedPlan, hasUpdate: !!capturedUpdate, hasMandate: !!capturedMandate, hasThesis: !!capturedThesis, screenRequests: screenRequests.length, coverageRefresh: !!coverageRefresh, phase: phase.get() })
    return { reply, plan: capturedPlan, update: capturedUpdate, mandate: capturedMandate, thesis: capturedThesis, phase: phase.get(), ...(go ? { go: true } : {}), ...(adopt ? { adopt: true } : {}), ...(build ? { build: true } : {}), ...(cutShort && !go && !endsAsking(reply) ? { cutShort: true } : {}), ...(screenRequests.length ? { screenRequests } : {}), ...(coverageRefresh ? { coverageRefresh } : {}), ...route.result() }
}

// ─── Coverage-refresh extraction (pure) ─────────────────────────────────────────
// G1: Atlas → Prometheus hop. In review mode Atlas may ask the research desk to re-research a HELD
// name whose coverage is stale/insufficient, rather than guessing on its thesis. Pulls the
// <coverage_refresh> block; needs a ticker (else null). The refresh runs async server-side and pings
// Atlas when the rewritten coverage is ready. Mirrors _parseScreenRequest. Exported for tests.
export function _parseCoverageRefresh(raw) {
    const o = parseEmitBlock(raw, 'coverage_refresh', LOG)
    if (!o) return null
    const ticker = String(o?.ticker ?? '').toUpperCase().trim()
    if (!ticker) return null
    const question = typeof o?.question === 'string' && o.question.trim() ? o.question.trim() : null
    return { ticker, question }
}

// ─── Screen-request extraction (pure) ───────────────────────────────────────────
// Atlas is the PM — it doesn't run the discovery funnel; it hands a sleeve's MANDATE to Argus's
// INVESTING profile (the screening desk) to source fundamentally-screened candidates, which the
// Analyst then researches.
//
// The singular `_parseScreenRequest` is gone: nothing in production called it (a turn routes EVERY
// sleeve it decided, which is why the plural exists), and the tests that did now ask for the first
// of the list — the same thing, without a second exported name to keep in step.

/**
 * Is Atlas done — generate the book? A NEW book only (an edit or a review keeps its own press). His `<go>` tag says so;
 * so does a turn the tool budget CUT SHORT that already holds a SIZED plan: the prompt's rule is "plan sized → go"
 * (argus-rework.md §2.2), and carrying that turn on only re-gathers and re-plans the same book — the drive,
 * 2026-11-17, saw three carries of 4–5 minutes each, none saying go. The runner's go step still checks the plan is
 * sized, and activating the book stays the user's press. Not when the reply asks the user
 * something, not on an adopt turn, and not while work is still out (`pending`: sleeves sent to the picker, or a route
 * — CR 2026-11-18: the book must not be generated before its sleeves come back). Pure; exported for tests.
 */
export function _atlasGo({ raw, portfolioId = null, cutShort = false, plan = null, adopt = false, reply = '', pending = false }) {
    if (portfolioId) return false
    if (/<go>[\s\S]*?<\/go>/.test(String(raw ?? ''))) return true
    return !!cutShort && !adopt && !pending && Number(plan?.positionSize) > 0 && !endsAsking(reply)
}

/**
 * EVERY sleeve Atlas routed this turn, in order. A book has three or four, and screening them one
 * per round trip put the user through the whole Atlas → Argus → Prometheus → Atlas walk once per
 * sector. They go out together now and come back once.
 *
 * Pure; exported for tests.
 */
export function _parseScreenRequests(raw) {
    return parseEmitBlocks(raw, 'screen_request', LOG).map(_cleanScreenRequest).filter(Boolean)
}

export function _cleanScreenRequest(obj) {
    const s = k => (typeof obj?.[k] === 'string' && obj[k].trim() ? obj[k].trim() : null)
    const sector = s('sector'), style = s('style')
    // A sleeve is a GICS sub-industry (atlas-industry-sleeves.md): its 8-digit code is the whole request — the names come
    // from the house's own GICS table. Anything else in the field is no code, and the request falls back to its sector.
    const code = /^\d{8}$/.test(String(obj?.industry_code ?? '').trim()) ? String(obj.industry_code).trim() : null
    // NAMED names (atlas-on-network.md P2, 5f): researched as they are, no screen — the same validation the service applies.
    const symbols = namedSymbols(obj?.symbols)
    if (!sector && !style && !code && !symbols.length) return null   // a screen needs an industry, a sector, a style — or the names
    // `lens` is the mandate's SELECTION school riding the hop — the only half of the school Argus has
    // any use for (a screener has nothing to do with how risk is spread). Validated against the same
    // vocabulary both ends read, so a hallucinated school reaches the screen as "no lens" (the neutral
    // ranking) rather than as a word nothing downstream understands.
    // `industry` is the finer pond INSIDE the sector, and it crosses only when Atlas actually holds a
    // view ("semis, not software"). Absent, Argus narrows the sector itself — that is screening
    // mechanics and its job. Present, it is a judgment and therefore has to travel as a field: buried
    // in free-text constraints it is a hint Argus may or may not treat as binding.
    return { sector, industry: s('industry'), industry_code: code, style, cap_band: s('cap_band'), lens: normalizeSelection(s('lens')), constraints: s('constraints'), note: s('note'), ...(symbols.length ? { symbols } : {}) }
}

/**
 * A review's update, ready for the user's Accept card: a share count on an `add_item` is the model's (the prompt has the
 * platform size it from a weight), so it is dropped here (code review 2026-10-11). Pure apart from that edit; exported
 * for tests.
 */
export function _dropReviewAddCounts(update) {
    // An add's spec rides on `item` (the <portfolio_update> contract; portfolioRebalance._applyOne reads the same).
    const changes = Array.isArray(update?.changes) ? update.changes : []
    for (const c of changes) if (c?.action === 'add_item' && c.item && 'quantity' in c.item) delete c.item.quantity
    return update
}

const PICK_RULE = "a company goes in only when the house rates it BUY now; to diversify, an ETF (SPY, QQQ, bonds, the sleeve's) or a mega cap not rated SELL"

/** The company rule on NEW names → `{ roles, blocking }` (bookPicks.checkPicks; a check that throws blocks them all, said). */
async function _picksFor(assets, _checkPicks) {
    if (!assets.length) return { roles: new Map(), blocking: [] }
    try {
        const r = await _checkPicks(assets)
        return { roles: r.roles, blocking: r.refused.map(w => `${w} — ${PICK_RULE}.`) }
    } catch (err) {
        logger.warn(LOG, 'the company rule could not be checked', err.message)
        return { roles: new Map(), blocking: [`${assets.join(', ')}: could not be checked against the house's company rule just now — try again in a moment.`] }
    }
}

/**
 * THE COMPANY RULE ON A REVIEW'S ADDS (bookPicks.service; atlas-on-network.md §6b): each `add_item` opens a name the book
 * does not hold, so it is checked like a new holding in a plan; refused, the update carries `checks.blocking` and Accept
 * refuses it (portfolio.actions). Trims, exits and adds to held names are never checked. → the update.
 */
export async function _checkReviewAdds(update, { held = [], _checkPicks = checkPicks } = {}) {
    const changes = Array.isArray(update?.changes) ? update.changes : []
    const heldSet = new Set((held ?? []).map(a => String(a ?? '').toUpperCase()))
    const adds = [...new Set(changes.filter(c => c?.action === 'add_item').map(c => String(c.item?.asset ?? '').toUpperCase()).filter(a => a && !heldSet.has(a)))]
    const picks = await _picksFor(adds, _checkPicks)
    for (const c of changes) if (c?.action === 'add_item' && c.item) { const r = picks.roles.get(String(c.item.asset ?? '').toUpperCase()); if (r) c.item.pick_role = r.role }
    if (picks.blocking.length) update.checks = { blocking: picks.blocking }
    return update
}

/**
 * Deterministically finalize a captured plan's allocations and quantities so
 * the LLM never has to do the arithmetic:
 *  - allocationRatio across ideas is normalized to sum to exactly 1.0
 *  - if the plan carries a positionSize (total capital), every quantity is
 *    recomputed as floor(positionSize × ratio / livePrice) using live quotes;
 *    a price that can't be fetched leaves that idea's quantity null
 *  - with no positionSize, any explicit per-asset quantity the user gave is
 *    preserved as-is
 */
export async function _sizePlan(plan, { mandate = null, held = [], _runChecks = runChecks, _stopFor = stopFor, _checkPicks = checkPicks } = {}) {
    const ideas = Array.isArray(plan?.ideas) ? plan.ideas : []
    if (!ideas.length) return plan

    // Normalize allocation ratios → sum to 1.0 (equal-weight fallback).
    const ratios = ideas.map(i => (Number.isFinite(i.allocationRatio) && i.allocationRatio > 0 ? i.allocationRatio : 0))
    const total  = ratios.reduce((a, b) => a + b, 0)
    const norm   = total > 0 ? ratios.map(r => r / total) : ideas.map(() => 1 / ideas.length)
    ideas.forEach((idea, i) => {
        idea.allocationRatio = Number(norm[i].toFixed(4))
        idea.conviction = cleanConviction(idea.conviction)
    })

    // The house's industry cap, in CODE (pythia-assessment.md §10, step 7): no sub-industry above a third of the book.
    // What it changed rides on the plan as `limits`.
    // A single-industry MANDATE lifts the cap — only when the book bears it out (capFor: ≥80% in one sub-industry;
    // the field is the model's to write). A share count the user gave (no position size) is kept for THAT idea; the
    // limits work on the others (code review 2026-10-11 — per idea, not the whole plan off because one had a count).
    const views = await industriesFor(ideas.map(i => i.asset))
    const all = ideas.map(i => ({ asset: i.asset, weight: i.allocationRatio }))
    const { cap, note: capNote } = capFor(mandate, all, views)
    const noBase = !(Number(plan.positionSize) > 0)
    const own = ideas.map(i => noBase && Number(i.quantity) > 0)
    const restIdx = ideas.map((_, k) => k).filter(k => !own[k])
    const lim = applyIndustryLimits(restIdx.map(k => all[k]), views, { cap })
    restIdx.forEach((k, j) => { ideas[k].allocationRatio = Number(lim.weights[j].toFixed(4)) })
    const notes = [...lim.notes]
    if (own.some(Boolean)) notes.unshift(`Your own share counts are kept (${ideas.filter((_, k) => own[k]).map(i => i.asset).join(', ')}) — the cap applies to the sizes the platform computes.`)
    if (capNote) notes.unshift(capNote)
    plan.limits = { notes, capped: lim.capped, cash: Number(lim.cash.toFixed(4)), single_industry: cap === Infinity }
    // THE ALLOCATION CHECKS (atlas-on-network.md §10 step 6): the split, the 2% floor, the historical stress — HARD, the go
    // step sends them back to Atlas; the story limit and a crisis flag — STATED, under the plan. Each holding's part,
    // sleeve, story and call at entry ride on it as `book`.
    const checks = await _runChecks(plan, { mandate })
    if (checks) {
        plan.checks = { blocking: checks.blocking, parts: checks.parts, stress: checks.stress, stories: checks.stories.slice(0, 5), split: checks.split }
        plan.limits.notes.push(...checks.notes)
    }
    // THE HOUSE'S COMPANY RULE (bookPicks.service; Roy, 2026-12-08): a company only when the house rates it BUY now; to
    // diversify, a fund or a mega cap not rated SELL. Each holding's role rides on it (`pick_role`); a NEW name that breaks
    // it is a blocking check — the go step hands it back. A name the book already HOLDS is never refused by it (a re-plan
    // of a saved book: the house's later HOLD on a held name is the review's to weigh, not a lock on every update).
    const heldSet = new Set((held ?? []).map(a => String(a ?? '').toUpperCase()))
    const fresh = ideas.map(i => String(i.asset ?? '').toUpperCase()).filter(a => a && !heldSet.has(a))
    const picks = await _picksFor(fresh, _checkPicks)
    for (const i of ideas) { const r = picks.roles.get(String(i.asset ?? '').toUpperCase()); i.pick_role = r?.role ?? (heldSet.has(String(i.asset ?? '').toUpperCase()) ? 'held' : null) }
    if (picks.blocking.length) {
        plan.checks = plan.checks ?? { blocking: [], parts: null, stress: null, stories: [], split: null }
        plan.checks.blocking = [...(plan.checks.blocking ?? []), ...picks.blocking]
    }
    const weights = ideas.map(i => i.allocationRatio)

    const positionSize = Number(plan.positionSize)
    if (!Number.isFinite(positionSize) || positionSize <= 0) {
        logger.info(LOG, 'sizePlan: no positionSize, quantities left as provided')
        return _withSchedule(plan, mandate)
    }

    // Fetch live prices in parallel with vols+correlation (single candle fetch per ticker).
    const assets = ideas.map(i => i.asset)
    const [prices, volAndCorr] = await Promise.all([
        Promise.all(ideas.map(async (idea) => {
            try { return (await getNumericQuote(idea.asset)).price }
            catch (err) { logger.warn(LOG, `sizePlan: price fetch failed for ${idea.asset}`, err.message); return null }
        })),
        getVolsAndCorrelationsRaw(assets).catch(() => null),
    ])
    const vols     = volAndCorr?.vols     ?? assets.map(() => null)
    const corrData = volAndCorr?.corrData ?? null

    ideas.forEach((idea, i) => {
        const price = prices[i]
        if (price > 0) {
            const raw = Math.floor((positionSize * idea.allocationRatio) / price)
            idea.quantity = raw > 0 ? raw : 1
        } else {
            idea.quantity = null
        }
    })

    // Portfolio volatility: √(wᵀ Σ w) where Σ[i][j] = ρ[i][j] × σ[i] × σ[j]
    if (vols.every(v => v != null) && corrData) {
        const symIdx = Object.fromEntries(corrData.symbols.map((s, k) => [s, k]))
        let portfolioVar = 0
        for (let i = 0; i < ideas.length; i++) {
            for (let j = 0; j < ideas.length; j++) {
                const ri  = symIdx[assets[i].toUpperCase()] ?? -1
                const rj  = symIdx[assets[j].toUpperCase()] ?? -1
                const rho = (ri >= 0 && rj >= 0) ? corrData.matrix[ri][rj] : (i === j ? 1 : 0)
                portfolioVar += weights[i] * weights[j] * vols[i] * vols[j] * rho
            }
        }
        plan.portfolioVol = Number(Math.sqrt(portfolioVar).toFixed(4))  // annualized, e.g. 0.18 = 18%
    }

    // STOPS BY PART (atlas-on-network.md §8 R2, step 8; Roy 2026-12-02): a TACTICAL name keeps a price stop in its own σ —
    // the house's quarterly-scale stop, √2 wider on a far-window book, fixed at entry; a CORE name or ETF has none (it
    // leaves on its thesis). The plan shows each, so the user confirms them with the book.
    const window = plan.checks?.split?.window ?? 'far'
    const stops = await Promise.all(ideas.map((idea, i) => (idea.book?.part === 'tactical' && prices[i] > 0
        ? Promise.resolve(_stopFor(idea.asset, prices[i], { window })).catch(() => null) : null)))
    const set = [], none = []
    ideas.forEach((idea, i) => {
        delete idea.stop_price
        if (idea.book?.part !== 'tactical') return
        if (stops[i]) { idea.stop_price = stops[i].price; set.push(`${idea.asset} ${stops[i].price} (−${Math.round(stops[i].pct * 100)}%)`) } else none.push(idea.asset)
    })
    if (set.length || none.length) {
        plan.limits.notes.push(`Stops: ${set.length ? `the tactical names keep a price stop in their own swing — ${set.join(', ')}` : ''}${set.length && none.length ? '; ' : ''}${none.length ? `no stop could be measured for ${none.join(', ')} (too little history)` : ''}. The core has none: it leaves on its thesis.`)
    }

    logger.info(LOG, 'sizePlan: quantities computed', { positionSize, ideas: ideas.length, portfolioVol: plan.portfolioVol ?? null })
    return _withSchedule(plan, mandate)
}

/**
 * ENTRY IN TRANCHES (atlas-on-network.md 6d, step 7): how the book goes in — Atlas's own `schedule` when well formed,
 * else the horizon's default (entrySchedule) — with each holding's shares per tranche, and one line under the plan.
 */
function _withSchedule(plan, mandate) {
    plan.schedule = planSchedule(plan.ideas, { horizon: mandate?.horizon ?? null, schedule: plan.schedule ?? null })
    if (plan.limits?.notes) plan.limits.notes.push(scheduleLine(plan.schedule))
    else plan.limits = { ...(plan.limits ?? {}), notes: [scheduleLine(plan.schedule)] }
    return plan
}


// THE EDIT MODE BLOCK IS GONE (2026-09-15), and what it did is worth recording.
//
// It rendered the book a SECOND time, from `portfolioIdeas` — the ideas list the CLIENT sent up with
// the turn — while _buildPortfolioStateSection rendered the same holdings from Mongo. Both shipped in
// the same prompt whenever a portfolio was open, and they spelled the holding's id differently:
// `ideaId: <id>` here, `[<id>]` there. That directly contradicted the state block's own instruction,
// which tells the model the bracketed value is the ONLY source of an itemId and never to compose one
// from earlier in the conversation — because a client list arriving EMPTY is what made Atlas invent
// ids in the first place, and every accepted change came back not_found.
//
// What it carried that the state block did not — quantity and the two condition trees — is projected
// and rendered there now. A desk reads its subject from the database.

export function _buildAccountsSection(accounts, mainAccountId = null) {
    const lines = buildAccountLines(accounts, mainAccountId)
    const mainNote = accounts.length > 1
        ? ' The account tagged ← MAIN is the reference account — use it as the base for scaling the other accounts. (If none is tagged, use the largest balance or context to pick the reference.)'
        : ''
    return `PORTFOLIO ACCOUNTS (the user plans to execute ideas from this portfolio on):\n${lines.join('\n')}\n\nSize against "available to deploy", NOT balance: balance counts capital already sitting in open positions, so building a book on it allocates the same money twice and hands the user a plan they cannot fill. Where an account reports no available figure, balance is the only number there is — use it, and say that the sizing assumes the account is uninvested.${mainNote}`
}

// Every mandate this renders was established WITH ATLAS. There used to be a second rendering for one
// CARRIED OVER from the goal the user gave Axl — a proposal to confirm rather than a settled fact —
// and it is gone with the objective record (2026-08-05). Nothing arrives from reception as fields any
// more; what arrives is the user's own opening message, which Atlas answers in Phase 1 like any other.
/**
 * ADOPT MODE — the instruction half. Stable text, so it rides the cached system tail; the draft
 * itself is volatile and goes on the user turn instead (see _buildStagedBook).
 *
 * Adoption is construction run backwards: the holdings exist and the intent has to be recovered from
 * them (docs/design/adopted-book.md). Everything here is about not letting that direction corrupt the
 * mandate.
 */
export function _buildAdoptSection() {
    return [
        'ADOPT MODE — THIS USER ALREADY OWNS THIS BOOK.',
        'They hold it at a bank we cannot connect to. You are not choosing what to buy: you are',
        'recovering the intent behind holdings that already exist, so that this book ends up with what a',
        'constructed one gets for free — a mandate, and later a target and a conviction per name.',
        '',
        'PHASE ORDER. Do not reorder these and do not merge them.',
        '  1. THE HOLDINGS — ticker, quantity, average cost, for every line. Quantity is NOT optional:',
        '     with no quantity there are no weights, and weights are your whole job. Invite a paste (a',
        '     bank export, a spreadsheet, a screenshot of their statement typed out) rather than asking',
        '     for lines one at a time — nobody types twenty holdings into a chat box.',
        '     YOU DO NOT READ THE NUMBERS. They are parsed deterministically and handed to you as the',
        '     STAGED BOOK. If a row there is wrong or missing, ask about that row.',
        '  2. THE MANDATE — objective, risk tolerance, time horizon, review cadence, benchmark.',
        '  3. THE REASON, per holding — why they hold it, and what would make them sell. One line each.',
        '     Offer a reading and let them confirm it; do not interrogate twenty names in a row.',
        '  4. CONFIRM — the user reviews the staged table and commits it. You never commit anything.',
        '',
        'THE ANCHORING RULE, and it is the one that matters. Establish the objective, the risk',
        'tolerance, the horizon and the benchmark BEFORE you comment on what the book contains, and',
        'never justify a mandate with what is already held. If the holdings lead, the mandate becomes a',
        'DESCRIPTION of the book instead of a yardstick to measure it against — and then the whole',
        'exercise is worthless, because a book can only be judged against something it did not choose.',
        'Say what the mandate implies about the book. Never the reverse.',
        '',
        'WHAT IS NOT IN THIS BOOK. Only a US-listed holding can be in it, because being in the book',
        'means being priced, weighted, researched and reviewed, and none of that exists for a foreign',
        'listing. Anything excluded is listed for you below. SAY SO PLAINLY — do not carry it as a line',
        'you cannot manage, and do not let it disappear either. The two reasons need different sentences:',
        '  - a foreign listing (NESN.SW): we cannot manage it. If a US line for the same company exists',
        '    (an ADR, e.g. NSRGY), offer it as the way to bring the position in; otherwise it simply',
        '    stays at their bank, untracked by us, and their book here is the rest.',
        '  - no price at all: often a MIS-TYPED TICKER, so ask before concluding anything. If it is real',
        '    (a bank fund, a bond) it is outside what we can manage, like the above.',
        'Their account total covers the WHOLE bank account including those lines, so when anything is',
        'excluded you must ask for the CASH balance directly instead of working it out from the total.',
        '',
        'WHAT YOU ARE NOT DOING YET. No target weights, no conviction, no verdict on any holding:',
        'research has not run on these names. That is the Allocate step, after every name has coverage.',
        'Asked "is this a good portfolio?" the honest answer is that you cannot say yet, and why.',
        '',
        'IF THEY HAVE NO VIEW on risk or horizon — the most likely arrival for someone with a bank book',
        '— PROPOSE a mandate from the account size and what they hold, and ask them to accept or change',
        'it. Do not leave them stuck on a question they came here to have answered.',
    ].join('\n')
}

/** One holding, as the model should see it: no invented precision, no derived numbers. */
function _stagedLine(h) {
    const qty  = h.quantity != null ? h.quantity : '?'
    const cost = h.avgCost  != null ? h.avgCost  : '?'
    return `  ${h.symbol}: ${qty} @ ${cost}${h.direction === 'short' ? ' SHORT' : ''}${h.why ? ` — "${h.why}"` : ''}`
}

/**
 * ADOPT MODE — the state half. VOLATILE (it changes every time the user corrects a row), so it is
 * attached to the user turn rather than to the cached system tail: a block that changes each turn
 * sitting ahead of the chat is what stops the conversation breakpoint from ever being hit.
 *
 * States what is parsed, what is unresolved, and what is still missing — so the model asks for the
 * next thing instead of re-asking for what it already has.
 */
export function _buildStagedBook(draft) {
    if (!draft) return ''
    const holdings = Array.isArray(draft.holdings) ? draft.holdings : []
    const rec      = draft.reconciliation ?? {}
    const out      = [`STAGED BOOK — parsed for you. Do not re-read these numbers; ask about a row that looks wrong.`]

    out.push(holdings.length ? `${holdings.length} holding(s):` : 'No holdings staged yet.')
    holdings.forEach(h => out.push(_stagedLine(h)))

    const money = []
    if (draft.statedCurrency && draft.statedCurrency !== 'USD') {
        money.push(`stated in ${draft.statedCurrency}${draft.fxToUsd ? ` (rate ${draft.fxToUsd} to USD)` : ''}`)
    }
    if (rec.costBasis   != null) money.push(`cost basis ${rec.costBasis}`)
    if (rec.marketValue != null) money.push(`market value ${rec.marketValue}`)
    if (rec.freeCash    != null) money.push(`cash ${rec.freeCash}`)
    if (money.length) out.push(`Account (USD): ${money.join(' · ')}`)

    const excluded = Array.isArray(draft.excluded) ? draft.excluded : []
    if (excluded.length) {
        out.push('NOT IN THE BOOK — say this plainly, and do not carry them as holdings:')
        excluded.forEach(h => out.push(`  ${h.symbol}: ${h.reason === 'non_us_listing'
            ? 'listed outside the US — we cannot price, research or review it. Offer the US line (an ADR) if one exists.'
            : 'we could not price it at all — check the ticker first, it is often a typo.'}`))
    }

    if (rec.problems?.length) {
        out.push('UNRESOLVED — this book cannot be adopted until these are fixed:')
        rec.problems.forEach(p => out.push(`  - ${p}`))
    }
    if (draft.warnings?.length) {
        out.push('READ, BUT WORTH A LOOK — a column was assumed from a wider export:')
        draft.warnings.forEach(w => out.push(`  - ${w}`))
    }

    // What to ask for NEXT, stated plainly, so the model doesn't re-ask for what it already holds.
    const missing = []
    const noQty  = holdings.filter(h => h.quantity == null).length
    const noCost = holdings.filter(h => h.avgCost  == null).length
    const noWhy  = holdings.filter(h => !h.why).length
    if (!holdings.length)          missing.push('the holdings')
    if (noQty)                     missing.push(`quantity for ${noQty} row(s)`)
    if (noCost)                    missing.push(`average cost for ${noCost} row(s)`)
    if (rec.problems?.includes('no_account_value')) missing.push('what the bank says the account is worth')
    if (rec.problems?.includes('cash_not_derivable_unpriced')) missing.push('the cash balance (a holding cannot be priced, so it cannot be derived)')
    if (rec.problems?.includes('cash_not_derivable_excluded')) missing.push('the cash balance directly (their stated total includes holdings we are not adopting, so cash cannot be worked out from it)')
    if (!draft.mandate?.objective) missing.push('the mandate')
    if (holdings.length && noWhy)  missing.push(`a reason for ${noWhy} name(s)`)
    out.push(missing.length ? `STILL NEEDED: ${missing.join(' · ')}.` : 'NOTHING OUTSTANDING — walk them through the table and let them confirm it.')

    return out.join('\n')
}

/**
 * The mandate's preferences (atlas-on-network.md §4 P1: `{ want: [{ kind, what }], avoid: [...] }`, kind theme / name /
 * industry) as lines; anything malformed is left out. Pure.
 */
export function preferencesLines(p) {
    // The forecast code shown with it: a mandate written again carries it (P4 watches the code).
    const one = (x) => (x && typeof x.what === 'string' && x.what.trim()
        ? `${x.what.trim()}${x.kind || x.code ? ` (${[x.kind ? String(x.kind).trim() : null, x.code ? `code ${x.code}` : null].filter(Boolean).join(', ')})` : ''}` : null)
    const list = (xs) => (Array.isArray(xs) ? xs.map(one).filter(Boolean) : [])
    const want = list(p?.want), avoid = list(p?.avoid)
    return [want.length ? `  Want in: ${want.join('; ')}` : null, avoid.length ? `  Keep out: ${avoid.join('; ')}` : null].filter(Boolean)
}

/** TALK FIRST (atlas-on-network.md §4): the card's "Let's discuss it first" — the build waits for the user's word. */
export const TALK_FIRST_SECTION = [
    'TALK FIRST — the user chose "Let\'s discuss it first" on the card. Nothing is built until they say build.',
    'Open with the FRAME: the regime now (get_macro_snapshot) and where the house\'s forecast expects it (get_forecast, view "book", on the window THE BOOK\'S SPLIT names), what the forecast calls to win and to lose, any crisis or upside flag — then ask what they want in the book or kept out.',
    'As their preferences firm up, write them into <portfolio_mandate> as "preferences": { "want": [{ "kind": "theme" | "name" | "industry", "what": "…", "code": "the forecast code of a theme or industry, or null" }], "avoid": [ … ] } and read them back in one line.',
    'Place each preference with the house\'s view ONCE: the forecast agrees / is silent ("your bet") / disagrees (the reason, one recommendation — smaller, or phased in).',
    'When the user says build (or "go", "do it"), say in one line that the book is being built and emit <build>{}</build> — never before they say so, and no plan or <go> in the talk.',
].join('\n')

export function _buildMandateSection(mandate) {
    const lines = ['INVESTMENT MANDATE (already established — do not re-ask for any field listed here):']
    if (mandate.objective)     lines.push(`Objective: ${mandate.objective}`)
    if (mandate.horizon)       lines.push(`Time horizon: ${mandate.horizon}`)
    if (mandate.riskTolerance) lines.push(`Risk tolerance: ${mandate.riskTolerance}`)
    if (mandate.constraints)   lines.push(`Constraints: ${mandate.constraints}`)
    const prefs = preferencesLines(mandate.preferences)
    if (prefs.length) lines.push('Preferences (the user\'s — sticky; they change only when the user changes them):', ...prefs)
    if (mandate.benchmark)     lines.push(`Benchmark: ${mandate.benchmark}`)
    // The two school axes are mandate fields like any other — named here so they are covered by the
    // do-not-re-ask rule (a school that re-derives itself every turn from a slightly different
    // sentence is the failure mode). What they MEAN is the INVESTMENT SCHOOL block below.
    const selection  = normalizeSelection(mandate.selection)
    const allocation = normalizeAllocation(mandate.allocation)
    if (selection)  lines.push(`Selection school: ${selection}`)
    if (allocation) lines.push(`Allocation school: ${allocation}`)
    lines.push('Do not re-ask for mandate details — use these directly.')
    return lines.join('\n')
}

function _buildThesisSection(thesis) {
    const lines = ['PORTFOLIO THESIS (the persisted intent — validate drift against THIS; do not silently rewrite it to match the book):']
    if (thesis.strategy) lines.push(`Strategy: ${thesis.strategy}`)
    if (Array.isArray(thesis.targetExposures) && thesis.targetExposures.length) {
        lines.push('Target exposures:')
        for (const e of thesis.targetExposures) {
            const t = e?.target != null ? ` — target ${Math.round(e.target * 100)}%` : ''
            lines.push(`  ${e?.label ?? '?'}${t}`)
        }
    }
    if (thesis.version != null) lines.push(`(thesis v${thesis.version}${thesis.updatedReason ? `, last changed by ${thesis.updatedReason}` : ''})`)
    lines.push('Only propose a thesis change (via <portfolio_thesis>) if the STRATEGY itself is stale — not to chase drift.')
    return lines.join('\n')
}

function _buildLifecycleSection(lifecycle) {
    const fmtDate = ts => ts ? new Date(ts).toISOString().slice(0, 10) : null
    const now = Date.now()

    const lastReview = lifecycle.lastReviewAt ? fmtDate(lifecycle.lastReviewAt) : 'never'
    const nextDue    = lifecycle.nextReviewAt  ? fmtDate(lifecycle.nextReviewAt)  : null
    const overdue    = lifecycle.nextReviewAt && lifecycle.nextReviewAt <= now

    const lines = [
        `PORTFOLIO LIFECYCLE:`,
        // NO local default. This used to read `?? 'monthly'` while every clock in portfolioChat fell
        // back to weekly — so a book with no stated cadence was TOLD monthly and BOOKED in a week.
        // getPortfolioLifecycle is the only producer of this object and already resolves the field
        // against DEFAULT_CADENCE, so a second answer here could only ever contradict it.
        `Review cadence: ${lifecycle.reviewCadence ?? '—'}`,
        `Last review: ${lastReview}`,
        nextDue ? `Next review due: ${nextDue}${overdue ? ' (OVERDUE)' : ''}` : null,
    ].filter(Boolean)

    // ENTRY IN TRANCHES (step 7): what is still to come is NOT a gap to fill — a holding under its weight because its
    // next tranche has not gone in is on schedule.
    const pending = (lifecycle.entrySchedule?.tranches ?? []).filter(x => !['bought', 'done'].includes(x.state))
    if (pending.length) {
        const start = lifecycle.entrySchedule.startedAt
        lines.push(`ENTRY IN TRANCHES — still to come (the user confirms each on its own card): ${pending.map(x => `tranche ${x.n} (${Math.round(x.share * 100)}%${start ? `, due ${fmtDate(start + x.day * 86400000)}` : `, day ${x.day}`}${x.state === 'waiting' ? ', put off by the user' : x.state === 'rung' ? ', its card is out' : ''})`).join('; ')}. Holdings under their weight for this are on schedule — never propose adds that duplicate a tranche.`)
    }
    // LIVE RISK (step 8, R1): the fall from the book's peak.
    const track = lifecycle.risk?.track
    if (track?.peak > 0) lines.push(`Fall from the book's peak: ${Math.round(Math.max(0, 1 - track.index / track.peak) * 100)}% (its return index, money added by tranches and adds not counted as gains).`)

    const history = Array.isArray(lifecycle.reviewHistory) ? lifecycle.reviewHistory.slice(-3) : []
    if (history.length > 0) {
        lines.push('Recent review history (oldest to newest):')
        for (const entry of history) {
            const date    = fmtDate(entry.completedAt ?? entry.date ?? null) ?? '?'
            const summary = typeof entry.summary === 'string' ? entry.summary
                          : typeof entry.notes   === 'string' ? entry.notes
                          : null
            lines.push(`  ${date}${summary ? `: ${summary}` : ''}`)
        }
    }

    return lines.join('\n')
}

/**
 * Render the review-window delta (benchmark-relative performance + regime then→now) as a
 * compact block for the Scoreboard. Returns null when nothing is resolvable (first review).
 */
export function _formatReviewDelta(d) {
    if (!d) return null
    const lines = []

    if (d.benchmark) {
        const b   = d.benchmark
        const sgn = n => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`
        const win = d.windowDays != null ? `, ${d.windowDays}d` : ''
        const book = b.bookDeltaPnlPct == null ? 'book n/a' : `book ${sgn(b.bookDeltaPnlPct)}% (Δ unrealized P&L)`
        const rel  = b.relativePct == null ? ''
            : ` → book ${b.relativePct >= 0 ? 'AHEAD' : 'BEHIND'} by ${Math.abs(b.relativePct).toFixed(1)}pt`
        lines.push(`Performance vs ${b.ticker} (since last review${win}): ${b.ticker} ${sgn(b.returnPct)}% | ${book}${rel}`)
    }

    if (d.regime) {
        const r = d.regime
        const pair = (label, then, now, unit = '') => (then != null && now != null) ? `${label} ${then}${unit}→${now}${unit}` : null
        const parts = [
            pair('2s10s', r.spread2s10s.then, r.spread2s10s.now),
            pair('Fed funds', r.fedFunds.then, r.fedFunds.now, '%'),
            pair('inflation', r.inflation.then, r.inflation.now, '%'),
        ].filter(Boolean)
        let line = `Regime shift since last review: ${parts.length ? parts.join(', ') : 'n/a'}`
        if (r.inversionFlip) line += ' ⚠ yield-curve inversion FLIPPED'

        lines.push(line)
    }

    // M6 (step 9): what turned since the last review - the doorbell's triggers as they stand now. One recommendation each;
    // a NOTE is said, not acted on unless the user asks.
    if (Array.isArray(d.turned) && d.turned.length) {
        lines.push('WHAT TURNED SINCE THE LAST REVIEW (open with these; one recommendation each, the user accepts per action):')
        for (const t of d.turned) lines.push(`  - [${t.severity === 'note' ? 'note' : t.severity}] ${t.label}${t.detail ? ` (${t.detail})` : ''}`)
    }

    return lines.length ? lines.join('\n') : null
}

/**
 * THE DRIFT RITUAL — for a book at a venue we cannot READ.
 *
 * Gated on the VENUE, not on how the book arrived. A broker-less book drifts because nobody can see
 * it: the user sells, buys, takes a dividend or receives a split at their bank, and none of it reaches
 * us. That is equally true of a book this desk built leg by leg on a manual account and of one adopted
 * whole from a bank — the numbers came from what the user told us, and nothing has checked them since.
 *
 * Gating it on `adopted` was wrong on both axes: it would have special-cased adoption for the life of
 * the book (an adopted book behaves exactly like any other once it is set up), and it would have
 * missed a manual book built right here, which has the identical problem.
 *
 * Paper and live books get nothing: a fill there was placed and watched by us, and asking the user to
 * verify our own execution would be both odd and corrosive.
 *
 * So every review of a broker-less book OPENS by confirming it. One tap for unchanged, otherwise the
 * numbers get corrected first — because every gate underneath reads quantities nobody has verified.
 */
export function _buildUnreadableVenueSection(state) {
    if (state?.workspace?.mode !== 'manual') return ''
    const held = (state?.ideas ?? []).filter(i => i?.actualWeight != null).length
    if (!held) return ''

    return [
        'THIS BOOK IS HELD SOMEWHERE WE CANNOT READ — CONFIRM IT BEFORE YOU READ IT.',
        `Its ${held} open holding(s) are recorded on the user's word. Nothing has verified them since:`,
        'they may have sold, trimmed, added, been paid a dividend or taken a split, and none of it',
        'reached us.',
        '',
        'So OPEN this review by asking whether the book below is still right — the names and the sizes.',
        'Keep it to one short question with an easy "yes, unchanged": it is a checkpoint, not an audit,',
        'and a review that starts with an interrogation is a review nobody comes back to.',
        '',
        'If anything HAS changed, fix that before reading anything into the numbers. Every judgment',
        'below rests on quantities nobody has checked: a position they sold months ago still shows here',
        'as held, at a price that has kept moving, and a weight computed from it is fiction. Correcting',
        'the book IS the first move of the review, not an interruption to it.',
        '',
        'A dividend, deposit or fee is a CASH movement, not a trade — say so plainly and record it as',
        'one; folded into P&L it would read as a gain the user never made.',
    ].join('\n')
}

/** The open book's id over whatever the block named; no open book (construction) → left as written. */
export function _stampPortfolioId(update, portfolioId) {
    if (!portfolioId || !update || typeof update !== 'object' || Array.isArray(update)) return update
    return { ...update, portfolioId }
}

/**
 * The account this book trades in also holds positions that are NOT this book's — say so, and say
 * what it does to the free-cash figure. See portfolioState.sharedAccountExposure for the review that
 * read an account's $0 as the book's own and trimmed six holdings to "raise cash".
 */
export function _sharedAccountLine(shared) {
    if (!shared?.positions) return ''
    const names = shared.symbols?.length ? ` (${shared.symbols.slice(0, 12).join(', ')}${shared.symbols.length > 12 ? ', …' : ''})` : ''
    return `SHARED ACCOUNT: the account(s) this book trades in also hold ${shared.positions} position(s) worth $${Math.round(shared.notional)} that are NOT in this book${names}. `
        + `The account's "available to deploy" is net of ALL of them — it is the ACCOUNT's free cash, not this book's. `
        + `A low or $0 figure there is never by itself a reason to trim this book: judge each holding on its thesis, conviction and drift against this book's own targets.`
}

export function _buildPortfolioStateSection(state, isReviewMode = false, reviewDelta = null) {
    // Ungrouped, for the reason agentUtils.formatMoney spells out: a comma in a number an agent
    // reads is a decimal point half the time, and `$94,500` came back as 94.5.
    const fmtMoney = (n) => {
        if (n == null) return '—'
        const abs = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0, useGrouping: false })
        return `${n >= 0 ? '+' : '-'}$${abs}`
    }
    const fmtPct = (n, decimals = 1) => {
        if (n == null) return '—'
        return `${n >= 0 ? '+' : ''}${n.toFixed(decimals)}%`
    }
    const fmtDrift = (drift) => {
        if (drift == null) return ''
        const pts = (drift * 100).toFixed(1)
        if (Math.abs(drift) < 0.01) return 'on target'
        return drift > 0 ? `OVERWEIGHT +${pts}pt` : `underweight ${pts}pt`
    }

    const date = new Date(state.computedAt).toISOString().slice(0, 10)
    // Title decides behaviour: "PORTFOLIO REVIEW STATE" triggers the review sub-phases (prompt);
    // "CURRENT PORTFOLIO" is live context during a normal update/edit — same data, no review.
    const title = isReviewMode
        ? `PORTFOLIO REVIEW STATE — computed ${date}`
        : `CURRENT PORTFOLIO — POSITIONS & P&L — as of ${date}`
    const header = [
        title,
        // The id a <portfolio_update> names — the server stamps it anyway (chatStream onUpdate), but a
        // schema that asks for a value the context never shows is one the model refuses to fill.
        state.portfolioId ? `Portfolio id: ${state.portfolioId}${state.portfolioName ? ` ("${state.portfolioName}")` : ''}` : null,
        formatWorkspaceLine(state.workspace),
        `Total notional: $${Math.round(state.totalNotional)} | Total P&L: ${fmtMoney(state.totalPnl)} (${fmtPct(state.totalPnlPct)})`,
        _sharedAccountLine(state.sharedAccount),
    ].filter(Boolean).join('\n')

    // "Live" here means MATCHED TO AN OPEN POSITION, which is what gives a holding a weight at all.
    const isLive  = (s) => s.actualWeight != null
    const live    = state.ideas.filter(isLive)
    const pending = state.ideas.filter(s => !isLive(s))

    const fmtConviction = (s) => {
        const cur = s.conviction?.level
        if (!cur) return ''
        const prev = s.convictionPrev?.level
        const trend = prev && prev !== cur ? ` (was ${prev})` : ''
        return `  conviction ${cur}${trend}`
    }

    // The FROZEN per-holding thesis (notes) + conviction rationale — rendered ONLY in review mode,
    // where the whole task is judging each holding intact / weakening / broken against the thesis it
    // was bought on. Omitted in construction/edit context to keep that (prompt-cached) tail lean.
    const thesisLine = (s) => {
        if (!isReviewMode) return ''
        const note = typeof s.notes === 'string' ? s.notes.trim() : ''
        const rat  = typeof s.conviction?.rationale === 'string' ? s.conviction.rationale.trim() : ''
        const parts = []
        if (note) parts.push(`thesis: ${note}`)
        if (rat && rat !== note) parts.push(`rationale: ${rat}`)
        return parts.length ? `\n           ↳ ${parts.join(' · ')}` : ''
    }

    // The holding's id. A review's whole output is a set of actions naming WHICH holding each one
    // acts on, and `<portfolio_update>` carries that as `itemId` — so the ids have to be in the
    // material the answer is written from. They used to appear in the EDIT MODE block too, built
    // from a list the CLIENT sent; when that list arrived empty the review still read fine (this
    // block comes from Mongo) and Atlas invented the ids, so every accepted change came back
    // not_found. That block is gone and these rows carry the real id, in every mode — an edit that
    // proposes a change names a holding exactly as a review does.
    const idTag = (s) => (s.ideaId ? `[${s.ideaId}] ` : '')

    // What the holding is authored AS, rather than what it is worth: the size, and the condition
    // trees a pending holding is waiting on. This is the content the deleted EDIT MODE block
    // existed for — rendered from the database now rather than from the client's list.
    const authoredLine = (s) => {
        const parts = []
        if (s.quantity != null) parts.push(`qty ${s.quantity}`)
        // A live holding is past its entry, so its entry tree is history — only the stop still binds.
        if (!isLive(s) && s.entryConditions?.length) parts.push(`entry: ${s.entryConditions.map(c => `"${c}"`).join(', ')}`)
        if (s.stopConditions?.length) parts.push(`stop: ${s.stopConditions.map(c => `"${c}"`).join(', ')}`)
        return parts.length ? `\n           ↳ ${parts.join(' · ')}` : ''
    }

    /**
     * WHAT THIS USER HAS ALREADY TURNED DOWN on this holding.
     *
     * A review proposes from the book's CURRENT STATE, which has no memory of a change the user
     * queued and then cancelled — so the same trim came back the next week, identically, and the
     * desk read as not listening. originRegistry has been recording each refusal on the holding
     * since the queue shipped; nothing read it back until now.
     *
     * Deliberately NOT a prohibition. A name that has moved since is a different argument, and a
     * desk forbidden from ever re-raising a trim would be worse than one that repeats itself. What
     * it must not do is re-propose the same thing as though it were new.
     */
    const declinedLine = (s) => {
        const d = s.declinedChanges ?? []
        if (!d.length) return ''
        const when = (at) => (at ? new Date(at).toISOString().slice(0, 10) : '?')
        return `\n           ↳ DECLINED by the user: ${d.map(x => `${x.action} (${when(x.at)})`).join(', ')}`
    }

    const liveLines = live.map(s => {
        const target  = s.allocationRatio != null ? `target ${Math.round(s.allocationRatio * 100)}%` : 'target —'
        const actual  = `actual ${Math.round(s.actualWeight * 100)}%`
        const drift   = fmtDrift(s.drift)
        const pnl     = `P&L ${fmtMoney(s.pnl)} (${fmtPct(s.pnlPct)})`
        const age     = s.thesisAgeDays != null ? `${s.thesisAgeDays}d` : ''
        const earn    = s.upcomingEarnings ? `  ⚠ earnings ${s.upcomingEarnings.date}` : ''
        return `  ${idTag(s)}${s.asset.padEnd(6)} ${(s.direction ?? '').padEnd(6)} ${target}  ${actual}  ${drift}  ${pnl}  ${age}${fmtConviction(s)}${earn}${authoredLine(s)}${declinedLine(s)}${thesisLine(s)}`
    })

    const pendingLines = pending.map(s => {
        const target = s.allocationRatio != null ? `target ${Math.round(s.allocationRatio * 100)}%` : 'target —'
        const earn   = s.upcomingEarnings ? `  ⚠ earnings ${s.upcomingEarnings.date}` : ''
        return `  ${idTag(s)}${s.asset.padEnd(6)} ${s.direction?.padEnd(6) ?? '      '} ${target}  [${s.status}]${earn}${authoredLine(s)}${declinedLine(s)}${thesisLine(s)}`
    })

    const sections = [header]
    const deltaBlock = isReviewMode ? _formatReviewDelta(reviewDelta) : null
    if (deltaBlock) sections.push(deltaBlock)
    if (liveLines.length)    sections.push(`Live positions:\n${liveLines.join('\n')}`)
    if (pendingLines.length) sections.push(`Pending (awaiting entry):\n${pendingLines.join('\n')}`)

    const sectorRows = Array.isArray(state.sectors) ? state.sectors : []
    if (sectorRows.length > 0) {
        const sectorLines = sectorRows.map(s => {
            const target = s.targetWeight != null ? `target ${Math.round(s.targetWeight * 100)}%` : 'target —'
            const actual = s.actualWeight != null ? `actual ${Math.round(s.actualWeight * 100)}%` : 'actual —'
            const drift  = fmtDrift(s.drift)
            return `  ${String(s.sector).padEnd(20)} ${target}  ${actual}  ${drift}`
        })
        sections.push(`Sector weights:\n${sectorLines.join('\n')}`)
    }

    sections.push(isReviewMode
        ? 'Use this data as the starting point for the review. The value in [brackets] before each ticker is that holding\'s itemId — it is the ONLY source of itemId for a <portfolio_update>, so copy it exactly and never compose one from the ticker or from earlier in this conversation. Do not call get_quotes for tickers already shown above — prices are current. Judge each holding intact / weakening / broken against the thesis + rationale shown beneath it. Propose specific actions (rebalance, trim, add, exit, swap) where the data warrants it.'
        : 'This is the live book you are helping with — the workspace, holdings and per-position + total P&L are current, and it is the ONLY description of this book you have. The value in [brackets] before each ticker is that holding\'s itemId: copy it exactly when an edit names a holding, and never compose one from the ticker or from earlier in this conversation. Do not call get_quotes for tickers already shown above. Ground any answer or proposed edit in these actual positions and P&L; do NOT run a full scheduled review unless the user asks for one.')

    return sections.join('\n\n')
}
