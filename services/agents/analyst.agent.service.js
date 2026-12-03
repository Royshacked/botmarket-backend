// The Analyst agent (P3) — a buy-side research analyst. Streams a research conversation and emits a
// <coverage> draft (the variant-perception thesis + our price target vs the Street + kill-criteria).
// The desk shape every artifact-emitting agent shares: the agent captures the raw <coverage> block
// and returns it as a DRAFT for preview; normalization + persistence happen at initiate
// (coverage.service.initiateCoverage), exactly as Pythia's <tilt> is normalized at publish and
// Mentor's <setup> at save.

import { fileURLToPath } from 'url'
import { makePhaseCapture, runAgentStream } from '../agentIO.js'
import { parseEmitBlock } from '../agentIO.js'
import { toolsFor } from '../agentTools.registry.js'
import { consultDescription } from '../deepThink.service.js'
import { dirname, join } from 'path'

import { getFundamentals, getEarnings, getStockPeers, getSectorSnapshot, getMacroSnapshot } from '../../providers/fmp.provider.js'
import { getSecFilings } from '../../providers/sec.provider.js'
import { makePromptLoader, cleanReply, makeToolHandler, buildAudienceSection, attachTurnContext, LANGUAGE_RULE, VOICE_RULE, BREVITY_RULE, VENUE_RULE, buildStandingProposalRule, COMMON_TOOL_HANDLERS, cachedBlock, normalizeMessages } from '../agentUtils.js'
import { makeTradingContextHandlers, buildVenueSection } from '../tools/tradingContext.tools.js'
import { makeMarketHoursHandlers, MARKET_HOURS_TOOL_SPEC } from '../tools/marketHours.tools.js'
import { buildTagCaptures } from '../llmStream.util.js'
import { DESKS } from '../desks/registry.js'
import { makeRouteCapture, buildRouteRule } from '../routing.util.js'
import { VALUATION_TOOLS, VALUATION_TOOL_HANDLERS } from '../tools/valuation.tools.js'
import { makeForecastHandlers, FORECAST_TOOL_SPEC } from '../tools/forecast.tools.js'
import { logger } from '../logger.service.js'
import { REMEMBER_DESCRIPTION } from '../tools/userProfile.tools.js'

const __dirname   = dirname(fileURLToPath(import.meta.url))
const LOG         = '[analystAgent]'
const PROMPT_PATH = join(__dirname, '../../prompts/analyst_system_prompt.md')
const _systemPrompt = makePromptLoader(PROMPT_PATH, LOG)
const MAX_MESSAGES = DESKS.analyst.maxMessages

// A MODE of Prometheus is not a desk of its own: the spine stays, and on a mode's turn one more cached block narrows
// it to that mode's verdict instead of a <coverage> draft. Injected as its own block so the coverage-mode prefix
// stays byte-identical and keeps its cache. (The first mode, the quick read on an Aether name, went with the event
// board on 2026-11-18.)
// HORIZON VIEW — a covered name's OTHER horizon (docs/design/argus-rework.md step 3, two targets, stage 1): a Mentor build
// on a horizon the coverage's one target does not answer. A `<horizon_view>` beside the coverage, never a rewrite of it.
const _horizonMode = makePromptLoader(join(__dirname, '../../prompts/analyst_mode_horizon.md'), LOG)
const HORIZON_LOG = '[analystAgent-horizon]'   // its own ledger row
// ANSWER — a question about a company that Axl asks him (ask_specialist, Roy 2026-11-21: "how is NVDA for investment" is the
// analyst's to answer, not Axl's): from the standing thesis and his read tools, in conversation — no <coverage>, no phases.
const _answerMode = makePromptLoader(join(__dirname, '../../prompts/analyst_mode_answer.md'), LOG)
const ANSWER_LOG = '[analystAgent-answer]'   // its own ledger row
// (The CATALYST READ mode — the Hotlist's run-up read and Mentor's short term swing read — was DELETED with the Hotlist,
// 2026-11-29.)
export const MODES = Object.freeze({ COVERAGE: null, HORIZON: 'horizon', ANSWER: 'answer' })
const MODE_LOG = { horizon: HORIZON_LOG, answer: ANSWER_LOG }

export const TOOLS = [
    // web_search leads, then the SHARED valuation module (its own single home), then the
    // read tools. Order is preserved exactly — prompt caching keys off the array prefix.
    ...toolsFor({
        web_search: '',
    }),
    ...VALUATION_TOOLS,   // get_consensus, compute_valuation (P2)
    ...toolsFor({
        get_fundamentals: `Company fundamentals for a single ticker: sector/industry, market cap, valuation, margins, ROE, growth. The Phase-1 profile read.`,
        get_sec_filings: `What the company actually filed with the SEC: latest 8-K (2.02 = earnings release), 10-Q, 10-K, with dates + links. Free EDGAR read — confirm what happened, don't rely on memory. US filers only.`,
        get_earnings: `Next earnings date + EPS estimate, and the last 4 quarterly EPS actuals vs estimates (surprise %). Use it for the catalyst calendar and the beat/miss track record.`,
        get_stock_peers: `The fundamental peer cohort (same sector/size) for a ticker — the comp set for a relative-multiple argument.`,
        get_sector_snapshot: `Today’s sector rotation — every sector ranked leaders→laggards. Backdrop for whether the group is a tailwind or headwind. No arguments.`,
        get_macro_snapshot: `Hard macro regime: treasury curve, key econ indicators, sector move. The top-down backdrop for a long-horizon thesis. No arguments.`,
        get_short_interest: `Short % of float + days-to-cover for a US single stock (FINRA, ~2-week lag). Crowded-bearish / squeeze context for the thesis. No ETFs/crypto.`,
        get_options_context: `Options positioning for a US equity/ETF: put/call ratio + ATM implied vol (nearest expiry). How big a move the market is pricing around a catalyst.`,
        // The account tool TURNED OFF 2026-11-21 (Roy): the user's accounts have no place in coverage — on prod it fed a
        // TSLA coverage build the paper account's numbers, and the build opened a trade.
        check_broker_symbol: `Check whether a name is actually TRADABLE at the user's connected live broker, and what the broker calls it. Coverage on a name the user physically cannot buy is research nobody can act on — check before initiating, and say so in the thesis if the name is unavailable. tradable null means the broker could not be reached: UNKNOWN, never treat as unavailable.`,
        // APPENDED, never inserted — the snapshot compares by index and prompt caching keys off
        // the array prefix.
        get_market_hours: MARKET_HOURS_TOOL_SPEC.get_market_hours,
    }),
    // THE HOUSE'S FORECAST on the name, its industry and themes (forecast-view.md §5; Roy, 2026-11-28 — in the slot Pythia's
    // case held: the situation network replaces her). Ahead of remember_about_user and consult, which stay last.
    ...toolsFor({ get_forecast: FORECAST_TOOL_SPEC.get_forecast }),
    ...toolsFor({
        // Appended too. The reasoning sidecar (services/deepThink.service.js): one bounded decision
        // put to a stronger model and handed back as a tool result. The mechanism half of this
        // description is shared with every other desk; the clause below is this desk's own judgment
        // about WHEN, and is the only part that does not transfer.
        // consult is contractually last at every desk that declares it.
        // ABOUT THE USER (one-axl.md step 3): a lasting fact the user states — the handler is runAgentStream's.
        remember_about_user: REMEMBER_DESCRIPTION,
        consult: consultDescription(`Reach for it in exactly three situations: **the price target you are about to publish** — our number against the Street IS the edge, so the multiple and the arithmetic behind it have to hold up to someone attacking them; **a variant perception you cannot separate from consensus** — the bull and bear cases read as evenly weighted and you must say which way the evidence actually leans rather than splitting the difference; and **two valuation methods that disagree materially** (a DCF against comps, say) where you have to decide which one governs the target and defend that choice.`),
    }),
]


const TOOL_HANDLERS = {
    ...VALUATION_TOOL_HANDLERS,
    ...makeForecastHandlers(),
    get_fundamentals:    makeToolHandler('get_fundamentals',    ({ ticker }) => getFundamentals(ticker),  (e, { ticker }) => `Could not fetch fundamentals for ${ticker}: ${e.message}`, LOG),
    get_sec_filings:     makeToolHandler('get_sec_filings',     ({ ticker }) => getSecFilings(ticker),    (e, { ticker }) => `Could not fetch SEC filings for ${ticker}: ${e.message}`, LOG),
    get_earnings:        makeToolHandler('get_earnings',        ({ ticker }) => getEarnings(ticker),      (e, { ticker }) => `Could not fetch earnings for ${ticker}: ${e.message}`, LOG),
    get_stock_peers:     makeToolHandler('get_stock_peers',     ({ ticker }) => getStockPeers(ticker),    (e, { ticker }) => `Could not fetch peers for ${ticker}: ${e.message}`, LOG),
    get_sector_snapshot: makeToolHandler('get_sector_snapshot', () => getSectorSnapshot(),                (e) => `Could not fetch sector snapshot: ${e.message}`, LOG),
    get_macro_snapshot:  makeToolHandler('get_macro_snapshot',  () => getMacroSnapshot(),                 (e) => `Could not fetch macro snapshot: ${e.message}`, LOG),
    ...COMMON_TOOL_HANDLERS,   // get_short_interest, get_options_context, get_derivatives_context
    // Unbound (market hours belong to the instrument, not the user) — so it lives in the
    // static map, unlike the venue handlers that are rebuilt per request around a userId.
    ...makeMarketHoursHandlers(),
}

export const analystAgentService = { chatStream }

async function chatStream({
    messages, chatState = {}, seed = null, audience = null, mode = MODES.COVERAGE,
    model: requestedModel, reasoningEffort, userId,
    onToken, onToolStart, onReasoning, onPhase, onChart, signal, onSpend,
    _run = runAgentStream,   // the shared contract-test seam — see runAgentStream in agentIO.js
    _venueSection = buildVenueSection,
}) {
    const systemPrompt  = _buildSystemPrompt(chatState, seed, audience, mode)
    // The venue (mode / broker / accounts / free cash) rides the last USER message rather than
    // the system prompt: free cash moves whenever anything fills, so a volatile system block
    // would sit ahead of the whole conversation in the cache prefix. See buildVenueSection.
    const builtMessages = attachTurnContext(
        attachTurnContext(normalizeMessages(messages, MAX_MESSAGES), _buildTurnContext(chatState)),
        await _venueSection(userId))


    const phase = makePhaseCapture(6, onPhase)
    // Suppress every emit tag from the token stream; capture phase live. <coverage> is suppressed and
    // parsed from `raw` afterward (same as Pythia parses <tilt>).
    // …plus the shared routing tags: the user asked to be sent to another desk with a name.
    const route = makeRouteCapture('analyst')
    const tagCaptures = buildTagCaptures({ phase: phase.capture, ...route.captures })

    // Each mode is booked under its own ledger key (agentKeyFromLog): the log tag is the key, so the tag is what differs.
    const raw = await _run({
        log: MODE_LOG[mode] ?? LOG, requestedModel, userId, messages: builtMessages, systemPrompt,
        tools: TOOLS, toolHandlers: { ...TOOL_HANDLERS, ...makeTradingContextHandlers(userId) },
        reasoningEffort, signal, onToken, tagCaptures, onToolStart, onReasoning, onChart, onSpend,
    })

    const { reply, coverage, broken } = _parseAnalystResponse(raw)
    logger.info(LOG, 'chatStream done', { replyLength: reply.length, hasCoverage: Boolean(coverage), ...(broken ? { coverageBroken: true } : {}), mode, phase: phase.get() })
    const routing = route.result()   // { route, routeSymbol, opening, edit } — the controller validates
    // A horizon view never rewrites the coverage: its <horizon_view> is what comes back, any <coverage> dropped.
    if (mode === MODES.HORIZON) return { reply, phase: phase.get(), horizonView: _parseHorizonView(raw), ...routing }
    // An answer never drafts: what it says is the reply, any <coverage> dropped.
    if (mode === MODES.ANSWER) return { reply, phase: null, ...routing }
    // The coverage is a DRAFT — returned for preview, NOT saved. Initiating persists it (P1).
    return { reply, phase: phase.get(), ...(coverage ? { coverage } : {}), ...(broken ? { coverageBroken: true } : {}), ...routing }
}

// ─── Coverage extraction (pure) ───────────────────────────────────────────────
// Pull the <coverage> JSON out of raw model output. Returns the visible reply (block stripped) + the
// parsed draft (null when absent, malformed, or missing a symbol). A "no-edge" turn emits no block.
export function _parseAnalystResponse(raw) {
    const text  = raw ?? ''
    const reply = cleanReply(text)
    const coverage = _cleanDraft(parseEmitBlock(text, 'coverage', LOG))
    // A block WRITTEN but unreadable (bad JSON, no symbol) is a broken answer, never his pass (Roy, 2026-12-03: a Hold lost
    // to a formatting slip read as "no edge"). The caller asks once more.
    const broken = !coverage && /<coverage\b/i.test(text)
    return { reply, coverage, ...(broken ? { broken: true } : {}) }
}

const _txt = (v, n = 600) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null)
/**
 * The <horizon_view> block, checked: a known book, a numeric target. The horizon and the rating are settled at the save
 * (coverage.service normalizeHorizonView — the book's horizons, the house's bands). Null with no usable block — a pass.
 */
export function _parseHorizonView(raw) {
    const q = parseEmitBlock(raw ?? '', 'horizon_view', LOG)
    if (!q || typeof q !== 'object' || Array.isArray(q)) return null
    const book = q.book === 'long_term' || q.book === 'long term' ? 'long_term' : q.book === 'swing' ? 'swing' : null
    const t = q.target && typeof q.target === 'object' ? q.target : { value: q.target }
    const value = Number(t.value)
    if (!book || !(value > 0)) return null
    return {
        book,
        rating: _txt(q.rating, 20),
        target: { value, horizon: _txt(t.horizon, 4), low: Number.isFinite(Number(t.low)) ? Number(t.low) : null, high: Number.isFinite(Number(t.high)) ? Number(t.high) : null },
        why: _txt(q.why, 800),
        kill: (Array.isArray(q.kill) ? q.kill : []).map(k => _txt(k, 200)).filter(Boolean).slice(0, 4),
    }
}

// Light guard on the draft (full normalization happens at initiate): must be an object with a symbol.
function _cleanDraft(c) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null
    if (typeof c.symbol !== 'string' || !c.symbol.trim()) return null
    return { ...c, symbol: c.symbol.toUpperCase().trim() }
}

// The plausibility flags standing against the last model (coverage.service `_plausibilityFlags`).
//
// They ride on the stored doc, so update mode already showed them to the agent — as two unlabelled
// objects in a 60-line JSON dump, which is the same as not showing them. The last re-model read a
// flagged 30x bear leg and moved it FURTHER out (TSLA, 42 → 36, widening the band to 11.7x), because
// nothing in the prompt said what the array was or that it was owed an answer.
//
// So they come out of the dump and get named. Framed as the desk's objections rather than as
// instructions: the analyst may defend a leg — arguing a name re-rates outside its own history is a
// legitimate variant view, which is exactly why these RECORD rather than refuse — but it must now
// answer instead of stepping over.
// `flags` come out to be NAMED below; `monitor` comes out because it is the monitor's bookkeeping
// (next check, check count, edge category, cooldown stamps) and says nothing about the thesis —
// tokens on every update-mode turn for a reader that has no use for them.
//
// `revisions` is CAPPED, not dropped: it is the append-only trail (newest first), and the monitor
// re-models a name off every earnings date, so an old thesis carries dozens of entries — each one
// re-shipped whole into every future update-mode prompt, unbounded token creep for a reader that
// needs the recent arc, not the archaeology. The stored trail stays complete; only the prompt is
// trimmed. The most recent PROMPT_REVISIONS are what "reference what's changed since the prior
// view" actually reads.
const PROMPT_REVISIONS = 5
const _forPrompt = ({ flags, monitor, revisions, ...rest }) => (   // eslint-disable-line no-unused-vars -- flags/monitor destructured away on purpose
    Array.isArray(revisions) && revisions.length > PROMPT_REVISIONS
        ? { ...rest, revisions: revisions.slice(0, PROMPT_REVISIONS) }
        : { ...rest, ...(revisions !== undefined ? { revisions } : {}) }
)
function _objectionsBlock(flags) {
    const list = (Array.isArray(flags) ? flags : [])
        .map(f => ({ leg: typeof f?.leg === 'string' ? f.leg.trim() : '', detail: typeof f?.detail === 'string' ? f.detail.trim() : '' }))
        .filter(f => f.detail)
    if (!list.length) return ''
    return `\n\nSTANDING OBJECTIONS to the model above — the desk's automated coherence checks flagged these`
        + ` and they are UNANSWERED. Address every one: either fix the leg, or state plainly in the thesis`
        + ` what justifies it. Do not re-emit the same numbers without saying which you chose and why.\n`
        + list.map(f => `  • ${f.leg ? `[${f.leg} leg] ` : ''}${f.detail}`).join('\n')
}

/**
 * SESSION-STABLE only. The draft moved to _buildTurnContext — it changes every turn, and in
 * `system` that sat ahead of the whole conversation in the cache prefix, so the history breakpoint
 * behind it could never hit. See agentUtils.attachTurnContext.
 *
 * `existing_coverage` deliberately STAYS: it is the stored thesis, fetched once for the session and
 * byte-identical thereafter — it is the draft that moves, not everything shaped like JSON.
 */
export function _buildSystemPrompt(chatState, seed = null, audience = null, mode = MODES.COVERAGE) {
    const today  = new Date().toISOString().slice(0, 10)
    const active = chatState?.active_symbol || 'none'
    const answering = mode === MODES.ANSWER
    const existingBlock = chatState?.existing_coverage && answering
        ? `\nTHE STANDING THESIS on ${chatState.existing_coverage.symbol} — answer from it; this is a question, not a revision.\n`
            + `${JSON.stringify(_forPrompt(chatState.existing_coverage), null, 2)}`
            + _objectionsBlock(chatState.existing_coverage?.flags)
        : chatState?.existing_coverage
        ? `\nEXISTING COVERAGE — update mode: this name is already in the book. Revise the thesis rather than starting from scratch. Reference what's changed since the prior view.\n`
            + `${JSON.stringify(_forPrompt(chatState.existing_coverage), null, 2)}`
            + _objectionsBlock(chatState.existing_coverage?.flags)
        : ''
    const coverageListBlock = chatState?.coverage_symbols?.length && answering
        ? `\nCOVERAGE BOOK — names the house covers: ${chatState.coverage_symbols.join(', ')}.`
        : chatState?.coverage_symbols?.length && !chatState?.existing_coverage
        ? `\nCOVERAGE BOOK — names already in coverage: ${chatState.coverage_symbols.join(', ')}.\nIf the user asks to research or cover one of these names and you are NOT in update mode, do NOT start the research. Instead, tell them the name is already in the book and ask whether they want to update the existing thesis or work on a different name.`
        : ''
    // A candidate HANDED OVER for research (a hand-off seed). Start Phase 1 with this name + the read that came with it as
    // a provisional input — VERIFY it, don't take it on faith, and form your OWN view.
    const seedBlock = seed?.ticker
        ? `\nHAND-OFF SEED (research this candidate): ticker=${seed.ticker}${seed.sector ? `, sector=${seed.sector}` : ''}`
            + `${seed.thesis ? `\n  the rationale it came with: ${seed.thesis}` : ''}${seed.analysis ? `\n  the read it came with: ${seed.analysis}` : ''}`
            + `\n  → Start here, verify that read against the tools, then form your own variant view.`
        : ''
    const audienceBlock = buildAudienceSection(audience)
    const dynamic = `---
CURRENT DATE: ${today}. Resolve relative dates (this quarter, next earnings) against it.
${audienceBlock ? `
${audienceBlock}

` : ''}Active name: ${active}${seedBlock}${coverageListBlock}${existingBlock}`
    return [
        cachedBlock(_systemPrompt() + buildRouteRule('analyst') + LANGUAGE_RULE + VOICE_RULE + VENUE_RULE + buildStandingProposalRule('coverage', 'Initiate / Revise') + BREVITY_RULE),
        // The mode module AFTER the spine and BEFORE the dynamic block, as its own cached block:
        // coverage turns keep their prefix untouched, and a mode's turns share one across names.
        ...(mode === MODES.HORIZON ? [cachedBlock(_horizonMode())] : []),
        ...(answering ? [cachedBlock(_answerMode())] : []),
        { type: 'text', text: dynamic },
    ]
}

/**
 * The one per-TURN thing Prometheus carries: the coverage being drafted. Rides on the last user
 * message so it is frozen history by the next turn. PURE; '' when there is no draft yet.
 */
export function _buildTurnContext(chatState) {
    const draft = chatState?.draft
        ? `---\nDraft coverage so far (carry set fields forward, only change what's discussed):\n${JSON.stringify(chatState.draft, null, 2)}`
        : ''
    // THE HOUSE'S FORECAST on the name, given by code to every coverage turn (Roy, 2026-11-29): the thesis answers it.
    const house = chatState?.house_forecast ? `---\nTHE HOUSE'S FORECAST on the name (address it — see "The house's forecast"):\n${chatState.house_forecast}` : ''
    return [draft, house].filter(Boolean).join('\n')
}

