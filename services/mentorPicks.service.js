// MENTOR PICKS THE NAME (docs/design/forecast-view.md §6 1; Roy, 2026-11-28: Argus is dropped, "job C and D can be done
// by Mentor"). When a user wants a trade and has no name — the build card's "Find one for me" — the trader reads the
// house's list for the horizon and offers two or three names from it; the user picks on a card.
//
// THE GATE IS CODE'S, as it was Argus's: the list is read here (horizonList — the Hotlist's day boards, This week, the
// house's Swing / Long term Buys), the model sees only that list, and any name it gives that is not on it is dropped.
// Each listed name carries the situation network's line on it (networkView — the house label, job E), so the choice
// weighs how the house sees its industry; the model is told that line is context, never a reason a trade works.
//
// One short call on the house's chat model (no tools), booked to the user like a desk turn. Never throws: a failed read
// or call is no candidates, with a reason the card says.
import { horizonList } from './tools/horizonList.tools.js'
import { networkViews, viewLine } from './situation/networkView.js'
import { getHouseModels } from './houseModels.service.js'
import { oneShotText } from './oneShot.service.js'
import { DEFAULT_MODEL } from './llmModels.js'
import { recordUsage } from './tokenUsage.service.js'
import { extractFirstJSON } from '../monitoring/parsers/llmReply.parser.js'
import { logger } from './logger.service.js'

const LOG = '[mentorPicks]'
/** The most names offered on the card. */
export const MAX_PICKS = 3
export const DEFAULT_HORIZON = 'swing'
const TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/

const _deps = {
    list: (horizon) => horizonList(horizon),
    views: (symbols) => networkViews(symbols),
    send: (args) => oneShotText(args),
    model: async () => { try { return (await getHouseModels()).chatModel || DEFAULT_MODEL } catch { return DEFAULT_MODEL } },
    record: (userId, model, usage) => recordUsage(userId, model, usage, 'mentor'),
}
export function _setDeps(d) { Object.assign(_deps, d) }

export const SYSTEM = `You are the trader. A user wants a trade and has no name: pick the two or three best names for it from THE HOUSE'S LIST below — and only from it.

Each name on the list is there because the house put it there (the analyst's Buys with his target and the timing read, or the day's boards). Under each name, THE NETWORK line is the house's situation network on the name, its industry or a theme of it — a forward test, untested: context for the choice, never a reason a trade will work.

Choose the names you would most want to build a trade on now, for this horizon: the clearest case, the cleanest timing, the room to a target. Different industries when the list allows. For each, one sentence a trader would say to the user on why this one — no levels, no sizes, no promises.

Answer ONLY with JSON: {"candidates":[{"ticker":"…","thesis":"…"}], "note":"one sentence when you pick fewer than two, else empty"}`

/** The list's text with the network's line under each name. Pure. */
export function listWithViews(list, views = {}) {
    const lines = String(list?.text ?? '').split('\n')
    return lines.map(l => {
        const m = l.match(/^\s+([A-Z][A-Z0-9.-]{0,9})\b/)
        const v = m ? viewLine(views[m[1]]) : ''
        return v ? `${l}\n      THE NETWORK: ${v}` : l
    }).join('\n')
}

/** The model's answer → up to MAX_PICKS distinct `{ ticker, thesis }` ON the list. Pure. */
export function gatePicks(raw, names) {
    const allowed = new Set((names ?? []).map(n => String(n).toUpperCase()))
    const out = []
    for (const c of Array.isArray(raw?.candidates) ? raw.candidates : []) {
        const ticker = String(c?.ticker ?? '').toUpperCase().trim()
        if (!TICKER.test(ticker) || !allowed.has(ticker) || out.some(o => o.ticker === ticker)) continue
        out.push({ ticker, thesis: String(c?.thesis ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) })
        if (out.length >= MAX_PICKS) break
    }
    return out
}

/**
 * Mentor's candidates for a horizon → `{ candidates: [{ ticker, thesis }], reply }` (`reply` says why when there are
 * none). Never throws.
 */
export async function mentorPicks({ userId = null, horizon = DEFAULT_HORIZON, deps = _deps } = {}) {
    let list
    try {
        list = await deps.list(horizon)
    } catch (err) {
        logger.warn(LOG, 'the list was not read', err.message)
        return { candidates: [], reply: 'the house\'s list could not be read just now' }
    }
    if (!list) return { candidates: [], reply: `there is no house list for "${horizon}"` }
    // An empty list says why itself (no Buys, no board yet): that is the reply.
    if (!list.names?.length) return { candidates: [], reply: list.text }
    const views = await Promise.resolve(deps.views(list.names)).catch(() => ({})) ?? {}
    const model = await deps.model()
    try {
        const text = await deps.send({
            model, systemText: SYSTEM, maxTokens: 1500,
            userText: `HORIZON: ${list.horizon}\n\nTHE HOUSE'S LIST:\n${listWithViews(list, views)}`,
            onUsage: (usage) => { if (userId) Promise.resolve(deps.record(userId, model, usage)).catch(() => {}) },
        })
        const raw = extractFirstJSON(text)
        const candidates = gatePicks(raw, list.names)
        const dropped = (Array.isArray(raw?.candidates) ? raw.candidates.length : 0) - candidates.length
        if (dropped > 0) logger.info(LOG, `${dropped} pick(s) not on the list dropped`, { horizon: list.horizon })
        const note = String(raw?.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
        return { candidates, reply: candidates.length ? note : (note || 'no name on the list stood out') }
    } catch (err) {
        logger.warn(LOG, 'the picks failed', err.message)
        return { candidates: [], reply: 'the trader could not pick just now' }
    }
}
