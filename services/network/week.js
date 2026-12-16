// THE WEEK (docs/design/network-architecture.md §9): steps 1–6 layer by layer from the top — each round of entities read,
// checked for answers, its NOW written, asked, priced and mapped before the round under it starts, so each sees what was
// just written above it — then steps 7–8 once on the whole network. Each step is its own module; this only orders them.

import { logger } from '../logger.service.js'
import { KINDS } from './kinds.js'
import { read } from './store.js'
import { roundsOf, refreshEntities } from './entities.js'
import { readWeek } from './read.js'
import { lastStates, stateWeek } from './state.js'
import { answerWeek } from './answered.js'
import { askWeek } from './ask.js'
import { oddsWeek } from './odds.js'
import { influenceWeek } from './influence.js'
import { scoreWeek } from './score.js'
import { policy, companyOpen } from './policy.js'
import { controlWeek } from './control.js'
import { gradeDue } from './grade.js'
import { refuseRedo, frozen } from './windows.js'
import { RUNS, decide } from './schedule.js'
import { situationDb } from '../house/sourceDb.js'

const LOG = '[network.week]'

const _io = { read: (...a) => read(...a), refresh: (o) => refreshEntities(o),
    photos: async () => { const p = await import('../media/photos.js'); return p.ensurePhotos(await p.entityPhotos()) }, find: async (week, o) => (await import('./finder.js')).findWeek(week, o), runRow: async (week) => (await situationDb()).collection(RUNS).findOne({ week }), picks: async () => (await import('./picks.js')).livePicks(), readWeek, answerWeek, stateWeek, askWeek, oddsWeek, influenceWeek, scoreWeek, controlWeek, gradeDue,
    storyWeek: async (week, o) => (await import('./stories.js')).storyWeek(week, o),
    ripple: async (week, o) => (await import('./ripple.js')).ripple(week, o),
    memory: async (week, o) => (await import('./memory.js')).upkeepMemory(week, o) }
export function _setIO(io) { Object.assign(_io, io) }

/** The cost by step, rounded to a cent for the log. Pure. */
export const roundCosts = (costs) => Object.fromEntries(Object.entries(costs).map(([k, v]) => [k, Math.round(v * 100) / 100]))

/**
 * The week for `codes` (default: every active entity with a NOW) → `{ rounds: [{ codes, read, answered, state, ask, odds,
 * influences }], score, cost_usd }`. An entity whose State for the week is written is not read again unless `redo`; every
 * step leaves alone what it already did this week unless `redo`. `apply: false` writes nothing (the steps still run and pay).
 */
export async function runWeek(week, { codes = null, redo = false, apply = true } = {}) {
    refuseRedo(week, redo)
    if (codes && apply) await refusePart(week)
    // A WHOLE run brings the entities up to date first (2026-12-13): the companies Prometheus took on or dropped and the
    // themes made live since, each started or ended on the week's day (never deleted). A failure is logged and the run goes
    // on with the entities as recorded.
    let refreshed = null, found = null
    if (!codes && apply) {
        // THE FINDER first (finder.js; Roy, 2026-12-14): the themes it makes live are added by the refresh below and asked
        // this week; its possibilities are asked by the entities they move. A failure is logged and the run goes on.
        try { found = await _io.find(week, { apply: true }) } catch (err) { logger.warn(LOG, 'the finder did not run (the run goes on)', err.message) }
        try { refreshed = await _io.refresh({ day: week, apply: true }) } catch (err) { logger.warn(LOG, 'the entities were not refreshed (the run goes on)', err.message) }
        // A PHOTO for every entity of a kind that shows one and has none yet — a new theme, a new index (media/photos.js;
        // Roy, 2026-12-14). Never in the run's way: not awaited, a failure is logged.
        Promise.resolve().then(() => _io.photos()).catch(err => logger.warn(LOG, 'the photos were not fetched', err.message))
    }
    const all = await _io.read('entity', { active_until: null }), byCode = new Map(all.map(e => [e.code, e]))
    const states = await _io.read('state', {}), last = lastStates(states, week)
    const done = new Set(states.filter(s => s.week === week).map(s => s.entity))
    const want = all.filter(e => KINDS[e.kind].hasState && (!codes || codes.includes(e.code)))
    const out = { found, refreshed, rounds: [], score: null, closed: [], cost_usd: found?.cost_usd ?? 0 }
    // THE COST BY STEP (§9a 4): so an anchored week can be compared with a full one.
    const costs = { find: found?.cost_usd ?? 0 }
    const spent = (step, usd) => { costs[step] = (costs[step] ?? 0) + (Number(usd) || 0) }
    for (let round of roundsOf(want, byCode)) {
        // THE GATE (policy.js): a gated kind is run only under a parent with a call the settings name. The layers above are
        // scored first (code, free), so this week's calls decide. With `apply: false` the last saved scores decide.
        const gate = policy().companies
        if (gate.gate && round.some(e => KINDS[e.kind].gated)) {
            await _io.scoreWeek(week, { apply })
            const scored = new Map((await _io.read('state', { week })).map(s => [s.entity, s.scored]))
            // A company carrying an open question a layer below wrote (Prometheus's) stays open: its question is priced weekly.
            // And a company a user picked (picks.js — flow B): the house covers it as usual.
            const held = new Set((await _io.read('question', { status: 'open' })).filter(q => q.by_writer).map(q => q.entity))
            for (const c of await _io.picks().catch(err => { logger.warn(LOG, 'the picks not read', err.message); return [] })) held.add(c)
            const shut = round.filter(e => KINDS[e.kind].gated && !companyOpen(e, scored, gate) && !held.has(e.code))
            round = round.filter(e => !shut.includes(e))
            out.closed.push(...shut.map(e => e.code))
            logger.info(LOG, 'the gate', { open: round.length, closed: shut.length, sides: gate.gate.join(','), windows: gate.windows.join(',') })
            if (!round.length) continue
        }
        const these = round.map(e => e.code), unread = round.filter(e => redo || !done.has(e.code))
        const r = { codes: these }
        const got = unread.length ? await _io.readWeek(unread, week, { byCode, lastWeeks: new Map([...last].map(([c, s]) => [c, s.week])) }) : { read: new Map(), cost_usd: 0 }
        r.read = { entities: unread.length, cost_usd: got.cost_usd }
        r.answered = await _io.answerWeek(week, { codes: these, read: got.read, apply })
        r.state = await _io.stateWeek(week, { codes: these, redo, apply, read: got.read })
        r.ask = await _io.askWeek(week, { codes: these, redo, apply })
        r.odds = await _io.oddsWeek(week, { codes: these, redo, apply })
        // A range question priced off its middle is asked again once, and priced (§6).
        r.recentred = await _io.askWeek(week, { codes: these, recentre: true, apply })
        if (r.recentred.questions) r.reodds = await _io.oddsWeek(week, { codes: these, apply })
        r.influences = await _io.influenceWeek(week, { codes: these, redo, apply })
        out.cost_usd += got.cost_usd + ['answered', 'state', 'ask', 'odds', 'recentred', 'reodds', 'influences'].reduce((s, k) => s + (r[k]?.cost_usd ?? 0), 0)
        spent('read', got.cost_usd)
        for (const k of ['answered', 'state', 'ask', 'odds', 'recentred', 'reodds', 'influences']) spent(k === 'recentred' ? 'ask' : k === 'reodds' ? 'odds' : k, r[k]?.cost_usd)
        out.rounds.push(r)
        logger.info(LOG, 'a round done', { entities: these.length, layer: round[0].layer, cost_usd: out.cost_usd.toFixed(2) })
    }
    // THE MEMORY KEPT UP (memory.js, §9d): the week's answers and reports join it, recent events are measured again, an entity
    // read with no memory gets its past built — before the score, which counts the past events still moving a company.
    out.memory = await _io.memory(week, { read: out.rounds.flatMap(r => r.codes), apply })
    out.cost_usd += out.memory?.cost_usd ?? 0
    spent('memory', out.memory?.cost_usd)
    // THE RIPPLE (ripple.js, §9a): what changed spreads until it settles — before the final score, which a frozen week keeps.
    out.ripple = await _io.ripple(week, { apply, why: 'the week\'s ripple' })
    out.cost_usd += out.ripple?.cost_usd ?? 0
    spent('ripple', out.ripple?.cost_usd)
    out.costs = costs
    // A run of SOME entities (a pick, a theme) scores the week but writes no FINAL score, control or grades: only the whole
    // weekly run closes a week (code review 2026-12-13 — a pick's final score froze half a week mid-run).
    out.score = await _io.scoreWeek(week, { apply, final: !codes })
    if (codes) { logger.info(LOG, 'the cost by step', { week, ...roundCosts(costs) }); return out }
    // THE WEEKLY STORIES (stories.js; Roy, 2026-12-14), once the week is scored. A failure is logged and the run goes on.
    try { out.stories = await _io.storyWeek(week, { apply }); out.cost_usd += out.stories.cost_usd } catch (err) { logger.warn(LOG, 'the stories were not written (the run goes on)', err.message) }
    // PART 8 (grade.js): a frozen week's control is asked once its calls are made; what has come due is graded.
    out.control = await _io.controlWeek(week, { apply })
    out.cost_usd += out.control?.cost_usd ?? 0
    spent('stories', out.stories?.cost_usd); spent('control', out.control?.cost_usd)
    logger.info(LOG, 'the cost by step', { week, ...roundCosts(costs) })
    if (apply) out.graded = await _io.gradeDue()
    return out
}

/** Why a run of some entities may not run on the week now (the error's `code`). */
export const WEEK_RUNNING = 'week_running', WEEK_CLOSED = 'week_closed'

/**
 * A run of SOME entities on `week` is refused (throws, `err.code` WEEK_RUNNING / WEEK_CLOSED) while the week's whole run
 * is going, and on a FROZEN week whose whole run is done (its record is closed: what a later run reads is graded nowhere —
 * the entity is covered in the next weekly run). Code review 2026-12-13.
 */
export async function refusePart(week, now = new Date()) {
    const row = await _io.runRow(week)
    const fail = (code, why) => { const e = new Error(why); e.code = code; throw e }
    if (row && decide(row, now) === 'running') fail(WEEK_RUNNING, `the week ${week} is running: it is covered in that run`)
    if (row?.finished_at && frozen(week)) fail(WEEK_CLOSED, `the week ${week} is closed (the forward test): it is covered in the next weekly run`)
}
