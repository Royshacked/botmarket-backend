// HIS QUESTIONS IN THE NETWORK (docs/design/state-chain.md §11.3, build step 3; Roy, 2026-12-06: "keep the connection
// between questions down to setups" · "the effect as usual — from above and from the sides, and to above and to the
// sides, and to setup" · his weight "from day one").
//
// His questions (model.js: first · reaction · calm) are asked ONCE A NAME — at the top of his hand-in — and written into
// the company's tree: Prometheus's part for the name (`pro:<SYM>`, created bare when the name has none), as nodes
// `by: 'proteus'`, resolved by CODE on the bars (grading.js), never by the weekly review. Each hangs OFF the house's
// questions it rests on (`of`: an answer of the house's → an answer of his, raises / lowers, small / medium / large — the
// network's own strengths, network.STRENGTH_SHIFT), and the link is written BOTH WAYS at the same shift: the spread moves
// his odds when the house's move (from above), and his move the house's (to above) — equal weight from day one.
//
// ONCE A NAME: a question equal to a live one of his (the same kind and day — a reaction's `on`, a calm's `by`, a first's
// `by` and its answers) is the same node: his new odds re-set it (a fresh anchor) and its links are his new ones.
//
// The readers that show the company's questions (Prometheus's state and runs, the company page, the event register's
// story) leave his out (NOT_PROTEUS): a price path is no driver of the company's case. The spreads keep them.
//
//   housePicture(trade, nodes, { symbol, report })     → the house's questions on the name, named H1, H2, … (pure)
//   houseText(picture, mine)                           → his first message's part (pure)
//   toNetwork(questions, ctx)                           → { nodes, links, idOf, reused }          (pure)
//   writeNetwork(questions, ctx, deps)                  → { ok, idOf, reason }                    (never throws)

import { situationDb, situationWriteDb } from '../situation/sourceDb.js'
import { PARTS, CNODES, PROTEUS_BY } from '../situation/companyNetDb.js'
import { newId } from '../situation/model.js'
import { anchorFor, marginal } from '../situation/propagate.js'
import { STRENGTH_SHIFT } from '../situation/network.js'
import { MACRO } from '../situation/sectors.js'
import { epsFor } from '../situation/companyEarnings.js'
import { toNodes } from '../situation/odds.js'
import { storyQuestions } from '../situation/events.js'
import { logger } from '../logger.service.js'

const LOG = '[proteusNetwork]'
export const BY = PROTEUS_BY
export const partKey = (symbol) => `pro:${String(symbol).toUpperCase()}`

const r3 = (x) => Math.round(x * 1000) / 1000
const up = (s) => String(s ?? '').toUpperCase()

/**
 * THE HOUSE'S QUESTIONS ON THE NAME, as he is shown them: the next report's EPS and story questions, then every question
 * the trade rests on — each live one once, named H1, H2, … with its answers and their odds now (through the branch above).
 * `nodes` the network's live questions (the head's and the parts'). → `[{ handle, node_id, question, resolve_by, what,
 * options: [{ key, label, p }] }]`. Pure.
 */
export function housePicture(trade, nodes = [], { symbol, report = null } = {}) {
    const sym = up(symbol ?? trade?.symbol)
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const live = (n) => n && n.status === 'live' && n.by !== BY
    const out = [], seen = new Set()
    const add = (n, what) => {
        if (!live(n) || seen.has(n.node_id)) return
        seen.add(n.node_id)
        out.push({ handle: `H${out.length + 1}`, node_id: n.node_id, question: n.question, resolve_by: n.resolve_by ?? null, what,
            options: (n.options ?? []).filter(o => !o.dormant).map(o => ({ key: o.key, label: o.label, p: r3(marginal(nodes, n.node_id, o.key, byId) ?? o.p ?? 0) })) })
    }
    if (report?.date) {
        // THIS report's EPS question (its date), never last quarter's still open (review 2026-12-07).
        for (const id of epsFor(nodes.filter(n => n.by !== BY), sym, report.date)) add(byId.get(id), `the report's EPS (${report.date})`)
        for (const id of storyQuestions(sym, report.date, nodes.filter(n => n.by !== BY), trade?.questions ?? [])) add(byId.get(id), `the report's story (${report.date})`)
    }
    for (const id of trade?.questions ?? []) add(byId.get(id), 'the trade rests on it')
    return out
}

/** The house's questions in his first message. Pure. */
export function houseText(picture = [], mine = []) {
    const L = ['THE HOUSE\'S QUESTIONS ON IT — what your questions hang off (`of`), by name:']
    if (!picture.length) L.push('- none live: your questions stand alone (no `of`).')
    for (const h of picture) L.push(`- ${h.handle} (${h.what}; decided by ${h.resolve_by ?? '—'}): "${h.question}" — ${h.options.map(o => `${o.key} ${Math.round(o.p * 100)}%`).join(' · ')}`)
    if (mine.length) {
        L.push('YOUR QUESTIONS LIVE IN THE NETWORK (asked before — one a name: ask the same again, same kind and day, to keep it; your new odds replace the old):')
        for (const n of mine) L.push(`- "${n.question}" (${n.proteus?.kind}${n.proteus?.on ? ` on ${n.proteus.on}` : ''}, by ${n.resolve_by}) — ${n.options.map(o => `${o.key} ${Math.round(o.p * 100)}%`).join(' · ')}`)
    }
    return L.join('\n')
}

/** A question's identity — one a name (the top of this file). Pure. */
export function sameKey(q) {
    if (q.kind === 'reaction') return `reaction|${q.on}`
    if (q.kind === 'calm') return `calm|${q.by}`
    const levels = (q.answers ?? []).filter(a => !a.none).map(a => `${a.chart}:${a.dir}:${a.level}`).sort().join(',')
    return `first|${q.by}|${levels}`
}

const KIND_LABELS = { up: 'closes up more than a normal day (over 1 ATR)', within: 'closes within a normal day', down: 'closes down more than a normal day (over 1 ATR)', yes: 'the daily range is back to normal', no: 'the daily range stays wide' }
const answerLabel = (q, a) => (a.none ? 'neither by the date' : a.chart ? `a ${a.chart === 'week' ? 'weekly' : 'daily'} close ${a.dir} ${a.level}` : KIND_LABELS[a.id] ?? a.id)

/**
 * His questions as the network's (the top of this file) → `{ nodes (new and re-set), links (his, both ways), idOf: Map(q id
 * → node id), reused: [node_id], dropped }`. Written through THE ONE WRITE PATH (odds.toNodes → checkNode; one-source.md
 * §2.1) — a question the check refuses is dropped, said in `dropped`; his own fields (`by`, `part`, `proteus`, his odds)
 * ride on as a layer's. `ctx`: symbol, today, as_of, `mine` his live nodes on the name, `house` the network's live nodes
 * (for anchors), `layer`. Questions carry `of` checked (checkOf's value). Pure (but ids).
 */
export function toNetwork(questions = [], { symbol, today, as_of, mine = [], house = [], layer = MACRO }) {
    const sym = up(symbol), part = partKey(sym), tree = part.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()
    const byKey = new Map(mine.filter(n => n.status === 'live').map(n => [sameKey({ ...n.proteus, by: n.proteus?.by ?? n.resolve_by }), n]))
    const wasOf = new Map(questions.map(q => [q.id, byKey.get(sameKey(q))]).filter(([, w]) => w))
    // His question in the writer's shape; his odds as the odds (no model gives his), each answer's own words its signpost.
    const shaped = questions.map(q => ({ id: q.id, question: q.text, tree, layer: wasOf.get(q.id)?.layer ?? layer, impact: 'medium', given: null,
        options: q.answers.map(a => ({ key: a.id, label: answerLabel(q, a), ends: null })) }))
    const odds = new Map(questions.map(q => [q.id, { p: q.answers.map(a => a.odds), signposts: Object.fromEntries(q.answers.map(a => [a.id, answerLabel(q, a)])),
        resolve_by: q.kind === 'reaction' ? q.on : q.by, lag: null, confidence: 'high', base_rate: null,
        reasoning: q.house_why ? `${q.text} — against the house: ${q.house_why}` : q.text }]))
    const built = toNodes(shaped, odds, today, {
        ids: new Map([...wasOf].map(([qid, w]) => [qid, w.node_id])),
        extra: (s) => {
            const q = questions.find(x => x.id === s.id), was = wasOf.get(s.id)
            const mineP = Object.fromEntries(q.answers.map(a => [a.id, a.odds]))
            return {
                set_by: BY, by: BY, part, about: [sym], uncertainty: 'medium', origin: was?.origin ?? layer,
                asked_on: was?.asked_on ?? today, changed_on: was ? today : null, first_p: was?.first_p ?? mineP, p_raw: mineP,
                proteus: { kind: q.kind, by: q.by, ...(q.on ? { on: q.on } : {}), ...(q.report ? { report: true } : {}), as_of, answers: q.answers.map(a => ({ id: a.id, ...(a.none ? { none: true } : a.chart ? { chart: a.chart, dir: a.dir, level: a.level } : {}) })) },
            }
        },
    })
    // The run says which of his did not pass, and why (one-source.md §2.1: one check for every writer's).
    const nodes = [], links = [], idOf = new Map(), reused = []
    for (const q of questions) {
        const node_id = built.idOf.get(q.id)
        if (!node_id) continue
        if (wasOf.has(q.id)) reused.push(node_id)
        idOf.set(q.id, node_id)
        nodes.push(built.nodes.find(n => n.node_id === node_id))
        for (const o of q.of ?? []) {
            const shift = STRENGTH_SHIFT[o.strength] * (o.direction === 'lowers' ? -1 : 1)
            const base = { shift, lag: null, why: o.why, live: true, by: BY }
            links.push({ ...base, link_id: newId('link'), from: { node_id: o.node_id, option: o.option }, to: { node_id, option: o.answer } })
            links.push({ ...base, link_id: newId('link'), from: { node_id, option: o.answer }, to: { node_id: o.node_id, option: o.option } })
        }
    }
    // Anchors: his numbers as set now, against the sources as they stand.
    const all = [...house.filter(n => !nodes.some(x => x.node_id === n.node_id)), ...nodes]
    return { nodes: nodes.map(n => ({ ...n, anchor: anchorFor(all, links, n.node_id, today) })), links, idOf, reused, dropped: built.dropped }
}

/**
 * His NEW questions written by a run whose setups were then not saved (review 2026-12-07: they stayed live with no doc to
 * grade them, moving the house's): dropped, his links on them out. → `{ ok, reason? }`. Never throws.
 */
export async function withdrawNetwork(ids = [], { symbol }, deps = _deps) {
    if (!ids.length) return { ok: true }
    try {
        const wdb = await deps.write()
        await wdb.collection(CNODES).updateMany({ node_id: { $in: ids }, by: BY }, { $set: { status: 'dropped' } })
        await wdb.collection(PARTS).updateOne({ key: partKey(symbol) }, { $pull: { links: { by: BY, $or: [{ 'from.node_id': { $in: ids } }, { 'to.node_id': { $in: ids } }] } } })
        return { ok: true }
    } catch (err) {
        logger.warn(LOG, 'his unsaved questions could not be withdrawn', { symbol, error: err.message })
        return { ok: false, reason: err.message }
    }
}

const _deps = {
    read: () => situationDb(),
    write: () => situationWriteDb(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * Write his questions (checked, with `of`) into the network → `{ ok, idOf, reused, reason }`: the nodes inserted or
 * re-set, the part's links — his old ones on a re-set node replaced, both ways — and the part created bare when the name
 * has none. `ctx`: symbol, today, as_of, `house` the network's live nodes. Never throws.
 */
export async function writeNetwork(questions = [], { symbol, today, as_of, house = [] }, deps = _deps) {
    if (!questions.length) return { ok: true, idOf: new Map(), reused: [] }
    const sym = up(symbol), key = partKey(sym)
    try {
        const rdb = await deps.read()
        const [part, mine] = await Promise.all([
            rdb.collection(PARTS).findOne({ key }, { projection: { _id: 0, links: 0, scores: 0, scores_prev: 0 } }),
            rdb.collection(CNODES).find({ part: key, by: BY, status: 'live' }, { projection: { _id: 0, review: 0 } }).toArray(),
        ])
        const layer = house.find(n => n.part === key)?.layer ?? MACRO
        const t = toNetwork(questions, { symbol: sym, today, as_of, mine, house, layer })
        const touched = new Set(t.nodes.map(n => n.node_id))
        const wdb = await deps.write()
        for (const n of t.nodes) await wdb.collection(CNODES).replaceOne({ node_id: n.node_id }, n, { upsert: true })
        // A name with no part (or a gone one): a CLOSED bare part — the spread reads closed parts' links, while a closed part
        // is never scored nor its calls frozen (review 2026-12-07: his questions alone kept a part open and scored).
        if (!part || part.status === 'gone') {
            await wdb.collection(PARTS).updateOne({ key }, { $set: { key, kind: 'co', source: 'prometheus', symbol: sym, name: part?.name ?? sym, basket: part?.basket ?? null,
                picked: part?.picked ?? [{ symbol: sym, exposure: 'the company the house covers' }], network: part?.network ?? [], opened_on: part?.opened_on ?? today,
                quiet_weeks: 0, status: 'closed', closed_on: today, closed_why: "only Proteus's questions" }, $setOnInsert: { links: [] } }, { upsert: true })
        }
        // His old links on a re-set node out, his new in — each its own step, never the list re-set (review 2026-12-07:
        // a re-set list erased links Prometheus wrote meanwhile).
        if (touched.size) await wdb.collection(PARTS).updateOne({ key }, { $pull: { links: { by: BY, $or: [{ 'from.node_id': { $in: [...touched] } }, { 'to.node_id': { $in: [...touched] } }] } } })
        if (t.links.length) await wdb.collection(PARTS).updateOne({ key }, { $push: { links: { $each: t.links } } })
        if (t.dropped.length) logger.warn(LOG, 'questions of his refused by the check', { symbol: sym, dropped: t.dropped.map(d => `${d.question}: ${d.note}`) })
        logger.info(LOG, 'his questions in the network', { symbol: sym, written: t.nodes.length - t.reused.length, reused: t.reused.length, links: t.links.length })
        return { ok: true, idOf: t.idOf, reused: t.reused, written: t.nodes.map(n => n.node_id).filter(id => !t.reused.includes(id)), dropped: t.dropped.map(d => ({ question: d.question, note: d.note })) }
    } catch (err) {
        logger.warn(LOG, 'his questions could not be written into the network', { symbol: sym, error: err.message })
        return { ok: false, idOf: new Map(), reused: [], reason: err.message }
    }
}
