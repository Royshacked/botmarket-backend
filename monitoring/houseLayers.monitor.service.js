// THE HOUSE'S LAYERS' LOOPS (2026-12-13: moved out of the old situation network's monitor, so switching the old network off
// stops nothing of theirs). Every 10 minutes, each on its own loop so a slow one never holds another up:
//   Prometheus   his queued runs, then his day's revision pass (prometheus/layer.prometheusTick)
//   Proteus      his wakes and runs (proteus/layer.proteusTick)
//   For Today    the day's list once a trading day from 10:00 UTC (today/layer.todayTick)
//   delivery     its card, one a user a day, on EVERY instance — prod reads dev's list, each instance's users are its own
//   the look     the weekly company facts, one piece a tick from Monday (house/companyLook.lookTick)
// The first three are on with HOUSE_LAYERS (network/policy.layersOn) and never on a reader; the delivery always runs.

import { createPollLoop } from './pollLoop.js'
import { prometheusTick } from '../services/prometheus/layer.js'
import { proteusTick } from '../services/proteus/layer.js'
import { todayTick } from '../services/today/layer.js'
import { deliverTick } from '../services/today/deliver.js'
import { lookTick } from '../services/house/companyLook.js'

const LOG = '[houseLayers]'
export const CHECK_INTERVAL_MS = 10 * 60 * 1000

const loops = [
    createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => prometheusTick(), eager: false, log: LOG, name: 'prometheus company layer' }),
    createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => proteusTick(), eager: false, log: LOG, name: 'proteus setup layer' }),
    createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => todayTick(), eager: false, log: LOG, name: 'today list' }),
    createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => deliverTick(), eager: true, log: LOG, name: 'today delivery' }),
    createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => lookTick(), eager: false, log: LOG, name: 'company look' }),
]

export const houseLayersMonitorService = {
    start: () => { for (const l of loops) l.start() },
    stop: async () => { await Promise.all(loops.map(l => l.stop())) },
}
