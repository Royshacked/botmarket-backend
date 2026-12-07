/**
 * `start_analysis` — the user's YES to Axl's offer (docs/design/axl-analysis-offer.md §3; Roy 2026-12-07): our analysis
 * department starts covering a company or a theme the house does not cover. The work runs in the background
 * (services/analysis.service.js); the turn answers at once, the first read lands in the chat when it is ready. Bound to
 * the user and the session (where the read goes); with no session (a direct message) the tool is not offered.
 */

import { makeToolHandler } from '../agentUtils.js'
import { startAnalysis as defaultStart } from '../analysis.service.js'

const LOG = '[analysisTool]'

export const ANALYSIS_TOOL_SPEC = {
    start_analysis: `Start OUR ANALYSIS DEPARTMENT covering a company or a theme — ONLY after the user said yes to your offer (a company get_company_view found uncovered, or a theme the house does not track). Pass \`company\` (one ticker) OR \`theme\` (its name), and \`question\` (what the user wanted to know, standing alone). It runs in the background: tell the user it has started and that you will bring the department's first read here when it is ready (a few minutes). Never call it without the user's yes; never for a name that is covered already. If it refuses, say why in your own plain words.`,
}

/** @returns {{ start_analysis: Function }} */
export function makeAnalysisHandlers({ userId, sessionId }, { start = defaultStart } = {}) {
    return {
        start_analysis: makeToolHandler('start_analysis', async ({ company = null, theme = null, question = null } = {}) => {
            if (!sessionId) return 'Not here — the analysis can only be started from the chat.'
            const r = await start({ userId, sessionId, company, theme, question })
            if (!r.ok) return `NOT STARTED: ${r.reason}. Tell the user in your own words.`
            return `STARTED: our analysis department is now working on ${r.title}. Tell the user it has started and you will bring the first read here when it is ready (a few minutes) — and that from now on the department keeps following it.`
        }, (err) => `Could not start the analysis: ${err.message}`, LOG),
    }
}
