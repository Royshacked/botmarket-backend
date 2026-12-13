// HIS QUESTIONS AND THE NETWORK (docs/design/proteus-setup-layer.md §9; Roy, 2026-12-13: "first Proteus input is trade
// and his output is the setup" — option (a)).
//
// His questions are THE SETUP'S, not the network's: they live in his setup doc, priced by him, resolved by code on the
// bars and graded by his grader (grading.js). The network never prices, maps or checks them, and they never move the
// house's questions (a price path is no driver of the business — and the new network links only to a question decided
// later). Each answer of his may hang off an answer of the house's (`of`: raises / lowers, small / medium / large) —
// ONE WAY, by the network's own link rule (network/score.js): a link's shift is its target's change when the source
// happens, the other way by as much as keeps the target's odds; so when the house's answer moves from p0 (when he wrote)
// to p1, his answer moves by shift × (p1 − p0) ÷ (1 − p0). His other answers make room in proportion.
//
//   housePicture(trade, nodes, { symbol, report })   → the house's questions on the name, named EV1… / H1… (pure)
//   houseText(picture)                                 → his first message's part (pure)
//   oddsNow(q, byId)                                   → his answers' odds now, through his ties (pure)
//   questionKey(symbol, q, qs)                         → his question's one key across his docs (pure)

import { companyCode } from '../network/company.js'

/** How far apart two calendars may put one report (the network's results day is FMP's, his report Finnhub's — they
 *  differ by a day or two on most names, 2026-12-13). */
export const REPORT_WINDOW_DAYS = 3
/** His tie's strength as the network's link shift (influence.js MIN_SHIFT is the smallest link: 0.1). */
export const OF_SHIFT = Object.freeze({ small: 0.1, medium: 0.2, large: 0.35 })

const r3 = (x) => Math.round(x * 1000) / 1000
const up = (s) => String(s ?? '').toUpperCase()

/**
 * THE HOUSE'S QUESTIONS ON THE NAME, as he is shown them, from the network's nodes on the company (network/company.js —
 * its own, the ones reaching it, those it hangs under): the EVENTS first — the next report (the company's own question
 * answered nearest its day, within REPORT_WINDOW_DAYS: the network asks every company one), then the company's known
 * events (the trade's `events`) — named EV1, EV2, …; then every other question answered on the report's day and every
 * question the trade rests on, named H1, H2, …. Each live one once, with its answers and their chance now. → `[{ handle, node_id, question, resolve_by, what, options: [{ key,
 * label, p }], event? }]`. Pure.
 */
export function housePicture(trade, nodes = [], { symbol, report = null } = {}) {
    const code = companyCode(symbol ?? trade?.symbol)
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const out = [], seen = new Set()
    const add = (n, what, event = null) => {
        if (!n || n.status !== 'live' || seen.has(n.node_id)) return
        seen.add(n.node_id)
        // An EVENT's question is named EV1, EV2, …; every other H1, H2, … (2026-12-08: one numbering for both, and he
        // named a plain question as the event he reacts to — 49 of 156 refused hand-ins).
        const handle = event ? `EV${out.filter(x => x.event).length + 1}` : `H${out.filter(x => !x.event).length + 1}`
        out.push({ handle, node_id: n.node_id, question: n.question, resolve_by: n.resolve_by ?? null, what,
            options: (n.options ?? []).map(o => ({ key: o.key, label: o.label, p: r3(o.p ?? 0) })), ...(event ? { event } : {}) })
    }
    if (report?.date) {
        // The report's question: the company's own answered nearest the report's day (two calendars, a day or two apart).
        const apart = (n) => Math.abs(Date.parse(`${n.resolve_by}T12:00:00Z`) - Date.parse(`${report.date}T12:00:00Z`)) / 86_400_000
        const own = nodes.filter(n => n.status === 'live' && n.entity === code && n.resolve_by && apart(n) <= REPORT_WINDOW_DAYS).sort((a, b) => apart(a) - apart(b))
        if (own.length) add(own[0], `the report (${report.date})`, { kind: 'report', what: 'the report', on: report.date, by: null })
        for (const n of nodes.filter(x => x.status === 'live' && x.resolve_by === report.date)) add(n, `answered on the report's day (${report.date})`)
    }
    for (const e of trade?.events ?? []) add(byId.get(e.question), `the event: ${e.what} — ${e.on ? `on ${e.on}` : `no day set, by ${e.by}`}`, { kind: e.kind, what: e.what, on: e.on ?? null, by: e.by ?? null })
    for (const id of trade?.questions ?? []) add(byId.get(id), 'the trade rests on it')
    return out
}

/** The house's questions in his first message. Pure. */
export function houseText(picture = []) {
    const L = ['THE HOUSE\'S QUESTIONS ON IT — what your questions hang off (`of`), by name. EV… are the EVENTS (a reaction names one in `event`; the report is EV1 when its question is known, or `report: true`); H… are questions, never an event:']
    if (!picture.length) L.push('- none live: your questions stand alone (no `of`).')
    for (const h of picture) L.push(`- ${h.handle} (${h.what}; decided by ${h.resolve_by ?? '—'}): "${h.question}" — ${h.options.map(o => `${o.key} ${Math.round(o.p * 100)}%`).join(' · ')}`)
    return L.join('\n')
}

/** The house answer's chance now: live — its chance; answered — 1 for the answer given, 0 for the others; else null. */
function chanceNow(node, key) {
    if (node?.status === 'live') return node.options?.find(o => o.key === key)?.p ?? null
    if (node?.status === 'resolved') return node.resolved?.option === key ? 1 : 0
    return null
}

/**
 * His answers' odds NOW through his ties (the top of this file) → `{ [answer]: p }`. `q` a doc question (its answers'
 * odds as he wrote them; each `of` with `p0`, the house answer's chance then); `byId` Map node id → the network's node as
 * it stands. A tie whose house question is gone, or that had no chance then, moves nothing. Pure.
 */
export function oddsNow(q, byId = new Map()) {
    const base = Object.fromEntries((q.answers ?? []).map(a => [a.id, a.odds]))
    const delta = {}
    for (const o of q.of ?? []) {
        const p0 = o.p0, p1 = chanceNow(byId.get(o.node_id), o.option), s = OF_SHIFT[o.strength]
        if (!Number.isFinite(p0) || !Number.isFinite(p1) || !s || p0 >= 1 || !(o.answer in base)) continue
        delta[o.answer] = (delta[o.answer] ?? 0) + (o.direction === 'lowers' ? -s : s) * (p1 - p0) / (1 - p0)
    }
    const moved = Object.keys(delta)
    if (!moved.length) return base
    const set = Object.fromEntries(moved.map(k => [k, Math.min(Math.max(base[k] + delta[k], 0), 1)]))
    let fixed = Object.values(set).reduce((a, x) => a + x, 0)
    if (fixed > 1) { for (const k of moved) set[k] /= fixed; fixed = 1 }
    const rest = Object.keys(base).filter(k => !(k in set)), restWas = rest.reduce((a, k) => a + base[k], 0)
    const out = {}
    for (const k of Object.keys(base)) out[k] = r3(k in set ? set[k] : restWas > 0 ? base[k] / restWas * (1 - fixed) : (1 - fixed) / rest.length)
    return out
}

/** A question's identity across his docs: the same kind and day (and, a `first`, the same levels) is one question. Pure. */
export function sameKey(q) {
    if (q.kind === 'reaction') return q.upon ? `reaction|upon:${q.upon}` : `reaction|${q.on}`
    if (q.kind === 'calm') return `calm|${q.by}`
    if (q.kind === 'runup') return `runup|${q.on}`
    const levels = (q.answers ?? []).filter(a => !a.none).map(a => `${a.chart}:${a.dir}:${a.level}`).sort().join(',')
    return `first|${q.by}|${levels}`
}

/** His question's one key in the question table, graded once — on the first doc that asked it. A follow-up's carries the
 *  key of the answer it hangs under (`qs`: the doc's questions). Pure. */
export function questionKey(symbol, q, qs = []) {
    const own = `proteus|${up(symbol)}|${sameKey(q)}`
    const parent = q.under ? qs.find(x => x.id === q.under.q) : null
    return parent && parent !== q ? `${own}|under:${questionKey(symbol, parent, qs.filter(x => x !== q))}.${q.under.option}` : own
}
