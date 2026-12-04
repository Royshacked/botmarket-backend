// THE COMPANY LAYER ON THE SCHEDULE (situation-network-layers.md §8.5; Roy, 2026-11-27): its own tick beside the
// network's (monitoring/situationNetwork.monitor.service.js, its own loop so a slow piece never holds the watch up).
// Each week, from Monday COMPANY_START_HOUR_UTC (after the engine's Sunday refresh of its daily bars):
//   1. the cheap LOOK, one piece a tick (companyLook.lookPiece), until every company is fresh this week;
//   2. the FLAGS once the look is done (companyFlags.flagWeek);
//   3. the TRIAGE once the flags are in (companyTriage.triageWeek), inside the builds' weekly ceiling (its cost counts there);
//   4. the COMPANY PARTS once the triage is in (companyParts.runParts: the EPS questions answered by code, the weekly of
//      the open parts, their follow-ups, closing, the new parts, the scores), inside what is left of the builds' weekly
//      ceiling;
//   5. the FEED once the parts are scored (feed.runFeed: the network's names to Prometheus; forecast-view.md §4);
//   6. after that, once a day, a piece for the companies whose look had a gap (they are looked at again the next day),
//      and the feed's pick-up (feed.resumeFeed: names a busy or dead research run left waiting).
// SITUATION_COMPANY=true turns it on (with the network); unset it does nothing — prod until Roy says.

import { situationDb, readsElsewhere } from './sourceDb.js'
import { getDb } from '../../providers/mongodb.provider.js'
import { config } from '../config.js'
import { logger } from '../logger.service.js'
import { lookPiece, weekStart } from './companyLook.js'
import { flagWeek, readFlags } from './companyFlags.js'
import { triageWeek } from './companyTriage.js'
import { runParts } from './companyParts.js'
import { runFeed, resumeFeed } from './feed.js'
import { WATCH, spentThisWeek } from './watch.js'
import { layerOn, queueFeed } from '../prometheus/layer.js'

const LOG = '[situation.companyWatch]'
export const COMPANY_START_HOUR_UTC = 6
/** The watch record's company slot. */
export const COMPANY_STATE_ID = 'company'

export const companyOn = () => /^(1|true|yes|on)$/i.test(String(process.env.SITUATION_COMPANY ?? '').trim())

const _io = {
    now: () => new Date(), on: () => config.situationNetwork && companyOn() && !readsElsewhere(),
    db: () => situationDb(),
    look: (o) => lookPiece(o), flag: (o) => flagWeek(o), flags: (week) => readFlags(week), triage: (o) => triageWeek(o),
    parts: (o) => runParts(o),
    // PROMETHEUS_LAYER on (prometheus-company-layer.md §9.6): the week's names go to HIS queue (layer.queueFeed), win and
    // lose, and nothing to the research queue; the daily pick-up is his tick's (layer.prometheusTick).
    feed: () => (layerOn() ? queueFeed() : runFeed()), resumeFeed: () => (layerOn() ? Promise.resolve({ outcome: 'prometheus' }) : resumeFeed()),
    layer: () => layerOn(),
    spent: (db, now) => spentThisWeek(db, now, 'builds'),
    buildBudget: () => { const v = Number(process.env.SITUATION_BUILD_WEEKLY_USD); return v > 0 ? v : Infinity },
    // The reader's own record (readerFeedTick) — on THIS database, never the source's.
    reader: () => readsElsewhere(), ownDb: () => getDb(),
}
export function _setIO(io) { Object.assign(_io, io) }

const day = (d) => d.toISOString().slice(0, 10)

/**
 * What the company layer does this tick → 'wait' | 'look' | 'flag' | 'triage' | 'parts' | 'feed' | 'retry' | 'nothing'.
 * `state` the watch record's company slot (`{ week, look_done, parts_done, feed_done, retry_day }`), `flags` this week's
 * flags. Pure.
 */
export function companyDue(now, state, flags) {
    const today = day(now), week = weekStart(today)
    if (today === week && now.getUTCHours() < COMPANY_START_HOUR_UTC) return 'wait'
    const mine = state?.week === week ? state : { week }
    if (!mine.look_done) return 'look'
    if (!flags) return 'flag'
    if (!flags.triage) return 'triage'
    if (!mine.parts_done) return 'parts'
    if (!mine.feed_done) return 'feed'
    if (mine.retry_day !== today) return 'retry'
    return 'nothing'
}

/** One company tick. Never throws. → what it did. */
export async function companyTick() {
    if (!_io.on()) return { off: true }
    const now = _io.now(), today = day(now), week = weekStart(today)
    try {
        const db = await _io.db(), coll = db.collection(WATCH)
        const rec = await coll.findOne({ _id: COMPANY_STATE_ID })
        const state = rec?.week === week ? rec : { week }
        const flags = await _io.flags(week)
        const save = (set) => coll.updateOne({ _id: COMPANY_STATE_ID }, { $set: { week, ...set } }, { upsert: true })
        const due = companyDue(now, state, flags)
        if (due === 'wait' || due === 'nothing') return { did: due }
        if (due === 'look') {
            const r = await _io.look({ asOf: today })
            await save({ look_done: r.left === 0, looked_at: now.toISOString(), retry_day: today })
            return { did: 'look', ...r }
        }
        if (due === 'flag') {
            const r = await _io.flag({ asOf: today })
            if (!r.ok) { await save({ look_done: false }); return { did: 'flag', waiting: r.waiting } }
            return { did: 'flag', from_below: r.from_below.length, big: r.big.length, surprising: r.surprising.length }
        }
        if (due === 'triage') {
            const cap = _io.buildBudget()
            if (Number.isFinite(cap) && (await _io.spent(db, now)) >= cap) return { did: 'triage', waiting: `the weekly ceiling for builds ($${cap}) is spent` }
            const r = await _io.triage({ week })
            return { did: 'triage', ok: r.ok, ...(r.ok ? { read: r.read, passed: r.passed, cost_usd: r.cost_usd } : { reason: r.reason }) }
        }
        if (due === 'parts') {
            const cap = _io.buildBudget()
            const left = Number.isFinite(cap) ? cap - (await _io.spent(db, now)) : Infinity
            if (left <= 0) return { did: 'parts', waiting: `the weekly ceiling for builds ($${cap}) is spent` }
            const r = await _io.parts({ asOf: today, budget: left })
            // Done for the week when it ran (a part that failed is tried again next week); no head or no flags: next tick.
            if (r.ok) await save({ parts_done: true, parts_at: now.toISOString(), parts_cost_usd: r.cost_usd ?? 0 })
            return { did: 'parts', ok: r.ok, ...(r.ok ? { reviewed: r.reviewed.length, closed: r.closed.length, gone: r.gone.length, opened: r.opened.length, failed: r.failed.length, cost_usd: r.cost_usd } : { reason: r.reason }) }
        }
        if (due === 'feed') {
            const r = await _io.feed()
            // Done for the week when it ran; no run to read: the next tick.
            if (r.ok) await save({ feed_done: true, feed_at: now.toISOString(), feed_queued: r.queued.length })
            return { did: 'feed', ok: r.ok, ...(r.ok ? { queued: r.queued.length, skipped_full: r.skipped_full ?? 0, research: r.research?.outcome ?? null } : { reason: r.reason }) }
        }
        // 'retry': the companies whose look had a gap, and the feed's pick-up, once a day.
        const r = await _io.look({ asOf: today })
        const picked = await _io.resumeFeed()
        await save({ retry_day: today })
        return { did: 'retry', looked: r.looked, feed_pickup: picked?.outcome ?? null }
    } catch (err) {
        logger.warn(LOG, 'company tick failed', { error: err.message })
        return { did: 'error', reason: err.message }
    }
}


/** The reader's record of the feed, on its own database (not `situation_*`: those are the source's). */
export const READER_FEED = 'network_feed'

/**
 * A READER's feed (SITUATION_SOURCE_DB set — prod reading dev's network; Roy, 2026-11-29): the network runs on the source,
 * but its names must reach THIS database's research queue so Prometheus covers them here. Once the source's company slot
 * says its week's feed ran, the reader runs the same feed on the same parts and calls (once per week); otherwise, once a
 * day after COMPANY_START_HOUR_UTC, the pick-up. Off (does nothing) on a process that runs the network itself. Never throws.
 */
export async function readerFeedTick() {
    // With Prometheus as the company layer his trades are the network's (situation_trades, the source's): a reader has no
    // research queue of its own to feed.
    if (!_io.reader() || _io.layer()) return { off: true }
    const now = _io.now(), today = day(now)
    try {
        const src = await (await _io.db()).collection(WATCH).findOne({ _id: COMPANY_STATE_ID })
        const coll = (await _io.ownDb()).collection(READER_FEED)
        const mine = await coll.findOne({ _id: 'reader' }) ?? {}
        const save = (set) => coll.updateOne({ _id: 'reader' }, { $set: set }, { upsert: true })
        if (src?.feed_done && src.week && src.week !== mine.week) {
            const r = await _io.feed()
            if (r.ok) await save({ week: src.week, fed_at: now.toISOString(), queued: r.queued.length })
            return { did: 'feed', week: src.week, ok: r.ok, ...(r.ok ? { queued: r.queued.length } : { reason: r.reason }) }
        }
        if (now.getUTCHours() >= COMPANY_START_HOUR_UTC && mine.retry_day !== today) {
            const picked = await _io.resumeFeed()
            await save({ retry_day: today })
            return { did: 'retry', feed_pickup: picked?.outcome ?? null }
        }
        return { did: 'nothing' }
    } catch (err) {
        logger.warn(LOG, 'reader feed tick failed', { error: err.message })
        return { did: 'error', reason: err.message }
    }
}
