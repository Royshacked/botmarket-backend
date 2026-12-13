// PART 8, GRADING AND THE FORWARD TEST (docs/design/network-architecture.md §11, §13). Through the house's ONE grading system
// (house/grades.js: Roy, "same system for all"), as writer `forecast`; its control as `forecast_control`.
//
//   THE FREEZE   from FORWARD_FROM ([Roy], 2026-12-13) a week's calls are written once and never again: no step runs a frozen
//                week with `redo`, and the score leaves a State already scored. Rules may still change; each call carries the
//                week it was made, so a change counts only from then (the design's §17 dates each change).
//   ODDS         each answered question → its rows: the odds it had the last week it was priced BEFORE its answer, and what
//                happened (the scorer: Brier against equal odds, calibration per 20-point bucket). Only odds made in a frozen
//                week count.
//   CALLS        each frozen week's call (a month of the timeline with a call), once its day has come → one row: its own price
//                line from the week to that day ([Roy] "plain for now": right when the price moved its way); the S&P beside,
//                never the verdict. An entity with no line (the economy, the world) has no call row.
//   THE CONTROL  control.js asks the same thing plainly, with no network; its calls are graded here the same way.

import { logger } from '../logger.service.js'
import { questionRows, callRow, putQuestionRows, putCallRows } from '../house/grades.js'
import { read } from './store.js'
import { readLines } from './moves.js'
import { dayAfter, FORWARD_FROM, frozen, refuseRedo } from './windows.js'

const LOG = '[network.grade]'
export const WRITER = 'forecast'
export const CONTROL = 'forecast_control'
/** The benchmark shown beside a call (its index entity). */
export const BESIDE = 'M_SPY'

export { FORWARD_FROM, frozen, refuseRedo }


const _io = { read: (...a) => read(...a), lines: () => readLines(), putQuestions: (r) => putQuestionRows(r), putCalls: (r) => putCallRows(r) }
export function _setIO(io) { Object.assign(_io, io) }

/** The line's level on a day: the last close on or before it → number or null. Pure. */
export function levelOn(line, day) {
    let at = null
    for (let i = 0; i < (line?.dates?.length ?? 0) && line.dates[i] <= day; i++) at = line.levels[i]
    return Number.isFinite(at) ? at : null
}

/** The line's return from one day to another, a fraction → number or null (no close on or before either day). Pure. */
export function returnOf(line, from, to) {
    const a = levelOn(line, from), b = levelOn(line, to)
    return a && b ? b / a - 1 : null
}

/**
 * Answered questions → their graded rows (questionRows). `odds`: every odds record. A question counts when the odds it had
 * the last week before its answer were made in a frozen week. Pure.
 */
export function oddsRows(questions, odds, byCode) {
    const rows = []
    for (const q of questions) {
        if (q.status !== 'answered' || !q.answered?.answer) continue
        const before = odds.filter(o => o.question === q.id && o.week < q.answered.on).sort((a, b) => b.week.localeCompare(a.week))[0]
        if (!before || !frozen(before.week)) continue
        const e = byCode.get(q.entity)
        rows.push(...questionRows({ key: q.id, writer: WRITER, layer: e?.kind ?? null, kind: q.asks ?? null, odds: before.p, option: q.answered.answer,
            on: q.answered.on, resolve_by: q.by, symbol: e?.facts?.symbol ?? null }))
    }
    return rows
}

/**
 * Frozen weeks' calls whose day has come → call rows. `calls(state)` → `[{ by, call }]` (the network's months, or the control's);
 * `lines`: Map(code → line); `today` the grading day. A call whose line has no close on its day yet waits. Pure.
 */
export function callRows(states, { writer, calls, lines, byCode, today }) {
    const rows = [], beside = lines.get(BESIDE)
    for (const st of states) {
        if (!frozen(st.week)) continue
        const line = lines.get(st.entity), e = byCode.get(st.entity)
        if (!line || !e) continue
        for (const { by, call, window = null } of calls(st)) {
            if (!call || by > today || levelOn(line, by) === null || line.dates[line.dates.length - 1] < by) continue
            const ret = returnOf(line, st.week, by)
            if (ret === null) continue
            const side = call.side === 'up' ? 'long' : 'short', vs = beside ? returnOf(beside, st.week, by) : null
            rows.push(callRow({ id: `${st.entity}|${st.week}|${by}`, writer, kind: e.kind, symbol: e.facts?.symbol ?? null, made_on: st.week, side,
                horizon: by, ends_on: by, ret, benchmark: Number.isFinite(vs) ? { name: 'SPY', ret: vs } : null,
                edge: side === 'long' ? ret : -ret, graded_on: today, detail: { entity: st.entity, size: call.size, ...(window ? { window } : {}) } }))
        }
    }
    return rows
}

/** The network's calls on a State → `[{ by, call, window }]`: its near and far calls, each graded at its window's end, on the
 *  move from the week it was made (Roy, 2026-12-13: near / far is what is shown, so it is what is graded). Pure. */
export const networkCalls = (st) => ['near', 'far'].map(w => st.scored?.[w]).map((x, i) => x?.call ? { by: x.to, call: x.call, window: i ? 'far' : 'near' } : null).filter(Boolean)
/** The control's calls on a State → `[{ by, call }]`. Pure. */
export const controlCalls = (st) => (st.control?.months ?? []).map(m => ({ by: m.by, call: m.call }))

/**
 * Grade what has come due → `{ questions, calls, control }` (rows new this time). Rows already stored are left as they are, so
 * a pass run again adds nothing. Never throws.
 */
export async function gradeDue() {
    try {
        const [questions, odds, states] = await Promise.all([_io.read('question', { status: 'answered' }), _io.read('odds', {}), _io.read('state', {})])
        const { byCode, lines, today } = await _io.lines()
        const q = await _io.putQuestions(oddsRows(questions, odds, byCode))
        const frozenStates = states.filter(s => frozen(s.week))
        const calls = await _io.putCalls(callRows(frozenStates, { writer: WRITER, calls: networkCalls, lines, byCode, today }))
        const control = await _io.putCalls(callRows(frozenStates, { writer: CONTROL, calls: controlCalls, lines, byCode, today }))
        logger.info(LOG, 'graded', { questions: q, calls, control, today })
        return { questions: q, calls, control, today }
    } catch (err) {
        logger.warn(LOG, 'not graded', { error: err.message })
        return { questions: 0, calls: 0, control: 0, error: err.message }
    }
}

/** The day after the week, the first day a call made in it can be graded on (for the docs and tests). */
export const firstGradable = (week) => dayAfter(week, 1)
