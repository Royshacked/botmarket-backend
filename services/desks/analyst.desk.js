// Prometheus — researches a company into house coverage. Working state: `{ active_symbol, draft }`;
// the coverage list and the standing thesis are read fresh every turn (_resolveCoverageContext).
// One definition for the HTTP desk stream and the session turn (unified-chat plan phase 4).

import { analystAgentService, MODES } from '../agents/analyst.agent.service.js'
import { coverageService } from '../../api/analyst/coverage.service.js'
import { sanitizeScanSeed } from '../scanSeed.util.js'
import { logger } from '../logger.service.js'
import { analystActions, ANALYST_REASONS } from './actions/analyst.actions.js'

const LOG = '[analyst:desk]'

// Enrich chatState with coverage data from the DB so the agent always knows what's already
// covered — without depending on the frontend to send it. The frontend can still override
// by pre-populating either field; we only fill what's missing.
// The house's forecast on a name as text (forecast.tools houseForecastText), imported when a coverage turn needs it.
const readHouseForecast = async (sym) => (await import('../tools/forecast.tools.js')).houseForecastText(sym)

export async function _resolveCoverageContext(chatState, seed, { houseForecast = readHouseForecast } = {}) {
    const state = { ...chatState }

    if (!state.coverage_symbols?.length) {
        try {
            state.coverage_symbols = await coverageService.listSymbols({ onError: 'throw' })
        } catch (err) {
            logger.warn(LOG, '_resolveCoverageContext: listSymbols failed (non-fatal)', err.message)
        }
    }

    // Check the active ticker — seed hand-off takes precedence over chatState.active_symbol.
    const ticker = seed?.ticker
        ? String(seed.ticker).toUpperCase().trim()
        : chatState.active_symbol
            ? String(chatState.active_symbol).toUpperCase().trim()
            : null

    // The house's forecast on the name (Roy, 2026-11-29: the analyst addresses it — never sets his target from it).
    if (ticker && !state.house_forecast) {
        try {
            state.house_forecast = await houseForecast(ticker)
        } catch (err) {
            logger.warn(LOG, '_resolveCoverageContext: the house forecast was not read (non-fatal)', err.message)
        }
    }

    if (ticker && !state.existing_coverage) {
        try {
            const existing = await coverageService.getCoverageBySymbol(ticker)
            if (existing) state.existing_coverage = existing
        } catch (err) {
            logger.warn(LOG, '_resolveCoverageContext: getCoverageBySymbol failed (non-fatal)', err.message)
        }
    }

    return state
}

/**
 * The working state after a turn: the coverage draft (a new one replaces the old) and the name in focus.
 * The coverage list and the standing thesis are not state — read fresh every turn.
 *
 * `standing`: whether THIS turn emitted the draft. The draft stays either way (it is the conversation's subject),
 * but a turn without a <coverage> block withdraws the right to save it — the latest turn decides (the panel's rule,
 * kept here now that the save reads the state). `editingSymbol` is the name of the thesis being revised, carried.
 */
export function analystNextState(prev, result, input = {}) {
    const draft = result.coverage ?? prev?.draft ?? null
    return {
        active_symbol: draft?.symbol || input.seed?.ticker || prev?.active_symbol || null,
        draft,
        standing: !!result.coverage,
        ...(prev?.editingSymbol ? { editingSymbol: prev.editingSymbol } : {}),
    }
}

/**
 * What the analyst reads to ANSWER a question Axl asks him (ask_specialist): the coverage book, and the standing thesis on
 * the first company named — the one the question is about. Never his working state: a question is not his build.
 */
export async function _askContext(asked) {
    const first = (Array.isArray(asked?.companies) ? asked.companies : []).map(c => String(c?.ticker ?? '').toUpperCase().trim()).find(Boolean)
    return _resolveCoverageContext(first ? { active_symbol: first } : {}, null)
}

/**
 * A thesis reopened for REVISION runs as a background build (Roy, 2026-11-21) — its first turn's note. Pure; one home for
 * both ways in (Axl's <edit>, chain/runner; the item's own edit, sessions.controller).
 */
export const revisionTitle = (symbol) => `${symbol ?? 'the name'} revision`
export function revisionNote(symbol) {
    const s = symbol ?? 'the name'
    return `[App note, not the user's words: the user asked to REVISE the ${s} thesis, and it runs in the background — they are not watching. Re-model it now on today's data: the price, the latest print, the Street's estimates, your estimate and multiple, and the target. Say what changed and why, and emit the revised <coverage>. If you still cannot defend a target, say plainly why and what would settle it. Do not ask the user anything you can settle yourself.]`
}

export const analystDesk = {
    agent: 'analyst',
    log:   LOG,
    // No `parse`: it served the desk's own HTTP /stream route, gone with the panels (8e); a session turn hands the desk
    // its state and input directly (phase 9 cleanup, 2026-10-20). Pythia's desk keeps its own.
    prepareInput: (input = {}) => ({ ...input, seed: sanitizeScanSeed(input.seed) }),
    nextState: analystNextState,
    // Unsealed work: a coverage draft.
    hasWork: (state) => !!state?.draft,
    // Revising a thesis: the coverage doc is the draft and the name in focus.
    // Reopened, the thesis in the book is the subject, not a proposal: nothing stands until Prometheus drafts one.
    stateFromEntity: (coverage) => ({ active_symbol: coverage?.symbol ?? null, draft: coverage ?? null, standing: false, editingSymbol: coverage?.symbol ?? null }),
    run: async ({ state, input, emit, common }) => analystAgentService.chatStream({
        ...common,
        chatState: await _resolveCoverageContext(state ?? {}, input.seed ?? null),
        seed:      input.seed ?? null,
        onPhase:   phase => emit('phase', { phase }),
    }),
    // ASKED through Axl (ask_specialist, Roy 2026-11-21): a question about a company, answered from the coverage and his
    // read tools — no <coverage>, no phases, no state. Writing or revising a thesis stays his mode (`run`).
    ask: async ({ common, asked }) => analystAgentService.chatStream({ ...common, chatState: await _askContext(asked), mode: MODES.ANSWER }),
    // The session's commits (plan phase 8, K2) — services/desks/act.js runs them. No direct edits (K3).
    actions: analystActions,
    reasons: ANALYST_REASONS,
    stateFields: ['coverage'],
    done: (result) => ({ reply: result.reply, phase: result.phase ?? null, ...(result.coverage ? { coverage: result.coverage } : {}) }),
}
