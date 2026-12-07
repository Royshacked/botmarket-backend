// A USER'S QUESTION BUILT INTO THE HOUSE'S NETWORK (docs/design/forecast-questions.md §3–§4; Roy, 2026-11-29). The
// Forecast mode's build: what its desk's turn runs (desks/forecast.desk.js) and what its Confirm saves.
//
// AN EVENT (§4) — the network's own steps on ONE question, nothing new:
//   1. FRAME it (Sonnet): 2–4 answers that cover what can happen, rough odds, its layer, the industries / themes it may
//      move, how far out — checked by grow.shapeQuestion (its refusals: "does an industry beat the market", 2–4 answers);
//   2. ODDS the house way (odds.giveOdds, `only` it: three runs that must agree, the network's text around it);
//   3. a NODE (odds.toNodes), its EFFECTS (odds.mapTrees) and its LINKS to the rest (network.linksFor);
//   4. a PREVIEW of what it changes: the latest run with it, spread (propagate) and re-scored — the summary says which
//      industries' and themes' calls move.
// The DRAFT is only the new question, its links and its odds' forecasts — small enough for the session. CONFIRM
// (saveUserQuestion) applies it to the latest run THEN (a weekly that ran meanwhile is built on, not overwritten) and saves
// a new run, kind 'question', the run's date kept (the weekly's schedule reads it). A user's question keeps its own
// places beside the caps (layers.USER_CAP, the oldest out) and goes on Roy's review card (§6 3).
//
// A COMPANY (§3) — a ONE-COMPANY PART opened on demand (the company layer's own builder, companyParts.buildPart, on a
// synthetic `co:SYM` part whose opening is the user's question): its shortlist (the company and its largest peers), the
// reading, 2–4 questions of its own with odds, mapped and linked; previewed — the company's call near and far. CONFIRM
// writes the part and its questions (the weekly runParts opens none of its own since 2026-12-05) and the read is fresh at
// once. The company layer looks only at liquid names (companyLook MIN_CAP, $1M a day): a name outside it is said so.
// USER_CAP of a user's parts, the oldest closed first.
//
// PROD WRITES TO DEV (§5): the saves go through sourceDb.situationWriteDb — on a reader the source, writable, for this
// path only.
//
// CONFIRM'S TIME (Roy, 2026-12-03: the QUBT Confirm "failed because of exceeded timeout" — it had saved; the screen's 30 s
// ran out first). From the laptop to dev's database the company look read WHOLE was 140 s (2,788 documents, 12 MB), a whole
// run 12 s, the head's fresh read 13 s, and the Confirm did all three. Now: the look is read for the names it needs only
// (the company and its basket at the build, the picked ones at the save); the run is read KEPT; the Confirm re-scores only
// when the head moved since the build (else the build's rows stand); and the head view is told to read afresh WITHOUT
// waiting for it (the next reader pays it).
//
//   buildUserQuestion({ question, by, check, userId })  → `{ ok: true, draft, summary, cost_usd }` or `{ ok: false, reason }`
//   saveUserQuestion(draft)                             → `{ ok: true, run_id }` or `{ ok: false, reason }`
// Neither throws.

import { callAnthropicStructured } from '../../providers/anthropic.provider.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { shapeQuestion, nodesAsQuestions } from './grow.js'
import { giveOdds, toNodes, mapTrees } from './odds.js'
import { linksFor } from './network.js'
import { effectsFromNodes } from './build.js'
import { wouldBeEntries } from './industries.js'
import { userOut, withDescendants, capDrop } from './layers.js'
import { growText } from './update.js'
import { listThemes } from './themes.js'
import { longStatus } from './horizon.js'
import { latestRun, readRunKept, saveRun, getBusy } from './store.js'
import { carriedStats } from './model.js'
import { buildPart, scoreParts, PARTS } from './companyParts.js'
import { readCompany, insertCompany, HEAVY } from './questionStore.js'
import { LOOK } from './companyLook.js'
import { readHead } from './networkView.js'
import { situationWriteDb, situationDb } from './sourceDb.js'
import { readCompanyNet, spreadSide, scoreWithCompanies, EMPTY_NET } from './companyNet.js'
import { writeStories } from './companyStory.js'
/** Users' company parts READ weekly at once (cost, not content — one-source.md §5b): past it the oldest part closes; its
 *  questions run on until they are answered. Was layers.USER_CAP, which no longer cuts users' questions. */
export const USER_PARTS = 10
import { SECTORS, MACRO } from './sectors.js'
import { testModel } from './testModel.js'
import { epsTaken } from './companyEarnings.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.userQuestion]'
export const FRAME_MODEL = 'claude-sonnet-5-5', FRAME_EFFORT = 'medium'
/** A move in a call's odds the summary names (5 points). */
export const MOVE_SHOWN = 0.05
const LEVELS = ['low', 'medium', 'high']
const pct = (p) => `${Math.round((p ?? 0) * 100)}%`
const today = () => new Date().toISOString().slice(0, 10)

export function frameSchema() {
    const str = { type: 'string' }
    return { type: 'object', additionalProperties: false, required: ['refuse', 'question', 'layer', 'options', 'status_quo', 'impact', 'uncertainty', 'why', 'industries', 'months'], properties: {
        refuse: { type: ['string', 'null'], description: 'null, or why this cannot be a forecast question' },
        question: str, layer: { type: 'string', enum: [MACRO, ...SECTORS.map(s => s.code)] },
        options: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'label', 'rough'], properties: { key: str, label: str, rough: { type: 'integer' } } } },
        status_quo: { type: ['string', 'null'], description: 'the key of the answer that means nothing changes from today, or null' },
        impact: { type: 'string', enum: LEVELS }, uncertainty: { type: 'string', enum: LEVELS }, why: str,
        industries: { type: 'array', items: str }, months: { type: 'integer' },
    } }
}

export const FRAME_SYSTEM = `You turn a user's question into a question of the house's forecasting network. The network asks questions about what happens next — each decided by a date, with 2–4 answers that between them cover what can happen — and scores industries and themes over the answers.
Write ONE question from the user's:
- "question": plain, one event, decided by a date ("Does the Fed cut its rate at any meeting by June 30, 2027?"). Keep the user's event and, when they gave one, their date or threshold. A "what happens to X if Y" question asks Y — whether it happens — and names X among the industries it moves.
- "options": 2–4 answers that cover what can happen, each with a short snake_case "key", a "label" and a "rough" chance in whole percent (they need not sum to 100).
- "status_quo": the key of the answer that means NOTHING CHANGES from today (no cut, no recession, the truce holds as it is), or null when every answer is a change. That answer moves nothing: the forecast already stands on today.
- "layer": "macro" for the economy, policy, geopolitics, markets; else the GICS sector code it is about.
- "impact" (how much it moves industries) and "uncertainty" (how open it is): low / medium / high.
- "why": one line on why it matters for markets.
- "industries": the codes from THE INDUSTRIES AND THEMES list it may move, most moved first (up to 8).
- "months": how many months until it is decided.
- "refuse": null — unless it cannot be a question of the network: whether an industry or the market beats another (that is what the network forecasts), nothing that could ever be decided by a date, or advice. Then say why in one line and fill the rest as best you can.
Only what is given.`

/** The framing call's user turn. Pure. */
export function framePrompt(question, by, asOf, targets) {
    return [`TODAY: ${asOf}.`, `THE USER'S QUESTION: ${String(question).trim()}`, by ? `DECIDED BY: ${by} (the user's choice)` : 'DECIDED BY: the house sets the date.', '',
        'THE INDUSTRIES AND THEMES (code — name):', ...targets.map(t => `${t.code} — ${t.name}`)].join('\n')
}

const _deps = {
    // The save writes through the narrow write (on prod: dev's network). A run is read KEPT (store.readRunKept): a whole
    // run is ~12 s from prod to dev's database, and the build and its Confirm read the same one (CONFIRM'S TIME, below).
    latest: () => latestRun(), read: (id) => readRunKept(id), save: (b) => saveRun(b, { db: () => situationWriteDb(), now: () => new Date().toISOString() }), busy: () => getBusy(), themes: () => listThemes({ status: 'live' }),
    readDb: () => situationDb(), writeDb: () => situationWriteDb(), buildPart: (part, o) => buildPart(part, o), fresh: () => readHead(undefined, { fresh: true }),
    call: (args) => callAnthropicStructured(args), odds: (args) => giveOdds(args), map: (nodes, inds, extra) => mapTrees(nodes, inds, extra),
    links: (nodes, ids) => linksFor(nodes, ids, []),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    now: () => today(),
    companies: () => readCompanyNet(),
    stories: (part, nodes, head, asOf, o) => writeStories(part, nodes, head, asOf, o),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/** The run's scoring targets as the scorer and the mapping take them (an override's shape, with the themes'). Pure. */
export function targetsOf(run) {
    return (run?.industries ?? []).map(r => ({ code: r.code, name: String(r.name).replace(/ \(theme\)$/, ''), level: r.level, ...(r.level === 'theme' ? { theme: r.theme ?? r.code } : {}) }))
}

/**
 * The latest run with the user's question in it → `{ nodes, links, industries, userDrops, spread }`. The question (and
 * its links to nodes still live) added; users' questions past USER_CAP out, the oldest first, with what hangs under them;
 * the new node anchored, everything spread and re-scored on the run's date, the company questions (`co`) beside the
 * network as fixed sources. Pure.
 */
export function applyQuestion(prev, draft, co = EMPTY_NET) {
    const asOf = prev.run.as_of
    let nodes = [...(prev.nodes ?? []).filter(n => n.node_id !== draft.node.node_id), draft.node]
    const out = new Set(withDescendants(nodes, [...userOut(nodes).keys()]))
    const userDrops = nodes.filter(n => out.has(n.node_id)).map(n => ({ ...capDrop(n, 'cap', asOf), note: `a user's question, moved out: the ${out.size > 1 ? 'users\' places' : 'users\' places'} were full on ${asOf} (the oldest goes first)` }))
    nodes = nodes.filter(n => !out.has(n.node_id))
    const ids = new Set(nodes.map(n => n.node_id))
    let links = [...(prev.links ?? []), ...(draft.links ?? [])].filter(l => ids.has(l.from.node_id) && ids.has(l.to.node_id))
    // Spread with the company questions beside the network (`co`: companyNet.readCompanyNet's; layers §8.9).
    const spread = spreadSide(nodes, links, co.nodes, co.links, { anchorIds: ids.has(draft.node.node_id) ? [draft.node.node_id] : [], asOf })
    nodes = spread.nodes
    const inds = targetsOf(prev)
    const effects = effectsFromNodes(nodes)
    const prevRow = new Map((prev.industries ?? []).map(r => [String(r.code), r]))
    const industries = scoreWithCompanies(nodes, links, co, effects, inds, { asOf })
        .map(r => ({ ...r, early_warning: prevRow.get(String(r.code))?.early_warning ?? [] }))
    return { nodes, links, industries, userDrops, spread }
}

/** What the question changes in the calls, near and far → `[{ name, window, from, to }]`, biggest first. Pure. */
export function callMoves(before = [], after = []) {
    const was = new Map(before.map(r => [String(r.code), r]))
    const moves = []
    for (const r of after) {
        const b = was.get(String(r.code))
        if (!b || r.level === 'market') continue
        for (const w of ['near', 'far']) {
            const x = w === 'near' ? b : b.far, y = w === 'near' ? r : r.far
            if (!x || !y) continue
            const dw = (y.p_win ?? 0) - (x.p_win ?? 0), dl = (y.p_lose ?? 0) - (x.p_lose ?? 0)
            if (Math.max(Math.abs(dw), Math.abs(dl)) >= MOVE_SHOWN) moves.push({ name: String(r.name).replace(/ \(theme\)$/, ' (theme)'), window: w, win: [x.p_win, y.p_win], lose: [x.p_lose, y.p_lose], by: Math.max(Math.abs(dw), Math.abs(dl)) })
        }
    }
    return moves.sort((a, b) => b.by - a.by)
}

/** The build's summary — the question, its answers with the house's odds, what each moves, what it changes. Pure. */
export function summaryText(node, moves, names = new Map()) {
    const opt = (o) => `- ${o.label}: ${pct(o.p)}${(o.effects ?? []).length ? ` — moves ${(o.effects ?? []).slice(0, 5).map(e => `${names.get(String(e.code)) ?? e.code} ${e.direction === 'up' ? '↑' : '↓'}`).join(', ')}` : ''}`
    return [`**${node.question}**${node.resolve_by ? ` — decided by ${node.resolve_by}` : ''}`, '', "The house's odds:", ...node.options.map(opt),
        node.reasoning ? `\nWhy: ${String(node.reasoning).slice(0, 500)}` : null,
        moves.length ? `\nWhat it changes in the forecast:\n${moves.slice(0, 6).map(m => `- ${m.name} (${m.window === 'near' ? 'next 6 months' : '6–24 months'}): win ${pct(m.win[0])} → ${pct(m.win[1])}, lose ${pct(m.lose[0])} → ${pct(m.lose[1])}`).join('\n')}` : '\nIt moves no call by 5 points or more on its own.',
        "\nConfirm puts it into the house's forecast — it is moved by the news each week and graded when it is decided."].filter(x => x !== null).join('\n')
}

async function buildEvent({ question, by, userId }, deps) {
    let cost = 0, payer = null
    try { payer = await deps.payer() } catch { /* unbooked */ }
    const onUsage = (usage, m) => { cost += calcCost(m, usage); if (payer) deps.record(payer, m, usage).catch(() => {}) }
    const head = await deps.latest()
    if (!head) return { ok: false, reason: 'the house has no forecast yet' }
    const prev = await deps.read(head.run_id)
    const on = deps.now()
    const targets = targetsOf(prev)
    const names = new Map(targets.map(t => [String(t.code), t.name]))
    // 1. Frame it.
    const fr = await deps.call({ model: testModel() ?? FRAME_MODEL, effort: FRAME_EFFORT, systemPrompt: FRAME_SYSTEM, user: framePrompt(question, by, on, targets), schema: frameSchema(), onUsage })
    const f = fr?.data
    if (!f) return { ok: false, reason: 'the question could not be framed', cost_usd: cost }
    if (f.refuse) return { ok: false, reason: String(f.refuse).slice(0, 240), cost_usd: cost }
    const shaped = shapeQuestion(f, new Set(targets.map(t => String(t.code))))
    if (shaped.refused) return { ok: false, reason: shaped.refused, cost_usd: cost }
    if ((prev.nodes ?? []).some(n => n.status === 'live' && n.question.trim().toLowerCase() === shaped.question.toLowerCase())) return { ok: false, reason: 'the house asks this already', cost_usd: cost }
    const asked = { id: 'user_q', ...shaped, tree: `user_${on}_${Math.random().toString(36).slice(2, 7)}`, role: null, role_of: null, given: null, answered: null }
    // 2. Odds the house way, the network's text around it.
    const themes = await Promise.resolve(deps.themes()).catch(() => [])
    const text = growText(prev, prev.nodes ?? [], [], on, names, themes)
    const ask = () => deps.odds({ text, questions: [...nodesAsQuestions(prev.nodes ?? [], on), asked], asOf: on, only: new Set([asked.id]) })
    let od = await ask()
    cost += od.cost_usd ?? 0
    // One retry when they come back empty (the company build's flake, 2026-11-29).
    if (!od.ok) { od = await ask(); cost += od.cost_usd ?? 0 }
    if (!od.ok) return { ok: false, reason: `no odds: ${od.reason}`, cost_usd: cost }
    // 3. The node, its effects, its links.
    const made = toNodes([asked], od.odds, on, { known: new Map((prev.nodes ?? []).map(n => [n.node_id, n])) })
    if (!made.nodes.length) return { ok: false, reason: made.dropped[0]?.note ? `it was left out: ${made.dropped[0].note}` : 'it got no odds', cost_usd: cost }
    let node = { ...made.nodes[0], asked_by: { user: String(userId ?? 'unknown'), on } }
    const mp = await deps.map([node], targets, prev.nodes ?? [])
    cost += mp.cost_usd ?? 0
    if (!mp.ok) return { ok: false, reason: `it could not be mapped to the industries (${mp.reason})`, cost_usd: cost }
    // THE STATUS QUO MOVES NOTHING (dev, 2026-11-29: "no recession" at 85% mapped as UP for half the market took Regional
    // Banks' far call from 0% to 85% on one question): the forecast already stands on today, so only an answer that is a
    // CHANGE from it carries effects. The framer names it; the code holds it.
    const still = node.options.some(o => o.key === f.status_quo) ? f.status_quo : null
    node = { ...node, options: node.options.map(o => ({ ...o, effects: o.key === still ? [] : mp.effects.get(`${node.node_id}|${o.key}`) ?? [] })) }
    const nl = await deps.links([...(prev.nodes ?? []), node], [node.node_id])
    cost += nl.cost_usd ?? 0
    const draft = { kind: 'event', node, links: nl.links ?? [], forecasts: made.forecasts, head_run_id: head.run_id, cost_usd: cost }
    // 4. What it changes.
    const applied = applyQuestion(prev, draft, await deps.companies())
    const after = applied.nodes.find(n => n.node_id === node.node_id) ?? node
    return { ok: true, draft, summary: summaryText(after, callMoves(prev.industries, applied.industries), names), cost_usd: cost }
}

const said = (w) => (!w ? 'not scored' : w.p_win >= 0.6 ? `called to WIN (${pct(w.p_win)})` : w.p_lose >= 0.6 ? `called to LOSE (${pct(w.p_lose)})` : `no call (win ${pct(w.p_win)}, lose ${pct(w.p_lose)})`)

/** A company build's summary — its call near and far, and the questions the house will read it by. Pure. */
export function companySummary(symbol, name, row, nodes = []) {
    return [`**${symbol}${name ? ` — ${name}` : ''}**: the house's own read on the company`, '',
        `Next 6 months: ${said(row)}. 6–24 months: ${said(row?.far)}.`, '',
        'What it will be read by:', ...nodes.map(n => `- ${n.question}${n.resolve_by ? ` (decided by ${n.resolve_by})` : ''} — ${n.options.map(o => `${o.label} ${pct(o.p)}`).join(' / ')}`),
        "\nConfirm opens it in the house's forecast — its questions are moved by its news each week and graded when decided. A forecast in test, not advice."].join('\n')
}

async function buildCompany({ symbol, question, userId }, deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    const head = await deps.latest()
    if (!head) return { ok: false, reason: 'the house has no forecast yet' }
    const prev = await deps.read(head.run_id)
    const db = await deps.readDb()
    // The company's look, then its basket's — the shortlist's whole need (companyParts.shortlist: it and its largest peers).
    const me = await db.collection(LOOK).findOne({ symbol: sym }, { projection: { _id: 0 } })
    if (!me || me.illiquid) return { ok: false, reason: `the house reads single companies only when they trade enough (a market cap of $300M or more and $1M a day) — ${sym} is not among them; its industry's and themes' calls are its read` }
    const key = `co:${sym}`
    if (await db.collection(PARTS).findOne({ key, status: 'open' })) return { ok: false, reason: `the house already reads ${sym} on its own — ask me about it in chat` }
    const looks = me.basket ? await db.collection(LOOK).find({ basket: me.basket }, { projection: { _id: 0 } }).toArray() : [me]
    if (!looks.some(d => d.symbol === sym)) looks.push(me)
    const on = deps.now()
    const names = new Map((prev.industries ?? []).map(r => [`${r.level}:${r.code}`, r.name]))
    const part = { key, kind: 'co', symbol: sym, basket: me.basket, name: me.name, source: 'user',
        event: { why: `A USER asked: "${String(question).slice(0, 300)}" — read the company for it` },
        paths: (prev.industries ?? []).find(r => `${r.level}:${r.code}` === me.basket)?.paths ?? [] }
    // A company whose EPS question lives in a house part is not asked again (one report, one question; layers §8.8).
    // Every live company question: the links' candidates beside the network's (layers §8.9), and the EPS ones taken.
    let taken = new Set(), others = []
    try {
        others = await readCompany({ proteus: false }, { db, projection: HEAVY })
        taken = epsTaken(others.filter(n => n.earnings?.kind === 'eps'))
    } catch { /* none known: the build writes its own, linked to the network alone */ }
    // ONE RETRY when the odds come back empty (dev, 2026-11-29: 2 of 4 RKLB builds — the odds answer named no asked question).
    let r = await deps.buildPart(part, { asOf: on, head: prev, looks, flags: null, names, taken, others })
    if (!r?.ok && /no odds/.test(String(r?.reason ?? ''))) {
        const spent = r.cost_usd ?? 0
        r = await deps.buildPart(part, { asOf: on, head: prev, looks, flags: null, names, taken, others })
        if (r) r.cost_usd = (r.cost_usd ?? 0) + spent
    }
    if (!r?.ok) return { ok: false, reason: String(r?.reason ?? 'it could not be built').replace(/^co:[A-Z0-9.-]+: /, ''), cost_usd: r?.cost_usd ?? 0 }
    let record = { ...r.part, asked_by: { user: String(userId ?? 'unknown'), on }, links: r.links ?? [], reviewed_on: on, quiet_weeks: 0 }
    // Its companies' stories now (forecast-view.md §2b): the user opens the company right after the Confirm.
    let storyCost = 0
    const st = await Promise.resolve(deps.stories(record, r.nodes, prev, on, { onUsage: (u, m) => { storyCost += calcCost(m, u) } })).catch(() => null)
    if (st?.ok) record = { ...record, stories: st.stories }
    const coNames = new Map(looks.map(d => [d.symbol, d.name]))
    const rows = scoreParts(prev, [record], r.nodes, record.links, coNames).get(key) ?? []
    // The rows are kept on the draft: a Confirm on the same head saves them as they are (no run read, no re-score).
    const spent = (r.cost_usd ?? 0) + storyCost
    const draft = { kind: 'company', part: record, nodes: r.nodes, head_run_id: head.run_id, rows, cost_usd: spent }
    return { ok: true, draft, summary: companySummary(sym, me.name, rows.find(x => x.symbol === sym), r.nodes), cost_usd: spent }
}

/**
 * A company part's rows at its Confirm: the build's, when the head is the one it was built on; else re-scored on the new
 * head (its run read, the picked companies' names only from the look).
 */
async function rowsAtSave(draft, head, db, deps) {
    if (head.run_id === draft.head_run_id && Array.isArray(draft.rows)) return draft.rows
    const prev = await deps.read(head.run_id)
    const syms = (draft.part.picked ?? []).map(c => c.symbol)
    const looks = await db.collection(LOOK).find({ symbol: { $in: syms } }, { projection: { _id: 0, symbol: 1, name: 1 } }).toArray()
    return scoreParts(prev, [draft.part], draft.nodes, draft.part.links ?? [], new Map(looks.map(d => [d.symbol, d.name]))).get(draft.part.key) ?? []
}

async function saveCompany(draft, deps) {
    const key = draft.part.key
    const db = await deps.writeDb()
    if (await db.collection(PARTS).findOne({ key, status: 'open' })) return { ok: false, reason: 'already_tracked' }
    const head = await deps.latest()
    if (!head) return { ok: false, reason: 'not_built' }
    const on = deps.now()
    // The users' places beside CAPS.co: the oldest of them closed first (its questions run on until they are answered).
    const users = await db.collection(PARTS).find({ status: 'open', asked_by: { $exists: true } }, { projection: { _id: 0, key: 1, asked_by: 1 } }).toArray()
    const oldest = users.sort((a, b) => String(a.asked_by?.on ?? '').localeCompare(String(b.asked_by?.on ?? ''))).slice(0, Math.max(0, users.length - USER_PARTS + 1))
    for (const p of oldest) await db.collection(PARTS).updateOne({ key: p.key }, { $set: { status: 'closed', closed_on: on, closed_why: "the users' places were full (the oldest goes first)" } })
    const rows = await rowsAtSave(draft, head, db, deps)
    await db.collection(PARTS).updateOne({ key }, { $set: { ...draft.part, status: 'open', opened_on: on, scores: { as_of: on, head: head.run_id, rows } }, $unset: { closed_on: '', closed_why: '', gone_on: '' } }, { upsert: true })
    await insertCompany(draft.nodes ?? [], { db })
    // The head view reads afresh — NOT waited for: it re-reads the whole run, and the user's Confirm is answered now.
    Promise.resolve().then(() => deps.fresh()).catch(err => logger.warn(LOG, "the head view's fresh read failed (the part is saved)", err?.message))
    logger.info(LOG, "a user's company part saved", { key, questions: draft.nodes?.length ?? 0 })
    return { ok: true, part: key }
}

/** Build a user's question → `{ ok: true, draft, summary, cost_usd }` or `{ ok: false, reason }`. Never throws. */
export async function buildUserQuestion({ question, by = null, check = null, userId = null } = {}, deps = _deps) {
    try {
        if (check?.verdict === 'company') return await buildCompany({ symbol: check.company, question, userId }, deps)
        return await buildEvent({ question, by, userId }, deps)
    } catch (err) {
        logger.warn(LOG, 'the build failed', err.message)
        return { ok: false, reason: `the build failed (${err.message})` }
    }
}

/**
 * Confirm: the draft applied to the latest run NOW and saved as a new run (kind 'question', the run's date kept) → `{ ok,
 * run_id }` or `{ ok: false, reason }`. Refused while an update runs (it would save over it), or when the house asks the
 * question already. Never throws.
 */
export async function saveUserQuestion(draft, deps = _deps) {
    try {
        if (draft?.kind === 'company' && draft.part) return await saveCompany(draft, deps)
        if (draft?.kind !== 'event' || !draft.node) return { ok: false, reason: 'not_built' }
        const busy = await deps.busy()
        if (busy) return { ok: false, reason: 'network_busy' }
        const head = await deps.latest()
        if (!head) return { ok: false, reason: 'not_built' }
        const prev = await deps.read(head.run_id)
        if ((prev.nodes ?? []).some(n => n.status === 'live' && (n.node_id === draft.node.node_id || n.question.trim().toLowerCase() === draft.node.question.trim().toLowerCase()))) return { ok: false, reason: 'already_tracked' }
        const applied = applyQuestion(prev, draft, await deps.companies())
        const asOf = prev.run.as_of
        const live = applied.nodes.filter(n => n.status === 'live')
        const prevDropped = prev.dropped ?? {}
        const dropped = { ...prevDropped, open: live.filter(n => n.kind === 'open').length, settled: live.filter(n => n.kind === 'settled').length,
            resolved: applied.nodes.filter(n => n.status === 'resolved').length, dropped: [...(prevDropped.dropped ?? []), ...applied.userDrops] }
        dropped.considered = dropped.open + dropped.settled + dropped.resolved + dropped.dropped.length
        const kept = new Set(applied.nodes.map(n => n.node_id))
        const forecasts = (draft.forecasts ?? []).filter(f => kept.has(f.node_id))
        const p = prev.run?.stats ?? {}
        const stats = {
            cost_usd: draft.cost_usd ?? 0, user_question: { node_id: draft.node.node_id, by: draft.node.asked_by?.user ?? null, question: draft.node.question },
            changes: applied.spread.changes, rounds: applied.spread.rounds, settled: applied.spread.settled,
            // On Roy's review card (forecast-questions.md §6 3).
            review: [{ node_id: draft.node.node_id, why: 'user_question' }],
            entries: wouldBeEntries(prev.industries ?? [], applied.industries, asOf), long: longStatus(applied.nodes, applied.links, asOf),
            // The network stays what it was built as (update.isTreeRun reads the marker), with its layers and targets.
            ...carriedStats(p),
        }
        if ((await deps.latest())?.run_id !== head.run_id) return { ok: false, reason: 'head_moved' }
        const saved = await deps.save({ run: { kind: 'question', as_of: asOf, parent_run_id: head.run_id }, state: prev.state ?? null, sector_states: prev.sector_states ?? [],
            nodes: applied.nodes, links: applied.links, dropped, industries: applied.industries, forecasts, outside: [], stats })
        if (!saved?.ok) return { ok: false, reason: saved?.reason ?? 'save_failed' }
        logger.info(LOG, 'a user\'s question saved', { run_id: saved.run_id, node_id: draft.node.node_id })
        return { ok: true, run_id: saved.run_id, node_id: draft.node.node_id }
    } catch (err) {
        logger.warn(LOG, 'the save failed', err.message)
        return { ok: false, reason: `save_failed: ${err.message}` }
    }
}
