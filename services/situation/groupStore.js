// WHERE THE GROUPS' STATES AND QUESTIONS ARE KEPT (docs/design/network-architecture.md §2, §9 step 3; 2026-12-11).
//
//   situation_group_states     one document a group a week: the NOW (groupState.js), its four places, whether it was asked
//   situation_own_questions    one document a question: open until it is answered (nothing answers them yet: step 5)
//   situation_log              THE EVENT LOG, append only: what changed, when, why, and the models that did it
//
// They stand BESIDE the live network, which does not read them: the switch is step 7.

import { situationDb } from '../house/sourceDb.js'

export const GROUP_STATES = 'situation_group_states'
export const OWN_QUESTIONS = 'situation_own_questions'
export const EVENT_LOG = 'situation_log'

const _deps = { db: () => situationDb(), now: () => new Date().toISOString() }
export function _setDeps(d) { Object.assign(_deps, d) }

let _indexed = false
export function _resetIndexes() { _indexed = false }
async function open() {
    const db = await _deps.db()
    if (!_indexed) {
        await db.collection(GROUP_STATES).createIndex({ code: 1, as_of: -1 })
        await db.collection(OWN_QUESTIONS).createIndex({ entity: 1, status: 1 })
        await db.collection(EVENT_LOG).createIndex({ entity: 1, at: -1 })
        _indexed = true
    }
    return db
}

/** Each group's last state → `Map(code → document)`. */
export async function lastStates() {
    const rows = await (await _deps.db()).collection(GROUP_STATES).find({}, { projection: { _id: 0 } }).sort({ as_of: 1 }).toArray()
    return new Map(rows.map(r => [r.code, r]))
}

/** Every open question of the groups → `Map(code → [question])`, the oldest first. */
export async function openQuestions() {
    const rows = await (await _deps.db()).collection(OWN_QUESTIONS).find({ status: 'open' }, { projection: { _id: 0 } }).sort({ asked_on: 1 }).toArray()
    const by = new Map()
    for (const q of rows) by.set(q.entity, [...(by.get(q.entity) ?? []), q])
    return by
}

/**
 * Keep a group's state, and log it. `doc`: `{ code, name, kind, as_of, state, gaps, from_run, models, cost_usd }`. The same
 * day again replaces it. `asked: false` until saveAsked, so a run that died between the two asks and does not write again.
 */
export async function saveState(doc) {
    const db = await open()
    await db.collection(GROUP_STATES).replaceOne({ _id: `${doc.code}|${doc.as_of}` }, { ...doc, asked: false, places: [] }, { upsert: true })
    await db.collection(EVENT_LOG).insertOne({ at: _deps.now(), entity: doc.code, what: 'state', ref: `${doc.code}|${doc.as_of}`, why: 'the weekly state', models: doc.models })
}

/** Keep the odds of the groups' questions (`Map(question_id → { p, … })`, value.oddsOwn's), and log each. `first_odds` stays: the grade reads it. */
export async function saveOdds(odds, on) {
    if (!odds.size) return
    const db = await open(), at = _deps.now(), col = db.collection(OWN_QUESTIONS)
    for (const [id, o] of odds) {
        const q = await col.findOneAndUpdate({ _id: id }, [{ $set: { odds: { $literal: { ...o, on } }, first_odds: { $ifNull: ['$first_odds', { $literal: { ...o, on } }] } } }], { returnDocument: 'after' })
        if (q) await db.collection(EVENT_LOG).insertOne({ at, entity: q.entity, what: 'odds', ref: id, why: o.reasoning ?? null, p: o.p })
    }
}

/** Keep the questions a group's state led to, with its places on the state, and log each. */
export async function saveAsked({ code, as_of, questions, places, gaps = [], cost_usd = 0, models }) {
    const db = await open(), at = _deps.now()
    if (questions.length) {
        await db.collection(OWN_QUESTIONS).insertMany(questions.map(q => ({ _id: q.question_id, ...q, entity: code, status: 'open', asked_on: as_of })))
        await db.collection(EVENT_LOG).insertMany(questions.map(q => ({ at, entity: code, what: 'question', ref: q.question_id, why: q.why, models })))
    }
    await db.collection(GROUP_STATES).updateOne({ _id: `${code}|${as_of}` }, { $set: { asked: true, places }, $push: { gaps: { $each: gaps } }, $inc: { cost_usd } })
}
