// DailyScreener's monitor — the overnight STATS pass once per trading day (runNightly → daily_screener_stats: each
// name's closes, levels and next earnings), then the trader's weekly timing read on the Swing / Long term lists
// (bookTiming). The Hotlist that this pass once fed — its boards, This week, the day boards, the run-up reads and their
// grading — was DELETED on 2026-11-29 (Roy: "all we need from there now is coverages, and event driven"); the stats stay
// because the house's lists price from them and the timing read charts from them. A poll that asks whether work is due
// and lets each run decide (dueSessionDay + one claimed run a day; bookTiming its own pace). Opt-in (DAILY_SCREENER).

import { createPollLoop } from './pollLoop.js'
import { runNightly } from '../services/dailyScreener.service.js'
import { bookTimingService } from '../services/bookTiming.service.js'
import { config } from '../services/config.js'

const LOG = '[dailyScreenerMonitor]'
export const CHECK_INTERVAL_MS = 5 * 60 * 1000

const _deps = {
    enabled: () => config.dailyScreener, nightly: () => runNightly(),
    // The timing read on the lists (every 30 minutes at most, a few batches a run, each name once a week).
    timing: () => bookTimingService.runTiming(),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/** One check: the overnight pass, then the timing read. Each a cheap no-op when not due. Never throws (neither run does). */
export async function _tick(deps = _deps) {
    if (!deps.enabled()) return { outcome: 'off' }
    const nightly = await deps.nightly()
    const timing  = await (deps.timing?.() ?? null)
    return { nightly, timing }
}

const _loop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => _tick(), eager: false, log: LOG, name: 'daily screener' })

export const dailyScreenerMonitorService = { start: () => _loop.start(), stop: () => _loop.stop() }
