// WHEN HE LOOKS AGAIN (docs/design/prometheus-company-layer.md §7.2; build step 7). A pass over every LIVE trade, ONCE A
// DAY from his tick (the triggers below are mostly daily facts; the design's runs after each network run, part update and
// calendar refresh are NOT built yet — §9.6) — that decides, per name, one of:
//
//   FULL   a re-model (a run of his, run.runTrade) on the FIRST trigger that fired, in the design's order:
//            event_unasked       a known event of the name has no question of his (the event register's gap,
//                                situation/events.js — state-chain.md §11.2): the report's EPS unpriced or no story
//                                question. Roy, 2026-12-07: "at once" — outside the pass's caps (MAX_FULL, MAX_USD)
//            follow_up_gap       an answer of his question at 20%+ with no follow-up and no end (the one follow-up rule,
//                                situation/followups.js; one-source.md §2.6) — the register's gap, INSIDE the caps
//            question_resolved   a question his trade rests on is answered
//            company_event       an earnings print, a material 8-K, a guidance release since he last modelled it
//            analyst_action      an upgrade or a downgrade since then (Roy: "event also include analyst rates")
//            call_flipped        the network's call on the name went win ↔ lose
//            paths_changed       the network's paths moved MATERIALLY (diff.js)
//            calendar_changed    the calendar moved materially (diff.js)
//            target_reached      the price reached a horizon's PT in its verdict's way
//            adverse_move        2σ (over the time since) against a BUY or a SELL, with nothing in the state explaining it
//            horizon_ended       a horizon's day came
//            max_age             30 days since he last modelled it (Roy: "one month max is ok")
//          with what changed (diff.diffText) and every other trigger that fired, in words, read together;
//   LIGHT  odds moved on paths in his scenarios: code reprices (pricing.lightUpdate). A new trade state is saved
//          (`odds_moved`, model `code`, his horizons and story kept) only when a verdict CHANGES or a PT leaves its band —
//          a PT that moves inside its band is not an event;
//   NONE   nothing fired.
//
// GUARDS: at most one full re-model a company a day (a trade he made today is not re-run today; triggers the same day are
// read together); at most MAX_FULL a pass and MAX_USD a day (the rest wait for the next pass, the strongest triggers
// first); the pass itself runs once at a time.

import { companyState } from './state.js'
import { liveTrades, saveTrade } from './store.js'
import { runTrade } from './run.js'
import { diffState, diffText, restsOn } from './diff.js'
import { lightUpdate, horizonSigma, monthsTo } from './pricing.js'
import { questionBook } from './questions.js'
import { newTradeId } from './model.js'
import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { latestRun, readRunKept } from '../situation/store.js'
import { CNODES, NOT_PROTEUS } from '../situation/companyNetDb.js'
import { readEvents, prometheusWakes } from '../situation/events.js'
import { logger } from '../logger.service.js'

const LOG = '[prometheusRevision]'
/** Days with no other trigger before a re-model (§7.2 10). */
export const MAX_AGE_DAYS = 30
/** An adverse move: this many σ (over the time since the trade) against it. */
export const ADVERSE_SIGMA = 2
/** Full re-models in one pass, and the house's spend on them in a day. */
export const MAX_FULL = 12
export const MAX_USD = 3
/** Unasked-event wakes per name and report before it is held (review 2026-12-07); their log. */
export const MAX_EVENT_WAKES = 2, EVENT_WAKES = 'situation_event_wakes'
/** 8-K items that are no event of the company's own (exhibits, Reg FD furnishing, the meeting's votes). */
export const QUIET_ITEMS = Object.freeze(['7.01', '9.01', '5.07'])
const ORDER = ['event_unasked', 'follow_up_gap', 'question_resolved', 'company_event', 'analyst_action', 'call_flipped', 'paths_changed', 'calendar_changed', 'target_reached', 'adverse_move', 'horizon_ended', 'max_age']
const DAY_MS = 86_400_000

const day = (iso) => String(iso ?? '').slice(0, 10)
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
const sideOf = (c) => (c?.call === 'win' || c?.call === 'lose' ? c.call : null)

/**
 * Every trigger that fired on ONE trade → `{ full: [{ kind, detail }] (the design's order), diff, light }`. `state` its
 * company's state now; `nodes` the network's questions now (head + parts, live and resolved); `today`. Pure.
 */
export function triggersFor(trade, state, { nodes = [], today, wake = null }) {
    const since = day(trade.modeled_at ?? trade.made_at)
    const fired = []
    const add = (kind, detail) => fired.push({ kind, detail })
    // 0. A known event of the name without its question (the register's gap, `wake`).
    if (wake) add(wake.kind === 'follow_up_gap' ? 'follow_up_gap' : 'event_unasked', wake.detail)
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const labels = new Map(nodes.map(n => [n.node_id, n.question]))
    // 1. A question his trade rests on is answered.
    for (const id of restsOn(trade).nodes) {
        const n = byId.get(id)
        if (n?.status === 'resolved') add('question_resolved', `"${n.question}" was answered: ${n.options?.find(o => o.key === n.resolved?.option)?.label ?? n.resolved?.option}`)
    }
    // 2. The company's own events since he modelled it.
    const f = state?.facts
    if (f?.eps?.last?.date && day(f.eps.last.date) > since) add('company_event', `an earnings print on ${day(f.eps.last.date)}`)
    for (const k of f?.k8 ?? []) {
        const items = (k.items ?? []).filter(i => !QUIET_ITEMS.some(q => String(i).startsWith(q)))
        if (k.day > since && items.length) add('company_event', `an 8-K on ${k.day}: ${items.join('; ')}`)
    }
    if (f?.guidance?.release && day(f.guidance.release) > since) add('company_event', `guidance ${f.guidance.direction ?? 'released'} on ${day(f.guidance.release)}`)
    // 3. Analyst actions.
    for (const a of state?.street?.actions ?? []) {
        if (a.date > since && /^(upgrade|downgrade)$/i.test(a.action ?? '')) add('analyst_action', `${a.firm ?? 'a firm'} ${a.action.toLowerCase()}d it on ${a.date}${a.to ? ` to ${a.to}` : ''}`)
    }
    // 4. The network's call flipped (win ↔ lose), near or far.
    for (const w of ['near', 'far']) {
        const was = sideOf(trade.input?.network_call?.[w]), now = sideOf(state?.network?.[w])
        if (was && now && was !== now) add('call_flipped', `the network's ${w} call went ${was} → ${now}`)
    }
    // 5–6. The diff.
    const diff = diffState(trade.input, state?.input, trade, { today, sigma: state?.sigma, labels })
    if (diff.material.some(c => c.kind.startsWith('path_'))) add('paths_changed', diff.material.filter(c => c.kind.startsWith('path_')).map(c => c.what).join('; '))
    if (diff.material.some(c => c.kind.startsWith('cal_'))) add('calendar_changed', diff.material.filter(c => c.kind.startsWith('cal_')).map(c => c.what).join('; '))
    // 7–8. The price.
    const px = state?.price
    const open = (trade.horizons ?? []).filter(h => h.ends_on > today && h.verdict !== 'hold' && h.pt)
    if (px > 0) {
        for (const h of open) {
            if ((h.verdict === 'buy' && px >= h.pt) || (h.verdict === 'sell' && px <= h.pt)) add('target_reached', `$${px} reached the ${h.ends_on} target $${h.pt} (${h.verdict})`)
        }
        const s = horizonSigma(state?.sigma ?? trade.input?.sigma, Math.max(monthsTo(since, today), 1 / 21))
        const move = trade.input?.price > 0 ? px / trade.input.price - 1 : null
        const explained = fired.some(t => t.kind !== 'target_reached')
        if (s && move != null && !explained) {
            for (const h of open) {
                if ((h.verdict === 'buy' && move <= -ADVERSE_SIGMA * s) || (h.verdict === 'sell' && move >= ADVERSE_SIGMA * s)) { add('adverse_move', `${(move * 100).toFixed(1)}% since the trade, against its ${h.verdict} — ${ADVERSE_SIGMA}σ is ${(ADVERSE_SIGMA * s * 100).toFixed(1)}%; nothing in the state explains it`); break }
            }
        }
    }
    // 9. A horizon's day came.
    for (const h of trade.horizons ?? []) if (h.ends_on <= today) add('horizon_ended', `the ${h.ends_on} horizon ended (${h.verdict}${h.pt ? `, PT $${h.pt}` : ''})`)
    // 10. A month.
    if (daysBetween(since, today) >= MAX_AGE_DAYS) add('max_age', `${daysBetween(since, today)} days since the last look`)
    const full = fired.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
    return { full, diff, light: diff.light }
}

/** What a re-model is told: every trigger that fired, then what changed. Pure. */
export function changesText(fired, diff) {
    return [...fired.map(t => `- ${t.kind.replace(/_/g, ' ')}: ${t.detail}`), diffText(diff)].filter(Boolean).join('\n') || null
}

/**
 * A light update to save, or null → the new trade state (`odds_moved`, model `code`) when a verdict changed or a PT left
 * its old band; `state` the company's now, `oddsOf` the network's odds now, `now` an ISO time. Pure.
 */
export function lightRevision(trade, state, oddsOf, now) {
    const today = day(now)
    const u = lightUpdate(trade, { oddsOf, price: state.price, sigma: state.sigma ?? trade.input?.sigma, today })
    if (!u.moved) return null
    const left = trade.horizons.filter(h => h.pt).some(h => { const n = u.horizons.find(x => x.key === h.key); return n.pt < h.pt_low || n.pt > h.pt_high })
    if (!u.changed.length && !left) return null
    return {
        ...trade, id: newTradeId(), made_at: now, modeled_at: trade.modeled_at ?? trade.made_at, model: 'code', prev: trade.id, status: 'live', superseded_at: null,
        trigger: { kind: 'odds_moved', detail: u.changed.length ? u.changed.map(c => `${c.ends_on}: ${c.from} → ${c.to}`).join('; ') : 'a target left its band' },
        // The MODELLED input stays the baseline (CR 2026-12-04): the diff, a call's flip and the adverse move are measured
        // against what he modelled, never against a code reprice — else what a light save absorbed never re-models.
        input: trade.input, repriced: { at: now, price: state.price },
        horizons: u.horizons, has_trade: u.horizons.some(h => h.verdict !== 'hold'),
    }
}

let _running = false
const _deps = {
    trades: () => liveTrades(),
    state: (s) => companyState(s),
    nodes: async () => {
        const h = await latestRun()
        const head = h ? await readRunKept(h.run_id) : null
        const c = await (await situationDb()).collection(CNODES).find({ status: { $in: ['live', 'resolved'] }, ...NOT_PROTEUS }, { projection: { _id: 0, anchor: 0, review: 0 } }).toArray()
        return [...(head?.nodes ?? []), ...c]
    },
    run: (s, o) => runTrade(s, o),
    // The register's gaps that are his: SYMBOL → { detail }. A register that cannot read the reports wakes no one.
    wakes: async () => { const r = await readEvents(); return r.sources?.reports === 'ok' ? prometheusWakes(r) : new Map() },
    // The unasked-event wakes run per name and report (review 2026-12-07: a gap his run cannot fill woke him every day).
    wakeTries: async (keys) => new Map((await (await situationWriteDb()).collection(EVENT_WAKES).find({ _id: { $in: keys } }).toArray()).map(r => [r._id, r.tries ?? 0])),
    wakeNote: async (key, ok) => (await situationWriteDb()).collection(EVENT_WAKES).updateOne({ _id: key }, { $inc: { tries: 1 }, $set: { at: new Date().toISOString(), ok } }, { upsert: true }),
    save: (t) => saveTrade(t),
    now: () => new Date(),
}
/** The day's spend on full re-models (this process; a restart forgets it — the pass's own cap still holds). */
const _spent = { day: null, usd: 0 }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }
/** Test seam: a new day's spend. */
export function _resetSpent() { Object.assign(_spent, { day: null, usd: 0 }) }

/**
 * ONE PASS over the live trades (the top of this file) → `{ ok, looked, full: [{ symbol, trigger, ok }], light: [symbol],
 * waiting: [{ symbol, trigger }], cost_usd }`. Never throws.
 */
export async function revisePass({ maxFull = MAX_FULL, maxUsd = MAX_USD } = {}, deps = _deps) {
    if (_running) return { ok: false, reason: 'a pass is running' }
    _running = true
    const out = { ok: true, looked: 0, full: [], light: [], waiting: [], cost_usd: 0 }
    try {
        const now = deps.now().toISOString(), today = day(now)
        const [trades, nodes, wakes] = await Promise.all([deps.trades(), deps.nodes().catch(() => []), Promise.resolve().then(() => deps.wakes?.() ?? new Map()).catch(() => new Map())])
        // An unasked event wakes a name at most MAX_EVENT_WAKES times a report; then it is held (the register still shows it).
        // A wake's key: its event's day (a report's, or another event's) — a follow-up gap its own; MAX_EVENT_WAKES tries each.
        const wakeKey = (sym, w) => (w.kind === 'follow_up_gap' ? `${sym}|follow|${w.branch ?? ''}` : `${sym}|${w.report_on ?? w.event_on ?? ''}`)
        const tries = wakes.size ? await Promise.resolve(deps.wakeTries?.([...wakes].map(([s, w]) => wakeKey(s, w))) ?? new Map()).catch(() => new Map()) : new Map()
        for (const [s, w] of [...wakes]) if ((tries.get(wakeKey(s, w)) ?? 0) >= MAX_EVENT_WAKES) { wakes.delete(s); out.held = [...(out.held ?? []), s] }
        if (out.held?.length) logger.info(LOG, 'unasked events held', { symbols: out.held, after: MAX_EVENT_WAKES })
        const book = questionBook(nodes)
        if (_spent.day !== today) Object.assign(_spent, { day: today, usd: 0 })
        const due = []
        for (const t of trades) {
            const state = await deps.state(t.symbol).catch(() => null)
            if (!state) continue
            out.looked++
            const r = triggersFor(t, state, { nodes, today, wake: wakes.get(String(t.symbol).toUpperCase()) ?? null })
            // One full re-model a company a day: a trade he made today waits for tomorrow.
            const fullToday = day(t.modeled_at ?? t.made_at) === today
            if (r.full.length && !fullToday) { due.push({ trade: t, fired: r.full, diff: r.diff }); continue }
            if (r.light) {
                const l = lightRevision(t, state, (id, k) => book.oddsOf(id, k), now)
                if (l) {
                    const s = await deps.save(l)
                    if (s.ok) out.light.push(t.symbol)
                    else logger.warn(LOG, 'a light update was not saved', { symbol: t.symbol, reason: s.reason })
                }
            }
        }
        due.sort((a, b) => ORDER.indexOf(a.fired[0].kind) - ORDER.indexOf(b.fired[0].kind))
        for (const d of due) {
            const trigger = { kind: d.fired[0].kind, detail: d.fired[0].detail }
            // An unasked event runs at once (Roy, 2026-12-07); the rest inside the caps, counted after it.
            const capped = trigger.kind !== 'event_unasked'
            if (capped && (out.full.filter(f => f.trigger !== 'event_unasked').length >= maxFull || _spent.usd >= maxUsd)) { out.waiting.push({ symbol: d.trade.symbol, trigger: trigger.kind }); continue }
            const r = await deps.run(d.trade.symbol, { trigger, changes: changesText(d.fired, d.diff) })
            if (capped) _spent.usd += r.cost_usd ?? 0
            if (trigger.kind === 'event_unasked' || trigger.kind === 'follow_up_gap') {
                const w = wakes.get(String(d.trade.symbol).toUpperCase())
                if (w) await Promise.resolve(deps.wakeNote?.(wakeKey(String(d.trade.symbol).toUpperCase(), w), r.ok)).catch(err => logger.warn(LOG, 'a wake not noted', err.message))
            }
            out.cost_usd += r.cost_usd ?? 0
            out.full.push({ symbol: d.trade.symbol, trigger: trigger.kind, ok: r.ok, ...(r.ok ? {} : { reason: r.reason }) })
        }
        logger.info(LOG, 'revision pass', { looked: out.looked, full: out.full.length, light: out.light.length, waiting: out.waiting.length, cost_usd: out.cost_usd.toFixed(3) })
        return out
    } catch (err) {
        logger.warn(LOG, 'the revision pass failed', err.message)
        return { ...out, ok: false, reason: err.message }
    } finally {
        _running = false
    }
}
