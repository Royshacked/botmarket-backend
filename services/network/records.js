// THE RECORDS (docs/design/network-architecture.md §3): six, the same for every kind. Each has an `id` that says which one
// it is, and a check; the store (store.js) refuses a record its check refuses, and writes an event for every change.
//
//   entity     what it is, who is above it and what is under it, what it reads
//   state      its NOW for one week (§4), and what it asked (§6), mapped (§7) and scored (§10) that week; the OUTLOOK is built by code and never stored
//   question   one of its open questions (§6)
//   odds       one question's odds for one week (§8)
//   influence  one answer → an entity's value, or another question's answer (§7); ended when a later mapping drops it
//   possibility  something big that MIGHT happen (an IPO, a deal, a ruling, a conflict), found by the finder (finder.js), and
//              the entities it would move: their asking turns it into questions (Roy, 2026-12-14)
//   event      append only: what changed, when, why, by which run and model

import { KINDS, kindOf } from './kinds.js'

export const DIRECTIONS = Object.freeze(['up', 'down', 'none'])
export const SIZES = Object.freeze(['none', 'small', 'medium', 'large'])
/** When an influence starts after its answer, and how long it lasts (the windows are §10's). */
export const STARTS = Object.freeze(['now', 'months', 'next_year'])
export const LASTS = Object.freeze(['weeks', 'quarters', 'years'])
export const QUESTION_STATUS = Object.freeze(['open', 'answered', 'dropped'])
export const TAGS = Object.freeze(['fact', 'reading'])
export const CHANGES = Object.freeze(['created', 'changed'])
/** The places an entity's asking accounts for: something that could make it win, and something that could make it lose. */
export const PLACES = Object.freeze(['win', 'lose'])
/** A possibility's date: SET (on a known day) or ASSESSED (no day: whether it happens by a day is its own question). */
export const POSSIBILITY_DATES = Object.freeze(['set', 'assessed'])
export const POSSIBILITY_STATUS = Object.freeze(['open', 'closed'])

/** A real calendar day, YYYY-MM-DD. The one check of a day for every step. */
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const isText = (s) => typeof s === 'string' && s.trim().length > 0
const isList = Array.isArray
const isProb = (x) => typeof x === 'number' && x >= 0 && x <= 1

/** The first rule a record breaks, as a sentence, or null. `rules`: [[holds, what it breaks]]. Pure. */
const firstBroken = (rules) => rules.find(([holds]) => !holds)?.[1] ?? null

/** An answer's path: which answer of which question. */
const isAnswerRef = (x) => isText(x?.question) && isText(x?.answer)

export const RECORDS = Object.freeze({
    entity: {
        id: (e) => e.code,
        check: (e) => firstBroken([
            [isText(e.code) && kindOf(e.code) === e.kind, 'its kind is not the one its code says'],
            [isText(e.name), 'it has no name'],
            [e.layer === KINDS[e.kind]?.layer, 'its layer is not its kind\'s'],
            [isList(e.parents) && isList(e.under), 'it has no parents or under list'],
            [isList(e.sources?.news) && isList(e.sources?.series), 'it has no sources'],
            [isDay(e.active_since) && (e.active_until === null || isDay(e.active_until)), 'its active dates are not days'],
        ]),
    },
    state: {
        id: (s) => `${s.entity}|${s.week}`,
        check: (s) => firstBroken([
            [isText(s.entity) && isDay(s.week), 'it has no entity or week'],
            [isList(s.now?.happening) && isList(s.now?.decides) && isList(s.now?.undecided), 'its NOW is not whole'],
            [s.now?.happening?.every(i => isText(i.text) && isDay(i.as_of) && i.as_of <= s.week && TAGS.includes(i.tag)), 'an item has no text, a day after the week, or no tag'],
            [isList(s.measured) && isList(s.parent_moves), 'it has no measured levels or parent moves'],
            [s.nothing_new_since === null || (isDay(s.nothing_new_since) && s.nothing_new_since < s.week), 'its "nothing new since" is not a day before the week'],
            [s.model === null || isText(s.model), 'its model is not named'],
            [s.asked == null || (isList(s.asked.places) && s.asked.places.length === PLACES.length && isList(s.asked.under) && isList(s.asked.gaps)), 'what it asked is not whole'],
            [s.mapped == null || (isList(s.mapped.gaps) && (s.mapped.questions == null || typeof s.mapped.questions === 'object')), 'what it mapped is not whole'],
            [s.scored == null || (isList(s.scored.months) && s.scored.months.every(m => isDay(m.by) && isList(m.win) && m.win.length === 3 && isList(m.lose) && m.lose.length === 3)), 'its score is not a timeline of months, each with its chances at three sizes'],
            // Near / far (2026-12-13): each window null (not clear) or its dates, chances at three sizes and call.
            [s.scored == null || ['near', 'far'].every(w => s.scored[w] == null || (isDay(s.scored[w].from) && isDay(s.scored[w].to) && isList(s.scored[w].win) && s.scored[w].win.length === 3 && isList(s.scored[w].lose) && s.scored[w].lose.length === 3)), 'its near / far is not whole'],
        ]),
    },
    question: {
        id: (q) => q.id,
        check: (q) => firstBroken([
            [isText(q.id) && isText(q.entity) && isText(q.text), 'it has no id, entity or text'],
            [isDay(q.by) && isDay(q.asked_week) && q.by > q.asked_week, 'its date is not a day after the week it was asked'],
            [isList(q.answers) && q.answers.length >= 2 && q.answers.length <= 4, 'it needs 2 to 4 answers'],
            [q.answers?.every(a => isText(a.key) && isText(a.label) && DIRECTIONS.includes(a.moves) && SIZES.includes(a.size) && (a.moves === 'none') === (a.size === 'none')), 'an answer is not whole'],
            // An open question's moving answers say when the effect starts and how long it lasts (2026-12-12; those asked before stay as they were).
            [q.status !== 'open' || q.answers?.every(a => a.moves === 'none' || (STARTS.includes(a.starts) && LASTS.includes(a.lasts))), 'a moving answer does not say when it starts and how long it lasts'],
            [new Set(q.answers?.map(a => a.key)).size === q.answers?.length, 'two answers have one key'],
            [q.answers?.find(a => a.key === q.as_today)?.moves === 'none', 'its "as today" answer is missing or moves'],
            [q.after === null || isAnswerRef(q.after), 'what it hangs under is not an answer'],
            [isText(q.event), 'it has no event'],
            [QUESTION_STATUS.includes(q.status), 'its status is unknown'],
            [q.status !== 'answered' || (isText(q.answered?.answer) && isDay(q.answered?.on)), 'answered with no answer or day'],
        ]),
    },
    odds: {
        id: (o) => `${o.question}|${o.week}`,
        check: (o) => firstBroken([
            [isText(o.question) && isDay(o.week), 'it has no question or week'],
            [Object.values(o.p ?? {}).length >= 2 && Object.values(o.p).every(isProb), 'its chances are not 2 or more between 0 and 1'],
            [Math.abs(Object.values(o.p ?? {}).reduce((s, x) => s + x, 0) - 1) < 0.01, 'its chances do not add up to 1'],
            [isText(o.base_rate), 'it has no base rate'],
        ]),
    },
    influence: {
        id: (i) => i.id,
        check: (i) => firstBroken([
            [isText(i.id) && isAnswerRef(i.from), 'it has no id or answer it comes from'],
            [isText(i.to?.entity) !== isAnswerRef(i.to), 'it goes to neither an entity nor an answer, or to both'],
            [!i.to?.entity || (['up', 'down'].includes(i.direction) && SIZES.includes(i.size) && i.size !== 'none'), 'its direction or size is not whole'],
            [!i.to?.entity || (STARTS.includes(i.starts) && LASTS.includes(i.lasts)), 'its timing is not whole'],
            [!isAnswerRef(i.to) || (typeof i.shift === 'number' && i.shift >= -1 && i.shift <= 1 && i.shift !== 0), 'its shift on the answer is not between -1 and 1'],
            [isText(i.event) && isText(i.why) && isDay(i.week), 'it has no event, why or week'],
            [i.ended == null || (isDay(i.ended) && i.ended >= i.week), 'its end is not a day on or after its week'],
        ]),
    },
    possibility: {
        id: (p) => p.id,
        check: (p) => firstBroken([
            [isText(p.id) && isText(p.name) && isText(p.what), 'it has no id, name or what might happen'],
            [POSSIBILITY_DATES.includes(p.date) && (p.date === 'set' ? isDay(p.on) : p.on === null), 'its date is not set on a day or assessed with none'],
            [isList(p.touches) && p.touches.length > 0 && p.touches.every(t => isText(t.entity) && isText(t.why)), 'it moves no entity'],
            [isList(p.evidence) && p.evidence.every(e => isDay(e.date) && isText(e.url) && isText(e.text)), 'its evidence is not dated items with links'],
            [isDay(p.found_week) && POSSIBILITY_STATUS.includes(p.status), 'it has no week found or status'],
            [p.status === 'open' || (isDay(p.closed?.week) && isText(p.closed?.why)), 'it is closed with no week or why'],
        ]),
    },
    event: {
        id: (e) => `${e.record}|${e.key}|${e.at}`,
        check: (e) => firstBroken([
            [Object.hasOwn(RECORDS, e.record) && e.record !== 'event' && isText(e.key), 'it names no record'],
            [CHANGES.includes(e.change) && isList(e.fields), 'its change is unknown'],
            [isText(e.at) && isText(e.why), 'it has no time or why'],
        ]),
    },
})
