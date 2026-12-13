// THE COMPANY LAYER ON THE SCHEDULE (situation-network-layers.md §8.5; Roy, 2026-11-27): its own tick beside the
// network's (monitoring/situationNetwork.monitor.service.js, its own loop so a slow piece never holds the watch up).
// Each week, from Monday COMPANY_START_HOUR_UTC (after the engine's Sunday refresh of its daily bars):
//   1. the cheap LOOK, one piece a tick (companyLook.lookPiece), until every company is fresh this week;
//   2. the FLAGS once the look is done (companyFlags.flagWeek);
//   3. the TRIAGE once the flags are in (companyTriage.triageWeek), inside the builds' weekly ceiling (its cost counts there);
//   4. the COMPANY PARTS once the triage is in (companyParts.runParts: the EPS questions answered by code, the weekly of
//      the open parts, their follow-ups, closing, the new parts, the scores), inside what is left of the builds' weekly
//      ceiling;
//   5. (the FEED — feed.runFeed, the network's names to the old research queue — deleted 2026-12-05, §11; the names reach
//      Prometheus through his own queue);
//   6. after that, once a day, a piece for the companies whose look had a gap (they are looked at again the next day),
//      (the feed's pick-up, feed.resumeFeed, went with it);
//   7. THE DAILY SCORE (companyParts.scoreDaily — code only, Roy 2026-12-08), once a day BEFORE the rest: every open part on
//      today's network read, so each company's odds move day by day (not on the day the weekly parts scored). With it, how
//      much every entity moves with the ones above it (moves.measureMoves — code only): a theme made live is in by the next day.
// SITUATION_COMPANY=true turns it on (with the network); unset it does nothing — prod until Roy says.

import { situationDb, readsElsewhere } from '../house/sourceDb.js'
import { config } from '../config.js'
import { logger } from '../logger.service.js'
import { lookPiece, weekStart } from '../house/companyLook.js'
import { flagWeek, readFlags } from './companyFlags.js'
import { triageWeek } from './companyTriage.js'
import { runParts, scoreDaily } from './companyParts.js'
import { measureMoves } from './moves.js'
import { WATCH, spentThisWeek } from './watch.js'
import { queueFeed } from '../prometheus/layer.js'

const LOG = '[situation.companyWatch]'
export const COMPANY_START_HOUR_UTC = 6
/** The watch record's company slot. */
export const COMPANY_STATE_ID = 'company'
/** The week's marks on the record — cleared when a new week starts (companyTick's save). */
export const WEEK_SLOT = Object.freeze(['look_done', 'looked_at', 'retry_day', 'parts_done', 'parts_at', 'parts_cost_usd', 'feed_done', 'feed_at', 'feed_queued'])

export const companyOn = () => /^(1|true|yes|on)$/i.test(String(process.env.SITUATION_COMPANY ?? '').trim())

const _io = {
    now: () => new Date(), on: () => config.situationNetwork && companyOn() && !readsElsewhere(),
    db: () => situationDb(),
    // The look runs on the house's loop when the house's layers are on (house/companyLook.lookTick): here it only waits for it
    // (limit 0 reads what is left), so the flags still follow a finished look.
    look: async (o) => lookPiece((await import('../network/policy.js')).layersOn() ? { ...o, limit: 0 } : o), flag: (o) => flagWeek(o), flags: (week) => readFlags(week), triage: (o) => triageWeek(o),
    parts: (o) => runParts(o), score: (o) => scoreDaily(o), moves: () => measureMoves(),
    // The week's names go to the house analyst's queue (layer.queueFeed; prometheus-company-layer.md §9.6, §11), win and
    // lose; the daily pick-up is his tick's (layer.prometheusTick).
    feed: () => queueFeed(), resumeFeed: () => Promise.resolve({ outcome: 'prometheus' }),
    spent: (db, now) => spentThisWeek(db, now, 'builds'),
    buildBudget: () => { const v = Number(process.env.SITUATION_BUILD_WEEKLY_USD); return v > 0 ? v : Infinity },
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
    // THE DAILY SCORE FIRST (code only, once a day): never behind the week's steps — a Monday's long look or a spent
    // build ceiling held it for days (CR 2026-12-08). Not again on a day the weekly parts already scored; a weekly run
    // later the same day writes over its rows.
    if (state?.scored_day !== today && String(mine.parts_at ?? '').slice(0, 10) !== today) return 'score'
    if (!mine.look_done) return 'look'
    if (!flags) return 'flag'
    if (!flags.triage) return 'triage'
    if (!mine.parts_done) return 'parts'
    if (!mine.feed_done) return 'feed'
    if (mine.retry_day !== today) return 'retry'
    return 'nothing'
}

/**
 * The record's marks that are THIS week's: a done mark whose time is before the week's start is last week's and dropped
 * (the record dev carried on 2026-12-08: week moved on, parts_done from Nov 28 kept — the parts skipped two weeks). Pure.
 */
export function thisWeeks(rec, week) {
    const before = (at) => Boolean(at) && String(at).slice(0, 10) < week
    const out = { ...rec }
    if (out.parts_done && before(out.parts_at)) delete out.parts_done
    if (out.feed_done && before(out.feed_at)) delete out.feed_done
    if (out.look_done && before(out.looked_at)) delete out.look_done
    return out
}

/** One company tick. Never throws. → what it did. */
export async function companyTick() {
    if (!_io.on()) return { off: true }
    const now = _io.now(), today = day(now), week = weekStart(today)
    try {
        const db = await _io.db(), coll = db.collection(WATCH)
        const rec = await coll.findOne({ _id: COMPANY_STATE_ID })
        const state = rec?.week === week ? thisWeeks(rec, week) : { week }
        const flags = await _io.flags(week)
        // A new week starts CLEAN: the first save of a week clears last week's marks. ($set alone kept them: the week's
        // look moved `week` on, and last week's parts_done / feed_done then read as this week's — the parts never ran
        // after 2026-11-28, found 2026-12-08.)
        const stale = rec && rec.week !== week ? WEEK_SLOT.filter(k => k in rec) : []
        const save = (set) => coll.updateOne({ _id: COMPANY_STATE_ID }, {
            $set: { week, ...set },
            ...(stale.filter(k => !(k in set)).length ? { $unset: Object.fromEntries(stale.filter(k => !(k in set)).map(k => [k, ''])) } : {}),
        }, { upsert: true })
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
            return { did: 'parts', ok: r.ok, ...(r.ok ? { reviewed: r.reviewed.length, closed: r.closed.length, gone: r.gone.length, failed: r.failed.length, cost_usd: r.cost_usd } : { reason: r.reason }) }
        }
        if (due === 'feed') {
            const r = await _io.feed()
            // Done for the week when it ran; no run to read: the next tick.
            if (r.ok) await save({ feed_done: true, feed_at: now.toISOString(), feed_queued: r.queued.length })
            return { did: 'feed', ok: r.ok, ...(r.ok ? { queued: r.queued.length, skipped_full: r.skipped_full ?? 0, research: r.research?.outcome ?? null } : { reason: r.reason }) }
        }
        if (due === 'score') {
            const r = await _io.score({ asOf: today })
            // Scored, or nothing to score on: today is done either way (a missing network read waits for tomorrow's).
            await save({ scored_day: today })
            await _io.moves()
            return { did: 'score', ok: r.ok, ...(r.ok ? { parts: r.parts, companies: r.companies } : { reason: r.reason }) }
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


