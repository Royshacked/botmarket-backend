// Pythia's weekly monitor — runs the change scan and its assessments when the engine has a new price run
// (docs/design/pythia-assessment.md §8; replaced the industry-screen monitor, 2026-10-11).
//
// The engine's screener job writes the price run weekly (aether-engine render.yaml, Sunday 08:00 UTC). Rather
// than a second clock that must stay in step with that one, this loop watches for the RESULT: every
// CHECK_INTERVAL_MS it asks whether the latest complete run has a finished week, and when it does not, runs
// (or resumes) one. A run the engine marked PARTIAL is never scanned (latestRun reads complete runs only).
// Opt-in (PYTHIA_WEEKLY): off, no week is scanned or assessed.
//
// (The research pick-up — the week's names researched whether or not the switch is on — was CUT 2026-12-05 with her
// research step, prometheus-company-layer.md §11 step 6.)

import { createPollLoop } from './pollLoop.js'
import { runWeekly, checkEngine } from '../services/pythiaWeekly.service.js'
import { config } from '../services/config.js'

const LOG = '[pythiaWeeklyMonitor]'
export const CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000

// THE ENGINE CAN STALL (docs/design/pythia-two-verdicts.md §3; 2026-10: three weeks on the 10-07 run, nobody told). Each
// tick also asks how old the latest run is: stale, every admin gets one card (checkEngine), and — at most once a day —
// a DUE pass assesses what is due by the clock (long-term reviews, expired assessments) on the old prices, so the
// long-term book is never left unreviewed while the engine is down.
export const DUE_PASS_EVERY_MS = 24 * 60 * 60 * 1000
let _duePassAt = 0
/** Test seam. */
export function _resetDuePass() { _duePassAt = 0 }

const _deps = { enabled: () => config.pythiaWeekly, run: () => runWeekly(),
    engine: () => checkEngine(), runDue: () => runWeekly({ dueOnly: true }), now: () => Date.now() }
export function _setDeps(d) { Object.assign(_deps, d) }

/** One check. → the run's result, or `{ outcome: 'off' }`. Never throws (neither callee does). */
export async function _tick(deps = _deps) {
    if (!deps.enabled()) return { outcome: 'off' }
    const week = await deps.run()
    const engine = await (deps.engine?.() ?? null)
    let due = null
    if (engine?.stale && deps.runDue && deps.now() - _duePassAt >= DUE_PASS_EVERY_MS) {
        _duePassAt = deps.now()
        due = await deps.runDue()
    }
    return { ...week, ...(engine ? { engine } : {}), ...(due ? { due } : {}) }
}

const _loop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => _tick(), eager: false, log: LOG, name: 'pythia weekly' })

export const pythiaWeeklyMonitorService = { start: () => _loop.start(), stop: () => _loop.stop() }
