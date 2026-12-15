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
// Before 1, THE EVENTS (one-source.md §3.1): every known event he names has its question. His questions are the new
// network's since 2026-12-13 (questions.js): the company's next results are the network's own question, so the old
// report check (code's EPS question, a story question) and the follow-up rule are gone with the old network.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader } from '../agentUtils.js'
import { resolveStreamFn } from '../llmModels.js'
import { modelFor } from '../network/models.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { companyState, stateText } from './state.js'
import { valuationBase, completeTrade } from './pricing.js'
import { questionBook, commitQuestions } from './questions.js'
import { worldInputs } from '../network/company.js'
import { readingsOf } from './worlds.js'
import { etToday } from '../house/dates.js'
import { saveTrade } from './store.js'
import { RUN_TOOL_SPECS, makeRunHandlers } from './tools.js'
import { TRIGGERS, REVISION_TRIGGERS } from './model.js'
import { makeHandles } from './handles.js'
import { logger } from '../logger.service.js'
import { ensureStandard } from '../network/standard.js'

const LOG = '[prometheusRun]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/prometheus_trade.md'), LOG)

/** The house's research model for his runs (Roy, 2026-12-04: Luna). */
export const RUN_MODEL = modelFor('trade')
/** Tool rounds a run may take (his reads, his questions, his pricing, a refused hand-in or two). */
export const MAX_ROUNDS = 40
/** Hand-ins a run may make before it is stopped. */
export const MAX_SUBMITS = 4
/** The ledger's row for his runs. */
export const AGENT = 'prometheus'

const _busy = new Set()

const _deps = {
    state: (s) => companyState(s),
    base: (s, price) => valuationBase(s, price),
    commit: (pending, o) => commitQuestions(pending, o),
    // The standard questions (network/standard.js: every report inside his horizons) written and priced before he reads.
    standard: (s) => ensureStandard(s),
    worlds: () => worldInputs(),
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

/** The run's first message: why he is looking, what changed, the state, today's valuation base. Pure. */
export function openingText({ state, trigger, context = null, changes = null, base, today, handles = null }) {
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
        '', st, '',
        'Work the company, then hand in the trade with submit_trade.'].filter(x => x !== null).join('\n')
}

/**
 * "What breaks it" in words: a name he wrote in it (N3, pq2 — a run's names, meaningless once saved; 12 of 92 trades on
 * 2026-12-13 read "N3 / above_150"), with the answer after a slash, said as the question and its answer. A name not
 * known stays. Pure.
 */
export function breaksText(text, t, nodeOf) {
    if (typeof text !== 'string') return text
    return text.replace(/\b(N\d+|pq\d+)\b(?:\s*\/\s*([a-z0-9_]+))?/gi, (all, name, key) => {
        const n = nodeOf?.(t(name))
        if (!n?.question) return all
        const label = key ? ((n.options ?? []).find(o => o.key === key)?.label ?? key) : null
        return `"${n.question}"${label ? ` → ${label}` : ''}`
    })
}

/**
 * A draft in the network's node ids: his pq ids through `idOf` (once committed), the network's questions through his
 * names for them (`handles`: N1, N2, …); anything else is left (completeTrade refuses an unknown one). Each horizon's
 * `breaks` said in words (`nodeOf`: node id → the question). Pure.
 */
export function translateDraft(draft, idOf, handles = null, nodeOf = null) {
    const t = (id) => idOf.get(id) ?? handles?.id(id) ?? id
    return {
        ...draft,
        questions: (draft.questions ?? []).map(t),
        ...(Array.isArray(draft.events) ? { events: draft.events.map(e => ({ ...e, question: e?.question ? t(e.question) : e?.question })) } : {}),
        horizons: (draft.horizons ?? []).map(h => ({ ...h, ...(nodeOf && typeof h.breaks === 'string' ? { breaks: breaksText(h.breaks, t, nodeOf) } : {}), scenarios: (h.scenarios ?? []).map(s => ({ ...s, answers: (s.answers ?? []).map(a => ({ ...a, node_id: t(a.node_id) })) })),
            ...(Array.isArray(h.effects) ? { effects: h.effects.map(e => ({ ...e, node_id: t(e?.node_id) })) } : {}) })),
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
        if (deps.standard) { const st = await Promise.resolve(deps.standard(sym)).catch(() => null); cost += st?.cost_usd ?? 0 }
        const state = await deps.state(sym)
        if (!state) return { ok: false, reason: 'the house cannot read the company (no price)', cost_usd: 0 }
        const prev = state.past?.live?.id ?? null
        if (REVISION_TRIGGERS.includes(trigger.kind) && !prev) return { ok: false, reason: `a ${trigger.kind} revision needs a live trade — there is none`, cost_usd: 0 }
        // Today in New York — the register's day (review 2026-12-07: UTC's ran a day ahead in the evening).
        const today = etToday(started)
        const base = await deps.base(sym, state.price)
        // Every question named in his state, in the network's node shape (network/company.js) — the state carries them.
        const allNodes = [...(state.nodes ?? [])]
        const book = questionBook(allNodes)
        const liveNodes = () => allNodes.filter(n => n.status === 'live')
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
            // HIS HAND-IN IS EFFECTS ONLY (prometheus-world-pricing.md): the paths are code's, summed from the worlds.
            const own = (draft?.horizons ?? []).findIndex(h => Array.isArray(h?.scenarios) && h.scenarios.length)
            if (own >= 0) return `Refused: horizon ${own + 1} has scenarios — write effects instead (what each answer does to the value); code prices the worlds into paths`
            const e0 = eventRefusal({ draft: translateDraft(draft, out.idOf, handles), nodes: liveNodes(), pending: book.pending })
            if (e0) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: e0 }); return `Refused: ${say(e0)}` }
            // 1. Dry, against his pending questions too.
            const dry = completeTrade(translateDraft(draft, out.idOf, handles), { ...ctx, worlds: { inputs: await deps.worlds(), pending: book.pending }, readings: readingsOf(state, book.pending), oddsOf: (id, k) => book.oddsOf(id, k), answersOf: (id) => book.answersOf(id) })
            if (!dry.ok) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: dry.reason }); return `Refused: ${say(dry.reason)}` }
            // 2. His questions into the network — once.
            if (book.pending.length) {
                const c = await deps.commit(book.pending.splice(0), { symbol: sym, today, onUsage })
                cost += c.cost_usd ?? 0
                if (!c.ok) { out.fatal = `his questions could not be written: ${c.reason}`; return `Not saved: your questions could not be written into the network (${c.reason}). End now.` }
                for (const [k, v] of c.idOf) out.idOf.set(k, v)
                out.written.push(...c.nodes.map(n => n.node_id))
                allNodes.push(...c.nodes)
                // The dry check of the next hand-in knows them (a refused step 3, resubmitted on pq ids, was refused "no live question").
                book.absorb(c.nodes)
                out.dropped = c.dropped ?? []
            }
            // 2c. Every event's question AS WRITTEN (one the network dropped at the commit is no question).
            const e1 = eventRefusal({ draft: translateDraft(draft, out.idOf, handles), nodes: liveNodes() })
            if (e1) { logger.info(LOG, 'a hand-in refused', { symbol: sym, n: out.submits, reason: e1 }); return `Refused: ${say(e1)}` }
            // 3. For real, on the network's ids (a question the network dropped is unknown now: a scenario on it is refused).
            const now = questionBook(allNodes)
            const nodeOf = (id) => allNodes.find(n => n.node_id === id)
            const real = completeTrade(translateDraft(draft, out.idOf, handles, nodeOf), { ...ctx, worlds: { inputs: await deps.worlds() }, readings: readingsOf(state, allNodes.filter(n => out.written.includes(n.node_id)).map(n => ({ id: n.node_id, options: n.options }))), oddsOf: (id, k) => now.oddsOf(id, k), answersOf: (id) => now.answersOf(id) })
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
            return savedLine(saved.value)
        }

        const handlers = makeRunHandlers({ symbol: sym, today, state, base, book, handles, onSubmit })
        let reply = ''
        try {
            reply = await deps.stream({
                promptOrMessages: [{ role: 'user', content: openingText({ state, trigger, context, changes, base, today, handles }) }],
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
