// THE RIPPLE — ONE SHARED MECHANISM FOR EVERY CHANGE (docs/design/network-architecture.md §9a; Roy, 2026-12-15: "in an
// update there is a new question and we link it ... now we need to check the links of the other questions. If they don't
// change we stop. If they change - we continue ... until no change"; "So the ripple is true for all changes? Shared
// mechanism").
//
// Every change reduces to the same thing — an answer's odds moved, or a link was added, changed or removed — and every step
// that makes one (the week's odds and influences, a user's question, a theme added, an answer given) is followed by this:
//   1. score the network (code: the change spreads along every link, through the worlds — free);
//   2. find each entity whose NEIGHBOURS moved since its odds were set: what it SAW then (its odds' `seen`) against their
//      score now, any of near / far win / lose by RECHECK or more;
//   3. re-price those (oddsWeek with `recheck`, told what moved): a question moves only with a reason, inside DEAD_BAND it
//      stays at its anchor; then map what moved enough (influenceWeek: only what moved, toMap);
//   4. again, until nothing is rechecked or nothing moved — or MAX_ROUNDS (a runaway guard: logged, never a limit on a
//      settled network).
// Who DECIDES stays with its step (the odds step how news moves a question, the influence step a question's links); the
// ripple only spreads ("share the pipe, not the judgment").

import { read } from './store.js'
import { scoreWeek } from './score.js'
import { oddsWeek, snapOf } from './odds.js'
import { influenceWeek } from './influence.js'
import { latestOdds } from './outlook.js'
import { logger } from '../logger.service.js'

const LOG = '[network.ripple]'
/** A neighbour whose near / far chance moved this much since an entity's odds were set has it re-priced. A setting. */
export const RECHECK = 0.05
/** The rounds before the ripple stops and says so (a runaway guard, logged). */
export const MAX_ROUNDS = 5

const _io = {
    read: (...a) => read(...a),
    score: (week, o) => scoreWeek(week, o),
    odds: (week, o) => oddsWeek(week, o),
    influences: (week, o) => influenceWeek(week, o),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

const W = ['near win', 'near lose', 'far win', 'far lose']
const pct = (x) => `${Math.round(x * 100)}%`

/**
 * Which entities to re-price → Map(code → lines of what moved around it). `seenBy`: Map(code → what it saw, `{ neighbour:
 * snapOf }`); `scored`: Map(code → its score now); `names`: Map(code → name). A neighbour it saw nothing of is not compared
 * (no anchor to move from). Pure.
 */
export function movedAround(seenBy, scored, names = new Map()) {
    const out = new Map()
    for (const [code, seen] of seenBy) {
        const lines = []
        for (const [n, was] of Object.entries(seen ?? {})) {
            const now = snapOf(scored.get(n))
            if (!was || !now) continue
            const moved = W.map((w, i) => (was[i] != null && now[i] != null && Math.abs(now[i] - was[i]) >= RECHECK - 1e-9 ? `${w} ${pct(was[i])} → ${pct(now[i])}` : null)).filter(Boolean)
            if (moved.length) lines.push(`${names.get(n) ?? n}: ${moved.join(', ')}`)
        }
        if (lines.length) out.set(code, lines)
    }
    return out
}

/** What each entity saw when its odds were set → Map(code → `seen`): from its latest odds records this week or before. Pure. */
export function seenByEntity(questions, odds) {
    const out = new Map()
    for (const q of questions) {
        const o = odds.get(q.id)
        if (o?.seen && !out.has(q.entity)) out.set(q.entity, o.seen)
    }
    return out
}

/**
 * Spread every change until it settles → `{ rounds, rechecked, moved, settled, cost_usd }`. `apply: false` scores and compares
 * nothing (the ripple reads saved scores). Never throws: a failed round is logged and the ripple stops there.
 */
export async function ripple(week, { apply = true, why = 'the ripple', rounds = MAX_ROUNDS } = {}) {
    const out = { rounds: 0, rechecked: 0, moved: 0, settled: false, cost_usd: 0 }
    if (!apply) return { ...out, settled: true }
    try {
        const names = new Map((await _io.read('entity', { active_until: null })).map(e => [e.code, e.name]))
        for (let r = 0; r < rounds; r++) {
            await _io.score(week, { apply: true, final: false, why: `${why}: rescored` })
            const states = await _io.read('state', {}), scored = new Map()
            for (const s of [...states].filter(x => x.week <= week && x.scored).sort((a, b) => a.week.localeCompare(b.week))) scored.set(s.entity, s.scored)
            const thisWeek = new Set(states.filter(s => s.week === week).map(s => s.entity))
            const open = (await _io.read('question', { status: 'open' })).filter(q => q.asked_week <= week && thisWeek.has(q.entity))
            const recheck = movedAround(seenByEntity(open, latestOdds(await _io.read('odds', {}), week)), scored, names)
            if (!recheck.size) { out.settled = true; break }
            out.rounds++
            const codes = [...recheck.keys()]
            logger.info(LOG, 'a round: neighbours moved', { round: out.rounds, entities: codes.length })
            const o = await _io.odds(week, { codes, recheck, apply: true, why: `${why}: rechecked` })
            out.rechecked += codes.length; out.moved += o.moved ?? 0; out.cost_usd += o.cost_usd ?? 0
            const i = await _io.influences(week, { codes, apply: true, why: `${why}: remapped` })
            out.cost_usd += i.cost_usd ?? 0
            // Nothing moved past its dead band: the scores cannot move again — settled.
            if (!(o.moved > 0) && !(i.questions > 0)) { out.settled = true; await _io.score(week, { apply: true, final: false, why: `${why}: rescored` }); break }
        }
        if (!out.settled) {
            logger.warn(LOG, 'the ripple stopped at its round guard (not settled)', { rounds: out.rounds, rechecked: out.rechecked })
            await _io.score(week, { apply: true, final: false, why: `${why}: rescored` })
        }
        logger.info(LOG, 'the ripple', out)
    } catch (err) {
        logger.warn(LOG, 'the ripple stopped on an error', err.message)
    }
    return out
}
