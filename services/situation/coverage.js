// THE COVERAGE CONTRACT (docs/design/situation-network-coverage.md §2, Roy 2026-11-30).
//
// Every ENTITY the network scores — the market rows, the sector rows, every industry basket, every live theme — holds four
// PLACES: a path that can make it WIN and one that can make it LOSE, by a MEDIUM or LARGE effect, in the NEAR window (0–6
// months) and in the FAR one (6–24, where the effect STARTS: horizon.windowOf). A path is a live question's option whose
// mapped effect does that; its odds do not matter — the contract is about what is ASKED, not what is likely. Small effects
// do not count (Roy: "small" is how the mapping says "touches it"). A sector's place counts only an effect on the sector
// row itself (S_xx), never on one of its industries: that is what makes a sector row mean the sector as a whole.
//
// Pure: the places, the empty ones, the questions that are some place's ONLY path (the limits keep them second), and a
// summary for the run's stats and Roy's card.

import { windowOf } from './horizon.js'
import { SECTOR_LEVEL, gicsOf, isBasket } from './entities.js'

export const PLACE_BUCKETS = Object.freeze(['medium', 'large'])
export const SIDES = Object.freeze([['win', 'up'], ['lose', 'down']])
export const WINDOWS = Object.freeze(['near', 'far'])

/** One place's key. Pure. */
export const placeKey = (code, side, window) => `${code}|${side}|${window}`

/** A live question's option effects that fill places → `[{ code, side, window }]`. Pure. */
function filledBy(n, o, asOf) {
    const out = []
    for (const e of o.effects ?? []) {
        if (!PLACE_BUCKETS.includes(e.bucket)) continue
        const side = e.direction === 'up' ? 'win' : e.direction === 'down' ? 'lose' : null
        const window = windowOf(n, e, asOf)
        if (side && window) out.push({ code: String(e.code), side, window })
    }
    return out
}

/**
 * Every place of every target → `Map(placeKey → Set(node_id))`, the live questions filling it (an entity with no path in a
 * place has an empty set). Only LIVE questions: an answered one is a path already chosen, not something that can still
 * happen. Pure.
 */
export function placesOf(nodes, targets, asOf) {
    const places = new Map()
    for (const t of targets) for (const [side] of SIDES) for (const w of WINDOWS) places.set(placeKey(String(t.code), side, w), new Set())
    for (const n of nodes) {
        if (n.status !== 'live') continue
        for (const o of n.options) for (const p of filledBy(n, o, asOf)) places.get(placeKey(p.code, p.side, p.window))?.add(n.node_id)
    }
    return places
}

/** The empty places → `[{ code, name, level, side, window }]`, in the targets' order. `quiet` (a Set of place keys) left out. Pure. */
export function emptyPlaces(places, targets, quiet = new Set()) {
    const out = []
    for (const t of targets) for (const [side] of SIDES) for (const w of WINDOWS) {
        const k = placeKey(String(t.code), side, w)
        if (!places.get(k)?.size && !quiet.has(k)) out.push({ code: String(t.code), name: t.name, level: t.level ?? 'sub_industry', side, window: w })
    }
    return out
}

/**
 * The questions that are some place's ONLY path, with every question above them (cutting a parent cuts the child) →
 * `Set(node_id)`. The limits keep these right after the questions due soon (coverage §4). Pure.
 */
export function onlyPaths(nodes, targets, asOf) {
    const places = placesOf(nodes, targets, asOf), only = new Set()
    for (const ids of places.values()) if (ids.size === 1) only.add([...ids][0])
    const map = new Map(nodes.map(n => [n.node_id, n])), out = new Set()
    for (const id of only) for (let n = map.get(id), seen = new Set(); n && !seen.has(n.node_id); n = n.given ? map.get(n.given.node_id) : null) { seen.add(n.node_id); out.add(n.node_id) }
    return out
}

/**
 * A question's mapping of one code, as a signature: each option's direction, size and start on it ('none' when no option
 * moves it). A "mapped smaller" place holds while this signature does. Pure.
 */
export function effectSig(node, code) {
    const parts = (node?.options ?? []).flatMap(o => (o.effects ?? []).filter(e => String(e.code) === String(code)).map(e => `${o.key}:${e.direction}:${e.bucket}:${e.starts ?? 'now'}`))
    return parts.length ? parts.sort().join(',') : 'none'
}

/**
 * MAPPED SMALLER (coverage §3, Roy 2026-11-30): a place the writer said a question fills and the mapping judged smaller
 * (or another way) — a question IS asked; the network judges its effect under medium. `[{ code, side, window, node_id,
 * question, sig }]` → those still holding: the question live, and its mapping of that code unchanged (`sig`). Such a place
 * is not asked again until that question resolves or is mapped otherwise. Pure.
 */
export function heldSmaller(list = [], nodes = []) {
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    return list.filter(x => { const n = byId.get(x.node_id); return n?.status === 'live' && effectSig(n, x.code) === x.sig })
}

/**
 * The contract's state for a run's stats and Roy's card → `{ entities, places, filled, empty, quiet, smaller, by_level: {
 * level: { entities, empty, quiet, smaller } }, empty_list, quiet_list: [+ why], smaller_list: [+ node_id, question, sig] }`.
 * `quiet`: `[{ code, side, window, why }]` the model said has no medium-or-large driver now; `smaller`: the mapped-smaller
 * records (heldSmaller checks them against `nodes`). A place filled since is just filled. Pure.
 */
export function coverageSummary(nodes, targets, asOf, quiet = [], smaller = []) {
    const places = placesOf(nodes, targets, asOf)
    const q = new Map(quiet.map(x => [placeKey(x.code, x.side, x.window), x]))
    const sm = new Map(heldSmaller(smaller, nodes).map(x => [placeKey(x.code, x.side, x.window), x]))
    const open = emptyPlaces(places, targets), key = (p) => placeKey(p.code, p.side, p.window)
    const quietNow = open.filter(p => q.has(key(p))).map(p => ({ ...p, why: q.get(key(p)).why }))
    const smallerNow = open.filter(p => !q.has(key(p)) && sm.has(key(p))).map(p => ({ ...p, ...sm.get(key(p)), name: p.name, level: p.level }))
    const empty = open.filter(p => !q.has(key(p)) && !sm.has(key(p)))
    const by_level = {}
    for (const t of targets) { const l = t.level ?? 'sub_industry'; by_level[l] = by_level[l] ?? { entities: 0, empty: 0, quiet: 0, smaller: 0 }; by_level[l].entities++ }
    for (const p of empty) by_level[p.level].empty++
    for (const p of quietNow) by_level[p.level].quiet++
    for (const p of smallerNow) by_level[p.level].smaller++
    const total = targets.length * SIDES.length * WINDOWS.length
    return { entities: targets.length, places: total, filled: total - open.length, empty: empty.length, quiet: quietNow.length, smaller: smallerNow.length, by_level,
        empty_list: empty.map(({ code, name, side, window }) => ({ code, name, side, window })), quiet_list: quietNow.map(({ code, name, side, window, why }) => ({ code, name, side, window, why })),
        smaller_list: smallerNow.map(({ code, name, side, window, node_id, question, sig, why }) => ({ code, name, side, window, node_id, question, sig, ...(why ? { why } : {}) })) }
}

/**
 * The empty places grouped for the contract step: one group per sector (its industries and its sector row) and one for
 * the market and the themes → `[{ group, sector | null, places: [...] }]`, empty groups left out. `sectorOf` gives an
 * industry's sector; a sector row names its own (`gics`). Pure.
 */
export function placeGroups(empty, targets, sectorOf) {
    const byCode = new Map(targets.map(t => [String(t.code), t]))
    const groups = new Map()
    for (const p of empty) {
        const t = byCode.get(p.code)
        const s = t?.level === SECTOR_LEVEL ? gicsOf(t.code) : isBasket(t) ? sectorOf(p.code) : null
        const g = s ?? 'market'
        if (!groups.has(g)) groups.set(g, { group: g, sector: s, places: [] })
        groups.get(g).places.push(p)
    }
    return [...groups.values()]
}
