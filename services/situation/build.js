// WHAT A BUILD AND AN UPDATE SHARE: the questions' effects read from and written onto their answers, the mapping of new
// branches (mapByLayer), and the answered questions a fresh build keeps (carryAnswered). The build itself is treeBuild.js.

import { mapBranches } from './industries.js'
import { MACRO, layerOf } from './sectors.js'
import { effectEnded } from './horizon.js'

/** The branches' industry effects, from the nodes they live on → `Map("node|option" → effects)`. Pure. */
export function effectsFromNodes(nodes) {
    const out = new Map()
    for (const n of nodes) for (const o of n.options) out.set(`${n.node_id}|${o.key}`, o.effects ?? [])
    return out
}

/** Put the mapped effects onto the nodes' options. Pure. */
export function withEffects(nodes, effects) {
    return nodes.map(n => ({ ...n, options: n.options.map(o => ({ ...o, effects: effects.get(`${n.node_id}|${o.key}`) ?? o.effects ?? [] })) }))
}

/**
 * Map nodes to industries, ONE mapping per layer group (macro, sectors) in parallel, so neither prompt holds every
 * branch → `{ ok, effects, cost_usd, dropped, disagreed, reason }`. A group that fails fails the whole mapping.
 */
export async function mapByLayer(nodes, industries, map = mapBranches) {
    const groups = [nodes.filter(n => layerOf(n) === MACRO), nodes.filter(n => layerOf(n) !== MACRO)].filter(g => g.length)
    const res = await Promise.all(groups.map(g => map(g, industries)))
    const cost = res.reduce((s, r) => s + (r.cost_usd ?? 0), 0)
    const bad = res.find(r => !r.ok)
    if (bad) return { ok: false, reason: bad.reason, cost_usd: cost }
    const effects = new Map(res.flatMap(r => [...r.effects]))
    return { ok: true, effects, cost_usd: cost, dropped: res.reduce((s, r) => s + (r.dropped ?? 0), 0), disagreed: res.reduce((s, r) => s + (r.disagreed ?? 0), 0) }
}

/**
 * The ANSWERED questions a fresh build keeps from the run before it (horizons §3, Roy 2026-11-25): those whose answer still
 * has an effect that has not ended. Scored, never asked or graded again (grading reads the forecasts of the run that set
 * them). It happened, so it hangs under nothing, and its old links and anchor stay with its own run. Pure.
 */
export function carryAnswered(prevNodes, asOf) {
    return (prevNodes ?? []).filter(n => n.status === 'resolved'
        && (n.options.find(o => o.key === n.resolved?.option)?.effects ?? []).some(e => !effectEnded(n, e, asOf)))
        .map(n => ({ ...n, given: null, anchor: null }))
}
