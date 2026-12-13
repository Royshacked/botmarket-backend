// THE NETWORK'S OWN FLAGS (situation-network-layers.md §8.7; Roy, 2026-11-28: "the network identifies something and flags
// it"). Weekly, after a scheduled run (watch.js), stored; how they are shown — to Roy now, to users later — is the UI's.
// Seven kinds, each with what moved it:
//   move     — an industry, theme, market target or company whose chance to win or lose moved ≥ MOVE_AT since last
//              week, called or not ("20% → 40% is a big jump though it is no call"): "moving toward a win / a loss",
//              with the branches whose odds moved it;
//   jump     — a branch whose odds rose ≥ JUMP_AT in a week and that reaches WIDE (many targets, or the market);
//   woken    — a dormant branch whose signpost fired this week (the early warning, as a flag);
//   heat     — a theme heating up (layers §8.7 3; added when built);
//   below    — an industry flagged from below (the company flags of the week);
//   crisis   — the market or a sector: its chance of a LARGE fall (the row's `tail`, industries.TAIL_AT) at or past
//              TAIL_AT, or up TAIL_RISE in a week (coverage §6, Roy 2026-11-30), with the paths carrying it;
//   upside   — the same for a large rise;
//   building — what is BUILDING on any contract, up or down, JUDGED by a model over its series and checked by code
//              (building.js, docs/design/building.md, Roy 2026-12-07) — it writes its own line.
// Code finds them; ONE short call (Sonnet) writes a sentence for each from the numbers only. A branch flag's full chain
// is the scenario read (scenario.js), on demand.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { situationDb } from '../house/sourceDb.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { callOf } from '../network/models.js'
import { readRun, listRuns } from './store.js'
import { callSide } from './industries.js'
import { MARKET_LEVEL, SECTOR_LEVEL, isOutput } from './entities.js'

const LOG = '[situation.flags]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_flags.md'), LOG)

export const NETWORK_FLAGS = 'situation_network_flags'
/** A big move (Roy): this many points of the chance to win or lose, since the week before. */
export const MOVE_AT = 0.15
/** A branch's odds jumping this much in a week… */
export const JUMP_AT = 0.10
/** …and reaching this many targets (or any of the market) counts as wide. */
export const WIDE_AT = 4
/** The run a week's flags compare with: the latest at least this many days before. */
export const WEEK_GAP_DAYS = 6
export const FLAG_KINDS = Object.freeze(['move', 'jump', 'woken', 'heat', 'below', 'crisis', 'upside', 'building'])
/** A tail flag (coverage §6): the chance of a large move at or past this… */
export const TAIL_AT = 0.25
/** …or up this much since the week before. Both provisional: set from the first dev weeks. */
export const TAIL_RISE = 0.10
/** The rows the tail flags read: the market and the sectors (the broad picture; an industry's tail is its own move). */
export const TAIL_LEVELS = Object.freeze([MARKET_LEVEL, SECTOR_LEVEL])

const _deps = {
    db: () => situationDb(), read: (id) => readRun(id), runs: () => listRuns({ limit: 60 }),
    companyFlags: async (asOf) => { const { readFlags } = await import('./companyFlags.js'); const { weekStart } = await import('../house/companyLook.js'); return readFlags(weekStart(asOf)) },
    basketNames: async () => (await import('../house/companyLook.js')).readBasketNames(),
    signalName: async () => (await import('./companyFlags.js')).signalName,
    parts: async () => { const { PARTS } = await import('./companyParts.js'); return (await situationDb()).collection(PARTS).find({ status: 'open' }, { projection: { _id: 0, key: 1, scores: 1, scores_prev: 1, scores_week: 1 } }).toArray() },
    call: (args) => callStructured(args), system: () => _prompt(),
    building: async (ctx) => (await import('./building.js')).buildingFlags(ctx),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const daysBetween = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5

/**
 * The run a week before `head` IN THE SAME NETWORK (Roy, 2026-11-30): `head`'s line back through `parent_run_id` to the
 * build it came from — a build starts a new network, so a move measured across one compares two sets of questions, not
 * a change (the dev weekly after that day's build flagged 62 "moves"). The latest run of the line at least WEEK_GAP_DAYS
 * older; a network younger than that compares with its build; a build compares with nothing. Runs from before
 * `parent_run_id` was listed: the latest run at least WEEK_GAP_DAYS older, as before. Pure.
 */
export function weekBefore(runs, head) {
    if (head.kind === 'build') return null
    const byId = new Map(runs.map(r => [r.run_id, r])), line = []
    for (let id = head.parent_run_id, seen = new Set(); id && byId.has(id) && !seen.has(id); id = byId.get(id).parent_run_id) {
        seen.add(id)
        line.push(byId.get(id))
        if (byId.get(id).kind === 'build') break
    }
    if (!line.length) return runs.filter(r => r.run_id !== head.run_id && daysBetween(r.as_of, head.as_of) >= WEEK_GAP_DAYS).sort((a, b) => b.as_of.localeCompare(a.as_of))[0] ?? null
    return line.find(r => daysBetween(r.as_of, head.as_of) >= WEEK_GAP_DAYS) ?? line.at(-1)
}

/**
 * MOVES: rows (industries, themes, the market; or companies) whose chance to win or lose moved ≥ MOVE_AT → flags, the
 * biggest first, each with the paths whose branch odds moved most (`prevNodes`/`nodes`: the two runs' questions). Pure.
 */
export function moveFlags(prevRows, rows, { prevNodes = [], nodes = [], kind = 'target' } = {}) {
    const was = new Map(prevRows.map(r => [r.code, r]))
    const pOf = (list, id, key) => list.find(n => n.node_id === id)?.options.find(o => o.key === key)?.p ?? null
    const out = []
    for (const r of rows) {
        const b = was.get(r.code)
        if (!b) continue
        const dWin = r.p_win - b.p_win, dLose = r.p_lose - b.p_lose
        const shift = Math.max(Math.abs(dWin), Math.abs(dLose))
        if (shift < MOVE_AT) continue
        const drivers = [...(r.paths ?? []), ...(b.paths ?? [])].map(p => {
            const now = pOf(nodes, p.node_id, p.option), then = pOf(prevNodes, p.node_id, p.option)
            return { node_id: p.node_id, option: p.option, question: p.question, label: p.label, helps: p.weight >= 0, moved: now != null && then != null ? now - then : null }
        }).filter((d, i, a) => d.moved != null && Math.abs(d.moved) >= 0.03 && a.findIndex(x => x.node_id === d.node_id && x.option === d.option) === i)
            .sort((x, y) => Math.abs(y.moved) - Math.abs(x.moved)).slice(0, 3)
        out.push({ kind: 'move', target: kind, code: r.code, name: r.name, level: r.level ?? null, from: { p_win: b.p_win, p_lose: b.p_lose }, to: { p_win: r.p_win, p_lose: r.p_lose },
            shift, toward: dWin - dLose >= 0 ? 'win' : 'lose', called: callSide(r) != null, drivers })
    }
    return out.sort((a, b) => b.shift - a.shift)
}

/** JUMPS: a live branch up ≥ JUMP_AT in a week that reaches wide (≥ WIDE_AT targets, or the market). Pure. */
export function jumpFlags(prevNodes, nodes) {
    const isIndex = (code) => isOutput({ code })
    const was = new Map(prevNodes.map(n => [n.node_id, n]))
    const out = []
    for (const n of nodes.filter(x => x.status === 'live')) {
        const b = was.get(n.node_id)
        if (!b) continue
        for (const o of n.options) {
            const then = b.options.find(x => x.key === o.key)?.p
            if (then == null || o.p - then < JUMP_AT) continue
            const codes = (o.effects ?? []).map(e => String(e.code))
            if (codes.length < WIDE_AT && !codes.some(isIndex)) continue
            out.push({ kind: 'jump', node_id: n.node_id, option: o.key, question: n.question, label: o.label, from: then, to: o.p, reach: codes.length, market: codes.filter(isIndex) })
        }
    }
    return out.sort((a, b) => (b.to - b.from) - (a.to - a.from))
}

/**
 * CRISIS / UPSIDE (coverage §6): a market or sector row whose chance of a LARGE fall (crisis) or rise (upside) — its
 * `tail`, near and far — is at or past TAIL_AT, or rose TAIL_RISE since the week before (`prevRows`, may be empty).
 * Each names the paths carrying it (the row's top paths that way). A row from before the tails has none. Pure.
 */
export function tailFlags(prevRows, rows) {
    const was = new Map(prevRows.map(r => [r.code, r]))
    const out = []
    for (const r of rows.filter(x => TAIL_LEVELS.includes(x.level))) {
        for (const w of ['near', 'far']) {
            const x = w === 'near' ? r : r.far, b = w === 'near' ? was.get(r.code) : was.get(r.code)?.far
            if (!x?.tail) continue
            for (const [kind, side, sign] of [['crisis', 'p_lose', -1], ['upside', 'p_win', 1]]) {
                const now = x.tail[side], then = b?.tail?.[side] ?? null
                const rose = then != null ? now - then : null
                if (now < TAIL_AT && !(rose != null && rose >= TAIL_RISE)) continue
                const paths = (x.paths ?? []).filter(p => Math.sign(p.weight) === sign).slice(0, 3).map(p => ({ node_id: p.node_id, option: p.option, question: p.question, label: p.label, weight: p.weight }))
                out.push({ kind, code: r.code, name: r.name, level: r.level, window: w, p: now, from: then, rose, paths })
            }
        }
    }
    return out.sort((a, b) => b.p - a.p)
}

/** WOKEN: dormant branches whose signpost fired since `since`. Pure. */
export function wokenFlags(nodes, since) {
    return nodes.filter(n => n.status === 'live').flatMap(n => (n.woken ?? []).filter(w => w.on && w.on > since).map(w => {
        const o = n.options.find(x => x.key === w.option)
        return { kind: 'woken', node_id: n.node_id, option: w.option, question: n.question, label: o?.label ?? w.option, p: o?.p ?? null, evidence: clean(w.evidence, 300), reach: (o?.effects ?? []).length }
    }))
}

/** BELOW: the week's industries flagged from below by the company flags, the signals by name. Pure. */
export function belowFlags(companyFlags, names = new Map(), signalName = (s) => s) {
    return (companyFlags?.from_below ?? []).map(f => ({ kind: 'below', basket: f.basket, name: names.get(f.basket) ?? f.basket,
        signals: (f.signals ?? []).map(s => ({ signal: signalName(s.signal), showing: s.showing.length, of: s.on_file, share: s.share, companies: s.showing.slice(0, 8) })) }))
}

/** HEAT: the week's themes heating up (companyFlags.themeHeat), the signals by name. Pure. */
export function heatFlags(companyFlags, signalName = (s) => s) {
    return (companyFlags?.heat ?? []).map(h => ({ kind: 'heat', code: h.code, name: h.name,
        signals: (h.signals ?? []).map(s => ({ signal: signalName(s.signal), showing: s.showing.length, of: s.on_file, share: s.share, companies: s.showing.slice(0, 8) })) }))
}

export function flagsSchema() {
    return { type: 'object', additionalProperties: false, required: ['lines'], properties: { lines: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['flag', 'line'], properties: { flag: { type: 'integer' }, line: { type: 'string' } } } } } }
}

/** The writer's user turn: each flag numbered with its numbers. Pure. */
export function flagsPrompt(flags, asOf) {
    const p = (x) => `${Math.round((x ?? 0) * 100)}%`
    const line = (f) => {
        if (f.kind === 'move') return `${f.target === 'company' ? 'company' : f.level ?? 'target'} ${f.name}: win ${p(f.from.p_win)} → ${p(f.to.p_win)}, lose ${p(f.from.p_lose)} → ${p(f.to.p_lose)}${f.called ? ' (a call)' : ' (no call)'}; moved by: ${f.drivers.map(d => `"${d.question}" → ${d.label} ${d.moved >= 0 ? 'up' : 'down'} ${p(Math.abs(d.moved))} (${d.helps ? 'helps' : 'hurts'} it)`).join('; ') || 'its paths shifted'}`
        if (f.kind === 'jump') return `branch "${f.question}" → ${f.label}: ${p(f.from)} → ${p(f.to)} in a week; it reaches ${f.reach} targets${f.market.length ? `, the market (${f.market.join(', ')})` : ''}`
        if (f.kind === 'woken') return `dormant branch "${f.question}" → ${f.label} (${p(f.p)}): its signpost fired — ${f.evidence}`
        if (f.kind === 'below') return `industry ${f.name} flagged from below: ${f.signals.map(s => `${s.signal} at ${s.showing} of ${s.of} companies`).join('; ')}`
        if (f.kind === 'crisis' || f.kind === 'upside') return `${f.kind === 'crisis' ? 'CRISIS POSSIBLE' : 'UPSIDE BUILDING'} — ${f.level} ${f.name}, ${f.window === 'near' ? 'next 6 months' : '6–24 months out'}: chance of a large ${f.kind === 'crisis' ? 'fall' : 'rise'} ${p(f.p)}${f.from != null ? ` (a week ago ${p(f.from)})` : ''}; carried by: ${f.paths.map(x => `"${x.question}" → ${x.label}`).join('; ') || 'its paths'}`
        if (f.kind === 'heat') return `THEME ${f.name} heating up — its members far above the theme's own usual: ${f.signals.map(s => `${s.signal} at ${s.showing} of ${s.of} members (${s.companies.join(', ')})`).join('; ')}`
        return `${f.kind}: ${f.name ?? ''} ${f.why ?? ''}`
    }
    return [`AS-OF: ${asOf}. THE FLAGS (${flags.length}):`, ...flags.map((f, i) => `${i + 1}. [${f.kind}] ${line(f)}`), '', 'One line for each.'].join('\n')
}

/**
 * What a company part's scores are measured against for a big move → the week's weekly score while the daily score has
 * moved on from it (companyParts.scoreDaily, 2026-12-08), else last week's (`scores_prev`); null with neither. Pure.
 */
export function moveBase(p) {
    if (p?.scores_week?.rows?.length && p.scores_week.as_of !== p.scores?.as_of) return p.scores_week
    return p?.scores_prev ?? null
}

/**
 * The week's flags for run `run_id` → `{ ok, flags, cost_usd }`, saved under the run (a rerun replaces them). Code
 * finds them; one call writes a line for each (failing: the flags without lines, said). Never throws.
 */
export async function weeklyFlags(run_id, { write = true } = {}) {
    try {
        const head = await _deps.read(run_id)
        if (!head) return { ok: false, reason: 'no such run' }
        const asOf = head.run.as_of
        const prevMeta = weekBefore(await _deps.runs(), { run_id, as_of: asOf, kind: head.run.kind, parent_run_id: head.run.parent_run_id ?? null })
        const prev = prevMeta ? await _deps.read(prevMeta.run_id) : null
        const names = new Map([...(await _deps.basketNames().catch(() => new Map())), ...(head.industries ?? []).map(r => [`${r.level}:${r.code}`, r.name])])
        const flags = []
        if (prev) {
            flags.push(...moveFlags(prev.industries ?? [], head.industries ?? [], { prevNodes: prev.nodes, nodes: head.nodes }))
            flags.push(...jumpFlags(prev.nodes ?? [], head.nodes ?? []))
        }
        // The tails read this week's rows alone too: a first week (no run a week before) still flags a high chance.
        flags.push(...tailFlags(prev?.industries ?? [], head.industries ?? []))
        flags.push(...wokenFlags(head.nodes ?? [], prev?.run?.as_of ?? asOf))
        const cf = await _deps.companyFlags(asOf).catch(() => null), sn = await _deps.signalName().catch(() => (s) => s)
        flags.push(...heatFlags(cf, sn), ...belowFlags(cf, names, sn))
        // The companies in the open parts: their scores against the week's start — this week's weekly score while the daily
        // score moves on from it (companyParts.scoreDaily, 2026-12-08), last week's (scores_prev) on the weekly run's day.
        for (const p of await _deps.parts().catch(() => [])) {
            const base = moveBase(p)
            if (!base?.rows?.length) continue
            flags.push(...moveFlags(base.rows.map(r => ({ ...r, name: r.symbol })), (p.scores?.rows ?? []).map(r => ({ ...r, name: r.symbol })), { kind: 'company' }).map(f => ({ ...f, part: p.key })))
        }
        let cost = 0, gap = null
        // WHAT IS BUILDING, on every contract (building.js): judged and checked there, each with its own line.
        const built = write ? await Promise.resolve(_deps.building({ asOf, run_id })).catch(err => ({ flags: [], gaps: [`what is building was not read: ${err.message}`], cost_usd: 0 })) : { flags: [], gaps: [], cost_usd: 0 }
        cost += built.cost_usd ?? 0
        if (write && flags.length) {
            let payer = null
            try { payer = await _deps.payer() } catch { /* unbooked */ }
            try {
                const res = await _deps.call({ ...callOf('risk_flags'), systemPrompt: _deps.system(), user: flagsPrompt(flags, asOf), schema: flagsSchema(),
                    onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) } })
                for (const l of res?.data?.lines ?? []) if (flags[l.flag - 1]) flags[l.flag - 1].line = clean(l.line, 400)
            } catch (err) { gap = `the lines were not written: ${err.message}` }
        }
        flags.push(...(built.flags ?? []))
        if (built.gaps?.length) gap = [gap, ...built.gaps].filter(Boolean).join('; ')
        const doc = { _id: run_id, run_id, as_of: asOf, compared_with: prevMeta?.run_id ?? null, flags, counts: Object.fromEntries(FLAG_KINDS.map(k => [k, flags.filter(f => f.kind === k).length])), gap, cost_usd: cost, at: new Date().toISOString() }
        await (await _deps.db()).collection(NETWORK_FLAGS).replaceOne({ _id: run_id }, doc, { upsert: true })
        return { ok: true, ...doc }
    } catch (err) {
        logger.warn(LOG, 'the weekly flags failed', { error: err.message })
        return { ok: false, reason: err.message }
    }
}

/** The latest week's flags (or a run's). */
export async function readNetworkFlags(run_id = null) {
    const db = await _deps.db()
    return run_id ? db.collection(NETWORK_FLAGS).findOne({ _id: run_id }, { projection: { _id: 0 } }) : db.collection(NETWORK_FLAGS).find({}, { projection: { _id: 0 } }).sort({ as_of: -1, at: -1 }).limit(1).next()
}
