// ONE RUN OF PROTEUS ON ONE COMPANY (docs/design/proteus-setup-layer.md §7 step 4). Headless. Code reads the name's live
// trade (Prometheus's), its daily bars, its calendar; builds the behaviour facts (facts.js) and the candidate levels
// (levels.js); Proteus judges and hands in THE SETUPS with submit_setups; code checks them (model.js) and saves them as
// the house's (store.js). → `{ ok, setups, cost_usd, attempts, reply }` or `{ ok: false, reason, cost_usd }`. Never throws.
//
//   runSetups(symbol, { trigger: { kind, detail } }, deps)
//     trigger   what made the run: trade (a new or revised trade), due (a setup's "when" came due), died (a setup died
//               before a fill), expired (an unfilled limit reached its valid_until), asked (an admin)
//
// No reading tools: everything he judges from is in his first message — the trade, the HOUSE'S QUESTIONS on the name
// (state-chain.md §11.3: the report's EPS and story, the trade's — named H1, H2, …, with their odds now), the calendar,
// code's facts and code's candidates (§1). A trade with no BUY / SELL horizon needs no run (`no_horizons`, no cost).
// His questions are asked ONCE a name, each hanging off the house's (`of`), and go into the network when the setups are
// saved (network.js) — the doc's questions carry their node ids, a scenario's `rests_on` the node it rests on.

import { randomUUID } from 'crypto'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader, makeToolHandler } from '../agentUtils.js'
import { resolveStreamFn } from '../llmModels.js'
import { modelFor } from '../situation/models.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { liveTrade } from '../prometheus/store.js'
import { tradeText } from '../prometheus/view.js'
import { companyState } from '../prometheus/state.js'
import { fmpDaily } from '../stockProfile.service.js'
import { behaviourFacts, factsText } from './facts.js'
import { candidateLevels, levelsText } from './levels.js'
import { checkSetups, firstCloseAfter, HOUR_WORDS } from './model.js'
import { housePicture, houseText, writeNetwork, withdrawNetwork, BY as PROTEUS_BY, partKey } from './network.js'
import { headNodes, readCompany } from '../situation/questionStore.js'
import { fetchEarningsCalendarByDate } from '../../providers/finnhub.provider.js'
import { saveSetups, liveSetups } from './store.js'
import { trackHorizon, rowsOf, closedOnly } from './track.js'
import { logger } from '../logger.service.js'
import { loadCalibration } from '../situation/calibration.js'

const LOG = '[proteusRun]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/proteus_setup.md'), LOG)

/** The house's research model (§6 5: Prometheus's — Luna). */
export const RUN_MODEL = modelFor('setup')
// GUARDS on a runaway, not limits (Roy, 2026-12-07: no limits while developing): every refusal names one fix, and the
// checks of 2026-12-08 add fixes a run can need (CVX: five refusals, each a different real fix, stopped at the old 4).
export const MAX_ROUNDS = 14
export const MAX_SUBMITS = 10
export const AGENT = 'proteus'
export const TRIGGERS = Object.freeze(['trade', 'due', 'died', 'expired', 'asked', 'resolved', 'odds_moved', 'event_unasked', 'follow_up_gap'])
/** Years of daily bars read: the weekly chart's six and the yearly scale's σ history before them. */
export const BAR_YEARS = 8
/** How far ahead the next report is looked for (a quarter and a half). */
export const REPORT_DAYS = 140

const ODDS = { type: 'number', minimum: 0, maximum: 1 }
const QUESTION_SPEC = { type: 'object', required: ['id', 'kind', 'text', 'by', 'answers'],
    description: 'One of YOUR QUESTIONS, resolved by code on the bars. FOLLOW-UPS: every answer of yours at 20% or more has a follow-up question under it (`under`, its odds GIVEN that answer) or its `ends` (why nothing follows worth asking); at most 4 levels.',
    properties: {
    id: { type: 'string', description: 'q1, q2, …' },
    kind: { type: 'string', enum: ['first', 'reaction', 'calm'], description: '`first` — which comes first by a date: closes past levels (each answer: chart day / week, dir over / under, a level the candidates name) and exactly one answer `none: true` (neither by the date). `reaction` — the close on a day against the close before; answers EXACTLY up (over 1 ATR) / within / down (over 1 ATR). `calm` — the daily range back within 1.1× its normal by the date; answers yes / no.' },
    text: { type: 'string' }, by: { type: 'string', description: 'YYYY-MM-DD' }, on: { type: 'string', description: 'reaction: the day whose close is read' },
    report: { type: 'boolean', description: 'reaction to THE NEXT REPORT: code sets `on` to the first close that holds it' },
    event: { type: 'string', description: "reaction to one of the company's EVENTS — its name (EV1, EV2, …; never an H…, which is a question): code sets the day (its first close; an event with no day set is read on the day its question is answered)" },
    under: { type: 'string', description: 'a FOLLOW-UP: the answer of yours it hangs under, e.g. "q1.up" — written after q1; its odds then given that answer' },
    answers: { type: 'array', items: { type: 'object', required: ['id', 'odds'], properties: { id: { type: 'string' }, odds: ODDS, none: { type: 'boolean' }, chart: { type: 'string', enum: ['day', 'week'] }, dir: { type: 'string', enum: ['over', 'under'] }, level: { type: 'number' },
        ends: { type: 'string', description: 'why this answer has no follow-up — every answer at 20%+ has one under it or this' } } } },
    of: { type: 'array', description: 'the house\'s answers it hangs off: an answer of the house\'s (H1, EV1, …) raises or lowers one of yours', items: { type: 'object', required: ['node', 'option', 'answer', 'direction', 'strength'], properties: {
        node: { type: 'string', description: 'H1, H2, … or EV1, EV2, …' }, option: { type: 'string', description: 'the house question\'s answer key' }, answer: { type: 'string', description: 'your answer id' },
        direction: { type: 'string', enum: ['raises', 'lowers'] }, strength: { type: 'string', enum: ['small', 'medium', 'large'] }, why: { type: 'string' } } } },
    house_why: { type: 'string', description: 'a reaction whose odds stay flat against a confident house: why' },
} }
const LEVEL_CLOSE = { chart: { type: 'string', enum: ['day', 'week'] }, dir: { type: 'string', enum: ['over', 'under'] }, level: { type: 'number' } }
export const SUBMIT_SPEC = {
    name: 'submit_setups',
    description: 'Hand in THE SETUPS: every BUY / SELL horizon of the trade answered once — a setup, or setup: false with why. Every price BY ID from the candidate levels. Code checks it (candidates only, each scenario\'s expected value ≥ +0.2R on your odds, a short with its reason; your reason for a stop wider than the scale normally gives, a fill of 80%+ on a far entry, a first target past the trade\'s; never two scenarios on the same levels) and saves it; a refusal says what to fix.',
    input_schema: {
        type: 'object', required: ['horizons'],
        properties: { questions: { type: 'array', description: 'YOUR QUESTIONS — once for the name, never per horizon; a scenario on any horizon rests on one', items: QUESTION_SPEC },
            horizons: { type: 'array', items: { type: 'object', required: ['key', 'setup', 'why'], properties: {
            key: { type: 'string', description: 'the horizon (h1, h2, …)' },
            setup: { type: 'boolean' },
            why: { type: 'string', description: 'for users: the plan, or why there is none — plain words' },
            scale: { type: 'string', enum: ['short', 'swing', 'long', 'year'] },
            scale_why: { type: 'string', description: 'when not the default scale' },
            short_why: { type: 'string', description: 'a SELL horizon\'s short setup: why the case calls for one' },
            relation: { type: 'string', enum: ['alternatives', 'together'] },
            relation_why: { type: 'string' },
            scenarios: { type: 'array', items: { type: 'object', required: ['id', 'label', 'entry', 'stop', 'targets', 'valid_until', 'odds'], properties: {
                id: { type: 'string', description: 'A, B, …' }, label: { type: 'string', description: 'for users, plain words' },
                entry: { type: 'string', description: '"now" or an entry id (E…)' }, stop: { type: 'string', description: 'a stop id (S…)' },
                targets: { type: 'array', items: { type: 'string' }, description: 'one or two target ids (T…)' },
                when: { type: 'object', properties: { kind: { type: 'string', enum: ['now', 'date', 'close'] }, on: { type: 'string' }, ...LEVEL_CLOSE, why: { type: 'string' } } },
                valid_until: { type: 'string', description: 'YYYY-MM-DD' },
                answer: { type: 'string', description: 'the answer of yours it rests on, e.g. q1.up' },
                odds: { type: 'object', required: ['fill', 'target_first', 'stop_first'], properties: { fill: ODDS, target_first: ODDS, stop_first: ODDS } },
                stop_why: { type: 'string', description: 'a stop wider than the scale normally gives (the candidates say each stop\'s width against it): why this case needs it' },
                fill_why: { type: 'string', description: 'a fill of 80% or more on an entry half a σ or more from the close over its wait: why it is that sure' },
                target_why: { type: 'string', description: 'a first target past the trade\'s price target: why' },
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
    // The network's live questions: the head's and the parts' (his own among them — `mine`).
    nodes: async () => {
        const [head, c] = await Promise.all([headNodes(), readCompany({}, { projection: { review: 0 } })])
        return [...head, ...c]
    },
    // His correction (situation/calibration.js — the one step, on his own graded rows), read once a run.
    calibration: () => loadCalibration('proteus'),
    network: (qs, o) => writeNetwork(qs, o),
    unnetwork: (ids, o) => withdrawNetwork(ids, o),
    save: (d) => saveSetups(d),
    live: (s) => liveSetups(s),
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
const STATE_WORDS = { waiting: 'waiting to start', armed: 'active, not filled', open: 'FILLED, open', closed: 'closed', died: 'over before a fill', expired: 'expired unfilled', cancelled: 'cancelled' }

/** HIS LAST SETUP and what became of each plan (review 2026-12-06: a redraw was blind to the plan that came due). Pure. */
export function lastSetupText(prev, tracks = {}) {
    if (!prev) return 'YOUR LAST SETUP: none — your first on this company.'
    const L = [`YOUR LAST SETUP (made ${String(prev.made_at).slice(0, 10)} on the close of ${prev.as_of}):`]
    for (const h of prev.horizons ?? []) {
        if (!h.setup) { L.push(`- ${h.key} (to ${h.ends_on}): no setup — ${h.why ?? ''}`); continue }
        L.push(`- ${h.key} (to ${h.ends_on}, ${h.side}, ${h.scale ?? '—'} scale${h.relation ? `, ${h.relation}` : ''}): ${h.why ?? ''}`)
        for (const s of h.scenarios ?? []) {
            const t = tracks[h.key]?.scenarios?.[s.id]
            const how = !t ? '' : t.state === 'closed' ? ` — filled ${t.filled.date} at ${t.filled.price}, closed ${t.exit.date} at ${t.exit.price} (${t.exit.why}, ${t.r}R)`
                : t.state === 'open' ? ` — filled ${t.filled.date} at ${t.filled.price}, open`
                : t.died ? ` — ${t.died.why} ${t.died.date}` : t.armed_on ? ` — active since ${t.armed_on}` : ''
            L.push(`  · ${s.id} "${s.label}": ${s.entry.how ?? `${s.entry.kind} ${s.entry.price}`}, stop ${s.stop.price}, target ${(s.targets ?? []).map(x => x.price).join(' / ')}${s.when && s.when.kind !== 'now' ? `, when ${s.when.kind === 'date' ? s.when.on : `a ${s.when.chart} close ${s.when.dir} ${s.when.level}`}` : ''}${s.odds && s.ev != null ? `; your fill ${s.odds.fill}, value ${s.ev}R, worth ${s.worth ?? Math.round(s.ev * s.odds.fill * 100) / 100}R` : ''}; ${t ? STATE_WORDS[t.state] ?? t.state : 'not tracked'}${how}`)
        }
    }
    return L.join('\n')
}

export function openingText({ trade, calendar = [], report = null, facts, cands, today, trigger, prev = null, tracks = {}, held = [], house = null }) {
    const sides = [...new Set(cands.horizons.map(h => h.side))]
    return [
        `TODAY: ${today}. COMPANY: ${trade.symbol}. WHY THIS RUN: ${trigger.kind}${trigger.detail ? ` — ${trigger.detail}` : ''}.`,
        `HORIZONS TO ANSWER: ${cands.horizons.map(h => `${h.key} (${h.verdict.toUpperCase()} to ${h.ends_on})`).join(', ')}.`,
        held.length ? `HELD — not yours to redo now: ${held.map(k => `${k} (a plan of it is filled and open; it runs to its own exits)`).join(', ')}.` : null,
        '', lastSetupText(prev, tracks),
        '', tradeText(trade, { price: cands.close, story: true }),
        house ? `\n${house}` : null,
        '', 'THE CALENDAR:', ...(calendar.length ? calendar.map(e => `- ${e.date} ${e.kind}: ${e.what}`) : ['- nothing dated']),
        report ? `THE NEXT REPORT: ${report.date}, ${HOUR_WORDS[report.hour] ?? 'at an hour not known'} — the first close that holds it: ${firstCloseAfter(report)} (a reaction question on it: report: true).` : 'THE NEXT REPORT: no date known.',
        '', ...sides.map(s => `${factsText(facts, { side: s })}${sides.length > 1 ? ` [read for the ${s} side]` : ''}`),
        '', levelsText(cands),
        '', 'Judge each horizon, then hand in the setups with submit_setups.',
    ].filter(x => x !== null).join('\n')
}

/** THE BLIND SETUP per horizon (§6 7: the grader's yardstick, never shown to him): code's levels with no judgment, placed
 *  at once — in at the close, the base scenario's stop on the default scale's chart (the day's for short / swing, the
 *  week's for long / year; the other when it has none), its nearest target. → `{ [key]: scenario }`. Pure. */
export function blindSetups(cands) {
    const out = {}
    for (const h of cands.horizons) {
        const want = ['long', 'year'].includes(h.default_scale) ? ['week', 'day'] : ['day', 'week']
        // The structure stop's base; where the price already sits under it (TCRX 2026-12-08: no `_base` on either chart),
        // the deep stop's — a yardstick on every horizon.
        const base = want.map(c => h.scenarios.find(s => s.id === `${c}_base`)).find(Boolean) ?? want.map(c => h.scenarios.find(s => s.id === `${c}_base_deep`)).find(Boolean)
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
// `fresh`: a read from scratch — his last setup still tracked and its open fills held, but not shown to him (2026-12-08:
// shown it, he keeps it, so a prompt change is not read on the names it touches).
export async function runSetups(symbol, { trigger = { kind: 'trade' }, fresh = false } = {}, deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return { ok: false, reason: 'no symbol', cost_usd: 0 }
    if (!TRIGGERS.includes(trigger?.kind)) return { ok: false, reason: `unknown trigger ${trigger?.kind}`, cost_usd: 0 }
    if (_busy.has(sym)) return { ok: false, reason: 'busy', cost_usd: 0 }
    _busy.add(sym)
    let cost = 0, payer = null
    const started = deps.now()
    try {
        await Promise.resolve().then(() => deps.calibration?.()).catch(() => null)
        const trade = await deps.trade(sym)
        if (!trade) return { ok: false, reason: 'no live trade', cost_usd: 0 }
        if (!(trade.horizons ?? []).some(h => ['buy', 'sell'].includes(h.verdict))) return { ok: false, reason: 'no_horizons', cost_usd: 0 }
        // Closed bars only: a session still trading is no close (review 2026-12-06).
        const bars = closedOnly(await deps.bars(sym, started.getTime()), started.getTime())
        if (bars.length < 260) return { ok: false, reason: `too few daily bars (${bars.length})`, cost_usd: 0 }
        const today = etToday(started)
        const facts = behaviourFacts(bars)
        const all = candidateLevels({ trade, bars, facts, today, now: started.getTime() })
        if (!all?.horizons.length) return { ok: false, reason: 'no candidates', cost_usd: 0 }
        // HIS LAST SETUP, tracked; a horizon with a FILLED plan still open is HELD — carried into the new doc as it is, on
        // its own close, while the trade still has that horizon the same way (review 2026-12-06: a wake on another horizon
        // superseded the doc and dropped a live paper trade).
        const prev = await Promise.resolve(deps.live?.(sym)).catch(() => null)
        const rows = rowsOf(bars)
        const tracks = {}
        for (const h of prev?.horizons ?? []) if (h.setup) tracks[h.key] = trackHorizon(h, rows, h.as_of ?? prev.as_of)
        const sideOf = (v) => (v === 'sell' ? 'short' : 'long')
        // The SAME horizon: its key, its side AND its end (keys are only positions — a revision's h1 can end elsewhere).
        const sameHorizon = (h) => (trade.horizons ?? []).some(t => t.key === h.key && ['buy', 'sell'].includes(t.verdict) && sideOf(t.verdict) === h.side && t.ends_on === h.ends_on)
        const openH = (prev?.horizons ?? []).filter(h => tracks[h.key]?.open)
        // Carried with its FILLED scenarios only: the others' orders were withdrawn when that doc was superseded — as the
        // grader cuts them (review 2026-12-06: a held "together" plan filled live after grading had cancelled it).
        const held = openH.filter(sameHorizon).map(h => ({
            ...h, as_of: h.as_of ?? prev.as_of, made_at: h.made_at ?? prev.made_at, carried: true, carried_from: h.carried_from ?? prev.id,
            scenarios: (h.scenarios ?? []).filter(s => tracks[h.key].scenarios[s.id]?.filled).map(s => ({ ...s, filled: tracks[h.key].scenarios[s.id].filled })),
        }))
        // An open fill NOT held — the trade turned the other way, or that horizon is gone or changed: the revision is its
        // event exit; it closes at the close of the day this doc is superseded (graded on the doc that made it).
        const closes = openH.filter(h => !sameHorizon(h)).map(h => ({ doc_id: h.carried_from ?? prev.id, key: h.key }))
        const cands = { ...all, horizons: all.horizons.filter(h => !held.some(x => x.key === h.key)) }
        const docOf = (horizons) => ({
            id: `setup_${randomUUID()}`, symbol: sym, trade_id: trade.id, trade_made_at: trade.made_at,
            made_at: deps.now().toISOString(), today, model: RUN_MODEL, trigger, close: all.close, as_of: all.as_of, report: null, closes,
            horizons: (trade.horizons ?? []).map(t => [...horizons, ...held].find(h => h.key === t.key)).filter(Boolean),
        })
        if (!cands.horizons.length) {
            // Every horizon held: the doc moves onto this trade with no run, no cost.
            const saved = await deps.save({ ...docOf([]), model: 'code' })
            return saved.ok ? { ok: true, setups: saved.value, cost_usd: 0, attempts: 0, reply: 'every horizon held' } : { ok: false, reason: saved.reason, cost_usd: 0 }
        }
        const [state, report, nodes] = await Promise.all([
            Promise.resolve(deps.state(sym)).catch(() => null),
            Promise.resolve(deps.report ? deps.report(sym, today) : null).catch(() => null),
            Promise.resolve().then(() => deps.nodes?.() ?? []).catch(() => []),
        ])
        // THE HOUSE'S QUESTIONS on the name (H1, H2, …) and his own live ones (one a name).
        const house = housePicture(trade, nodes, { symbol: sym, report })
        const mine = nodes.filter(n => n.by === PROTEUS_BY && n.part === partKey(sym))
        try { payer = await deps.payer() } catch { /* unbooked */ }
        const onUsage = (usage, m = RUN_MODEL) => { cost += calcCost(m, usage); if (payer) Promise.resolve(deps.record(payer, m, usage)).catch(() => {}) }

        const blind = blindSetups(cands)
        const out = { doc: null, submits: 0, fatal: null }
        const onSubmit = async (draft) => {
            if (out.doc) return 'Already saved — your work is done.'
            if (++out.submits > MAX_SUBMITS) { out.fatal = 'too many refused hand-ins'; logger.error(LOG, 'the hand-in guard fired', { symbol: sym, submits: out.submits }); return 'Stopped: too many refused hand-ins. End now.' }
            const c = checkSetups(draft, { cands, trade, today, report, house })
            if (!c.ok) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: c.reason }); return `Refused: ${c.reason}` }
            // His questions into the network (once a name; a failed write keeps the setups, unlinked, and says so).
            const net = c.value.questions.length ? await Promise.resolve(deps.network?.(c.value.questions, { symbol: sym, today, as_of: all.as_of, house: nodes }) ?? { ok: true, idOf: new Map() })
                .catch(err => ({ ok: false, idOf: new Map(), reason: err.message })) : { ok: true, idOf: new Map() }
            // The links model's judgment of his `of` (one-source.md §6 answer 3) is the run's cost too.
            cost += net.cost_usd ?? 0
            const nodeOf = (qid) => net.idOf?.get(qid) ?? null
            const questions = c.value.questions.map(q => ({ ...q, node_id: nodeOf(q.id) }))
            const horizons = c.value.horizons.map(h => ({ ...h, as_of: all.as_of, blind: blind[h.key] ?? null,
                scenarios: h.scenarios.map(s => (s.rests_on ? { ...s, rests_on: { ...s.rests_on, node_id: nodeOf(s.rests_on.question) } } : s)) }))
            // What it RESTS ON in the network (§11.3): his questions' nodes and the house's they hang off.
            const rests_on = [...new Set(questions.flatMap(q => [q.node_id, ...(q.of ?? []).map(o => o.node_id)]).filter(Boolean))]
            // A question the one check refused (one-source.md §2.1) stands on the doc unlinked, said beside.
            const doc = { ...docOf(horizons), report, questions, rests_on, ...(net.ok ? (net.dropped?.length ? { network: { ok: true, dropped: net.dropped } } : {}) : { network: { ok: false, reason: net.reason } }) }
            const saved = await deps.save(doc)
            if (!saved.ok) {
                // His new questions out again: no doc would grade them (review 2026-12-07).
                if (net.written?.length) await Promise.resolve(deps.unnetwork?.(net.written, { symbol: sym })).catch(() => null)
                out.fatal = saved.reason; return `Not saved: ${saved.reason}. End now.`
            }
            out.doc = saved.value
            return savedLine(saved.value)
        }
        const handlers = { submit_setups: makeToolHandler('submit_setups', (d) => onSubmit(d), (e) => `Could not save the setups: ${e.message}`, LOG) }
        let reply = ''
        try {
            reply = await deps.stream({
                promptOrMessages: [{ role: 'user', content: openingText({ trade, calendar: state?.calendar ?? [], report, facts, cands, today, trigger, prev: fresh ? null : prev, tracks, held: held.map(h => h.key), house: houseText(house, mine) }) }],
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
