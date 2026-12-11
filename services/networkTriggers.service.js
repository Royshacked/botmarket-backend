// THE NETWORK'S CALLS ON WHAT A BOOK HOLDS — Themis's new triggers (atlas-on-network.md §9 M1–M4, P4; §10 step 9;
// Roy 2026-12-02: Atlas tags each preference with a code, unlabelled holdings count as tactical, the core's yearly review
// every January).
//
// A SNAPSHOT of the calls the book cares about — its sleeves (industries and themes), its names, the market (SPY / QQQ /
// IWM), the crisis / upside flags on the market or a held sector, the user's tagged preferences — is kept on the review's
// fingerprint (`lastFingerprint.network`). The next reads diff against it: a trigger stands from the change until the
// review closes and the snapshot is taken again (M2's ratchet — once per CHANGE, never daily while it holds).
//
// | Change                                  | Tactical part                         | Core                              |
// |-----------------------------------------|---------------------------------------|-----------------------------------|
// | a held sleeve called to LOSE            | doorbell: recommend exiting the sleeve | doorbell: an underweight, no sale |
// | a held sleeve no longer called to win   | note: no new money                    | —                                 |
// | a held company called to LOSE           | doorbell: recommend the exit           | note: flagged for the review      |
// | a name the network no longer calls (it  | note: next review                     | —                                 |
// |   leaves the window's list)             |                                       |                                   |
// | a crisis / upside flag, market or held  | doorbell                              | doorbell                          |
// |   sector, on the book's window          |                                       |                                   |
// | the network's SPY / QQQ / IWM call moved| doorbell (the regime read changed)    | same                              |
// | the network turns against a preference  | doorbell, once per change             | same                              |
//
// A NOTE (`severity: 'note'`) is said in the review and never rings the doorbell. Every label is stable for its
// condition (the doorbell's ratchet dedups on it); the figure of the day rides in `detail`. Pure.

import { MARKET } from './situation/market.js'
import { sectorCode } from './situation/entities.js'

export const MARKET_CODES = Object.freeze(MARKET.map(m => m.code))
export const DAY_MS = 24 * 60 * 60 * 1000

const pct = (p) => `${Math.round(Number(p) * 100)}%`
const callOf = (w) => (w?.call === 'win' || w?.call === 'lose' ? w.call : null)
const up = (s) => String(s ?? '').toUpperCase().trim()
/** A holding's part: unlabelled (a book from before the split, an adopted one) counts as TACTICAL — Roy 2026-12-02. */
export const partOf = (h) => (h?.book?.part === 'core' ? 'core' : 'tactical')
/** A GICS sub-industry code's sector (its first two digits) → the network's sector row code (`S_45`), or null. */
export const sectorRow = (code) => (/^\d{2}/.test(String(code ?? '')) ? sectorCode(code) : null)
const listName = (window) => (window === 'near' ? 'Swing' : 'Long term')

/**
 * The snapshot the next reads diff against. `holdings` = the live holdings `{ asset, book }`; `views` = networkViews of
 * their symbols; `baskets` = `{ code: { name, near, far } }` for every held sleeve and tagged preference; `market` = the
 * market rows `[{ code, name, near, far }]`; `flags` = the network's flags; `sectors` = the held sector rows (`S_45`);
 * `preferences` = the mandate's `{ want, avoid }`. → `{ window, as_of, sleeves, names, market, flags, prefs }`. Pure.
 */
export function networkSnapshot({ window = 'far', as_of = null, holdings = [], views = {}, baskets = {}, market = [], flags = [], sectors = [], preferences = null, lead = () => null } = {}) {
    const w = window === 'near' ? 'near' : 'far'
    const sleeves = {}, names = {}, prefs = {}
    for (const h of holdings) {
        const code = h?.book?.sleeve
        if (code && baskets[code]) sleeves[code] = { name: baskets[code].name ?? code, call: callOf(baskets[code][w]) }
        const sym = up(h?.asset)
        const v = views[sym]
        if (!sym || !v) continue
        // The call that speaks for the name (networkView.leadCall, passed in — one rule for every reader).
        const c = lead(v, w)
        names[sym] = { own: callOf(v.company?.[w]), lead: callOf(c), leadOn: c ? `its ${c.on} ${c.name}` : null }
    }
    const mk = {}
    for (const r of market ?? []) if (MARKET_CODES.includes(r.code)) mk[r.code] = { name: r.name ?? r.code, call: callOf(r[w]) }
    const held = new Set(sectors ?? [])
    const fl = (flags ?? []).filter(f => (f.kind === 'crisis' || f.kind === 'upside') && f.window === w
        && (f.level === 'market' || (f.level === 'sector' && held.has(f.code))))
        .map(f => ({ key: `${f.kind}|${f.code}`, kind: f.kind, code: f.code, name: f.name ?? f.code, p: f.p ?? null }))
    for (const [side, list] of [['want', preferences?.want], ['avoid', preferences?.avoid]]) {
        for (const p of Array.isArray(list) ? list : []) {
            if (!p?.code || !baskets[p.code]) continue
            prefs[`${side}|${p.code}`] = { side, code: p.code, what: p.what ?? baskets[p.code].name ?? p.code, call: callOf(baskets[p.code][w]) }
        }
    }
    return { window: w, as_of, sleeves, names, market: mk, flags: fl, prefs }
}

/**
 * What turned since the snapshot `then`, for the holdings now → the triggers (§9's table). Nothing without a `then` on
 * the same window (the first read is the baseline). A key absent from `then` (a sleeve or a name bought since) has no
 * baseline and says nothing — the build saw it. Pure.
 */
export function networkTriggers(then, now, holdings = []) {
    if (!then || !now || then.window !== now.window) return []
    const out = []
    const list = listName(now.window)
    // A sleeve's part: tactical when any holding in it is (unlabelled counts as tactical).
    const sleevePart = {}, namePart = {}, sleeveNames = {}
    for (const h of holdings) {
        const part = partOf(h), sym = up(h?.asset), code = h?.book?.sleeve
        if (sym) namePart[sym] = namePart[sym] === 'tactical' ? 'tactical' : part
        if (code) {
            sleevePart[code] = sleevePart[code] === 'tactical' ? 'tactical' : part
            ;(sleeveNames[code] ??= []).push(sym)
        }
    }
    for (const [code, s] of Object.entries(now.sleeves ?? {})) {
        const was = then.sleeves?.[code]
        if (!was) continue
        const part = sleevePart[code] ?? 'tactical', who = (sleeveNames[code] ?? []).join(', ')
        // The holdings ride in `detail`: a tranche or a sale in the sleeve must not change the label (the ratchet's key).
        if (s.call === 'lose' && was.call !== 'lose') {
            out.push(part === 'tactical'
                ? { kind: 'network', severity: 'high', label: `the network now calls ${s.name} to lose — recommend exiting the sleeve`, detail: who }
                : { kind: 'network', severity: 'medium', label: `the network now calls ${s.name} to lose — recommend an underweight in the core, not a sale`, detail: who })
        } else if (was.call === 'win' && s.call !== 'win' && s.call !== 'lose' && part === 'tactical') {
            out.push({ kind: 'network', severity: 'note', label: `the network no longer calls ${s.name} to win — no new money into it`, detail: who })
        }
    }
    for (const [sym, n] of Object.entries(now.names ?? {})) {
        const was = then.names?.[sym]
        if (!was) continue
        const part = namePart[sym] ?? 'tactical'
        if (n.own === 'lose' && was.own !== 'lose') {
            out.push(part === 'tactical'
                ? { kind: 'network', severity: 'high', label: `the network now calls ${sym} itself to lose — recommend the exit` }
                : { kind: 'network', severity: 'note', label: `the network now calls ${sym} itself to lose — a core holding: weigh it at the review` })
        } else if (n.lead === 'lose' && was.lead !== 'lose') {
            // Its own call is not lose, but the call that speaks for it is (its industry, or a theme of it).
            out.push(part === 'tactical'
                ? { kind: 'network', severity: 'medium', label: `the network now calls ${sym}'s ${n.leadOn ?? 'industry'} to lose — recommend the exit` }
                : { kind: 'network', severity: 'note', label: `the network now calls ${sym}'s ${n.leadOn ?? 'industry'} to lose — a core holding: weigh it at the review` })
        } else if (was.lead === 'win' && n.lead !== 'win' && n.lead !== 'lose' && part === 'tactical') {
            out.push({ kind: 'network', severity: 'note', label: `${sym} left the ${list} list — the network no longer calls it` })
        }
    }
    // M4: the regime read changed — the network's call on the market moved. It drives the tactical equity share.
    for (const [code, m] of Object.entries(now.market ?? {})) {
        const was = then.market?.[code]
        if (!was || was.call === m.call) continue
        out.push({ kind: 'regime', severity: 'medium', label: `the network's call on ${m.name} moved: ${was.call ?? 'no call'} → ${m.call ?? 'no call'} — re-read the tactical part's equity share` })
    }
    const had = new Set((then.flags ?? []).map(f => f.key))
    for (const f of now.flags ?? []) {
        if (had.has(f.key)) continue
        out.push(f.kind === 'crisis'
            ? { kind: 'flag', severity: 'high', label: `CRISIS POSSIBLE on ${f.name} — state it, recommend one action with its cost; the user confirms (the next tranche pauses)`, detail: f.p != null ? `chance of a large fall ${pct(f.p)}` : null }
            : { kind: 'flag', severity: 'medium', label: `UPSIDE BUILDING on ${f.name} — state it, recommend one action; the user confirms`, detail: f.p != null ? `chance of a large rise ${pct(f.p)}` : null })
    }
    // P4: the network turns against a preference — for a want, a call to lose; for an avoid, a call to win.
    for (const [key, p] of Object.entries(now.prefs ?? {})) {
        const against = p.side === 'want' ? 'lose' : 'win'
        const was = then.prefs?.[key]
        if (!was || p.call !== against || was.call === against) continue
        out.push({ kind: 'preference', severity: 'medium', label: `the network now calls ${p.what} to ${against} — against the user's wish to ${p.side === 'want' ? 'hold it' : 'keep it out'}: raise it once with a recommendation; never trim it on your own` })
    }
    return out
}

/**
 * The baseline grown by what the book holds NOW and the baseline does not know (a later tranche, an add that filled after
 * the review closed, a new sleeve, a preference tagged since) — they join at today's call and ring from their next
 * change, instead of staying unwatched until the next review. Flags and the market are never absorbed (a new flag is
 * news). → the grown snapshot, or null when nothing is new. Pure.
 */
export function absorbNew(then, now) {
    if (!then || !now || then.window !== now.window) return null
    let grew = false
    const grow = (a = {}, b = {}) => {
        const out = { ...a }
        for (const [k, v] of Object.entries(b ?? {})) if (!(k in out)) { out[k] = v; grew = true }
        return out
    }
    const next = { ...then, sleeves: grow(then.sleeves, now.sleeves), names: grow(then.names, now.names), prefs: grow(then.prefs, now.prefs) }
    return grew ? next : null
}

/**
 * M3: the CORE's yearly review — every January (Roy 2026-12-02). Due from 1 January of the year when the book has a core
 * part, went in before that day, and its core was not reviewed since. Stays due until a review closes. → the trigger or
 * null. Pure.
 */
export function coreYearly({ hasCore = false, startedAt = null, coreReviewedAt = null, now = Date.now() } = {}) {
    if (!hasCore) return null
    const year = new Date(now).getUTCFullYear()
    const jan1 = Date.UTC(year, 0, 1)
    if (!(Number(startedAt) > 0) || startedAt >= jan1) return null
    if (Number(coreReviewedAt) >= jan1) return null
    return { kind: 'core_yearly', severity: 'medium', label: `the core's yearly review is due (${year}) — re-read the long-run returns, reset the core's weights and band, re-read the tactical budget` }
}

/** Whether a completed review now clears the core's yearly review (the same dates, without the holdings). Pure. */
export const coreYearlyDue = ({ startedAt = null, coreReviewedAt = null, now = Date.now() } = {}) => coreYearly({ hasCore: true, startedAt, coreReviewedAt, now }) != null

/** Only these ring the doorbell; a note is said at the review. Pure. */
export const ringing = (triggers) => (triggers ?? []).filter(t => t?.severity !== 'note')
