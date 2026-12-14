// TODAY — THE DAILY LOOP (docs/design/today-list.md §2): once a trading day, from TODAY_HOUR_UTC, once the chain has
// settled (Proteus has no run queued — his trade wakes follow Prometheus's morning revisions), the day's list is run and
// saved. By LATEST_HOUR_UTC it runs whatever is still queued. On the same gate as the setup layer (a reader — prod on
// dev's network — runs nothing: it reads dev's list). The delivery is its own loop on every instance (deliver.js).

import { runToday } from './run.js'
import { todayInputs } from './gather.js'
import { runHeat } from '../heat/run.js'
import { heatOf } from '../heat/store.js'
import { listOf } from './store.js'
import { proteusPending, setupLayerOn } from '../proteus/layer.js'
import { logger } from '../logger.service.js'
import { nyseHoliday } from '../market.service.js'

const LOG = '[todayLayer]'
/** The hour (UTC) the day's list is due from: Prometheus revises from 07:00, Proteus redraws on those (§2). */
export const TODAY_HOUR_UTC = 10
/** The hour (UTC) it runs even with the setup layer's runs still queued — still before the US open (14:30 UTC). */
export const LATEST_HOUR_UTC = 13
/** A runaway guard: failed runs a day before it stops for the day (logged). */
export const MAX_FAILS_DAY = 3
/**
 * THE LIST FOLLOWS WHAT IT IS MADE FROM (Roy, 2026-12-14: "is it a plaster fix or a core fix?"): once the day's list is out,
 * a revised trade or a redrawn, retired or new setup (gather.inputsOf) re-makes it — at most once every REMAKE_GAP_MIN, so
 * a burst of revisions is one run, and until the US close (REMAKE_UNTIL_UTC). Each re-make is a full run (the judge).
 */
export const REMAKE_GAP_MIN = 30
/** The hour (UTC) after which the day's list is no longer re-made (the US close, 21:00 UTC). */
export const REMAKE_UNTIL_UTC = 21
/** A runaway guard: re-makes a day before they stop (logged). */
export const MAX_REMAKES_DAY = 12

const etDay = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const weekend = (day) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())

const _deps = {
    on: () => setupLayerOn(),
    listOf: (d) => listOf(d),
    pending: () => proteusPending(),
    run: (opts) => runToday(undefined, opts),
    inputs: () => todayInputs(),
    // HEATING UP · COOLING DOWN runs first, the list reads it (heating-cooling.md §4).
    heatOf: (d) => heatOf(d),
    heat: () => runHeat(),
    now: () => new Date(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

let _fails = { day: null, n: 0 }
let _heatFails = { day: null, n: 0 }
/** Test seam. */
export function _reset() { _fails = { day: null, n: 0 }; _heatFails = { day: null, n: 0 } }

/**
 * The day's list is out: re-made when what it was made from changed → `{ done } | { remade, ok, picks, dropped }`. A list
 * made before inputs were kept (no `inputs`) is re-made once, so it starts to follow. Never throws.
 */
async function remakeIfChanged(list, { day, now, hour }, deps) {
    if (hour >= REMAKE_UNTIL_UTC) return { done: day }
    if ((list.version ?? 1) - 1 >= MAX_REMAKES_DAY) return { done: day, stopped: `${MAX_REMAKES_DAY} re-makes today` }
    if (now - Date.parse(list.made_at) < REMAKE_GAP_MIN * 60_000) return { done: day }
    let inputs
    try { inputs = await deps.inputs() } catch (err) { logger.warn(LOG, 'the list\'s inputs not read', err.message); return { done: day } }
    if (list.inputs === inputs) return { done: day }
    if (deps.pending() > 0) return { done: day, waiting: 'the setup layer is redrawing' }
    const r = await deps.run({ prev: list })
    if (!r.ok) { logger.warn(LOG, 'the day\'s list was not re-made', { day, reason: r.reason }); return { done: day, remade: false, reason: r.reason } }
    logger.info(LOG, 'the day\'s list re-made: what it is made from changed', { day, version: r.list.version, picks: r.list.picks.map(p => p.symbol), dropped: (r.list.dropped ?? []).map(d => d.symbol) })
    return { remade: true, ok: true, picks: r.list.picks.map(p => p.symbol), dropped: (r.list.dropped ?? []).map(d => d.symbol) }
}

/** One tick → `{ off } | { not_yet } | { done } | { waiting } | { ran, ok, picks }`. Never throws. */
export async function todayTick(deps = _deps) {
    try {
        if (!(await deps.on())) return { off: true }
        const now = deps.now(), day = etDay(now), hour = now.getUTCHours()
        if (weekend(day)) return { not_yet: 'a weekend' }
        // No list on a market holiday either (review 2026-12-08: Thanksgiving ran on stale closes and pushed a card).
        const holiday = nyseHoliday(day)
        if (holiday) return { not_yet: `a market holiday (${holiday})` }
        if (hour < TODAY_HOUR_UTC) return { not_yet: `before ${TODAY_HOUR_UTC}:00 UTC` }
        const list = await deps.listOf(day)
        if (list) return remakeIfChanged(list, { day, now, hour }, deps)
        if (_fails.day === day && _fails.n >= MAX_FAILS_DAY) return { stopped: `${MAX_FAILS_DAY} failed runs today` }
        const pending = deps.pending()
        if (pending !== 0 && hour < LATEST_HOUR_UTC) return { waiting: `the setup layer has ${pending ?? 'unknown'} run(s) queued` }
        // THE HEAT FIRST, the list then reads it. A failed heat is tried again next tick; after MAX_FAILS_DAY the list runs
        // without it (one input of the list's, never its gate).
        if (deps.heat && !(await deps.heatOf(day)) && !(_heatFails.day === day && _heatFails.n >= MAX_FAILS_DAY)) {
            const h = await deps.heat()
            if (!h.ok) {
                _heatFails = { day, n: _heatFails.day === day ? _heatFails.n + 1 : 1 }
                const log = _heatFails.n >= MAX_FAILS_DAY ? logger.error : logger.warn
                log(LOG, 'the day\'s heat failed', { day, reason: h.reason, fails: _heatFails.n })
                if (_heatFails.n < MAX_FAILS_DAY) return { ran: 'heat', ok: false, reason: h.reason }
            }
        }
        const r = await deps.run()
        if (!r.ok) {
            _fails = { day, n: _fails.day === day ? _fails.n + 1 : 1 }
            const log = _fails.n >= MAX_FAILS_DAY ? logger.error : logger.warn
            log(LOG, 'the day\'s list failed', { day, reason: r.reason, fails: _fails.n })
            return { ran: true, ok: false, reason: r.reason }
        }
        return { ran: true, ok: true, picks: r.list.picks.map(p => p.symbol) }
    } catch (err) {
        logger.warn(LOG, 'the tick failed', err.message)
        return { error: err.message }
    }
}
