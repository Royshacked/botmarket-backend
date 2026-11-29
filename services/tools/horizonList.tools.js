/**
 * THE HOUSE'S LIST for one horizon — the only place a name is picked from when the user has none. MENTOR's since
 * 2026-11-28 (his get_horizon_list and mentorPicks.service; forecast-view.md §6) — Argus's until he was deleted:
 *
 *   swing / long term  → the house's Swing / Long term lists (houseBook: on the list, live, rated buy or strong buy),
 *                        with Prometheus's target and the trader's timing read (bookTiming, through houseBook's own deps)
 *
 *   intraday / day / short term swing → NO LIST since 2026-11-29: the day boards and This week went with the Hotlist (Roy:
 *                        "get rid of hotlist") — the reply says so and there is no pick.
 *
 * The handler hands every name it listed to `onNames` (a caller's pick gate). mentorPicks reads a list directly
 * (horizonList) and keeps only listed names.
 *
 * UNBOUND — no userId: the lists are the house's, the same for everyone. READ-ONLY.
 */

import { makeToolHandler } from '../agentUtils.js'
import { houseBook } from '../houseBook.service.js'
import { TRADE_HORIZONS } from '../entity/vocabulary.js'

const LOG = '[horizonList.tools]'
/** The most names one list carries — the long end of a book fits. */
export const MAX_NAMES = 30
const BUY = new Set(['buy', 'strong_buy'])
const BOOK_OF = Object.freeze({ swing: 'swing', 'long term': 'long_term' })

const _f = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : null)
const _words = (s) => String(s ?? '').replace(/_/g, ' ')

/** "swing" · "Long-Term" · "short_term_swing" → a TRADE_HORIZONS value, or null. Pure. */
export function normalizeHorizon(v) {
    const s = String(v ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
    return TRADE_HORIZONS.includes(s) ? s : null
}

/** One book row → one line. Pure. */
export function bookLine(r) {
    const t = r.timing
    const timing = t?.verdict === 'now' ? 'timing: NOW'
        : t?.verdict === 'wait' ? `timing: WAIT${t.wait_for ? ` for ${t.wait_for}` : ''}`
            : t?.verdict === 'wait_odds' ? `timing: WAIT${t.wait_for ? ` for ${t.wait_for}` : ' for the network to call it'}`
                : t?.verdict === 'against' ? 'timing: AGAINST — the network calls it to lose' : 'timing: no read yet'
    return [
        `${r.symbol}${r.name ? ` (${r.name})` : ''}`,
        r.industry ?? null,
        `the analyst ${_words(r.rating)}${r.conviction?.level ? `, ${r.conviction.level} conviction` : ''}`,
        Number.isFinite(r.price) && Number.isFinite(r.target)
            ? `$${_f(r.price)} → $${_f(r.target)}${Number.isFinite(r.upside_pct) ? ` (${r.upside_pct > 0 ? '+' : ''}${_f(r.upside_pct, 1)}%)` : ''}${r.target_date ? ` by ${r.target_date}` : ''}`
            : null,
        timing,
    ].filter(Boolean).join(' · ')
}

/** The book rows Argus may pick from: on the list, live, a Buy. Pure. */
export function pickableRows(rows) {
    return (rows ?? []).filter(r => r.list === 'on' && r.state === 'live' && BUY.has(r.rating))
}

/** A book's pickable rows → `{ text, names }`. Pure. */
export function formatBookList(horizon, rows) {
    const list = pickableRows(rows).slice(0, MAX_NAMES)
    if (!list.length) return { text: `The house's ${horizon} list has no Buys on it right now — nothing to pick for ${horizon}.`, names: [] }
    return {
        text: [`The house's ${horizon} list — ${list.length} Buy${list.length === 1 ? '' : 's'}, prices at the last close (not live):`,
            ...list.map(r => `  ${bookLine(r)}`)].join('\n'),
        names: list.map(r => r.symbol),
    }
}

/** The horizon's list → `{ text, names }`. Exported for tests through the handler's deps. */
async function _list(horizon, deps) {
    const book = BOOK_OF[horizon]
    if (!book) return { text: `The house keeps no ${horizon} list — only Swing and Long term. There is nothing to pick for ${horizon}: say so; no pick.`, names: [] }
    return formatBookList(horizon, (await deps.book())?.[book])
}

/**
 * One horizon's list read directly, without a tool call → `{ horizon, text, names }`, or null for an unknown horizon.
 * Mentor's picks (mentorPicks.service) read it in code; throws when a read fails (the caller decides).
 */
export async function horizonList(horizon, deps = {}) {
    const h = normalizeHorizon(horizon)
    return h ? { horizon: h, ...(await _list(h, _withDeps(deps))) } : null
}

/**
 * The handler. `onNames(names)` gets every name a call listed (the agent's pick gate). `deps` — test seams.
 */
export function makeHorizonListHandlers({ onNames = () => {}, deps = {} } = {}) {
    const d = _withDeps(deps)
    return {
        get_horizon_list: makeToolHandler('get_horizon_list', async ({ horizon } = {}) => {
            const h = normalizeHorizon(horizon)
            if (!h) return `Pass \`horizon\` — one of: ${TRADE_HORIZONS.join(', ')}.`
            const { text, names } = await _list(h, d)
            onNames(names)
            return text
        }, (err, args) => `Could not read the ${normalizeHorizon(args?.horizon) ?? ''} list: ${err.message} — say so; no pick.`, LOG),
    }
}

/** The list reads, with test seams. */
function _withDeps(deps = {}) {
    return { book: () => houseBook(), ...deps }
}
