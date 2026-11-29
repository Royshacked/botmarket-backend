// The Forecast mode's commits (docs/design/forecast-questions.md §1): CONFIRM puts the built question into the house's
// network (situation/userQuestion.saveUserQuestion — a new run, or a one-company part). DISMISS is the pipe's own discard
// (act.js): nothing saved, the build's slot freed for the next. The draft is read from the desk's agentState, never from the client. The contract is mentor.actions.js's.

import { saveUserQuestion as defaultSave } from '../../situation/userQuestion.js'
import { markQuestion as defaultMark } from '../../forecastQuestions.service.js'

// Roy's review card for the new run (forecast-questions.md §6 3), imported when one is saved.
const defaultReview = async (runId) => (await import('../../situation/review.js')).postReviewCard(runId)

export const FORECAST_REASONS = Object.freeze({
    nothing_to_commit: 'There is no built question to confirm.',
    not_built: 'Building questions into the forecast is not open yet.',
    head_moved: 'The forecast changed while your question was built — build it again.',
})

export function makeForecastActions({ save = defaultSave, mark = defaultMark, review = defaultReview } = {}) {
    return {
        /** Confirm: the built question goes into the house's network. */
        async generate({ state }) {
            const draft = state?.draft
            // An ANSWER (the house tracks it already) has nothing to confirm: its summary offers Done only.
            if (!draft || draft.kind === 'answer') return { reason: 'nothing_to_commit' }
            const out = await save(draft)
            if (!out?.ok) return { reason: out?.reason ?? 'not_built' }
            await Promise.resolve(mark(state?.question?.recordId, { status: 'saved', ...(out.run_id ? { run_id: out.run_id } : {}), ...(out.part ? { part: out.part } : {}) })).catch(() => {})
            if (out.run_id) Promise.resolve(review(out.run_id)).catch(() => {})
            // No entity to seal: the table is cleared (the build with it) and the session goes on.
            return { result: { saved: true, ...out }, seal: null, after: {} }
        },
    }
}

export const forecastActions = makeForecastActions()
