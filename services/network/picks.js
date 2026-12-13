// A USER'S PICK (docs/design/mentor-house-setups.md flow B; Roy, 2026-12-13: "if user brings new name - the name will be
// added to company layer - then questions - the promotheus build trade - then questions - then Proteus build setup - then
// mentor turns it to something Talos can read"; "or user picks company is also a gate - house cover it as usual").
//
// A company a user wants to trade is opened past the company gate (policy.js) and covered by the house as usual: run now in
// the latest week the network ran (its parents' States are there), then queued for Prometheus — his trade, then Proteus's
// setup, then Mentor's build (the waiting build rides on Prometheus's queue row, mentorReads). The pick keeps the company
// open in the weekly runs for PICK_DAYS from its last pick; each new pick renews it.
//
// A pick also stays live while any user holds a setup on the house's plan for it (`house` on the setup, not closed) — the
// house keeps covering what a user trades (flow B, bug hunt 2026-12-13). PICKS_A_DAY a user: more are still made, and
// logged (Roy, 2026-12-07: no caps while developing — runaway guards that log).
//
// `network_picks`: { code, symbol, users: [id], first_at, at } — one a company. A company not in the network (no industry
// or theme — an ETF, a fund, a name under no basket) cannot be picked: the house has nowhere to put it.

import { getDb } from '../../providers/mongodb.provider.js'
import { situationDb, situationWriteDb, readsElsewhere } from '../house/sourceDb.js'
import { logger } from '../logger.service.js'
import { read } from './store.js'
import { companyCode } from './company.js'
import { ENTITIES } from '../entity/entityCollection.js'
import { TERMINAL } from '../entity/vocabulary.js'

const LOG = '[network.picks]'
export const PICKS = 'network_picks'
export const PICK_DAYS = 30
export const PICKS_A_DAY = 20

const _io = {
    // The picks are the house's (house/sourceDb.js): read from the source on a reader, and a user's pick written there.
    db: () => situationDb(), writeDb: () => situationWriteDb(), reader: () => readsElsewhere(),
    now: () => new Date(),
    entity: async (code) => (await read('entity', { code, active_until: null }))[0] ?? null,
    // Has the company been read in any week (a State) — then a question on it needs no run first.
    read: async (code) => (await read('state', { entity: code }, { projection: { week: 1 } })).length > 0,
    ask: async (symbol, question, ceiling) => { const l = await import('../prometheus/layer.js'); return ceiling ? l.askCompany(symbol, question) : l.askCompany(symbol, question, undefined, { ceiling: false }) },
    // The symbols of the user setups on a house plan still open (`entities`, kind setup — setup.fromHouse.js).
    held: async () => (await (await getDb()).collection(ENTITIES).distinct('asset', { kind: 'setup', 'house.setup_id': { $ne: null }, status: { $nin: TERMINAL } })),
    weeks: async () => [...new Set((await read('state', {})).map(s => s.week))].sort(),
    runWeek: (week, o) => import('./week.js').then(m => m.runWeek(week, o)),
    queue: (symbol, context, who) => import('../prometheus/layer.js').then(m => m.queueName(symbol, context, who)),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

/** The companies picked in the last PICK_DAYS, or held by a user's open setup on a house plan → Set(code). A read of the
 *  picks that fails throws; a failed read of the setups is logged and leaves the picks. */
export async function livePicks(now = _io.now()) {
    const since = new Date(now.getTime() - PICK_DAYS * 86_400_000).toISOString()
    const out = new Set((await (await _io.db()).collection(PICKS).find({ at: { $gte: since } }, { projection: { _id: 0, code: 1 } }).toArray()).map(p => p.code))
    for (const sym of await Promise.resolve(_io.held()).catch(err => { logger.warn(LOG, 'the held setups not read', err.message); return [] })) out.add(companyCode(sym))
    return out
}

/**
 * A user picks a company → `{ ok, code, status: 'running' }` or `{ ok: false, reason }`. The pick is kept, then, in the
 * background: the company's week run (an entity done this week is not run again) and its place in Prometheus's queue
 * (first in line; `sessionId` — a Mentor build waiting on it). A failure of the background work is logged.
 */
export async function pickCompany({ symbol, user_id = null, sessionId = null, horizon = null, wait = false }) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    if (!sym) return { ok: false, reason: 'a name' }
    const code = companyCode(sym)
    const ent = await _io.entity(code)
    if (!ent) return { ok: false, reason: `${sym} is not in the house's network (no industry or theme to put it under)` }
    const at = _io.now().toISOString()
    const coll = (await _io.writeDb()).collection(PICKS)
    if (user_id) {
        const today = await coll.countDocuments({ users: user_id, at: { $gte: at.slice(0, 10) } }).catch(() => 0)
        if (today >= PICKS_A_DAY) logger.warn(LOG, 'many picks by one user today (made anyway)', { user_id, today: today + 1 })
    }
    await coll.updateOne({ code }, { $set: { code, symbol: sym, at }, $setOnInsert: { first_at: at }, $addToSet: { users: user_id ?? 'unknown' } }, { upsert: true })
    const week = (await _io.weeks()).at(-1)
    if (!week) return { ok: false, reason: 'the network has not run a week yet' }
    // A READER (prod on dev's network) runs no network: the pick is kept on the source and the source's next weekly run
    // covers the company (livePicks holds it open at the gate).
    if (_io.reader()) {
        logger.info(LOG, 'a pick kept on the source (a reader runs no network)', { code })
        return wait ? { ok: false, reason: 'the house reads it in its next weekly run' } : { ok: true, code, week, status: 'kept' }
    }
    // `wait`: the caller runs Prometheus itself once the company is read (the analysis department — analysis.service.js).
    // A run the week refuses (its whole run is going, or a frozen week is closed — week.refusePart) leaves the pick kept: the
    // week's run covers the company.
    if (wait) {
        try {
            const r = await _io.runWeek(week, { codes: [code] })
            logger.info(LOG, 'a picked company run', { code, week, cost_usd: Number(r?.cost_usd ?? 0).toFixed(3) })
            return { ok: true, code, week, status: 'read' }
        } catch (err) {
            if (!err.code?.startsWith?.('week_')) throw err
            logger.info(LOG, 'a pick kept: the week does not take a run now', { code, why: err.message })
            return { ok: true, code, week, status: 'kept', why: err.message }
        }
    }
    Promise.resolve().then(async () => {
        const r = await _io.runWeek(week, { codes: [code] })
        logger.info(LOG, 'a picked company run', { code, week, cost_usd: Number(r?.cost_usd ?? 0).toFixed(3) })
        const q = await _io.queue(sym, `A user picked ${sym} to trade; the network covers it from the week of ${week}.`, { sessionId, userId: user_id, horizon })
        if (!q?.ok) logger.warn(LOG, 'a picked company not queued for Prometheus', { code, reason: q?.reason })
    }).catch(err => logger.warn(LOG, 'a picked company not run', { code, error: err.message }))
    return { ok: true, code, week, status: 'running' }
}

/**
 * A company read into the network, then worked up by Prometheus — the one path the analysis department and the Forecast mode
 * share → askCompany's answer, or `{ ok: false, reason: 'not_in_network', detail }` when the network cannot hold it.
 * `ceiling` false: the analysis department's (no daily ceiling).
 */
export async function readThenAsk({ symbol, question = null, userId = null, ceiling = true }) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    // Only a company the network can hold; one it has already read (a State) needs no run first — Prometheus answers from
    // it (and a fresh trade of his within the week is answered as it is). A reader runs no network: it asks at once.
    // (Code review 2026-12-13: every question re-ran the week first, and a reader told the user the company had no home.)
    if (!sym || !(await _io.entity(companyCode(sym)))) return { ok: false, reason: 'not_in_network', detail: sym ? `${sym} is not in the house's network (no industry or theme to put it under)` : 'a name' }
    if (!_io.reader() && !(await _io.read(companyCode(sym)))) {
        const picked = await pickCompany({ symbol: sym, user_id: userId ? String(userId) : null, wait: true })
        if (!picked?.ok) return { ok: false, reason: 'not_in_network', detail: picked?.reason ?? null }
    }
    return _io.ask(sym, question, ceiling)
}
