// THE PAPER TRACKING (docs/design/proteus-setup-layer.md §6 5, §7 steps 5–6) — the house's setup as a paper trade, on
// the daily bars by code. ONE mechanism for the wakes (layer.js: due / died / expired) and the grading (step 6). Pure.
//
// A scenario, on the bars AFTER the close its candidates were built on (`as_of`):
//   waiting   its `when` has not come — a date not reached, a close past a level not printed (a weekly close: the
//             week's last session, once the next week has begun or on a Friday);
//   armed     from the session after the condition (a date: that day's session);
//   filled    "now": at the as_of close, at once. A limit: the first armed session trading through it — at the limit, or
//             at the open when it gapped through (a better price). A break: the first armed close past the line on its
//             chart — at that close;
//   died      before a fill, price traded through the stop (`stop`) or reached the first target (`ran` — it ran away);
//   expired   not filled by valid_until;
//   closed    after the fill — the stop (at the stop, or the open when it gapped through: the real price), the first
//             target (at it, or the open past it), or the time exit (the close on the horizon's end); a session that
//             touches both is the stop's (we cannot see which came first);
//   open      filled, none of those yet.
// `r` — the result in R on the scenario's own risk (entry − stop, its planned entry): what a closed one made.
// The event exit (Prometheus's "breaks if") is not on the bars: a revised trade reaches the setup through a new run.

const etDay = (sec) => new Date(sec * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const monday = (d) => { const t = new Date(`${d}T12:00:00Z`); return new Date(t - ((t.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10) }
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null)

/** Daily bars `{ timestamp (s) | date, open, high, low, close }` → rows with an ET `date`, oldest first. Pure. */
export function rowsOf(bars) {
    return (bars ?? []).map(b => ({ date: b.date ?? etDay(b.timestamp), open: b.open, high: b.high, low: b.low, close: b.close }))
        .filter(b => b.close > 0).sort((a, b) => a.date.localeCompare(b.date))
}

/** The ET date and minute of the day of `ms`. */
const etNow = (ms) => {
    const d = new Date(ms)
    const [h, m] = d.toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour12: false }).split(':').map(Number)
    return { day: d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), min: (h % 24) * 60 + m }
}
/** The minute (ET) after which today's daily bar is taken as closed (16:00 + a margin for the provider). */
export const CLOSED_AFTER_MIN = 16 * 60 + 15

/**
 * CLOSED BARS ONLY (review 2026-12-06): a daily bar dated today (ET) before CLOSED_AFTER_MIN is the session still
 * trading — a run would take an intraday price as its close and its `as_of` as today. Works on bars (`timestamp` s) or
 * rows (`date`). Pure.
 */
export function closedOnly(bars, now = Date.now()) {
    if (!bars?.length) return bars ?? []
    const { day, min } = etNow(now)
    const last = bars.at(-1)
    const d = last.date ?? etDay(last.timestamp > 1e12 ? last.timestamp / 1000 : last.timestamp)
    return d === day && min < CLOSED_AFTER_MIN ? bars.slice(0, -1) : bars
}

/** Provider daily bars (timestamp in s or ms) → closed rows, oldest first — the one way a setup's bars are read (the
 *  layer's wakes, the Today list). Pure. */
export function closedRows(bars, now = Date.now()) {
    const sec = (bars ?? []).map(b => ({ ...b, timestamp: b.timestamp > 1e12 ? Math.floor(b.timestamp / 1000) : b.timestamp }))
    return rowsOf(closedOnly(sec, now))
}

/** Is row `i` a finished week's last close: the next row starts another week, or it is a Friday. Pure. */
export function weekClosed(rows, i) {
    if (i + 1 < rows.length) return monday(rows[i + 1].date) !== monday(rows[i].date)
    return new Date(`${rows[i].date}T12:00:00Z`).getUTCDay() === 5
}

const past = (x, level, dir) => (dir === 'over' ? x > level : x < level)

/**
 * One scenario on the bars → `{ state, armed_on, filled, exit, died, r, last }`. `rows` — rowsOf(bars), any span (rows on
 * or before `as_of` are skipped); `side` long | short; `time_exit` the horizon's end. Pure.
 */
export function trackScenario(sc, rows, { as_of, side = 'long', time_exit }) {
    const sg = side === 'short' ? -1 : 1
    const after = rows.filter(b => b.date > as_of)
    const out = { state: 'waiting', armed_on: null, filled: null, exit: null, died: null, r: null, last: after.at(-1)?.date ?? as_of }
    const E = sc.entry.price, S = sc.stop.price, T = sc.targets?.[0]?.price
    const risk = sg * (E - S)
    // fav: the session reached a level in the side's favour; adv: it traded through a level against the side.
    const fav = (b, level) => (sg > 0 ? b.high >= level : b.low <= level)
    const adv = (b, level) => (sg > 0 ? b.low <= level : b.high >= level)
    const closedPast = (k, level, dir, chart) => (chart !== 'week' || weekClosed(after, k)) && past(after[k].close, level, dir)
    let from = 0
    if (sc.entry.kind === 'now') {
        out.armed_on = as_of
        out.filled = { date: as_of, price: E }
    } else {
        let armed = !sc.when || sc.when.kind === 'now'
        for (let j = 0; j < after.length && !out.filled; j++) {
            const b = after[j]
            let armingClose = false
            if (!armed) {
                const w = sc.when
                if (w.kind === 'date' && b.date >= w.on) armed = true
                else if (w.kind === 'close' && closedPast(j, w.level, w.dir, w.chart)) { armed = true; armingClose = true }
            }
            if (armed && !out.armed_on) out.armed_on = b.date
            if (b.date > sc.valid_until) { out.state = 'expired'; out.died = { date: b.date, why: 'expired' }; return out }
            if (sc.entry.kind === 'break') {
                // A break fills on its close past the line (its stop is assumed for AFTER the break: no death before it).
                // Its own chart (review 2026-12-06: it was read from the stop's — a weekly break filled on a daily close).
                if (armed && closedPast(j, E, sg > 0 ? 'over' : 'under', (sc.entry.chart ?? sc.stop.chart) === 'week' ? 'week' : 'day')) {
                    out.filled = { date: b.date, price: r2(b.close) }
                    from = j + 1
                }
                continue
            }
            // A limit: filled on an armed session trading through it (not the close that armed it — that was the close).
            if (armed && !armingClose && adv(b, E)) {
                out.filled = { date: b.date, price: r2(sg > 0 ? Math.min(b.open, E) : Math.max(b.open, E)) }
                from = j + 1
                // Past the stop in the same session → the stop's (we cannot see the order; the cautious read).
                if (adv(b, S)) return close(out, b, sg > 0 ? Math.min(b.open, S) : Math.max(b.open, S), 'stop', sg, risk)
                continue
            }
            if (adv(b, S)) { out.state = 'died'; out.died = { date: b.date, why: 'stop' }; return out }
            if (Number.isFinite(T) && fav(b, T)) { out.state = 'died'; out.died = { date: b.date, why: 'ran' }; return out }
        }
        if (!out.filled) {
            if (after.length && after.at(-1).date >= sc.valid_until) { out.state = 'expired'; out.died = { date: after.at(-1).date, why: 'expired' } }
            else if (out.armed_on) out.state = 'armed'
            return out
        }
    }
    out.state = 'open'
    for (let k = from; k < after.length; k++) {
        const b = after[k]
        if (adv(b, S)) return close(out, b, sg > 0 ? Math.min(b.open, S) : Math.max(b.open, S), 'stop', sg, risk)
        if (Number.isFinite(T) && fav(b, T)) return close(out, b, sg > 0 ? Math.max(b.open, T) : Math.min(b.open, T), 'target', sg, risk)
        if (b.date >= time_exit) return close(out, b, b.close, 'time', sg, risk)
    }
    return out
}

function close(out, b, price, why, sg, risk) {
    out.state = 'closed'
    out.exit = { date: b.date, price: r2(price), why }
    // In R on the planned risk, from the real fill.
    out.r = risk > 0 ? r2((sg * (price - out.filled.price)) / risk) : null
    return out
}

/**
 * ALTERNATIVES (review 2026-12-06): the first scenario to fill cancels the rest — each one not filled by then, and not
 * over before it, is `cancelled` that day (one filled the same day: the first in his order stands). `together` keeps
 * them all. → the tracks, the cancelled ones replaced. Pure.
 */
export function cancelAlternatives(tracks, relation, order = Object.keys(tracks)) {
    if (relation === 'together') return tracks
    const fills = order.filter(id => tracks[id]?.filled).sort((a, b) => tracks[a].filled.date.localeCompare(tracks[b].filled.date) || order.indexOf(a) - order.indexOf(b))
    if (!fills.length) return tracks
    const first = fills[0], day = tracks[first].filled.date
    const out = { ...tracks }
    for (const id of order) {
        if (id === first) continue
        const t = tracks[id]
        const overBefore = t.died && t.died.date < day && !t.filled
        if (overBefore) continue
        out[id] = { ...t, state: 'cancelled', filled: null, exit: null, r: null, died: { date: day, why: 'alternative filled' } }
    }
    return out
}

/** Every horizon of a setup doc with a setup, tracked on `rows` from its own close → `{ [key]: trackHorizon }`. Pure. */
export function trackDoc(doc, rows) {
    const out = {}
    for (const h of doc?.horizons ?? []) if (h.setup) out[h.key] = trackHorizon(h, rows, h.as_of ?? doc.as_of)
    return out
}

/** A horizon's scenarios tracked → `{ scenarios: { [id]: track }, live, open, done }`: `live` — one still waiting, armed or
 *  open; `done` — every one over (died, expired, closed, cancelled). Alternatives cancel at the first fill. Pure. */
export function trackHorizon(h, rows, as_of) {
    const raw = {}
    // A part of the combined plan keeps its own horizon's time exit (combine.js).
    for (const s of h.scenarios ?? []) raw[s.id] = trackScenario(s, rows, { as_of, side: h.side, time_exit: s.time_exit ?? h.time_exit ?? h.ends_on })
    const scenarios = cancelAlternatives(raw, h.relation, (h.scenarios ?? []).map(s => s.id))
    const st = Object.values(scenarios).map(t => t.state)
    return { scenarios, live: st.some(x => ['waiting', 'armed', 'open'].includes(x)), open: st.includes('open'), done: st.length > 0 && st.every(x => ['died', 'expired', 'closed', 'cancelled'].includes(x)) }
}
