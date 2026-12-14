// TODAY — THE RUN (docs/design/today-list.md §4): gather every covered company's chain (gather.js), one call on the
// house's research model judges which are worth a user's attention today, code checks the hand-in (model.js) and saves
// the day's list (store.js). Headless: no desk, no chat. Delivery is the caller's (layer.js).

import { randomUUID } from 'crypto'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader } from '../agentUtils.js'
import { runJudge } from '../houseJudge.js'
import { resolveStreamFn } from '../llmModels.js'
import { modelFor } from '../network/models.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { gatherToday, marketText, blockText } from './gather.js'
import { checkPicks } from './model.js'
import { saveList } from './store.js'
import { logger } from '../logger.service.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const LOG = '[today]'
const _prompt = makePromptLoader(join(__dirname, '../../prompts/today.md'), LOG)

/** The house's research model (Prometheus's and Proteus's — Luna). */
export const RUN_MODEL = modelFor('today')
export const AGENT = 'today'
// GUARDS on a runaway, not limits (Roy, 2026-12-07): each refusal names one fix.
export const MAX_ROUNDS = 10
export const MAX_SUBMITS = 6

export const SUBMIT_SPEC = {
    name: 'submit_today',
    description: 'Hand in TODAY\'S LIST: the companies worth a user\'s attention today, most worth it first, each with the horizon it is about and one plain line — or no picks with none_why. Code checks it (only today\'s companies, once each, a real horizon, a line with no prices, percentages or house jargon) and saves it; a refusal says what to fix.',
    input_schema: {
        type: 'object', properties: {
            picks: { type: 'array', description: 'ranked: the first is the most worth attention today', items: { type: 'object', required: ['symbol', 'horizon', 'line'], properties: {
                symbol: { type: 'string' }, horizon: { type: 'string', description: 'h1, h2, … — the horizon of its trade the pick is about' },
                line: { type: 'string', description: 'for users: what is happening and why it matters today — plain, one or two sentences, no prices or percentages' },
            } } },
            none_why: { type: 'string', description: 'no picks: why nothing is for today' },
        },
    },
}

let _busy = false
/** Test seam. */
export function _resetBusy() { _busy = false }

const _deps = {
    gather: () => gatherToday(),
    stream: (args) => { const r = resolveStreamFn(RUN_MODEL); return r.streamFn({ model: r.model, ...args }) },
    system: () => _prompt(),
    save: (d) => saveList(d),
    // The companies' names for the rows (the engine's GICS list) — a failed read leaves the ticker alone.
    names: async (syms) => {
        const { getEngineDb } = await import('../engineDb.js')
        const rows = await (await getEngineDb()).collection('gics_companies').find({ symbol: { $in: syms }, stale: { $ne: true }, duplicate_of: null }, { projection: { _id: 0, symbol: 1, name: 1 } }).toArray()
        return new Map(rows.map(r => [r.symbol, r.name]))
    },
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, AGENT, { monitor: true }),
    now: () => new Date(),
}

/** The judge's page: the market, then every block. Pure. */
export function openingText({ today, view, blocks }) {
    return [`TODAY: ${today}. ${blocks.length} covered companies with a live setup.`, '', marketText(view), '', ...blocks.map(blockText)].join('\n\n')
}

/**
 * The picks a RE-MADE list no longer has, each with why (code's words) → `[{ symbol, why }]`. `blocks` the names still with
 * a live BUY / SELL setup. Pure.
 */
export function droppedOf(prev, picks, blocks) {
    const now = new Set((picks ?? []).map(p => p.symbol)), live = new Set((blocks ?? []).map(b => b.symbol))
    return (prev?.picks ?? []).filter(p => !now.has(p.symbol)).map(p => ({ symbol: p.symbol,
        why: live.has(p.symbol) ? 'no longer among today\'s picks' : 'the house no longer has a live buy or sell plan on it' }))
}

/**
 * Run today's list → `{ ok, list, cost_usd }` or `{ ok: false, reason, cost_usd }`. Never throws. `prev`: the day's list
 * this one RE-MAKES (layer.js, when its inputs changed) — the new one carries its version and the picks it dropped.
 */
export async function runToday(deps = _deps, { prev = null } = {}) {
    if (_busy) return { ok: false, reason: 'a run is in flight', cost_usd: 0 }
    _busy = true
    let cost = 0
    const started = deps.now()
    try {
        const g = await deps.gather()
        const again = prev?.date === g.today ? prev : null
        const base = { id: `today_${randomUUID()}`, date: g.today, made_at: started.toISOString(), model: RUN_MODEL, gathered: g.blocks.map(b => b.symbol), skipped: g.skipped,
            inputs: g.inputs ?? null, version: (again?.version ?? 1) + (again ? 1 : 0), first_made_at: again?.first_made_at ?? again?.made_at ?? started.toISOString() }
        // Nothing gathered because prices went unread (review 2026-12-08: FMP down at 10:00 saved the day empty, for
        // good): a failure, so the layer tries again. Every name skipped for its bars → nothing was really asked.
        if (!g.blocks.length && g.skipped.length) return { ok: false, reason: `prices unread for ${g.skipped.length} name(s)`, cost_usd: 0 }
        if (!g.blocks.length) {
            const saved = await deps.save({ ...base, model: 'code', picks: [], none_why: 'no covered company has a live setup today', dropped: droppedOf(again, [], []), cost_usd: 0 })
            return { ok: true, list: saved.value, cost_usd: 0 }
        }
        let payer = null
        try { payer = await deps.payer() } catch { /* unbooked */ }
        const onUsage = (usage, m = RUN_MODEL) => { cost += calcCost(m, usage); if (payer) Promise.resolve(deps.record(payer, m, usage)).catch(() => {}) }
        // The shared judge (houseJudge.js): he hands in, the check refuses or the list is saved.
        const j = await runJudge({
            stream: deps.stream, system: deps.system(), spec: SUBMIT_SPEC, opening: openingText({ today: g.today, view: g.view, blocks: g.blocks }),
            check: (draft) => checkPicks(draft, { blocks: g.blocks }),
            accept: async (value) => {
                const names = value.picks.length ? await Promise.resolve(deps.names?.(value.picks.map(p => p.symbol)) ?? new Map()).catch(() => new Map()) : new Map()
                const picks = value.picks.map(p => ({ ...p, name: names.get(p.symbol) ?? null }))
                return (await deps.save({ ...base, ...value, picks, dropped: droppedOf(again, picks, g.blocks), cost_usd: cost })).value
            },
            saidOf: (list) => `Saved: ${list.picks.length ? list.picks.map(p => p.symbol).join(', ') : 'nothing for today'}.`,
            maxSubmits: MAX_SUBMITS, maxRounds: MAX_ROUNDS, onUsage, log: LOG,
        })
        const out = { list: j.value }
        if (j.error) return { ok: false, reason: `the run broke off: ${j.error}`, cost_usd: cost }
        if (!out.list) return { ok: false, reason: j.fatal ?? (j.submits ? 'every hand-in was refused' : 'he handed in nothing'), cost_usd: cost }
        // The cost as it ended (the save ran mid-call); a failed restamp keeps the list.
        out.list = { ...out.list, cost_usd: cost }
        await Promise.resolve(deps.save(out.list)).catch(err => logger.warn(LOG, 'the final cost not stamped', err.message))
        logger.info(LOG, 'run done', { date: g.today, picks: out.list.picks.length, gathered: g.blocks.length, cost_usd: cost.toFixed(3), secs: Math.round((deps.now() - started) / 1000) })
        return { ok: true, list: out.list, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'the run failed', { error: err.message })
        return { ok: false, reason: err.message, cost_usd: cost }
    } finally {
        _busy = false
    }
}
