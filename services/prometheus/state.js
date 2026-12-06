// THE COMPANY'S STATE — Prometheus's input (docs/design/prometheus-company-layer.md §1; build step 2). Code only, no model.
//
// For one symbol, everything he reads before he writes the trade:
//   network   what the network CALLS on the name (networkView: its own call, else its baskets', else its themes'), near
//             and far — one line of the input, never the answer;
//   above     the main network's questions whose answers move the company's BASKETS — its sub-industry, industry, group,
//             sector and live themes — each answer with its chance (through the branch above it), direction, size, when
//             it starts and how long it lasts, why, and when it is decided. A name new to the network has these only;
//   company   the questions written FOR the company (the company parts that picked it: its own part and the parts it sits
//             in beside its peers — the sides) and the main branches those parts mapped onto it (companyStory.companyPaths);
//   calendar  the dated events ahead: the next print, and the dates the questions above are decided by;
//   street    the consensus target (mean / median / high / low), the rating consensus, the latest rating actions;
//   facts     the company layer's weekly look (situation_company_look): size, the print record, guidance, insiders, recent
//             8-Ks, liquidity;
//   past      his live trade on the name and his last calls (prometheus_calls);
//   price, σ  the last price and the stock's σ on the day / swing / long scales (stock_profiles).
// Plus `input` — the snapshot a trade stores (model.checkInput) and the state diff compares against (§7.1).
//
// Never throws on a missing piece: a failed read is that piece empty, and `gaps` says which, so the run (and Roy) can see
// what the state was built without.

import { situationDb } from '../situation/sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { readHead, viewOf, leadCall } from '../situation/networkView.js'
import { readRunKept } from '../situation/store.js'
import { PARTS, CNODES, RUNNING } from '../situation/companyNetDb.js'
import { companyPaths } from '../situation/companyStory.js'
import { marginal } from '../situation/propagate.js'
import { windowOf } from '../situation/horizon.js'
import { LOOK, MIN_CAP, itemLabel } from '../situation/companyLook.js'
import { getPriceTargetConsensus, getGradesConsensus, getRatingActions } from '../../providers/fmp.provider.js'
import { fetchLastPrice } from '../lastPrice.service.js'
import { profileFor } from '../stockProfile.service.js'
import { liveTrade } from './store.js'
import { COLLECTION as CALLS } from '../prometheusCalls.service.js'
import { MAX_PATHS, MAX_CALENDAR } from './model.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusState]'
/** The answers from above kept, at most (the likeliest and largest first). */
export const ABOVE_SHOWN = 40
/** Rating actions shown, and how far back. */
export const ACTIONS_SHOWN = 10, ACTIONS_DAYS = 180
/** 8-Ks shown, and how far back. */
export const K8_DAYS = 120
/** His past calls shown. */
export const CALLS_SHOWN = 5
/** The day the old coverage ended and its calls froze (docs/design/prometheus-company-layer.md §11). */
export const OLD_COVERAGE_ENDED = '2026-12-05'
const SIZE = Object.freeze({ small: 1, medium: 2, large: 3 })
const DAY_MS = 86_400_000
/** The basket levels, nearest first — a question that moves two of them speaks through the nearest. */
const LEVELS = Object.freeze([['sub_industry', 'sub_code'], ['industry', 'industry_code'], ['industry_group', 'group_code'], ['sector', 'sector_code']])

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const r3 = (x) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null)
const up = (s) => String(s ?? '').trim().toUpperCase()
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)

const _deps = {
    head: () => readHead(),
    run: (id) => readRunKept(id),
    db: () => situationDb(),
    engineDb: () => getEngineDb(),
    ownDb: async () => (await import('../../providers/mongodb.provider.js')).getDb(),
    price: (s) => fetchLastPrice(s),
    // The stored profile when it is valid, else built now (a run needs σ for the band and the verdict).
    profile: (s) => profileFor(s, { scales: ['day', 'swing', 'long'] }),
    ptConsensus: (s) => getPriceTargetConsensus(s),
    grades: (s) => getGradesConsensus(s),
    actions: (s) => getRatingActions(s),
    live: (s) => liveTrade(s),
    today: () => new Date().toISOString().slice(0, 10),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The company's baskets, nearest first → `[{ level, code, name }]`: its GICS levels the network scores, then its live
 * themes. `company`: the gics_companies row (or null); `head`: networkView's. Pure.
 */
export function basketsOf(symbol, company, head) {
    const out = []
    for (const [level, field] of LEVELS) {
        const code = company?.[field] ? String(company[field]) : null
        const r = code ? head?.rows?.get(code) : null
        if (r) out.push({ level, code, name: r.name ?? code })
    }
    for (const t of head?.themes ?? []) {
        if (t.members.includes(up(symbol))) out.push({ level: 'theme', code: t.code, name: head.rows.get(t.code)?.name ?? t.code })
    }
    return out
}

/**
 * FROM ABOVE: every live main-network answer with an effect on one of the company's baskets → a line `{ node_id, option,
 * question, answer, p, on: { level, code, name }, direction, size, window, starts, lasts, why, watch, decided_by, under }`,
 * ONE per answer (through its nearest basket), the likeliest × largest first, at most ABOVE_SHOWN. Pure.
 */
export function pathsAbove(baskets, nodes, asOf) {
    const rankOf = new Map(baskets.map((b, i) => [b.code, i]))
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const lines = []
    for (const n of nodes) {
        if (n.status !== 'live') continue
        for (const o of n.options ?? []) {
            if (o.dormant) continue
            const hits = (o.effects ?? []).filter(e => rankOf.has(String(e.code)) && (e.direction === 'up' || e.direction === 'down'))
            if (!hits.length) continue
            const e = hits.sort((a, b) => rankOf.get(String(a.code)) - rankOf.get(String(b.code)))[0]
            const parent = n.given ? byId.get(n.given.node_id) : null
            lines.push({
                node_id: n.node_id, option: o.key, question: clean(n.question, 300), answer: clean(o.label, 200),
                p: r3(marginal(nodes, n.node_id, o.key, byId)), on: baskets[rankOf.get(String(e.code))],
                direction: e.direction, size: e.bucket ?? 'small', window: windowOf(n, e, asOf) ?? 'later',
                starts: e.starts ?? null, lasts: e.lasts ?? null, why: e.why ? clean(e.why, 300) : null,
                watch: o.signpost ? clean(o.signpost, 240) : null, decided_by: n.resolve_by ?? null,
                under: parent ? `if "${clean(parent.question, 160)}" → ${parent.options?.find(x => x.key === n.given.option)?.label ?? n.given.option}` : null,
            })
        }
    }
    const rank = (l) => (l.p ?? 0) * (SIZE[l.size] ?? 1)
    return lines.sort((a, b) => rank(b) - rank(a)).slice(0, ABOVE_SHOWN)
}

/**
 * EVERY QUESTION HIS LINES CITE, once, with EVERY live answer (Roy, 2026-12-04: "fix but not plaster"). A path line
 * names the one answer that moves a basket; a scenario often rests on the OTHER side of that question ("at or below
 * $45B", "no") — an answer the lines never show, whose key he then guessed ("yes"; ASTS's run refused five times).
 * `lines`: the above + company lines; `nodes`: every node they may come from (the run's and the company parts').
 * → `[{ node_id, question, decided_by, options: [{ key, label, p }] }]` in the order first cited. Pure.
 */
export function questionsOf(lines, nodes) {
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const out = [], seen = new Set()
    for (const l of lines) {
        const n = byId.get(l?.node_id)
        if (!n || seen.has(n.node_id) || n.status !== 'live') continue
        seen.add(n.node_id)
        out.push({
            node_id: n.node_id, question: clean(n.question, 300), decided_by: n.resolve_by ?? null,
            options: (n.options ?? []).filter(o => !o.dormant).map(o => ({ key: o.key, label: clean(o.label, 160), p: r3(marginal(nodes, n.node_id, o.key, byId)) })),
        })
    }
    return out
}

/**
 * The dated events ahead → `[{ date, kind, what }]`, soonest first, from today on: the next print (the look's), and the
 * dates the questions he reads are decided by (one entry per question). At most MAX_CALENDAR. Pure.
 */
export function calendarOf({ look = null, above = [], company = null, today }) {
    const out = []
    if (look?.eps?.next) out.push({ date: look.eps.next, kind: 'earnings', what: 'the next report' })
    const seen = new Set()
    const qs = [...above.map(l => ({ node_id: l.node_id, question: l.question, decided_by: l.decided_by })), ...(company?.questions ?? [])]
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
        illiquid: look.illiquid === true, dollar_volume: look.price?.dollar_volume ?? null,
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
    L.push(`Baskets: ${st.baskets.map(b => `${b.level} ${b.name}`).join(' · ') || 'none the network scores'}${st.classified ? '' : ' (not classified)'}`)
    L.push('')
    L.push('## What the network calls')
    if (!st.network) L.push('No network run could be read.')
    else {
        const say = (c, w) => (c ? `${w}: ${c.call} ${pct(c.p)} (on ${c.on === 'company' ? 'the company itself' : `its ${c.on} ${c.name}`})` : `${w}: no call`)
        L.push(`${say(st.network.near, 'near 0–6m')} · ${say(st.network.far, 'far 6–24m')} — run of ${st.network.as_of}`)
        if (st.new_to_network) L.push('NEW TO THE NETWORK: no company questions yet — its state is its baskets\' paths only; no sideways links.')
    }
    L.push('')
    L.push(`## From above — answers that move its baskets (${st.above.length})`)
    const lift = st.above.filter(l => l.direction === 'up'), sink = st.above.filter(l => l.direction === 'down')
    if (!st.above.length) L.push('none')
    if (lift.length) L.push('What could LIFT it:', ...lift.map(pathLine))
    if (sink.length) L.push('What could SINK it:', ...sink.map(pathLine))
    L.push('')
    L.push('## The company\'s own and from the sides (company parts)')
    for (const a of st.company?.about ?? []) L.push(`- part ${a.part}${a.name ? ` (${a.name})` : ''}: ${a.exposure ?? ''}${a.opened ? ` — opened: ${a.opened}` : ''}`)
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
    // The old coverage's calls are a FIXED RECORD since it ended (2026-12-05, §11 step 8): history, never the house's view now.
    if (st.past?.calls?.length) L.push(`The old coverage's calls on the name (it ended ${OLD_COVERAGE_ENDED} — a fixed record, not the house's view now):`)
    for (const c of st.past?.calls ?? []) L.push(`- old call ${String(c.made_at).slice(0, 10)}: ${c.rating ?? '?'} ${c.pt ? money(c.pt) : ''} ${c.horizon ?? ''}${c.superseded_at ? ' (superseded)' : ''}${c.target_reached ? ' — target reached' : ''}`)
    if (st.gaps.length) { L.push(''); L.push(`(Not read: ${st.gaps.join(', ')})`) }
    return L.join('\n')
}

/** σ on the scales he reads → `{ day, swing, long }` as fractions per the scale's own period, or null. Pure. */
export function sigmaOf(profile) {
    const s = profile?.scales
    if (!s) return null
    const pick = (k) => (typeof s[k]?.sigma === 'number' && s[k].sigma > 0 ? s[k].sigma : null)
    const out = { day: pick('day'), swing: pick('swing'), long: pick('long') }
    return Object.values(out).some(Boolean) ? out : null
}

/**
 * The snapshot a trade keeps (model.checkInput): the run, the network's call, the Street's target, price and σ, every
 * path he read (`effect`: +1 up / −1 down × its size) and the calendar. Pure.
 */
export function snapshotOf(state) {
    const sizeOf = (l) => (l.direction === 'down' ? -1 : 1) * (SIZE[l.size] ?? 1)
    const paths = [
        ...state.above.map(l => ({ node_id: l.node_id, option: l.option, p: l.p ?? 0, effect: sizeOf(l) })),
        // companyPaths' lines carry no direction: their side is it.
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
    const [head, company, price, profile, pt, grades, actions, live, look] = await Promise.all([
        _safe(gaps, 'network', () => deps.head()),
        _safe(gaps, 'gics', async () => (await deps.engineDb()).collection('gics_companies').findOne(
            { symbol: sym, stale: { $ne: true }, duplicate_of: null }, { projection: { _id: 0, symbol: 1, name: 1, sub_code: 1, industry_code: 1, group_code: 1, sector_code: 1, sub_industry: 1, sector: 1, market_cap: 1 } })),
        _safe(gaps, 'price', () => deps.price(sym)),
        _safe(gaps, 'profile', () => deps.profile(sym)),
        _safe(gaps, 'street_target', () => deps.ptConsensus(sym)),
        _safe(gaps, 'street_rating', () => deps.grades(sym)),
        _safe(gaps, 'street_actions', () => deps.actions(sym), []),
        _safe(gaps, 'his_trade', () => deps.live(sym)),
        _safe(gaps, 'look', async () => (await deps.db()).collection(LOOK).findOne({ symbol: sym }, { projection: { _id: 0 } })),
    ])
    if (!(price > 0)) { logger.warn(LOG, 'no price: no state', { symbol: sym }); return null }

    // The network: the run's nodes (above), the parts that picked the name and their questions (the company's own + sides).
    const run = head ? await _safe(gaps, 'run', () => deps.run(head.run_id)) : null
    const baskets = basketsOf(sym, company, head)
    const above = run ? pathsAbove(baskets, run.nodes ?? [], head.as_of) : []
    const net = await _safe(gaps, 'company_parts', async () => {
        const db = await deps.db()
        const parts = await db.collection(PARTS).find({ status: { $in: [...RUNNING] }, 'picked.symbol': sym }, { projection: { _id: 0, key: 1, name: 1, picked: 1, network: 1, why: 1 } }).toArray()
        const cnodes = parts.length ? await db.collection(CNODES).find({ part: { $in: parts.map(p => p.key) }, status: 'live' }, { projection: { _id: 0, review: 0 } }).toArray() : []
        return { parts, cnodes }
    }, { parts: [], cnodes: [] })
    const company_paths = companyPaths(sym, { parts: net.parts, cnodes: net.cnodes, headNodes: run?.nodes ?? [], asOf: head?.as_of ?? today })
    // companyPaths' lines carry no option key; put it back from the question, so a path can be named in a scenario.
    const keyOf = (l) => [...(run?.nodes ?? []), ...net.cnodes].find(n => n.node_id === l.node_id)?.options?.find(o => o.label === l.answer)?.key ?? null
    for (const side of ['up', 'down']) company_paths[side] = company_paths[side].map(l => ({ ...l, option: keyOf(l) }))

    const view = head ? viewOf(sym, company, head) : null
    const lead = (w) => { const c = leadCall(view, w); return c ? { on: c.on, name: c.name, call: c.call, p: r3(c.p) } : null }
    const facts = factsOf(look, today)
    const calls = await _safe(gaps, 'his_calls', async () => (await deps.ownDb()).collection(CALLS)
        .find({ symbol: sym }, { projection: { _id: 0, made_at: 1, rating: 1, pt: 1, horizon: 1, marks: 1, target_reached: 1, superseded_at: 1 } })
        .sort({ made_at: -1 }).limit(CALLS_SHOWN).toArray(), [])

    const state = {
        symbol: sym, as_of: today, name: company?.name ?? null,
        classified: Boolean(company), baskets,
        network: head ? { run_id: head.run_id, as_of: head.as_of, near: lead('near'), far: lead('far'), own_part: Boolean(view?.company) } : null,
        new_to_network: net.parts.length === 0,
        above, company: company_paths,
        questions: questionsOf([...above, ...company_paths.up, ...company_paths.down], [...(run?.nodes ?? []), ...net.cnodes]),
        calendar: calendarOf({ look, above, company: company_paths, today }),
        street: streetOf({ pt, grades, actions }, today),
        facts,
        past: { live: live ? { id: live.id, made_at: live.made_at, why: live.why, horizons: (live.horizons ?? []).map(h => ({ ends_on: h.ends_on, verdict: h.verdict, pt: h.pt })) } : null, calls },
        price, sigma: sigmaOf(profile),
        illiquid: illiquidOf(company, facts),
        gaps,
    }
    state.input = snapshotOf(state)
    return state
}

