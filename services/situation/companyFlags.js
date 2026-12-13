// THE FLAGS (situation-network-layers.md §8.3, §8.5 3–5; Roy, 2026-11-27): read the cheap look's documents once a week and
// say WHERE to look deeper. CODE ONLY — no model; the triage (step 4) reads what this calls surprising, the company parts
// (step 5) apply the caps. Three lists:
//   · FLAGGED FROM BELOW (§8.5 3): an industry basket where the share of its companies showing a signal this quarter is in
//     the TOP 5% of that basket's own history by at least one company more than the line, with at least 3 companies
//     showing it. The signals with a backfilled
//     history: the 8-K items of §8.5 2, and earnings misses and beats. (Guidance, insiders and price keep no history of
//     their own yet: they flag companies, below, not industries.)
//   · BIG EVENTS (§8.5 4, strict): a bankruptcy or a default triggered, a restatement, an auditor RESIGNING, a guidance cut,
//     a merger agreement, a 5-day move against the basket beyond 4σ of the company's own. The 4.01 and 1.01 filings are
//     read (EDGAR, the text) to tell a resignation from a dismissal and a merger from any other agreement.
//   · SURPRISING (§8.5 5, for the triage): unusual for THAT company — an 8-K item it never filed in 5 years, insider buying
//     after 2+ years of none, an earnings surprise beyond 3σ of its own past ones, a move from 3σ to 4σ (ranked last).
// One document a week in `situation_company_flags`. Signals say where to LOOK, never what will happen (§8.2).

import { situationDb } from '../house/sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { get8kFilings, filingText } from '../../providers/sec.provider.js'
import { logger } from '../logger.service.js'
import { LOOK, HISTORY_YEARS, ITEMS, weekStart, readUniverse } from '../house/companyLook.js'

const LOG = '[situation.companyFlags]'
export const FLAGS = 'situation_company_flags'
export const WINDOW_DAYS = 91, STEP_DAYS = 7
export const TOP = 0.95, MIN_SHOWING = 3, MIN_PAST = 20
/**
 * Companies past the line needed (Roy, 2026-11-27): above the top 5% by at least one more company than the line, so one
 * name in a big basket never flags it (dev, first week: 23 flagged plainly — Regional Banks on 3 of 208 — 7 with this).
 */
export const OVER_LINE = 1
/** The signals flagged from below (§8.5 2): the 8-K items with a backfilled history, then earnings. */
export const BELOW_ITEMS = Object.freeze(['1.01', '1.03', '2.04', '2.05', '4.01', '4.02'])
export const BELOW_SIGNALS = Object.freeze([...BELOW_ITEMS, 'eps_miss', 'eps_beat'])
// A move against its industry (Roy, 2026-11-27): BIG at 4σ of the company's own weeks; from 3σ to 4σ a SURPRISE for the
// triage, ranked last (dev, first week: 28 at 3σ, 7 at 4σ, against 5 single-company parts).
export const BIG_Z = 4, MOVE_Z = 3, SURPRISE_Z = 3, MIN_EPS_PAST = 8
/** The surprises, in the order the triage reads them (moves last, the largest first). */
export const SURPRISE_KINDS = Object.freeze(['first_item', 'insider_first', 'eps_far', 'move'])
export const QUIET_YEARS = 2, ON_FILE_YEARS = 3
export const WEEK_DAYS = 7
/** The engine refreshes its daily bars once a week (Sundays): a move counts on a bar up to this old, once (bigEvents). */
export const MOVE_FRESH_DAYS = 14
/** A surprise ratio is clamped to ±this for the company's usual: a near-zero estimate makes 1.76 on −0.0006 a 17,606% beat. */
export const SURPRISE_CLAMP = 1
/** A week's flags are read only once this share of the universe has been looked at this week. */
export const MIN_FRESH = 0.95
/** The big events, strongest first (the order a cap keeps them in). */
export const BIG_KINDS = Object.freeze(['bankruptcy', 'default', 'restatement', 'auditor_resigned', 'takeover', 'guidance_cut', 'merger', 'move'])
const SIGNAL_NAMES = Object.freeze({ eps_miss: 'earnings misses', eps_beat: 'earnings beats', ...Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [k, `8-K ${k} (${v})`])) })
export const signalName = (s) => SIGNAL_NAMES[s] ?? s

const _deps = {
    db: () => situationDb(), engineDb: () => getEngineDb(), now: () => new Date(),
    k8: (symbol, since) => get8kFilings(symbol, { since }),
    text: (url) => filingText(url),
    themes: async () => (await import('../house/themes.js')).listThemes({ status: 'live' }),
}
export function _setDeps(d) { Object.assign(_deps, d) }

const DAY = 86400000
const iso = (ms) => new Date(ms).toISOString().slice(0, 10)
const back = (asOf, days) => iso(Date.parse(`${asOf}T00:00:00Z`) - days * DAY)
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1)) }

/** The `q` quantile of `xs` (linear between ranks). Pure. */
export function quantile(xs, q) {
    const v = [...xs].sort((a, b) => a - b)
    if (!v.length) return null
    const r = q * (v.length - 1), lo = Math.floor(r), hi = Math.min(lo + 1, v.length - 1)
    return v[lo] + (v[hi] - v[lo]) * (r - lo)
}

// ─── flagged from below ───
/**
 * One company's dated signals → `{ [signal]: { since, days } }`: `since` the first day it is on file for that signal (its
 * first kept 8-K; its oldest dated report), `days` the days it showed it. Earnings held without dates (a document from
 * before the dates were kept) give none. Pure.
 */
export function signalDays(doc) {
    const out = {}
    const k8 = doc.k8 ?? []
    if (k8.length) for (const s of BELOW_ITEMS) out[s] = { since: k8[0].day, days: k8.filter(f => f.items.includes(s)).map(f => f.day) }
    const past = doc.eps?.history ?? []
    if (doc.eps?.last && past.every(h => h && typeof h === 'object')) {
        const all = [{ date: String(doc.eps.last.date).slice(0, 10), surprise: doc.eps.last.surprise }, ...past]
        const since = all.map(h => h.date).sort()[0]
        out.eps_miss = { since, days: all.filter(h => h.surprise < 0).map(h => h.date) }
        out.eps_beat = { since, days: all.filter(h => h.surprise > 0).map(h => h.date) }
    }
    return out
}

/**
 * The share of `cos` (each `signalDays`' entry for one signal, with its symbol) showing it in the WINDOW_DAYS ending `end`,
 * among those on file since the window's start → `{ share, showing: [symbol], on_file }` or null under MIN_SHOWING on
 * file. Pure.
 */
export function windowShare(cos, end) {
    const start = back(end, WINDOW_DAYS)
    const on = cos.filter(c => c.since <= start)
    if (on.length < MIN_SHOWING) return null
    const showing = on.filter(c => c.days.some(d => d > start && d <= end)).map(c => c.symbol)
    return { share: showing.length / on.length, showing, on_file: on.length }
}

/**
 * Every basket's signals FAR FROM USUAL this quarter (§8.5 3) → `[{ basket, signals: [{ signal, share, p95, past,
 * showing, on_file }], score }]`, the strongest first. Far: this quarter's share above the TOP quantile of the basket's own
 * past quarters (windows stepping STEP_DAYS back, never overlapping this one, inside the HISTORY_YEARS kept; at least
 * MIN_PAST of them), with MIN_SHOWING companies showing it. `docs` the look's documents (illiquid ones already out). The
 * score: the signals' summed excess over their line, in shares of the basket. Pure.
 */
export function fromBelow(docs, asOf) {
    const byBasket = new Map()
    for (const d of docs) byBasket.set(d.basket, [...(byBasket.get(d.basket) ?? []), { symbol: d.symbol, sig: signalDays(d) }])
    const oldest = back(asOf, HISTORY_YEARS * 365)
    const out = []
    for (const [basket, members] of byBasket) {
        const signals = []
        for (const signal of BELOW_SIGNALS) {
            const cos = members.filter(m => m.sig[signal]).map(m => ({ symbol: m.symbol, ...m.sig[signal] }))
            const now = windowShare(cos, asOf)
            if (!now || now.showing.length < MIN_SHOWING) continue
            const past = []
            for (let k = WINDOW_DAYS; back(asOf, k + WINDOW_DAYS) >= oldest; k += STEP_DAYS) {
                const w = windowShare(cos, back(asOf, k))
                if (w) past.push(w.share)
            }
            if (past.length < MIN_PAST) continue
            const p95 = quantile(past, TOP)
            if (now.showing.length > p95 * now.on_file + OVER_LINE) signals.push({ signal, share: now.share, p95, past: past.length, showing: now.showing, on_file: now.on_file })
        }
        if (signals.length) out.push({ basket, signals, score: signals.reduce((s, x) => s + (x.share - x.p95), 0) })
    }
    return out.sort((a, b) => b.signals.length - a.signals.length || b.score - a.score)
}

// ─── big events and surprises, one company ───
/** A 4.01's text says the auditor RESIGNED (or declined to stand again), not that it was dismissed. Pure. */
export function readsAsResignation(text) {
    return /\bresign(?:ed|s|ation)?\b|\bdeclin(?:ed|es|ing) to stand for re-?(?:election|appointment)\b/i.test(String(text ?? ''))
}

/**
 * A 1.01 that ENTERS a merger agreement → `'target'` (the company is the one bought: a merger sub merges into it) or
 * `'party'` (it buys, or merges as an equal); null for any other agreement — a credit line or an indenture that only
 * mentions a merger, or one done before (dev, 2026-11-27: DoorDash, Surgery Partners, Dream Finders). Pure.
 */
export function mergerSide(text) {
    const t = String(text ?? '')
    if (!/(?:entered into|entry into|enter into)(?: that certain| an?| the)? (?:definitive )?(?:Agreement and Plan of (?:Merger|Reorganization)|merger agreement|Business Combination Agreement|Arrangement Agreement)/i.test(t)) return null
    return /merge[sd]? with and into the Company\b|with the Company (?:surviving|continuing)/i.test(t) ? 'target' : 'party'
}

/**
 * One company's BIG-event candidates this week → `[{ kind, day, why, read? }]`: `read` an 8-K (4.01, 1.01) whose text
 * decides it (resolved by `bigEvents`). A move needs a price bar inside the week. Pure.
 */
export function bigCandidates(doc, asOf) {
    const week = back(asOf, WEEK_DAYS), out = []
    for (const f of (doc.k8 ?? []).filter(f => f.day > week && f.day <= asOf)) {
        if (f.items.includes('1.03')) out.push({ kind: 'bankruptcy', day: f.day, why: 'filed 8-K 1.03 (bankruptcy or receivership)' })
        if (f.items.includes('2.04')) out.push({ kind: 'default', day: f.day, why: 'filed 8-K 2.04 (an obligation accelerated: a default triggered)' })
        if (f.items.includes('4.02')) out.push({ kind: 'restatement', day: f.day, why: 'filed 8-K 4.02 (past statements no longer to be relied on)' })
        if (f.items.includes('4.01')) out.push({ kind: 'auditor_resigned', day: f.day, why: 'filed 8-K 4.01: its auditor resigned', read: '4.01' })
        if (f.items.includes('1.01')) out.push({ kind: 'merger', day: f.day, why: 'filed 8-K 1.01: a merger agreement', read: '1.01' })
    }
    if (doc.guidance?.direction === 'cut' && doc.guidance.release > week && doc.guidance.release <= asOf) out.push({ kind: 'guidance_cut', day: doc.guidance.release, why: 'cut its guidance in the earnings release' })
    const p = doc.price
    if (freshMove(p, asOf) && Math.abs(p.z) >= BIG_Z) out.push(moveEvent(p))
    return out
}

/** A price reading with a z on a bar up to MOVE_FRESH_DAYS old. Pure. */
const freshMove = (p, asOf) => p?.z != null && p.on > back(asOf, MOVE_FRESH_DAYS)
const moveEvent = (p) => ({ kind: 'move', day: p.on, z: p.z, why: `5 days ${p.rel5 >= 0 ? 'up' : 'down'} ${Math.abs(p.rel5 * 100).toFixed(1)}% against its industry, ${Math.abs(p.z).toFixed(1)}σ of its own weeks` })

/**
 * One company's SURPRISES this week (unusual for it, §8.5 5) → `[{ kind, day, why }]`. An 8-K item never filed in the 5
 * years before (the company on file ON_FILE_YEARS or more; results and the big-event items are not counted here); insider
 * buying after QUIET_YEARS of none; an earnings surprise beyond SURPRISE_Z of its own past MIN_EPS_PAST or more. Pure.
 */
export function surprises(doc, asOf) {
    const week = back(asOf, WEEK_DAYS), out = []
    const k8 = doc.k8 ?? []
    if (k8.length && k8[0].day <= back(asOf, ON_FILE_YEARS * 365)) {
        const before = new Set(k8.filter(f => f.day <= week).flatMap(f => f.items))
        const firsts = new Map()
        for (const f of k8.filter(f => f.day > week && f.day <= asOf)) for (const c of f.items) if (!before.has(c) && !['2.02', '1.03', '2.04', '4.02'].includes(c) && !firsts.has(c)) firsts.set(c, f.day)
        for (const [c, day] of firsts) out.push({ kind: 'first_item', item: c, day, why: `its first 8-K ${c} (${ITEMS[c]}) in ${HISTORY_YEARS} years` })
    }
    // Quiet means quiet while LISTED: 8-Ks on file QUIET_YEARS back (dev, 2026-11-27: Webull, listed 2025, "first since
    // 2003" — an older company's buys under the same ticker; Kodiak, a new listing, "none before").
    const ins = doc.insider, listed = k8.length && k8[0].day <= back(asOf, QUIET_YEARS * 365)
    if (listed && ins?.buys_week > 0 && ins.last_before !== undefined && (!ins.last_before || ins.last_before < back(asOf, QUIET_YEARS * 365))) {
        out.push({ kind: 'insider_first', day: ins.last_buy, why: `insiders bought this week (${ins.buys_week} buy${ins.buys_week > 1 ? 's' : ''}), ${ins.last_before ? `the first since ${ins.last_before}` : 'none on file before'}` })
    }
    const clamp = (x) => Math.max(-SURPRISE_CLAMP, Math.min(SURPRISE_CLAMP, x))
    const e = doc.eps, past = (e?.history ?? []).filter(h => h && typeof h === 'object').map(h => clamp(h.surprise))
    if (e?.last && String(e.last.date).slice(0, 10) > week && past.length >= MIN_EPS_PAST) {
        const now = clamp(e.last.surprise), s = sd(past), z = s > 0 ? (now - mean(past)) / s : null
        const size = Math.abs(e.last.surprise) > SURPRISE_CLAMP ? `more than ${SURPRISE_CLAMP * 100}%` : `${Math.abs(e.last.surprise * 100).toFixed(0)}%`
        if (z != null && Math.abs(z) >= SURPRISE_Z) out.push({ kind: 'eps_far', day: String(e.last.date).slice(0, 10), z, why: `earnings ${e.last.surprise >= 0 ? 'beat' : 'missed'} by ${size}, ${Math.abs(z).toFixed(1)}σ from its own usual surprise` })
    }
    // A move from MOVE_Z to BIG_Z: unusual for it, not big — the triage reads it (from BIG_Z it is a big event).
    if (freshMove(doc.price, asOf) && Math.abs(doc.price.z) >= MOVE_Z && Math.abs(doc.price.z) < BIG_Z) out.push(moveEvent(doc.price))
    return out
}

/** The surprises in the triage's order: SURPRISE_KINDS, then the largest z. Pure. */
export function rankSurprises(list) {
    return [...list].sort((a, b) => SURPRISE_KINDS.indexOf(a.kind) - SURPRISE_KINDS.indexOf(b.kind) || Math.abs(b.z ?? 0) - Math.abs(a.z ?? 0))
}

/** The keys of a week's events, the riding-along ones too (`symbol|kind|day`). Pure. */
export const eventKeys = (events) => new Set((events ?? []).flatMap(e => [e, ...(e.also ?? [])].map(x => `${e.symbol}|${x.kind}|${x.day}`)))

/** The 8-K of `day` carrying `item`: its text, read once (EDGAR). Null when not found. The triage reads it too. */
export async function readFiling(symbol, day, item) {
    const f = ((await _deps.k8(symbol, day))?.filings ?? []).find(x => x.day === day && String(x.items ?? '').split(',').map(s => s.trim()).includes(item) && x.url)
    return f ? { url: f.url, text: await _deps.text(f.url) } : null
}

/**
 * The big events of `docs` this week → `[{ symbol, name, basket, kind, day, why, url? }]` strongest first (BIG_KINDS, then
 * the largest move), and the filings that could not be read (`unread`, a gap: the event is left out, never guessed). An
 * event already in last week's flags (`before`: their big events) is not flagged again — a move on bars the engine has
 * not refreshed since.
 */
export async function bigEvents(docs, asOf, before = []) {
    const out = [], unread = []
    const seen = eventKeys(before)
    for (const d of docs) {
        for (const c of bigCandidates(d, asOf)) {
            const { read, ...ev } = c
            if (read) {
                let got = null
                try { got = await readFiling(d.symbol, c.day, read) } catch (err) { unread.push(`${d.symbol} ${read} ${c.day}: ${err.message}`); continue }
                if (!got) { unread.push(`${d.symbol} ${read} ${c.day}: the filing was not found`); continue }
                if (read === '4.01' && !readsAsResignation(got.text)) continue
                if (read === '1.01') {
                    const side = mergerSide(got.text)
                    if (!side) continue
                    if (side === 'target') Object.assign(ev, { kind: 'takeover', why: 'filed 8-K 1.01: it agreed to be bought (a merger agreement)' })
                }
                ev.url = got.url
            }
            const key = `${d.symbol}|${ev.kind}|${ev.day}`
            if (!seen.has(key)) out.push({ symbol: d.symbol, name: d.name, basket: d.basket, ...ev })
        }
    }
    out.sort((a, b) => BIG_KINDS.indexOf(a.kind) - BIG_KINDS.indexOf(b.kind) || Math.abs(b.z ?? 0) - Math.abs(a.z ?? 0))
    // One event a company, its strongest; the rest ride along (`also`): a takeover and its jump are one story.
    const byCo = new Map()
    for (const e of out) {
        const first = byCo.get(e.symbol)
        if (first) first.also = [...(first.also ?? []), { kind: e.kind, day: e.day, why: e.why }]
        else byCo.set(e.symbol, e)
    }
    return { events: [...byCo.values()], unread }
}

// ─── a theme heating up (layers §8.7 3; Roy, 2026-11-28) ───
/**
 * The live THEMES whose members show a signal far from the theme's own usual: the from-below rule (fromBelow) with the
 * theme's members as the basket — each member's own five years of filings and reports, so the theme's history is there
 * from the first week. A member in two themes counts in both. `themes` [{ code, name, members: [{ symbol }] }]. → the
 * fromBelow rows, `basket` = `theme:<code>`, with `name`. Pure.
 */
export function themeHeat(docs, themes, asOf) {
    const bySymbol = new Map(docs.map(d => [d.symbol, d]))
    const members = themes.flatMap(t => (t.members ?? []).map(m => bySymbol.get(m.symbol)).filter(Boolean).map(d => ({ ...d, basket: `theme:${t.code}` })))
    const names = new Map(themes.map(t => [`theme:${t.code}`, t.name]))
    return fromBelow(members, asOf).map(h => ({ ...h, code: h.basket.slice(6), name: names.get(h.basket) ?? h.basket }))
}

// ─── the week ───
/**
 * The week's flags, from the look's documents, stored under the week (re-running in the same week replaces them). Waits
 * (`{ ok: false, waiting }`) while under MIN_FRESH of the universe has been looked at this week. Companies outside the
 * universe now (left it since their look) and illiquid ones are not read.
 */
export async function flagWeek({ asOf = null } = {}) {
    const today = asOf ?? iso(_deps.now().getTime())
    const week = weekStart(today)
    const db = await _deps.db(), edb = await _deps.engineDb()
    const universe = new Set((await readUniverse(edb)).map(c => c.symbol))
    const all = await db.collection(LOOK).find({ symbol: { $in: [...universe] } }, { projection: { _id: 0 } }).toArray()
    const fresh = all.filter(d => d.looked_on >= week && d.looked_on <= today)
    const freshShare = universe.size ? fresh.length / universe.size : 0
    if (freshShare < MIN_FRESH) return { ok: false, waiting: `${fresh.length} of ${universe.size} companies looked at this week (needs ${Math.round(MIN_FRESH * 100)}%)` }
    const docs = fresh.filter(d => !d.illiquid)
    const below = fromBelow(docs, today)
    const last = await db.collection(FLAGS).findOne({ _id: weekStart(back(week, 7)) }).catch(() => null)
    const big = await bigEvents(docs, today, last?.big ?? [])
    const bigSyms = new Set(big.events.map(e => e.symbol))
    // Not again what last week's flags held (a move on bars not refreshed since), big or surprising.
    const before = new Set([...eventKeys(last?.big), ...eventKeys(last?.surprising)])
    const surprising = rankSurprises(docs.filter(d => !bigSyms.has(d.symbol)).flatMap(d => surprises(d, today).map(s => ({ symbol: d.symbol, name: d.name, basket: d.basket, ...s })))
        .filter(s => !before.has(`${s.symbol}|${s.kind}|${s.day}`)))
    // A theme heating up: its members against the theme's own usual (themeHeat).
    const heat = themeHeat(docs, await _deps.themes().catch(() => []), today)
    const doc = { _id: week, week, as_of: today, made_at: _deps.now(), looked: fresh.length, universe: universe.size, read: docs.length, from_below: below, heat, big: big.events, surprising, gaps: big.unread }
    await db.collection(FLAGS).replaceOne({ _id: week }, doc, { upsert: true })
    logger.info(LOG, 'the week flagged', { week, from_below: below.length, heat: heat.length, big: big.events.length, surprising: surprising.length, gaps: big.unread.length })
    return { ok: true, ...doc }
}

/** A week's flags (the latest when `week` is not given), or null. */
export async function readFlags(week = null) {
    const db = await _deps.db()
    return week ? db.collection(FLAGS).findOne({ _id: week }) : db.collection(FLAGS).find({}).sort({ _id: -1 }).limit(1).next()
}
