// THE USERS' QUESTIONS TO THE FORECAST — who asked what, and the weekly cap (docs/design/forecast-questions.md §5; Roy,
// 2026-11-29: "one question per week. Roy and Marce — no limit").
//
// A BUILT question counts: one a week per user, the week from Monday 00:00 UTC. A question the house already tracks (the
// check's `same` / `close` / company read / refused) is answered and never counts. The allow-list that already names Roy
// and Marce (SITUATION_USERS) has no limit. The record lives on THIS process's database (`forecast_questions`), never the
// network's: on prod, prod's.
import { getDb } from '../providers/mongodb.provider.js'
import { config } from './config.js'
import { randomUUID } from 'node:crypto'

export const COLLECTION = 'forecast_questions'
/** Built questions a user may ask a week. */
export const PER_WEEK = 1
export const STATUSES = Object.freeze(['building', 'ready', 'saved', 'declined', 'failed', 'dropped'])
/** The statuses that spent the week's question: a build that ran (a failed one did not). */
const SPENT = ['building', 'ready', 'saved', 'declined', 'dropped']

/** The Monday 00:00 UTC that starts `now`'s week. Pure. */
export function weekStart(now = new Date()) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
    return d
}

const _deps = { db: () => getDb(), now: () => new Date(), unlimited: () => config.situationUsers }
export function _setDeps(d) { Object.assign(_deps, d) }

/** Has the user no weekly limit (the allow-list)? */
export const unlimited = (userId, deps = _deps) => (deps.unlimited() ?? []).map(String).includes(String(userId))

/**
 * May the user build a question now? → `{ ok: true, unlimited? }` or `{ ok: false, reason: 'week_used', next: ISO }` (when
 * the next one opens). Never throws: a failed read lets the question through (the cap is a courtesy, not a lock).
 */
export async function canAsk(userId, deps = _deps) {
    if (unlimited(userId, deps)) return { ok: true, unlimited: true }
    try {
        const start = weekStart(deps.now())
        const n = await (await deps.db()).collection(COLLECTION).countDocuments({ userId: String(userId), status: { $in: SPENT }, created_at: { $gte: start.toISOString() } })
        if (n < PER_WEEK) return { ok: true }
        return { ok: false, reason: 'week_used', next: new Date(start.getTime() + 7 * 86_400_000).toISOString() }
    } catch {
        return { ok: true }
    }
}

/** Record a question the moment its build starts → the record's id. */
export async function recordQuestion({ userId, sessionId = null, question, by = null, verdict, near = null, company = null }, deps = _deps) {
    const doc = { id: `fq_${randomUUID().slice(0, 8)}`, userId: String(userId), sessionId: sessionId ? String(sessionId) : null, question: String(question).slice(0, 400),
        by, verdict, near, company, status: 'building', created_at: deps.now().toISOString(), updated_at: deps.now().toISOString() }
    await (await deps.db()).collection(COLLECTION).insertOne(doc)
    return doc.id
}

/** A question's record moved on: its status, and what it became (`{ node_id, run_id }` or `{ part }`), its cost. */
export async function markQuestion(id, set, deps = _deps) {
    if (!id) return
    const status = STATUSES.includes(set?.status) ? set.status : undefined
    await (await deps.db()).collection(COLLECTION).updateOne({ id }, { $set: { ...set, ...(status ? { status } : {}), updated_at: deps.now().toISOString() } })
}

/** The questions users built, newest first (the Forecast view's "Asked by users" strip; Roy's review). */
export async function listQuestions({ status = ['saved'], limit = 20 } = {}, deps = _deps) {
    return (await deps.db()).collection(COLLECTION).find({ status: { $in: status } }, { projection: { _id: 0 } }).sort({ created_at: -1 }).limit(limit).toArray()
}
