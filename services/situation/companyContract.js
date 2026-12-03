// THE COMPANY CONTRACT (Roy, 2026-12-03: "I want the up and down questions in companies"; situation-network-layers.md
// §8.10). The coverage contract one level down (coverage.js, contract.js): every company a part PICKS holds four places —
// a path that can make it WIN and one that can make it LOSE against its own industry, by a MEDIUM or LARGE effect, NEAR
// (the effect starts within 6 months) and FAR (6–24) — filled by a live question of the part, or by a main branch mapped
// onto it (`part.network`). Its odds do not matter: the contract is about what is ASKED.
//
// One pass (fillCompanyContract), at a part's build and at its weekly grow:
//   1. the places counted (code); nothing empty → no call;
//   2. ONE Sonnet call (prompts/situation_company_contract.md) answers every empty place: an EXISTING question of the part,
//      a NEW one, or QUIET with a reason;
//   3. the new questions: the network's odds (their chain shown), nodes under their branch, the company mapping
//      (companyParts.mapPart, relative to each company's industry);
//   4. the places counted again: a claim the mapping did not bear out is MAPPED SMALLER — recorded with the question's
//      mapping of that code, not asked again while it holds (coverage.heldSmaller), as the network's contract does.
// A QUIET place is held QUIET_DAYS (the network's own contract asks again each weekly; a part's weekly pass would pay a call
// a week for the same honest quiet). The contract's questions are marked `contract: true` and sit BESIDE the part's own
// limit (as the EPS question does): at most CONTRACT_NEW a pass and CONTRACT_LIVE live. Nothing is saved here.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callAnthropicStructured } from '../../providers/anthropic.provider.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { modelFor } from './testModel.js'
import { giveOdds, toNodes } from './odds.js'
import { nodesAsQuestions } from './grow.js'
import { sameQuestion } from './trees.js'
import { placesOf, emptyPlaces, placeKey, heldSmaller, effectSig, SIDES, WINDOWS } from './coverage.js'
import { isEps } from './companyEarnings.js'
import { PART_MODEL, PART_EFFORT, COMPANY_LEVEL, companyCode, readingSchema, shapeCompanyQuestion, withWritten, mapPart, ancestors, partBranches, partLayer, partText } from './companyParts.js'

const LOG = '[situation.companyContract]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_company_contract.md'), LOG)

/** New contract questions a part writes at most in one pass, by kind. */
export const CONTRACT_NEW = Object.freeze({ ind: 6, theme: 6, co: 4 })
/** Live contract questions a part holds at most, by kind (beside its own limit). */
export const CONTRACT_LIVE = Object.freeze({ ind: 12, theme: 12, co: 8 })
/** A place the model called quiet is not asked again for this many days. */
export const QUIET_DAYS = 28
/** The branches the call is shown to hang a new question under, at most. */
export const CONTRACT_BRANCHES = 24

const _deps = {
    call: (args) => callAnthropicStructured(args), system: () => _prompt(),
    odds: (o) => giveOdds(o), map: (nodes, targets, o) => mapPart(nodes, targets, o),
}
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const pct = (p) => `${Math.round((p ?? 0) * 100)}%`
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
/** A contract question (beside the part's limit). Pure. */
export const isContract = (n) => n?.contract === true

/** The part's companies as the contract's targets (`C_` codes). Pure. */
export function companyTargets(companies) {
    return companies.map(c => ({ code: companyCode(c.symbol), name: c.name ?? c.symbol, level: COMPANY_LEVEL }))
}

/**
 * The main branches mapped onto the part's companies (`part.network`) as nodes whose options carry only those effects —
 * the places count them as paths, like the part's own questions. Live head nodes only. Pure.
 */
export function networkAsNodes(network = [], head) {
    const byId = new Map((head?.nodes ?? []).filter(n => n.status === 'live').map(n => [n.node_id, n]))
    const fx = new Map()
    for (const b of network) { if (!byId.has(b.node_id)) continue; fx.set(`${b.node_id}|${b.option}`, b.effects ?? []) }
    const ids = [...new Set(network.map(b => b.node_id).filter(id => byId.has(id)))]
    return ids.map(id => { const n = byId.get(id); return { ...n, options: n.options.map(o => ({ ...o, effects: fx.get(`${id}|${o.key}`) ?? [] })) } })
}

/** Every place of the part's companies → `Map(placeKey → Set(node_id))`, over its questions and the main branches mapped on. Pure. */
export function companyPlaces(part, nodes, head, targets, asOf) {
    return placesOf([...nodes.filter(n => n.part === part.key), ...networkAsNodes(part.network, head)], targets, asOf)
}

/**
 * The places NOT to ask this pass → `Set(placeKey)`: quiet within QUIET_DAYS, and mapped smaller while the question's
 * mapping of that code holds (coverage.heldSmaller). `held`: the part's stored `contract`. Pure.
 */
export function heldPlaces(held, nodes, asOf) {
    const out = new Set()
    for (const q of held?.quiet ?? []) if (q.on && q.on > addDays(asOf, -QUIET_DAYS)) out.add(placeKey(q.code, q.side, q.window))
    for (const s of heldSmaller(held?.smaller ?? [], nodes)) out.add(placeKey(s.code, s.side, s.window))
    return out
}

export function contractSchema() {
    return { type: 'object', additionalProperties: false, required: ['places', 'questions'], properties: {
        places: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['code', 'side', 'window', 'answer', 'question', 'why'], properties: {
            code: { type: 'string' }, side: { type: 'string', enum: SIDES.map(([s]) => s) }, window: { type: 'string', enum: [...WINDOWS] },
            answer: { type: 'string', enum: ['existing', 'new', 'quiet'] }, question: { type: ['integer', 'null'] }, why: { type: 'string' } } } },
        questions: readingSchema().properties.questions } }
}

const SIDE_WORD = { win: 'WIN (up)', lose: 'LOSE (down)' }, WINDOW_WORD = { near: 'NEAR (starts within 6 months)', far: 'FAR (starts 6–24 months out)' }

/** The call's user turn: the part, its companies, its questions, the branches to hang under, the empty places. Pure. */
export function contractPrompt(part, { asOf, companies, own, branches, empty, room }) {
    return [`AS-OF DATE: ${asOf}. THE PART: ${part.key}.`, clean(part.why, 800), '',
        `THE COMPANIES (${companies.length}; code, facts, exposure):`, ...companies.map(c => `- ${companyCode(c.symbol)}: ${c.fact}; exposure — ${c.exposure ?? 'unclear'}`), '',
        `THE PART'S QUESTIONS (${own.length}; \`existing\` = the number):`,
        ...(own.length ? own.map((n, i) => `${i + 1}. ${n.question} — ${n.options.map(o => `${o.label} ${pct(o.p)}`).join(' / ')}${n.resolve_by ? ` (by ${n.resolve_by})` : ''}`) : ['(none)']), '',
        `THE BRANCHES A NEW QUESTION MAY HANG UNDER (${branches.length}; \`under\` = the number):`,
        ...(branches.length ? branches.map((b, i) => `${i + 1}. "${b.question}" → ${b.label} (${pct(b.p)})`) : ['(none: every question stands alone)']), '',
        `THE EMPTY PLACES (${empty.length}):`, ...empty.map(p => `- ${p.code} (${p.name}): ${SIDE_WORD[p.side]}, ${WINDOW_WORD[p.window]}`), '',
        `Answer EVERY place. At most ${room} new questions.`].join('\n')
}

/**
 * The call's answer → `{ asked (writer's shape), claims: [{ code, side, window, id | node_id }], quiet: [{ code, side,
 * window, why, on }] }`. Only the empty places' answers; a new question shaped by the part's rules (about the part's
 * companies, 2–4 options, under a listed branch or alone, no EPS) and not one the part asks already; at most `room`. Pure.
 */
export function readContract(data, part, { empty, own, branches, pickedSet, layer, room, asOf }) {
    const open = new Set(empty.map(p => placeKey(p.code, p.side, p.window)))
    const pseudo = branches.map(b => ({ node_id: b.node_id, option: b.option }))
    const asked = [], idOfNum = new Map()
    for (const [i, q] of (data?.questions ?? []).entries()) {
        if (asked.length >= room) break
        // `about` as symbols: the places name companies by code, and the model may echo it (dev, 2026-12-03: every
        // question of QUBT's dry run came back about "C_QUBT" and was dropped).
        const bare = { ...q, about: (q?.about ?? []).map(x => String(x ?? '').replace(/^C_/i, '')) }
        const s = shapeCompanyQuestion(bare, `${part.key}#k${i + 1}`, part, { branches: pseudo, pickedSet, layer })
        if (!s || [...own, ...asked].some(x => sameQuestion(x, s))) continue
        asked.push(s)
        idOfNum.set(i + 1, s.id)
    }
    const claims = [], quiet = [], seen = new Set()
    for (const p of data?.places ?? []) {
        const k = placeKey(p.code, p.side, p.window)
        if (!open.has(k) || seen.has(k)) continue
        seen.add(k)
        if (p.answer === 'quiet') { const why = clean(p.why, 240); if (why) quiet.push({ code: p.code, side: p.side, window: p.window, why, on: asOf }); continue }
        if (p.answer === 'new' && idOfNum.has(p.question)) claims.push({ code: p.code, side: p.side, window: p.window, id: idOfNum.get(p.question) })
        else if (p.answer === 'existing' && own[p.question - 1]) claims.push({ code: p.code, side: p.side, window: p.window, node_id: own[p.question - 1].node_id })
    }
    return { asked, claims, quiet }
}

/**
 * ONE contract pass on a part → `{ ok, added (new nodes, mapped, `contract: true`), contract (the part's record: `{ on,
 * places, filled, empty, quiet, smaller }`), extra_usd (the odds' cost; the calls are booked through `onUsage`), gaps }`.
 * `nodes`: the part's questions (live and answered) as they stand, new ones of this week included; `companies`: the picked
 * ones `{ symbol, name, basket, exposure, fact }`; `docs` symbol → look document (the odds' base rates). Never throws.
 */
export async function fillCompanyContract(part, nodes, { asOf, head, companies, docs = new Map(), names = new Map(), onUsage = () => {} }) {
    const gaps = []
    let extra = 0
    const targets = companyTargets(companies)
    const record = (places, quiet, smaller) => {
        const said = heldPlaces({ quiet, smaller }, [...nodes, ...added], asOf)
        const empty = emptyPlaces(places, targets).filter(p => !said.has(placeKey(p.code, p.side, p.window)))
        const total = targets.length * SIDES.length * WINDOWS.length
        return { on: asOf, places: total, filled: total - emptyPlaces(places, targets).length, empty: empty.map(({ code, side, window }) => ({ code, side, window })), quiet, smaller }
    }
    let added = []
    const held = part.contract ?? null
    const keptQuiet = (held?.quiet ?? []).filter(q => q.on && q.on > addDays(asOf, -QUIET_DAYS))
    const keptSmaller = heldSmaller(held?.smaller ?? [], nodes)
    try {
        if (!targets.length) return { ok: true, added, contract: null, extra_usd: 0, gaps }
        const places = companyPlaces(part, nodes, head, targets, asOf)
        const said = heldPlaces(held, nodes, asOf)
        const empty = emptyPlaces(places, targets).filter(p => !said.has(placeKey(p.code, p.side, p.window)))
        const liveContract = nodes.filter(n => n.part === part.key && n.status === 'live' && isContract(n)).length
        const room = Math.max(0, Math.min(CONTRACT_NEW[part.kind] ?? 4, (CONTRACT_LIVE[part.kind] ?? 8) - liveContract))
        if (!empty.length) return { ok: true, added, contract: record(places, keptQuiet, keptSmaller), extra_usd: 0, gaps }

        const own = nodes.filter(n => n.part === part.key && n.status === 'live' && !isEps(n))
        const ownBranches = own.flatMap(n => n.options.map(o => ({ node_id: n.node_id, option: o.key, question: n.question, label: o.label, p: o.p })))
        const branches = [...ownBranches, ...partBranches(part, head)].slice(0, CONTRACT_BRANCHES)
        const pickedSet = new Set(companies.map(c => c.symbol)), layer = partLayer(part, companies)
        const res = await _deps.call({ model: modelFor(PART_MODEL), effort: PART_EFFORT, systemPrompt: _deps.system(), user: contractPrompt(part, { asOf, companies, own, branches, empty, room }), schema: contractSchema(), onUsage })
        if (!res?.data) return { ok: false, reason: `${part.key}: the contract call gave no answer`, added, contract: record(places, keptQuiet, keptSmaller), extra_usd: 0, gaps }
        const r = readContract(res.data, part, { empty, own, branches, pickedSet, layer, room, asOf })
        const quiet = [...keptQuiet, ...r.quiet]
        const smaller = [...keptSmaller]
        let idOf = new Map()
        if (r.asked.length) {
            // The odds on the new questions only, their chain shown (the part's questions and the main ones above them).
            const above = ancestors([...r.asked, ...own.filter(n => n.given).map(n => ({ given: { q: n.given.node_id } }))], head)
            const shown = [...above, ...nodes.filter(n => n.part === part.key)]
            const text = partText(clean(part.why, 1200), companies, new Map(companies.map(c => [c.symbol, c.fact])), docs)
            const o = await _deps.odds({ text, questions: [...nodesAsQuestions(shown, asOf), ...r.asked], asOf, only: new Set(r.asked.map(q => q.id)) })
            extra += o.cost_usd ?? 0
            if (!o.ok) gaps.push(`${part.key}: the contract's ${r.asked.length} questions got no odds (${o.reason ?? 'no answer'})`)
            else {
                gaps.push(...(o.gaps ?? []))
                const made = toNodes(r.asked, o.odds, asOf, { known: new Map(shown.map(n => [n.node_id, n])) })
                idOf = made.idOf ?? new Map()
                if (made.nodes.length) {
                    const fresh = withWritten(made.nodes, r.asked, part.key).map(n => ({ ...n, contract: true }))
                    const m = await _deps.map(fresh, companies, { head, above: shown, branches: [], names, onUsage })
                    if (!m.ok) gaps.push(`${part.key}: the contract's questions were not mapped (${m.reason}); they are not kept`)
                    else added = m.nodes
                }
            }
        }
        // The claims against the mapping: one not borne out is MAPPED SMALLER (held while that mapping holds).
        const after = companyPlaces(part, [...nodes, ...added], head, targets, asOf)
        const byId = new Map([...nodes, ...added].map(n => [n.node_id, n]))
        for (const c of r.claims) {
            const id = c.node_id ?? idOf.get(c.id) ?? null, n = id ? byId.get(id) : null
            if (!n || after.get(placeKey(c.code, c.side, c.window))?.has(id)) continue
            if (!smaller.some(s => placeKey(s.code, s.side, s.window) === placeKey(c.code, c.side, c.window))) smaller.push({ code: c.code, side: c.side, window: c.window, node_id: id, question: n.question, sig: effectSig(n, c.code) })
        }
        const contract = record(after, quiet, smaller)
        logger.info(LOG, `${part.key}: the contract — ${empty.length} empty, ${added.length} new question(s), ${r.quiet.length} quiet, ${contract.empty.length} still empty`)
        return { ok: true, added, contract, extra_usd: extra, gaps }
    } catch (err) {
        logger.warn(LOG, `${part.key}: the contract failed`, { error: err.message })
        return { ok: false, reason: `${part.key}: the contract failed: ${err.message}`, added: [], contract: null, extra_usd: extra, gaps }
    }
}
