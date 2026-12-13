// THE NEW NETWORK'S WEEKLY JOB (network-architecture.md §13; Roy 2026-12-13 "go" on wiring it in). Every Friday after the US
// close the week runs once, whole (week.js runWeek: every layer top first, the gate, the final score, the freeze, the
// control and grading). The week is named by its Friday. A run is logged in `network_runs` ({ week, started_at,
// finished_at, cost_usd, tries, error }); a failed run is tried again at the next tick, up to MAX_TRIES (the steps are
// idempotent: what is already written this week is not paid for again). A missed Friday (the backend was down) runs when
// the backend is back, until the next Friday.
//
// NETWORK_WEEKLY=true turns it on (opt-in, like the old network's SITUATION_NETWORK); a reader (prod on dev's network,
// house/sourceDb.js) never runs it.

import { randomUUID } from 'node:crypto'
import { situationDb } from '../house/sourceDb.js'
import { logger } from '../logger.service.js'

const LOG = '[network:schedule]'
export const RUNS = 'network_runs'
/** Friday, after the US close (21:00 UTC in winter, 20:00 in summer) and its settle. */
export const RUN_DAY = 5, RUN_HOUR_UTC = 22, RUN_MINUTE_UTC = 30
export const MAX_TRIES = 3
/** A run that started longer ago than this and never finished was cut off (a restart): it may be tried again. */
export const STALE_MS = 12 * 3600_000
/** This process. A run another process started and never finished was cut off by a restart (code review 2026-12-13). */
export const BOOT = randomUUID()

const _io = {
    db: () => situationDb(),
    on: async () => (await import('../config.js')).config.networkWeekly && !(await import('../house/sourceDb.js')).readsElsewhere(),
    runWeek: async (week) => (await import('./week.js')).runWeek(week),
    now: () => new Date(),
    // Roy's card when a week gives up (the one transport: notifyCard.postCard).
    tellRoy: async (content, payload) => {
        const [{ postCard }, { houseLedgerUserId }] = await Promise.all([import('../notifyCard.js'), import('../../api/user/user.model.js')])
        const userId = await houseLedgerUserId()
        return userId ? postCard({ userId, botId: 'axl', type: 'network_week', content, payload }, { tag: 'The network\'s week', log: LOG }) : null
    },
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

/** The Friday a moment belongs to (that day or the last one before it), and when its run is due → `{ week, dueAt }`. Pure. */
export function weekOf(now) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - RUN_DAY + 7) % 7))
    const week = d.toISOString().slice(0, 10)
    const dueAt = new Date(Date.parse(`${week}T00:00:00Z`) + (RUN_HOUR_UTC * 60 + RUN_MINUTE_UTC) * 60_000)
    // Friday before the close belongs to the week before.
    if (now < dueAt) return weekOf(new Date(Date.parse(`${week}T00:00:00Z`) - 86_400_000))
    return { week, dueAt }
}

/**
 * Whether the week's run should start now, from its log row → 'run' | 'done' | 'running' | 'gave_up'. A run started by
 * another process (`boot`) and never finished was cut off by a restart. Pure.
 */
export function decide(row, now, boot = BOOT) {
    if (!row) return 'run'
    if (row.finished_at) return 'done'
    if ((row.tries ?? 0) >= MAX_TRIES) return 'gave_up'
    const mine = !row.boot || row.boot === boot
    if (row.started_at && !row.error && mine && now - Date.parse(row.started_at) < STALE_MS) return 'running'
    return 'run'
}

let _busy = false

/** One tick of the loop. Never throws. → what it did, for the log and tests. */
export async function networkTick() {
    try {
        if (!(await _io.on())) return { off: true }
        if (_busy) return { busy: true }
        const now = _io.now(), { week } = weekOf(now)
        const coll = (await _io.db()).collection(RUNS)
        const row = await coll.findOne({ week })
        const what = decide(row, now)
        if (what === 'gave_up' && !row.told_at) {
            await Promise.resolve(_io.tellRoy(`The network's week of ${week} gave up after ${MAX_TRIES} tries: ${row.error ?? 'cut off'}. Its record is not complete — run it by hand (node scripts/network-week.mjs --week ${week} --apply).`, { kind: 'network_week', week, error: row.error ?? null }))
                .catch(err => logger.warn(LOG, 'the gave-up card failed', { error: err.message }))
            await coll.updateOne({ week }, { $set: { told_at: now.toISOString() } }).catch(() => {})
        }
        if (what !== 'run') return { week, [what]: true }
        _busy = true
        const started_at = now.toISOString(), tries = (row?.tries ?? 0) + 1
        await coll.updateOne({ week }, { $set: { week, started_at, tries, error: null, boot: BOOT } }, { upsert: true })
        logger.info(LOG, 'the week starts', { week, tries })
        try {
            const out = await _io.runWeek(week)
            const cost_usd = Number(out?.cost_usd ?? 0)
            await coll.updateOne({ week }, { $set: { finished_at: _io.now().toISOString(), cost_usd, closed: out?.closed?.length ?? 0 } })
            logger.info(LOG, 'the week is done', { week, cost_usd: cost_usd.toFixed(2) })
            return { week, ran: true, cost_usd }
        } catch (err) {
            await coll.updateOne({ week }, { $set: { error: String(err.message).slice(0, 500) } }).catch(() => {})
            logger.error(LOG, 'the week failed', { week, tries, error: err.message })
            return { week, failed: true }
        } finally { _busy = false }
    } catch (err) {
        logger.warn(LOG, 'the tick failed', { error: err.message })
        return { error: err.message }
    }
}
