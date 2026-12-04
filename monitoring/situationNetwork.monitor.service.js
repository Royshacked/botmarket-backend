// The situation network's loop (services/situation/watch.js; docs/design/situation-network-plan.md step 9): every 10 minutes
// (hourly until 2026-11-24: the watch looks once a day from 22:00 UTC, and prod and dev should both look near the
// slot's start; a tick with nothing due is a few small reads),
// and once at boot, one tick decides what is due — the first build, the monthly rebuild, the weekly update, or the
// daily news watch that may call an event update. SITUATION_NETWORK=true turns it on (opt-in until the forward
// test starts); off, a tick does nothing.

// The company layer (services/situation/companyWatch.js: the weekly look, flags and triage) runs on its OWN loop at the
// same interval, so a slow piece of the look never holds the network's tick up. SITUATION_COMPANY=true turns it on.

import { createPollLoop } from './pollLoop.js'
import { tick } from '../services/situation/watch.js'
import { companyTick, readerFeedTick } from '../services/situation/companyWatch.js'
import { prometheusTick } from '../services/prometheus/layer.js'
import { dailySync } from '../services/coverageSync.service.js'

const LOG = '[situationNetwork]'
export const CHECK_INTERVAL_MS = 10 * 60 * 1000

const _loop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => tick(), eager: true, log: LOG, name: 'situation network' })
const _companyLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => companyTick(), eager: false, log: LOG, name: 'situation company layer' })
// A READER (SITUATION_SOURCE_DB: prod reading dev's network, 2026-11-29) runs neither loop above; this one brings the
// network's names to its own research queue (companyWatch.readerFeedTick). Off on a process that runs the network.
const _readerLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => readerFeedTick(), eager: false, log: LOG, name: 'situation reader feed' })
// ...and keeps the two COVERAGE books aligned once a day (coverageSync.dailySync, 2026-11-29). Off on a process that runs the network.
// PROMETHEUS AS THE COMPANY LAYER (PROMETHEUS_LAYER; prometheus-company-layer.md §9.6): his queued runs, then his day's
// revision pass. Off (does nothing) while the flag is unset, or on a reader.
const _prometheusLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => prometheusTick(), eager: false, log: LOG, name: 'prometheus company layer' })
const _syncLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => dailySync(), eager: false, log: LOG, name: 'coverage sync' })

export const situationNetworkMonitorService = {
    start: () => { _loop.start(); _companyLoop.start(); _readerLoop.start(); _syncLoop.start(); _prometheusLoop.start() },
    stop: async () => { await Promise.all([_loop.stop(), _companyLoop.stop(), _readerLoop.stop(), _syncLoop.stop(), _prometheusLoop.stop()]) },
}
