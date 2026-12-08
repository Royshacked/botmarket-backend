// TODAY — THE RUN (docs/design/today-list.md §4): gather every covered company's chain (gather.js), one call on the
// house's research model judges which are worth a user's attention today, code checks the hand-in (model.js) and saves
// the day's list (store.js). Headless: no desk, no chat. Delivery is the caller's (layer.js).

import { randomUUID } from 'crypto'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader, makeToolHandler } from '../agentUtils.js'
import { resolveStreamFn } from '../llmModels.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { gatherToday, marketText, blockText } from './gather.js'
import { checkPicks } from './model.js'
import { saveList } from './store.js'
import { logger } from '../logger.service.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const LOG = '[today]'
const _prompt = makePromptLoader(join(__dirname, '../../prompts/today.md'), LOG)

/** The house's research model (Prometheus's and Proteus's — Luna). */
export const RUN_MODEL = 'gpt-6-luna'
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

/** Run today's list → `{ ok, list, cost_usd }` or `{ ok: false, reason, cost_usd }`. Never throws. */
export async function runToday(deps = _deps) {
    if (_busy) return { ok: false, reason: 'a run is in flight', cost_usd: 0 }
    _busy = true
    let cost = 0
    const started = deps.now()
    try {
        const g = await deps.gather()
        const base = { id: `today_${randomUUID()}`, date: g.today, made_at: started.toISOString(), model: RUN_MODEL, gathered: g.blocks.map(b => b.symbol), skipped: g.skipped }
        // Nothing gathered because prices went unread (review 2026-12-08: FMP down at 10:00 saved the day empty, for
        // good): a failure, so the layer tries again. Every name skipped for its bars → nothing was really asked.
        if (!g.blocks.length && g.skipped.length) return { ok: false, reason: `prices unread for ${g.skipped.length} name(s)`, cost_usd: 0 }
        if (!g.blocks.length) {
            const saved = await deps.save({ ...base, model: 'code', picks: [], none_why: 'no covered company has a live setup today', cost_usd: 0 })
            return { ok: true, list: saved.value, cost_usd: 0 }
        }
        let payer = null
        try { payer = await deps.payer() } catch { /* unbooked */ }
        const onUsage = (usage, m = RUN_MODEL) => { cost += calcCost(m, usage); if (payer) Promise.resolve(deps.record(payer, m, usage)).catch(() => {}) }
        const out = { list: null, submits: 0, fatal: null }
        const onSubmit = async (draft) => {
            if (out.list) return 'Already saved — your work is done.'
            if (++out.submits > MAX_SUBMITS) { out.fatal = 'too many refused hand-ins'; logger.error(LOG, 'the hand-in guard fired', { submits: out.submits }); return 'Stopped: too many refused hand-ins. End now.' }
            const c = checkPicks(draft, { blocks: g.blocks })
            // What he sent, in short (2026-12-08: two empty hand-ins before a good one — the shape tells why).
            if (!c.ok) { logger.info(LOG, 'a hand-in refused', { n: out.submits, reason: c.reason, sent: JSON.stringify(draft ?? null).slice(0, 300) }); return `Refused: ${c.reason}` }
            const names = c.value.picks.length ? await Promise.resolve(deps.names?.(c.value.picks.map(p => p.symbol)) ?? new Map()).catch(() => new Map()) : new Map()
            const picks = c.value.picks.map(p => ({ ...p, name: names.get(p.symbol) ?? null }))
            const saved = await deps.save({ ...base, ...c.value, picks, cost_usd: cost })
            out.list = saved.value
            return `Saved: ${c.value.picks.length ? c.value.picks.map(p => p.symbol).join(', ') : 'nothing for today'}. Your work is done.`
        }
        const handlers = { submit_today: makeToolHandler('submit_today', (d) => onSubmit(d), (e) => `Could not save the list: ${e.message}`, LOG) }
        try {
            await deps.stream({ promptOrMessages: [{ role: 'user', content: openingText({ today: g.today, view: g.view, blocks: g.blocks }) }],
                systemPrompt: deps.system(), tools: [SUBMIT_SPEC], toolHandlers: handlers, maxContinuations: MAX_ROUNDS, onUsage })
        } catch (err) {
            logger.warn(LOG, 'the run broke off', { error: err.message, saved: Boolean(out.list) })
            if (!out.list) return { ok: false, reason: `the run broke off: ${err.message}`, cost_usd: cost }
        }
        if (!out.list) return { ok: false, reason: out.fatal ?? (out.submits ? 'every hand-in was refused' : 'he handed in nothing'), cost_usd: cost }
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
