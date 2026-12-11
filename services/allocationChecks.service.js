// A BOOK'S ALLOCATION CHECKS, by code (docs/design/atlas-on-network.md §7, §10 step 6; Roy, 2026-12-01). Run on every
// <portfolio_plan> Atlas emits, after the platform's industry cap (industryLimits.service — that one the code applies
// itself). Two kinds:
//
//   HARD — the plan goes back to Atlas to fix (the go step refuses with the reason and carries the build on):
//     · every holding says its PART (core / tactical) — the split cannot be checked without it
//     · the parts match THE BOOK'S SPLIT (bookSplit.service) within SPLIT_TOLERANCE
//     · no holding under MIN_POSITION of the book (a sleeve that small takes its ETF)
//     · the HISTORICAL STRESS: each listed fall REPLAYED on each holding's own prices (what it really did then — bonds
//       as bonds did), against the most the mandate may fall. A holding that did not trade then takes our own beta
//       (weekly, against SPY, ~2 years) × the market's fall; one with too little history, the market's. Roy, 2026-12-02:
//       FMP's beta was no use for this (BND 0.99, TLT 2.4).
//   STATED — said with the plan, never forced:
//     · the STORY limit: no question behind the tactical part's calls carrying more than STORY_SHARE of it (4d)
//     · a crisis flag on the market (the forecast's own crisis path is not yet a number here — said, not stressed)
//
// Each holding also gets its CALL AT ENTRY, from the house's forecast on the book's window — what the review's ratchet
// (§9 M2) compares against. Never throws: a read that fails leaves its check out, and says so.
import { logger } from './logger.service.js'
import { weekly, ols } from './situation/regression.js'
import { THEME_LEVEL, kindOfCode } from './situation/entities.js'

const LOG = '[allocationChecks]'

export const PARTS = Object.freeze(['core', 'tactical'])
export const SPLIT_TOLERANCE = 0.05
export const MIN_POSITION = 0.02
export const STORY_SHARE = 1 / 3
/** A THEME may hold a third of the book through its members (its names and its ETF) — the industry cap's twin (6a). */
export const THEME_SHARE = 1 / 3
/** The historical falls the book is stressed against: the S&P 500's peak and trough closes, and its fall between them. */
export const STRESSES = Object.freeze([
    { id: '2020', label: 'the 2020 crash', from: '2020-02-19', to: '2020-03-23', fall: 0.34 },
    { id: '2022', label: 'the 2022 bear market', from: '2022-01-03', to: '2022-10-12', fall: 0.25 },
])
/** A holding with neither the history nor a beta is stressed as the market (said). */
export const DEFAULT_BETA = 1
/** A replay needs a close within this many days of each end of the window (else the holding did not trade then). */
export const REPLAY_SLACK_DAYS = 7
/** Our own beta: weekly returns against SPY over the last this-many weeks (exposure.js's regression). */
export const BETA_WEEKS = 104
/** …and at least this many (exposure.js's MIN_WEEKS for an industry's beta). */
export const BETA_MIN_WEEKS = 40
/** The history read for a holding starts here (both windows and the beta from one fetch). */
export const HISTORY_FROM = '2020-01-02'
const STORY_PATHS = 3
const DAY_MS = 864e5

const pct = (x) => `${Math.round(x * 100)}%`
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }

/** The most the mandate says the book may fall, as a fraction ("can handle 20% drawdown", "20%"), or null. Pure. */
export function maxFallOf(mandate) {
    for (const v of [mandate?.drawdown, mandate?.riskTolerance, mandate?.maxDrawdown]) {
        const m = String(v ?? '').match(/(\d+(?:\.\d+)?)\s*%/)
        if (m) { const x = Number(m[1]) / 100; if (x > 0 && x < 1) return x }
    }
    return null
}

/** The plan's cash share (0 ≤ x ≤ MAX_CASH_SHARE; anything else is 0 — no cash assumed, the stricter read). Pure. */
export const MAX_CASH_SHARE = 0.9
export function cashShareOf(x) {
    const n = Number(x)
    return Number.isFinite(n) && n > 0 && n <= MAX_CASH_SHARE ? n : 0
}

/** A plan idea's book fields as Atlas wrote them → `{ part, sleeve, story }` (each null when missing or malformed). Pure. */
export function bookFields(idea) {
    const b = idea?.book ?? idea ?? {}
    const part = PARTS.includes(String(b.part ?? '').toLowerCase().trim()) ? String(b.part).toLowerCase().trim() : null
    const sleeve = typeof b.sleeve === 'string' && b.sleeve.trim() ? b.sleeve.trim().slice(0, 40) : null
    const story = typeof b.story === 'string' && b.story.trim() ? clip(b.story, 240) : null
    return { part, sleeve, story }
}

/**
 * A holding's return over a window from its daily closes (`[{ date: 'YYYY-MM-DD', close }]`, ascending): the first close
 * on or after `from` to the last on or before `to`, each within REPLAY_SLACK_DAYS — else null (it did not trade then). Pure.
 */
export function windowReturn(rows, from, to) {
    const start = rows.find(r => r.date >= from)
    const end = [...rows].reverse().find(r => r.date <= to)
    if (!start || !end || end.date <= start.date) return null
    const gap = (a, b) => (new Date(`${a}T00:00:00Z`) - new Date(`${b}T00:00:00Z`)) / DAY_MS
    if (gap(start.date, from) > REPLAY_SLACK_DAYS || gap(to, end.date) > REPLAY_SLACK_DAYS) return null
    return start.close > 0 && end.close > 0 ? end.close / start.close - 1 : null
}

/** Our own beta: the holding's weekly returns on SPY's over the last BETA_WEEKS weeks they share (≥ BETA_MIN_WEEKS), or null. Pure. */
export function ownBeta(rows, spyRows) {
    const toPts = (rs) => rs.map(r => ({ date: r.date, value: r.close }))
    const a = weekly(toPts(rows)), m = weekly(toPts(spyRows))
    const weeks = [...a.keys()].filter(k => m.has(k)).sort().slice(-(BETA_WEEKS + 1))
    const x = [], y = []
    for (let i = 1; i < weeks.length; i++) {
        const ra = a.get(weeks[i]) / a.get(weeks[i - 1]) - 1, rm = m.get(weeks[i]) / m.get(weeks[i - 1]) - 1
        if (Number.isFinite(ra) && Number.isFinite(rm)) { x.push(rm); y.push(ra) }
    }
    return x.length >= BETA_MIN_WEEKS ? ols(x, y)?.slope ?? null : null
}

/**
 * One holding's move in each stress → `{ [stress.id]: { ret, how: 'replay'|'beta'|'market', beta? } }`: its replay when it
 * traded then, else our beta × the market's fall, else the market's fall. `rows`/`spy`: daily closes or null. Pure.
 */
export function stressMoves(rows, spy, stresses = STRESSES) {
    const beta = rows?.length && spy?.length ? ownBeta(rows, spy) : null
    return Object.fromEntries(stresses.map(s => {
        const r = rows?.length ? windowReturn(rows, s.from, s.to) : null
        if (r !== null) return [s.id, { ret: r, how: 'replay' }]
        if (Number.isFinite(beta)) return [s.id, { ret: -beta * s.fall, how: 'beta', beta }]
        return [s.id, { ret: -DEFAULT_BETA * s.fall, how: 'market' }]
    }))
}

/**
 * The THEMES that hold more than a third of the book (a theme through its members: every holding whose sleeve is the
 * theme's, its ETF included). `rows` carry `{ asset, weight, sleeve }` — weight a share of the book. Pure.
 */
export function themeOver(rows, share = THEME_SHARE) {
    const by = new Map()
    for (const r of rows) {
        if (kindOfCode(r.sleeve) !== THEME_LEVEL) continue
        const cur = by.get(r.sleeve) ?? { sleeve: r.sleeve, weight: 0, assets: [] }
        cur.weight += r.weight > 0 ? r.weight : 0
        cur.assets.push(r.asset)
        by.set(r.sleeve, cur)
    }
    return [...by.values()].filter(t => t.weight > share + 1e-9).sort((a, b) => b.weight - a.weight)
}

/** A theme's sleeve code as words ("T_nuclear_power_companies" → "nuclear power companies"). Pure. */
export const themeName = (code) => String(code ?? '').replace(/^T_/, '').replace(/_/g, ' ')

/**
 * The checks on a sized plan → `{ blocking: [string], notes: [string], parts, stress, stories }`.
 * `ideas`: `[{ asset, weight, part, sleeve }]` (weights the book's final shares); `split`: bookSplit's or null;
 * `moves`: `{ ASSET: stressMoves(…) }` (a holding missing is stressed as the market); `storiesBySleeve`: `{ SLEEVE: [{ node_id, question }] }` (the tactical sleeves' drivers);
 * `maxFall`: maxFallOf's; `crisis`: the market's crisis flag lines; `cashShare`: the book held back in cash (the plan's). Pure.
 */
export function checkPlan({ ideas = [], split = null, moves = {}, storiesBySleeve = {}, maxFall = null, crisis = [], cashShare = 0 } = {}) {
    const blocking = [], notes = []
    // THE BOOK'S MONEY: the plan's cashShare is held back (positionSize is the rest); of what is invested, the ratios are
    // the shares — a sum under 1 is cash the industry cap left (_sizePlan normalises to 1 BEFORE the cap), over 1 is
    // read as shares. `w` = a holding's share of the WHOLE book, cash included.
    const invested = 1 - cashShareOf(cashShare)
    const total = ideas.reduce((s, i) => s + (i.weight > 0 ? i.weight : 0), 0)
    const w = (i) => (i.weight > 0 ? (i.weight / Math.max(1, total)) * invested : 0)
    const held = ideas.reduce((s, i) => s + w(i), 0)
    const cash = Math.max(0, 1 - held)
    const cashWords = cash >= 0.005 ? ` (with ${pct(cash)} of the book in cash)` : ''

    // THE PARTS, against the split — of the money in HOLDINGS: cash sits outside the split (Roy, 2026-12-02: the floor or
    // a crisis reserve is its own decision, the user's to confirm).
    const unmarked = ideas.filter(i => !i.part).map(i => i.asset)
    const parts = { core: 0, tactical: 0 }
    for (const i of ideas) if (i.part) parts[i.part] += held > 0 ? w(i) / held : 0
    if (unmarked.length) blocking.push(`Mark every holding's part — "core" or "tactical" — on the plan (missing: ${unmarked.join(', ')}); the split cannot be checked without it.`)
    else if (split && Math.abs(parts.core - split.core) > SPLIT_TOLERANCE) {
        blocking.push(`Of the money in holdings, the core is ${pct(parts.core)} and the tactical part ${pct(parts.tactical)}; THE BOOK'S SPLIT is core ${pct(split.core)} / tactical ${pct(split.tactical)} (cash sits outside it) — resize the parts to it.`)
    }

    // A THEME THROUGH ITS MEMBERS — a third of the book at most (6a; deferred from step 6 to Milestone B, Roy 2026-12-02): its
    // names and its ETF, wherever their industries are (the industry cap reads sub-industries, and a theme crosses them).
    const themes = themeOver(ideas.map(i => ({ asset: i.asset, weight: w(i), sleeve: i.sleeve })))
    for (const t of themes) blocking.push(`The ${themeName(t.sleeve)} theme holds ${pct(t.weight)} of the book through its members (${t.assets.join(', ')}) — past the third a theme may hold: resize it, the rest to the other sleeves or cash.`)

    // THE MINIMUM POSITION — of the whole book.
    const small = ideas.filter(i => w(i) > 0 && w(i) < MIN_POSITION)
    if (small.length) blocking.push(`${small.map(i => `${i.asset} ${(w(i) * 100).toFixed(1)}%`).join(', ')} of the book — under the ${pct(MIN_POSITION)} minimum: fold ${small.length > 1 ? 'them' : 'it'} into the sleeve's ETF or a larger holding.`)

    // THE HISTORICAL STRESS, replayed on each holding's own prices (its own beta, or the market's, when it did not trade then).
    const moveOf = (i, s) => moves[i.asset]?.[s.id] ?? { ret: -DEFAULT_BETA * s.fall, how: 'market' }
    const stress = STRESSES.map(s => {
        const hits = ideas.map(i => ({ asset: i.asset, loss: -w(i) * moveOf(i, s).ret })).filter(h => h.loss > 0).sort((a, b) => b.loss - a.loss)
        // The BOOK's fall: its cash (held back, or left by the cap) does not fall.
        const fall = -ideas.reduce((t, i) => t + w(i) * moveOf(i, s).ret, 0)
        return { id: s.id, label: s.label, fall: Math.round(fall * 1000) / 1000, worst: hits.slice(0, 3).map(h => h.asset) }
    })
    const worst = stress.reduce((a, b) => (b.fall > a.fall ? b : a), stress[0])
    const fallWord = (f) => (f >= 0 ? `−${pct(f)}` : `+${pct(-f)}`)
    if (maxFall !== null && worst.fall > maxFall) {
        blocking.push(`${worst.label[0].toUpperCase()}${worst.label.slice(1)}, replayed on each holding's own prices, takes the book down about ${pct(worst.fall)}${cashWords} — past the ${pct(maxFall)} the mandate allows (most of it: ${worst.worst.join(', ')}). Resize the holdings first, keeping THE BOOK'S SPLIT: inside each part, less in what fell most and more in what held (the core's short bonds; the tactical part's steadier calls). Only when resizing cannot bring it inside, hold more of the book in cash (\`cashShare\` — outside the split), and say why.`)
    } else {
        notes.push(`Stressed on each holding's own prices: ${stress.map(x => `${x.label} ${fallWord(x.fall)}`).join(', ')}${maxFall !== null ? `, inside the ${pct(maxFall)} the mandate allows` : ' — the mandate names no limit to check it against'}${cashWords}.`)
    }
    const byHow = (how) => ideas.filter(i => STRESSES.some(s => moveOf(i, s).how === how)).map(i => i.asset)
    const viaBeta = byHow('beta'), viaMarket = byHow('market')
    if (viaBeta.length) notes.push(`Not trading then — stressed through its own beta to the market: ${viaBeta.map(i => { const b = STRESSES.map(s => moves[i]?.[s.id]?.beta).find(Number.isFinite); return `${i} (${b.toFixed(2)})` }).join(', ')}.`)
    if (viaMarket.length) notes.push(`Too little history for ${viaMarket.join(', ')} — stressed as the market.`)

    // THE STORIES of the tactical part (stated, never forced).
    const tacticalW = ideas.filter(i => i.part === 'tactical').reduce((s, i) => s + w(i), 0)
    const byStory = new Map()
    for (const i of ideas) {
        if (i.part !== 'tactical' || !i.sleeve) continue
        const seen = new Set()
        for (const st of (storiesBySleeve[i.sleeve] ?? []).slice(0, STORY_PATHS)) {
            if (!st?.node_id || seen.has(st.node_id)) continue
            seen.add(st.node_id)
            const cur = byStory.get(st.node_id) ?? { node_id: st.node_id, question: st.question, weight: 0, assets: [], sleeves: new Set() }
            cur.weight += w(i)
            cur.assets.push(i.asset)
            cur.sleeves.add(i.sleeve)
            byStory.set(st.node_id, cur)
        }
    }
    // A STORY is a question behind TWO OR MORE sleeves (4d: two sleeves on one story are one bet) — a driver of one sleeve
    // alone is that sleeve's own case, not a concentration (the live check of 2026-12-01 said five "stories" for three names).
    const stories = [...byStory.values()].filter(s => s.sleeves.size >= 2)
        .map(({ sleeves, ...s }) => ({ ...s, sleeves: sleeves.size, share: tacticalW > 0 ? Math.round(s.weight / tacticalW * 1000) / 1000 : 0 }))
        .sort((a, b) => b.share - a.share)
    for (const s of stories.filter(x => x.share > STORY_SHARE)) {
        notes.push(`One story carries ${pct(s.share)} of the tactical part — "${clip(String(s.question).replace(/\?$/, ''), 120)}?" (${s.assets.join(', ')}). The house's limit is about a third: ask the portfolio manager to cut it, or keep it as your call.`)
    }

    // A CRISIS FLAG on the market — said with the plan.
    for (const line of crisis) notes.push(`Crisis flag: ${clip(line, 200)} — a crisis reserve or a smaller tactical part is worth weighing; the choice is yours.`)

    return { blocking, notes, parts: { core: Math.round(parts.core * 1000) / 1000, tactical: Math.round(parts.tactical * 1000) / 1000 }, stress, stories, themes }
}

// ─── the reads ──────────────────────────────────────────────────────────────

/** A holding's daily closes since HISTORY_FROM, KEPT for HISTORY_KEEP_MS (2020's prices do not change; a plan re-sized
 *  in the same build reads them once). */
export const HISTORY_KEEP_MS = 12 * 3600e3
const HISTORY_KEPT_MAX = 400
const _kept = new Map()
async function dailyCloses(sym) {
    const hit = _kept.get(sym)
    if (hit && Date.now() - hit.at < HISTORY_KEEP_MS) return hit.rows
    const { getFmpCandles } = await import('../providers/fmp.price.provider.js')
    const bars = await getFmpCandles(sym, { timeSpan: 'day', from: Date.parse(`${HISTORY_FROM}T00:00:00Z`), to: Date.now() })
    const rows = (bars ?? []).map(b => ({ date: new Date(b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000).toISOString().slice(0, 10), close: b.close })).filter(r => r.close > 0)
    if (_kept.size >= HISTORY_KEPT_MAX) _kept.delete(_kept.keys().next().value)
    _kept.set(sym, { at: Date.now(), rows })
    return rows
}

const _deps = {
    split: async (mandate) => (await import('./bookSplit.service.js')).splitFor(mandate, { waitMs: 1000 }),
    history: (sym) => dailyCloses(sym),
    views: async (syms) => (await import('./situation/networkView.js')).networkViews(syms),
    book: async (window) => (await import('./situation/forecast.js')).bookRead({ window }),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/** The call that speaks for a name at entry, on the window → `{ on, name, call, p, window, as_of }` or null. Pure. */
export function callAtEntry(view, window, leadCall) {
    const c = view ? leadCall(view, window) : null
    return c ? { ...c, window, as_of: view.as_of ?? null } : null
}

/**
 * The checks with their reads, for a sized plan; stamps each idea's `book` (part, sleeve, story, call at entry).
 * → `{ blocking, notes, parts, stress, stories, split }`. Never throws.
 */
export async function runChecks(plan, { mandate = null } = {}) {
    const ideas = Array.isArray(plan?.ideas) ? plan.ideas : []
    if (!ideas.length) return null
    const gaps = []
    const guard = (what, p, fallback) => Promise.resolve().then(() => p()).catch(err => { gaps.push(what); logger.warn(LOG, `${what} not read`, err.message); return fallback })
    const split = await guard('the split', () => _deps.split(mandate), null)
    const window = split?.window ?? 'far'
    const assets = ideas.map(i => String(i.asset ?? '').toUpperCase())
    const [spy, histories, views, book] = await Promise.all([
        guard("SPY's prices (for the betas)", () => _deps.history('SPY'), null),
        Promise.all(assets.map(a => guard(`${a}'s prices`, () => _deps.history(a), null))),
        guard("the house's forecast on the names", () => _deps.views(assets), {}),
        guard("the house's forecast for the book", () => _deps.book(window), null),
    ])
    const moves = Object.fromEntries(assets.map((a, k) => [a, stressMoves(histories[k], spy)]))
    const storiesBySleeve = Object.fromEntries([...(book?.win ?? []), ...(book?.lose ?? [])].map(r => [String(r.code), (r.paths ?? []).map(p => ({ node_id: p.node_id, question: p.question }))]))
    const crisis = (book?.market ?? []).flatMap(m => (m.flags ?? []).filter(f => f.kind === 'crisis' && f.line).map(f => f.line))
    const { leadCall } = await import('./situation/networkView.js')
    const rows = ideas.map((idea, k) => {
        const f = bookFields(idea)
        idea.book = { ...f, call_at_entry: callAtEntry(views?.[assets[k]] ?? null, window, leadCall) }
        return { asset: assets[k], weight: Number(idea.allocationRatio) || 0, part: f.part, sleeve: f.sleeve }
    })
    const out = checkPlan({ ideas: rows, split, moves, storiesBySleeve, maxFall: maxFallOf(mandate), crisis, cashShare: plan.cashShare })
    if (gaps.length) out.notes.push(`Not checked: ${gaps.join(', ')} could not be read.`)
    return { ...out, split: split ? { core: split.core, tactical: split.tactical, window: split.window } : null }
}
