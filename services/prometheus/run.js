// ONE RUN OF PROMETHEUS ON ONE COMPANY (docs/design/prometheus-company-layer.md §2–§6; build step 5). Headless: no one
// is at a desk. The company's state is read (state.js), he works it with his tools (tools.js) on the house's research
// model, and hands in THE TRADE (submit_trade); code completes it (pricing.js), writes his new questions into the network
// (questions.js) and saves it (store.js). → `{ ok, trade, cost_usd, questions, attempts, reply }` or `{ ok: false, reason }`.
//
//   runTrade(symbol, { trigger: { kind, detail }, context, changes }, deps)
//     trigger   what made the run — named / asked / switch, or a §7.2 revision (prev is then the live trade)
//     context   what the caller says about the name (the network's call that named it; the user's question)
//     changes   what changed since his last trade, in words (diff.js), for a revision
//
// ONE RUN A NAME AT A TIME (in this process): a second run on a name mid-run is refused (`busy`). Across processes the
// store's claim decides — a revision of a trade another run already revised is `stale`, refused, never two live trades.
//
// THE HAND-IN (onSubmit), in order — each refusal is said back to him, to fix and submit again:
//   1. the draft completed DRY against the run's questions (his pending `pq` ids included) — a shape, a price, an odds error;
//   2. his pending questions committed into the network (once; their ids are kept, so a resubmission may still say pq1);
//   3. the draft's pq ids turned into the network's node ids, completed for real, and saved (stale → the run ends).
// Before 1, THE REPORT (state-chain.md §11.2): the name's next report (inside the EPS window) must be asked — code's
// EPS question priced by him (price_eps; code writes it when the name has none live) and a STORY question decided on the
// report's days (events.storyQuestions: his, the network's, or one he writes). Else refused (reportRefusal).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader } from '../agentUtils.js'
import { resolveStreamFn } from '../llmModels.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { situationDb } from '../situation/sourceDb.js'
import { latestRun, readRunKept } from '../situation/store.js'
import { CNODES, NOT_PROTEUS } from '../situation/companyNetDb.js'
import { companyState, stateText } from './state.js'
import { valuationBase, completeTrade } from './pricing.js'
import { questionBook, commitQuestions, writeEnds, partKey } from './questions.js'
import { epsQuestion, epsFor, EPS_BAND } from '../situation/companyEarnings.js'
import { storyQuestions, STORY_DAYS, nextReportOf, etToday } from '../situation/events.js'
import { loadCalibration } from '../situation/calibration.js'
import { saveTrade } from './store.js'
import { RUN_TOOL_SPECS, makeRunHandlers } from './tools.js'
import { TRIGGERS, REVISION_TRIGGERS } from './model.js'
import { makeHandles } from './handles.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusRun]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/prometheus_trade.md'), LOG)

/** The house's research model for his runs (Roy, 2026-12-04: Luna). */
export const RUN_MODEL = 'gpt-6-luna'
/** Tool rounds a run may take (his reads, his questions, his pricing, a refused hand-in or two). */
export const MAX_ROUNDS = 40
/** Hand-ins a run may make before it is stopped. */
export const MAX_SUBMITS = 4
/** The ledger's row for his runs. */
export const AGENT = 'prometheus'

const _busy = new Set()

const _deps = {
    state: (s) => companyState(s),
    head: async () => { const h = await latestRun(); return h ? readRunKept(h.run_id) : null },
    // The name's next report with its consensus (FMP's rows — the EPS question's own source).
    // The register's own source and rule (events.nextReportOf; review 2026-12-07: two sources woke a name every day).
    report: (s, today) => nextReportOf(s, today),
    cnodes: async () => (await situationDb()).collection(CNODES).find({ status: { $in: ['live', 'resolved'] }, ...NOT_PROTEUS }, { projection: { _id: 0, anchor: 0, review: 0 } }).toArray(),
    base: (s, price) => valuationBase(s, price),
    calibration: () => loadCalibration('prometheus'),
    commit: (pending, o) => commitQuestions(pending, o),
    ends: (ends) => writeEnds(ends),
    save: (t) => saveTrade(t),
    stream: (args) => { const r = resolveStreamFn(RUN_MODEL); return r.streamFn({ model: r.model, ...args }) },
    system: () => _prompt(),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, AGENT, { monitor: true }),
    now: () => new Date(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }
/** Test seam: forget the names mid-run. */
export function _resetBusy() { _busy.clear() }

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

/**
 * THE REPORT in his opening (state-chain.md §11.2): its date, code's EPS question to price (or the live one), the story
 * questions it has (in his names) or that it needs one. `report` `{ date, estimate }` | null; `eps` the book's. Pure.
 */
export function reportText({ report, eps = null, story = [], live = null, name = (id) => id }) {
    if (!report) return null
    const window = `${report.date} to ${addDays(report.date, STORY_DAYS)}`
    return [`THE NEXT REPORT: ${report.date} (consensus EPS $${report.estimate}).`,
        eps ? `- Its EPS question is CODE's — "${eps.q.question}" — answers: ${eps.q.options.map(o => `${o.key} (${o.label})`).join(' · ')}. Price it with price_eps (your odds; the band is ${EPS_BAND * 100}% of the consensus); code answers it from the reported EPS. Rest scenarios on it as pq_eps.`
            : live ? `- Its EPS question is in the network: ${name(live)}.` : null,
        story.length ? `- Its story questions (decided ${window}): ${story.map(name).join(', ')}.`
            : `- It has NO story question: write_question one decided ${window} — what else the report shows that your case turns on (a segment, a margin, guidance, orders), or rest on a network question that asks it. Your trade is refused without one.`].filter(Boolean).join('\n')
}

/**
 * The hand-in's report check → a refusal (text) or null: the next report — a known event, asked whatever his horizons
 * (else the register's gap wakes him again) — needs code's EPS question priced (when the run carries one) and a story
 * question (a live one of the name's, one he rests on, or his pending one). `draft` already in the network's ids
 * (translateDraft); `pending` the book's. Pure.
 */
export function reportRefusal({ symbol, report, eps = null, draft, nodes = [], pending = [] }) {
    if (!report) return null
    if (eps && !eps.priced) return `the report on ${report.date} is a known event: price its EPS question first (price_eps)`
    const ids = [...(draft.questions ?? []), ...(draft.horizons ?? []).flatMap(h => (h.scenarios ?? []).flatMap(s => (s.answers ?? []).map(a => a.node_id)))]
    const held = pending.map(q => ({ node_id: q.id, status: 'live', resolve_by: q.decided_by, about: q.about, ...(q.eps ? { earnings: q.eps.earnings } : {}) }))
    if (storyQuestions(symbol, report.date, [...nodes, ...held], ids).length) return null
    return `the report on ${report.date} is a known event and has no story question: write_question one decided ${report.date} to ${addDays(report.date, STORY_DAYS)} (what else the report shows that your case turns on), or rest on a network question that asks it`
}

/**
 * The hand-in's EVENTS check (one-source.md §3.1) → a refusal (text) or null: every known event he names has its question —
 * a live question of the network's or one he wrote (`pending` the book's, before the commit). `draft` in the network's ids
 * (translateDraft). Pure.
 */
export function eventRefusal({ draft, nodes = [], pending = [] }) {
    const known = new Set([...nodes.filter(n => n.status === 'live').map(n => n.node_id), ...pending.map(q => q.id)])
    const bad = (draft.events ?? []).filter(e => e?.question && !known.has(e.question))
    if (!bad.length) return null
    return `${bad.map(e => `the event "${e.what}" names ${e.question}, which is not a live question`).join('; ')} — name the question that asks it (N… from the state or find_question), or write it (write_question) and name its pq id`
}

/**
 * The hand-in's FOLLOW-UP check (one-source.md §2.6; situation/followups.js — the one rule) → a refusal (text) or null:
 * every answer of his questions on this company at 20%+ has a follow-up or an end. `open` the book's openBranches; `name`
 * his name for a question. Pure.
 */
export function followRefusal(open = [], { book, name = (id) => id }) {
    if (!open.length) return null
    const line = (b) => `${name(b.node_id)} "${String(book.asNode(b.node_id)?.question ?? '').slice(0, 90)}" → ${b.option} (${Math.round(b.p * 100)}%)`
    return `every answer of your questions at 20% or more needs a follow-up under it (write_question with under: { node_id, option }) or an end (end_branch: why it has none) — open: ${open.map(line).join('; ')}`
}

/** His open branches in his first message (one-source.md §2.6). Pure. */
export function followText(open = [], { book, name = (id) => id }) {
    if (!open.length) return null
    return [`YOUR QUESTIONS' OPEN ANSWERS — each needs a follow-up under it or an end (end_branch) before your trade is saved:`,
        ...open.map(b => `- ${name(b.node_id)} "${String(book.asNode(b.node_id)?.question ?? '').slice(0, 120)}" → ${b.option} (${Math.round(b.p * 100)}%)`)].join('\n')
}

/** The run's first message: why he is looking, what changed, the state, today's valuation base. Pure. */
export function openingText({ state, trigger, context = null, changes = null, base, today, handles = null, report = null, follow = null }) {
    const why = {
        named: 'The network named this company — its call reached it.', asked: 'A user asked the forecast about this company.',
        switch: 'You take over this company\'s coverage: your first trade on it.',
    }[trigger.kind] ?? `A revision of your live trade: ${trigger.kind.replace(/_/g, ' ')}.`
    const fwd = base?.fwd ?? {}
    // The state first: it names the questions (N1, N2, …), so what changed — written before it — can be said in those names.
    const st = stateText(state, handles ? { handle: (id) => handles.of(id) } : {})
    const say = (text) => (handles ? handles.speak(text) : text)
    return [`TODAY: ${today}. COMPANY: ${state.symbol}${state.name ? ` (${state.name})` : ''}.`,
        `WHY THIS RUN: ${why}${trigger.detail ? ` ${say(trigger.detail)}` : ''}`,
        context ? `WHAT THE CALLER SAYS: ${context}` : null,
        changes ? `\nWHAT CHANGED SINCE YOUR LAST TRADE:\n${say(changes)}` : null,
        `\nTODAY'S VALUATION BASE (what a scenario leaves out): the Street's ${base?.fwd_label ?? 'forward numbers'} — EPS ${fwd.pe ?? 'n/a'}, revenue ${fwd.ev_sales ?? 'n/a'}, EBITDA ${fwd.ev_ebitda ?? 'n/a'}; diluted shares ${base?.shares ?? 'n/a'}, net debt ${base?.net_debt ?? 'n/a'}.`,
        '', st, '', report ? `${say(report)}\n` : null, follow ? `${say(follow)}\n` : null,
        'Work the company, then hand in the trade with submit_trade.'].filter(x => x !== null).join('\n')
}

/**
 * A draft in the network's node ids: his pq ids through `idOf` (once committed), the network's questions through his
 * names for them (`handles`: N1, N2, …); anything else is left (completeTrade refuses an unknown one). Pure.
 */
export function translateDraft(draft, idOf, handles = null) {
    const t = (id) => idOf.get(id) ?? handles?.id(id) ?? id
    return {
        ...draft,
        questions: (draft.questions ?? []).map(t),
        ...(Array.isArray(draft.events) ? { events: draft.events.map(e => ({ ...e, question: e?.question ? t(e.question) : e?.question })) } : {}),
        horizons: (draft.horizons ?? []).map(h => ({ ...h, scenarios: (h.scenarios ?? []).map(s => ({ ...s, answers: (s.answers ?? []).map(a => ({ ...a, node_id: t(a.node_id) })) })) })),
    }
}

/** The saved trade in one line, as he is told. Pure. */
export const savedLine = (t) => `Saved: ${t.symbol} — ${t.has_trade ? 'a trade' : 'no trade'}: ${t.horizons.map(h => `${h.ends_on} ${h.verdict.toUpperCase()}${h.pt ? ` PT $${h.pt}` : ' (quiet)'}`).join(' · ')}. Your work is done — end with one line.`

/**
 * ONE RUN on `symbol` (the top of this file). Never throws.
 */
export async function runTrade(symbol, { trigger = { kind: 'named' }, context = null, changes = null } = {}, deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return { ok: false, reason: 'no symbol' }
    if (!TRIGGERS.includes(trigger?.kind)) return { ok: false, reason: `unknown trigger ${trigger?.kind}` }
    if (_busy.has(sym)) return { ok: false, reason: 'busy' }
    _busy.add(sym)
    let cost = 0, payer = null
    const started = deps.now()
    try {
        try { payer = await deps.payer() } catch { /* unbooked */ }
        const onUsage = (usage, m = RUN_MODEL) => { cost += calcCost(m, usage); if (payer) Promise.resolve(deps.record(payer, m, usage)).catch(() => {}) }
        await deps.calibration()
        const state = await deps.state(sym)
        if (!state) return { ok: false, reason: 'the house cannot read the company (no price)', cost_usd: 0 }
        const prev = state.past?.live?.id ?? null
        if (REVISION_TRIGGERS.includes(trigger.kind) && !prev) return { ok: false, reason: `a ${trigger.kind} revision needs a live trade — there is none`, cost_usd: 0 }
        // Today in New York — the register's day (review 2026-12-07: UTC's ran a day ahead in the evening).
        const today = etToday(started)
        const [head, cnodes, base, report] = await Promise.all([
            deps.head().catch(() => null), Promise.resolve(deps.cnodes()).catch(() => []), deps.base(sym, state.price),
            Promise.resolve().then(() => deps.report?.(sym, today) ?? null).catch(() => null),
        ])
        const allNodes = [...(head?.nodes ?? []), ...cnodes]
        const book = questionBook(allNodes)
        // The report's EPS question: code writes it when the name has none live, he prices it (state-chain.md §11.2).
        // THIS report's (its date), never last quarter's still open; without a consensus code cannot write one (the
        // register's "source" gap — no wake).
        const liveEps = report ? epsFor(cnodes, sym, report.date)[0] ?? null : null
        if (report && !liveEps && typeof report.estimate === 'number') book.setEps(epsQuestion({ key: partKey(sym) }, { symbol: sym, name: state.name }, report, null, today))
        const liveNodes = () => allNodes.filter(n => n.status === 'live')
        // His own live questions on this company — the follow-up rule's (one-source.md §2.6); his new ones join at the commit.
        const mine = new Set(cnodes.filter(n => n.status === 'live' && n.by === 'prometheus' && n.part === partKey(sym)).map(n => n.node_id))
        const out = { trade: null, submits: 0, idOf: new Map(), written: [], dropped: [], fatal: null }
        // His names for the network's questions (handles.js): he never copies a node id; a refusal is said in his names
        // (his own questions, once in the network, still by their pq ids).
        const handles = makeHandles()
        const say = (text) => { let t = String(text ?? ''); for (const [pq, id] of out.idOf) t = t.split(id).join(pq); return handles.speak(t) }

        const onSubmit = async (draft) => {
            if (out.trade) return 'Already saved — your work is done.'
            if (++out.submits > MAX_SUBMITS) { out.fatal = 'too many refused hand-ins'; return 'Stopped: too many refused hand-ins. End now.' }
            const made_at = deps.now().toISOString()
            const ctx = { symbol: sym, today, made_at, model: RUN_MODEL, trigger, prev, state, base }
            // 0. The report asked (the top of this file).
            const r0 = reportRefusal({ symbol: sym, report, eps: book.eps, draft: translateDraft(draft, out.idOf, handles), nodes: liveNodes(), pending: book.pending })
            if (r0) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: r0 }); return `Refused: ${say(r0)}` }
            const e0 = eventRefusal({ draft: translateDraft(draft, out.idOf, handles), nodes: liveNodes(), pending: book.pending })
            if (e0) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: e0 }); return `Refused: ${say(e0)}` }
            const f0 = followRefusal(book.openBranches(mine), { book, name: (id) => (book.pending.some(q => q.id === id) ? id : handles.of(id) ?? id) })
            if (f0) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: 'open follow-up branches' }); return `Refused: ${say(f0)}` }
            // 1. Dry, against his pending questions too.
            const dry = completeTrade(translateDraft(draft, out.idOf, handles), { ...ctx, oddsOf: (id, k) => book.oddsOf(id, k), answersOf: (id) => book.answersOf(id) })
            if (!dry.ok) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: dry.reason }); return `Refused: ${say(dry.reason)}` }
            // 2. His questions into the network — once.
            if (book.pending.length) {
                const c = await deps.commit(book.pending.splice(0), { symbol: sym, today, onUsage })
                cost += c.cost_usd ?? 0
                if (!c.ok) { out.fatal = `his questions could not be written: ${c.reason}`; return `Not saved: your questions could not be written into the network (${c.reason}). End now.` }
                for (const [k, v] of c.idOf) out.idOf.set(k, v)
                out.written.push(...c.nodes.map(n => n.node_id))
                for (const n of c.nodes) mine.add(n.node_id)
                allNodes.push(...c.nodes)
                // The dry check of the next hand-in knows them (a refused step 3, resubmitted on pq ids, was refused "no live question").
                book.absorb(c.nodes)
                out.dropped = c.dropped ?? []
            }
            // 2b. The report asked AS WRITTEN (review 2026-12-07: a question hung under a later one is decided on that one's
            // day — passed pending, a gap in the register, a wake every day).
            const r1 = reportRefusal({ symbol: sym, report, eps: book.eps, draft: translateDraft(draft, out.idOf, handles), nodes: liveNodes(), pending: [] })
            if (r1) {
                const asWritten = out.written.map(id => allNodes.find(n => n.node_id === id)).filter(Boolean).map(n => `"${n.question}" decided by ${n.resolve_by}`).join('; ')
                logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: r1, as_written: asWritten })
                return `Refused: ${say(r1)}. Your questions as the network wrote them: ${asWritten || 'none kept'} (a question under another is decided on that one's day).`
            }
            // 2c. Every event's question AS WRITTEN (one the network dropped at the commit is no question).
            const e1 = eventRefusal({ draft: translateDraft(draft, out.idOf, handles), nodes: liveNodes() })
            if (e1) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: e1 }); return `Refused: ${say(e1)}` }
            // 3. For real, on the network's ids (a question the network dropped is unknown now: a scenario on it is refused).
            const now = questionBook(allNodes)
            const real = completeTrade(translateDraft(draft, out.idOf, handles), { ...ctx, oddsOf: (id, k) => now.oddsOf(id, k), answersOf: (id) => now.answersOf(id) })
            if (!real.ok) {
                const note = out.dropped?.length ? ` Your questions in the network: ${[...out.idOf.keys()].join(', ') || 'none kept'}; dropped: ${out.dropped.map(d => `"${d.question}" (${d.note})`).join('; ')} — rest no scenario on a dropped one.` : ''
                logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: real.reason })
                return `Refused: ${say(real.reason)}.${note}`
            }
            const saved = await deps.save(real.value)
            if (!saved.ok) {
                if (String(saved.reason).startsWith('stale')) { out.fatal = saved.reason; return 'Not saved: another run revised this company meanwhile. End now.' }
                return `Refused: ${saved.reason}`
            }
            out.trade = saved.value
            // The ends he gave his live questions' answers (end_branch), written now the trade stands.
            if (book.ends.size) {
                const w = await Promise.resolve().then(() => deps.ends?.(book.ends)).catch(err => ({ ok: false, reason: err.message }))
                if (w && !w.ok) logger.warn(LOG, 'his ends were not written', { symbol: sym, reason: w.reason })
            }
            return savedLine(saved.value)
        }

        const handlers = makeRunHandlers({ symbol: sym, today, state, base, book, handles, mine, network: { run: head, cnodes }, onSubmit })
        let reply = ''
        try {
            reply = await deps.stream({
                promptOrMessages: [{ role: 'user', content: openingText({ state, trigger, context, changes, base, today, handles,
                    report: reportText({ report, eps: book.eps, live: liveEps, story: report ? storyQuestions(sym, report.date, liveNodes(), state.past?.live?.questions ?? []) : [], name: (id) => handles.of(id) }),
                    follow: followText(book.openBranches(mine), { book, name: (id) => (book.pending.some(q => q.id === id) ? id : handles.of(id) ?? id) }) }) }],
                systemPrompt: deps.system(), tools: RUN_TOOL_SPECS, toolHandlers: handlers, maxContinuations: MAX_ROUNDS, onUsage,
            })
        } catch (err) {
            logger.warn(LOG, 'the run broke off', { symbol: sym, error: err.message, saved: Boolean(out.trade) })
            if (!out.trade) return { ok: false, reason: `the run broke off: ${err.message}`, cost_usd: cost, questions: out.written }
        }
        const secs = Math.round((deps.now() - started) / 1000)
        if (!out.trade) {
            logger.warn(LOG, 'no trade saved', { symbol: sym, trigger: trigger.kind, submits: out.submits, fatal: out.fatal, cost_usd: cost.toFixed(3), secs })
            return { ok: false, reason: out.fatal ?? (out.submits ? 'every hand-in was refused' : 'he handed in no trade'), cost_usd: cost, questions: out.written, attempts: out.submits, reply }
        }
        logger.info(LOG, 'run done', { symbol: sym, trigger: trigger.kind, trade: out.trade.id, has_trade: out.trade.has_trade, questions: out.written.length, submits: out.submits, cost_usd: cost.toFixed(3), secs })
        return { ok: true, trade: out.trade, cost_usd: cost, questions: out.written, attempts: out.submits, reply }
    } catch (err) {
        logger.warn(LOG, 'the run failed', { symbol: sym, error: err.message })
        return { ok: false, reason: err.message, cost_usd: cost }
    } finally {
        _busy.delete(sym)
    }
}
