/**
 * `get_company_view` — Axl's read of the house's work on ONE company (docs/design/axl-one-voice.md, Roy 2026-11-21): the
 * house analyst's trade (since 2026-12-05 the only company read — prometheus-company-layer.md §11), our measured technical
 * profile and the house's forecast on it (services/companyView.service.js). Read only: nothing is queued from here.
 */

import { makeToolHandler } from '../agentUtils.js'
import { companyView as defaultCompanyView, formatCompanyView, formatCompanyViewForUser } from '../companyView.service.js'

const LOG = '[companyViewTool]'

export const COMPANY_VIEW_TOOL_SPEC = {
    get_company_view: `The HOUSE'S WORK on one company: the house's FORECAST on it (its call and odds near and far, the house's story, what could lift it and what could sink it), the house analyst's trade on it (his verdict and target on each horizon, dated, why, what breaks it) — or none, with what to offer; and our technical profile, measured from its candles (what holds, ATR, false breaks, day trade or swing). Call it for a VIEW on a company — is it good for investment, is it a buy, how is it for the long term, the risks, the valuation, how it trades, is it exposed to an event — not for "what happened / why is it down" (that is the news). Answer in your own voice: each part said as the house's, dated; your own reading (news, web, knowledge) as yours.`,
}

/** A user reads the department's view in plain words; the admin, with the machinery named. @returns {{ get_company_view: Function }} */
export function makeCompanyViewHandlers({ view = defaultCompanyView, isAdmin = false } = {}) {
    return {
        get_company_view: makeToolHandler('get_company_view', async ({ symbol } = {}) => {
            const v = await view.view({ symbol })
            if (v.invalid) return 'symbol is required — one ticker, e.g. NVDA'
            return isAdmin ? formatCompanyView(v) : formatCompanyViewForUser(v)
        }, (err) => `Could not read the house's work on that company: ${err.message}`, LOG),
    }
}
