// THE SITUATION NETWORK'S TREES (docs/design/situation-network-trees.md §2, §8).
//
// A STORY is one starting question and everything hanging under it (`given`); a BRANCH is one answer. Every answer of a
// live question is HANDLED: it carries a follow-up, or it is marked `ends` with the reason. Read-only checks over a
// network: what the dry build prints and a run keeps (`stats.trees`). Pure, no I/O.

import { effectEnded, windowOf } from './horizon.js'
import { layerOf } from './sectors.js'

const inNetwork = (n) => n.status !== 'dropped' && n.status !== 'split'

/** The starting question of each node's story → `Map(node_id → root id)`. A lost parent makes a node its own root. Pure. */
export function storyRoots(nodes) {
    const map = new Map(nodes.map(n => [n.node_id, n])), out = new Map()
    for (const n of nodes) {
        let cur = n
        const seen = new Set([n.node_id])
        while (cur.given && map.has(cur.given.node_id) && !seen.has(cur.given.node_id)) { cur = map.get(cur.given.node_id); seen.add(cur.node_id) }
        out.set(n.node_id, cur.node_id)
    }
    return out
}

/** How deep a node sits: 1 for a starting question. Pure. */
export function depthOf(node, map) {
    let d = 1
    const seen = new Set([node.node_id])
    for (let g = node.given; g && map.has(g.node_id) && !seen.has(g.node_id); g = map.get(g.node_id).given) { d++; seen.add(g.node_id) }
    return d
}

/** The answers that could still happen: a live question's all, a resolved one's the one that did. Pure. */
export const openBranches = (n) => (n.status === 'resolved' ? n.options.filter(o => o.key === n.resolved?.option) : n.options)

/**
 * The answers with neither a live follow-up nor `ends` → `[{ node_id, option }]`. At the depth limit nothing can grow, so
 * nothing there is unhandled. A resolved question's answer is never owed one. Pure.
 */
export function unhandled(nodes, { maxDepth = Infinity } = {}) {
    const live = nodes.filter(inNetwork), map = new Map(live.map(n => [n.node_id, n]))
    const carried = new Set(live.filter(n => n.given && n.status === 'live').map(n => `${n.given.node_id}|${n.given.option}`))
    return live.filter(n => n.status === 'live' && depthOf(n, map) < maxDepth)
        .flatMap(n => n.options.filter(o => !o.ends && !carried.has(`${n.node_id}|${o.key}`)).map(o => ({ node_id: n.node_id, option: o.key })))
}

/** An answer saying the event above never came: a follow-up holds only where its branch happened, so it cannot have one. */
const NOT_HAPPENED = /^(?:not?|never)_?(?:imposed|announced|new|such|enacted|passed|happen\w*|event|tariffs?)|^(?:no|not)_.*_(?:imposed|announced|tariffs?|enacted)$/i
export const saysNotHappened = (o) => NOT_HAPPENED.test(o.key)

const WORD = /[a-z0-9]{4,}/g
const STOP = new Set(['what', 'does', 'will', 'when', 'with', 'from', 'that', 'this', 'have', 'than', 'more', 'march', 'january', 'february', 'december', 'june', 'june', 'before', 'after', 'their', 'next', 'other'])
const words = (s) => new Set((String(s).toLowerCase().match(WORD) ?? []).filter(w => !STOP.has(w) && !/^\d+$/.test(w)))
// THE SAME QUESTION, strictly (dev build 2026-11-27: "Does the Fed raise rates (again) at its 27 January 2027 meeting?" was
// asked in two stories). Dates and numbers count, the overlap is over BOTH questions' words, and the two are answered within
// a month: the same uncertainty at another date or level ("unemployment 4.4% by February" / "4.8% by September") is a
// different question, joined by links. sameWords is too loose to remove on ("What does the Fed do on 9 December?" and
// "Does the Fed cut by 30 September?" share every long word).
const TOKEN = /[a-z]{3,}|\d+(?:\.\d+)?/g
const QSTOP = new Set(['the', 'and', 'any', 'its', 'for', 'does', 'did', 'will', 'what', 'how', 'who', 'are', 'was', 'with', 'from', 'than', 'again', 'still'])
const tokens = (s) => new Set((String(s).toLowerCase().match(TOKEN) ?? []).filter(w => !QSTOP.has(w)))
/** At or above this share of both questions' words, answered within a month, two questions are the same. */
export const SAME_QUESTION = 0.75
/** Do `a` and `b` (`{ question, months? }`) ask the same thing, by the strict measure above? Pure. */
export function sameQuestion(a, b) {
    if (a?.months != null && b?.months != null && Math.abs(a.months - b.months) > 1) return false
    const x = tokens(a?.question), y = tokens(b?.question), union = new Set([...x, ...y]).size
    return union > 0 && [...x].filter(w => y.has(w)).length / union >= SAME_QUESTION
}

/** The share of the shorter question's words the other holds too. Pure. */
export function sameWords(a, b) {
    const x = words(a), y = words(b)
    const k = Math.min(x.size, y.size)
    return k ? [...x].filter(w => y.has(w)).length / k : 0
}
/** Two starting questions this alike MAY ask one event (said for a person to read, never acted on). */
export const ALIKE = 0.6

/**
 * Every check of §8 over one network → an object for `stats.trees`. `industries` is `[{ code }]`, for the coverage. Pure.
 */
export function treeChecks(nodes, industries = [], { asOf = null, maxDepth = Infinity } = {}) {
    const live = nodes.filter(inNetwork), map = new Map(live.map(n => [n.node_id, n])), roots = storyRoots(live)
    const depth = {}
    for (const n of live) { const d = depthOf(n, map); depth[d] = (depth[d] ?? 0) + 1 }
    const stories = new Map()
    for (const n of live) { const r = roots.get(n.node_id); if (!stories.has(r)) stories.set(r, []); stories.get(r).push(n) }
    const acting = (n) => openBranches(n).flatMap(o => (o.effects ?? []).filter(e => !asOf || (!effectEnded(n, e, asOf) && windowOf(n, e, asOf) === 'near')))
    const rows = [...stories].map(([root, ns]) => {
        const fx = ns.flatMap(acting), top = map.get(root)
        const grown = new Set(ns.filter(n => n.given?.node_id === root).map(n => n.given.option))
        return { root, question: top.question, layer: layerOf(top), questions: ns.length, up: fx.filter(e => e.direction === 'up').length, down: fx.filter(e => e.direction === 'down').length,
            branches: openBranches(top).length, grown: grown.size }
    })
    const starts = live.filter(n => roots.get(n.node_id) === n.node_id && n.status === 'live')
    const alike = []
    starts.forEach((a, i) => starts.slice(i + 1).forEach(b => { if (sameWords(a.question, b.question) >= ALIKE) alike.push([a.question, b.question]) }))
    const byCode = new Map(industries.map(i => [i.code, new Set()]))
    for (const n of live) for (const e of acting(n)) byCode.get(e.code)?.add(roots.get(n.node_id))
    const coverage = { 0: 0, 1: 0, 2: 0, '3+': 0 }
    for (const s of byCode.values()) coverage[s.size >= 3 ? '3+' : s.size]++
    const open = unhandled(live, { maxDepth })
    return {
        stories: rows.length, questions: live.length, follow_ups: live.filter(n => n.given && map.has(n.given.node_id)).length, depth,
        branched: rows.filter(r => r.grown).length,
        one_sided: rows.filter(r => (r.up + r.down >= 4) && (!r.up || !r.down)).map(r => ({ question: r.question, up: r.up, down: r.down })),
        one_branch: rows.filter(r => r.grown === 1 && r.branches > 1 && open.some(x => x.node_id === r.root)).map(r => r.question),
        unhandled: open.length, not_happened: live.filter(n => n.given).flatMap(n => n.options.filter(saysNotHappened).map(o => ({ question: n.question, option: o.key }))),
        alike, coverage, rows,
    }
}
