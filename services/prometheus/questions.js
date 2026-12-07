// HIS QUESTIONS — what can make the company go up or down, written into the network (docs/design/prometheus-company-
// layer.md §3, §6; build step 4).
//
// During a run he WRITES a question (write_question): an event, dated (decided by), with who will say how it ended (its
// source), 2–4 answers with HIS odds and what to watch for each, about his company (and, going out sideways, a peer, a
// supplier or a customer), standing alone or hung under a network answer. It is checked at once and held in the run
// (`pending`, id `pq<n>`) — a scenario may rest on it by that id.
//
// When the run hands in its trade, the run's questions are COMMITTED (commitQuestions): into a company part of HIS own
// (`pro:<SYMBOL>`, source `prometheus`, beside the caps) in the network's own records, so the network's weekly review
// moves them on the news, resolves and grades them like any company question:
//   1. shaped as a company question (companyParts.shapeCompanyQuestion) and made nodes with HIS odds (odds.toNodes —
//      calibrated by his record first, the raw odds kept beside: `p_raw`, §3);
//   2. MAPPED onto the companies by the network's mapping step (companyParts.mapPart: relative to each one's own
//      industry, two runs agreed) — and the main network's branches over his company's basket with them (a name new to
//      the network is built from above);
//   3. LINKED to every live question, the network's and the parts' (odds.storyLinks);
//   4. saved: the part upserted (its picked names, links and mapped branches grown), the nodes inserted.
// → the map from his ids to the nodes' ids, so the trade's scenarios name the network's questions.
//
// FOLLOW-UPS (one-source.md §2.6, build step 5): THE ONE RULE (situation/followups.openBranches) on his questions — every
// answer of his at 20% or more, under the depth limit, has a follow-up (a question `under` it — a network answer, or one of
// his own written earlier this run, pq…) or `ends` (why it has none: an answer's own `ends` when he writes it, end_branch
// for one already live). The hand-in is refused while one of his is open (run.js); a live one open wakes him (the event
// register → revision's follow_up_gap). The `ends` he gives a live question are written at the save (writeEnds).

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { PARTS } from '../situation/companyNetDb.js'
import { readHead, readCompany, insertCompany, updateCompany, HEAVY } from '../situation/questionStore.js'
import { addLinks } from '../situation/links.js'
import { shapeCompanyQuestion, withWritten, mapPart, partBranches, partLayer, linkCandidates, factLine, asksEps, PROMETHEUS } from '../situation/companyParts.js'
import { EPS_KEYS, epsDue } from '../situation/companyEarnings.js'
import { toNodes, storyLinks } from '../situation/odds.js'
import { marginal } from '../situation/propagate.js'
import { LOOK } from '../situation/companyLook.js'
import { KEY, realDate } from '../situation/model.js'
import { openBranches, depthOf, MAX_DEPTH } from '../situation/followups.js'
import { calibrate, paramsOf } from '../situation/calibration.js'
import { TICKER } from './model.js'
import { logger } from '../logger.service.js'
import { STOCK } from '../assets/index.js'

const LOG = '[prometheusQuestions]'
export const SOURCE = PROMETHEUS
// A covered name's part: the STOCK's (assets/stock.js — one-source.md §4).
export const partKey = (symbol) => STOCK.partKey(symbol)
export const isHisPart = (p) => p?.source === SOURCE
/** His questions in one run: a GUARD (one-source.md §5b), 10× the old 8 — every known event is asked, none cut. */
export const MAX_PER_RUN = 80
/** A question is decided within 24 months and a week, no sooner than tomorrow. */
const MAX_DAYS = 738
const SUM_TOLERANCE = 0.011
const IMPACTS = ['medium', 'high']
const DAY_MS = 86_400_000

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const ok = (value) => ({ ok: true, value })
const bad = (reason) => ({ ok: false, reason })
const isProb = (p) => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1

/**
 * One question as he writes it → `{ ok, value }` (the run's pending shape) or `{ ok: false, reason }` said back to him.
 * `about`: tickers, his company first when it is about it; `under`: a network answer it hangs under ({ node_id, option }),
 * checked by the caller against the live questions. Pure.
 */
export function checkQuestion(q = {}, { symbol, today }) {
    const question = clean(q.question, 300)
    if (question.length < 12) return bad('question: one event, in a sentence, decided by a date')
    if (!realDate(q.decided_by)) return bad('decided_by: the date it is decided by (YYYY-MM-DD)')
    const days = Math.round((Date.parse(`${q.decided_by}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS)
    if (days < 1 || days > MAX_DAYS) return bad('decided_by: after today and within 24 months')
    const source = clean(q.source, 160)
    if (!source) return bad('source: who will say how it ended (the company\'s release, an agency, a court, an index provider)')
    const about = [...new Set((Array.isArray(q.about) ? q.about : [symbol]).map(s => clean(s, 12).toUpperCase()).filter(s => TICKER.test(s)))]
    if (!about.length) return bad('about: the tickers it is about — your company, or a peer, supplier or customer')
    const raw = Array.isArray(q.options) ? q.options : []
    if (raw.length < 2 || raw.length > 4) return bad('options: 2–4 answers that between them cover what can happen')
    const options = []
    for (const o of raw) {
        if (!KEY.test(String(o?.key ?? ''))) return bad('options: each needs a lower_snake key')
        if (!clean(o.label, 160)) return bad(`option ${o.key}: its label`)
        if (!isProb(o.p)) return bad(`option ${o.key}: p, your odds, 0–1`)
        if (!clean(o.watch, 240)) return bad(`option ${o.key}: watch — what would show it is happening`)
        options.push({ key: o.key, label: clean(o.label, 160), p: o.p, watch: clean(o.watch, 240), ...(clean(o.ends, 240) ? { ends: clean(o.ends, 240) } : {}) })
    }
    if (new Set(options.map(o => o.key)).size !== options.length) return bad('options: the keys must differ')
    const sum = options.reduce((t, o) => t + o.p, 0)
    if (Math.abs(sum - 1) > SUM_TOLERANCE) return bad(`options: your odds sum to ${sum.toFixed(3)}, not 1`)
    if (/\bprice\b.{0,30}\b(above|below|over|under|reach(es)?|exceeds?)\b|\b(close|trade)s? (above|below|at) \$/i.test(question)) return bad('an EVENT, never a price — ask what would move it (a print, a ruling, a launch, a contract)')
    // The EPS against the consensus is CODE's question (state-chain.md §11.2): he prices it (price_eps), never writes it.
    if (asksEps(question)) return bad("EPS against the consensus is code's question — price it with price_eps, never write it")
    const under = q.under?.node_id ? { node_id: clean(q.under.node_id, 80), option: String(q.under.option ?? '') } : null
    if (under && !KEY.test(under.option)) return bad('under: { node_id, option } of a network answer')
    return ok({ question, decided_by: q.decided_by, source, about, options, why: clean(q.why, 300), impact: IMPACTS.includes(q.impact) ? q.impact : 'medium', under })
}

/**
 * The run's question book: what he wrote this run (`pending`) and the network's live questions, so a scenario's answer
 * can be read (`oddsOf`) and a question found (`all`). `nodes`: the head's and the parts' live and resolved questions. Pure.
 */
export function questionBook(nodes = []) {
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const pending = []
    // His pq numbers run on across a commit (pq1 stays the committed one's in the run's idOf — CR 2026-12-04).
    let written = 0
    // The report's EPS question, written by CODE (companyEarnings.epsQuestion — the writer's shape), priced by him
    // (state-chain.md §11.2; Roy, 2026-12-07: it waits for his odds, never in the network unpriced). Beside his limit.
    let eps = null, epsPriced = false
    return {
        pending,
        /** Code's EPS question for this run (the writer's shape), or none. */
        setEps(q) { eps = q ? { q, id: EPS_ID } : null; epsPriced = false },
        /** The EPS question this run carries → `{ q, id, priced }` | null. */
        get eps() { return eps ? { ...eps, priced: epsPriced } : null },
        /** His odds on code's EPS question → `{ ok, value }` (the pending question) or `{ ok: false, reason }`. Priced again, it is replaced. */
        priceEps(p = {}, why = '') {
            if (!eps) return bad('there is no EPS question to price this run')
            if (!EPS_KEYS.every(k => isProb(p[k]))) return bad(`give each of ${EPS_KEYS.join(', ')} your odds, 0–1`)
            const sum = EPS_KEYS.reduce((t, k) => t + p[k], 0)
            if (Math.abs(sum - 1) > SUM_TOLERANCE) return bad(`your odds sum to ${sum.toFixed(3)}, not 1`)
            const e = eps.q.earnings
            const value = { id: EPS_ID, question: eps.q.question, decided_by: epsDue(e.report_on), source: "the company's release, as FMP reports its EPS (code answers it)",
                about: [e.symbol], why: clean(why, 300) || eps.q.why, impact: 'medium', under: null, eps: eps.q,
                options: eps.q.options.map(o => ({ key: o.key, label: o.label, p: p[o.key], watch: `the reported EPS ${o.key === 'beats' ? `above $${e.hi}` : o.key === 'misses' ? `below $${e.lo}` : `from $${e.lo} to $${e.hi}`}` })) }
            const i = pending.findIndex(x => x.id === EPS_ID)
            if (i >= 0) pending[i] = value; else pending.push(value)
            epsPriced = true
            return ok(value)
        },
        /** His questions as the network took them (a commit): known by their node ids from now on. */
        absorb(list = []) {
            for (const n of list) { byId.set(n.node_id, n); if (!nodes.includes(n)) nodes.push(n) }
        },
        known: (id) => byId.has(id) || pending.some(q => q.id === id),
        option: (id, key) => (byId.get(id)?.options ?? pending.find(q => q.id === id)?.options ?? []).some(o => o.key === key),
        /** A question's answer keys he can rest on (a live network question's, or his pending one's), or null — no such question. */
        answersOf(id) {
            const q = pending.find(x => x.id === id)
            if (q) return q.options.map(o => o.key)
            const n = byId.get(id)
            return n && n.status === 'live' ? (n.options ?? []).filter(o => !o.dormant).map(o => o.key) : null
        },
        add(q) {
            if (written >= MAX_PER_RUN) return bad(`at most ${MAX_PER_RUN} questions a run — rest the rest of the trade on the network's`)
            if (pending.some(x => x.question.toLowerCase() === q.question.toLowerCase())) return bad('you wrote that question already this run')
            // Under a network answer, or one of his own written earlier this run (pq…): a follow-up, conditional on it.
            if (q.under && !((byId.get(q.under.node_id)?.status === 'live' || pending.some(x => x.id === q.under.node_id)) && this.option(q.under.node_id, q.under.option))) return bad(`under: no live network answer, nor one of yours this run, ${q.under.node_id} / ${q.under.option}`)
            if (q.under && depthOf(this.asNode(q.under.node_id), new Map(this.all().map(n => [n.node_id, n]))) >= MAX_DEPTH) return bad(`under: ${q.under.node_id} is ${MAX_DEPTH} levels down already — the deepest a follow-up goes; end that answer instead (end_branch)`)
            const value = { id: `pq${++written}`, ...q }
            pending.push(value)
            return ok(value)
        },
        /** A question as a node (a pending one's shape: his, live, hung under its `under`). */
        asNode(id) {
            const q = pending.find(x => x.id === id)
            return q ? { node_id: q.id, status: 'live', by: SOURCE, part: null, question: q.question, given: q.under ? { node_id: q.under.node_id, option: q.under.option } : null,
                options: q.options.map(o => ({ key: o.key, label: o.label, p: o.p, ...(o.ends ? { ends: o.ends } : {}) })) } : byId.get(id) ?? null
        },
        /** Every question known this run, his pending ones as nodes. */
        all() { return [...nodes, ...pending.map(q => this.asNode(q.id))] },
        /** The ends he gave this run to answers of his LIVE questions: Map `node_id|option` → why (written at the save). */
        ends: new Map(),
        /**
         * END A BRANCH (one-source.md §2.6): an answer of his — a pending question's, or a live one of his (`mine`: his live
         * node ids) — gets `ends`, why it has no follow-up. → `{ ok }` or `{ ok: false, reason }`.
         */
        endBranch(id, option, why, mine = new Set()) {
            const reason = clean(why, 240)
            if (!reason) return bad('why — one line: why this answer has no follow-up')
            const q = pending.find(x => x.id === id)
            if (q) {
                const o = q.options.find(x => x.key === option)
                if (!o) return bad(`${id} has no answer ${option} (${q.options.map(x => x.key).join(', ')})`)
                o.ends = reason
                return ok({ id, option })
            }
            const n = byId.get(id)
            if (!n || n.status !== 'live' || !mine.has(id)) return bad(`${id} is not a live question of yours on this company`)
            if (!n.options?.some(o => o.key === option)) return bad(`${id} has no answer ${option} (${(n.options ?? []).map(o => o.key).join(', ')})`)
            this.ends.set(`${id}|${option}`, reason)
            return ok({ id, option })
        },
        /** THE ONE RULE on his questions (`mine` his live node ids on this company): the branches still open. */
        openBranches(mine = new Set()) {
            const all = this.all()
            const his = all.filter(n => mine.has(n.node_id) || pending.some(q => q.id === n.node_id))
            return openBranches(his, { all, ends: this.ends })
        },
        /** The chance of an answer: a pending question's own odds (calibrated); a network question's through its branch above. */
        oddsOf(id, key) {
            const q = pending.find(x => x.id === id)
            if (q) { const o = q.options.find(x => x.key === key); return o ? calibrated(q.options, o.key) : null }
            const n = byId.get(id)
            if (!n || n.status !== 'live' || !n.options?.some(o => o.key === key)) return null
            return marginal(nodes, id, key, byId)
        },
    }
}

/** The run's id for code's EPS question (beside his pq numbers). */
export const EPS_ID = 'pq_eps'

/** The calibrated chance of one answer among its options (calibration.calibrate, renormalised). Pure. */
export function calibrated(options, key, cal = (p) => calibrate(p, paramsOf('prometheus'))) {
    const c = options.map(o => ({ key: o.key, p: cal(o.p) }))
    const sum = c.reduce((t, o) => t + o.p, 0)
    const hit = c.find(o => o.key === key)
    return hit && sum > 0 ? Math.round((hit.p / sum) * 10000) / 10000 : null
}

const _deps = {
    head: () => readHead(),
    readDb: () => situationDb(),
    writeDb: () => situationWriteDb(),
    map: (nodes, targets, o) => mapPart(nodes, targets, o),
    links: (nodes, extra) => storyLinks(nodes, extra),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The ends he gave answers of his LIVE questions this run (`ends`: Map `node_id|option` → why) written onto them — his
 * own (`by` prometheus), still live. → `{ ok, written }`. Never throws.
 */
export async function writeEnds(ends = new Map(), deps = _deps) {
    if (!ends.size) return { ok: true, written: 0 }
    try {
        const db = await deps.writeDb()
        let written = 0
        for (const [k, why] of ends) {
            const [node_id, option] = k.split('|')
            const w = await updateCompany({ node_id, by: SOURCE, status: 'live', 'options.key': option }, { 'options.$.ends': why }, { db })
            written += w?.modifiedCount ?? w?.matchedCount ?? 0
        }
        return { ok: true, written }
    } catch (err) {
        logger.warn(LOG, 'his ends could not be written', err.message)
        return { ok: false, reason: err.message, written: 0 }
    }
}

/**
 * Commit the run's questions (the top of this file) → `{ ok: true, idOf: Map(pq id → node id), nodes, dropped, part,
 * cost_usd }` or `{ ok: false, reason }`. No pending question: nothing written, an empty map. `onUsage` books the
 * mapping's and the links' calls. Never throws.
 */
export async function commitQuestions(pending, { symbol, today, onUsage = () => {} }, deps = _deps) {
    if (!pending?.length) return { ok: true, idOf: new Map(), nodes: [], dropped: [], part: null, cost_usd: 0 }
    const sym = String(symbol).toUpperCase(), key = partKey(sym)
    let cost = 0
    try {
        const head = await deps.head()
        if (!head) return { ok: false, reason: 'no network run to write into' }
        const rdb = await deps.readDb()
        const syms = [...new Set([sym, ...pending.flatMap(q => q.about)])]
        const [stored, looks, others] = await Promise.all([
            rdb.collection(PARTS).findOne({ key }, { projection: { _id: 0 } }),
            rdb.collection(LOOK).find({ symbol: { $in: syms } }, { projection: { _id: 0 } }).toArray(),
            readCompany({ proteus: false }, { db: rdb, projection: HEAVY }),
        ])
        const look = new Map(looks.map(d => [d.symbol, d]))
        const me = look.get(sym)
        const basket = stored?.basket ?? me?.basket ?? null
        const names = new Map((head.industries ?? []).map(r => [`${r.level}:${r.code}`, r.name]))
        // The picked: his company first, then every side a question of his goes out to.
        const picked = [...(stored?.picked ?? [{ symbol: sym, exposure: 'the company the house covers' }])]
        for (const s of syms) if (!picked.some(p => p.symbol === s)) picked.push({ symbol: s, exposure: `a side of ${sym} the house's analyst asks about` })
        const part = { key, kind: 'co', source: SOURCE, symbol: sym, basket, name: me?.name ?? stored?.name ?? sym,
            paths: (head.industries ?? []).find(r => `${r.level}:${r.code}` === basket)?.paths ?? [] }
        const branches = partBranches(part, head)
        const pickedSet = new Set(picked.map(p => p.symbol))
        const layer = partLayer(part, me ? [me] : [])
        const questions = [], odds = new Map()
        for (const q of pending) {
            // Code's EPS question goes in in code's shape (its earnings, its band, its due date — withWritten), at his odds.
            const s = q.eps ? { ...q.eps, id: q.id, tree: part.key.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase().slice(0, 40), layer, why: q.why || q.eps.why }
                : shapeCompanyQuestion({ question: q.question, about: q.about, options: q.options, why: q.why, impact: q.impact }, q.id, part, { branches: [], pickedSet, layer })
            if (!s) return { ok: false, reason: `${q.id}: not a usable company question` }
            if (q.under) s.given = { q: q.under.node_id, option: q.under.option }
            // His `ends` (why an answer has no follow-up) ride on the options (the one write path keeps them).
            s.options = s.options.map(o => ({ ...o, ends: q.options.find(x => x.key === o.key)?.ends ?? o.ends ?? null }))
            questions.push(s)
            odds.set(q.id, { p: q.options.map(o => calibrated(q.options, o.key)), resolve_by: q.decided_by, confidence: 'high', lag: null, base_rate: null,
                signposts: Object.fromEntries(q.options.map(o => [o.key, o.watch])), reasoning: [q.why, `Decided by ${q.source}.`].filter(Boolean).join(' ') })
        }
        const known = new Map([...(head.nodes ?? []), ...others].map(n => [n.node_id, n]))
        const built = toNodes(questions, odds, today, { known })
        const raw = new Map(pending.map(q => [q.id, q]))
        const nodes = withWritten(built.nodes, questions, key).map(n => {
            const qid = [...built.idOf.entries()].find(([, id]) => id === n.node_id)?.[0]
            const q = raw.get(qid)
            return { ...n, by: SOURCE, source_says: q?.source ?? null, p_raw: Object.fromEntries((q?.options ?? []).map(o => [o.key, o.p])) }
        })
        if (!nodes.length) return { ok: false, reason: `every question was dropped (${built.dropped.map(d => d.note).join('; ') || 'no reason given'})` }
        const targets = picked.map(p => { const d = look.get(p.symbol); return { ...p, name: d?.name ?? p.symbol, basket: d?.basket ?? null, fact: d ? factLine(d, today) : p.symbol } })
        const book = (usage, m) => onUsage(usage, m)
        const m = await deps.map(nodes, targets, { head, above: [...known.values()].filter(n => questions.some(q => q.given?.q === n.node_id)), branches, names, onUsage: book })
        if (!m.ok) return { ok: false, reason: `the mapping failed: ${m.reason}` }
        const l = await deps.links(m.nodes, linkCandidates(head, others))
        cost += l.cost_usd ?? 0
        const network = [...(stored?.network ?? [])]
        for (const b of m.network ?? []) if (!network.some(x => x.node_id === b.node_id && x.option === b.option)) network.push(b)
        const record = { ...part, picked, network, status: 'open', opened_on: stored?.opened_on ?? today, reviewed_on: today, quiet_weeks: 0 }
        const wdb = await deps.writeDb()
        await wdb.collection(PARTS).updateOne({ key }, { $set: record, $unset: { closed_on: '', closed_why: '', gone_on: '' }, $setOnInsert: { links: [] } }, { upsert: true })
        await insertCompany(m.nodes, { db: wdb })
        // The links through THE ONE LINK WRITER (situation/links.js): checked against both ends, once a pair, one way —
        // ADDED, never the list re-set (review 2026-12-07: Proteus's, written meanwhile, were erased).
        const added = await addLinks(wdb, key, l.links ?? [], { nodes: [...(head.nodes ?? []), ...others, ...m.nodes], by: SOURCE })
        if (added.refused.length) logger.info(LOG, 'links refused by the writer', { symbol: sym, refused: added.refused.map(r => r.reason) })
        const idOf = new Map([...built.idOf.entries()].filter(([, id]) => m.nodes.some(n => n.node_id === id)))
        logger.info(LOG, 'his questions written', { symbol: sym, written: m.nodes.length, dropped: built.dropped.length, links: added.added.length })
        return { ok: true, idOf, nodes: m.nodes, dropped: built.dropped, part: record, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'his questions could not be written', { symbol: sym, error: err.message })
        return { ok: false, reason: err.message, cost_usd: cost }
    }
}
