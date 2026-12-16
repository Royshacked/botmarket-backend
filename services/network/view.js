// THE FORECAST VIEW ON THE NEW NETWORK (docs/design/network-ui.md; part 9 of network-architecture.md §13). What every user
// reads, built from the network's records — never its machinery (no question ids, no influences, no runs):
//
//   networkView()      the heat map's rows: the sectors, industries and themes, each with its NEAR and FAR reading
//                      (score.js; Roy 2026-12-13) and the one the map colours by (?window=near|far)
//   entityPage(code)   one entity: its NOW, its near and far reading, their path week by week (the charts), what is
//                      decided when (its open questions, each with its date — set or assessed — and its answers' odds), the
//                      questions that move it most, and the companies under it with their near / far and whether the
//                      house trades them
//   houseList()        THE ONE LIST (Roy, 2026-12-13: no Swing / Long term — no near / far any more): every live trade
//                      with a horizon the setup gate takes (BUY for now), each row its horizon's end and length, and its
//                      TERM — swing (ending within the near window) or long term — only on companies the network read in
//                      its latest week (readSymbols)
//
// Near / far (Roy, 2026-12-13): each entity's story starts at its first effect; near is what acts in its first months
// (swing), far what acts after (long term). Pure where it can be; the reads are in `_io`.

import { read } from './store.js'
import { KINDS, INDICES } from './kinds.js'
import { photoUrl, storedKeys } from '../media/photos.js'
import { latestOdds } from './outlook.js'
import { policy } from './policy.js'
import { latestWarnings } from './warnings.js'
import { ladderOf, sizeMoves, sigmaOfProfile, horizonSigma, EFFECT_MONTHS } from '../sizes.js'
import { readingAt } from './score.js'
import { normalReturn } from '../normalMove.service.js'
import { entityCode } from './company.js'
import { logger } from '../logger.service.js'

const LOG = '[network.view]'
/** The longest horizon the list's diagonal is drawn against (a horizon this long or longer fills it). */
export const FULL_HORIZON_MONTHS = 24
/** The questions shown as moving an entity most (its score's events). */
export const MOVERS_SHOWN = 6

const _io = {
    read: (...a) => read(...a),
    trades: async () => (await import('../prometheus/store.js')).liveTrades(),
    setups: async () => (await import('../proteus/store.js')).allLiveSetups(),
    photos: () => storedKeys(),
    // The stored price profile (never built here): a kind sized by its move reads its σ from it (sizes.js, §9b).
    profile: async (symbol) => (await import('../stockProfile.service.js')).storedProfile(symbol),
    normal: async (symbol) => (await import('../normalMove.service.js')).normalMove(symbol),
    // Its ratio with the S&P (the market part, normalMove.marketPart).
    beta: async (symbol) => (await import('../normalMove.service.js')).marketPart(symbol),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null)

/**
 * The traded symbols of every entity the network READ in its latest week (a State that week — the gate opened it, a user
 * picked it, or it is never gated, like an index) → Set of symbols. The list and For Today show only trades on these (Roy, 2026-12-13, option A: a trade made on the old
 * network, on a company the gate keeps closed, stays stored and comes back when the gate opens it). Never throws.
 */
export async function readSymbols() {
    try {
        const [states, entities] = await Promise.all([_io.read('state', {}, { projection: { entity: 1, week: 1 } }),
            _io.read('entity', {}, { projection: { code: 1, facts: 1 } }).catch(() => [])])
        const week = states.map(s => s.week).sort().at(-1)
        // PLUG-IN (Roy, 2026-12-14: "every entity that has a setup is read by For Today"): any entity of any kind read
        // this week that carries a traded symbol (`facts.symbol`) — a company, an index fund, and whatever kind comes
        // next. A company with no stored symbol is its code's; the indices' funds known by their table.
        const symbolOf = new Map(INDICES.map(i => [i.code, i.symbol]))
        for (const e of entities ?? []) if (e?.facts?.symbol) symbolOf.set(e.code, String(e.facts.symbol).toUpperCase())
        const out = new Set()
        for (const s of states) {
            if (s.week !== week) continue
            const sym = symbolOf.get(s.entity) ?? (/^C_/.test(s.entity) ? s.entity.slice(2) : null)
            if (sym) out.add(sym)
        }
        return out
    } catch (err) {
        logger.warn(LOG, 'the read companies were not read', err.message)
        return new Set()
    }
}

/** A near / far window as the view shows it → `{ from, to, p_win, p_lose, heat, call, ladder, big }`, or null (not clear:
 *  nothing acts in it). `heat` is win − lose at the smallest size, the map's colour. `ladder`: the chances at every size, in
 *  percent of its own move when `moves` is given (sizes.js, §9b; Roy, 2026-12-15: "55 percent up a little or 55 percent blow
 *  upwards?"); `big`: a large move either way is likely. Pure. */
export function windowView(w, moves = null, ret = null) {
    if (!w) return null
    const p_win = r3(w.win?.[0] ?? null), p_lose = r3(w.lose?.[0] ?? null), ladder = ladderOf(w, moves)
    return { from: w.from ?? null, to: w.to ?? null, p_win, p_lose, heat: p_win == null || p_lose == null ? null : r3(p_win - p_lose), call: w.call ? { side: w.call.side, size: w.call.size } : null,
        ladder, big: ladder?.big ?? false, expected: ret ?? null }
}

const r1 = (x) => Math.round(x * 10) / 10

/**
 * THE EXPECTED RETURN a user sees (Roy, 2026-12-15: "this will be the size of return user see") — buying today and holding to
 * `to` → `{ pct, market, network, by }` in percent, or null (no score with it, or its σ is not known). The MARKET's part (its
 * ratio with the S&P × the market's normal climb, normalMove.normalReturn) plus the NETWORK's: the score's average move to
 * that date in σ (`expected_sigma`: each answer known by then and each past event still moving it, memory.js, added up) × its
 * own σ over an event's span (sizes.EFFECT_MONTHS: what a size was measured on). Shown as one number; the parts are kept for
 * Axl. THE MARKET'S PART IS A SETTING (policy market.in_return, NETWORK_RETURN_MARKET; off since 2026-12-16, Roy: "put it aside
 * for one go"): off, it is 0 and the return is the network's alone. Pure.
 */
export function expectedReturn({ scored, week, to, today = new Date().toISOString().slice(0, 10), sigma, beta, climb = policy().market.annual, withMarket = policy().market.in_return }) {
    if (!scored?.months?.length || !to || !week) return null
    const r = readingAt(scored, week, to)
    if (!Number.isFinite(r?.expected_sigma)) return null
    const months = Math.max(monthsTo(to, today) ?? 0, 0.5), s = horizonSigma(sigma, EFFECT_MONTHS)
    if (!(s > 0)) return null
    const network = r.expected_sigma * s, market = withMarket && Number.isFinite(beta) ? normalReturn(beta, months, climb) ?? 0 : 0
    return { pct: r1((market + network) * 100), market: r1(market * 100), network: r1(network * 100), by: to }
}

/** What a symbol's expected return is read from: its σ and its ratio with the S&P → `{ sigma, beta }`. Never throws. */
async function returnInputs(symbol) {
    try {
        const [profile, normal, part] = await Promise.all([_io.profile(symbol), _io.normal(symbol), _io.beta(symbol).catch(() => null)])
        return { sigma: sigmaOfProfile(profile, normal), beta: part?.beta ?? null }
    } catch (err) {
        logger.warn(LOG, 'its expected return was not read', { symbol, error: err.message })
        return { sigma: null, beta: null }
    }
}

/**
 * The expected return of each symbol at each of its dates → Map(`SYMBOL|date` → expectedReturn). `wants`: Map(symbol → dates).
 * Each symbol read on its entity's latest score (a company, or an index for its fund). Never throws.
 */
export async function returnsOn(wants, { today = new Date().toISOString().slice(0, 10) } = {}) {
    const out = new Map()
    try {
        const codes = new Map([...wants.keys()].map(s => [String(s).toUpperCase(), entityCode(s)]))
        const states = await _io.read('state', { entity: { $in: [...codes.values()] } }, { projection: { entity: 1, week: 1, scored: 1 } })
        const last = latestStates(states)
        for (const [sym, dates] of wants) {
            const s = last.get(codes.get(String(sym).toUpperCase()))
            if (!s?.scored) continue
            const inputs = await returnInputs(String(sym).toUpperCase())
            for (const to of dates) out.set(`${String(sym).toUpperCase()}|${to}`, expectedReturn({ scored: s.scored, week: s.week, to, today, ...inputs }))
        }
    } catch (err) {
        logger.warn(LOG, 'the expected returns were not read', err.message)
    }
    return out
}

/**
 * What each size is worth for an entity in each window → `{ near, far }` (sizeMoves's, or null: words only), from its stored
 * σ when its kind is sized by its move. A failed read is words only. Never throws.
 */
export async function windowMoves(e, scored, week) {
    const none = { near: null, far: null }
    if (!KINDS[e?.kind]?.sizedByMove || !e.facts?.symbol || !scored) return none
    try {
        const sigma = sigmaOfProfile(await _io.profile(e.facts.symbol), await _io.normal(e.facts.symbol))
        if (!sigma) return none
        const at = (w) => (w?.to ? sizeMoves({ byMove: true, sigma, months: Math.max(monthsTo(w.to, week ?? undefined) ?? 0, 0.5) }) : null)
        return { near: at(scored.near), far: at(scored.far) }
    } catch (err) {
        logger.warn(LOG, 'its usual move was not read (sizes in words)', { code: e.code, error: err.message })
        return none
    }
}

/** The windows the view reads, and a valid one from a request (`near` by default). */
export const WINDOWS = Object.freeze(['near', 'far'])
export const windowOf = (w) => (WINDOWS.includes(w) ? w : 'near')

/** An entity's near / far path week by week (the charts) → `[{ week, near, far }]`, oldest first. Pure. */
export function pathOf(states) {
    return [...states].filter(s => s.scored).sort((a, b) => a.week.localeCompare(b.week))
        .map(s => ({ week: s.week, near: windowView(s.scored.near), far: windowView(s.scored.far) }))
}

/** The latest week each entity was scored → Map(code → State). Pure. */
export function latestStates(states) {
    const out = new Map()
    for (const s of states) if (s.scored && (!out.has(s.entity) || out.get(s.entity).week < s.week)) out.set(s.entity, s)
    return out
}

/** The NOW in words → `[{ text, as_of }]` (what is happening, newest first). Pure. */
export function nowLines(now) {
    return [...(now?.happening ?? [])].sort((a, b) => String(b.as_of ?? '').localeCompare(String(a.as_of ?? ''))).map(h => ({ text: h.text, as_of: h.as_of ?? null }))
}

/** An open question as users see it → `{ text, date, dated: 'set' | 'assessed', answers: [{ label, p, moves, size }] }`. Pure. */
export function questionView(q, odds) {
    const p = odds?.p ?? {}
    return {
        text: q.text, date: q.by ?? null, dated: q.date === 'set' ? 'set' : 'assessed',
        answers: (q.answers ?? []).map(a => ({ label: a.label, p: r3(p[a.key] ?? null), moves: a.moves, size: a.size })),
    }
}

/**
 * The map's rows → `{ week, window, sectors, industries, themes }`; each row `{ code, name, sector?, near, far, heat }`
 * (`heat`: the `window`'s reading, near by default). `{ week: null }` before the first scored week. Never throws.
 */
export async function networkView({ window = 'near' } = {}) {
    try {
        window = windowOf(window)
        // The scores' near / far alone (the map reads no NOW and no timeline).
        const [entities, states] = await Promise.all([_io.read('entity', { active_until: null }),
            _io.read('state', {}, { projection: { entity: 1, week: 1, 'scored.near': 1, 'scored.far': 1 } })])
        const last = latestStates(states)
        const week = [...last.values()].map(s => s.week).sort().at(-1) ?? null
        if (!week) return { week: null }
        const row = (e) => {
            const s = last.get(e.code)
            return { code: e.code, name: e.name, kind: e.kind, ...(e.kind === 'index' ? { symbol: e.facts?.symbol ?? null } : {}), sector: e.kind === 'industry' ? (e.parents.find(p => p.startsWith('S_')) ?? null) : null,
                near: windowView(s?.scored?.near), far: windowView(s?.scored?.far), heat: windowView(s?.scored?.[window]), week: s?.week ?? null }
        }
        // Each tile's PHOTO (media/photos.js): the hand-picked file, else the one kept for it, else none.
        const stored = await _io.photos().catch(() => new Set())
        const of = (kind) => entities.filter(e => e.kind === kind && KINDS[kind]?.calls !== false).map(e => ({ ...row(e), photo: photoUrl(e.code, stored) }))
        // THE HOUSE'S WEEKLY READ on top (Roy, 2026-12-14): the economy's and the world's stories (stories.js), latest first.
        const top = entities.filter(e => e.kind === 'economy' || e.kind === 'world')
        const told = await _io.read('state', { entity: { $in: top.map(e => e.code) } }, { projection: { entity: 1, week: 1, story: 1 } })
        const house = top.map(e => {
            const s = told.filter(x => x.entity === e.code && x.story?.text).sort((a, b) => b.week.localeCompare(a.week))[0]
            return s ? { code: e.code, kind: e.kind, name: e.name, text: s.story.text, week: s.story.week } : null
        }).filter(Boolean).sort((a, b) => (a.kind === 'economy' ? -1 : 1) - (b.kind === 'economy' ? -1 : 1))
        return { week, window, house, indices: of('index'), sectors: of('sector'), industries: of('industry'), themes: of('theme') }
    } catch (err) {
        logger.warn(LOG, 'the view was not read', err.message)
        return { week: null, error: 'not read' }
    }
}

/**
 * One entity's page → `{ code, name, kind, week, now, near, far, path, decided, movers, companies, parents }`, or null (not in
 * the network). `near` / `far`: this week's (windowView; null not clear). `path`: both, week by week (pathOf — the charts).
 * `decided`: its open questions by date. `movers`: the questions that move its score most (theirs or above it), with which
 * way. `companies`: under an industry or theme, each with its near / far and whether the house trades it. Never throws.
 */
export async function entityPage(code, { entities = null } = {}) {
    try {
        // `entities`: the live entities already read (a caller reading several pages reads them once).
        entities ??= await _io.read('entity', { active_until: null })
        const byCode = new Map(entities.map(e => [e.code, e]))
        const e = byCode.get(code)
        if (!e) return null
        // Its own States in full; its companies' scores only (their call at the map's month).
        const [own, below, open] = await Promise.all([_io.read('state', { entity: code }),
            _io.read('state', { entity: { $in: e.under } }, { projection: { entity: 1, week: 1, 'scored.near': 1, 'scored.far': 1 } }),
            _io.read('question', { status: 'open', entity: code })])
        const states = [...own, ...below]
        const last = latestStates(states), s = last.get(code)
        const week = s?.week ?? null
        const mine = open
        // The questions moving it most: its own or above it (its score's events).
        const carriers = latestWarnings(own).flatMap(w => w.carried_by)
        const moverIds = [...new Set([...(s?.scored?.events ?? []).slice(0, MOVERS_SHOWN).map(x => x.event), ...carriers])].filter(id => !mine.some(q => q.id === id))
        const above = moverIds.length ? await _io.read('question', { id: { $in: moverIds } }) : []
        const odds = latestOdds(await _io.read('odds', { question: { $in: mine.map(q => q.id) } }), week ?? '9999')
        const qById = new Map([...mine, ...above].map(q => [q.id, q]))
        const traded = new Set((await Promise.resolve(_io.trades()).catch(() => [])).map(t => String(t.symbol).toUpperCase()))
        return {
            code, name: e.name, kind: e.kind, week, parents: e.parents.map(p => ({ code: p, name: byCode.get(p)?.name ?? p })),
            now: nowLines(s?.now),
            // Its weekly story (stories.js) and its warnings (warnings.js), each question carrying one by its text.
            story: s?.story?.text ? { text: s.story.text, week: s.story.week } : null,
            warnings: latestWarnings(own).map(w => ({ ...w, carried_by: w.carried_by.map(id => qById.get(id)?.text ?? null).filter(Boolean) })),
            ...await (async () => {
                const m = await windowMoves(e, s?.scored, week)
                // Its expected return to each window's end (a kind with a price: a company, an index).
                const sym = KINDS[e.kind]?.sizedByMove ? e.facts?.symbol : null
                const rets = sym ? await returnsOn(new Map([[sym, [s?.scored?.near?.to, s?.scored?.far?.to].filter(Boolean)]])) : new Map()
                const at = (w) => (sym && w?.to ? rets.get(`${String(sym).toUpperCase()}|${w.to}`) ?? null : null)
                return { near: windowView(s?.scored?.near, m.near, at(s?.scored?.near)), far: windowView(s?.scored?.far, m.far, at(s?.scored?.far)) }
            })(),
            path: pathOf(own),
            decided: mine.filter(q => q.by).sort((a, b) => a.by.localeCompare(b.by)).map(q => questionView(q, odds.get(q.id))),
            movers: (s?.scored?.events ?? []).slice(0, MOVERS_SHOWN).map(x => {
                const q = qById.get(x.event)
                return q ? { text: q.text, date: q.by ?? null, dated: q.date === 'set' ? 'set' : 'assessed', helps: x.v >= 0, from: q.entity === code ? null : (byCode.get(q.entity)?.name ?? q.entity) } : null
            }).filter(Boolean),
            companies: e.under.map(c => byCode.get(c)).filter(c => c?.kind === 'company').map(c => ({
                symbol: c.facts?.symbol ?? c.code.replace(/^C_/, ''), name: c.name, near: windowView(last.get(c.code)?.scored?.near), far: windowView(last.get(c.code)?.scored?.far),
                traded: traded.has(String(c.facts?.symbol ?? '').toUpperCase()),
            })).sort((a, b) => Number(b.traded) - Number(a.traded) || (b.near?.heat ?? -9) - (a.near?.heat ?? -9)),
        }
    } catch (err) {
        logger.warn(LOG, 'the entity was not read', { code, error: err.message })
        return null
    }
}

/** Whole months from `today` to `end` (a date), at least 0. Pure. */
export function monthsTo(end, today = new Date().toISOString().slice(0, 10)) {
    if (!end) return null
    const a = new Date(`${today}T00:00:00Z`), b = new Date(`${end}T00:00:00Z`)
    return Math.max(0, Math.round(((b - a) / 86_400_000) / 30.44 * 10) / 10)
}

/**
 * THE ONE LIST → `[{ symbol, verdict, ends_on, months, fill, pt, implied_pct, expected, odds, made_at }]`: each live trade's horizons
 * the setup gate takes (policy().setups — BUY for now), one row each, the nearest end first. `fill` the diagonal's share:
 * the horizon's length over FULL_HORIZON_MONTHS (capped at 1). `today` for the tests. Never throws (a failed read: []).
 */
export async function houseList({ today = new Date().toISOString().slice(0, 10), verdicts = null } = {}) {
    try {
        // `verdicts`: Covered's (every verdict, houseRead.houseBook); the list's are the setup gate's.
        verdicts = verdicts ?? policy().setups.verdicts
        const { tradeOdds } = await import('../prometheus/view.js')
        const { setupsView } = await import('../proteus/view.js')
        const { nowOn } = await import('../house/now.js')
        const rows = [], read = await readSymbols()
        // WHAT TO DO NOW on each horizon (Roy, 2026-12-14, SPCX: the row said BUY, its page "wait…"): the trade's verdict,
        // the setup's way in — house/now.js, the one rule the page says too.
        const setups = new Map((await _io.setups().catch(() => [])).map(d => [String(d.symbol).toUpperCase(), d]))
        for (const t of await _io.trades()) {
            if (!read.has(String(t.symbol).toUpperCase())) continue
            const sv = setupsView(setups.get(String(t.symbol).toUpperCase()) ?? null, t)
            for (const h of t.horizons ?? []) {
                if (!verdicts.includes(h.verdict) || (h.ends_on && h.ends_on <= today)) continue
                const months = monthsTo(h.ends_on, today)
                rows.push({ symbol: t.symbol, verdict: h.verdict, ends_on: h.ends_on ?? null, months, fill: months == null ? null : r3(Math.min(1, months / FULL_HORIZON_MONTHS)),
                    // Swing (Roy, 2026-12-13): a horizon ending within the near window; long term after it.
                    term: months != null && months <= policy().windows.near ? 'swing' : 'long_term',
                    pt: h.pt ?? null, implied_pct: h.implied_pct ?? null, odds: tradeOdds(h), now: nowOn(t, sv, h.key), made_at: t.modeled_at ?? t.made_at ?? null })
            }
        }
        // THE EXPECTED RETURN to each horizon's end (Roy, 2026-12-15): the size of return the row shows.
        const wants = new Map()
        for (const r of rows) if (r.ends_on) wants.set(r.symbol, [...(wants.get(r.symbol) ?? []), r.ends_on])
        const rets = await returnsOn(wants, { today })
        for (const r of rows) r.expected = rets.get(`${String(r.symbol).toUpperCase()}|${r.ends_on}`) ?? null
        rows.sort((a, b) => String(a.ends_on ?? '9').localeCompare(String(b.ends_on ?? '9')) || (b.odds ?? 0) - (a.odds ?? 0))
        // ONE ROW A NAME A TERM (Roy, 2026-12-13): its horizons in that term together on it, nearest first; the row's own
        // fields are its nearest horizon's (its place in the list).
        const out = [], at = new Map()
        for (const r of rows) {
            const k = `${String(r.symbol).toUpperCase()}|${r.term}`
            const { symbol, term, made_at, ...h } = r
            if (at.has(k)) { at.get(k).horizons.push(h); continue }
            const row = { ...r, horizons: [h] }
            at.set(k, row); out.push(row)
        }
        return out
    } catch (err) {
        logger.warn(LOG, 'the list was not read', err.message)
        return []
    }
}
