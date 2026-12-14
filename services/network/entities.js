// THE ENTITIES (docs/design/network-architecture.md §2, §13 part 1): every kind's entities now, each with who is above it and
// what is under it, as Entity records. The same for every kind: a kind says how its entities are found and who its parents
// are (kinds.js); WHAT IS UNDER an entity is the other way round, here, once for all.
//
// An entity no longer found is ended (`active_until`), never deleted: its questions and its past stay readable.

import { KINDS, kindOf, INDICES, fundWeights } from './kinds.js'
import { save, read } from './store.js'
import { situationDb } from '../house/sourceDb.js'
import { getEngineDb } from '../engineDb.js'

const _deps = {
    db: () => situationDb(), engineDb: () => getEngineDb(),
    themes: async (db) => db.collection('situation_themes').find({ status: 'live' }, { projection: { _id: 0, code: 1, name: 1, description: 1, members: 1 } }).toArray(),
    covered: async (db) => (await db.collection('situation_trades').find({ status: 'live' }, { projection: { _id: 0, symbol: 1 } }).toArray()).map(t => t.symbol),
    fundSectors: async (symbol) => (await import('../../providers/fmp.price.provider.js')).fmpGet(`/etf/sector-weightings?symbol=${symbol}`),
    recorded: async () => read('entity', { kind: 'index' }),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * What the kinds find their entities in → `{ themes, covered, gics }`: the live themes, the covered companies (Prometheus's
 * live trades), and each of those companies' GICS sub-industry, sector and name.
 */
export async function readFacts() {
    const db = await _deps.db(), [themes, covered] = await Promise.all([_deps.themes(db), _deps.covered(db)])
    const symbols = [...new Set([...covered, ...themes.flatMap(t => t.members.map(m => m.symbol))])]
    const rows = await (await _deps.engineDb()).collection('gics_companies').find({ symbol: { $in: symbols }, stale: { $ne: true }, duplicate_of: null },
        { projection: { _id: 0, symbol: 1, name: 1, sub_code: 1, sector_code: 1 } }).toArray()
    return { themes, covered, gics: new Map(rows.map(r => [r.symbol, { sub: r.sub_code ?? null, sector: r.sector_code ?? null, name: r.name ?? r.symbol }])),
        indexWeights: await readIndexWeights() }
}

/**
 * Each index's sector weights now → Map(code → { S_xx: share }): its fund's from FMP; one not read keeps the weights it was
 * recorded with (an index never loses its sectors to a failed call).
 */
export async function readIndexWeights() {
    const kept = new Map((await _deps.recorded().catch(() => [])).map(e => [e.code, e.facts?.weights ?? null]))
    const out = new Map()
    for (const i of INDICES) {
        const w = fundWeights(await _deps.fundSectors(i.symbol).catch(() => null))
        out.set(i.code, w ?? kept.get(i.code) ?? null)
    }
    return out
}

/**
 * Every kind's entities, linked → `[entity]` without the active dates: each found by its kind (or, for a kind that finds
 * none, kept as `recorded`), its parents those its kind names that exist, its `under` every entity naming it as a parent.
 * Pure.
 */
export function linkEntities(facts, recorded = []) {
    const found = Object.entries(KINDS).flatMap(([kind, k]) => (k.find ? k.find(facts) : recorded.filter(e => e.kind === kind && !e.active_until))
        .map(e => ({ code: e.code, kind, layer: k.layer, name: e.name, about: e.about ?? '', facts: e.facts ?? {} })))
    const byCode = new Map(found.map(e => [e.code, e]))
    const withParents = found.map(e => ({ ...e, parents: KINDS[e.kind].parents(e, byCode).filter(c => byCode.has(c) && c !== e.code) }))
    const under = new Map(withParents.map(e => [e.code, []]))
    // An index is an output (it sends nothing): it reads its sectors, but it is not UNDER them, nor anyone's neighbour.
    for (const e of withParents) if (KINDS[e.kind].sends !== false) for (const p of e.parents) under.get(p).push(e.code)
    return withParents.map(e => ({ ...e, under: under.get(e.code).sort(), sources: KINDS[e.kind].sources(e) }))
}

/**
 * An entity's NEIGHBOURS (§7): the layer above (its parents), the layer below (what is under it) and beside it (the same layer,
 * sharing a parent, or both with none). Never itself; an entity with no layer (an index) has none. Pure.
 */
export function neighboursOf(entity, byCode) {
    if (entity.layer === null || KINDS[entity.kind]?.sends === false) return []
    const beside = [...byCode.values()].filter(o => o.code !== entity.code && o.layer === entity.layer && !o.active_until && KINDS[o.kind]?.sends !== false
        && (entity.parents.length ? o.parents.some(p => entity.parents.includes(p)) : !o.parents.length)).map(o => o.code)
    return [...new Set([...entity.parents, ...entity.under, ...beside])].filter(c => c !== entity.code && byCode.has(c) && KINDS[byCode.get(c).kind]?.sends !== false)
}

/**
 * The order a step that reads what is above runs in (§9): rounds, each entity after every entity above it — the layers from the
 * top, and inside layer 1 the economy and the world before the sectors. → `[[entity]]`. Pure.
 */
export function roundsOf(entities, byCode) {
    const depth = new Map(), of = (e, seen = new Set()) => {
        if (depth.has(e.code)) return depth.get(e.code)
        if (seen.has(e.code)) return 0
        seen.add(e.code)
        const d = Math.max(-1, ...e.parents.map(p => byCode.get(p)).filter(Boolean).map(p => of(p, seen))) + 1
        depth.set(e.code, d)
        return d
    }
    const rounds = []
    for (const e of entities) (rounds[of(e)] ??= []).push(e)
    return rounds.filter(Boolean)
}

/**
 * Today's entities against the recorded ones → the records to write: the new and the changed with their dates kept, and the
 * recorded ones no longer found ended on `day`. Pure.
 */
export function entityChanges(linked, recorded, day) {
    const was = new Map(recorded.map(e => [e.code, e])), now = new Set(linked.map(e => e.code))
    const live = linked.map(e => ({ ...e, active_since: was.get(e.code)?.active_until ? day : was.get(e.code)?.active_since ?? day, active_until: null }))
    const ended = recorded.filter(e => !now.has(e.code) && !e.active_until).map(({ id: _, ...e }) => ({ ...e, active_until: day }))
    return [...live, ...ended]
}

/**
 * The rows touching one entity → its own, those it is a parent of, and every parent of those (whose `under` it changes). The
 * rest are left as recorded. Pure.
 */
export function touching(rows, code) {
    const near = rows.filter(r => r.code === code || r.parents?.includes(code))
    const codes = new Set([...near.map(r => r.code), ...near.flatMap(r => r.parents ?? [])])
    return rows.filter(r => codes.has(r.code))
}

/**
 * The entities brought up to date → `{ created, changed, same, by_kind }`. `add`: entities to record that their kind keeps
 * by hand (the industries), `[{ code, name, about? }]`. `apply` false: nothing is written; the counts are what it would do.
 * `only`: one entity's rows alone (touching): a theme a user asked for, added in the middle of a week without ending or
 * changing anything else.
 */
export async function refreshEntities({ day, add = [], apply = false, only = null, why = 'the weekly refresh of the entities' } = {}) {
    const recorded = await read('entity')
    const manual = add.map(a => ({ code: a.code, kind: kindOf(a.code), name: a.name, about: a.about ?? '', facts: a.facts ?? {} }))
    for (const m of manual) if (!m.kind || KINDS[m.kind].find) throw new Error(`${m.code}: only an entity its kind keeps by hand is added`)
    const kept = [...recorded.filter(r => !manual.some(m => m.code === r.code)), ...manual]
    const all = entityChanges(linkEntities(await readFacts(), kept), recorded, day)
    const rows = only ? touching(all, only) : all
    const by_kind = Object.fromEntries(Object.keys(KINDS).map(k => [k, rows.filter(e => e.kind === k && !e.active_until).length]))
    if (!apply) {
        const was = new Map(recorded.map(e => [e.code, e]))
        return { created: rows.filter(e => !was.has(e.code)).length, ended: rows.filter(e => e.active_until).length, by_kind }
    }
    return { ...await save('entity', rows, { why }), by_kind }
}
