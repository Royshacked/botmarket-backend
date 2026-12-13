// PROTEUS'S WAKES (docs/design/proteus-setup-layer.md §6 5, §7 step 5). He is woken by EVENTS only — code watches, never
// a tick of his own judgment:
//   trade    a live trade with a BUY / SELL horizon whose setups rest on another trade, or none (a new or revised trade
//            of Prometheus's) — looked for every tick, a cheap compare of ids;
//   due      a scenario's "when" came: its date reached, or its close past a level printed;
//   died     every scenario of a horizon is over before or after a fill (the stop, ran away, closed) — redraw or drop;
//   expired  every scenario of a horizon expired unfilled (valid_until);
//   resolved    a question a plan not yet filled RESTS ON was answered — his own (by code, on the bars), or a house
//               question it hangs off (the new network's answers) — he redraws or keeps;
//   odds_moved  the answer a plan rests on moved through his ties to the house's (network.oddsNow: one way, the network's
//               link rule) so far that the plan's expected value, on the moved odds, fell under the floor (+MIN_EV R) —
//               Roy, 2026-12-06: "wake him" (code withdraws nothing). THE RULE (movedEv): his target_first scales by the
//               answer's odds now ÷ at the hand-in; what it loses goes to stop_first (the time exit's share kept);
//   event_unasked  a known event of the company's (the trade's `events`, its question live) inside his horizons with no
//               reaction question of his — a new one since he drew;
// the bar and question wakes once a day after the close (WAKE_HOUR_UTC) — each once per doc and its key (the run log's
// doc_id + due: `h1:A` for a due, `resolved:<node>`, `ev:h1:A`) — then his grades (grading.js). A horizon with a FILLED scenario
// still open wakes nothing: the paper trade runs to its own exits. A trade revised to no BUY / SELL retires its setups
// (no run). One run a name a day; at most RUNS_PER_TICK a tick; under the day's ceiling PROTEUS_DAILY_USD ("0": off —
// nothing of his runs). The run log, `situation_proteus_runs`, holds every run (the spend, the day's one-a-name rule).
// It runs where the company layer runs (not on a reader — prod reads dev's). Never throws.

import { situationDb, situationWriteDb, readsElsewhere } from '../situation/sourceDb.js'
import { liveTrades } from '../prometheus/store.js'
import { fmpDaily } from '../stockProfile.service.js'
import { allLiveSetups, retireSetups, liveAsks } from './store.js'
import { runSetups } from './run.js'
import { trackHorizon, closedRows } from './track.js'
import { gradePass } from './grading.js'
import { evOf, MIN_EV, eventDue, gatedTrade } from './model.js'
import { policy } from '../network/policy.js'
import { oddsNow } from './network.js'
import { resolveQuestion } from './grading.js'
import { networkNodes } from '../network/company.js'
import { logger } from '../logger.service.js'

const LOG = '[proteusLayer]'
export const RUNS = 'situation_proteus_runs'
/** The day's ceiling on his runs, $ (a run costs about half a cent). */
export const MAX_USD_DAY = 5
export const RUNS_PER_TICK = 5
/** The hour (UTC) after which the day's bars are read for the wakes (the US close is 21:00 UTC). */
export const WAKE_HOUR_UTC = 22
/** Failed runs on one trade in BACKOFF_DAYS before its wakes stop (review 2026-12-06: a failing wake ran every day). */
export const MAX_FAILS = 3, BACKOFF_DAYS = 7
/** Run failures no retry cures before the trade or the bars change. */
export const PERMANENT = /^too few daily bars/

/** PROTEUS_DAILY_USD: the day's ceiling, $; "0" — off; unset or not a number — MAX_USD_DAY. */
export const dailyUsd = () => {
    const raw = process.env.PROTEUS_DAILY_USD
    const v = Number(raw)
    return raw != null && raw.trim() !== '' && Number.isFinite(v) && v >= 0 ? v : MAX_USD_DAY
}
const etToday = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
/** A BUY / SELL horizon still running on `today` (review 2026-12-06: a trade whose horizons had all ended stayed live,
 *  its runs failing on "no candidates"). No `today` — any BUY / SELL. */
const actionable = (t, today = null) => (gatedTrade(t, policy().setups.verdicts, t?.asked ?? []).horizons ?? []).some(h => ['buy', 'sell'].includes(h.verdict) && (!today || !h.ends_on || h.ends_on > today))

/** The trade wakes and the retirements → `{ wakes: [{ symbol, kind: 'trade', detail }], retire: [symbol] }`. Pure. */
export function tradeWakes(trades, setups, today = null) {
    const bySym = new Map(setups.map(s => [s.symbol, s]))
    const wakes = [], retire = []
    for (const t of trades) {
        const s = bySym.get(t.symbol)
        if (!actionable(t, today)) { if (s) retire.push(t.symbol); continue }
        if (!s) wakes.push({ symbol: t.symbol, kind: 'trade', trade_id: t.id, detail: 'a new trade' })
        else if (s.trade_id !== t.id) wakes.push({ symbol: t.symbol, kind: 'trade', trade_id: t.id, detail: 'the trade was revised' })
        else {
            // A user's ask his doc does not answer yet (his run was busy when it came, or failed): run it now (flow C).
            const gated = gatedTrade(t, policy().setups.verdicts, t.asked ?? [])
            const owed = (gated.horizons ?? []).filter(h => h.asked_by_user && (!today || !h.ends_on || h.ends_on > today))
                .filter(h => !(s.horizons ?? []).some(x => x.key === h.key && x.side === (h.verdict === 'sell' ? 'short' : 'long')))
            if (owed.length) wakes.push({ symbol: t.symbol, kind: 'asked', trade_id: t.id, detail: `a user asked for ${owed.map(h => `${h.key} on the ${h.verdict === 'sell' ? 'short' : 'long'} side`).join(', ')}` })
        }
    }
    // A name with no live trade at all: its setups retire too (review 2026-12-06: they stayed live and graded).
    const traded = new Set(trades.map(t => t.symbol))
    for (const s of setups) if (!traded.has(s.symbol)) retire.push(s.symbol)
    return { wakes, retire }
}

/**
 * A setup doc on its bars → the wake it calls for (`{ symbol, kind, detail }`) or null. Pure. `dueSeen` — this doc's
 * due wakes already run (`h1:A`, from the run log): a due wake fires once per doc and scenario, whenever the bars show
 * it armed (review 2026-12-06: matching the exact evening lost it to a late provider, a missed pass or the ceiling).
 */
export function barWake(doc, rows, dueSeen = new Set()) {
    for (const h of doc.horizons ?? []) {
        if (!h.setup || !h.scenarios?.length) continue
        const t = trackHorizon(h, rows, h.as_of ?? doc.as_of)
        if (t.open) continue
        if (t.done) {
            const st = Object.entries(t.scenarios)
            const kind = st.every(([, x]) => x.state === 'expired') ? 'expired' : 'died'
            return { symbol: doc.symbol, kind, trade_id: doc.trade_id, detail: `${h.key}: ${st.map(([id, x]) => `${id} ${x.state}${x.died?.why && x.state === 'died' ? ` (${x.died.why})` : ''}${x.exit ? ` (${x.exit.why}, ${x.r}R)` : ''}`).join(', ')}` }
        }
        for (const s of h.scenarios) {
            const x = t.scenarios[s.id]
            if (s.when && s.when.kind !== 'now' && x.armed_on && x.state === 'armed' && !dueSeen.has(`${h.key}:${s.id}`)) {
                return { symbol: doc.symbol, kind: 'due', trade_id: doc.trade_id, doc_id: doc.id, due: `${h.key}:${s.id}`, detail: `${h.key} ${s.id}: ${s.when.kind === 'date' ? `its day ${s.when.on} came` : `a ${s.when.chart === 'week' ? 'weekly' : 'daily'} close ${s.when.dir} ${s.when.level}`} (${x.armed_on})` }
            }
        }
    }
    return null
}

/**
 * A plan's EV on the moved odds of the answer it rests on (the top of this file) → `{ ev, target_first, stop_first, from,
 * to }`, or null (no rested answer, no odds then or now). `p0` the answer's odds at the hand-in, `p1` now. Pure.
 */
export function movedEv(s, p0, p1) {
    const o = s?.odds, rr = s?.targets?.[0]?.rr
    if (!o || !Number.isFinite(rr) || !(p0 > 0) || !Number.isFinite(p1)) return null
    const both = o.target_first + o.stop_first
    const tf = Math.min(Math.max(o.target_first * (p1 / p0), 0), both)
    const sf = both - tf
    return { ev: evOf(tf, rr, sf), target_first: Math.round(tf * 1000) / 1000, stop_first: Math.round(sf * 1000) / 1000, from: p0, to: p1 }
}

/** The network questions a doc rests on: the house's his questions hang off. Pure. */
export function restsOnIds(doc) {
    return [...new Set((doc?.questions ?? []).flatMap(q => (q.of ?? []).map(o => o.node_id)).filter(Boolean))]
}

/**
 * A setup doc against the network and the bars → the question wake (`{ symbol, kind: resolved | odds_moved, detail,
 * doc_id, due }`) or null. Only plans NOT yet filled (waiting, armed): a filled plan runs to its own exits. `nodes` Map
 * node id → the network's node as it stands; `seen` the doc's keys already run; `today` ET (his own questions resolve by
 * code on `rows`). Pure.
 */
export function questionWake(doc, rows, nodes = new Map(), seen = new Set(), today = rows.at(-1)?.date ?? null) {
    const qs = new Map((doc.questions ?? []).map(q => [q.id, q]))
    const answerLabel = (n, k) => n.options?.find(o => o.key === k)?.label ?? k
    for (const h of doc.horizons ?? []) {
        if (!h.setup || !h.scenarios?.length || h.carried) continue
        const t = trackHorizon(h, rows, h.as_of ?? doc.as_of)
        if (t.open || t.done) continue
        for (const s of h.scenarios) {
            const x = t.scenarios[s.id]
            if (!x || !['waiting', 'armed'].includes(x.state) || !s.rests_on?.question) continue
            const q = qs.get(s.rests_on.question)
            if (!q) continue
            // Answered: his question (by code, on the bars).
            const mineKey = `resolved:${q.key ?? q.id}`
            const went = seen.has(mineKey) ? null : resolveQuestion(q, rows, h.as_of ?? doc.as_of, today)
            if (went != null) {
                return { symbol: doc.symbol, kind: 'resolved', trade_id: doc.trade_id, doc_id: doc.id, due: mineKey,
                    detail: `${h.key} ${s.id} rests on your "${q.text}" — answered: ${went}${went === s.rests_on.answer ? ' (the answer it rests on)' : ` — not ${s.rests_on.answer}, the answer it rests on`}` }
            }
            // Answered: a house question it hangs off.
            for (const id of (q.of ?? []).map(o => o.node_id)) {
                const n = nodes.get(id)
                if (n?.status !== 'resolved' || seen.has(`resolved:${id}`)) continue
                return { symbol: doc.symbol, kind: 'resolved', trade_id: doc.trade_id, doc_id: doc.id, due: `resolved:${id}`,
                    detail: `${h.key} ${s.id} rests on your "${q.text}", which hangs off the house's "${n.question}" — answered: ${answerLabel(n, n.resolved?.option)}` }
            }
            // Moved: the EV on his answer's odds now, through his ties to LIVE house questions (an answered one was its own
            // wake, above — never a second, the next day, for the same change).
            if (seen.has(`ev:${h.key}:${s.id}`) || !(s.ev >= MIN_EV) || (q.of ?? []).some(o => nodes.get(o.node_id)?.status === 'resolved')) continue
            const p0 = q.answers?.find(a => a.id === s.rests_on.answer)?.odds
            const p1 = oddsNow(q, nodes)[s.rests_on.answer]
            const m = movedEv(s, p0, p1)
            if (m && m.ev < MIN_EV) {
                return { symbol: doc.symbol, kind: 'odds_moved', trade_id: doc.trade_id, doc_id: doc.id, due: `ev:${h.key}:${s.id}`,
                    detail: `${h.key} ${s.id} rests on your "${q.text}" → ${s.rests_on.answer}, now ${Math.round(p1 * 100)}% through the house's questions it hangs off (${Math.round(p0 * 100)}% when you drew it): on those odds its expected value is ${m.ev}R (was ${s.ev}R) — under +${MIN_EV}R` }
            }
        }
    }
    return null
}

/**
 * A known event of the company's with no reaction of his → the wake (`{ symbol, kind: 'event_unasked', detail, doc_id, due
 * }`) or null: an event of the trade's (`events`, its question live in the network) inside the doc's horizons (eventDue) that
 * none of the doc's questions reacts to. `seen` the doc's keys already run. Pure.
 */
export function eventWake(doc, trade, nodes = new Map(), seen = new Set(), today = null) {
    const ends = (doc.horizons ?? []).map(h => h.ends_on).filter(Boolean).sort().at(-1)
    if (!ends || !today) return null
    const reacted = new Set((doc.questions ?? []).map(q => q.event).filter(Boolean))
    for (const e of trade?.events ?? []) {
        const due = `event:${e.question}`
        if (!e.question || reacted.has(e.question) || seen.has(due) || nodes.get(e.question)?.status !== 'live') continue
        if (!eventDue({ kind: e.kind, what: e.what, on: e.on ?? null, by: e.by ?? null }, { today, ends, report: doc.report ?? null })) continue
        return { symbol: doc.symbol, kind: 'event_unasked', trade_id: doc.trade_id, doc_id: doc.id, due, detail: `the company's event "${e.what}" (${e.on ? `on ${e.on}` : `by ${e.by}`}) falls inside your horizons with no reaction question of yours` }
    }
    return null
}

const _deps = {
    on: async () => !readsElsewhere() && (await import('../situation/companyWatch.js')).companyOn() && (await import('../config.js')).config.situationNetwork,
    db: () => situationWriteDb(), read: () => situationDb(),
    // Each trade carries the users' asks on it (store.liveAsks — flow C), so the setup gate sees them.
    trades: async () => { const asks = await liveAsks().catch(() => new Map()); return (await liveTrades()).map(t => ({ ...t, asked: asks.get(t.symbol) ?? [] })) },
    setups: () => allLiveSetups(),
    changed: async (c) => (await import('../houseChange.service.js')).onHouseSetups(c), retire: (s, why) => retireSetups(s, why),
    bars: async (s, from, now) => fmpDaily(s, { timeSpan: 'day', multiplier: 1, from, to: now }),
    run: (s, o) => runSetups(s, o),
    // The new network's questions as they stand (open and answered; a dropped one is not there).
    nodes: async () => new Map((await networkNodes()).map(n => [n.node_id, n])),
    grade: () => gradePass(),
    now: () => new Date(),
    pause: () => new Promise(r => setTimeout(r, 300)),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }
/** The setup layer's gate (this process runs the house's chain) — the Today list runs on the same one. */
export const setupLayerOn = () => _deps.on()

let _wakeDay = null, _pending = [], _lastPending = null
/** Test seam. */
export function _reset() { _wakeDay = null; _pending = []; _lastPending = null }
/** The runs his last tick left queued (null before his first tick) — Today waits for 0: the chain settled (today-list.md §2). */
export const proteusPending = () => _lastPending

/** THE TICK (the company loop's interval). → `{ off?, retired, ran: [{ symbol, kind, ok, reason? }], waiting_on, pending }`. */
export async function proteusTick(deps = _deps) {
    const out = { retired: [], ran: [], waiting_on: null, pending: 0 }
    try {
        if (!(await deps.on())) return { ...out, off: true }
        const ceiling = dailyUsd()
        if (ceiling === 0) return { ...out, off: true, reason: 'PROTEUS_DAILY_USD=0' }
        const now = deps.now(), today = etToday(now)
        const log = (await deps.db()).collection(RUNS)
        const [trades, setups] = await Promise.all([deps.trades(), deps.setups()])
        const { wakes, retire } = tradeWakes(trades, setups, today)
        for (const s of retire) {
            await deps.retire(s, 'no live trade with a BUY / SELL horizon still running'); out.retired.push(s)
            // The users' setups built on it are told it is gone (network-ui.md 14 — never fails his tick).
            await Promise.resolve(deps.changed?.({ before: setups.find(d => d.symbol === s) ?? null, after: null })).catch(() => {})
        }
        // The bars, once a day after the close: the due, died and expired wakes, kept until run. AND once on the first
        // tick after a restart (review 2026-12-08): the wakes lived in memory, so a restart before the evening lost them,
        // the queue read 0 and Today ran on setups never redrawn. What already ran is in its doc (a died / expired plan
        // was redrawn; a due one is in the run log), so the read finds only what is still owed. The evening read and the
        // grades still come after the close.
        const evening = now.getUTCHours() >= WAKE_HOUR_UTC
        const wakeKey = evening ? today : _wakeDay === null ? `${today}:restart` : null
        if (wakeKey && _wakeDay !== wakeKey) {
            _wakeDay = wakeKey
            const tradeOf = new Map(trades.map(t => [t.symbol, t.id]))
            _pending = []
            const live = setups.filter(d => tradeOf.get(d.symbol) === d.trade_id)   // another trade: a trade wake re-runs it anyway
            const seenRows = live.length ? await log.find({ trigger: { $in: ['due', 'resolved', 'odds_moved', 'event_unasked'] }, doc_id: { $in: live.map(d => d.id) } }, { projection: { _id: 0, doc_id: 1, due: 1 } }).toArray() : []
            // The network's questions (what the docs hang off, the trades' events); a failed read wakes nothing on them today.
            const nodes = await Promise.resolve(deps.nodes?.() ?? new Map()).catch(err => { logger.warn(LOG, 'the questions not read', err.message); return new Map() })
            const tradeBy = new Map(trades.map(t => [t.symbol, t]))
            for (const d of live) {
                try {
                    // From the OLDEST horizon's close: a carried horizon is tracked from its own (review 2026-12-06: the
                    // doc's as_of cut off its fill, and an open plan read as expired).
                    const from = [d.as_of, ...(d.horizons ?? []).map(h => h.as_of)].filter(Boolean).sort()[0]
                    const bars = await deps.bars(d.symbol, Date.parse(`${from}T00:00:00Z`) - 5 * 86_400_000, now.getTime())
                    const dueSeen = new Set(seenRows.filter(r => r.doc_id === d.id).map(r => r.due))
                    const rows = closedRows(bars, now.getTime())
                    const w = barWake(d, rows, dueSeen) ?? questionWake(d, rows, nodes, dueSeen, today) ?? eventWake(d, tradeBy.get(d.symbol), nodes, dueSeen, today)
                    if (w) _pending.push(w)
                } catch (err) { logger.warn(LOG, 'bars not read', { symbol: d.symbol, error: err.message }) }
                await deps.pause?.()
            }
            if (_pending.length) logger.info(LOG, 'bar wakes', { n: _pending.length, kinds: _pending.map(w => `${w.symbol} ${w.kind}`) })
            // His grades, on the same day's bars (grading.js) — after the close only.
            if (evening) out.graded = await Promise.resolve(deps.grade?.()).catch(err => ({ ok: false, reason: err.message })) ?? null
        }
        const queue = [...wakes, ..._pending.filter(w => !wakes.some(x => x.symbol === w.symbol))]
        // One run a day per name and wake key: a trade wake per trade id (a trade revised again the same day is run again),
        // the bar wakes once. A trade whose runs failed MAX_FAILS times in BACKOFF_DAYS is left (logged as held).
        const keyOf = (w) => (w.kind === 'trade' ? `${w.symbol}|trade|${w.trade_id}` : `${w.symbol}|bars`)
        const since = new Date(Date.parse(`${today}T12:00:00Z`) - BACKOFF_DAYS * 86_400_000).toISOString().slice(0, 10)
        const recent = await log.find({ day: { $gte: since } }, { projection: { _id: 0 } }).toArray()
        const ranToday = new Set(recent.filter(r => r.day === today).map(r => r.key ?? r.symbol))
        // Failures since the trade's last good run (review 2026-12-06: a success did not reset the count).
        const fails = (w) => {
            const mine = recent.filter(r => r.symbol === w.symbol && r.trade_id === w.trade_id).sort((a, b) => String(a.at).localeCompare(String(b.at)))
            const lastOk = mine.map(r => r.ok).lastIndexOf(true)
            const since = mine.slice(lastOk + 1).filter(r => r.ok === false)
            // A failure the next run cannot cure (too little price history) holds the trade at once (2026-12-08: QNT, SPCX,
            // FPS each ran 3–4 times for the same "too few daily bars").
            return since.some(r => PERMANENT.test(r.reason ?? '')) ? MAX_FAILS : since.length
        }
        const spent = async () => (await log.find({ day: today }, { projection: { _id: 0, cost_usd: 1 } }).toArray()).reduce((a, r) => a + (r.cost_usd ?? 0), 0)
        out.held = []
        for (const w of queue) {
            if (out.ran.length >= RUNS_PER_TICK) break
            if (ranToday.has(keyOf(w))) continue
            if (fails(w) >= MAX_FAILS) { out.held.push(w.symbol); continue }
            if ((await spent()) >= ceiling) { out.waiting_on = `the day's ceiling ($${ceiling})`; break }
            const res = await deps.run(w.symbol, { trigger: { kind: w.kind, detail: w.detail } })
            if (res.reason === 'busy') continue
            await log.insertOne({ symbol: w.symbol, key: keyOf(w), trade_id: w.trade_id ?? null, doc_id: w.doc_id ?? null, due: w.due ?? null, day: today, at: deps.now().toISOString(), trigger: w.kind, detail: w.detail, ok: res.ok, reason: res.ok ? null : res.reason, setups: res.setups?.id ?? null, cost_usd: res.cost_usd ?? 0 })
            ranToday.add(keyOf(w))
            _pending = _pending.filter(x => x.symbol !== w.symbol)
            out.ran.push({ symbol: w.symbol, kind: w.kind, ok: res.ok, ...(res.ok ? {} : { reason: res.reason }) })
        }
        out.pending = queue.filter(w => !ranToday.has(keyOf(w)) && !out.held.includes(w.symbol)).length
        if (out.ran.length || out.retired.length || out.waiting_on) logger.info(LOG, 'tick', out)
        _lastPending = out.waiting_on ? Math.max(1, out.pending) : out.pending
        return out
    } catch (err) {
        logger.warn(LOG, 'the tick failed', err.message)
        return { ...out, error: err.message }
    }
}
