// FROM WRITTEN QUESTIONS TO THE NETWORK (docs/design/situation-network-trees.md §3, steps 6–8):
//   giveOdds  — every question's odds, whole stories a call, RUNS times (prompts/situation_odds.md): a follow-up's odds are
//               CONDITIONAL on its chain. The parent comes from the writing (grow.js): the runs do not vote on it.
//   toNodes   — the questions + their odds → checked nodes; one that fails, or is of low impact, takes what hangs under it.
//   storyLinks — one links call; a link inside one story is dropped (the tree already says it).
//   mapTrees  — the industry effects, whole stories a call, each branch shown with its chain (industries.mapBranches).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { NETWORK_MODEL, NETWORK_EFFORT, RUNS, NO_SIGNPOST, networkSchema, combineRuns, linksFor } from './network.js'
import { mapBranches, addEffects } from './industries.js'
import { checkNode, newId } from './model.js'
import { anchorFor } from './propagate.js'
import { originOf, layerOf, MACRO } from './sectors.js'
import { isLong } from './horizon.js'
import { storyRoots } from './trees.js'
import { treeText, chainText } from './grow.js'
import { logger } from '../logger.service.js'
import { modelFor, runsFor, neededOf } from './testModel.js'

const LOG = '[situation.odds]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/situation_odds.md'), LOG)

/** Questions per odds call, and branches per mapping call: whole stories are packed up to these. */
export const ODDS_BATCH = 30
export const MAP_BATCH = 90
/** Odds batches asked at the same time (each is RUNS calls). */
export const CONCURRENCY = 2

const _io = {
    call: (args) => callStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: () => _system(),
    links: (nodes, ids, opts = {}) => linksFor(nodes, ids, [], opts), map: (nodes, inds, opts) => mapBranches(nodes, inds, opts),
}
export function _setIO(io) { Object.assign(_io, io) }

/** Whole groups packed, in order, into batches of at most `max` in size (a larger group is a batch of its own). Pure. */
export function pack(groups, max, size = (g) => g.length) {
    const out = []
    let cur = [], n = 0
    for (const g of groups) {
        const k = size(g)
        if (cur.length && n + k > max) { out.push(cur); cur = []; n = 0 }
        cur.push(...g); n += k
    }
    if (cur.length) out.push(cur)
    return out
}

/** The written questions by story, parents first. Pure. */
export function stories(questions) {
    const byId = new Map(questions.map(q => [q.id, q])), out = new Map()
    for (const q of questions) {
        let r = q
        while (r.given && byId.has(r.given.q)) r = byId.get(r.given.q)
        if (!out.has(r.id)) out.set(r.id, [])
        out.get(r.id).push(q)
    }
    return [...out.values()]
}

/** The odds call's schema: the network's answer without its tree, duplicate and link parts; options by the batch's keys. Pure. */
export function oddsSchema(batch = null) {
    const node = networkSchema(batch).properties.nodes.items
    const { given: _g, duplicate_of: _d, ...properties } = node.properties
    return { type: 'object', additionalProperties: false, required: ['nodes'], properties: { nodes: { type: 'array', items: { ...node, required: node.required.filter(k => k !== 'given' && k !== 'duplicate_of'), properties } } } }
}

/**
 * ONE NUMBERING (2026-11-29): a question's number is its number in THE WHOLE TREE (treeText's — its place in `questions`),
 * in the list to answer too. The list used to number its batch 1…k under a tree numbered 1…N, so an answer by the tree's
 * number landed on ANOTHER question of the batch — silently when their answer keys matched (yes / no), dropped when not
 * (the company build's "no odds", 2 of 4 dev runs). Pure.
 */
export const treeNumbers = (questions) => new Map(questions.map((q, i) => [q.id, i + 1]))

/** The odds call's user message. `answeredText(q)` says the answered event a story starts from. Pure. */
export function oddsPrompt(text, questions, batch, answeredText = () => null) {
    const byId = new Map(questions.map(q => [q.id, q]))
    const num = treeNumbers(questions)
    const rootOf = (q) => { let r = q; while (r.given && byId.has(r.given.q)) r = byId.get(r.given.q); return r }
    const lines = batch.map((q) => {
        const from = answeredText(rootOf(q)), chain = [from, q.given ? chainText(byId.get(q.given.q), q.given.option, byId) : null].filter(Boolean).join('  ⇒  ')
        return `${num.get(q.id)}. [${q.layer}] ${chain ? `CHAIN: ${chain}\n   ` : ''}${q.question}\n   answers: ${q.options.map(o => `${o.key} = ${o.label}`).join('; ')}`
    })
    return [text, '', 'THE WHOLE TREE:', treeText(questions), '', `THE QUESTIONS TO ANSWER (${batch.length}) — each by ITS NUMBER IN THE TREE:`, ...lines, '',
        `Answer every one, giving each its number as above (${batch.map(q => num.get(q.id)).join(', ')}).`].join('\n')
}

/**
 * A run's answer by the TREE's numbers → by the batch's (1…k, what combineRuns reads). An answer to a number not in the
 * batch is dropped — never moved onto another question. Pure.
 */
export function fromTreeNumbers(run, questions, batch) {
    const num = treeNumbers(questions)
    const at = new Map(batch.map((q, i) => [num.get(q.id), i + 1]))
    return { ...run, nodes: (run?.nodes ?? []).filter(x => at.has(x?.question)).map(x => ({ ...x, question: at.get(x.question) })) }
}

/**
 * Every question's odds → `{ ok: true, odds: Map(id → combined), gaps, cost_usd }`, or `{ ok: false, reason, gaps,
 * cost_usd }` when no question got any. A batch needs two answers of its RUNS; without them it is a gap. Never throws.
 */
export async function giveOdds({ text, questions, asOf, answeredText, only = null }) {
    let cost = 0, payer = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    const odds = new Map(), gaps = []
    // `only`: the ids to answer (the weekly's new questions); the rest are shown in the tree but already have their odds.
    const asked = (s) => (only ? s.filter(q => only.has(q.id)) : s)
    const batches = pack(stories(questions).map(asked).filter(s => s.length), ODDS_BATCH)
    const run = async (batch) => {
        const user = oddsPrompt(text, questions, batch, answeredText)
        const one = () => _io.call({ model: modelFor(NETWORK_MODEL), effort: NETWORK_EFFORT, systemPrompt: _io.system(), user, schema: oddsSchema(batch),
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
            .then(r => r?.data ?? null).catch(err => { logger.warn(LOG, 'an odds run failed', { error: err.message }); return null })
        // A batch that comes back with NO odds is asked once more (dev 2026-11-27: the build's whole Information Technology
        // batch got none — "24 questions got no odds" — and the network carried a sector with one question for days).
        for (let attempt = 0; attempt < 2; attempt++) {
            const asked = runsFor(RUNS), runs = (await Promise.all(Array.from({ length: asked }, one))).filter(Boolean).map(r => fromTreeNumbers(r, questions, batch))
            const got = runs.length >= neededOf(asked) ? combineRuns(runs, batch, asOf).nodes : new Map()
            if (got.size || attempt === 1) {
                if (runs.length < neededOf(asked)) gaps.push(`${batch.length} questions got no odds: only ${runs.length} of ${asked} runs answered`)
                for (const [n, c] of got) odds.set(batch[n - 1].id, c)
                return
            }
            logger.warn(LOG, 'an odds batch came back empty; asked once more', { questions: batch.length, runs: runs.length })
        }
    }
    for (let i = 0; i < batches.length; i += CONCURRENCY) await Promise.all(batches.slice(i, i + CONCURRENCY).map(run))
    const missing = questions.filter(q => (!only || only.has(q.id)) && !odds.has(q.id)).length
    if (!odds.size) return { ok: false, reason: gaps.join('; ') || 'no odds were given', gaps, cost_usd: cost }
    if (missing && !gaps.length) gaps.push(`${missing} questions got no odds`)
    return { ok: true, odds, gaps, cost_usd: cost }
}

/** The checked fields a layer's own may set (toNodes `extra`): a re-set node keeps when it was asked; who set the odds. */
export const LAYER_FIELDS = new Set(['asked_on', 'changed_on', 'origin', 'set_by'])

/**
 * The written questions + their odds → `{ nodes, forecasts, dropped }` (dropped as model.checkDropped takes it). Parents come
 * first in `questions`. A question with no odds, of low impact or failing its check is dropped with all under it; the branch
 * it was the last follow-up of says so in `ends`. A follow-up never resolves before the question above it. Pure (but ids).
 * THE ONE WRITE PATH (one-source.md §2.1): every layer's questions become nodes here, through checkNode — the main build,
 * the user's question, the company, Prometheus, Proteus. A layer's own fields ride on through `extra(q, node)` — never
 * replacing what the check made, but for LAYER_FIELDS (when it was asked, who set it); `ids` keeps a node id a layer
 * re-sets (Proteus's one a name).
 */
export function toNodes(questions, odds, asOf, { known = new Map(), ids: keep = new Map(), extra = null } = {}) {
    const nodes = new Map(), dropped = [], ids = new Map(questions.map(q => [q.id, keep.get(q.id) ?? newId('node')]))
    // `known`: the nodes already in the network (the weekly grow): a new follow-up may hang under one of them.
    const drop = (q, reason, note) => dropped.push({ question: q.question, options: q.options.map(o => o.label), reason, note, duplicate_of: null, flagged: false, layer: q.layer })
    for (const q of questions) {
        const c = odds.get(q.id), parent = q.given ? nodes.get(q.given.q) ?? known.get(q.given.q) ?? null : null
        if (q.given && !parent) { drop(q, 'low_impact', 'it hangs under a question that was dropped'); continue }
        if (!c) { drop(q, 'low_impact', 'it got no odds'); continue }
        if (q.impact === 'low') { drop(q, 'low_impact', q.why || null); continue }
        // Never answered before the question above it — unless that one is already answered (a lone question grown).
        const by = [c.resolve_by, parent?.status === 'resolved' ? null : parent?.resolve_by].filter(Boolean).sort().at(-1) ?? null
        const checked = checkNode({
            node_id: ids.get(q.id), tree: q.tree, question: q.question, set_by: 'llm', impact: q.impact, layer: q.layer, asked_on: asOf,
            confidence: isLong({ resolve_by: by }, asOf) && !c.base_rate ? 'low' : c.confidence,
            review: { on: asOf, p: Object.fromEntries(q.options.map((o, i) => [o.key, c.p[i]])) },
            options: q.options.map((o, i) => ({ key: o.key, label: o.label, p: c.p[i], signpost: c.signposts[o.key] ?? NO_SIGNPOST, ends: o.ends })),
            lag: c.lag, resolve_by: by, reasoning: [c.reasoning, c.base_rate ? `Base rate: ${c.base_rate}` : null].filter(Boolean).join(' '),
            given: parent ? { node_id: parent.node_id, option: q.given.option } : q.answered ? { node_id: q.answered.node_id, option: q.answered.option } : null,
            role: q.given ? null : q.role ?? null, role_of: q.given ? null : q.role_of ?? null,
            // The themes it was WRITTEN for — a follow-up's too (grow.ownsTheme reads them next week: one dropped here made the
            // theme ask for its own story again, every weekly).
            themes: (q.industries ?? []).filter(c => String(c).startsWith('T_')),
        })
        if (!checked.ok) { drop(q, 'low_impact', `not usable: ${checked.reason}`); continue }
        const own = extra ? extra(q, checked.value) ?? {} : {}
        nodes.set(q.id, { ...own, ...checked.value, ...Object.fromEntries(Object.entries(own).filter(([k]) => LAYER_FIELDS.has(k))) })
    }
    const kept = [...nodes.values()], held = new Set(kept.filter(n => n.given).map(n => `${n.given.node_id}|${n.given.option}`))
    for (const q of questions) {
        if (!q.given || nodes.has(q.id) || !nodes.has(q.given.q)) continue   // under a known node: its `ends` is the caller's
        const n = nodes.get(q.given.q), o = n.options.find(x => x.key === q.given.option)
        if (o && !o.ends && !held.has(`${n.node_id}|${o.key}`)) o.ends = 'Its follow-up was dropped.'
    }
    // A follow-up's odds are conditional on its branch (a question under an ANSWERED one starts again: not conditional).
    const conditional = new Set(questions.filter(q => q.given && nodes.has(q.id)).map(q => nodes.get(q.id).node_id))
    const forecasts = kept.flatMap(n => n.options.map(o => ({ node_id: n.node_id, option: o.key, p: o.p, set_by: 'llm', resolve_by: n.resolve_by, layer: originOf(n), follow_up: conditional.has(n.node_id) })))
    // `idOf`: each kept question's id → its node id (the contract step reads which node a written question became).
    return { nodes: kept, forecasts, dropped, idOf: new Map([...nodes.entries()].map(([qid, n]) => [qid, n.node_id])) }
}

/** The trends' causes and rivals (trees §5.1) with no link to or from their trend → `[{ c, t }]`. Pure. */
export function unlinkedCompanions(nodes, links) {
    const trend = new Map(nodes.filter(n => n.role === 'trend' && !n.given).map(n => [n.tree, n]))
    const joined = (a, b) => links.some(l => (l.from.node_id === a && l.to.node_id === b) || (l.from.node_id === b && l.to.node_id === a))
    return nodes.filter(n => (n.role === 'cause' || n.role === 'rival') && !n.given && trend.has(n.role_of))
        .map(c => ({ c, t: trend.get(c.role_of) })).filter(({ c, t }) => !joined(c.node_id, t.node_id))
}
export const COMPANION_NOTE = 'Each NEW question is the cause or the rival of a trend, named in its brackets. Give the links between '
    + "each NEW question and its OWN trend's question only: which of its options raise or lower which of the trend's options."

/**
 * The links between stories → `{ ok, links, cost_usd, inside, companions }` (`inside`: how many sat inside one story,
 * dropped). A trend's cause or rival left unlinked to its trend is asked once more, for that pair only (the Sonnet dry
 * build of 2026-11-26 linked none of three): `companions` `{ asked, unlinked }` counts it.
 */
export async function storyLinks(nodes, extra = []) {
    const all = [...extra, ...nodes]
    const r = await _io.links(all, nodes.map(n => n.node_id))
    const root = storyRoots(all)
    let links = (r.links ?? []).filter(l => root.get(l.from.node_id) !== root.get(l.to.node_id))
    const inside = (r.links ?? []).length - links.length
    let cost_usd = r.cost_usd ?? 0
    const lone = unlinkedCompanions(nodes, links)
    if (lone.length) {
        const own = new Map(lone.map(({ c, t }) => [c.node_id, t.node_id]))
        const again = await _io.links(all, [...own.keys()], { note: COMPANION_NOTE })
        cost_usd += again.cost_usd ?? 0
        links = [...links, ...(again.links ?? []).filter(l => own.get(l.from.node_id) === l.to.node_id || own.get(l.to.node_id) === l.from.node_id)]
    }
    return { ok: r.ok, links, cost_usd, inside,
        companions: { asked: lone.length, unlinked: unlinkedCompanions(nodes, links).length } }
}

/** Anchors, once the links are known. Pure. */
export const anchored = (nodes, links) => nodes.map(n => ({ ...n, anchor: anchorFor(nodes, links, n.node_id) }))

/**
 * Every branch mapped to industries, whole stories a call → `{ ok, effects, cost_usd, dropped, disagreed, reason }`. `extra`
 * are nodes only read for the chains (the answered ones). A call that fails fails the whole mapping, as in a build today.
 */
export async function mapTrees(nodes, industries, extra = []) {
    const all = [...extra, ...nodes], root = storyRoots(all), by = new Map()
    for (const n of nodes) { const r = root.get(n.node_id); if (!by.has(r)) by.set(r, []); by.get(r).push(n) }
    const batches = pack([...by.values()], MAP_BATCH, g => g.reduce((s, n) => s + n.options.length, 0))
    const res = []
    for (let i = 0; i < batches.length; i += CONCURRENCY) res.push(...await Promise.all(batches.slice(i, i + CONCURRENCY).map(b => _io.map(b, industries, { all }))))
    const cost_usd = res.reduce((s, r) => s + (r.cost_usd ?? 0), 0), bad = res.find(r => !r.ok)
    if (bad) return { ok: false, reason: bad.reason, cost_usd }
    return { ok: true, effects: new Map(res.flatMap(r => [...r.effects])), cost_usd, dropped: res.reduce((s, r) => s + (r.dropped ?? 0), 0), disagreed: res.reduce((s, r) => s + (r.disagreed ?? 0), 0) }
}

/**
 * THE FOCUSED THEME PASS — every live or resolved question mapped onto ONE theme ALONE, theme by theme: the step a theme
 * made live gets (themeNow, update.newTargets). Mapped against every target at once, a theme competes with ~160 of them
 * for a branch's 8 places and loses most (the 2026-12-09 remaps: cyber security 46 effects → 0, robotics 80 → 6). The
 * answer REPLACES the theme's own effects on those questions (a re-map: an old or cut list never stays under the new
 * one); every other code is kept. `targets`: the theme targets (themes.themeTargets). → `{ ok, nodes, added, failed,
 * cost_usd }` (`added`: the themes' effects now less before) — a theme whose mapping failed is named in `failed` and
 * keeps what it had. Never throws.
 */
export async function mapOntoThemes(nodes, targets, mapOne = mapTrees) {
    const subject = nodes.filter(n => n.status === 'live' || n.status === 'resolved')
    const asked = new Set(subject.map(n => n.node_id))
    let out = nodes, cost = 0, added = 0
    const failed = []
    for (const t of targets) {
        try {
            const m = await mapOne(subject, [t], [])
            cost += m.cost_usd ?? 0
            if (!m.ok) { failed.push(t.code); continue }
            const before = count(out, t.code)
            out = addEffects(out.map(n => (asked.has(n.node_id) ? { ...n, options: n.options.map(o => ({ ...o, effects: (o.effects ?? []).filter(e => e.code !== t.code) })) } : n)), m.effects)
            added += count(out, t.code) - before
        } catch (err) {
            logger.warn(LOG, 'a theme was not mapped', { theme: t.code, error: err.message })
            failed.push(t.code)
        }
    }
    return { ok: failed.length < targets.length || !targets.length, nodes: out, added, failed, cost_usd: cost }
}
const count = (nodes, code) => nodes.reduce((s, n) => s + n.options.reduce((x, o) => x + (o.effects ?? []).filter(e => e.code === code).length, 0), 0)

/** How many nodes are about the macro picture, and about a sector. Pure. */
export const aboutCounts = (nodes) => ({ macro: nodes.filter(n => layerOf(n) === MACRO).length, sector: nodes.filter(n => layerOf(n) !== MACRO).length })
