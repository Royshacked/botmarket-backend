// HOW THE HOUSE SEES A NAME, from the situation network (docs/design/forecast-view.md §5; Roy, 2026-11-28: the network
// replaces Pythia). ONE read for every reader that asked Pythia — Mentor's starting point (the house label), Prometheus
// (his industry case and the stance frozen on his calls), Axl, the house lists' "still called", the Forecast view. Share
// the pipe, not the judgment: this says what the network calls; what a reader does with it is the reader's.
//
// For a symbol: the company's OWN call when it sits in an open company part (layers §8.6), the calls on its GICS baskets
// at every level the network scores (sub-industry first, then industry, group, sector), and on the live themes it is a
// member of — each NEAR (0–6 months, the swing window) and FAR (6–24 months, the long-term window). A call is the
// network's own rule (industries.callSide: 60% with a 40-point lead, and it must hold on the open questions alone). The market rows (M_)
// are never a name's call.
//
// Read only, no model. The latest complete run, read once per run_id and kept; the parts and themes read with it. Never
// throws: a failed read is no view (`null`), and every reader treats that as "the network says nothing".
import { situationDb } from './sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { latestRun, readRunKept } from './store.js'
import { callSide } from './industries.js'
import { MARKET_LEVEL } from './market.js'
import { THEME_LEVEL, listThemes } from './themes.js'
import { PARTS } from './companyParts.js'
import { logger } from '../logger.service.js'

const LOG = '[networkView]'

/** The GICS levels a name belongs to, nearest first, and the company field holding each code (the engine's FIELD). */
export const LEVELS = Object.freeze([
    ['sub_industry', 'sub_code'], ['industry', 'industry_code'], ['industry_group', 'group_code'], ['sector', 'sector_code'],
])
/** A book reads one window: swing the near score, long term the far one (forecast-view.md §1 6). */
export const BOOK_WINDOW = Object.freeze({ swing: 'near', long_term: 'far' })
/** How long the run's read is kept before asking for the latest run again. */
export const KEEP_MS = 10 * 60 * 1000

const _deps = {
    db: () => situationDb(), engineDb: () => getEngineDb(), now: () => Date.now(),
    latest: () => latestRun(), read: (id) => readRunKept(id), themes: () => listThemes({ status: 'live' }),
}
export function _setDeps(d) { Object.assign(_deps, d) }
let _kept = null   // { at, run_id, head }
export function _resetCache() { _kept = null }

const pct = (p) => `${Math.round(p * 100)}%`
const up = (s) => String(s ?? '').toUpperCase().trim()

/** One window of a score → `{ p_win, p_lose, call }` (call: win | lose | null), or null without a score. Pure. */
export function windowOf(x) {
    if (!x || typeof x.p_win !== 'number') return null
    return { p_win: x.p_win, p_lose: x.p_lose, call: callSide(x) }
}

/** A scored row → `{ level, code, name, near, far }`. Pure. */
const rowView = (r) => ({ level: r.level, code: r.code, name: r.name, near: windowOf(r), far: windowOf(r.far) })

/**
 * The network's view of ONE company. `company`: its GICS codes (`{ symbol, sub_code, industry_code, group_code,
 * sector_code }`, null for an unclassified name); `head`: `{ as_of, run_id, rows: Map(code → row), themes: [{ code,
 * members }], companies: Map(symbol → { p_win, p_lose, call, far?, part }) }`. → `{ symbol, as_of, run_id, company,
 * industries, themes }` or null when the network has no run. Pure.
 */
export function viewOf(symbol, company, head) {
    if (!head) return null
    const sym = up(symbol)
    const co = head.companies.get(sym) ?? null
    const industries = []
    for (const [level, field] of LEVELS) {
        const r = company?.[field] ? head.rows.get(String(company[field])) : null
        if (r && r.level === level) industries.push(rowView(r))
    }
    const themes = head.themes.filter(t => t.members.includes(sym)).map(t => head.rows.get(t.code)).filter(Boolean).map(rowView)
    return {
        symbol: sym, as_of: head.as_of, run_id: head.run_id,
        company: co ? { part: co.part, near: windowOf(co), far: windowOf(co.far) } : null,
        industries, themes,
    }
}

/**
 * The CALL that speaks for a name on a window (near | far): the company's own call first, then its baskets nearest
 * first, then its themes → `{ on: 'company' | 'industry' | 'theme', name, call, p }` or null (nothing called). Pure.
 */
export function leadCall(view, window = 'near') {
    if (!view) return null
    const pick = (on, name, w) => (w?.call ? { on, name, call: w.call, p: w.call === 'win' ? w.p_win : w.p_lose } : null)
    if (view.company) { const c = pick('company', view.symbol, view.company[window]); if (c) return c }
    for (const r of view.industries) { const c = pick('industry', r.name, r[window]); if (c) return c }
    for (const r of view.themes) { const c = pick('theme', r.name, r[window]); if (c) return c }
    return null
}

/**
 * The network's ODDS for a name on a window, as a row shows them (Roy, 2026-11-29: "show the odds … and upside to analyst
 * target") → `{ window, on, name, call, p_win, p_lose }`: the lead call when there is one; else the company's own scores,
 * else its nearest basket's (no call) — `on` says which. Null without a view or a score. Pure.
 */
export function forecastOf(view, window = 'near') {
    if (!view) return null
    const at = (on, name, w) => (w ? { window, on, name, call: w.call ?? null, p_win: w.p_win ?? null, p_lose: w.p_lose ?? null } : null)
    const lead = leadCall(view, window)
    if (lead) {
        const src = lead.on === 'company' ? view.company?.[window] : [...view.industries, ...view.themes].find(r => r.name === lead.name)?.[window]
        return at(lead.on, lead.name, src)
    }
    return at('company', view.symbol, view.company?.[window]) ?? at('industry', view.industries[0]?.name ?? null, view.industries[0]?.[window]) ?? null
}

/**
 * The network's STANCE for a book (swing | long_term): `with` (it calls the name, its industry or a theme of it to win
 * on the book's window), `against` (to lose), `none` (no call — or no view). Replaces Pythia's stance (pythiaStance).
 * Pure.
 */
export function stanceOf(view, book) {
    const c = leadCall(view, BOOK_WINDOW[book] ?? 'near')
    return !c ? 'none' : c.call === 'win' ? 'with' : 'against'
}

/**
 * One line a desk can read: what the network calls on the name, both windows, with its date. Says plainly when nothing
 * is called (the scores of its nearest basket then). Pure; '' without a view.
 */
export function viewLine(view) {
    if (!view) return ''
    const say = (c, label) => `${label}: the network calls ${c.on === 'company' ? `${view.symbol} itself` : `its ${c.on} ${c.name}`} to ${c.call} (${pct(c.p)})`
    const near = leadCall(view, 'near'), far = leadCall(view, 'far')
    const parts = [near ? say(near, 'near, 0–6 months') : null, far ? say(far, 'far, 6–24 months') : null].filter(Boolean)
    if (!parts.length) {
        const r = view.industries[0]
        const scores = r?.near ? ` (${r.name}: wins ${pct(r.near.p_win)}, loses ${pct(r.near.p_lose)} near)` : ''
        return `The situation network (${view.as_of}) makes no call on ${view.symbol}, its industry or its themes${scores}.`
    }
    return `The situation network (${view.as_of}) — ${parts.join('; ')}. A forward test, untested.`
}

/**
 * The run's read, kept per run_id for KEEP_MS → the `head` viewOf takes, or null. `fresh`: read again whatever is kept
 * (the feed, right after the parts were scored).
 */
export async function readHead(deps = _deps, { fresh = false } = {}) {
    if (fresh) _kept = null
    if (_kept && deps.now() - _kept.at < KEEP_MS) return _kept.head
    const latest = await deps.latest()
    if (!latest) return null
    if (_kept?.run_id === latest.run_id) { _kept.at = deps.now(); return _kept.head }
    const [run, themes, parts] = await Promise.all([
        deps.read(latest.run_id), deps.themes(),
        deps.db().then(db => db.collection(PARTS).find({ status: 'open' }, { projection: { _id: 0, key: 1, 'scores.rows': 1 } }).toArray()),
    ])
    if (!run) return null
    const rows = new Map(run.industries.filter(r => r.level !== MARKET_LEVEL).map(r => [String(r.code), r]))
    const companies = new Map()
    // A company in two open parts: the part that CALLS it wins (near, then far), else the first read.
    const calls = (r) => (callSide(r) ? 2 : 0) + (callSide(r?.far) ? 1 : 0)
    for (const p of parts) for (const r of p.scores?.rows ?? []) {
        if (!r?.symbol) continue
        const had = companies.get(r.symbol)
        if (!had || calls(r) > calls(had)) companies.set(r.symbol, { ...r, part: p.key })
    }
    const head = {
        as_of: run.run.as_of, run_id: latest.run_id, rows, companies,
        // The market rows (SPY / QQQ / IWM) — never a name's call, but a book's regime read (atlas-on-network.md M4).
        market: run.industries.filter(r => r.level === MARKET_LEVEL).map(rowView),
        themes: themes.filter(t => rows.get(t.code)?.level === THEME_LEVEL).map(t => ({ code: t.code, members: (t.members ?? []).map(m => up(m.symbol ?? m)) })),
    }
    _kept = { at: deps.now(), run_id: latest.run_id, head }
    return head
}

/**
 * The network's view of each symbol → `{ [SYMBOL]: view }` (every asked symbol, a view even for an unclassified one: its
 * themes and its own call still speak). `{}` when the network has no run or the read fails. Never throws.
 */
export async function networkViews(symbols, deps = _deps) {
    const syms = [...new Set((symbols ?? []).map(up).filter(Boolean))]
    if (!syms.length) return {}
    try {
        const head = await readHead(deps)
        if (!head) return {}
        const bySym = await gicsRows(syms, deps)
        return Object.fromEntries(syms.map(s => [s, viewOf(s, bySym.get(s) ?? null, head)]))
    } catch (err) {
        logger.warn(LOG, 'views not read', err.message)
        return {}
    }
}

/** The companies' GICS rows → Map(SYMBOL → { symbol, sub_code, industry_code, group_code, sector_code }). Throws on a failed read. */
async function gicsRows(syms, deps = _deps) {
    const edb = await deps.engineDb()
    const cos = await edb.collection('gics_companies').find({ symbol: { $in: syms }, stale: { $ne: true }, duplicate_of: null },
        { projection: { _id: 0, symbol: 1, sub_code: 1, industry_code: 1, group_code: 1, sector_code: 1 } }).toArray()
    return new Map(cos.map(c => [c.symbol, c]))
}

/**
 * A company's CHAIN, most specific first (absolute-odds.md §3) → [codes]: its GICS sub-industry, industry, group and
 * sector (`S_xx`) from `gics` (its row, or null), then the live themes it is a member of (`themes`: [{ code, members }]).
 * Pure.
 */
export function chainFor(symbol, gics, themes = []) {
    const sym = up(symbol)
    const g = gics ? [gics.sub_code, gics.industry_code, gics.group_code].filter(Boolean).map(String) : []
    if (gics?.sector_code) g.push(`S_${String(gics.sector_code)}`)
    const t = (themes ?? []).filter(x => (x.members ?? []).some(m => up(m?.symbol ?? m) === sym)).map(x => String(x.code))
    return [...g, ...t]
}

/**
 * The companies' chains for absolute scoring → Map(`C_SYMBOL` → chain) (industries.scoreIndustries `chains`). A failed
 * read THROWS — a company scored without its chain would read as its own move against its industry, silently.
 */
export async function companyChains(symbols, deps = _deps) {
    const syms = [...new Set((symbols ?? []).map(up).filter(Boolean))]
    if (!syms.length) return new Map()
    const [rows, themes] = await Promise.all([gicsRows(syms, deps), deps.themes()])
    return new Map(syms.map(s => [`C_${s}`, chainFor(s, rows.get(s) ?? null, themes)]))
}

/** One symbol's view, or null. Never throws. */
export async function networkView(symbol, deps = _deps) {
    return (await networkViews([symbol], deps))[up(symbol)] ?? null
}

/**
 * Several baskets / themes by code, and the market rows, from ONE read of the run → `{ as_of, baskets: { code: { level,
 * code, name, near, far } }, market: [rows] }` (a code the network does not score is left out), or null when the network
 * has no run. A book's review reads its sleeves and the market here (networkTriggers). Never throws.
 */
export async function basketsAndMarket(codes, deps = _deps) {
    try {
        const head = await readHead(deps)
        if (!head) return null
        const baskets = {}
        for (const c of new Set((codes ?? []).map(String))) { const r = head.rows.get(c); if (r) baskets[c] = rowView(r) }
        return { as_of: head.as_of, baskets, market: head.market ?? [] }
    } catch (err) {
        logger.warn(LOG, 'baskets not read', err.message)
        return null
    }
}

/**
 * One basket or theme by its code →`{ level, code, name, near, far, as_of }` or null — the lists' "still called" and
 * the Forecast view read an industry without a company. Never throws.
 */
export async function basketView(code, deps = _deps) {
    try {
        const head = await readHead(deps)
        const r = head?.rows.get(String(code))
        return r ? { ...rowView(r), as_of: head.as_of } : null
    } catch (err) {
        logger.warn(LOG, 'basket not read', err.message)
        return null
    }
}
