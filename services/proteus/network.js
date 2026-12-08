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
import { PARTS, PROTEUS_BY } from '../situation/companyNetDb.js'
import { readCompany, replaceCompany, updateCompany } from '../situation/questionStore.js'
import { newId } from '../situation/model.js'
import { anchorFor, marginal } from '../situation/propagate.js'
import { STRENGTH_SHIFT, linksFor } from '../situation/network.js'
import { addLinks, pullLinks } from '../situation/links.js'
import { MACRO } from '../situation/sectors.js'
import { epsFor } from '../situation/companyEarnings.js'
import { toNodes } from '../situation/odds.js'
import { calibrateAnswers, paramsOf } from '../situation/calibration.js'
import { storyQuestions } from '../situation/events.js'
import { logger } from '../logger.service.js'
import { STOCK } from '../assets/index.js'

const LOG = '[proteusNetwork]'
export const BY = PROTEUS_BY
// A covered name's part: the STOCK's (assets/stock.js — one-source.md §4).
export const partKey = (symbol) => STOCK.partKey(symbol)

const r3 = (x) => Math.round(x * 1000) / 1000
const up = (s) => String(s ?? '').toUpperCase()

/**
 * THE HOUSE'S QUESTIONS ON THE NAME, as he is shown them: the next report's EPS and story questions, the company's known
 * events (the trade's `events` — one-source.md §3.2), then every question the trade rests on — each live one once, named
 * H1, H2, … with its answers and their odds now (through the branch above). An EVENT's question carries `event` — `{ kind,
 * what, on, by }` (the report's EPS: kind report, on its date): his reaction to it is required (model.checkQuestions).
 * `nodes` the network's live questions (the head's and the parts'). → `[{ handle, node_id, question, resolve_by, what,
 * options: [{ key, label, p }], event? }]`. Pure.
 */
export function housePicture(trade, nodes = [], { symbol, report = null } = {}) {
    const sym = up(symbol ?? trade?.symbol)
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const live = (n) => n && n.status === 'live' && n.by !== BY
    const out = [], seen = new Set()
    const add = (n, what, event = null) => {
        if (!live(n) || seen.has(n.node_id)) return
        seen.add(n.node_id)
        // An EVENT's question is named EV1, EV2, …; every other H1, H2, … (2026-12-08: one numbering for both, and he
        // named a plain question as the event he reacts to — 49 of 156 refused hand-ins).
        const handle = event ? `EV${out.filter(x => x.event).length + 1}` : `H${out.filter(x => !x.event).length + 1}`
        out.push({ handle, node_id: n.node_id, question: n.question, resolve_by: n.resolve_by ?? null, what,
            options: (n.options ?? []).filter(o => !o.dormant).map(o => ({ key: o.key, label: o.label, p: r3(marginal(nodes, n.node_id, o.key, byId) ?? o.p ?? 0) })),
            ...(event ? { event } : {}) })
    }
    if (report?.date) {
        // THIS report's EPS question (its date), never last quarter's still open (review 2026-12-07).
        for (const id of epsFor(nodes.filter(n => n.by !== BY), sym, report.date)) add(byId.get(id), `the report's EPS (${report.date})`, { kind: 'report', what: 'the report', on: report.date, by: null })
        for (const id of storyQuestions(sym, report.date, nodes.filter(n => n.by !== BY), trade?.questions ?? [])) add(byId.get(id), `the report's story (${report.date})`)
    }
    // The company's known events (the trade's), each by its question.
    for (const e of trade?.events ?? []) add(byId.get(e.question), `the event: ${e.what} — ${e.on ? `on ${e.on}` : `no day set, by ${e.by}`}`, { kind: e.kind, what: e.what, on: e.on ?? null, by: e.by ?? null })
    for (const id of trade?.questions ?? []) add(byId.get(id), 'the trade rests on it')
    return out
}

/** The house's questions in his first message. Pure. */
export function houseText(picture = [], mine = []) {
    const L = ['THE HOUSE\'S QUESTIONS ON IT — what your questions hang off (`of`), by name. EV… are the EVENTS (a reaction names one in `event`; the report is EV1 when its EPS question is live, or `report: true`); H… are questions, never an event:']
    if (!picture.length) L.push('- none live: your questions stand alone (no `of`).')
    for (const h of picture) L.push(`- ${h.handle} (${h.what}; decided by ${h.resolve_by ?? '—'}): "${h.question}" — ${h.options.map(o => `${o.key} ${Math.round(o.p * 100)}%`).join(' · ')}`)
    if (mine.length) {
        L.push('YOUR QUESTIONS LIVE IN THE NETWORK (asked before — one a name: ask the same again, same kind and day, to keep it; your new odds replace the old):')
        for (const n of mine) L.push(`- "${n.question}" (${n.proteus?.kind}${n.proteus?.on ? ` on ${n.proteus.on}` : n.proteus?.upon ? ' on the day its event is answered' : ''}, by ${n.resolve_by}) — ${n.options.map(o => `${o.key} ${Math.round(o.p * 100)}%`).join(' · ')}`)
    }
    return L.join('\n')
}

/** A question's identity — one a name (the top of this file). Pure. */
export function sameKey(q) {
    if (q.kind === 'reaction') return q.upon ? `reaction|upon:${q.upon}` : `reaction|${q.on}`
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
export function toNetwork(questions = [], { symbol, today, as_of, mine = [], house = [], layer = MACRO, ids = new Map(), judged = null, cal = paramsOf(BY) }) {
    const sym = up(symbol), part = partKey(sym), tree = part.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()
    const byKey = new Map(mine.filter(n => n.status === 'live').map(n => [sameKey({ ...n.proteus, by: n.proteus?.by ?? n.resolve_by }), n]))
    const wasOf = new Map(questions.map(q => [q.id, byKey.get(sameKey(q))]).filter(([, w]) => w))
    // His question in the writer's shape; his odds as the odds (no model gives his), each answer's own words its signpost.
    // A follow-up hangs under his own answer (`under`, parents first — model.checkUnder); each answer's `ends` rides on.
    const shaped = questions.map(q => ({ id: q.id, question: q.text, tree, layer: wasOf.get(q.id)?.layer ?? layer, impact: 'medium',
        given: q.under ? { q: q.under.q, option: q.under.option } : null,
        options: q.answers.map(a => ({ key: a.id, label: answerLabel(q, a), ends: a.ends ?? null })) }))
    // His odds through HIS correction (one-source.md §2.2 — the one calibration step, fitted on his own graded rows; none
    // until he has enough: as written); his raw odds kept beside (`p_raw`).
    const odds = new Map(questions.map(q => [q.id, { p: calibrateAnswers(q.answers.map(a => a.odds), cal), signposts: Object.fromEntries(q.answers.map(a => [a.id, answerLabel(q, a)])),
        resolve_by: q.kind === 'reaction' && q.on ? q.on : q.by, lag: null, confidence: 'high', base_rate: null,
        reasoning: q.house_why ? `${q.text} — against the house: ${q.house_why}` : q.text }]))
    const built = toNodes(shaped, odds, today, {
        ids: new Map([...[...wasOf].map(([qid, w]) => [qid, w.node_id]), ...ids]),
        extra: (s, node) => {
            const q = questions.find(x => x.id === s.id), was = wasOf.get(s.id)
            const mineP = Object.fromEntries(q.answers.map(a => [a.id, a.odds]))
            const published = Object.fromEntries(node.options.map(o => [o.key, o.p]))
            return {
                set_by: BY, by: BY, part, about: [sym], uncertainty: 'medium', origin: was?.origin ?? layer,
                asked_on: was?.asked_on ?? today, changed_on: was ? today : null, first_p: was?.first_p ?? published, p_raw: mineP,
                proteus: { kind: q.kind, by: q.by, ...(q.on ? { on: q.on } : {}), ...(q.upon ? { upon: q.upon } : {}), ...(q.event ? { event: q.event } : {}), ...(q.report ? { report: true } : {}), ...(q.under ? { under: q.under } : {}), as_of, answers: q.answers.map(a => ({ id: a.id, ...(a.none ? { none: true } : a.chart ? { chart: a.chart, dir: a.dir, level: a.level } : {}) })) },
            }
        },
    })
    // The run says which of his did not pass, and why (one-source.md §2.1: one check for every writer's).
    const nodes = [], proposed = [], idOf = new Map(), reused = []
    for (const q of questions) {
        const node_id = built.idOf.get(q.id)
        if (!node_id) continue
        if (wasOf.has(q.id)) reused.push(node_id)
        idOf.set(q.id, node_id)
        nodes.push(built.nodes.find(n => n.node_id === node_id))
        // His `of`: proposals, from the house's answer down to his (one-source.md §6 answer 3: the links model judges them).
        for (const o of q.of ?? []) {
            proposed.push({ link_id: newId('link'), from: { node_id: o.node_id, option: o.option }, to: { node_id, option: o.answer },
                shift: STRENGTH_SHIFT[o.strength] * (o.direction === 'lowers' ? -1 : 1), lag: null, why: o.why, live: true, by: BY, ...(o.required ? { required: true } : {}) })
        }
    }
    // The links: the model's judgment when there is one (judgeOf), else his as proposed; each from the house's down to
    // his with its one exception — the same link back UP (Roy, §6 answer 2), at the same shift.
    const down = judged ? judgeOf(proposed, judged, nodes.map(n => n.node_id)) : proposed.map(({ required, ...l }) => l)
    const hisIds = new Set(nodes.map(n => n.node_id))
    const links = [...down, ...down.filter(l => !hisIds.has(l.from.node_id) && hisIds.has(l.to.node_id))
        .map(l => ({ ...l, link_id: newId('link'), from: l.to, to: l.from, up: true }))]
    // Anchors: his numbers as set now, against the sources as they stand.
    const all = [...house.filter(n => !nodes.some(x => x.node_id === n.node_id)), ...nodes]
    return { nodes: nodes.map(n => ({ ...n, anchor: anchorFor(all, links, n.node_id, today) })), links, proposed, idOf, reused, dropped: built.dropped }
}

/**
 * HIS `of` JUDGED (one-source.md §6 answer 3, Roy: "3b"): the links model's links on his questions (`modelLinks`, among
 * the house's and his) → the links written: each that touches one of his, turned to run from the house's down to his
 * (a link he would send up is the same pair); a link the RULE requires (a report reaction off the report's EPS question,
 * `required`) kept as he proposed when the model gave none between that pair of questions. Pure.
 */
export function judgeOf(proposed = [], modelLinks = [], hisIds = []) {
    const his = new Set(hisIds), out = []
    for (const l of modelLinks) {
        const fromHis = his.has(l.from?.node_id), toHis = his.has(l.to?.node_id)
        if (!fromHis && !toHis) continue
        const x = fromHis && !toHis ? { ...l, from: l.to, to: l.from } : l
        out.push({ ...x, by: BY })
    }
    for (const p of proposed.filter(x => x.required)) {
        const { required, ...l } = p
        if (!out.some(x => x.from.node_id === l.from.node_id && x.to.node_id === l.to.node_id)) out.push(l)
    }
    return out
}

/** His proposals in words, for the links model (`house` and `his` the nodes by id). Pure. */
export function ofNote(proposed = [], byId = new Map(), symbol = '') {
    const label = (n, k) => n?.options?.find(o => o.key === k)?.label ?? k
    const L = [`The NEW questions are the setup analyst's on ${symbol}: each is read on the stock's closes (a price path), so it MOVES ON the house's questions and never moves them. Give the links FROM the house's questions TO his.`,
        'He proposes these — judge each: keep it, change its direction or strength, or leave it out; add any he missed:']
    for (const p of proposed) {
        const f = byId.get(p.from.node_id), t = byId.get(p.to.node_id)
        L.push(`- "${f?.question ?? p.from.node_id}" → ${label(f, p.from.option)} ${p.shift > 0 ? 'raises' : 'lowers'} "${t?.question ?? p.to.node_id}" → ${label(t, p.to.option)} (${Object.entries(STRENGTH_SHIFT).find(([, v]) => v === Math.abs(p.shift))?.[0] ?? 'small'})${p.why ? ` — ${p.why}` : ''}`)
    }
    if (!proposed.length) L.push("- none: link them to the house's questions only where an answer clearly moves his.")
    return L.join('\n')
}

/**
 * His NEW questions written by a run whose setups were then not saved (review 2026-12-07: they stayed live with no doc to
 * grade them, moving the house's): dropped, his links on them out. → `{ ok, reason? }`. Never throws.
 */
export async function withdrawNetwork(ids = [], { symbol }, deps = _deps) {
    if (!ids.length) return { ok: true }
    try {
        const wdb = await deps.write()
        await updateCompany({ node_id: { $in: ids }, by: BY }, { status: 'dropped' }, { db: wdb, many: true })
        await pullLinks(wdb, partKey(symbol), { by: BY, nodeIds: ids })
        return { ok: true }
    } catch (err) {
        logger.warn(LOG, 'his unsaved questions could not be withdrawn', { symbol, error: err.message })
        return { ok: false, reason: err.message }
    }
}

const _deps = {
    read: () => situationDb(),
    write: () => situationWriteDb(),
    // The links model (network.linksFor — the house's, Opus) judging his `of` (one-source.md §6 answer 3).
    links: (nodes, ids, note) => linksFor(nodes, ids, [], { note }),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * Write his questions (checked, with `of`) into the network → `{ ok, idOf, reused, reason, links, cost_usd }`: the nodes
 * inserted or re-set, the part's links — his `of` JUDGED by the links model (judgeOf; the rule's required link kept; his
 * as proposed when the call fails), through THE ONE LINK WRITER (situation/links.js), his old ones on a re-set node out —
 * and the part created bare when the name has none. `ctx`: symbol, today, as_of, `house` the network's live nodes. Never
 * throws.
 */
export async function writeNetwork(questions = [], { symbol, today, as_of, house = [] }, deps = _deps) {
    if (!questions.length) return { ok: true, idOf: new Map(), reused: [] }
    const sym = up(symbol), key = partKey(sym)
    try {
        const rdb = await deps.read()
        const [part, mine] = await Promise.all([
            rdb.collection(PARTS).findOne({ key }, { projection: { _id: 0, links: 0, scores: 0, scores_prev: 0, scores_week: 0 } }),
            readCompany({ parts: [key], by: BY }, { db: rdb, projection: { review: 0 } }),
        ])
        const layer = house.find(n => n.part === key)?.layer ?? MACRO
        const first = toNetwork(questions, { symbol: sym, today, as_of, mine, house, layer })
        // The links model judges his `of` among his questions and the house's on the name (the ones he hangs off, the
        // name's own part's); a failed call leaves his as proposed, said.
        const named = new Set([...first.proposed.map(l => l.from.node_id)])
        const around = house.filter(n => n.status === 'live' && (named.has(n.node_id) || n.part === key) && n.by !== BY)
        const byId = new Map([...around, ...first.nodes].map(n => [n.node_id, n]))
        let judged = null, cost_usd = 0
        if (first.nodes.length && around.length) {
            const r = await Promise.resolve().then(() => deps.links([...around, ...first.nodes], first.nodes.map(n => n.node_id), ofNote(first.proposed, byId, sym))).catch(err => ({ ok: false, reason: err.message }))
            cost_usd = r?.cost_usd ?? 0
            if (r?.ok) judged = r.links ?? []
            else logger.warn(LOG, 'his links not judged: written as he proposed', { symbol: sym, reason: r?.reason ?? 'the links call failed' })
        }
        const t = judged ? toNetwork(questions, { symbol: sym, today, as_of, mine, house, layer, ids: first.idOf, judged }) : first
        const touched = new Set(t.nodes.map(n => n.node_id))
        const wdb = await deps.write()
        for (const n of t.nodes) await replaceCompany(n, { db: wdb })
        // A name with no part (or a gone one): a CLOSED bare part — the spread reads closed parts' links, while a closed part
        // is never scored nor its calls frozen (review 2026-12-07: his questions alone kept a part open and scored).
        if (!part || part.status === 'gone') {
            await wdb.collection(PARTS).updateOne({ key }, { $set: { key, kind: 'co', source: 'prometheus', symbol: sym, name: part?.name ?? sym, basket: part?.basket ?? null,
                picked: part?.picked ?? [{ symbol: sym, exposure: 'the company the house covers' }], network: part?.network ?? [], opened_on: part?.opened_on ?? today,
                quiet_weeks: 0, status: 'closed', closed_on: today, closed_why: "only Proteus's questions" }, $setOnInsert: { links: [] } }, { upsert: true })
        }
        // His old links on a re-set node out, his new in — each its own step, never the list re-set (review 2026-12-07:
        // a re-set list erased links Prometheus wrote meanwhile), the new through the one writer.
        await pullLinks(wdb, key, { by: BY, nodeIds: [...touched] })
        const added = await addLinks(wdb, key, t.links, { nodes: [...house, ...t.nodes], by: BY })
        if (added.refused.length) logger.info(LOG, 'links refused by the writer', { symbol: sym, refused: added.refused.map(r => r.reason) })
        if (t.dropped.length) logger.warn(LOG, 'questions of his refused by the check', { symbol: sym, dropped: t.dropped.map(d => `${d.question}: ${d.note}`) })
        logger.info(LOG, 'his questions in the network', { symbol: sym, written: t.nodes.length - t.reused.length, reused: t.reused.length, proposed: first.proposed.length, links: added.added.length, judged: Boolean(judged) })
        return { ok: true, idOf: t.idOf, reused: t.reused, written: t.nodes.map(n => n.node_id).filter(id => !t.reused.includes(id)), dropped: t.dropped.map(d => ({ question: d.question, note: d.note })),
            links: { proposed: first.proposed.length, written: added.added.length, judged: Boolean(judged) }, cost_usd }
    } catch (err) {
        logger.warn(LOG, 'his questions could not be written into the network', { symbol: sym, error: err.message })
        return { ok: false, idOf: new Map(), reused: [], reason: err.message, cost_usd: 0 }
    }
}
