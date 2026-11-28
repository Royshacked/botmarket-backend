// "FIND ONE FOR ME", in a background build (docs/design/modes-and-builders.md M18, step 8 — Roy, 2026-11-20): the trader's
// card answered with no name → two or three names from the house's list → a card asks the user which → the build goes
// on with it. Since 2026-11-28 the TRADER picks them (mentorPicks.service; forecast-view.md §6 — Argus is dropped), on
// the same gate the stock picker had: only names on today's lists.
//
// Built as a factory so the tests run it with a stub picker.

import { mentorPicks } from '../mentorPicks.service.js'
import { logger } from '../logger.service.js'

const LOG = '[candidates]'
export const FIND_ONE = 'Find one for me'
const DEFAULT_HORIZON = 'swing'

/** The pick card's one question: the candidates as options, a ticker of their own as Other. Pure. */
export function pickQuestion(candidates = [], reply = '') {
    const why = String(reply ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
    return {
        id: 'name', header: 'Name', multiSelect: false, other: true,
        question: candidates.length ? 'Which name should the trader build?' : `The trader found no name on the house's list${why ? `: ${why}` : ''} — type a ticker to build instead.`,
        options: candidates.map(c => ({ label: c.ticker, ...(c.thesis ? { description: c.thesis } : {}) })),
    }
}

export function makeCandidates({ pick = (args) => mentorPicks(args) } = {}) {
    /** @returns {Promise<{ candidates: { ticker: string, thesis: string }[], reply: string }>} never throws */
    async function find({ userId, horizon = DEFAULT_HORIZON }) {
        try {
            const r = await pick({ userId, horizon })
            return { candidates: Array.isArray(r?.candidates) ? r.candidates : [], reply: r?.reply ?? '' }
        } catch (err) {
            logger.warn(LOG, 'the picks failed', err.message)
            return { candidates: [], reply: 'the trader could not pick just now' }
        }
    }
    return { find }
}

export const candidates = makeCandidates()
