// THE COMPANY'S STATE — Prometheus's input (docs/design/prometheus-company-layer.md §1; build step 2). Code only, no model.
//
// For one symbol, everything he reads before he writes the trade — the NEW network's company (network/company.js, since
// 2026-12-13: Roy, "the questions come out from the company going into the trade state"):
//   network   what the network CALLS on the name: its timeline (its own, else its nearest parent's) read at 6 and 24
//             months — one line of the input, never the answer; the S&P still from the old network until the indices are
//             decided (Roy, 2026-12-13: "the indices is a different discussion");
//   above     every answer that moves it from above: its industry's and themes' own answers and the influences reaching it,
//             each with its chance (through what it hangs under), direction, size, when it starts and how long it lasts;
//   company   the company's own questions in the network (its NOW and questions, written by the network's weekly run);
//   calendar  the dated events ahead: the next print, and the dates the questions he reads are decided by;
//   street    the consensus target (mean / median / high / low), the rating consensus, the latest rating actions;
//   facts     the company layer's weekly look (situation_company_look): size, the print record, guidance, insiders, recent
//             8-Ks, liquidity;
//   past      his live trade on the name;
//   price, σ  the last price and the stock's σ on the day / swing / long scales (stock_profiles).
// Plus `input` — the snapshot a trade stores (model.checkInput) and the state diff compares against (§7.1).
//
// Never throws on a missing piece: a failed read is that piece empty, and `gaps` says which, so the run (and Roy) can see
// what the state was built without.

import { situationDb } from '../house/sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { read as readNetwork } from '../network/store.js'
import { indexOfSymbol } from '../network/kinds.js'
import { LOOK, MIN_CAP, itemLabel } from '../house/companyLook.js'
import { companyView } from '../network/company.js'
import { getPriceTargetConsensus, getGradesConsensus, getRatingActions } from '../../providers/fmp.provider.js'
import { fetchLastPrice } from '../lastPrice.service.js'
import { profileFor } from '../stockProfile.service.js'
import { sigmaOfProfile } from '../sizes.js'
import { liveTrade } from './store.js'
import { MAX_PATHS, MAX_CALENDAR } from './model.js'
import { logger } from '../logger.service.js'
import { normalMove } from '../normalMove.service.js'

const LOG = '[prometheusState]'
/** The answers from above kept, at most (the likeliest and largest first). */
export const ABOVE_SHOWN = 40
/** Rating actions shown, and how far back. */
export const ACTIONS_SHOWN = 10, ACTIONS_DAYS = 180
/** 8-Ks shown, and how far back. */
export const K8_DAYS = 120
const SIZE = Object.freeze({ small: 1, medium: 2, large: 3 })
const DAY_MS = 86_400_000

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const r3 = (x) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null)
const up = (s) => String(s ?? '').trim().toUpperCase()
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)

const _deps = {
    // THE NEW NETWORK'S S&P (Roy, 2026-12-14: the indices are scored from their sectors): its latest scored State, in the
    // shape marketOf reads.
    head: async () => spyHead(await readNetwork('state', { entity: 'M_SPY' })),
    view: (symbol, gics) => companyView(symbol, { gics }),
    db: () => situationDb(),
    engineDb: () => getEngineDb(),
    price: (s) => fetchLastPrice(s),
    // The stored profile when it is valid, else built now (a run needs σ for the band and the verdict).
    // …with its two-year normal move beside it (normalMove.service.js, §9c step 2: sizes.horizonSigma blends them by horizon).
    profile: async (s) => { const p = await profileFor(s, { scales: ['day', 'swing', 'long'] }); return p ? { ...p, long_run: await normalMove(s) } : p },
    ptConsensus: (s) => getPriceTargetConsensus(s),
    grades: (s) => getGradesConsensus(s),
    actions: (s) => getRatingActions(s),
    live: (s) => liveTrade(s),
    today: () => new Date().toISOString().slice(0, 10),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * THE NETWORK'S S&P 500 (absolute-odds.md §6; Roy, 2026-12-08: "Prometheus compares to the network's predicted SPY") →
 * `{ near: { p_win, p_lose }, far, sigma }` from the head's market rows, or null without one; `sigma` SPY's σ (sigmaOf
 * of its profile, `spySigma`) — the size of the S&P's expected move (pricing.marketWindow, Roy 2026-12-09: his BUY
 * beats the S&P's expected price rise). His BUY / SELL reads it. Pure.
 */
export function marketOf(head, spySigma = null) {
    const r = (head?.market ?? []).find(x => x.code === 'M_SPY')
    const w = (x) => (x && typeof x.p_win === 'number' ? { p_win: x.p_win, p_lose: x.p_lose } : null)
    return r ? { near: w(r.near), far: w(r.far), sigma: spySigma ?? null } : null
}

/**
 * The S&P 500's States in the new network → `{ as_of, market: [{ code: 'M_SPY', near: { p_win, p_lose }, far }] }` from its
 * latest scored week (its chance to rise / fall at all: the score's smallest size), or null with none. A window the network
 * finds not clear is null (no BUY or SELL judged on it). Pure.
 */
export function spyHead(states) {
    const st = [...(states ?? [])].filter(s => s.scored).sort((a, b) => b.week.localeCompare(a.week))[0]
    if (!st) return null
    const w = (x) => (x?.win && x?.lose ? { p_win: x.win[0], p_lose: x.lose[0] } : null)
    return { as_of: st.week, market: [{ code: 'M_SPY', near: w(st.scored.near), far: w(st.scored.far) }] }
}

/** The S&P's own symbol: its profile's σ sizes the S&P's expected move. */
export const SPY = 'SPY'

/** The company's parents in the network, nearest first → `[{ level, code, name }]` (its industry, then its themes). Pure. */
export function basketsOf(view) {
    return (view?.parents ?? []).map(c => ({ level: view.byCode?.get(c)?.kind ?? null, code: c, name: view.byCode?.get(c)?.name ?? c }))
}

/** A line as he reads it: the view's above line, with `window` (when it is decided) and no branch text. Pure. */
const lineOf = (l) => ({ node_id: l.node_id, option: l.option, question: clean(l.question, 300), answer: clean(l.answer, 200), p: r3(l.p), on: l.on ?? null,
    direction: l.direction, size: l.size ?? 'small', window: l.decided_by ?? 'later', starts: l.starts ?? null, lasts: l.lasts ?? null,
    why: l.why ? clean(l.why, 300) : null, watch: null, decided_by: l.decided_by ?? null, under: null })

/** FROM ABOVE: the view's lines, at most ABOVE_SHOWN (already the likeliest × largest first). Pure. */
export const pathsAbove = (view) => (view?.above ?? []).slice(0, ABOVE_SHOWN).map(lineOf)

/** The company's own questions → `{ about: [], up: [lines], down: [lines] }`, one line a moving answer. Pure. */
export function ownPaths(view) {
    const byId = new Map((view?.nodes ?? []).map(n => [n.node_id, n]))
    const out = { about: [], up: [], down: [] }
    for (const q of view?.own ?? []) {
        for (const a of q.answers.filter(x => x.moves === 'up' || x.moves === 'down')) {
            const p = byId.get(q.id)?.options.find(o => o.key === a.key)?.p ?? null
            out[a.moves].push(lineOf({ node_id: q.id, option: a.key, question: q.text, answer: a.label, p, on: null, direction: a.moves, size: a.size, starts: a.starts, lasts: a.lasts, why: q.why, decided_by: q.by }))
        }
    }
    return out
}

/**
 * EVERY QUESTION HIS LINES CITE, once, with EVERY answer (Roy, 2026-12-04: "fix but not plaster"): a scenario often rests
 * on the other side of a question ("at or below $45B"). → `[{ node_id, question, decided_by, options: [{ key, label, p }] }]`
 * in the order first cited. Pure.
 */
export function questionsOf(lines, nodes) {
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const out = [], seen = new Set()
    for (const l of lines) {
        const n = byId.get(l?.node_id)
        if (!n || seen.has(n.node_id) || n.status !== 'live') continue
        seen.add(n.node_id)
        out.push({ node_id: n.node_id, question: clean(n.question, 300), decided_by: n.resolve_by ?? null, options: n.options.map(o => ({ key: o.key, label: clean(o.label, 160), p: r3(o.p) })) })
    }
    return out
}

/**
 * What the network calls on it in `window` (near = swing, far = long term; score.js) → `{ on, name, call, p, from, by }` or
 * null: its own window, else its parent's, the call's side and the chance of that side at the call's size. Pure.
 */
export function callAt(view, window) {
    const t = view?.timeline, m = t?.[window]
    if (!m?.call) return null
    const k = ['small', 'medium', 'large'].indexOf(m.call.size)
    const on = t.on === view.code ? 'company' : view.byCode?.get(t.on)?.kind ?? 'parent'
    return { on, name: view.byCode?.get(t.on)?.name ?? t.on, call: m.call.side, p: r3(m.call.side === 'up' ? m.win[k] : m.lose[k]), from: m.from ?? null, by: m.to ?? null }
}

/**
 * The dated events ahead → `[{ date, kind, what }]`, soonest first, from today on: the next print (the look's), and the
 * dates the questions he reads are decided by (one entry per question). At most MAX_CALENDAR. Pure.
 */
export function calendarOf({ look = null, above = [], company = null, today }) {
    const out = []
    if (look?.eps?.next) out.push({ date: look.eps.next, kind: 'earnings', what: 'the next report' })
    const seen = new Set()
    const line = (l) => ({ node_id: l.node_id, question: l.question, decided_by: l.decided_by })
    const qs = [...above.map(line), ...[...(company?.up ?? []), ...(company?.down ?? [])].map(line), ...(company?.questions ?? [])]
    for (const q of qs) {
        if (!q.decided_by || seen.has(q.node_id)) continue
        seen.add(q.node_id)
        out.push({ date: q.decided_by, kind: 'question', what: clean(q.question, 200), node_id: q.node_id })
    }
    return out.filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.date >= today)
        .sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_CALENDAR)
}

/** The Street → `{ target, rating, actions }` from the three reads; `today` dates the actions window. Pure. */
export function streetOf({ pt = null, grades = null, actions = [] }, today) {
    const recent = (Array.isArray(actions) ? actions : [])
        .filter(a => a?.date && daysBetween(String(a.date).slice(0, 10), today) <= ACTIONS_DAYS)
        .slice(0, ACTIONS_SHOWN)
        .map(a => ({ date: String(a.date).slice(0, 10), firm: clean(a.gradingCompany, 80) || null, action: clean(a.action, 30) || null, from: clean(a.previousGrade, 40) || null, to: clean(a.newGrade, 40) || null }))
    return { target: pt ?? null, rating: grades ?? null, actions: recent }
}

/** The look's facts, trimmed to what a reader uses → `{ cap, eps, guidance, insider, k8, illiquid, dollar_volume }`. Pure. */
export function factsOf(look, today) {
    if (!look) return null
    const k8 = (look.k8 ?? []).filter(f => f?.day && daysBetween(f.day, today) <= K8_DAYS)
        .map(f => ({ day: f.day, items: (f.items ?? []).map(i => itemLabel(i, f)), url: f.url ?? null }))
    return {
        cap: look.cap ?? null,
        eps: look.eps ? { last: look.eps.last ?? null, next: look.eps.next ?? null, surprises: (look.eps.history ?? []).slice(0, 4).map(h => r3(h.surprise)) } : null,
        guidance: look.guidance ?? null, insider: look.insider ?? null, k8,
        illiquid: look.illiquid === true, dollar_volume: look.dollar_volume ?? look.price?.dollar_volume ?? null,
    }
}

/**
 * The ILLIQUID mark (a mark, never a block — Roy, 2026-12-04): under the company layer's floor — market cap under MIN_CAP
 * (gics), or under MIN_DOLLAR_VOLUME a day (the look's) → true; above both → false; neither known → null. Pure.
 */
export function illiquidOf(company, facts) {
    if (typeof company?.market_cap === 'number' && company.market_cap < MIN_CAP) return true
    if (facts) return facts.illiquid === true
    return null
}

const pct = (p) => (typeof p === 'number' ? `${Math.round(p * 100)}%` : '?')
const money = (v) => (typeof v === 'number' ? (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(0)}M` : `$${v.toFixed(2)}`) : 'n/a')
const pathLineOf = (l, name) => `- ${l.direction === 'up' ? '▲' : '▼'} ${pct(l.p)} · ${l.size} · ${l.window} — "${l.question}" → ${l.answer}${l.on ? ` [via ${l.on.level} ${l.on.name}]` : ''}${l.decided_by ? ` (decided by ${l.decided_by})` : ''}${l.why ? `\n    why: ${l.why}` : ''}${l.under ? `\n    ${l.under}` : ''}  {${name(l.node_id)} / ${l.option ?? '?'}}`

/**
 * The state in words — what he reads (step 5's user turn) and what Roy reads in the sample. Every path names its
 * question and option (`{N3 / option}`), and every question they cite is listed once with ALL its answers, so a scenario
 * can rest on either side. `handle`: the run's names for the network's questions (handles.makeHandles().of); without
 * one (the sample report), the network's own ids. Pure.
 */
export function stateText(st, { handle = (id) => id } = {}) {
    if (!st) return ''
    const name = handle
    const pathLine = (l) => pathLineOf(l, name)
    const L = []
    L.push(`# ${st.symbol}${st.name ? ` — ${st.name}` : ''} (state as of ${st.as_of})`)
    L.push(`Price ${money(st.price)} · σ day ${pct(st.sigma?.day)} · swing (a month) ${pct(st.sigma?.swing)} · long ${pct(st.sigma?.long)}${st.illiquid ? ' · ILLIQUID (a mark, not a block)' : ''}`)
    if (st.index) L.push('AN INDEX FUND: its index is the network\'s output of its sectors (weighted by its fund), the economy and the world, plus its own questions. It has no filings, calls or Street; price it on a P/E × its forward EPS (its members\' estimates, given in the base). Its verdict is judged against itself: no S&P bar.')
    L.push(`${st.index ? 'Its sectors' : 'Baskets'}: ${st.baskets.map(b => `${b.level} ${b.name}`).join(' · ') || 'none the network scores'}${st.classified || st.index ? '' : ' (not classified)'}`)
    L.push('')
    L.push('## What the network calls')
    if (!st.network) L.push('No network run could be read.')
    else {
        const say = (c, w) => (c ? `${w}: ${c.call} ${pct(c.p)} (on ${c.on === 'company' ? 'the company itself' : `its ${c.on} ${c.name}`})` : `${w}: no call`)
        const span = (c) => (c?.from ? `, ${c.from} to ${c.by}` : '')
        L.push(`${say(st.network.near, `near term (swing${span(st.network.near)})`)} · ${say(st.network.far, `long term${span(st.network.far) ? ` (${span(st.network.far).slice(2)})` : ''}`)} — the network's week of ${st.network.as_of}`)
        if (st.new_to_network) L.push('NEW TO THE NETWORK: the network does not run this company — its state is what reaches its industry and themes only.')
    }
    L.push('')
    L.push(`## From above — answers that move its baskets (${st.above.length})`)
    const lift = st.above.filter(l => l.direction === 'up'), sink = st.above.filter(l => l.direction === 'down')
    if (!st.above.length) L.push('none')
    if (lift.length) L.push('What could LIFT it:', ...lift.map(pathLine))
    if (sink.length) L.push('What could SINK it:', ...sink.map(pathLine))
    L.push('')
    L.push('## The company\'s own questions in the network')
    const own = [...(st.company?.up ?? []).map(l => ({ ...l, direction: 'up' })), ...(st.company?.down ?? []).map(l => ({ ...l, direction: 'down' }))]
    L.push(...(own.length ? own.map(l => pathLine({ ...l, on: null })) : ['none']))
    L.push('')
    L.push(`## The questions above, each once with EVERY answer (${(st.questions ?? []).length}) — rest a scenario on any of them as { node_id: "<name>", option: "<key>" }`)
    L.push(...((st.questions ?? []).length
        ? st.questions.map(q => `- ${name(q.node_id)} "${q.question}"${q.decided_by ? ` (decided by ${q.decided_by})` : ''}: ${q.options.map(o => `${o.key} "${o.label}" ${pct(o.p)}`).join(' · ')}`)
        : ['none']))
    L.push('')
    L.push('## Calendar')
    L.push(...(st.calendar.length ? st.calendar.map(e => `- ${e.date} ${e.kind}: ${e.what}`) : ['nothing dated']))
    L.push('')
    L.push('## The Street')
    const t = st.street?.target
    L.push(t ? `Target: consensus ${money(t.consensus)}, median ${money(t.median)}, range ${money(t.low)}–${money(t.high)} (vs ${money(st.price)})` : 'Target: none')
    const r = st.street?.rating
    L.push(r ? `Rating: ${r.rating ?? '?'} (${Object.entries(r.counts ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')})` : 'Rating: none')
    for (const a of st.street?.actions ?? []) L.push(`- ${a.date} ${a.firm ?? '?'}: ${a.action ?? ''} ${a.from ?? ''} → ${a.to ?? ''}`)
    L.push('')
    L.push('## Facts (the company layer\'s weekly look)')
    const f = st.facts
    if (!f) L.push('not looked at (under the company layer\'s floor, or not yet)')
    else {
        L.push(`Cap ${money(f.cap)} · $ volume ${money(f.dollar_volume)}/day`)
        if (f.eps) L.push(`EPS: last ${f.eps.last?.date ?? '?'} ${f.eps.last?.actual ?? '?'} vs ${f.eps.last?.estimate ?? '?'} · next ${f.eps.next ?? '?'} · last surprises ${f.eps.surprises.map(pct).join(', ')}`)
        if (f.guidance) L.push(`Guidance: ${f.guidance.direction ?? '?'} (${f.guidance.release ?? '?'})`)
        if (f.insider) L.push(`Insiders: ${f.insider.buys_90d ?? 0} buys in 90 days (${money(f.insider.value_90d)})`)
        for (const k of f.k8) L.push(`- 8-K ${k.day}: ${k.items.join('; ')}`)
    }
    L.push('')
    L.push('## His past on the name')
    const lv = st.past?.live
    L.push(lv ? `Live trade ${lv.made_at.slice(0, 10)}: ${lv.why} — ${lv.horizons.map(h => `${h.ends_on} ${h.verdict}${h.pt ? ` ${money(h.pt)}` : ''}`).join(' · ')}` : 'No trade yet.')
    if (st.gaps.length) { L.push(''); L.push(`(Not read: ${st.gaps.join(', ')})`) }
    return L.join('\n')
}

/** σ on the scales he reads → `{ day, swing, long }`, or null: the shared reading (services/sizes.js, §9b). Pure. */
export const sigmaOf = (profile) => sigmaOfProfile(profile, profile?.long_run ?? null)

/**
 * The snapshot a trade keeps (model.checkInput): the run, the network's call, the Street's target, price and σ, every
 * path he read (`effect`: +1 up / −1 down × its size) and the calendar. Pure.
 */
export function snapshotOf(state) {
    const sizeOf = (l) => (l.direction === 'down' ? -1 : 1) * (SIZE[l.size] ?? 1)
    const paths = [
        ...state.above.map(l => ({ node_id: l.node_id, option: l.option, p: l.p ?? 0, effect: sizeOf(l) })),
        ...['up', 'down'].flatMap(d => (state.company?.[d] ?? []).filter(l => l.option)
            .map(l => ({ node_id: l.node_id, option: l.option, p: l.p ?? 0, effect: sizeOf({ ...l, direction: d }) }))),
    ].slice(0, MAX_PATHS)
    return {
        run_id: state.network?.run_id ?? null,
        network_call: state.network ? { near: state.network.near, far: state.network.far } : null,
        street: state.street?.target ?? null,
        price: state.price,
        sigma: state.sigma,
        paths,
        calendar: state.calendar.map(e => ({ date: e.date, kind: e.kind, what: e.what, ...(e.node_id ? { node_id: e.node_id } : {}) })),
    }
}

const _safe = async (gaps, name, fn, fallback = null) => {
    try { return await fn() } catch (err) { gaps.push(name); logger.warn(LOG, `${name} not read`, { error: err.message }); return fallback }
}

/**
 * The company's state for ONE symbol (§1) → the state document (see the top of this file), or null for a name the house
 * cannot read at all (no price). Never throws.
 */
export async function companyState(symbol, deps = _deps) {
    const sym = up(symbol)
    if (!sym) return null
    const today = deps.today()
    const gaps = []
    const [head, company, price, profile, pt, grades, actions, live, look, spyProfile] = await Promise.all([
        _safe(gaps, 'market', () => deps.head()),
        _safe(gaps, 'gics', async () => (await deps.engineDb()).collection('gics_companies').findOne(
            { symbol: sym, stale: { $ne: true }, duplicate_of: null }, { projection: { _id: 0, symbol: 1, name: 1, sub_code: 1, industry_code: 1, group_code: 1, sector_code: 1, sub_industry: 1, sector: 1, market_cap: 1 } })),
        _safe(gaps, 'price', () => deps.price(sym)),
        _safe(gaps, 'profile', () => deps.profile(sym)),
        _safe(gaps, 'street_target', () => deps.ptConsensus(sym)),
        _safe(gaps, 'street_rating', () => deps.grades(sym)),
        _safe(gaps, 'street_actions', () => deps.actions(sym), []),
        _safe(gaps, 'his_trade', () => deps.live(sym)),
        _safe(gaps, 'look', async () => (await deps.db()).collection(LOOK).findOne({ symbol: sym }, { projection: { _id: 0 } })),
        // SPY's σ: the size of the S&P's expected move his BUY / SELL is judged against (none → no BUY or SELL, a gap).
        _safe(gaps, 'spy_sigma', () => deps.profile(SPY)),
    ])
    if (!(price > 0)) { logger.warn(LOG, 'no price: no state', { symbol: sym }); return null }

    // The new network's company (network/company.js); the old head for its S&P only.
    const view = await _safe(gaps, 'network', () => deps.view(sym, company?.sub_code ?? null))
    const baskets = basketsOf(view)
    const above = pathsAbove(view)
    const company_paths = ownPaths(view)
    const facts = factsOf(look, today)

    const state = {
        symbol: sym, as_of: today, name: company?.name ?? null,
        classified: Boolean(company), baskets,
        network: view ? { run_id: null, as_of: view.week, near: callAt(view, 'near'), far: callAt(view, 'far'), own_part: Boolean(view.entity),
            // An index fund is judged against itself (pricing.marketWindow; Roy, 2026-12-14), a company against the S&P.
            market: indexOfSymbol(sym) ? { self: true } : marketOf(head, sigmaOf(spyProfile)) } : null,
        index: Boolean(indexOfSymbol(sym)),
        new_to_network: !view?.entity,
        above, company: company_paths,
        questions: questionsOf([...above, ...company_paths.up, ...company_paths.down], view?.nodes ?? []),
        // Every question named here, in the network's node shape — his run's book reads them (run.js).
        nodes: view?.nodes ?? [],
        calendar: calendarOf({ look, above, company: company_paths, today }),
        street: streetOf({ pt, grades, actions }, today),
        facts,
        past: { live: live ? { id: live.id, made_at: live.made_at, why: live.why, horizons: (live.horizons ?? []).map(h => ({ ends_on: h.ends_on, verdict: h.verdict, pt: h.pt })) } : null },
        price, sigma: sigmaOf(profile),
        illiquid: illiquidOf(company, facts),
        gaps,
    }
    state.input = snapshotOf(state)
    return state
}

