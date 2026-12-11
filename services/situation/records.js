// THE FOUR RECORDS (docs/design/network-architecture.md §2; step 1, 2026-12-11): a run of today's network read as
// entities, states, questions and influences, and back, with nothing lost — the same scores come out of both
// (tests/unit/situationRecords.test.js, and on the live run of 2026-12-11).
//
// NOTHING RUNS ON THEM YET. They are the shape the next steps write to; today's collections stay the source.
//
//   entity     { code, name, kind, layer, sends, parent, facts }                         facts: what its mapping reads
//   state      { entity, as_of, sections, articles }                                     the NOW; the outlook is computed, never stored
//   question   { entity, side, today, as_today, ...the node, its options without effects }
//   influence  { from: { node_id, option }, to: { entity } | { node_id, option }, event, ...its size, timing and why }
//
// `today` (today's level) and `as_today` (the answer that says nothing changes) are null: today's questions do not hold
// them, and they cannot be guessed afterwards (§11). They are set when a question is written, from step 3 on.

import { KINDS, MACRO_KIND, COMPANY_LEVEL, kindOf, chainOf, entityOfLayer, companyCode, symbolOf } from './entities.js'

/** The main network's questions, and the company side's (the parts' and the trades'), which keep their own collection. */
export const SIDES = Object.freeze(['main', 'company'])

/**
 * Whose question it is → an entity's code. A company part's question belongs to what the part is about (`ind:<level>:
 * <code>`, `theme:<code>`, `co:<SYMBOL>`, `pro:<SYMBOL>`); every other to its layer. Pure.
 */
export function ownerOf(node) {
    if (!node.part) return entityOfLayer(node.layer)
    const bits = String(node.part).split(':'), last = bits.at(-1)
    return bits[0] === 'ind' || bits[0] === 'theme' ? last : companyCode(last)
}

/** The question a follow-up chain began with: the event its influences carry. Pure. */
function eventOf(node, byId) {
    let at = node
    for (const seen = new Set(); at.given && byId.has(at.given.node_id) && !seen.has(at.node_id);) { seen.add(at.node_id); at = byId.get(at.given.node_id) }
    return at.node_id
}

function entityRecord({ code, name, level, ...facts }, has, chains) {
    const kind = level ?? kindOf({ code })
    const parent = kind === MACRO_KIND ? null : (chainOf(code, chains) ?? []).find(c => c !== code && has.has(c)) ?? (KINDS[kind].sends ? MACRO_KIND : null)
    return { code, name, kind, layer: KINDS[kind].layer, sends: KINDS[kind].sends, parent, facts }
}

/**
 * A run → `{ entities, states, questions, influences }`. `head` a run as store.readRun gives it; `targets` what it is
 * scored for (targets.allTargets); `co` the company side (companyNet.readCompanyNet); `chains` the companies' chains.
 * Pure.
 */
export function toRecords({ head, targets, co = { nodes: [], links: [] }, chains = null }) {
    const nodes = [...head.nodes.map(n => ['main', n]), ...co.nodes.map(n => ['company', n])]
    const byId = new Map(nodes.map(([, n]) => [n.node_id, n]))
    const questions = nodes.map(([side, n]) => ({ ...n, entity: ownerOf(n), side, today: null, as_today: null, options: n.options.map(({ effects: _, ...o }) => o) }))

    const onEntities = nodes.flatMap(([, n]) => n.options.flatMap(o => (o.effects ?? []).map(({ code, ...e }) => ({ ...e, from: { node_id: n.node_id, option: o.key }, to: { entity: code }, event: eventOf(n, byId) }))))
    const onQuestions = [['main', head.links], ['company', co.links]].flatMap(([side, links]) => (links ?? []).map(l => ({ ...l, side, event: byId.has(l.from.node_id) ? eventOf(byId.get(l.from.node_id), byId) : null })))
    const influences = [...onEntities, ...onQuestions]

    // Every entity scored, plus every company a question is about or moves, plus macro.
    const rows = [{ code: MACRO_KIND, name: 'Macro', level: MACRO_KIND }, ...targets]
    const have = new Set(rows.map(r => String(r.code)))
    for (const code of [...questions.map(q => q.entity), ...onEntities.map(i => i.to.entity)]) if (!have.has(code)) { have.add(code); rows.push({ code, name: kindOf({ code }) === COMPANY_LEVEL ? symbolOf(code) : code }) }

    const states = [{ entity: MACRO_KIND, ...head.state }, ...(head.sector_states ?? []).map(({ sector, ...s }) => ({ entity: entityOfLayer(sector), ...s }))]
    return { entities: rows.map(r => entityRecord(r, have, chains)), states, questions, influences }
}

/**
 * The records → `{ nodes, links, targets, co: { nodes, links } }`, as the scorer takes them today
 * (companyNet.scoreWithCompanies). `targets` the entities of `kinds` (default: every kind a run scores). Pure.
 */
export function fromRecords({ entities, questions, influences }, { kinds = Object.keys(KINDS).filter(k => k !== MACRO_KIND && k !== COMPANY_LEVEL) } = {}) {
    const effects = new Map()
    for (const { from, to, event: _, ...e } of influences) {
        if (!to.entity) continue
        const k = `${from.node_id}|${from.option}`
        if (!effects.has(k)) effects.set(k, [])
        effects.get(k).push({ code: to.entity, ...e })
    }
    const side = (want) => ({
        nodes: questions.filter(q => q.side === want).map(({ entity: _e, side: _s, today: _t, as_today: _a, ...q }) => ({ ...q, options: q.options.map(o => ({ ...o, effects: effects.get(`${q.node_id}|${o.key}`) ?? [] })) })),
        links: influences.filter(i => !i.to.entity && i.side === want).map(({ side: _s, event: _e, ...l }) => l),
    })
    const targets = entities.filter(e => kinds.includes(e.kind)).map(e => ({ code: e.code, name: e.name, level: e.kind, ...e.facts }))
    return { ...side('main'), targets, co: side('company') }
}
