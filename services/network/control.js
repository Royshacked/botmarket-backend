// THE CONTROL (docs/design/network-architecture.md §11): the same question asked plainly, with no network. For each entity
// with a call in a frozen week, one call asks a model with nothing but the entity's name and what it is: the chance its price
// is higher on each of the days the network called. Its call by the same rule (score.callOf, the settings in force), with
// "up" the chance it is higher and "down" the chance it is not. Kept on the State (`control`), written once; grade.js grades
// it as writer `forecast_control`. prompts/network_control.md.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { stepCall } from './call.js'
import { read, save } from './store.js'
import { callOf } from './score.js'
import { frozen } from './windows.js'

const LOG = '[network.control]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_control.md'), LOG)
export const CONCURRENCY = 6

const _io = { read: (...a) => read(...a), save: (...a) => save(...a), call: undefined, system: () => _system() }
export function _setIO(io) { Object.assign(_io, io) }

/** The schema: one chance per day. */
export const controlSchema = () => ({ type: 'object', additionalProperties: false, required: ['why', 'days'], properties: {
    why: { type: 'string' },
    days: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['by', 'p_up'], properties: { by: { type: 'string' }, p_up: { type: 'number' } } } },
} })

/** The message: what it is, today, the days. Pure. */
export function controlPrompt(e, week, days) {
    return `${e.name} (${e.kind}${e.facts?.symbol ? `, ${e.facts.symbol}` : ''}): ${e.about || 'no description'}\nTODAY: ${week}\nTHE DATES: ${days.join(', ')}`
}

/** The model's answer → `{ months: [{ by, p_up, call }], why }`, every asked day with a chance; null when one is missing. Pure. */
export function readControl(data, days) {
    const got = new Map((data?.days ?? []).filter(d => Number.isFinite(d.p_up) && d.p_up >= 0 && d.p_up <= 1).map(d => [d.by, d.p_up]))
    if (days.some(d => !got.has(d))) return null
    return { why: String(data.why ?? ''), months: days.map(by => { const p = got.get(by); return { by, p_up: p, call: callOf([p, 0, 0], [1 - p, 0, 0]) } }) }
}

/** The days a State's near / far calls are graded on (their windows' ends): the control is asked about the same days. Pure. */
export const calledDays = (st) => [...new Set(['near', 'far'].map(w => st.scored?.[w]).filter(x => x?.call).map(x => x.to))].sort()

/**
 * The control for a frozen week → `{ asked, failed, cost_usd }`: every State of the week with a call and no control yet. With
 * `apply: false` nothing is saved (the calls are still made and paid). Never throws for one entity.
 */
export async function controlWeek(week, { apply = true, why = 'the week\'s control' } = {}) {
    if (!frozen(week)) return { asked: 0, failed: [], cost_usd: 0, skipped: 'not a frozen week' }
    const byCode = new Map((await _io.read('entity', { active_until: null })).map(e => [e.code, e]))
    const states = (await _io.read('state', { week })).filter(s => !s.control && byCode.has(s.entity) && byCode.get(s.entity).sources?.price && calledDays(s).length)
    let cost = 0
    const failed = [], docs = [], queue = [...states]
    const worker = async () => {
        for (let st = queue.shift(); st; st = queue.shift()) {
            const e = byCode.get(st.entity), days = calledDays(st)
            try {
                const r = await stepCall('control', { system: _io.system(), user: controlPrompt(e, week, days), schema: controlSchema(), strict: true, call: _io.call })
                cost += r.cost_usd
                const c = readControl(r.data, days)
                if (!c) { failed.push(`${e.code}: a day without a chance`); continue }
                docs.push({ ...st, control: { ...c, model: r.model } })
            } catch (err) { cost += err.cost_usd ?? 0; failed.push(`${e.code}: ${err.message}`) }
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    if (apply && docs.length) await _io.save('state', docs, { why, model: null })
    logger.info(LOG, 'the control asked', { week, asked: docs.length, failed: failed.length, cost_usd: cost.toFixed(3) })
    return { asked: docs.length, failed, cost_usd: cost }
}
