// THE HOUSE'S WORK IN A USER'S WORDS (docs/design/axl-analysis-offer.md §2 5 + §3, Roy 2026-12-07: "I don't want axl to
// expose how we work — forecasting with questions and odds"). One place for the mechanism every user-facing writer shares:
// what a user may read is what OUR ANALYSIS DEPARTMENT SEES (a rating, a target, why, the ways up and down); never how —
// questions, odds, percent chances, scenarios, a network, forecasting, or an agent by name. Pure.

/**
 * The words a user must never read → the first found, or null. A price move in percent ("+12%") is fine, and so are the
 * everyday senses of the house's nouns ("a telecom network", "bank branches") — only the machinery's are caught.
 */
export function howWord(text) {
    const s = String(text ?? '')
    const m = s.match(/\b(questions?|odds|probabilit\w*|forecast\w*|scenarios?|Prometheus|Proteus|Pythia|signposts?)\b/i)
        ?? s.match(/\b(the|our|situation|forecasting|house's) network\b/i)
        ?? s.match(/\b(N\d{1,3}|pq_\w+|q\d+\.\w+)\b/)
        ?? s.match(/\d{1,3}\s?%\s*(chance|likely|probab\w*|odds)/i)
    return m ? m[0] : null
}

/** Question handles and their answer keys in a text ("(N1 / flat_or_down)", "N3: below_6_75"), cut out. */
export const stripHandles = (text) => String(text ?? '')
    .replace(/\s*\((?:N\d+|pq_\w+)[^)]*\)/g, '')
    .replace(/\b(?:N\d+|pq_\w+)\s*[:/]\s*\w+\s*/g, '')
    .replace(/\b(?:N\d+|pq_\w+)\b\s*/g, '')

/** A chance → words ("likely", "possible", "a long shot"). */
export function likelihood(p) {
    if (typeof p !== 'number') return 'unclear'
    if (p >= 0.75) return 'very likely'
    if (p >= 0.55) return 'likely'
    if (p >= 0.35) return 'possible'
    if (p >= 0.15) return 'less likely'
    return 'a long shot'
}

/** The machinery's own nouns in a stored text → the department's ("our forecasts do not clear the bar" → "our analysis …"). */
export const departmentWords = (text) => String(text ?? '')
    .replace(/\b(the|our) (situation )?network\b/gi, 'our analysis')
    .replace(/\bour forecasts?\b/gi, 'our analysis')
    .replace(/\bthe (house's )?forecasts?\b/gi, 'our analysis')
    .replace(/\bforecasts?\b/gi, 'analysis')
    .replace(/\bscenarios?\b/gi, (w) => (/s$/i.test(w) ? 'paths' : 'path'))

/**
 * A forecast read (get_forecast / ask_forecast) → a trader's copy: every plain whole-number percent is a CHANCE in those
 * reads, said in words ("WIN (70%)" → "WIN (likely)"); a signed or decimal one (a price move) is kept; handles cut; the
 * machinery's nouns the department's. Axl reads it as material — his prompt keeps the rest (NEVER HOW).
 */
export const plainForecast = (text) => departmentWords(stripHandles(text))
    .replace(/(?<![+\-−\d.$])(\d{1,3})%/g, (_, n) => likelihood(Number(n) / 100))

/**
 * Every written LINE in a view's answer (any `line` field, at any depth: the flags', the tails', the industries') → the
 * trader's words (plainForecast). Numbers, codes and the rest stay as they are. A new object; the input is not changed.
 */
export function plainLines(x) {
    if (Array.isArray(x)) return x.map(plainLines)
    if (!x || typeof x !== 'object') return x
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'line' && typeof v === 'string' ? plainForecast(v) : plainLines(v)]))
}

/**
 * A trade's text (prometheus/view.tradeText) → the user's: handles cut, a path's chance said in words ("— 40%" → "—
 * possible"), the machinery's nouns the department's.
 */
export const plainTrade = (text) => departmentWords(stripHandles(text))
    .replace(/(\n\s*·[^\n]*?) — (\d{1,3})%/g, (_, head, n) => `${head} — ${likelihood(Number(n) / 100)}`)
