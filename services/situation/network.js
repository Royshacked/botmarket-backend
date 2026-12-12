// ODDS AND LINKS, THE SHARED PARTS (docs/design/situation-network.md §3–4): the answer schema of an odds call and how its
// the odds' independent answers (models.js: three) are combined — the MEDIAN of each option, renormalised; confidence low when the runs spread by
// more than SPREAD_LOW (odds.giveOdds asks; grow.js writes the questions) — and the links call for NEW questions (linksFor).

import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { newId, realDate } from './model.js'
import { checkLinks } from './links.js'
import { layerOf, layerName } from './sectors.js'
import { logger } from '../logger.service.js'
import { callOf } from '../network/models.js'

const LOG = '[situation.network]'

/**
 * Runs that disagree by more than this on any option mark the node's confidence low; so does a majority of runs saying
 * low. (0.15 and "any run low" marked 22 of 24 low on the first live build, 2026-11-23: three runs on three options
 * spread that much by themselves.)
 */
export const SPREAD_LOW = 0.2
/** A link's strength as a log-odds shift. */
export const STRENGTH_SHIFT = Object.freeze({ small: 0.4, medium: 0.8, large: 1.4 })
export const IMPACT_WEIGHT = Object.freeze({ low: 1, medium: 2, high: 3 })
export const NO_SIGNPOST = 'No signpost was given; the weekly update checks this branch by name.'

const _io = {
    call: (args) => callStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setIO(io) { Object.assign(_io, io) }

const lag = { type: 'object', additionalProperties: false, required: ['min', 'max'], properties: { min: { type: 'integer' }, max: { type: 'integer' } } }

/** The option field: any string, or (given the asked questions) one of their KEYS. Pure. */
export function optionField(questions = null) {
    const keys = [...new Set((questions ?? []).flatMap(q => (q.options ?? []).map(o => o.key)).filter(k => typeof k === 'string' && k))]
    return keys.length ? { type: 'string', enum: keys } : { type: 'string' }
}

/**
 * The odds call's schema. With `questions`, every `option` the model writes is one of their keys (an enum): it cannot
 * answer by an option's label (dev 2026-11-30: "Below zero" for `negative` emptied a batch's odds). The enum pools the
 * asked questions' keys; a key of another question is still caught by `combineRuns`. Pure.
 */
export function oddsSchema(questions = null) {
    const option = optionField(questions)
    const kv = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['option', 'value'], properties: { option, value: { type: 'number' } } } }
    const sign = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['option', 'signpost'], properties: { option, signpost: { type: 'string' } } } }
    return {
        type: 'object', additionalProperties: false, required: ['nodes'],
        properties: { nodes: { type: 'array', items: {
            type: 'object', additionalProperties: false,
            required: ['question', 'reasoning', 'probabilities', 'base_rate', 'confidence', 'lag_days', 'resolve_by', 'signposts'],
            properties: {
                question: { type: 'integer' }, reasoning: { type: 'string' }, probabilities: kv, base_rate: { type: ['string', 'null'] },
                confidence: { type: 'string', enum: ['low', 'high'] }, lag_days: lag, resolve_by: { type: 'string' }, signposts: sign,
            },
        } } },
    }
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
/** The uncertainty of a node's numbers: entropy over the maximum for its option count, 0–1. Pure. */
export function uncertainty(ps) {
    const h = -ps.filter(p => p > 0).reduce((s, p) => s + p * Math.log(p), 0)
    return ps.length > 1 ? h / Math.log(ps.length) : 0
}

/**
 * What the model named an option by → the question's key. Its key as given; else its LABEL, case and spacing aside (dev
 * 2026-11-30: a company grow's odds came back as "Below zero" for `negative`, "Above $0.39 (beats…)" for `beats` — every
 * answer weighed 0 and the batch was empty, "no odds were given"). Anything else → null. Pure.
 */
export function optionKey(q, said) {
    if (said == null) return null
    if (q.options.some(o => o.key === said)) return said
    const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    const s = norm(said)
    return q.options.find(o => norm(o.key) === s || norm(o.label) === s)?.key ?? null
}

/**
 * The runs combined, per question (1-based) → `Map(q → combined)`. Options the model left
 * out count as 0; an answer whose keys match none of the question's counts as no answer; a question no run answered
 * is absent. An option named by its LABEL counts as its key (`optionKey`). Pure.
 */
export function combineRuns(runs, questions, asOf) {
    const nodes = new Map()
    questions.forEach((q, i) => {
        const n = i + 1
        // An answer giving no weight to any of the question's own keys (wrong keys, all zero) is missing, not uniform.
        const weightOf = (a, key) => Math.max(0, Number(a.probabilities?.find(p => optionKey(q, p.option) === key)?.value) || 0)
        const answers = runs.map(r => (r?.nodes ?? []).find(x => x.question === n))
            .filter(a => a && q.options.some(o => weightOf(a, o.key) > 0))
        if (!answers.length) return
        const per = q.options.map(o => answers.map(a => weightOf(a, o.key)))
        const runSums = answers.map((_, j) => per.reduce((s, xs) => s + xs[j], 0))
        const norm = per.map(xs => xs.map((v, j) => v / runSums[j]))
        const med = norm.map(median)
        const tot = med.reduce((s, x) => s + x, 0) || 1
        const p = med.map(x => x / tot)
        const spread = Math.max(...norm.map(xs => Math.max(...xs) - Math.min(...xs)))
        const lags = answers.map(a => a.lag_days).filter(l => Number.isInteger(l?.min) && Number.isInteger(l?.max) && l.min >= 0 && l.min <= l.max)
        const dates = answers.map(a => a.resolve_by).filter(d => realDate(d) && d >= asOf).sort()
        nodes.set(n, {
            q: n, p, spread,
            confidence: spread > SPREAD_LOW || answers.filter(a => a.confidence === 'low').length * 2 > answers.length ? 'low' : 'high',
            reasoning: answers[0].reasoning ?? null, base_rate: answers.find(a => a.base_rate)?.base_rate ?? null,
            lag: lags.length ? { min: Math.round(median(lags.map(l => l.min))), max: Math.round(median(lags.map(l => l.max))) } : null,
            resolve_by: dates.length ? dates[dates.length >> 1] : null,
            signposts: Object.fromEntries(q.options.map(o => [o.key, answers.map(a => a.signposts?.find(s => optionKey(q, s.option) === o.key)?.signpost).find(Boolean) ?? null])),
        })
    })
    return nodes
}

// ─── links for NEW nodes (code review 2026-11-23, Roy's "fix all"): an update or a rebuild that adds a question used to
// leave it with no links, so it never took part in spreading. One call, only for the new nodes. ───────────────────────

export const LINKS_SYSTEM = 'You link NEW questions into the house\'s situation network: questions about what happens next, each with options. '
    + 'Give only the LINKS that start or end on a question marked NEW: where one question\'s option, if it happens, makes an option of '
    + 'ANOTHER question more or less likely — a direct channel only, with its direction (raises / lowers), strength (small / medium / '
    + 'large), lag in days and why in one sentence. Each question names its LAYER: Macro, or a sector. Links may cross layers — '
    + 'macro → sector is the most common (a Fed hike raises "biotech funding dries up"), sector → sector happens (AI capex raises '
    + '"utilities sign power deals"), sector → macro is rarer (bank failures raise "the Fed cuts"). Only strong, direct channels you can '
    + 'explain in one sentence: fewer, stronger links. Not every pair is linked; none is fine. A question marked "why the trend X '
    + 'keeps going" or "what could break the trend X" is about the trend whose tree is X: link its options to that trend\'s question '
    + 'where they move it. Answer in the JSON schema.'

export function linksSchema() {
    const ref = { type: 'object', additionalProperties: false, required: ['question', 'option'], properties: { question: { type: 'integer' }, option: { type: 'string' } } }
    return { type: 'object', additionalProperties: false, required: ['links'], properties: { links: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['from', 'to', 'direction', 'strength', 'lag_days', 'why'],
        properties: { from: ref, to: ref, direction: { type: 'string', enum: ['raises', 'lowers'] }, strength: { type: 'string', enum: ['small', 'medium', 'large'] }, lag_days: lag, why: { type: 'string' } },
    } } } }
}

const optKey = (node_id, option) => `${node_id}|${option}`

/** The live nodes numbered, the new ones marked NEW, and a NEW option on an old question marked too. Pure. */
export function linksPrompt(nodes, newIds, newOptions = [], note = null) {
    const fresh = new Set(newIds)
    const freshOpt = new Set(newOptions.map(x => optKey(x.node_id, x.option)))
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const under = (n) => { const p = n.given ? byId.get(n.given.node_id) : null; return p ? `(only if "${p.question}" → ${p.options.find(o => o.key === n.given.option)?.label ?? n.given.option}) ` : '' }
    // A trend's cause or rival (trees §5.1) says which trend it is about: it is joined to it by links, not by the tree.
    const about = (n) => n.role === 'cause' && n.role_of ? ` · why the trend ${n.role_of} keeps going` : n.role === 'rival' && n.role_of ? ` · what could break the trend ${n.role_of}` : ''
    return [`THE QUESTIONS (${nodes.length}):`,
        ...nodes.map((n, i) => `${i + 1}. ${fresh.has(n.node_id) ? 'NEW ' : ''}[${layerName(layerOf(n))} · ${n.tree}${about(n)}] ${under(n)}${n.question}\n   options: ${n.options.map(o => `${o.key} = ${o.label}${freshOpt.has(optKey(n.node_id, o.key)) ? ' (NEW option)' : ''}`).join('; ')}`),
        '', newOptions.length
            ? "Give the links that start or end on a NEW question or a NEW option (an old question's other options keep the links they have)."
            : 'Give the links that start or end on a NEW question.', ...(note ? ['', note] : [])].join('\n')
}

/**
 * The links for `newIds` among the live `nodes` → `{ ok, links, cost_usd }`: each link from or to a new node, between two
 * different live nodes, on options that exist, its strength as a log-odds shift. `newOptions` (`[{ node_id, option }]`):
 * options ADDED to old questions — an option shapes the links from the day it exists (Roy, 2026-11-24), so it gets its
 * own. Never throws.
 */
export async function linksFor(nodes, newIds = [], newOptions = [], { note = null } = {}) {
    const live = nodes.filter(n => n.status === 'live')
    if ((!newIds?.length && !newOptions?.length) || live.length < 2) return { ok: true, links: [], cost_usd: 0 }
    let cost = 0, payer = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    try {
        const res = await _io.call({ ...callOf('links'), systemPrompt: LINKS_SYSTEM, user: linksPrompt(live, newIds, newOptions, note), schema: linksSchema(),
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
        const fresh = new Set(newIds)
        const freshOpt = new Set(newOptions.map(x => optKey(x.node_id, x.option)))
        const isNew = (n, option) => fresh.has(n.node_id) || freshOpt.has(optKey(n.node_id, option))
        const at = (k) => live[k - 1]
        const links = []
        for (const l of res?.data?.links ?? []) {
            const f = at(l.from?.question), t = at(l.to?.question)
            if (!f || !t || f.node_id === t.node_id || !(isNew(f, l.from?.option) || isNew(t, l.to?.option))) continue
            if (!f.options.some(o => o.key === l.from.option) || !t.options.some(o => o.key === l.to.option)) continue
            const shift = (STRENGTH_SHIFT[l.strength] ?? STRENGTH_SHIFT.small) * (l.direction === 'lowers' ? -1 : 1)
            const lag = Number.isInteger(l.lag_days?.min) && Number.isInteger(l.lag_days?.max) && l.lag_days.min >= 0 && l.lag_days.min <= l.lag_days.max ? l.lag_days : null
            links.push({ link_id: newId('link'), from: { node_id: f.node_id, option: l.from.option }, to: { node_id: t.node_id, option: l.to.option }, shift, lag, why: l.why ?? null, live: true })
        }
        // THE ONE LINK WRITER's rules on the model's answer (links.js): once a branch pair, one way.
        const c = checkLinks(links, { nodesById: new Map(live.map(n => [n.node_id, n])) })
        if (c.refused.length) logger.info(LOG, 'links refused by the writer', { refused: c.refused.map(r => r.reason) })
        return { ok: true, links: c.links, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'the links call failed', { error: err.message })
        return { ok: false, links: [], cost_usd: cost }
    }
}
