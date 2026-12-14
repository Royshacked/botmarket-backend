// THE STATE DIFF (docs/design/prometheus-company-layer.md §7.1; build step 7). Code. The company's state NOW against the
// state his live trade was made on (the trade's `input`, state.snapshotOf), sorted into three:
//
//   light     odds moved on a path ALREADY in his scenarios — the light update reprices (pricing.lightUpdate)
//   material  a path new or gone, a path's effect turned, a big odds move off his scenarios, a calendar event added,
//             moved or cancelled, that could move a horizon's target by ≥ ¼ of its σ or that his scenarios name — only he
//             can price it: a FULL RE-MODEL (paths_changed / calendar_changed)
//   minor     anything smaller — listed, and read at his next run ("what changed")
//
// A path's weight on the price = its effect's size as a rough move (BUCKET_PCT, %) × its chance. The thresholds are the
// design's first guess, logged with every revision and reviewed with the first month's runs (§7.1).

import { horizonSigma, monthsTo } from './pricing.js'

/** A path's effect size (±1 small, ±2 medium, ±3 large — state.snapshotOf) as a rough move on the price, %. */
export const BUCKET_PCT = Object.freeze({ 1: 3, 2: 8, 3: 15 })
/** Material: a weight of at least this share of a horizon's σ (§7.1: ¼). */
export const MATERIAL_SIGMA = 0.25
/** An odds move worth listing at all (5 points). */
export const ODDS_SHOWN = 0.05
/** A calendar event MOVED by fewer days than this is not a move. */
export const MOVE_DAYS = 3
const DAY_MS = 86_400_000

const keyOf = (p) => `${p.node_id}|${p.option}`
const calKey = (e) => (e.node_id ? `q|${e.node_id}` : `${e.kind}|${e.kind === 'earnings' ? '' : e.what ?? ''}`)
const weightOf = (p) => (BUCKET_PCT[Math.abs(p?.effect ?? 0)] ?? 0) * (p?.p ?? 0)
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
const pct = (p) => `${Math.round((p ?? 0) * 100)}%`

/** The paths and the questions his trade rests on → `{ paths: Set(node|option), nodes: Set(node_id) }`. Pure. */
export function restsOn(trade) {
    const paths = new Set(), nodes = new Set()
    for (const h of trade?.horizons ?? []) for (const s of h.scenarios ?? []) for (const a of s.answers ?? []) { paths.add(keyOf(a)); nodes.add(a.node_id) }
    // Priced on the worlds: the answers his effects name are his paths.
    for (const h of trade?.horizons ?? []) for (const e of h.effects ?? []) { paths.add(keyOf(e)); nodes.add(e.node_id) }
    for (const q of trade?.questions ?? []) nodes.add(q)
    return { paths, nodes }
}

/**
 * The material bar for a weight, in %: ¼ of the σ over the NEAREST open horizon (the strictest), from `sigma` (the state's)
 * and `today`; with no σ, a flat 2%. Pure.
 */
export function materialBar(trade, sigma, today) {
    const open = (trade?.horizons ?? []).filter(h => h.ends_on > today)
    const m = open.length ? monthsTo(today, open[0].ends_on) : 1
    const s = horizonSigma(sigma, m)
    return s ? MATERIAL_SIGMA * s * 100 : 2
}

/**
 * THE DIFF → `{ light, material: [change], minor: [change], bar }`. A change: `{ kind, what, node_id?, option?, from?, to?,
 * date? }` — kinds: path_new · path_gone · path_odds · path_turned · cal_added · cal_moved · cal_cancelled · cal_due.
 * `was` the trade's input, `now` the state's (state.snapshotOf), `trade` the live trade, `labels` node_id → question
 * text (for the words). Pure.
 */
export function diffState(was, now, trade, { today, sigma = null, labels = new Map() } = {}) {
    const bar = materialBar(trade, sigma ?? now?.sigma ?? was?.sigma, today)
    const mine = restsOn(trade)
    const material = [], minor = []
    let light = false
    const said = (id) => labels.get(id) ?? id
    const before = new Map((was?.paths ?? []).map(p => [keyOf(p), p]))
    const after = new Map((now?.paths ?? []).map(p => [keyOf(p), p]))
    for (const [k, p] of after) {
        const b = before.get(k)
        const where = { node_id: p.node_id, option: p.option }
        if (!b) {
            const c = { kind: 'path_new', ...where, what: `a new path reaches it: "${said(p.node_id)}" → ${p.option} (${pct(p.p)}, ${p.effect > 0 ? 'up' : 'down'})`, weight: weightOf(p) }
            ;(c.weight >= bar ? material : minor).push(c)
            continue
        }
        if (Math.sign(b.effect ?? 0) !== Math.sign(p.effect ?? 0) || Math.abs(b.effect ?? 0) !== Math.abs(p.effect ?? 0)) {
            const c = { kind: 'path_turned', ...where, what: `"${said(p.node_id)}" → ${p.option}: its effect on the company is now ${p.effect > 0 ? 'up' : 'down'} ${['', 'small', 'medium', 'large'][Math.abs(p.effect)] ?? ''} (was ${b.effect > 0 ? 'up' : 'down'})`, weight: Math.max(weightOf(p), weightOf(b)) }
            ;(mine.paths.has(k) || c.weight >= bar ? material : minor).push(c)
            continue
        }
        const dp = (p.p ?? 0) - (b.p ?? 0)
        if (Math.abs(dp) < 1e-4) continue
        if (mine.paths.has(k)) { light = true; if (Math.abs(dp) >= ODDS_SHOWN) minor.push({ kind: 'path_odds', ...where, from: b.p, to: p.p, what: `"${said(p.node_id)}" → ${p.option}: ${pct(b.p)} → ${pct(p.p)} (in your scenarios: repriced)` }); continue }
        if (Math.abs(dp) < ODDS_SHOWN) continue
        const c = { kind: 'path_odds', ...where, from: b.p, to: p.p, what: `"${said(p.node_id)}" → ${p.option}: ${pct(b.p)} → ${pct(p.p)}`, weight: (BUCKET_PCT[Math.abs(p.effect)] ?? 0) * Math.abs(dp) }
        ;(c.weight >= bar ? material : minor).push(c)
    }
    for (const [k, b] of before) {
        if (after.has(k)) continue
        const c = { kind: 'path_gone', node_id: b.node_id, option: b.option, what: `a path is gone: "${said(b.node_id)}" → ${b.option} (was ${pct(b.p)})`, weight: weightOf(b) }
        ;(mine.paths.has(k) || c.weight >= bar ? material : minor).push(c)
    }
    // The calendar.
    const lastEnd = (trade?.horizons ?? []).map(h => h.ends_on).sort().at(-1) ?? null
    const cb = new Map((was?.calendar ?? []).map(e => [calKey(e), e]))
    const ca = new Map((now?.calendar ?? []).map(e => [calKey(e), e]))
    const named = (e) => (e.node_id && mine.nodes.has(e.node_id))
    const decisive = (e) => (trade?.horizons ?? []).some(h => Math.abs(days(e.date, h.ends_on)) <= MOVE_DAYS)
    const inReach = (e) => !lastEnd || e.date <= lastEnd
    for (const [k, e] of ca) {
        const b = cb.get(k)
        if (!b) {
            const c = { kind: 'cal_added', date: e.date, node_id: e.node_id ?? null, what: `dated: ${e.date} ${e.kind} — ${e.what ?? ''}` }
            ;((e.kind === 'earnings' && inReach(e)) || named(e) || decisive(e) ? material : minor).push(c)
        } else if (Math.abs(days(b.date, e.date)) >= MOVE_DAYS) {
            const c = { kind: 'cal_moved', date: e.date, from: b.date, node_id: e.node_id ?? null, what: `moved: ${e.kind} ${e.what ?? ''} from ${b.date} to ${e.date}` }
            ;((e.kind === 'earnings' && inReach(e)) || named(e) || decisive(e) || decisive(b) ? material : minor).push(c)
        }
    }
    for (const [k, b] of cb) {
        if (ca.has(k)) continue
        // An event whose day came is not cancelled — it came due (a resolution, a print: their own triggers read them).
        if (b.date <= today) { minor.push({ kind: 'cal_due', date: b.date, node_id: b.node_id ?? null, what: `came due: ${b.date} ${b.kind} — ${b.what ?? ''}` }); continue }
        const c = { kind: 'cal_cancelled', date: b.date, node_id: b.node_id ?? null, what: `off the calendar: ${b.date} ${b.kind} — ${b.what ?? ''}` }
        ;(named(b) || decisive(b) || (b.kind === 'earnings' && inReach(b)) ? material : minor).push(c)
    }
    return { light, material, minor, bar: Math.round(bar * 10) / 10 }
}

/** The diff in words — his "what changed" (run.openingText). Pure. */
export function diffText(d) {
    if (!d || (!d.material.length && !d.minor.length)) return null
    return [...(d.material.length ? ['Material (could move a target by ¼σ or more, or your scenarios name it):', ...d.material.map(c => `- ${c.what}`)] : []),
        ...(d.minor.length ? ['Smaller:', ...d.minor.map(c => `- ${c.what}`)] : [])].join('\n')
}
