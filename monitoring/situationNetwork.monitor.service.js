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
import { companyTick } from '../services/situation/companyWatch.js'
import { prometheusTick } from '../services/prometheus/layer.js'
import { proteusTick } from '../services/proteus/layer.js'
import { todayTick } from '../services/today/layer.js'
import { deliverTick } from '../services/today/deliver.js'
import { groupStoryTick } from '../services/situation/groupStory.js'

const LOG = '[situationNetwork]'
export const CHECK_INTERVAL_MS = 10 * 60 * 1000

const _loop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => tick(), eager: true, log: LOG, name: 'situation network' })
const _companyLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => companyTick(), eager: false, log: LOG, name: 'situation company layer' })
// THE HOUSE ANALYST, THE COMPANY LAYER (prometheus-company-layer.md §9.6, §11): his queued runs, then his day's revision
// pass. A READER (prod on dev's network) runs nothing of his: it hands the trader's waiting reads on as his trades land.
const _prometheusLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => prometheusTick(), eager: false, log: LOG, name: 'prometheus company layer' })
// THE SETUP ANALYST (proteus-setup-layer.md §7 step 5): his wakes and runs, on the same gate as the company layer's.
const _proteusLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => proteusTick(), eager: false, log: LOG, name: 'proteus setup layer' })
// TODAY'S LIST (today-list.md §2): once a trading day from 10:00 UTC, after the setup layer settles; the same gate.
const _todayLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => todayTick(), eager: false, log: LOG, name: 'today list' })
// Its delivery runs on EVERY instance (prod reads dev's list; each instance's users are its own): one card a user a day.
const _todayDeliverLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => deliverTick(), eager: true, log: LOG, name: 'today delivery' })
// THE GROUPS' STORIES (groupStory.js, Roy 2026-12-08): written once a weekly / build run is in; on the network's gate.
const _groupStoryLoop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => groupStoryTick(), eager: false, log: LOG, name: 'group stories' })
// The coverage sync loop (coverageSync.dailySync, 2026-11-29) stopped 2026-12-05 with the old coverage (§11).

export const situationNetworkMonitorService = {
    start: () => { _loop.start(); _companyLoop.start(); _prometheusLoop.start(); _proteusLoop.start(); _todayLoop.start(); _todayDeliverLoop.start(); _groupStoryLoop.start() },
    stop: async () => { await Promise.all([_loop.stop(), _companyLoop.stop(), _prometheusLoop.stop(), _proteusLoop.stop(), _todayLoop.stop(), _todayDeliverLoop.stop(), _groupStoryLoop.stop()]) },
}
