// The Forecast mode's commits (docs/design/forecast-questions.md §1): CONFIRM puts the built question into the house's NEW
// network (network/userQuestion.saveUserQuestion, since 2026-12-13: the question, its odds and its influences). DISMISS is the
// pipe's own discard (act.js): nothing saved, the build's slot freed for the next. The draft is read from the desk's
// agentState, never from the client. The contract is mentor.actions.js's.

import { markQuestion as defaultMark } from '../../forecastQuestions.service.js'

const defaultSave = async (draft) => (await import('../../network/userQuestion.js')).saveUserQuestion(draft)

export const FORECAST_REASONS = Object.freeze({
    nothing_to_commit: 'There is no built question to confirm.',
    not_built: 'Building questions into the forecast is not open yet.',
    head_moved: 'The forecast changed while your question was built — build it again.',
})

export function makeForecastActions({ save = defaultSave, mark = defaultMark } = {}) {
    return {
        /** Confirm: the built question goes into the house's network. */
        async generate({ state }) {
            const draft = state?.draft
            // An ANSWER (the house tracks it already) has nothing to confirm: its summary offers Done only.
            if (!draft || draft.kind === 'answer') return { reason: 'nothing_to_commit' }
            const out = await save(draft)
            if (!out?.ok) return { reason: out?.reason ?? 'not_built' }
            await Promise.resolve(mark(state?.question?.recordId, { status: 'saved', question: out.question, entity: out.entity })).catch(() => {})
            // No entity to seal: the table is cleared (the build with it) and the session goes on.
            return { result: { saved: true, ...out }, seal: null, after: {} }
        },
    }
}

export const forecastActions = makeForecastActions()
