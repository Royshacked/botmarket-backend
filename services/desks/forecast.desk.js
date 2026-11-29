// THE FORECAST MODE's desk (docs/design/forecast-questions.md; Roy, 2026-11-29: "a builder mode like atlas and mentor and
// analyst"). A builder whose turn is CODE, not a chat: the card's answer (asking.answerForecast) checked the question and
// started this build only when the house does not track it (or the user chose "build mine anyway"); the turn runs the
// build (situation/userQuestion.js) and ends READY with a draft — the summary the user confirms — or NOT BUILT with why.
// Working state: `{ question: { text, by, verdict, near, company, recordId }, draft }`.

import { buildUserQuestion } from '../situation/userQuestion.js'
import { markQuestion } from '../forecastQuestions.service.js'
import { forecastActions, FORECAST_REASONS } from './actions/forecast.actions.js'

const LOG = '[forecast:desk]'
/** The line a build that ends with nothing starts with (builds.declineReason reads it). */
export const NOT_BUILT = 'NOT BUILT —'

const _deps = { build: (args) => buildUserQuestion(args), mark: (id, set) => markQuestion(id, set) }
export function _setDeps(d) { Object.assign(_deps, d) }

/** The state after a turn: the draft a build made (or none), the question kept. Pure. */
export function forecastNextState(prev, result) {
    return { ...(prev ?? {}), question: result.question ?? prev?.question ?? null, draft: result.draft ?? null }
}

export const forecastDesk = {
    agent: 'forecast',
    log:   LOG,
    nextState: forecastNextState,
    // A build on the table is work too: a NOT BUILT one has no draft, and Dismiss (the pipe's discard) must clear it.
    hasWork: (state) => !!state?.draft || !!state?.build,
    run: async ({ state, common }) => {
        const q = state?.question
        if (!q?.text) return { reply: `${NOT_BUILT} there is no question to build.` }
        const r = await _deps.build({ question: q.text, by: q.by ?? null, check: q, userId: common?.userId ?? null })
        if (!r?.ok) {
            await Promise.resolve(_deps.mark(q.recordId, { status: 'declined', reason: r?.reason ?? null })).catch(() => {})
            return { reply: `${NOT_BUILT} ${r?.reason ?? 'it could not be built'}.`, question: q }
        }
        await Promise.resolve(_deps.mark(q.recordId, { status: 'ready', cost_usd: r.cost_usd ?? null })).catch(() => {})
        return { reply: r.summary, draft: r.draft, question: q }
    },
    actions: forecastActions,
    reasons: FORECAST_REASONS,
    done: (result) => ({ reply: result.reply, ...(result.draft ? { draft: result.draft } : {}) }),
}
