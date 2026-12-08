// THE CANDIDATE LEVELS — what Proteus picks from (docs/design/proteus-setup-layer.md §2, §7 step 3). Code only: the
// tested rules of the thesis lens (stock-playbook.md; Mentor's risk-based mode) on the DAY and the WEEK chart, read the
// right way up for the horizon's side. Proteus never invents a number (§2): every price in his setup is one of these.
//
// Per BUY / SELL horizon of the trade (a HOLD has none — §3 3):
//   stops     the chart's structure stop (past the last swing low, the noise buffer under it) and its deep stop (the low
//             of the last 60 bars) on each chart — each checked against the noise of the chart's scales, COUNTED FROM
//             WHERE THE PULLBACK STARTED (§3 1); on a scale where the fall EXCEEDED a normal pullback the check is made
//             from the rebound's high too, and the candidate is flagged (§6 9 — Proteus judges whether the fall is over);
//   targets   the chart's (the range top / a measured move), the break's, Prometheus's PT for the horizon, and the
//             natural target of the horizon's default scale from today's close;
//   entries   now (the close); the break (a close over the line on that chart); a LIMIT LADDER — the highest entry giving
//             1 / 1.5 / 2 / 3 : 1 from a stop to a target (swingStructure.entryLevel) — under the close only;
//   scenarios the combinations the tested rule makes: per chart, BASE (in at or under the price, the structure stop) and
//             BREAK (in on a close over the line, its assumed stop) — each with its reward : risk to each target.
// Plus the horizon's length in sessions and its DEFAULT SCALE (the nearest by length — §6 3: he may pick another).
//
// Pure: the daily bars (timestamp s, oldest first), the behaviour facts (facts.js) and the trade in; no IO, no model.

import { toWeekly, entryLevel } from '../swingStructure.service.js'
import { structureOfRows, unfinishedWeek } from '../tools/thesisStructure.tools.js'
import { SCALES } from '../stockProfile.engine.js'

/** The charts and the scales each one's stop is checked against. */
export const CHART_SCALES = Object.freeze({ day: ['short', 'swing'], week: ['long', 'year'] })
/** The reward : risk rungs of the limit ladder. */
export const LADDER = Object.freeze([1, 1.5, 2, 3])
/** The years of bars each chart reads (thesisStructure.tools' structureRead: two for the day, six for the week). */
export const CHART_YEARS = Object.freeze({ day: 2, week: 6 })
/**
 * THE DISTANCES IN THE STOCK'S OWN σ (2026-12-08; Roy: show him how far, never a base rate) — descriptions code reads
 * off the same σ the behaviour facts and the stock profile use (stockProfile.engine SCALES):
 *   stopRoom   the width of the profile's stop on that scale, as a fraction of the price — its tested constant × σ
 *              (`stop`, a short's `short_stop`): what a stop on that scale is normally given;
 *   awaySigma  how far a price is from the close in σ OVER A SPAN of sessions (σ × √(sessions / the scale's unit)).
 * Null when the scale has no σ. Pure.
 */
export function stopRoom(sigma, scale, side = 'long') {
    const cfg = SCALES[scale], s = sigma?.[scale]
    const k = cfg ? (side === 'short' ? cfg.short_stop ?? cfg.stop : cfg.stop) : null
    return fin(k) && fin(s) && s > 0 ? k * s : null
}
export function awaySigma(sigma, scale, { close, price, sessions }) {
    const cfg = SCALES[scale], s = sigma?.[scale]
    if (!cfg || !fin(s) || !(s > 0) || !(close > 0) || !(price > 0) || !(sessions > 0)) return null
    return r2(Math.abs(Math.log(price / close)) / (s * Math.sqrt(sessions / cfg.unit)))
}

/** A horizon's default scale: the nearest by length — the boundaries the geometric means of 5 · 21 · 63 · 252 sessions. */
export const SCALE_BOUNDS = Object.freeze([[10, 'short'], [36, 'swing'], [126, 'long'], [Infinity, 'year']])

const fin = Number.isFinite
const r2 = (x) => (fin(x) ? Math.round(x * 100) / 100 : null)
/** A PRICE rounded for its size: cents from $1 up, four decimals under it (a 14-cent stock's levels collapsed onto
 *  0.12–0.15 in cents, TCRX 2026-12-08). Pure. */
export const px = (x) => (fin(x) ? (Math.abs(x) >= 1 ? Math.round(x * 100) / 100 : Math.round(x * 10000) / 10000) : null)
const etDay = (sec) => new Date(sec * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const YEAR_S = 365 * 86400

/** Weekdays from `from` (exclusive) to `to` (inclusive), ISO dates — a horizon's length in sessions (holidays ignored). */
export function sessionsBetween(from, to) {
    let n = 0
    for (let t = Date.parse(`${from}T12:00:00Z`) + 86400000; t <= Date.parse(`${to}T12:00:00Z`); t += 86400000) {
        const wd = new Date(t).getUTCDay()
        if (wd !== 0 && wd !== 6) n++
    }
    return n
}
export const defaultScale = (sessions) => SCALE_BOUNDS.find(([b]) => sessions <= b)[1]

/** Reward : risk from an entry, a stop and a target on `side`; null when the stop or the target is on the wrong side. */
export function rrOf(entry, stop, target, side = 'long') {
    const sg = side === 'short' ? -1 : 1
    const risk = sg * (entry - stop), reward = sg * (target - entry)
    return risk > 0 && reward > 0 ? r2(reward / risk) : null
}

/** The day and the week chart's rows from daily bars: `{ date, open, high, low, close, volume }`; the week still trading
 *  left out (a swing "confirmed" by a week that has not closed can be gone by Friday). */
export function chartRows(bars, now = Date.now()) {
    const last = bars.at(-1)?.timestamp ?? 0
    const rowsSince = (years) => bars.filter(b => b.timestamp >= last - years * YEAR_S && b.close > 0)
        .map(b => ({ date: etDay(b.timestamp), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume ?? 0 }))
    const weeks = toWeekly(rowsSince(CHART_YEARS.week))
    const open = weeks.length && unfinishedWeek(weeks.at(-1).date, now)
    return { day: rowsSince(CHART_YEARS.day), week: open ? weeks.slice(0, -1) : weeks }
}

/** A stop against the noise of one scale (facts.scales[scale][side]) — from the start, and from the rebound's best when
 *  the fall exceeded a normal one. */
function noiseCheck(price, scaleFacts, side) {
    const m = scaleFacts?.enough ? scaleFacts[side] : null
    if (!m) return null
    const past = (level) => (side === 'short' ? price >= level : price <= level)
    // A fall that EXCEEDED the normal makes "past the normal from the start" true of any stop under the price — moot
    // (null); only the check from the rebound's high says anything then.
    const out = { normal_from_start: m.noise_from_start, beyond: m.exceeded ? null : past(m.noise_from_start), exceeded: m.exceeded, used: m.used }
    if (m.exceeded && m.rebound) {
        const lvl = px(side === 'short' ? m.rebound.best.price * (1 + m.noise_pct) : m.rebound.best.price * (1 - m.noise_pct))
        out.normal_from_rebound = lvl
        out.beyond_from_rebound = past(lvl)
    }
    return out
}

/**
 * THE CANDIDATES for one trade → `{ symbol, close, as_of, charts, horizons }`. `trade` — Prometheus's (horizons with
 * `key, ends_on, verdict, pt`); `bars` — daily, oldest first; `facts` — behaviourFacts(bars); `today` — the ET date.
 */
export function candidateLevels({ trade, bars, facts, today, now = Date.now() }) {
    if (!trade || !Array.isArray(bars) || bars.length < 60) return null
    const close = bars.at(-1).close
    const rows = chartRows(bars, now)
    const struct = {}
    for (const side of ['long', 'short']) struct[side] = { day: structureOfRows(rows.day, side), week: structureOfRows(rows.week, side) }
    const horizons = []
    for (const h of trade.horizons ?? []) {
        if (!['buy', 'sell'].includes(h.verdict)) continue
        // A horizon already ended has no setup to make (review: every hand-in on one was refused — a wasted run).
        if (!(h.ends_on > today)) continue
        const side = h.verdict === 'sell' ? 'short' : 'long', sg = side === 'short' ? -1 : 1
        const sessions = sessionsBetween(today, h.ends_on)
        const scale = defaultScale(sessions)
        const stops = [], targets = [], entries = [{ id: 'now', kind: 'now', price: px(close), how: `in at today's close ${px(close)}` }]
        const scenarios = []
        const addTarget = (price, from) => {
            if (!fin(price) || !(sg * (price - close) > 0)) return null
            const have = targets.find(t => Math.abs(t.price - price) < 0.005 * close)
            if (have) { have.from += ` · ${from}`; return have.id }
            const id = `T${targets.length + 1}`
            targets.push({ id, price: px(price), pct: r2(sg * (price / close - 1) * 100), from })
            return id
        }
        const pt = addTarget(h.pt, `Prometheus's target for ${h.ends_on}`)
        const nat = SCALES[scale]?.[side === 'short' ? 'short_target' : 'target']
        const natId = fin(nat) && fin(facts?.scales?.[scale]?.sigma)
            ? addTarget(close * (1 + sg * nat * facts.scales[scale].sigma), `the ${SCALES[scale].label} scale's natural target from today (${nat}σ)`) : null
        for (const tf of ['day', 'week']) {
            const f = struct[side][tf]
            if (!f) continue
            const check = (price) => Object.fromEntries(CHART_SCALES[tf].map(s => [s, noiseCheck(price, facts?.scales?.[s], side)]))
            const addStop = (price, from) => {
                if (!fin(price) || !(sg * (close - price) > 0)) return null
                const id = `S${stops.length + 1}`
                stops.push({ id, chart: tf, price: px(price), pct: r2(sg * (1 - price / close) * 100), from, noise: check(price) })
                return id
            }
            const low = side === 'short' ? f.last_swing_high : f.last_swing_low
            const sId = addStop(f.candidates.stop, `${tf}: past the last swing ${side === 'short' ? 'high' : 'low'}${low ? ` (${low.price}, ${low.date})` : ''}, the noise buffer beyond it`)
            const dId = f.candidates.deep_stop !== f.candidates.stop ? addStop(f.candidates.deep_stop, `${tf}: past the extreme of the last 60 bars (last traded there ${f.candidates.deep_stop_last_traded ?? 'not in the history read'})`) : null
            const cId = addTarget(f.candidates.target, `${tf}: ${f.candidates.target_kind === 'measured_move' ? 'a measured move' : 'the range top'}`)
            // BASE: in at or under the price, the structure stop; a ladder of limits from it to each target.
            for (const stopId of [sId, dId].filter(Boolean)) {
                const S = stops.find(s => s.id === stopId)
                const tIds = [cId, pt, natId].filter(Boolean).filter((v, k, a) => a.indexOf(v) === k)
                    .sort((a, b) => sg * (targets.find(t => t.id === a).price - targets.find(t => t.id === b).price))
                if (!tIds.length) continue
                const ladder = []
                for (const tId of tIds) {
                    const T = targets.find(t => t.id === tId)
                    for (const r of LADDER) {
                        const e = entryLevel({ stop: S.price, target: T.price, minRR: r, side })
                        if (!fin(e.level) || !(sg * (close - e.level) > 0)) continue
                        let ent = entries.find(x => x.kind === 'limit' && Math.abs(x.price - e.level) < 0.0005 * close)
                        if (!ent) { ent = { id: `E${entries.length}`, kind: 'limit', price: px(e.level), how: `a limit at ${px(e.level)} and ${side === 'short' ? 'above' : 'below'}` }; entries.push(ent) }
                        ladder.push({ entry: ent.id, target: tId, rr: r })
                    }
                }
                scenarios.push({
                    id: `${tf}_base${stopId === dId ? '_deep' : ''}`, chart: tf, kind: 'base', stop: stopId, targets: tIds, entry_now: 'now',
                    rr_now: Object.fromEntries(tIds.map(t => [t, rrOf(close, S.price, targets.find(x => x.id === t).price, side)])), ladder,
                    exceeded_on: CHART_SCALES[tf].filter(s => S.noise[s]?.exceeded),
                })
            }
            // BREAK: in on a close past the line on this chart, its assumed stop.
            const b = f.break_candidate
            if (b?.swing_to_break && fin(b.stop) && sg * (b.swing_to_break.price - close) > 0) {
                const line = b.swing_to_break.price
                const eId = `E${entries.length}`
                entries.push({ id: eId, kind: 'break', chart: tf, price: px(line), how: `a ${tf === 'week' ? 'weekly' : 'daily'} close ${side === 'short' ? 'under' : 'over'} ${px(line)} (${b.context})` })
                const bs = `S${stops.length + 1}`
                stops.push({ id: bs, chart: tf, price: px(b.stop), pct: r2(sg * (1 - b.stop / line) * 100), from: `${tf}: the break's — assumed: past the first ${side === 'short' ? 'lower high' : 'higher low'} the break could leave`, assumed: true, noise: check(b.stop) })
                const bt = addTarget(b.target, `${tf}: the break's target`)
                const tIds = [bt, pt].filter(Boolean).filter(t => sg * (targets.find(x => x.id === t).price - line) > 0)
                    .sort((a, c) => sg * (targets.find(t => t.id === a).price - targets.find(t => t.id === c).price))
                if (tIds.length) scenarios.push({
                    id: `${tf}_break`, chart: tf, kind: 'break', entry: eId, stop: bs, targets: tIds,
                    rr: Object.fromEntries(tIds.map(t => [t, rrOf(line, b.stop, targets.find(x => x.id === t).price, side)])),
                })
            }
        }
        horizons.push({ key: h.key, ends_on: h.ends_on, sessions, default_scale: scale, side, verdict: h.verdict, pt: px(h.pt), stops, targets, entries, scenarios })
    }
    const chart = (f) => (f ? { close: f.close, atr_pct: f.atr_pct, control: f.control, since: f.since, last_swing_low: f.last_swing_low, last_swing_high: f.last_swing_high, fall: f.fall, heavy_days: f.heavy_days } : null)
    // Each scale's σ (facts.scales — the profile's): the stop room and the distances the text and the check read.
    const sigma = Object.fromEntries(Object.entries(facts?.scales ?? {}).filter(([, v]) => fin(v?.sigma)).map(([k, v]) => [k, v.sigma]))
    return { symbol: trade.symbol, close: px(close), as_of: facts?.as_of ?? null, sigma, charts: { day: chart(struct.long.day), week: chart(struct.long.week) }, horizons }
}

/** The candidates in words — Proteus's input (§1). Ids he answers with; no advice. */
export function levelsText(c) {
    if (!c) return 'CANDIDATE LEVELS: not read.'
    const L = [`CANDIDATE LEVELS (code's — pick from these; never another number). Close ${c.close} on ${c.as_of}.`]
    for (const [tf, f] of Object.entries(c.charts)) {
        if (!f) continue
        L.push(`${tf.toUpperCase()} CHART: ${f.control ?? 'no one'} in control${f.since ? ` since ${f.since}` : ''}; last swing low ${f.last_swing_low?.price ?? '—'} (${f.last_swing_low?.date ?? '—'}), high ${f.last_swing_high?.price ?? '—'} (${f.last_swing_high?.date ?? '—'})${f.fall ? `; the fall ${f.fall.from.price} → ${f.fall.low.price} (${f.fall.atrs} ATRs)` : ''}; ATR ${f.atr_pct}%.`)
    }
    for (const h of c.horizons) {
        const room = stopRoom(c.sigma, h.default_scale, h.side)
        L.push('', `HORIZON ${h.key} — ${h.verdict.toUpperCase()} (${h.side}) to ${h.ends_on}, ${h.sessions} sessions; default scale ${h.default_scale}; Prometheus's target ${h.pt}.`)
        if (room != null) L.push(`  On the ${h.default_scale} scale a stop is normally given ${r2(room * 100)}% of the price (the stock's σ there × the scale's stop); each stop below says its width against that from the close.`)
        L.push('  Stops:')
        for (const s of h.stops) {
            const n = Object.entries(s.noise).filter(([, v]) => v).map(([k, v]) => (v.exceeded
                ? `${k}: the fall EXCEEDED a normal one (${v.used}×)${v.normal_from_rebound != null ? `; from the rebound's high a normal one ends at ${v.normal_from_rebound} — ${v.beyond_from_rebound ? 'past' : 'INSIDE'} it` : ''}`
                : `${k}: ${v.beyond ? 'past' : 'INSIDE'} a normal pullback from the start (it ends at ${v.normal_from_start})`)).join(' · ')
            const w = room != null && fin(s.pct) ? ` — ${r2(Math.abs(s.pct) / (room * 100))}× the scale's normal stop` : ''
            L.push(`  - ${s.id} ${s.price} (${s.pct}% ${s.assumed ? 'from the break line' : 'from the close'}${w}) — ${s.from}${s.assumed ? ' [assumed]' : ''}. ${n}`)
        }
        L.push('  Targets:')
        for (const t of h.targets) L.push(`  - ${t.id} ${t.price} (${t.pct}% away) — ${t.from}`)
        L.push('  Entries:')
        for (const e of h.entries) {
            const a = e.kind === 'now' ? null : awaySigma(c.sigma, h.default_scale, { close: c.close, price: e.price, sessions: h.sessions })
            L.push(`  - ${e.id} — ${e.how}${a != null ? ` (${r2((e.price / c.close - 1) * 100)}% from the close: ${a}σ over the horizon on the ${h.default_scale} scale)` : ''}`)
        }
        L.push('  Scenarios (the tested rule\'s combinations; reward : risk):')
        for (const s of h.scenarios) {
            if (s.kind === 'base') {
                const lad = s.ladder.map(l => `${l.entry}→${l.target} ${l.rr}:1`).join(', ')
                L.push(`  - ${s.id}: in now or lower, stop ${s.stop}; now → ${Object.entries(s.rr_now).map(([t, r]) => `${t} ${r ?? '—'}:1`).join(', ')}; limits: ${lad || 'none under the price'}${s.exceeded_on.length ? `; the fall exceeded a normal pullback on ${s.exceeded_on.join(', ')}` : ''}`)
            } else L.push(`  - ${s.id}: ${s.entry} (the break), stop ${s.stop}; → ${Object.entries(s.rr).map(([t, r]) => `${t} ${r ?? '—'}:1`).join(', ')}`)
        }
    }
    return L.join('\n')
}
