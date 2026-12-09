// THE SCENARIO READ (situation-network-layers.md §8.7 2; Roy, 2026-11-28): "what if China blockades Taiwan?". Any branch
// of the network (a question's option) is FIXED as happened — the question resolved to it, the follow-ups under its other
// answers gone — and everything is scored again over every path: the industries, the themes, the market, and the
// companies of the open parts, beside today's numbers. What moves, how much, and through what: the follow-ups now
// standing (their branch happened), the links out of it. Then ONE short call (Sonnet) writes the chain in plain words
// from those numbers only. Kept per head run and branch (a new run reads it again); nothing in the network changes.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { situationDb } from './sourceDb.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { modelFor } from './testModel.js'
import { latestRun, readRun } from './store.js'
import { resolve, dropOrphans } from './propagate.js'
import { scoreIndustries } from './industries.js'
import { effectsFromNodes } from './build.js'

const LOG = '[situation.scenario]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_scenario.md'), LOG)

export const SCENARIOS = 'situation_scenarios'
export const SCENARIO_MODEL = 'claude-sonnet-5-5', SCENARIO_EFFORT = 'low'
/** A target counts as MOVED by the scenario when its chance to win or lose shifts this much. */
export const MOVED_AT = 0.05
/** How many moved targets and companies the read keeps and shows the writer. */
export const MOVED_SHOWN = 12

const _deps = {
    db: () => situationDb(), head: async () => { const h = await latestRun(); return h ? readRun(h.run_id) : null },
    parts: async () => {
        const { PARTS } = await import('./companyParts.js')
        const { readCompany } = await import('./questionStore.js')
        const db = await situationDb()
        const parts = await db.collection(PARTS).find({ status: 'open' }, { projection: { _id: 0 } }).toArray()
        const cnodes = parts.length ? await readCompany({ parts: parts.map(p => p.key), status: ['live', 'resolved'] }, { db }) : []
        return { parts, cnodes }
    },
    scoreParts: async (...a) => (await import('./companyParts.js')).scoreParts(...a),
    // The companies' chains (absolute-odds.md): a company's row is its own move.
    partChains: async (parts) => (await import('./companyParts.js')).partChains(parts),
    call: (args) => callStructured(args), system: () => _prompt(),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const pctTxt = (p) => `${Math.round((p ?? 0) * 100)}%`

/** The nodes with one branch fixed as happened (on `on`): resolved to it, what can no longer happen dropped. Pure. */
export function fixBranch(nodes, node_id, option, on) {
    const r = resolve(nodes, node_id, option, { evidence: 'a scenario: taken as happened', on, by: 'scenario' })
    return dropOrphans(r).nodes
}

/** The targets each run is scored on: its rows' code, name and level. Pure. */
const targetsOf = (rows) => rows.map(r => ({ code: r.code, name: r.name, level: r.level }))

/** Two scorings of the same targets → the ones that moved, most first: `{ code, name, level, before, after, shift, toward }`. Pure. */
export function movedTargets(before, after, at = MOVED_AT) {
    const was = new Map(before.map(r => [r.code, r]))
    return after.map(r => {
        const b = was.get(r.code) ?? { p_win: 0, p_lose: 0 }
        const dWin = r.p_win - b.p_win, dLose = r.p_lose - b.p_lose
        return { code: r.code, name: r.name, level: r.level ?? null, before: { p_win: b.p_win, p_lose: b.p_lose }, after: { p_win: r.p_win, p_lose: r.p_lose },
            shift: Math.max(Math.abs(dWin), Math.abs(dLose)), toward: dWin - dLose >= 0 ? 'win' : 'lose', paths: (r.paths ?? []).slice(0, 3) }
    }).filter(x => x.shift >= at).sort((a, b) => b.shift - a.shift)
}

/** What the fixed branch sets going: its own effects, the follow-ups now standing, the links out of it. Pure. */
export function chainOf(head, node_id, option) {
    const node = (head?.nodes ?? []).find(n => n.node_id === node_id)
    const opt = node?.options.find(o => o.key === option)
    const byId = new Map((head?.nodes ?? []).map(n => [n.node_id, n]))
    const followUps = (head?.nodes ?? []).filter(n => n.status === 'live' && n.given?.node_id === node_id && n.given.option === option)
        .map(n => ({ node_id: n.node_id, question: n.question, options: n.options.map(o => ({ label: o.label, p: o.p })) }))
    const links = (head?.links ?? []).filter(l => l.live !== false && l.from?.node_id === node_id && l.from.option === option).map(l => {
        const to = byId.get(l.to.node_id)
        return { question: to?.question ?? l.to.node_id, label: to?.options.find(o => o.key === l.to.option)?.label ?? l.to.option, shift: l.shift ?? 0 }
    })
    return { question: node?.question ?? null, label: opt?.label ?? option, p: opt?.p ?? null, resolve_by: node?.resolve_by ?? null, effects: (opt?.effects ?? []).map(e => ({ code: e.code, direction: e.direction, bucket: e.bucket })), followUps, links }
}

/**
 * The numbers of a scenario → `{ ok, branch, moved, companies }` (code only; nothing saved). `parts`/`cnodes` the open
 * company parts and their questions (their companies scored the same way, before and after). Pure apart from
 * the company scoring's import.
 */
export async function scenarioNumbers(head, node_id, option, { parts = [], cnodes = [] } = {}) {
    const node = (head?.nodes ?? []).find(n => n.node_id === node_id)
    if (!node || node.status !== 'live') return { ok: false, reason: 'no such open question in the network' }
    if (!node.options.some(o => o.key === option)) return { ok: false, reason: `the question has no answer "${option}"` }
    const asOf = head.run?.as_of ?? null
    const targets = targetsOf(head.industries ?? [])
    const fixed = fixBranch(head.nodes, node_id, option, asOf)
    const before = scoreIndustries(head.nodes, head.links ?? [], effectsFromNodes(head.nodes), targets, { asOf })
    const after = scoreIndustries(fixed, head.links ?? [], effectsFromNodes(fixed), targets, { asOf })
    let companies = []
    if (parts.length) {
        const names = new Map()
        const fixedAll = fixBranch([...head.nodes, ...cnodes], node_id, option, asOf)
        const cFixed = fixedAll.filter(n => cnodes.some(c => c.node_id === n.node_id))
        const links = parts.flatMap(p => p.links ?? [])
        const chains = await _deps.partChains(parts)
        const b = await _deps.scoreParts(head, parts, cnodes, links, names, chains)
        const a = await _deps.scoreParts({ ...head, nodes: fixedAll.filter(n => !cnodes.some(c => c.node_id === n.node_id)) }, parts, cFixed, links, names, chains)
        const one = (m) => [...new Map([...m.values()].flat().map(r => [r.code, { ...r, name: r.symbol }])).values()]
        companies = movedTargets(one(b), one(a)).slice(0, MOVED_SHOWN)
    }
    return { ok: true, as_of: asOf, run_id: head.run?.run_id ?? null, branch: { node_id, option, ...chainOf(head, node_id, option) }, moved: movedTargets(before, after).slice(0, MOVED_SHOWN), companies }
}

export function scenarioSchema() {
    return { type: 'object', additionalProperties: false, required: ['chain', 'watch'], properties: { chain: { type: 'string' }, watch: { type: 'array', items: { type: 'string' } } } }
}

/** The writer's user turn: the branch, what it sets going, what moves and how much. Pure. */
export function scenarioPrompt(n) {
    const b = n.branch, mv = (x) => `${x.name}: win ${pctTxt(x.before.p_win)} → ${pctTxt(x.after.p_win)}, lose ${pctTxt(x.before.p_lose)} → ${pctTxt(x.after.p_lose)}`
    return [`AS-OF: ${n.as_of}. THE SCENARIO: "${b.question}" → ${b.label} (the network gives it ${pctTxt(b.p)} today${b.resolve_by ? `, decided by ${b.resolve_by}` : ''}), taken as HAPPENED.`, '',
        `ITS OWN EFFECTS (${b.effects.length}): ${b.effects.map(e => `${e.code} ${e.direction} ${e.bucket}`).join(', ') || 'none mapped'}`,
        `THE FOLLOW-UPS NOW STANDING (${b.followUps.length}):`, ...b.followUps.map(f => `- "${f.question}": ${f.options.map(o => `${o.label} ${pctTxt(o.p)}`).join(', ')}`),
        `THE LINKS OUT OF IT (${b.links.length}):`, ...b.links.map(l => `- makes "${l.question}" → ${l.label} ${l.shift >= 0 ? 'more' : 'less'} likely`), '',
        `WHAT MOVES (industries, themes, the market; before → after) (${n.moved.length}):`, ...n.moved.map(x => `- ${mv(x)}`),
        ...(n.companies.length ? [`THE COMPANIES IN THE OPEN PARTS THAT MOVE (${n.companies.length}):`, ...n.companies.map(x => `- ${mv(x)}`)] : [])].join('\n')
}

/**
 * The read → `{ ok, ...numbers, chain, watch, cost_usd, cached }`. From the store when this head run already read the
 * branch; else the numbers, the writer, saved. The writer failing leaves the numbers with no chain, said. Never throws.
 */
export async function scenarioRead(node_id, option, { head = null } = {}) {
    try {
        const h = head ?? await _deps.head()
        if (!h) return { ok: false, reason: 'the network has not been built yet' }
        const db = await _deps.db()
        const _id = `${h.run?.run_id}|${node_id}|${option}`
        const kept = await db.collection(SCENARIOS).findOne({ _id }, { projection: { _id: 0 } })
        if (kept) return { ...kept, cached: true }
        const { parts, cnodes } = await _deps.parts().catch(() => ({ parts: [], cnodes: [] }))
        const n = await scenarioNumbers(h, node_id, option, { parts, cnodes })
        if (!n.ok) return n
        let cost = 0, payer = null, chain = null, watch = [], gap = null
        try { payer = await _deps.payer() } catch { /* unbooked */ }
        try {
            const res = await _deps.call({ model: modelFor(SCENARIO_MODEL), effort: SCENARIO_EFFORT, systemPrompt: _deps.system(), user: scenarioPrompt(n), schema: scenarioSchema(),
                onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) } })
            chain = clean(res?.data?.chain, 1500) || null
            watch = (res?.data?.watch ?? []).map(w => clean(w, 200)).filter(Boolean).slice(0, 3)
            if (!chain) gap = 'the chain was not written'
        } catch (err) { gap = `the chain was not written: ${err.message}`; logger.warn(LOG, 'the scenario writer failed', { error: err.message }) }
        const out = { ok: true, ...n, chain, watch, gap, cost_usd: cost, read_on: new Date().toISOString() }
        if (chain) await db.collection(SCENARIOS).replaceOne({ _id }, { _id, ...out }, { upsert: true })
        return { ...out, cached: false }
    } catch (err) {
        logger.warn(LOG, 'the scenario read failed', { error: err.message })
        return { ok: false, reason: err.message }
    }
}
