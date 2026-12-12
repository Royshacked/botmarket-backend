// WHERE THINGS STAND (network-architecture.md §5 and §9 step 4; first written 2026-12-10, back on 2026-12-11 for the NEW
// network only: the live one is not framed). Each question carries a FRAME:
//   { now, today, topic, sides, on }
//   now    the present level or state the question is about ("10-year 5.08%"), null when unknown
//   today  the key of the answer that means nothing changes, or null — the scorer lets it move no price (an effect is what
//          an answer changes against TODAY: "the 10-year stays above 4.25%" at 5.08% pushed 80 groups down)
//   topic  one of TOPICS, or null for a question of its own — the scorer counts a topic once and draws its questions
//          TOGETHER (industries.scoreIndustries): 14 questions on yields drawn apart read as 14 pieces of evidence
//   sides  { option: -1 | 0 | 1 } — which way each answer reads for the topic
// One structured call a batch, asked as often as models.js says: `today` and `topic` are kept only where the runs agree. A
// question without a frame scores as before it. Levels move: a frame is written again after FRAME_DAYS, or when the
// question's answers changed.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { chainAbove } from './industries.js'
import { joinText } from './join.js'
import { seriesReading, regimeItem } from './state.data.js'
import { fetchSeries } from '../../providers/fred.provider.js'
import { logger } from '../logger.service.js'
import { callOf, runsFor } from '../network/models.js'

const LOG = '[situation.frame]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/situation_frame.md'), LOG)

export const FRAME_BATCH = 40
export const FRAME_DAYS = 7

/** The topics, each worded so `more` has one meaning. */
export const TOPICS = Object.freeze({
    rates: 'interest rates — more = higher Fed rate, Treasury yields or mortgage rates',
    inflation: 'inflation — more = prices, wages or input costs rising faster',
    economy: 'the US economy and jobs — more = stronger growth, orders, freight or hiring',
    consumer: 'consumer spending — more = households spend more',
    tariffs: 'tariffs and trade barriers — more = higher or wider tariffs, trade truces breaking',
    tech_controls: 'export controls on chips and technology — more = tighter',
    ai_spending: 'spending on AI and data centers — more = higher budgets, orders or leasing',
    power: 'electricity demand and prices — more = higher',
    credit: 'credit stress — more = defaults, failures, tighter lending',
    markets: 'capital markets activity — more = share sales, deals, trading and fund inflows up',
    oil_gas: 'oil and gas prices — more = higher, or supply lost',
    war: 'war and geopolitical tension — more = escalation',
    housing: 'home sales, rents and building — more = stronger',
    health_payers: 'what the government and insurers pay for care and drugs — more = more generous',
    public_spending: 'government budgets and benefits — more = more money spent',
    insurance: 'insurance prices — more = higher',
    china: "China's economy — more = stronger",
    dollar: 'the US dollar — more = stronger',
})
/**
 * THE LEVELS BESIDE THE STATE'S: official series the questions ask about and the state does not carry. Without its present
 * level a question has no answer that is today, and its good answer pushed as news ("claims stay below 230,000", 88%):
 * 356 of the near window's 461 points of up push came from such questions (2026-12-10).
 */
export const LEVEL_SERIES = Object.freeze([
    { id: 'ICSA', label: 'Weekly jobless claims', unit: '', flatShare: 0.04 },
    { id: 'MORTGAGE30US', label: '30-year mortgage rate (Freddie Mac)', unit: '%', flatAbs: 0.15 },
    { id: 'MICH', label: 'Inflation expected over 12 months (University of Michigan)', unit: '%', flatAbs: 0.2 },
    { id: 'UMCSENT', label: 'Consumer sentiment (University of Michigan)', unit: '', flatShare: 0.03 },
    { id: 'RSAFS', label: 'Retail sales (year on year)', unit: '%', yoy: true, flatAbs: 0.5 },
    { id: 'RSFSDP', label: 'Restaurant and bar sales (year on year)', unit: '%', yoy: true, flatAbs: 0.5 },
    { id: 'PCEC96', label: 'Real consumer spending (year on year)', unit: '%', yoy: true, flatAbs: 0.3 },
    { id: 'CES0500000003', label: 'Average hourly earnings (year on year)', unit: '%', yoy: true, flatAbs: 0.2 },
    { id: 'NEWORDER', label: 'Core capital goods orders (year on year)', unit: '%', yoy: true, flatAbs: 0.5 },
    { id: 'USPBS', label: 'Professional and business services jobs (year on year)', unit: '%', yoy: true, flatAbs: 0.2 },
    { id: 'HOUST', label: 'Housing starts, thousands a year', unit: '', flatShare: 0.03 },
    { id: 'EXHOSLUSM495S', label: 'Existing home sales a year', unit: '', flatShare: 0.03 },
    { id: 'TOTALSA', label: 'Vehicle sales, millions a year', unit: '', flatShare: 0.03 },
    { id: 'DRCCLACBS', label: 'Credit card delinquency rate, banks', unit: '%', flatAbs: 0.1 },
    { id: 'DHHNGSP', label: 'Natural gas, Henry Hub, $/MMBtu', unit: '$', flatShare: 0.05 },
    { id: 'PCOPPUSDM', label: 'Copper, $/tonne', unit: '$', flatShare: 0.04 },
])
const SIDE = Object.freeze({ more: 1, less: -1, same: 0 })

const _io = {
    call: (args) => callStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: () => _system(),
    series: (id, from) => fetchSeries(id, { from }),
}
export function _setIO(io) { Object.assign(_io, io) }

/** A run's state and its sectors' as the facts the frames are read from; '' without a state. Pure. */
export const frameFacts = (run) => (run?.state?.sections ? joinText({ state: run.state, sectorStates: run.sector_states ?? [] }) : '')

/** LEVEL_SERIES read as the state reads its own → fact lines; a series that fails or has no print is left out. Never throws. */
export async function levelFacts(asOf) {
    const from = new Date(Date.parse(asOf) - 610 * 86400000).toISOString().slice(0, 10)
    const read = await Promise.all(LEVEL_SERIES.map(async (spec) => {
        try { const r = seriesReading(spec, (await _io.series(spec.id, from)).filter(o => o.date <= asOf)); return r ? `- ${r.date} ${regimeItem(r).text}` : null } catch (err) { logger.warn(LOG, 'a level was not read', { series: spec.id, error: err.message }); return null }
    }))
    const lines = read.filter(Boolean)
    return lines.length ? ['LATEST LEVELS:', ...lines].join('\n') : ''
}

/** The call's schema. Pure. */
export function frameSchema() {
    const item = { type: 'object', additionalProperties: false, required: ['question', 'now', 'today', 'topic', 'sides'], properties: {
        question: { type: 'integer' }, now: { type: 'string' }, today: { type: 'integer' },
        topic: { type: 'string', enum: [...Object.keys(TOPICS), 'own'] }, sides: { type: 'array', items: { type: 'string', enum: Object.keys(SIDE) } },
    } }
    return { type: 'object', additionalProperties: false, required: ['questions'], properties: { questions: { type: 'array', items: item } } }
}

/** The user turn: the facts, the topics, the questions with their answers (a follow-up with its chain). Pure. */
export function framePrompt(facts, batch, all) {
    return ["TODAY'S FACTS", facts, '', 'THE TOPICS', ...Object.entries(TOPICS).map(([k, v]) => `- \`${k}\`: ${v}`), '', `THE QUESTIONS (${batch.length})`,
        ...batch.map((n, i) => { const after = chainAbove(n, all); return `${i + 1}. ${after ? `[asked only after ${after}] ` : ''}"${n.question}" ${n.options.map((o, k) => `${k + 1}) ${o.label}`).join(' · ')}` })].join('\n')
}

/** One answer → `Map(node id → { now, today, topic, sides })`; a question with the wrong number of sides has no topic. Pure. */
export function shapeFrames(data, batch) {
    const out = new Map()
    for (const q of data?.questions ?? []) {
        const n = batch[q.question - 1]
        if (!n || out.has(n.node_id)) continue
        const now = String(q.now ?? '').trim().slice(0, 160), whole = (q.sides ?? []).length === n.options.length
        const sides = whole ? q.sides.map(s => SIDE[s] ?? 0) : []
        // A topic every answer reads the same way for orders nothing: it is a question of its own.
        const topic = TOPICS[q.topic] && new Set(sides).size > 1 ? q.topic : null
        out.set(n.node_id, { now: !now || /^unknown|: unknown|not supplied/i.test(now) ? null : now, today: n.options[q.today - 1]?.key ?? null, topic, sides: topic ? Object.fromEntries(n.options.map((o, i) => [o.key, sides[i]])) : null })
    }
    return out
}

/** The runs' frames of one question → one: `today` and `topic` only where every run says the same. Pure. */
export function agreeFrames(list) {
    const xs = list.filter(Boolean)
    if (!xs.length) return null
    const same = (f) => xs.every(x => x[f] === xs[0][f])
    const topic = same('topic') ? xs[0].topic : null
    return { now: xs.find(x => x.now)?.now ?? null, today: same('today') ? xs[0].today : null, topic, sides: topic ? xs[0].sides : null }
}

/** Does this question need its frame written: none, too old, or its answers changed since? Pure. */
export function frameDue(n, asOf) {
    if (n.status !== 'live') return false
    if (!n.frame) return true
    if (n.options.map(o => o.key).join() !== (n.frame.keys ?? []).join()) return true
    return (Date.parse(asOf) - Date.parse(n.frame.on)) / 86400000 >= FRAME_DAYS
}

/**
 * The frames written where due (`only`: every live question when 'all') → `{ nodes, framed, missing, cost_usd }`. A batch
 * that fails leaves its questions with the frame they had. Never throws.
 */
export async function frameNodes(nodes, { facts = '', asOf, only = 'due' } = {}) {
    const ask = nodes.filter(n => (only === 'all' ? n.status === 'live' : frameDue(n, asOf)))
    if (!ask.length) return { nodes, framed: 0, missing: 0, cost_usd: 0 }
    let cost = 0, payer = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    const known = [await levelFacts(asOf), facts].filter(Boolean).join('\n\n')
    const batches = Array.from({ length: Math.ceil(ask.length / FRAME_BATCH) }, (_, i) => ask.slice(i * FRAME_BATCH, (i + 1) * FRAME_BATCH))
    const one = (b) => _io.call({ ...callOf('where_it_stands'), systemPrompt: _io.system(), user: framePrompt(known, b, nodes), schema: frameSchema(),
        onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
        .then(r => (r?.data ? shapeFrames(r.data, b) : null))
        .catch(err => { logger.warn(LOG, 'a framing call failed', { error: err.message }); return null })
    const answers = await Promise.all(batches.map(b => Promise.all(Array.from({ length: runsFor('where_it_stands') }, () => one(b)))))
    const by = new Map()
    batches.forEach((b, i) => { for (const n of b) { const runs = answers[i].map(a => a?.get(n.node_id) ?? null); if (runs.every(Boolean)) by.set(n.node_id, agreeFrames(runs)) } })
    const missing = ask.length - by.size
    if (missing) logger.warn(LOG, 'questions without a new frame', { missing, of: ask.length })
    return { nodes: nodes.map(n => (by.has(n.node_id) ? { ...n, frame: { ...by.get(n.node_id), keys: n.options.map(o => o.key), on: asOf } } : n)), framed: by.size, missing, cost_usd: cost }
}
