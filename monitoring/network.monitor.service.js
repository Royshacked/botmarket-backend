// THE NEW NETWORK'S LOOP (services/network/schedule.js): every 10 minutes one tick decides whether the week's run is due
// (Friday after the US close) and runs it. NETWORK_WEEKLY=true turns it on; off, a tick does nothing.

import { createPollLoop } from './pollLoop.js'
import { networkTick } from '../services/network/schedule.js'

const LOG = '[network]'
export const CHECK_INTERVAL_MS = 10 * 60 * 1000

const _loop = createPollLoop({ intervalMs: CHECK_INTERVAL_MS, tick: () => networkTick(), eager: false, log: LOG, name: 'network weekly' })

export const networkMonitorService = {
    start: () => _loop.start(),
    stop: () => _loop.stop(),
}
