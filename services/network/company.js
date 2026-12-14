// A COMPANY AS THE LAYERS BELOW READ IT (docs/design/network-architecture.md §2: "trades and setups … read the company's
// state; this network ends at the company"). ONE reading for Prometheus (the trade) and, later, Proteus (the setup):
//
//   entity     the company's entity (C_<SYMBOL>), or none for a name the network does not run — then its parents are the
//              industry its GICS code falls in (kinds.basketOf) and the themes listing it;
//   state      its latest State (the NOW, the timeline), or none;
//   own        its own open questions, each with its odds;
//   above      every answer that moves it from above: its parents' own moving answers (carried down by the measured ratio)
//              and every influence that reaches it from another entity's answer — each with its chance, direction, size,
//              when it starts and how long it lasts;
//   nodes      every question named here, in the shape the layers below have read since the old network (`node_id`,
//              `status: 'live'`, `options: [{ key, label, p }]` with p the answer's chance through what it hangs under,
//              `resolve_by`, `given`): their books, handles and pricing work on it unchanged;
//   timeline   its own scored months, else its nearest parent's.
//
// Code only. Reads the records (store.js); writes nothing.

import { read } from './store.js'
import { latestOdds } from './outlook.js'
import { liveQuestions } from './score.js'
import { basketOf, indexOfSymbol } from './kinds.js'

const _io = { read: (...a) => read(...a), now: () => Date.now() }
export function _setIO(io) { Object.assign(_io, io); _snap = null }

/** The records a reading needs, read ONCE and shared for SNAP_MS (a pass over 355 trades reads them once, not 355 times). */
export const SNAP_MS = 60_000
let _snap = null
async function snapshot() {
    if (_snap && _io.now() - _snap.at < SNAP_MS) return _snap.value
    const value = Promise.all([
        _io.read('entity', { active_until: null }), _io.read('state', {}), _io.read('question', { status: 'open' }),
        _io.read('question', { status: 'answered' }), _io.read('odds', {}), _io.read('influence', { ended: null }),
    ]).then(([entities, states, open, answered, odds, influences]) => ({ entities, states, open, answered, odds, influences }))
    _snap = { at: _io.now(), value }
    value.catch(() => { _snap = null })
    return value
}
/**
 * WHAT THE NETWORK'S WORLDS ARE DRAWN FROM, now → `{ week, questions, odds, influences, answered }` (score.drawPlanOf's
 * input): the live questions as the score draws them, their latest odds, the live influences, and the answered questions
 * (an answer that landed lands in every world — worlds.planFor). From the shared read. Prometheus's
 * priced worlds (prometheus/worlds.js) read it.
 */
export async function worldInputs() {
    const { states, open, answered, odds: allOdds, influences } = await snapshot()
    const week = states.map(s => s.week).sort().at(-1) ?? '9999-12-31'
    return { week, questions: liveQuestions(open, answered), odds: latestOdds(allOdds, week), influences, answered }
}

/** Forget the shared read (after a write: his committed questions are read at once). */
export function _forget() { _snap = null }

/** A company's entity code. Pure. */
export const companyCode = (symbol) => `C_${String(symbol ?? '').trim().toUpperCase()}`
/**
 * THE ENTITY A TRADED SYMBOL IS (2026-12-14): an index fund's is its index (SPY → M_SPY), any other a company's. The one
 * place a symbol becomes a code — Prometheus's questions, Proteus's picture, the company view and outlook read it. Pure.
 */
export const entityCode = (symbol) => indexOfSymbol(symbol)?.code ?? companyCode(symbol)

/** An answer's chance through every answer it hangs under (follow-ups are priced given what they hang under). Pure. */
export function chanceOf(q, key, byId, odds) {
    let p = odds.get(q.id)?.p?.[key]
    if (typeof p !== 'number') return null
    for (let at = q.after, seen = 0; at && seen < 10; seen++) {
        const parent = byId.get(at.question), pp = parent ? odds.get(parent.id)?.p?.[at.answer] : null
        if (typeof pp !== 'number') return null
        p *= pp
        at = parent.after
    }
    return Math.round(p * 1000) / 1000
}

/** A network question in the shape the layers below read (see the top). Pure. */
export function asNode(q, byId, odds) {
    return {
        node_id: q.id, status: q.status === 'open' ? 'live' : q.status === 'answered' ? 'resolved' : 'dropped', question: q.text, resolve_by: q.by,
        entity: q.entity, by: q.by_writer ?? 'network', as_today: q.as_today, asks: q.asks ?? null,
        given: q.after ? { node_id: q.after.question, option: q.after.answer } : null,
        resolved: q.status === 'answered' ? { option: q.answered.answer, on: q.answered.on } : null,
        options: q.answers.map(a => ({ key: a.key, label: a.label, p: chanceOf(q, a.key, byId, odds), moves: a.moves, size: a.size, starts: a.starts ?? null, lasts: a.lasts ?? null })),
    }
}

/** The parents of a company the network does not run: the industry its GICS code falls in, and the themes listing it. Pure. */
export function parentsOf(symbol, gics, byCode) {
    const basket = basketOf(gics, byCode), sym = String(symbol).toUpperCase()
    const themes = [...byCode.values()].filter(t => t.kind === 'theme' && (t.facts?.members ?? []).some(m => m.symbol === sym)).map(t => t.code).sort()
    return [...(basket ? [basket] : []), ...themes]
}

/**
 * Every answer that moves the company from above → `[{ node_id, option, question, answer, p, on: { level, code, name },
 * direction, size, starts, lasts, why, decided_by, via }]`, the likeliest × largest first. As the score reads them
 * (score.movesOf: own, then influence, then parent): an influence to the company first — the company's own reading of an
 * answer — then the moving answers of its parents and THEIR parents up to the top (carried down by the ratio), each
 * answer once. `via`: 'influence' or 'ratio'. Pure.
 */
export function aboveOf(code, parents, { questions, influences, byId, odds, byCode }) {
    const SIZE = { small: 1, medium: 2, large: 3 }, lines = [], seen = new Set()
    const on = (c) => ({ level: byCode.get(c)?.kind ?? null, code: c, name: byCode.get(c)?.name ?? c })
    const push = (q, a, extra) => {
        const key = `${q.id}|${a.key}`
        if (seen.has(key)) return
        seen.add(key)
        lines.push({ node_id: q.id, option: a.key, question: q.text, answer: a.label, p: chanceOf(q, a.key, byId, odds), decided_by: q.by, why: q.why ?? null, ...extra })
    }
    for (const i of influences.filter(x => x.to?.entity === code && !x.ended)) {
        const q = byId.get(i.from.question), a = q?.answers.find(x => x.key === i.from.answer)
        if (!q || !a || q.status !== 'open') continue
        push(q, a, { on: on(q.entity), direction: i.direction, size: i.size, starts: i.starts ?? null, lasts: i.lasts ?? null, why: i.why ?? q.why ?? null, via: 'influence' })
    }
    // Its parents, then theirs, nearest first, each once.
    const ancestors = [], seenUp = new Set([code])
    for (let level = [...parents]; level.length;) {
        const next = []
        for (const p of level) { if (seenUp.has(p)) continue; seenUp.add(p); ancestors.push(p); next.push(...(byCode.get(p)?.parents ?? [])) }
        level = next
    }
    for (const p of ancestors) {
        for (const q of questions.filter(x => x.entity === p && x.status === 'open')) {
            for (const a of q.answers.filter(x => x.moves === 'up' || x.moves === 'down')) push(q, a, { on: on(p), direction: a.moves, size: a.size, starts: a.starts ?? null, lasts: a.lasts ?? null, via: 'ratio' })
        }
    }
    return lines.sort((a, b) => (b.p ?? 0) * (SIZE[b.size] ?? 1) - (a.p ?? 0) * (SIZE[a.size] ?? 1))
}

/**
 * The company as the layers below read it (see the top) → `{ code, entity, parents, week, state, own, above, nodes,
 * timeline: { on, months, near, far } | null }` (`near` / `far`: score.js's windows, swing and long term). `gics`: its GICS
 * sub-industry code, for a name the network does not run.
 */
export async function companyView(symbol, { gics = null } = {}) {
    // AN INDEX FUND's view is its index's (Roy, 2026-12-14: SPY reads M_SPY — its sectors above it, its own questions).
    const code = entityCode(symbol)
    const { entities, states, open, answered, odds: allOdds, influences } = await snapshot()
    const byCode = new Map(entities.map(e => [e.code, e])), entity = byCode.get(code) ?? null
    const parents = entity ? entity.parents : parentsOf(symbol, gics ?? '', byCode)
    const latest = (c) => states.filter(s => s.entity === c).sort((a, b) => b.week.localeCompare(a.week))[0] ?? null
    const state = latest(code), week = state?.week ?? states.map(s => s.week).sort().at(-1) ?? null
    const questions = [...open, ...answered], byId = new Map(questions.map(q => [q.id, q])), odds = latestOdds(allOdds, week ?? '9999-12-31')
    const own = open.filter(q => q.entity === code)
    const above = aboveOf(code, parents, { questions, influences, byId, odds, byCode })
    // Every question named, with what its follow-ups hang under, as nodes.
    const named = new Set([...own.map(q => q.id), ...above.map(l => l.node_id)])
    for (const id of [...named]) for (let q = byId.get(id); q?.after; q = byId.get(q.after.question)) named.add(q.after.question)
    const nodes = [...named].map(id => byId.get(id)).filter(Boolean).map(q => asNode(q, byId, odds))
    const own_months = state?.scored?.months ?? null
    const parent = parents.map(p => ({ p, s: latest(p) })).find(x => x.s?.scored?.months?.length)
    const timeline = own_months?.length ? { on: code, months: own_months, near: state.scored.near ?? null, far: state.scored.far ?? null }
        : parent ? { on: parent.p, months: parent.s.scored.months, near: parent.s.scored.near ?? null, far: parent.s.scored.far ?? null } : null
    return { code, entity, parents, week, state, own, above, nodes, timeline, byCode }
}

/** Every open question of the network as nodes (for a search over all of them: find_question). */
export async function openNodes() {
    const { open, odds: allOdds } = await snapshot()
    const byId = new Map(open.map(q => [q.id, q])), odds = latestOdds(allOdds, '9999-12-31')
    return open.map(q => asNode(q, byId, odds))
}

/** Every question of the network, open and answered, as nodes (his re-judging: what his trade rests on was answered). */
export async function networkNodes() {
    const { open, answered, odds: allOdds } = await snapshot()
    const all = [...open, ...answered], byId = new Map(all.map(q => [q.id, q])), odds = latestOdds(allOdds, '9999-12-31')
    return all.map(q => asNode(q, byId, odds))
}
