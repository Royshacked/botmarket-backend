// ONE MEANING OF A WIN (docs/design/network-architecture.md §5, §9 step 4; 2026-12-11): every influence is on the entity's OWN
// value against today, and the score, the call and the grade read it the same way. The new network's, beside the live one.
//
//   oddsOwn      the odds of a group's own questions (odds.giveOdds, on the group's state: its NOW, no odds in it, §3)
//   ownNodes     a group's questions as network nodes: each answer moves the group as the question says
//   frameLive    where each question stands: today's level, the answer that means as today, its topic (frame.js)
//   influenceAll every live question's influences, on own value (industries.mapBranches, prompts/situation_influences.md)
//   scoreValue   the whole network scored: as today pushes nothing, a subject counts once, each row's call has its SIZE
//
// An ANSWERED question pushes nothing here: what happened is part of today. It stays in the walk so what hangs under it is
// still reached.

import { giveOdds } from './odds.js'
import { groupHeader, stateLines } from './groupState.js'
import { frameNodes } from './frame.js'
import { mapByLayer, effectsFromNodes } from './build.js'
import { mapBranches, scoreIndustries, scoreReady, callSide, BUCKET_WEIGHT } from './industries.js'
import { isOutput } from './entities.js'

/**
 * THE SIZES OF A CALL, smallest first (Roy, 2026-12-11: "some up minimum, some up medium, some up large"): the net move a win or
 * a loss needs to be of that size, in an effect's units. Less than the smallest is flat.
 */
export const SIZES = Object.freeze(Object.entries(BUCKET_WEIGHT).sort((a, b) => a[1] - b[1]))

/**
 * The odds of a group's own questions → `{ ok, odds: Map(question_id → { p: { key: odds }, confidence, reasoning, base_rate }),
 * gaps, cost_usd, reason? }`. Each question shows today's level, which the odds are judged from. Never throws.
 */
export async function oddsOwn(g, asOf, state, questions, give = giveOdds) {
    if (!questions.length) return { ok: true, odds: new Map(), gaps: [], cost_usd: 0 }
    const asked = questions.map(q => ({ id: q.question_id, layer: g.name, given: null, options: q.options.map(o => ({ key: o.key, label: o.label })),
        question: `${q.question} (today: ${q.today || 'unknown'}; answered by ${q.resolve_by})` }))
    const r = await give({ text: [...groupHeader(g, asOf), '', `ITS STATE (${state.as_of}):`, ...stateLines(state)].join('\n'), questions: asked, asOf, answeredText: () => null })
    if (!r.ok) return { ok: false, reason: r.reason, odds: new Map(), gaps: r.gaps ?? [], cost_usd: r.cost_usd ?? 0 }
    const odds = new Map([...r.odds].map(([id, c]) => [id, { p: Object.fromEntries(questions.find(q => q.question_id === id).options.map((o, i) => [o.key, c.p[i]])),
        confidence: c.confidence, reasoning: c.reasoning, base_rate: c.base_rate }]))
    return { ok: true, odds, gaps: r.gaps, cost_usd: r.cost_usd }
}

/** The groups' own questions that have odds → nodes of the network. Each stands alone: no story, no topic. Pure. */
export function ownNodes(questions) {
    return questions.filter(q => q.odds?.p).map(q => ({
        node_id: q.question_id, tree: 'other', layer: q.entity, own: true, status: 'live', kind: 'open', question: q.question, resolve_by: q.resolve_by, given: null,
        frame: { now: q.today || null, today: q.as_today, topic: null, sides: null },
        options: q.options.map(o => ({ key: o.key, label: o.label, p: q.odds.p[o.key] ?? 0,
            effects: o.moves === 'none' ? [] : [{ code: q.entity, direction: o.moves, bucket: o.size, why: q.why, starts: 'now', lasts: 'quarters' }] })),
    }))
}

const bare = (n) => ({ ...n, options: n.options.map(o => ({ ...o, effects: [] })) })

/** Every live question framed anew → `{ nodes, framed, missing, cost_usd }`; an answered one is left as it is. Never throws. */
export const frameLive = (nodes, { asOf, facts }) => frameNodes(nodes, { asOf, facts, only: 'all' })

/**
 * Every live question's influences on own value, replacing the old ones → `{ ok, nodes, one_way?, cost_usd, reason? }`. An
 * answered question keeps none. A failed mapping is `ok: false` with the nodes unmapped.
 */
export async function influenceAll(nodes, targets, map = mapBranches) {
    const clean = nodes.map(bare), live = clean.filter(n => n.status === 'live')
    const m = await mapByLayer(live, targets, (ns, inds) => map(ns, inds, { all: clean, value: true }))
    if (!m.ok) return { ok: false, reason: m.reason, nodes: clean, cost_usd: m.cost_usd }
    return { ok: true, cost_usd: m.cost_usd, nodes: scoreReady(clean.map(n => ({ ...n, options: n.options.map(o => ({ ...o, effects: m.effects.get(`${n.node_id}|${o.key}`) ?? [] })) }))).nodes }
}

/**
 * One window's scores at each size (`[[size, score]]`, smallest first) → the call: `{ call: 'win' | 'lose' | null, size, sizes:
 * { small: { p_win, p_lose }, … } }`. The same rule (callSide) at every size: a call is the largest size it still passes, with
 * every smaller one passed too, so a large call is a 60% chance of a LARGE move. Pure.
 */
export function callOf(scores) {
    const call = callSide(scores[0][1])
    const stop = scores.findIndex(([, x]) => callSide(x) !== call)
    return { call, size: call ? scores.at(stop < 0 ? -1 : stop - 1)[0] : null, sizes: Object.fromEntries(scores.map(([s, x]) => [s, { p_win: x.p_win, p_lose: x.p_lose }])) }
}

/**
 * The network and the groups' own questions scored on own value → scoreIndustries' rows at the smallest size, each with its
 * call, the call's size and the odds of each size (callOf), near and `far`. The same seed plays the same futures at every size. Pure.
 */
export function scoreValue(nodes, links, own, targets, { asOf, ...opts } = {}) {
    const all = [...nodes.map(n => (n.status === 'live' ? n : bare(n))), ...own], effects = effectsFromNodes(all)
    const bySize = SIZES.map(([size, minMove]) => [size, new Map(scoreIndustries(all, links, effects, targets, { ...opts, asOf, minMove, frames: true }).map(r => [r.code, r]))])
    const at = (code, pick) => callOf(bySize.map(([size, rows]) => [size, pick(rows.get(code))]))
    return [...bySize[0][1].values()].map(r => ({ ...r, ...at(r.code, x => x), far: r.far && { ...r.far, ...at(r.code, x => x.far) } }))
}

/** How scoreValue's calls split → `{ near: { win: { small, medium, large }, lose: {…}, none }, far: {…} }`, the indexes (an output) left out. Pure. */
export function splitOf(rows) {
    const empty = () => Object.fromEntries(SIZES.map(([size]) => [size, 0]))
    const count = (pick) => rows.filter(r => !isOutput(r)).map(pick).reduce((s, x) => { if (x?.call) s[x.call][x.size]++; else s.none++; return s }, { win: empty(), lose: empty(), none: 0 })
    return { near: count(r => r), far: count(r => r.far) }
}
