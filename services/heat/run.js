// HEATING UP · COOLING DOWN — THE RUN (docs/design/heating-cooling.md §4): gather both levels (gather.js); the research
// model judges each level apart, like with like — the GROUPS only when a network run is new since the last judgement
// (else the last judgement is carried), the COMPANIES every day; code checks each hand-in (model.js) and the day's doc is
// saved (store.js). Headless. The judging loop is the house's shared one (houseJudge.js).

import { randomUUID } from 'crypto'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader } from '../agentUtils.js'
import { resolveStreamFn } from '../llmModels.js'
import { modelFor } from '../situation/models.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { runJudge } from '../houseJudge.js'
import { gatherGroups, gatherCompanies, groupText, companyText } from './gather.js'
import { checkGroups, checkCompanies } from './model.js'
import { saveHeat, latestHeat } from './store.js'
import { logger } from '../logger.service.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const LOG = '[heat]'
const _prompt = makePromptLoader(join(__dirname, '../../prompts/heat.md'), LOG)

/** The house's research model — the same that judges For today (Roy, 2026-12-08). */
export const RUN_MODEL = modelFor('heating')
export const AGENT = 'heat'
// GUARDS on a runaway, not limits (Roy, 2026-12-07).
export const MAX_ROUNDS = 10
export const MAX_SUBMITS = 6

const listOf = (item) => ({ type: 'array', description: 'ranked: the strongest first', items: item })
const why = { type: 'string', description: 'for users: what is moving and why — plain, one or two sentences, no prices or percentages' }

export const GROUPS_SPEC = {
    name: 'submit_heat_groups',
    description: 'Hand in the GROUPS heating up and cooling down, each ranked, each with the window that moves, the side of the case and one plain line — or neither with none_why. Code checks it and saves it; a refusal says what to fix.',
    input_schema: { type: 'object', properties: {
        heating: listOf({ type: 'object', required: ['key', 'window', 'side', 'line'], properties: { key: { type: 'string', description: 'the code after "##"' }, window: { type: 'string', enum: ['near', 'far'] }, side: { type: 'string', enum: ['win', 'lose'] }, line: why } }),
        cooling: listOf({ type: 'object', required: ['key', 'window', 'side', 'line'], properties: { key: { type: 'string' }, window: { type: 'string', enum: ['near', 'far'] }, side: { type: 'string', enum: ['win', 'lose'] }, line: why } }),
        none_why: { type: 'string', description: 'nothing either way: why' },
    } },
}

export const COMPANIES_SPEC = {
    name: 'submit_heat_companies',
    description: 'Hand in the COMPANIES heating up and cooling down, each ranked, each with the horizon, what moves (trade, setup or both) and one plain line — or neither with none_why. Code checks it and saves it; a refusal says what to fix.',
    input_schema: { type: 'object', properties: {
        heating: listOf({ type: 'object', required: ['symbol', 'horizon', 'what', 'line'], properties: { symbol: { type: 'string' }, horizon: { type: 'string', description: 'h1, h2, …' }, what: { type: 'string', enum: ['trade', 'setup', 'both'] }, line: why } }),
        cooling: listOf({ type: 'object', required: ['symbol', 'horizon', 'what', 'line'], properties: { symbol: { type: 'string' }, horizon: { type: 'string' }, what: { type: 'string', enum: ['trade', 'setup', 'both'] }, line: why } }),
        none_why: { type: 'string', description: 'nothing either way: why' },
    } },
}

let _busy = false
/** Test seam. */
export function _resetBusy() { _busy = false }

const _deps = {
    groups: () => gatherGroups(),
    companies: () => gatherCompanies(),
    last: () => latestHeat(),
    stream: (args) => { const r = resolveStreamFn(RUN_MODEL); return r.streamFn({ model: r.model, ...args }) },
    system: () => _prompt(),
    save: (d) => saveHeat(d),
    names: async (syms) => {
        const { getEngineDb } = await import('../engineDb.js')
        const rows = await (await getEngineDb()).collection('gics_companies').find({ symbol: { $in: syms }, stale: { $ne: true }, duplicate_of: null }, { projection: { _id: 0, symbol: 1, name: 1 } }).toArray()
        return new Map(rows.map(r => [r.symbol, r.name]))
    },
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, AGENT, { monitor: true }),
    now: () => new Date(),
}

/** The judge's page for one level. Pure. */
export function pageOf(level, { date, run, blocks }) {
    const head = level === 'groups'
        ? `GROUPS — ${date}. ${blocks.length} sectors, industries and themes, from the house's runs (the latest of ${run?.as_of ?? '—'}). Odds as "win / lose".`
        : `COMPANIES — ${date}. ${blocks.length} companies with a BUY or SELL trade; their setups ride in their blocks.`
    return [head, ...blocks.map(level === 'groups' ? groupText : companyText)].join('\n\n')
}

/** Run the day's heat → `{ ok, heat, cost_usd }` or `{ ok: false, reason, cost_usd }`. Never throws. */
export async function runHeat(deps = _deps) {
    if (_busy) return { ok: false, reason: 'a run is in flight', cost_usd: 0 }
    _busy = true
    let cost = 0
    const started = deps.now()
    const date = started.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    try {
        let payer = null
        try { payer = await deps.payer() } catch { /* unbooked */ }
        const usage = (part) => (u, m = RUN_MODEL) => { const c = calcCost(m, u); cost += c; part.cost += c; if (payer) Promise.resolve(deps.record(payer, m, u)).catch(() => {}) }
        const judge = async (level, page, spec, check) => {
            const part = { cost: 0 }
            const j = await runJudge({ stream: deps.stream, system: deps.system(), spec, opening: page, check, accept: async (v) => v,
                saidOf: (v) => `Saved: ${v.items.length} listed.`, maxSubmits: MAX_SUBMITS, maxRounds: MAX_ROUNDS, onUsage: usage(part), log: LOG })
            if (!j.value) return { ok: false, reason: `${level}: ${j.error ? `the run broke off: ${j.error}` : j.fatal ?? (j.submits ? 'every hand-in was refused' : 'he handed in nothing')}` }
            return { ok: true, value: { ...j.value, made_at: deps.now().toISOString(), model: RUN_MODEL, cost_usd: part.cost } }
        }
        const [g, c, last] = await Promise.all([deps.groups(), deps.companies(), Promise.resolve(deps.last()).catch(() => null)])
        // THE GROUPS: judged only on a network run newer than the last judgement's (§4) — else carried.
        let groups = null
        if (g.run && last?.groups?.run_id === g.run.run_id) groups = { ...last.groups, carried: true }
        else if (g.run && g.blocks.length) {
            const r = await judge('groups', pageOf('groups', { date, run: g.run, blocks: g.blocks }), GROUPS_SPEC, (d) => checkGroups(d, { blocks: g.blocks }))
            if (!r.ok) return { ok: false, reason: r.reason, cost_usd: cost }
            groups = { run_id: g.run.run_id, as_of: g.run.as_of, ...r.value }
        }
        // THE COMPANIES: every day.
        let companies = null
        if (c.blocks.length) {
            const r = await judge('companies', pageOf('companies', { date, blocks: c.blocks }), COMPANIES_SPEC, (d) => checkCompanies(d, { blocks: c.blocks }))
            if (!r.ok) return { ok: false, reason: r.reason, cost_usd: cost }
            const names = r.value.items.length ? await Promise.resolve(deps.names?.(r.value.items.map(x => x.symbol)) ?? new Map()).catch(() => new Map()) : new Map()
            companies = { ...r.value, items: r.value.items.map(x => ({ ...x, name: names.get(x.symbol) ?? null })), skipped: c.skipped }
        } else if (c.skipped.length) return { ok: false, reason: `companies unread: ${c.skipped.length}`, cost_usd: cost }
        const saved = await deps.save({ id: `heat_${randomUUID()}`, date, made_at: started.toISOString(), groups, companies, cost_usd: cost })
        logger.info(LOG, 'run done', { date, groups: groups ? (groups.carried ? 'carried' : groups.items.length) : null, companies: companies?.items.length ?? null, cost_usd: cost.toFixed(3), secs: Math.round((deps.now() - started) / 1000) })
        return { ok: true, heat: saved.value, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'the run failed', { error: err.message })
        return { ok: false, reason: err.message, cost_usd: cost }
    } finally {
        _busy = false
    }
}
