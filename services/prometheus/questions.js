// HIS QUESTIONS — on the NEW network since 2026-12-13 (docs/design/prometheus-company-layer.md §3; network-architecture.md
// §2: Roy, "the questions come out from the company going into the trade state").
//
// His scenarios rest on the COMPANY'S questions — the ones the network's weekly run asks it (network/company.js). When he
// needs one the network lacks, he WRITES it (write_question): it is checked at once and held in the run (`pending`, id
// `pq<n>`) — a scenario may rest on it by that id — and when the run hands in its trade it is COMMITTED (commitQuestions):
// an ordinary question on his company's entity, in the network's own shape (its answers move the company's value up or
// down, by small, medium or large, with when it starts and how long it lasts; an "as today" answer that moves nothing;
// a measure or an event), with HIS odds as its first price. From then on the network owns it: its next weekly run prices
// it again, maps where its answers reach, checks whether it happened and grades it like any question.
//
// Gone with the old network (Roy, 2026-12-13): the company parts and their mapping and links, the EPS question written by
// code (the network asks every company about its next results day), the follow-up rule and its ends, and the calibration
// of his own odds (the network's odds step prices every question).

import { randomUUID } from 'crypto'
import { logger } from '../logger.service.js'
import { read, save } from '../network/store.js'
import { companyCode, asNode, _forget } from '../network/company.js'
import { latestOdds } from '../network/outlook.js'
import { STARTS, LASTS } from '../network/records.js'

const LOG = '[prometheusQuestions]'
export const SOURCE = 'prometheus'
/** His questions in one run: a GUARD (one-source.md §5b) — every known event is asked, none cut. */
export const MAX_PER_RUN = 80
const SUM_TOLERANCE = 0.011
const DAY_MS = 86_400_000
const KEY = /^[a-z][a-z0-9_]{0,39}$/
const MOVES = ['up', 'down', 'none'], SIZES = ['small', 'medium', 'large'], ASKS = ['measure', 'event']

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const ok = (value) => ({ ok: true, value })
const bad = (reason) => ({ ok: false, reason })
const isProb = (p) => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d ?? '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))

/**
 * One question as he writes it → `{ ok, value }` (the run's pending shape) or `{ ok: false, reason }` said back to him.
 * `under`: an answer it hangs under ({ node_id, option }), checked by the book against what it knows. Pure.
 */
export function checkQuestion(q = {}, { today }) {
    const question = clean(q.question, 300)
    if (question.length < 12) return bad('question: one thing that decides the company\'s value, in a sentence, with its date')
    if (!isDay(q.decided_by)) return bad('decided_by: the day it is decided (YYYY-MM-DD)')
    if (Math.round((Date.parse(`${q.decided_by}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS) < 1) return bad('decided_by: after today')
    const source = clean(q.source, 160)
    if (!source) return bad('source: what decides it — the company\'s release, an agency, a court')
    if (!ASKS.includes(q.asks)) return bad('asks: "measure" (revenue, margins, a rate: its as-today answer is its pace) or "event" (a deal, a ruling, a launch: an expected good outcome moves)')
    const raw = Array.isArray(q.options) ? q.options : []
    if (raw.length < 2 || raw.length > 4) return bad('options: 2–4 answers that between them cover what can happen')
    const options = []
    for (const o of raw) {
        if (!KEY.test(String(o?.key ?? ''))) return bad('options: each needs a lower_snake key')
        if (!clean(o.label, 160)) return bad(`option ${o.key}: its label`)
        if (!isProb(o.p)) return bad(`option ${o.key}: p, your odds, 0–1`)
        if (!MOVES.includes(o.moves)) return bad(`option ${o.key}: moves — how it moves the company's value: up, down or none`)
        const moving = o.moves !== 'none'
        if (moving && !SIZES.includes(o.size)) return bad(`option ${o.key}: size — small, medium or large`)
        if (moving && (!STARTS.includes(o.starts) || !LASTS.includes(o.lasts))) return bad(`option ${o.key}: starts (${STARTS.join(', ')}) and lasts (${LASTS.join(', ')})`)
        options.push({ key: o.key, label: clean(o.label, 160), p: o.p, moves: o.moves, size: moving ? o.size : 'none', starts: moving ? o.starts : null, lasts: moving ? o.lasts : null, watch: clean(o.watch, 240) })
    }
    if (new Set(options.map(o => o.key)).size !== options.length) return bad('options: the keys must differ')
    const sum = options.reduce((t, o) => t + o.p, 0)
    if (Math.abs(sum - 1) > SUM_TOLERANCE) return bad(`options: your odds sum to ${sum.toFixed(3)}, not 1`)
    const asToday = options.find(o => o.key === q.as_today)
    if (!asToday || asToday.moves !== 'none') return bad('as_today: the key of the answer that changes nothing (it moves none)')
    if (!options.some(o => o.moves !== 'none')) return bad('options: at least one answer moves the company\'s value')
    if (/\bprice\b.{0,30}\b(above|below|over|under|reach(es)?|exceeds?)\b|\b(close|trade)s? (above|below|at) \$/i.test(question)) return bad('never the stock\'s price — ask what would move it (a print, a ruling, a launch, a contract)')
    const under = q.under?.node_id ? { node_id: clean(q.under.node_id, 80), option: String(q.under.option ?? '') } : null
    if (under && !KEY.test(under.option)) return bad('under: { node_id, option } of an answer')
    return ok({ question, decided_by: q.decided_by, source, asks: q.asks, as_today: q.as_today, options, why: clean(q.why, 300), under })
}

/**
 * The run's question book: what he wrote this run (`pending`) and the network's questions he can rest on (`nodes`, in
 * network/company.js's shape), so a scenario's answer can be read (`oddsOf`) and a question found. Pure.
 */
export function questionBook(nodes = []) {
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const pending = []
    // His pq numbers run on across a commit (pq1 stays the committed one's in the run's idOf).
    let written = 0
    return {
        pending,
        /** His questions as the network took them (a commit): known by their ids from now on. */
        absorb(list = []) {
            for (const n of list) { byId.set(n.node_id, n); if (!nodes.includes(n)) nodes.push(n) }
        },
        known: (id) => byId.has(id) || pending.some(q => q.id === id),
        option: (id, key) => (byId.get(id)?.options ?? pending.find(q => q.id === id)?.options ?? []).some(o => o.key === key),
        /** A question's answer keys he can rest on (a live network question's, or his pending one's), or null. */
        answersOf(id) {
            const q = pending.find(x => x.id === id)
            if (q) return q.options.map(o => o.key)
            const n = byId.get(id)
            return n && n.status === 'live' ? n.options.map(o => o.key) : null
        },
        add(q) {
            if (written >= MAX_PER_RUN) return bad(`at most ${MAX_PER_RUN} questions a run — rest the rest of the trade on the network's`)
            if (pending.some(x => x.question.toLowerCase() === q.question.toLowerCase())) return bad('you wrote that question already this run')
            if (q.under && !((byId.get(q.under.node_id)?.status === 'live' || pending.some(x => x.id === q.under.node_id)) && this.option(q.under.node_id, q.under.option))) return bad(`under: no live answer, nor one of yours this run, ${q.under.node_id} / ${q.under.option}`)
            const value = { id: `pq${++written}`, ...q }
            pending.push(value)
            return ok(value)
        },
        /** A question as a node (a pending one in the network's shape: live, hung under its `under`). */
        asNode(id) {
            const q = pending.find(x => x.id === id)
            return q ? { node_id: q.id, status: 'live', by: SOURCE, question: q.question, resolve_by: q.decided_by, given: q.under ? { node_id: q.under.node_id, option: q.under.option } : null,
                options: q.options.map(o => ({ key: o.key, label: o.label, p: o.p, moves: o.moves, size: o.size })) } : byId.get(id) ?? null
        },
        /** Every question known this run, his pending ones as nodes. */
        all() { return [...nodes, ...pending.map(q => this.asNode(q.id))] },
        /** The chance of an answer: a pending question's own odds (times what it hangs under); a network question's as the network gives it. */
        oddsOf(id, key) {
            const q = pending.find(x => x.id === id)
            if (q) {
                const o = q.options.find(x => x.key === key)
                if (!o) return null
                const above = q.under ? this.oddsOf(q.under.node_id, q.under.option) : 1
                return typeof above === 'number' ? Math.round(o.p * above * 10000) / 10000 : null
            }
            const n = byId.get(id)
            if (!n || n.status !== 'live') return null
            const p = n.options.find(o => o.key === key)?.p
            return typeof p === 'number' ? p : null
        },
    }
}

const _deps = { read: (...a) => read(...a), save: (...a) => save(...a), now: () => new Date() }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/** One pending question → the network's question record (see the top). `after`: the answer it hangs under, in the network's ids. Pure. */
export function recordOf(q, { id, entity, week, after, event }) {
    return {
        id, text: q.question, driver: null, today: null, by: q.decided_by, date: 'set', asks: q.asks, timing: false, decided_by: q.source,
        answers: q.options.map(o => ({ key: o.key, label: o.label, moves: o.moves, size: o.size, starts: o.starts, lasts: o.lasts, then: '' })),
        as_today: q.as_today, one_sided: '', after, event, why: q.why || null, entity, asked_week: week, status: 'open', answered: null, by_writer: SOURCE,
    }
}

/**
 * Commit the run's questions (the top of this file) → `{ ok: true, idOf: Map(pq id → question id), nodes, dropped: [],
 * cost_usd: 0 }` or `{ ok: false, reason }`. Written in the network's latest week (its asked week and the week of his
 * odds); a company the network does not run takes none. No pending question: nothing written. Never throws.
 */
export async function commitQuestions(pending, { symbol }, deps = _deps) {
    if (!pending?.length) return { ok: true, idOf: new Map(), nodes: [], dropped: [], cost_usd: 0 }
    const entity = companyCode(symbol)
    try {
        const [entities, states] = await Promise.all([deps.read('entity', { code: entity, active_until: null }), deps.read('state', { entity })])
        if (!entities.length) return { ok: false, reason: 'the network does not run this company — rest your scenarios on the questions it has' }
        const week = states.map(s => s.week).sort().at(-1)
        if (!week) return { ok: false, reason: 'the company has no state in the network yet' }
        const known = new Map((await deps.read('question', { status: 'open' })).map(q => [q.id, q]))
        const idOf = new Map(), records = []
        for (const q of pending) {
            const id = `q_${randomUUID()}`
            const parentId = q.under ? (idOf.get(q.under.node_id) ?? q.under.node_id) : null
            const parent = parentId ? known.get(parentId) ?? records.find(r => r.id === parentId) : null
            if (q.under && !parent) return { ok: false, reason: `${q.id}: what it hangs under is no live question (${q.under.node_id})` }
            if (q.decided_by <= week) return { ok: false, reason: `${q.id}: decided by ${q.decided_by}, not after the network's week ${week}` }
            records.push(recordOf(q, { id, entity, week, after: parent ? { question: parent.id, answer: q.under.option } : null, event: parent ? parent.event : id }))
            idOf.set(q.id, id)
        }
        const odds = pending.map(q => ({ question: idOf.get(q.id), week, p: Object.fromEntries(q.options.map(o => [o.key, o.p])), runs: 1, model: null, run: null,
            base_rate: `Prometheus's own odds when he wrote it (${deps.now().toISOString().slice(0, 10)}); the network's next weekly run prices it again.` }))
        await deps.save('question', records, { why: `Prometheus wrote it for his trade on ${String(symbol).toUpperCase()}` })
        await deps.save('odds', odds, { why: 'Prometheus\'s odds on the question he wrote' })
        _forget()
        const byId = new Map([...known, ...records.map(r => [r.id, r])])
        const nodes = records.map(r => asNode(r, byId, latestOdds(odds, week)))
        logger.info(LOG, 'his questions written', { symbol, written: records.length, week })
        return { ok: true, idOf, nodes, dropped: [], cost_usd: 0 }
    } catch (err) {
        logger.warn(LOG, 'his questions could not be written', { symbol, error: err.message })
        return { ok: false, reason: err.message, cost_usd: 0 }
    }
}
