// ONE RUN OF PROTEUS ON ONE COMPANY (docs/design/proteus-setup-layer.md §7 step 4). Headless. Code reads the name's live
// trade (Prometheus's), its daily bars, its calendar; builds the behaviour facts (facts.js) and the candidate levels
// (levels.js); Proteus judges and hands in THE SETUPS with submit_setups; code checks them (model.js) and saves them as
// the house's (store.js). → `{ ok, setups, cost_usd, attempts, reply }` or `{ ok: false, reason, cost_usd }`. Never throws.
//
//   runSetups(symbol, { trigger: { kind, detail } }, deps)
//     trigger   what made the run: trade (a new or revised trade), due (a setup's "when" came due), died (a setup died
//               before a fill), expired (an unfilled limit reached its valid_until), asked (an admin)
//
// No reading tools: everything he judges from is in his first message — the trade, the calendar, code's facts and
// code's candidates (§1). A trade with no BUY / SELL horizon needs no run (`no_horizons`, no cost).

import { randomUUID } from 'crypto'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader, makeToolHandler } from '../agentUtils.js'
import { resolveStreamFn } from '../llmModels.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { liveTrade } from '../prometheus/store.js'
import { tradeText } from '../prometheus/view.js'
import { companyState } from '../prometheus/state.js'
import { fmpDaily } from '../stockProfile.service.js'
import { behaviourFacts, factsText } from './facts.js'
import { candidateLevels, levelsText } from './levels.js'
import { checkSetups, firstCloseAfter, HOUR_WORDS } from './model.js'
import { fetchEarningsCalendarByDate } from '../../providers/finnhub.provider.js'
import { saveSetups } from './store.js'
import { logger } from '../logger.service.js'

const LOG = '[proteusRun]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/proteus_setup.md'), LOG)

/** The house's research model (§6 5: Prometheus's — Luna). */
export const RUN_MODEL = 'gpt-6-luna'
export const MAX_ROUNDS = 8
export const MAX_SUBMITS = 4
export const AGENT = 'proteus'
export const TRIGGERS = Object.freeze(['trade', 'due', 'died', 'expired', 'asked'])
/** Years of daily bars read: the weekly chart's six and the yearly scale's σ history before them. */
export const BAR_YEARS = 8
/** How far ahead the next report is looked for (a quarter and a half). */
export const REPORT_DAYS = 140

const ODDS = { type: 'number', minimum: 0, maximum: 1 }
const LEVEL_CLOSE = { chart: { type: 'string', enum: ['day', 'week'] }, dir: { type: 'string', enum: ['over', 'under'] }, level: { type: 'number' } }
export const SUBMIT_SPEC = {
    name: 'submit_setups',
    description: 'Hand in THE SETUPS: every BUY / SELL horizon of the trade answered once — a setup, or setup: false with why. Every price BY ID from the candidate levels. Code checks it (candidates only, each scenario\'s expected value ≥ +0.2R on your odds, a short with its reason) and saves it; a refusal says what to fix.',
    input_schema: {
        type: 'object', required: ['horizons'],
        properties: { horizons: { type: 'array', items: { type: 'object', required: ['key', 'setup', 'why'], properties: {
            key: { type: 'string', description: 'the horizon (h1, h2, …)' },
            setup: { type: 'boolean' },
            why: { type: 'string', description: 'for users: the plan, or why there is none — plain words' },
            scale: { type: 'string', enum: ['short', 'swing', 'long', 'year'] },
            scale_why: { type: 'string', description: 'when not the default scale' },
            short_why: { type: 'string', description: 'a SELL horizon\'s short setup: why the case calls for one' },
            relation: { type: 'string', enum: ['alternatives', 'together'] },
            relation_why: { type: 'string' },
            questions: { type: 'array', items: { type: 'object', required: ['id', 'kind', 'text', 'by', 'answers'], properties: {
                id: { type: 'string', description: 'q1, q2, …' }, kind: { type: 'string', enum: ['first', 'reaction', 'calm'] },
                text: { type: 'string' }, by: { type: 'string', description: 'YYYY-MM-DD' }, on: { type: 'string', description: 'reaction: the day whose close is read' },
                report: { type: 'boolean', description: 'reaction to THE NEXT REPORT: code sets `on` to the first close that holds it' },
                answers: { type: 'array', items: { type: 'object', required: ['id', 'odds'], properties: { id: { type: 'string' }, odds: ODDS, none: { type: 'boolean' }, ...LEVEL_CLOSE } } },
            } } },
            scenarios: { type: 'array', items: { type: 'object', required: ['id', 'label', 'entry', 'stop', 'targets', 'valid_until', 'odds'], properties: {
                id: { type: 'string', description: 'A, B, …' }, label: { type: 'string', description: 'for users, plain words' },
                entry: { type: 'string', description: '"now" or an entry id (E…)' }, stop: { type: 'string', description: 'a stop id (S…)' },
                targets: { type: 'array', items: { type: 'string' }, description: 'one or two target ids (T…)' },
                when: { type: 'object', properties: { kind: { type: 'string', enum: ['now', 'date', 'close'] }, on: { type: 'string' }, ...LEVEL_CLOSE, why: { type: 'string' } } },
                valid_until: { type: 'string', description: 'YYYY-MM-DD' },
                answer: { type: 'string', description: 'the answer it rests on, e.g. q1.a' },
                odds: { type: 'object', required: ['fill', 'target_first', 'stop_first'], properties: { fill: ODDS, target_first: ODDS, stop_first: ODDS } },
            } } },
        } } } },
    },
}

const _busy = new Set()
const _deps = {
    trade: (s) => liveTrade(s),
    state: (s) => companyState(s),
    bars: async (s, now) => {
        const raw = await fmpDaily(s, { timeSpan: 'day', multiplier: 1, from: now - BAR_YEARS * 365 * 86_400_000, to: now })
        return (Array.isArray(raw) ? raw : []).map(b => ({ ...b, timestamp: b.timestamp > 1e12 ? Math.floor(b.timestamp / 1000) : b.timestamp }))
            .filter(b => b.close > 0).sort((a, b) => a.timestamp - b.timestamp)
    },
    // The next report and its hour (Finnhub: bmo / dmh / amc) — what a reaction question's day is set from. Null if none.
    report: async (s, today) => {
        const to = new Date(Date.parse(`${today}T12:00:00Z`) + REPORT_DAYS * 86_400_000).toISOString().slice(0, 10)
        const cal = await fetchEarningsCalendarByDate(today, to, { symbol: s })
        const rows = (cal?.earningsCalendar ?? []).filter(r => String(r?.symbol ?? '').toUpperCase() === s && r.date >= today).sort((a, b) => a.date.localeCompare(b.date))
        return rows.length ? { date: rows[0].date, hour: rows[0].hour || null } : null
    },
    save: (d) => saveSetups(d),
    stream: (args) => { const r = resolveStreamFn(RUN_MODEL); return r.streamFn({ model: r.model, ...args }) },
    system: () => _prompt(),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, AGENT, { monitor: true }),
    now: () => new Date(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }
/** Test seam. */
export function _resetBusy() { _busy.clear() }

const etToday = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

/** The run's first message. Pure. */
export function openingText({ trade, calendar = [], report = null, facts, cands, today, trigger }) {
    const sides = [...new Set(cands.horizons.map(h => h.side))]
    return [
        `TODAY: ${today}. COMPANY: ${trade.symbol}. WHY THIS RUN: ${trigger.kind}${trigger.detail ? ` — ${trigger.detail}` : ''}.`,
        `HORIZONS TO ANSWER: ${cands.horizons.map(h => `${h.key} (${h.verdict.toUpperCase()} to ${h.ends_on})`).join(', ')}.`,
        '', tradeText(trade, { price: cands.close, story: true }),
        '', 'THE CALENDAR:', ...(calendar.length ? calendar.map(e => `- ${e.date} ${e.kind}: ${e.what}`) : ['- nothing dated']),
        report ? `THE NEXT REPORT: ${report.date}, ${HOUR_WORDS[report.hour] ?? 'at an hour not known'} — the first close that holds it: ${firstCloseAfter(report)} (a reaction question on it: report: true).` : 'THE NEXT REPORT: no date known.',
        '', ...sides.map(s => `${factsText(facts, { side: s })}${sides.length > 1 ? ` [read for the ${s} side]` : ''}`),
        '', levelsText(cands),
        '', 'Judge each horizon, then hand in the setups with submit_setups.',
    ].join('\n')
}

/** THE BLIND SETUP per horizon (§6 7: the grader's yardstick, never shown to him): code's levels with no judgment, placed
 *  at once — in at the close, the base scenario's stop on the default scale's chart (the day's for short / swing, the
 *  week's for long / year; the other when it has none), its nearest target. → `{ [key]: scenario }`. Pure. */
export function blindSetups(cands) {
    const out = {}
    for (const h of cands.horizons) {
        const want = ['long', 'year'].includes(h.default_scale) ? ['week', 'day'] : ['day', 'week']
        const base = want.map(c => h.scenarios.find(s => s.id === `${c}_base`)).find(Boolean)
        if (!base) continue
        const S = h.stops.find(x => x.id === base.stop), T = h.targets.find(x => x.id === base.targets[0])
        if (!S || !T) continue
        out[h.key] = { id: 'blind', entry: { kind: 'now', price: cands.close }, stop: { id: S.id, price: S.price, chart: S.chart }, targets: [{ id: T.id, price: T.price }], when: { kind: 'now' }, valid_until: h.ends_on }
    }
    return out
}

/** The saved doc in one line, as he is told. Pure. */
export const savedLine = (d) => `Saved: ${d.symbol} — ${d.horizons.map(h => `${h.key} ${h.setup ? h.scenarios.map(s => `${s.id} (${s.ev >= 0 ? '+' : ''}${s.ev}R)`).join(' + ') : 'no setup'}`).join(' · ')}. Your work is done — end with one line.`

/** ONE RUN on `symbol` (the top of this file). */
export async function runSetups(symbol, { trigger = { kind: 'trade' } } = {}, deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return { ok: false, reason: 'no symbol', cost_usd: 0 }
    if (!TRIGGERS.includes(trigger?.kind)) return { ok: false, reason: `unknown trigger ${trigger?.kind}`, cost_usd: 0 }
    if (_busy.has(sym)) return { ok: false, reason: 'busy', cost_usd: 0 }
    _busy.add(sym)
    let cost = 0, payer = null
    const started = deps.now()
    try {
        const trade = await deps.trade(sym)
        if (!trade) return { ok: false, reason: 'no live trade', cost_usd: 0 }
        if (!(trade.horizons ?? []).some(h => ['buy', 'sell'].includes(h.verdict))) return { ok: false, reason: 'no_horizons', cost_usd: 0 }
        const bars = await deps.bars(sym, started.getTime())
        if (bars.length < 260) return { ok: false, reason: `too few daily bars (${bars.length})`, cost_usd: 0 }
        const today = etToday(started)
        const facts = behaviourFacts(bars)
        const cands = candidateLevels({ trade, bars, facts, today, now: started.getTime() })
        if (!cands?.horizons.length) return { ok: false, reason: 'no candidates', cost_usd: 0 }
        const [state, report] = await Promise.all([
            Promise.resolve(deps.state(sym)).catch(() => null),
            Promise.resolve(deps.report ? deps.report(sym, today) : null).catch(() => null),
        ])
        try { payer = await deps.payer() } catch { /* unbooked */ }
        const onUsage = (usage, m = RUN_MODEL) => { cost += calcCost(m, usage); if (payer) Promise.resolve(deps.record(payer, m, usage)).catch(() => {}) }

        const blind = blindSetups(cands)
        const out = { doc: null, submits: 0, fatal: null }
        const onSubmit = async (draft) => {
            if (out.doc) return 'Already saved — your work is done.'
            if (++out.submits > MAX_SUBMITS) { out.fatal = 'too many refused hand-ins'; return 'Stopped: too many refused hand-ins. End now.' }
            const c = checkSetups(draft, { cands, trade, today, report })
            if (!c.ok) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: c.reason }); return `Refused: ${c.reason}` }
            const doc = {
                id: `setup_${randomUUID()}`, symbol: sym, trade_id: trade.id, trade_made_at: trade.made_at,
                made_at: deps.now().toISOString(), today, model: RUN_MODEL, trigger, close: cands.close, as_of: cands.as_of, report,
                horizons: c.value.horizons.map(h => ({ ...h, blind: blind[h.key] ?? null })),
            }
            const saved = await deps.save(doc)
            if (!saved.ok) { out.fatal = saved.reason; return `Not saved: ${saved.reason}. End now.` }
            out.doc = saved.value
            return savedLine(saved.value)
        }
        const handlers = { submit_setups: makeToolHandler('submit_setups', (d) => onSubmit(d), (e) => `Could not save the setups: ${e.message}`, LOG) }
        let reply = ''
        try {
            reply = await deps.stream({
                promptOrMessages: [{ role: 'user', content: openingText({ trade, calendar: state?.calendar ?? [], report, facts, cands, today, trigger }) }],
                systemPrompt: deps.system(), tools: [SUBMIT_SPEC], toolHandlers: handlers, maxContinuations: MAX_ROUNDS, onUsage,
            })
        } catch (err) {
            logger.warn(LOG, 'the run broke off', { symbol: sym, error: err.message, saved: Boolean(out.doc) })
            if (!out.doc) return { ok: false, reason: `the run broke off: ${err.message}`, cost_usd: cost }
        }
        const secs = Math.round((deps.now() - started) / 1000)
        if (!out.doc) {
            logger.warn(LOG, 'no setups saved', { symbol: sym, trigger: trigger.kind, submits: out.submits, fatal: out.fatal, cost_usd: cost.toFixed(3), secs })
            return { ok: false, reason: out.fatal ?? (out.submits ? 'every hand-in was refused' : 'he handed in nothing'), cost_usd: cost, attempts: out.submits, reply }
        }
        logger.info(LOG, 'run done', { symbol: sym, trigger: trigger.kind, id: out.doc.id, submits: out.submits, cost_usd: cost.toFixed(3), secs })
        return { ok: true, setups: out.doc, cost_usd: cost, attempts: out.submits, reply }
    } catch (err) {
        logger.warn(LOG, 'the run failed', { symbol: sym, error: err.message })
        return { ok: false, reason: err.message, cost_usd: cost }
    } finally {
        _busy.delete(sym)
    }
}
