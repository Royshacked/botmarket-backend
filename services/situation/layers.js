// WHAT THE LAYERS SHARE (docs/design/situation-network-layers.md): every sector's state read for a build
// (buildSectorStates), and the pure rules the build and the updates both use:
//   · rankOf          — a question's worth: impact × uncertainty × reach;
//   · withDescendants — a question out takes what hangs under it;
//   · anchorLinks     — a link added to a node with an anchor counts from NOW (else it would wait for the next anchor);
//   · withMacroScores — the rows scored over the macro questions alone, kept beside the full score (§6).

import { buildSectorState } from './sectorState.js'
import { uncertainty, IMPACT_WEIGHT } from './network.js'
import { marginal } from './propagate.js'
import { scoreIndustries } from './industries.js'
import { SECTORS, MACRO, layerOf, topNames } from './sectors.js'

/** Sectors read at once. */
export const SECTOR_CONCURRENCY = 3

const _io = { state: buildSectorState, names: () => topNames() }
export function _setIO(io) { Object.assign(_io, io) }

/** The stories always heard: a build asks each of them (grow.askMissing). */
export const CORE_TREES = Object.freeze(['inflation_fed_rates', 'growth_jobs', 'energy', 'tariffs_trade', 'geopolitics'])
/** Reach: how many industries the branches move, as a factor — REACH_MIN at one or none, REACH_MAX at REACH_FULL or more. */
export const REACH_MIN = 0.5
export const REACH_MAX = 1.5
export const REACH_FULL = 10

/** A question's reach factor from its mapped effects. Pure. */
export function reachFactor(node) {
    const n = new Set(node.options.flatMap(o => (o.effects ?? []).map(e => e.code))).size
    return REACH_MIN + (REACH_MAX - REACH_MIN) * Math.min(1, Math.max(0, n - 1) / (REACH_FULL - 1))
}

/** Impact × uncertainty × reach. Pure. */
export function rankOf(node) {
    return IMPACT_WEIGHT[node.impact ?? 'medium'] * uncertainty(node.options.map(o => o.p)) * reachFactor(node)
}

/**
 * The ids to drop with these: every node hanging (by `given`) under one of them, however far down. A dropped parent
 * cannot leave its children behind — the save would reject them (code review 2026-11-23). Pure.
 */
export function withDescendants(nodes, ids) {
    const out = new Set(ids)
    let grew = true
    while (grew) {
        grew = false
        for (const n of nodes) if (n.given && out.has(n.given.node_id) && !out.has(n.node_id)) { out.add(n.node_id); grew = true }
    }
    return [...out]
}

/**
 * New links counted from NOW: each one into a node that has an anchor, and that its anchor does not know yet, gets its
 * source's marginal written into that anchor (propagate.recompute skips a link the anchor does not know). Pure.
 */
export function anchorLinks(nodes, newLinks) {
    if (!newLinks.length) return nodes
    const map = new Map(nodes.map(n => [n.node_id, n]))
    const add = new Map()
    for (const l of newLinks) {
        const a = map.get(l.to.node_id)?.anchor
        if (!a || typeof a.src?.[l.link_id] === 'number') continue   // already counted
        if (!add.has(l.to.node_id)) add.set(l.to.node_id, {})
        add.get(l.to.node_id)[l.link_id] = marginal(nodes, l.from.node_id, l.from.option, map)
    }
    return nodes.map(n => (add.has(n.node_id) ? { ...n, anchor: { ...n.anchor, src: { ...n.anchor.src, ...add.get(n.node_id) } } } : n))
}

/**
 * The industries scored over the MACRO layer alone — its questions, the links between them, their effects — written onto each row as `macro: { p_win, p_lose }` (0 / 0
 * where no macro branch reaches it). Pure.
 */
export function withMacroScores(rows, nodes, links, effects, industries, opts = {}) {
    const macroNodes = nodes.filter(n => layerOf(n) === MACRO)
    const ids = new Set(macroNodes.map(n => n.node_id))
    const macroEffects = new Map([...effects].filter(([k]) => ids.has(k.split('|')[0])))
    const macroLinks = links.filter(l => ids.has(l.from.node_id) && ids.has(l.to.node_id))
    const m = new Map(scoreIndustries(macroNodes, macroLinks, macroEffects, industries, opts).map(r => [r.code, r]))
    const of = (x) => ({ p_win: x?.p_win ?? 0, p_lose: x?.p_lose ?? 0 })
    return rows.map(r => ({ ...r, macro: of(m.get(r.code)), ...(r.far ? { far: { ...r.far, macro: of(m.get(r.code)?.far) } } : {}) }))
}

/** Run `fn` over `xs`, `k` at a time, in order. */
async function inBatches(xs, k, fn) {
    const out = []
    for (let i = 0; i < xs.length; i += k) out.push(...await Promise.all(xs.slice(i, i + k).map(fn)))
    return out
}

/**
 * Every sector's STATE, read for a build or the monthly rebuild → `{ sectors: [{ sector, state: { state } }], counts,
 * cost_usd, gaps, failed }`. Never throws.
 */
export async function buildSectorStates({ asOf, state, rows = [] }) {
    const names = await _io.names().catch(() => new Map())
    let cost = 0
    const gaps = [], failed = [], counts = []
    const built = await inBatches(SECTORS, SECTOR_CONCURRENCY, async (sector) => {
        const st = await _io.state(sector, asOf, state, rows, names.get(sector.code) ?? [])
        cost += st.cost_usd ?? 0
        gaps.push(...(st.gaps ?? []))
        if (st.counts) counts.push(st.counts)
        if (!st.ok) { failed.push({ sector: sector.code, stage: 'state', reason: st.reason }); return null }
        return { sector, state: st }
    })
    return { sectors: built.filter(Boolean), counts, cost_usd: cost, gaps, failed }
}
