// THE COMPANY PARTS (situation-network-layers.md §8.3, §8.6; step 5, Roy 2026-11-27): a part per opening — an industry
// CALLED from above or FLAGGED from below, a live THEME, a single company with a BIG event or a surprise the triage
// passed — under caps, against the network's CURRENT head. Its own records: no network run, its 130 limit or the
// industry test is touched.
//   5a  the week's openings (openers — read now only to close a part whose opening ended) and a part's shortlist of ~15;
//   5b  ONE reading call a part (prompts/situation_company_reading.md): the ≤8 most exposed companies, each with its
//       exposure line, and the part's questions — under a main branch (`given`) or standing alone; then the network's own
//       odds call (odds.giveOdds, the parent chains shown), the mapping onto the picked companies as `C_<symbol>` targets
//       (prompts/situation_company_map.md, the mapping's schema, shaping and two-run agreement reused), and the links
//       (odds.storyLinks against the main questions it touches);
//   5c  the scores: ONE sampling of the head's nodes and links plus the parts' questions and links, company effects ONLY
//       → a row per company, a CALL under the network's rule (industries.callSide). Every company effect is RELATIVE TO
//       THE COMPANY'S OWN INDUSTRY (how its calls are graded), and the main branches behind a part are mapped onto its
//       companies too, except a branch a company question hangs under (it carries it) — Roy, 2026-11-28 (mapPart);
//   5d  the weekly (reviewPart: moves and answers on the part's companies' news) and closing (closeVerdict);
//   §8.8 every part's EARNINGS question (companyEarnings.js: EPS against the consensus written and answered by code; a
//       story one written by the model) — Roy, 2026-11-29. The weekly FOLLOW-UPS (companyGrow), the week's own OPENINGS
//       and the STORIES were deleted on 2026-12-05 (prometheus-company-layer.md §11): the house analyst writes a covered
//       company's questions (buildPart, from his runs) and its story; a user's Forecast question opens its own part.
// Company questions move company scores only; they reach the layers above by their links and the joined reading — the
// up-links are KEPT, not yet applied to the main network (an open item).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { getListingProfile, fetchStockNews } from '../../providers/fmp.provider.js'
import { situationDb } from './sourceDb.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { modelFor, runsFor } from './testModel.js'
import { latestRun, readRun } from './store.js'
import { isCall, callSide, mapSchema, shapeEffects, agreeEffects, askInBatches, targetSets, setGaps, setNote, setsWhole, branchList, scoreIndustries, fillDegrees, MAP_RUNS, MAP_EFFORT, MAP_MODEL } from './industries.js'
import { giveOdds, toNodes, storyLinks } from './odds.js'
import { nodesAsQuestions } from './grow.js'
import { listThemes } from './themes.js'
import { LOOK, itemLabel } from './companyLook.js'
import { readFlags, signalName } from './companyFlags.js'
import { MACRO, SECTORS } from './sectors.js'
import { SET_OF } from './sets.js'
import { LEVELS } from './state.js'
import { toArticle, isNoise, mergeArticles, PER_NAME } from './news.js'
import { updatePrompt, updateSchema, numbered, applyAnswer, withChecks, updateSystemPrompt } from './update.js'
import { checkResolutions } from './outcomes.js'
import { dropOrphans } from './propagate.js'
import { callRecords, callRowsOf, gradeCalls } from './companyGrades.js'
import { CALLS, gradeNodes } from './grades.js'
import { addLinks } from './links.js'
import { neededEps, resolveEps, isEps, epsDue, surpriseLine, _setDeps as _setEarningsDeps } from './companyEarnings.js'
import { resolve } from './propagate.js'
import { PARTS, spreadSide } from './companyNet.js'
import { PROTEUS_BY } from './companyNetDb.js'
import { readCompany, updateCompany, HEAVY } from './questionStore.js'

const LOG = '[situation.companyParts]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _readingPrompt = makePromptLoader(join(__dirname, '../../prompts/situation_company_reading.md'), LOG)
const _mapPrompt = makePromptLoader(join(__dirname, '../../prompts/situation_company_map.md'), LOG)

// The collections' names live with the joined network (companyNet.js), which reads them for the main side too.
export { PARTS, CNODES } from './companyNet.js'
export const SHORTLIST = 15, PICK = 8, PEERS = 6
/** A part's question limit (its own, outside the network's 130). */
// GUARDS, not caps (one-source.md §5b, Roy 2026-12-07): 10× the old 15 / 15 / 4; past one, the rest is cut and logged as an error.
export const MAX_QUESTIONS = Object.freeze({ ind: 150, theme: 150, co: 40 })
export const PART_MODEL = 'claude-sonnet-5-5', PART_EFFORT = 'medium'
/** The main branches a reading is shown to hang its questions under. */
export const BRANCHES_SHOWN = 16
export const COMPANY_LEVEL = 'company'
/** The source of Prometheus's own parts (services/prometheus/questions.js — the string is his; a constant here, no import cycle). */
export const PROMETHEUS = 'prometheus'
export const companyCode = (symbol) => `C_${String(symbol).toUpperCase()}`
export const isCompanyCode = (code) => /^C_[A-Z0-9.-]+$/.test(String(code ?? ''))

const _deps = {
    db: () => situationDb(), now: () => new Date(),
    // The companies' chains for absolute scoring (absolute-odds.md; networkView imports this file — so a late import).
    chains: async (symbols) => (await import('./networkView.js')).companyChains(symbols),
    head: async () => { const h = await latestRun(); return h ? readRun(h.run_id) : null },
    flags: (week) => readFlags(week), themes: () => listThemes({ status: 'live' }),
    profile: async (symbol) => { await new Promise(r => setTimeout(r, _deps.fmpGap)); return getListingProfile(symbol) },
    fmpGap: 450,
    call: (args) => callStructured(args), readingSystem: () => _readingPrompt(), mapSystem: () => _mapPrompt(),
    odds: (o) => giveOdds(o), links: (nodes, extra) => storyLinks(nodes, extra),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    news: (symbols, from, to) => fetchStockNews({ symbols, from, to, limit: 50 }),
    updateSystem: () => updateSystemPrompt(),
    check: (items, asOf, names) => checkResolutions(items, asOf, names),
    grade: (today) => gradeCalls(today),
    // The questions answered this run, graded (one-source.md §2.8: every layer's, one table).
    gradeQuestions: (nodes) => gradeNodes(nodes),
    // The company contract (companyContract.js imports this file too).
    contract: async (part, nodes, o) => (await import('./companyContract.js')).fillCompanyContract(part, nodes, o),
    // The week's NEW main questions linked to the company questions (layers §8.9).
    mainLinks: async (nodes, ids, note) => (await import('./network.js')).linksFor(nodes, ids, [], { note }),
}
/** Every week's company scores, a row a company a part a week (building.md §3) — the series the building read judges. */
export const COMPANY_SCORES = 'situation_company_scores'

/** A part's scores of one week → its history rows (the numbers and the three strongest paths each window). Pure. */
export function scoreHistoryRows(part, asOf, rows = []) {
    const paths = (ps) => (ps ?? []).slice(0, 3).map(x => ({ question: x.question, label: x.label, weight: x.weight }))
    return rows.filter(r => r?.code).map(r => ({
        _id: `${part}|${r.code}|${asOf}`, part, code: r.code, symbol: String(r.code).replace(/^C_/, ''), name: r.name ?? null, as_of: asOf,
        p_win: r.p_win ?? null, p_lose: r.p_lose ?? null, paths: paths(r.paths),
        far: r.far ? { p_win: r.far.p_win ?? null, p_lose: r.far.p_lose ?? null, paths: paths(r.far.paths) } : null,
    }))
}

/** Tests: `earningsRows` reaches companyEarnings.js (FMP's earnings rows for a symbol). */
export function _setDeps(d) { const { earningsRows, ...rest } = d; Object.assign(_deps, rest); if (earningsRows) _setEarningsDeps({ rows: earningsRows }) }

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const pct = (x) => (x == null ? 'n/a' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`)
const slug = (key) => clean(key, 40).replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase().slice(0, 40)

// ─── 5a: which parts, and their shortlists ───
/**
 * Every opening this week, in cap order within its kind → `[{ key, kind, ... }]`:
 * `ind` — the head's industry CALLS (strongest first), then the flags' from-below baskets not already called;
 * `theme` — the live themes; `co` — the flags' big events (their order), then the triage's passes (`beyond` first). Pure.
 */
export function openers({ industries = [], flags = null, themes = [] }) {
    const out = []
    // Industries only: a theme opens its own part, the market (M_) and a sector (S_, coverage §5) none.
    const calls = industries.filter(r => !String(r.code).startsWith('T_') && r.level !== 'market' && r.level !== 'sector' && isCall(r))
        .map(r => ({ key: `ind:${r.level}:${r.code}`, kind: 'ind', basket: `${r.level}:${r.code}`, name: r.name, source: 'call', side: callSide(r), strength: Math.max(r.p_win, r.p_lose), paths: r.paths ?? [] }))
        .sort((a, b) => b.strength - a.strength)
    out.push(...calls)
    const called = new Set(calls.map(c => c.basket))
    for (const f of flags?.from_below ?? []) if (!called.has(f.basket)) out.push({ key: `ind:${f.basket}`, kind: 'ind', basket: f.basket, name: null, source: 'below', signals: f.signals })
    const rows = new Map(industries.map(r => [r.code, r]))
    // A theme's and a single company's branches: its own row's paths (the theme's; the company's basket's), so its
    // questions can hang under the main network and link up to it (dev's dry run: none had any).
    const basketPaths = new Map(industries.map(r => [`${r.level}:${r.code}`, r.paths ?? []]))
    // A theme HEATING UP (the flags' `heat`, layers §8.7 3) opens first among the themes (Roy, 2026-11-28); the caps hold.
    const hot = new Map((flags?.heat ?? []).map((h, i) => [h.code, i]))
    const ordered = [...themes].sort((a, b) => (hot.has(a.code) ? hot.get(a.code) : 1e9) - (hot.has(b.code) ? hot.get(b.code) : 1e9))
    for (const t of ordered) out.push({ key: `theme:${t.code}`, kind: 'theme', code: t.code, name: t.name, source: hot.has(t.code) ? 'heat' : 'theme', members: (t.members ?? []).map(m => m.symbol), description: t.description ?? null, paths: rows.get(t.code)?.paths ?? [], heat: (flags?.heat ?? []).find(h => h.code === t.code)?.signals ?? null })
    const seen = new Set()
    const single = (o) => { if (seen.has(o.symbol)) return; seen.add(o.symbol); out.push({ ...o, paths: basketPaths.get(o.basket) ?? [] }) }
    for (const e of flags?.big ?? []) single({ key: `co:${e.symbol}`, kind: 'co', symbol: e.symbol, basket: e.basket, name: e.name, source: 'big', event: e })
    const passed = (flags?.triage?.verdicts ?? []).filter(v => v.pass).sort((a, b) => Number(b.beyond) - Number(a.beyond))
    const surprise = new Map((flags?.surprising ?? []).map(s => [`${s.symbol}|${s.kind}|${s.day}`, s]))
    for (const v of passed) single({ key: `co:${v.symbol}`, kind: 'co', symbol: v.symbol, basket: v.basket, name: surprise.get(`${v.symbol}|${v.kind}|${v.day}`)?.name ?? v.symbol, source: 'surprise', event: { ...surprise.get(`${v.symbol}|${v.kind}|${v.day}`), triage: v.why, beyond: v.beyond, web: v.web ?? [] } })
    return out
}

/** A company marked by this week's flags (a big event, a surprise, or showing a flagged signal). Pure. */
function markedSet(flags) {
    return new Set([...(flags?.big ?? []).map(e => e.symbol), ...(flags?.surprising ?? []).map(s => s.symbol), ...(flags?.from_below ?? []).flatMap(f => f.signals.flatMap(s => s.showing))])
}

/**
 * A part's shortlist from the look's documents (`looks`: every company's, illiquid ones out) → up to SHORTLIST docs. An
 * industry: its basket's companies the flags marked first, then the largest. A theme: its members. A single company: it
 * and up to PEERS of the largest in its basket. Pure.
 */
export function shortlist(part, looks, flags) {
    const bySize = (a, b) => (b.cap ?? 0) - (a.cap ?? 0)
    if (part.kind === 'theme') {
        const at = new Map(looks.map(d => [d.symbol, d]))
        return part.members.map(s => at.get(s)).filter(Boolean).slice(0, SHORTLIST)
    }
    const basket = looks.filter(d => d.basket === part.basket && !d.illiquid)
    if (part.kind === 'co') {
        const me = looks.find(d => d.symbol === part.symbol)
        return [...(me ? [me] : []), ...basket.filter(d => d.symbol !== part.symbol).sort(bySize).slice(0, PEERS)]
    }
    const marked = markedSet(flags)
    return [...basket.filter(d => marked.has(d.symbol)).sort(bySize), ...basket.filter(d => !marked.has(d.symbol)).sort(bySize)].slice(0, SHORTLIST)
}

/** A company's facts from its look, in one line. Pure. */
export function factLine(doc, asOf) {
    const p = doc.price, e = doc.eps, ins = doc.insider
    const year = String(Number(asOf.slice(0, 4)) - 1) + asOf.slice(4)
    // Each item as what it IS — a read 3.01 says transfer / notice / delisted (companyLook.itemLabel), counted per label.
    const items = {}
    for (const f of (doc.k8 ?? []).filter(f => f.day > year)) for (const c of f.items) if (c !== '2.02') { const k = `${c} ${itemLabel(c, f)}`; items[k] = (items[k] ?? 0) + 1 }
    return [
        `${doc.symbol} ${clean(doc.name, 60)} (cap $${((doc.cap ?? 0) / 1e9).toFixed(1)}B)`,
        p ? `5 days vs its industry ${pct(p.rel5)}${p.z != null ? ` (${p.z.toFixed(1)}σ of its own weeks)` : ''}` : 'no price reading',
        e?.last ? `last EPS ${e.last.date}: ${e.last.surprise >= 0 ? 'beat' : 'missed'} by ${Math.abs(e.last.surprise) > 1 ? 'over 100%' : `${Math.abs(e.last.surprise * 100).toFixed(0)}%`}${e.next ? `, next ${e.next}` : ''}` : 'no EPS reading',
        doc.guidance ? `guidance in its ${doc.guidance.release} release: ${doc.guidance.direction}` : null,
        ins ? `insider buys in 90 days: ${ins.buys_90d}${ins.last_buy ? ` (last ${ins.last_buy})` : ''}` : null,
        Object.keys(items).length ? `8-Ks in the last year: ${Object.entries(items).map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ''}`).join(', ')}` : null,
    ].filter(Boolean).join('; ')
}

// ─── 5b: the reading, the questions, the odds, the mapping, the links ───
/** The main branches a part may hang its questions under: its paths' branches first, then their siblings, live only. Pure. */
export function partBranches(part, head) {
    const live = new Map((head?.nodes ?? []).filter(n => n.status === 'live').map(n => [n.node_id, n]))
    const out = [], seen = new Set()
    const add = (node_id, option) => {
        const n = live.get(node_id), o = n?.options.find(x => x.key === option)
        if (!o || seen.has(`${node_id}|${option}`) || out.length >= BRANCHES_SHOWN) return
        seen.add(`${node_id}|${option}`)
        out.push({ node_id, option, question: n.question, label: o.label, p: o.p, resolve_by: n.resolve_by ?? null })
    }
    for (const p of part.paths ?? []) add(p.node_id, p.option)
    for (const p of part.paths ?? []) for (const o of live.get(p.node_id)?.options ?? []) add(p.node_id, o.key)
    return out
}

/** What opened the part, in words for the reading. Pure. */
export function openerText(part, names = new Map()) {
    const where = names.get(part.basket) ?? part.basket
    if (part.kind === 'ind' && part.source === 'call') return `THE OPENING: the network CALLS ${part.name ?? where} to ${part.side === 'win' ? 'WIN' : 'LOSE'} (${Math.round(part.strength * 100)}% of its paths). The branches behind the call are listed below.`
    if (part.kind === 'ind') return `THE OPENING: ${where} is FLAGGED FROM BELOW this week: ${part.signals.map(s => `${signalName(s.signal)} at ${s.showing.length} of ${s.on_file} companies (${Math.round(s.share * 100)}%, against a usual top of ${Math.round(s.p95 * 100)}%): ${s.showing.join(', ')}`).join('; ')}.`
    if (part.kind === 'theme') return `THE OPENING: the THEME ${part.name}${part.heat ? `, HEATING UP this week (${part.heat.map(s => `${signalName(s.signal)} at ${s.showing.length} of ${s.on_file} members: ${s.showing.join(', ')}`).join('; ')})` : ''}: ${part.description ?? ''} Members: ${part.members.join(', ')}.`
    const e = part.event ?? {}
    return `THE OPENING: a SINGLE COMPANY, ${part.symbol} ${clean(part.name, 60)} (${where}): ${e.why ?? e.kind ?? 'an event'}${e.triage ? `. The triage: ${e.triage}` : ''}${e.also?.length ? `. Also: ${e.also.map(a => a.why).join('; ')}` : ''}${e.web?.length ? `. Found on the web: ${e.web.join(' | ')}` : ''}.`
}

export function readingSchema() {
    const opt = { type: 'object', additionalProperties: false, required: ['key', 'label'], properties: { key: { type: 'string' }, label: { type: 'string' } } }
    return { type: 'object', additionalProperties: false, required: ['picked', 'questions'], properties: {
        picked: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['symbol', 'exposure'], properties: { symbol: { type: 'string' }, exposure: { type: 'string' } } } },
        questions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['question', 'options', 'under', 'about', 'impact', 'months', 'why', 'earnings'], properties: {
            question: { type: 'string' }, options: { type: 'array', items: opt }, under: { type: ['integer', 'null'] }, about: { type: 'array', items: { type: 'string' } },
            impact: { type: 'string', enum: [...LEVELS] }, months: { type: 'integer' }, why: { type: 'string' }, earnings: { type: 'boolean' } } } } } }
}

/** The reading's user turn. Pure. */
export function readingPrompt(part, { asOf, names = new Map(), branches = [], companies = [] }) {
    return [`AS-OF DATE: ${asOf}. THE PART: ${part.key}.`, openerText(part, names), '',
        `THE BRANCHES YOU MAY HANG A QUESTION UNDER (${branches.length}; \`under\` = the number):`,
        ...(branches.length ? branches.map((b, i) => `${i + 1}. "${b.question}" → ${b.label} (${Math.round(b.p * 100)}%${b.resolve_by ? `, decided by ${b.resolve_by}` : ''})`) : ['(none: every question stands alone)']), '',
        `THE SHORTLIST (${companies.length}):`, ...companies.map(c => `- ${c.fact}${c.profile ? `\n  profile: ${c.profile}` : ''}`), '',
        `Pick at most ${part.kind === 'co' ? PEERS + 1 : PICK}. Write ${part.kind === 'co' ? 'at least 2' : 'the'} questions worth asking.`].join('\n')
}

/** A part's layer: its sector's code (from its basket or first company), or the macro layer for a cross-sector theme. Pure. */
export function partLayer(part, picked = []) {
    const code = String(part.basket ?? '').split(':')[1] ?? ''
    const sector = code ? code.slice(0, 2) : String(picked[0]?.basket ?? '').split(':')[1]?.slice(0, 2)
    return SECTORS.some(s => s.code === sector) && part.kind !== 'theme' ? sector : MACRO
}

/**
 * The reading's answer → `{ picked: [{ symbol, exposure }], questions }` in the writer's shape (odds.giveOdds / toNodes):
 * picked only from the shortlist (at most PICK, or the company + PEERS); questions only about picked companies, under a
 * listed branch or alone, within the part's limit; option keys lower_snake. Pure.
 */
export function readAnswer(data, part, { branches = [], shortlisted = [] }) {
    const allowed = new Set(shortlisted.map(d => d.symbol))
    const max = part.kind === 'co' ? PEERS + 1 : PICK
    const picked = []
    for (const p of data?.picked ?? []) {
        const s = clean(p.symbol, 12).toUpperCase()
        if (allowed.has(s) && !picked.some(x => x.symbol === s) && picked.length < max) picked.push({ symbol: s, exposure: clean(p.exposure, 300) })
    }
    if (part.kind === 'co' && !picked.some(p => p.symbol === part.symbol) && allowed.has(part.symbol)) picked.unshift({ symbol: part.symbol, exposure: 'the company the part opened for' })
    const pickedSet = new Set(picked.map(p => p.symbol))
    const layer = partLayer(part, shortlisted)
    const questions = []
    for (const [i, q] of (data?.questions ?? []).entries()) {
        if (questions.length >= MAX_QUESTIONS[part.kind]) { logger.error(LOG, 'THE RUNAWAY GUARD CUT A PART\'s QUESTIONS', { part: part.key, guard: MAX_QUESTIONS[part.kind], written: data.questions.length }); break }
        const s = shapeCompanyQuestion(q, `${part.key}#${i + 1}`, part, { branches, pickedSet, layer })
        if (s) questions.push(s)
    }
    return { picked, questions }
}

/**
 * One written company question (the reading's, the weekly grow's) → the writer's shape, or null when unusable: about
 * picked companies only, 2–4 distinct options (lower_snake keys), under a listed branch (`under` its number) or alone.
 * `earnings: true` marks a STORY earnings question (companyEarnings.js), about its first company. Pure.
 */
export function shapeCompanyQuestion(q, id, part, { branches = [], pickedSet = new Set(), layer = MACRO }) {
    const about = [...new Set((q?.about ?? []).map(s => clean(s, 12).toUpperCase()).filter(s => pickedSet.has(s)))]
    if (!about.length || !clean(q.question, 300)) return null
    // EPS against the consensus is code's question (companyEarnings.epsQuestion); the model's copy of it is dropped.
    if (asksEps(q.question)) return null
    const options = (q.options ?? []).map(o => ({ key: clean(o.key, 40).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, ''), label: clean(o.label, 160) })).filter(o => o.key && o.label)
    if (options.length < 2 || options.length > 4 || new Set(options.map(o => o.key)).size !== options.length) return null
    const b = Number.isInteger(q.under) ? branches[q.under - 1] ?? null : null
    return { id, question: clean(q.question, 300), tree: slug(part.key), layer, impact: LEVELS.includes(q.impact) ? q.impact : 'medium', uncertainty: 'medium',
        why: clean(q.why, 300), months: Number.isInteger(q.months) ? q.months : null, about, industries: about.map(companyCode),
        options: options.map(o => ({ ...o, rough: Math.round(100 / options.length), ends: null })), given: b ? { q: b.node_id, option: b.option } : null, role: null, role_of: null, answered: null,
        ...(q.earnings === true ? { earnings: { kind: 'story', symbol: about[0] } } : {}) }
}

/** Does a written question ask EPS against the consensus (code's question)? Guidance ("as management expects") is not it. Pure. */
export const asksEps = (text) => /\bEPS\b|earnings per share/i.test(String(text ?? '')) && /consensus|estimate/i.test(String(text ?? ''))

/** The picked companies, a single company's own first (its EPS question is about it, not a peer). Pure. */
export const ownFirst = (picked, part) => [...(picked ?? [])].sort((a, b) => Number(b.symbol === part.symbol) - Number(a.symbol === part.symbol))

/**
 * The part's own live questions against its limit: the code-written EPS one and the contract's (companyContract.js) left
 * out — they sit beside the limit. Pure.
 */
export const ownLive = (nodes, key) => nodes.filter(n => n.part === key && n.status === 'live' && !isEps(n) && n.contract !== true && n.by !== PROTEUS_BY).length

/**
 * The text the odds read for a part's questions: what opened it (`opening`: openerText at the build, the stored `why`
 * after — a stored part keeps no signals or members), its companies with their facts and exposure, and each one's past
 * surprises against the consensus (the base rate of its EPS question). `facts` symbol → fact line, `docs` symbol → look
 * document. Pure.
 */
export function partText(opening, picked, facts, docs = new Map()) {
    return [opening, '', 'THE COMPANIES:', ...picked.map(p => `- ${facts.get(p.symbol) ?? p.symbol}; exposure — ${p.exposure}`),
        ...picked.map(p => surpriseLine(docs.get(p.symbol))).filter(Boolean).map(l => `- ${l}`)].join('\n')
}

/**
 * The written questions' fields carried onto their nodes: `part`, `about`, `earnings`, `first_p` (the odds it was asked
 * with — the triage's hit rate counts a move from them, scorecard.triageHits); an EPS node is due a few days after its
 * report, not on the odds' date. Pure.
 */
export function withWritten(nodes, questions, partKey) {
    return nodes.map(n => {
        const q = questions.find(x => x.question === n.question)
        return { ...n, part: partKey, about: q?.about ?? [], ...(q?.earnings ? { earnings: q.earnings } : {}),
            ...(q?.earnings?.kind === 'eps' ? { resolve_by: epsDue(q.earnings.report_on) } : {}), first_p: Object.fromEntries(n.options.map(o => [o.key, o.p])) }
    })
}

/**
 * The mapping's user turn: the picked companies as `C_` codes with their industry and exposure; the part's branches,
 * then the main network's (`[network]`). Pure.
 */
export function mapPromptFor(companies, branches, names = new Map(), notes = null) {
    return [`THE COMPANIES (${companies.length}; code, name, its industry, exposure, facts):`,
        ...companies.map(c => `- ${companyCode(c.symbol)} ${clean(c.name, 60)} (industry: ${names.get(c.basket) ?? c.basket ?? 'unknown'}): exposure — ${c.exposure}; ${c.fact}${SET_OF.has(companyCode(c.symbol)) ? ` [ONE SET: ${SET_OF.get(companyCode(c.symbol))} — a branch moves all of it or none]` : ''}`), '',
        `THE BRANCHES (${branches.length}):`, ...branches.map((b, i) => `${i + 1}. ${b.network ? '[network] ' : ''}${b.after ? `[after ${b.after}] ` : ''}"${b.question}" → ${b.label} (${Math.round(b.p * 100)}%)${notes?.[i] ? `\n   ASKED AGAIN — ${notes[i]}` : ''}`), '', `Map every branch: answer each number from 1 to ${branches.length} once — an empty list where it moves no company. Use only the company codes listed above.`].join('\n')
}

/** The live main nodes a part's questions hang under, with every question above them. Pure. */
export function ancestors(questions, head) {
    const map = new Map((head?.nodes ?? []).map(n => [n.node_id, n])), out = new Map()
    for (const q of questions) for (let id = q.given?.q; id && map.has(id) && !out.has(id); id = map.get(id).given?.node_id) out.set(id, map.get(id))
    return [...out.values()]
}

/**
 * Build ONE part → `{ ok, part, nodes, links, cost_usd, gaps }` (nothing saved). The reading, the network's odds (the
 * chain above each question shown), the mapping onto the picked companies (MAP_RUNS runs agreed), the links against the
 * main questions it touches. A step that fails fails the part (tried again next week), its cost counted.
 */
export async function buildPart(part, { asOf, head, looks, flags, names = new Map(), taken = new Set(), others = [] }) {
    let cost = 0, payer = null
    const gaps = []
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    const onUsage = (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) }
    const list = shortlist(part, looks, flags)
    if (!list.length) return { ok: false, reason: `${part.key}: no company on the look to shortlist`, cost_usd: 0 }
    const companies = []
    for (const d of list) {
        let profile = null
        try { profile = clean((await _deps.profile(d.symbol))?.description, 400) || null } catch (err) { gaps.push(`${d.symbol} profile: ${err.message}`) }
        companies.push({ symbol: d.symbol, name: d.name, basket: d.basket, fact: factLine(d, asOf), profile })
    }
    const branches = partBranches(part, head)
    let res
    try { res = await _deps.call({ model: modelFor(PART_MODEL), effort: PART_EFFORT, systemPrompt: _deps.readingSystem(), user: readingPrompt(part, { asOf, names, branches, companies }), schema: readingSchema(), onUsage }) } catch (err) { return { ok: false, reason: `${part.key}: the reading failed: ${err.message}`, cost_usd: cost } }
    const { picked, questions } = readAnswer(res?.data, part, { branches, shortlisted: list })
    if (!picked.length || !questions.length) return { ok: false, reason: `${part.key}: the reading gave ${picked.length} companies and ${questions.length} usable questions`, cost_usd: cost }
    // The part's EPS question, written by code (companyEarnings.js): the most exposed picked company reporting soon.
    // A copy: the caller's `taken` learns the company only when the part is built (below).
    const eps = await neededEps(part, [], ownFirst(picked, part).map(p => ({ symbol: p.symbol, name: companies.find(c => c.symbol === p.symbol)?.name })), partLayer(part, list), asOf, new Set(taken))
    if (eps.question) questions.push(eps.question)
    if (eps.gap) gaps.push(eps.gap)
    // The odds: the chain above each question is shown (its main ancestors as questions); only the part's are answered.
    const above = ancestors(questions, head)
    const text = partText(openerText(part, names), picked, new Map(companies.map(c => [c.symbol, c.fact])), new Map(list.map(d => [d.symbol, d])))
    const o = await _deps.odds({ text, questions: [...nodesAsQuestions(above, asOf), ...questions], asOf, only: new Set(questions.map(q => q.id)) })
    cost += o.cost_usd ?? 0
    if (!o.ok) return { ok: false, reason: `${part.key}: no odds (${o.reason})`, cost_usd: cost }
    gaps.push(...(o.gaps ?? []))
    const built = toNodes(questions, o.odds, asOf, { known: new Map(above.map(n => [n.node_id, n])) })
    const nodes = withWritten(built.nodes, questions, part.key)
    // The EPS question alone is no part: at least one of the reading's questions must stand.
    if (!nodes.some(n => !isEps(n))) return { ok: false, reason: `${part.key}: every question of the reading was dropped (${built.dropped.map(d => d.note).join('; ') || 'no reason given'})`, cost_usd: cost }
    // The mapping onto the picked companies (`C_` codes), relative to each one's own industry, two runs agreed: the part's
    // questions AND the main network's branches it stands on (`network`).
    const targets = picked.map(p => ({ ...p, ...companies.find(c => c.symbol === p.symbol) }))
    const m = await mapPart(nodes, targets, { head, above, branches, names, onUsage })
    if (!m.ok) return { ok: false, reason: `${part.key}: ${m.reason}`, cost_usd: cost }
    const why = openerText(part, names)
    // THE CONTRACT (layers §8.10, Roy 2026-12-03): every picked company's up and down, near and far — asked where empty.
    const ct = await _deps.contract({ ...part, why, network: m.network }, m.nodes, { asOf, head, companies: targets, docs: new Map(list.map(d => [d.symbol, d])), names, onUsage })
    cost += ct.extra_usd ?? 0
    gaps.push(...(ct.gaps ?? []), ...(ct.ok ? [] : [ct.reason]))
    const mapped = [...m.nodes, ...(ct.added ?? [])], network = m.network
    // The links: the part's questions against EVERY live question — the main network's and every other part's (layers
    // §8.9, Roy 2026-12-03: "links possible between companies paths and all other branches").
    const l = await _deps.links(mapped, linkCandidates(head, others))
    cost += l.cost_usd ?? 0
    if (!l.ok) gaps.push(`${part.key}: the links call failed; the part has none`)
    const record = { key: part.key, kind: part.kind, source: part.source, opened_on: asOf, status: 'open', name: part.name ?? null, basket: part.basket ?? null, symbol: part.symbol ?? null, code: part.code ?? null,
        why, shortlist: list.map(d => d.symbol), picked, network, contract: ct.contract ?? null, cost_usd: cost, dropped: built.dropped.length }
    for (const n of mapped.filter(isEps)) taken.add(n.earnings.symbol)
    return { ok: true, part: record, nodes: mapped, links: l.links ?? [], cost_usd: cost, gaps }
}

/**
 * What a part's new questions may be linked to (layers §8.9): every live main question and every live question of the
 * other parts (`others`), once each. Pure.
 */
export function linkCandidates(head, others = []) {
    const seen = new Set()
    return [...(head?.nodes ?? []), ...others].filter(n => n.status === 'live' && !seen.has(n.node_id) && seen.add(n.node_id))
}

/**
 * The main network's branches a part's companies are mapped on (layers §8.6, Roy 2026-11-28): every option of the live main
 * questions behind the part (partBranches' questions), except a branch that has a company question of the part hanging
 * under it — that question carries the branch for the companies, so it is never counted twice. Pure.
 */
export function networkBranches(nodes, head, branches) {
    const ids = new Set(branches.map(b => b.node_id))
    const hung = new Set(nodes.filter(n => n.given).map(n => `${n.given.node_id}|${n.given.option}`))
    const main = (head?.nodes ?? []).filter(n => ids.has(n.node_id) && n.status === 'live')
    return branchList(main, head?.nodes ?? []).filter(b => !hung.has(`${b.node_id}|${b.option}`)).map(b => ({ ...b, network: true }))
}

/**
 * The company mapping of one part (prompts/situation_company_map.md): its questions' branches and the main network's
 * branches it stands on (networkBranches), onto its picked companies as `C_` codes — every effect RELATIVE TO THE
 * COMPANY'S OWN INDUSTRY, the way its calls are graded — MAP_RUNS runs agreed. → `{ ok, nodes (effects set), network:
 * [{ node_id, option, effects }] (the main branches that move a company) }` or `{ ok: false, reason }`.
 */
export async function mapPart(nodes, targets, { head, above = [], branches = [], names = new Map(), onUsage }) {
    const codes = new Set(targets.map(t => companyCode(t.symbol)))
    const net = networkBranches(nodes, head, branches)
    const bl = [...branchList(nodes, [...above, ...nodes]), ...net]
    // In batches under a cheap test model, a branch left out asked again (industries.askInBatches, 2026-12-09).
    const ask = (chunk, notes) => _deps.call({ model: modelFor(MAP_MODEL), effort: MAP_EFFORT, systemPrompt: _deps.mapSystem(), user: mapPromptFor(targets, chunk, names, notes), schema: mapSchema(), onUsage })
        .then(r => (r?.data ? shapeEffects(r.data, chunk, codes) : null)).catch(err => { logger.warn(LOG, 'a company mapping run failed', { error: err.message }); return null })
    // ONE SET, as the main mapping (industries.targetSets — a set registered by code, e.g. a company's share classes).
    const sets = targetSets([...codes].map(code => ({ code })))
    const check = sets.size ? (b, list) => { const gaps = setGaps(list, sets); return gaps.length ? setNote(gaps) : null } : null
    const whole = (fx) => (sets.size ? setsWhole(fx, sets).effects : fx)
    const one = () => askInBatches(bl, ask, { log: LOG, what: 'company mapping', check })
    const runs = (await Promise.all(Array.from({ length: runsFor(MAP_RUNS) }, one))).filter(Boolean)
    if (!runs.length) return { ok: false, reason: 'no mapping run answered' }
    const effects = whole(runs.length === 1 ? runs[0].effects : agreeEffects(whole(runs[0].effects), whole(runs[1].effects)).effects)
    return {
        ok: true,
        nodes: fillDegrees(nodes.map(n => ({ ...n, options: n.options.map(x => ({ ...x, effects: effects.get(`${n.node_id}|${x.key}`) ?? [] })) }))).nodes,
        network: net.map(b => ({ node_id: b.node_id, option: b.option, effects: effects.get(`${b.node_id}|${b.option}`) ?? [] })).filter(b => b.effects.length),
    }
}

// ─── 5c: the scores ───
/**
 * The company scores → `Map(part key → [rows])`: ONE sampling of the head's nodes and links plus every part's live
 * questions and links, the company effects only — the parts' questions' and the main branches' mapped onto the
 * companies (`part.network`, relative to their industry). A row: industries.scoreIndustries' (p_win, p_lose, paths, open, held)
 * for a `C_` code, and `call` (win | lose | null) by the network's rule.
 * ABSOLUTE (absolute-odds.md; Roy 2026-12-08): a company's row is its OWN move — the market's and its basket's effects
 * from the head's branches added to its own (industries.absoluteEffects), `chains` its chains (partChains). Pure.
 */
export function scoreParts(head, parts, cnodes, clinks, names = new Map(), chains = new Map()) {
    const nodes = [...(head?.nodes ?? []), ...cnodes]
    // The head's own effects (the market's, the baskets') beside the company questions' — the entity's own move needs them.
    const effects = new Map([...(head?.nodes ?? []), ...cnodes].flatMap(n => (n.options ?? []).map(o => [`${n.node_id}|${o.key}`, o.effects ?? []])))
    // The main branches mapped onto the parts' companies (mapPart's `network`): a company in two parts takes one effect
    // a branch (the first part's), never two.
    for (const p of parts) for (const b of p.network ?? []) {
        const k = `${b.node_id}|${b.option}`, had = effects.get(k) ?? []
        effects.set(k, [...had, ...b.effects.filter(e => !had.some(x => x.code === e.code))])
    }
    const targets = parts.flatMap(p => p.picked.map(c => ({ code: companyCode(c.symbol), name: names.get(c.symbol) ?? c.symbol, level: COMPANY_LEVEL })))
    const rows = scoreIndustries(nodes, [...(head?.links ?? []), ...clinks], effects, targets, { asOf: head?.run?.as_of ?? null, chains })
    const byCode = new Map(rows.map(r => [r.code, r]))
    return new Map(parts.map(p => [p.key, p.picked.map(c => byCode.get(companyCode(c.symbol))).filter(Boolean).map(r => ({ ...r, symbol: r.code.slice(2), call: callSide(r) }))]))
}

/** The parts' companies' chains (absolute-odds.md) → Map(C_ code → chain). Throws on a failed read: never scored without them. */
export async function partChains(parts) {
    return _deps.chains(parts.flatMap(p => (p.picked ?? []).map(c => c.symbol)))
}

// ─── 5g: one network across the layer (layers §8.9, Roy 2026-12-03) ───
export const MAIN_LINK_NOTE = 'The questions whose story name starts with ind_, theme_ or co_ are COMPANY questions (one company part each). '
    + 'Give ONLY links between a NEW question and a company question, either way: which options of one raise or lower which options of the other.'

/** The main questions asked to be linked to the company questions in one call, at most (the newest first). */
export const MAIN_LINK_CAP = 40
/** The main questions already asked once (`_id` the node id): never asked again. */
export const MAINLINKS = 'situation_company_mainlinks'

/**
 * THE MAIN QUESTIONS linked to the company questions → `{ byPart: Map(part key → links), count, asked: [node_id],
 * cost_usd }`. The live main questions no part links to yet and never asked (`tried`), the newest first, at most
 * MAIN_LINK_CAP — after a full build all of them are new, and the rest follow in the weeks after — against every live
 * question of `parts`, in ONE links call; only a link with exactly one company end is kept, on the part that holds that
 * end. A failed call is a `failed` row, never a stop (and nothing counts as asked).
 */
export async function linkNewMain(head, cnodes, parts, tried = new Set(), failed = []) {
    const out = { byPart: new Map(), count: 0, asked: [], cost_usd: 0 }
    const keys = new Set(parts.map(p => p.key))
    const co = cnodes.filter(n => n.status === 'live' && keys.has(n.part))
    if (!co.length) return out
    const linked = new Set(parts.flatMap(p => (p.links ?? []).flatMap(l => [l.from?.node_id, l.to?.node_id])))
    const main = (head?.nodes ?? []).filter(n => n.status === 'live')
    const fresh = main.filter(n => !linked.has(n.node_id) && !tried.has(n.node_id) && !n.part)
        .sort((a, b) => String(b.asked_on ?? '').localeCompare(String(a.asked_on ?? ''))).slice(0, MAIN_LINK_CAP)
    if (!fresh.length) return out
    const home = new Map(co.map(n => [n.node_id, n.part]))
    const r = await _deps.mainLinks([...main, ...co], fresh.map(n => n.node_id), MAIN_LINK_NOTE)
    out.cost_usd = r?.cost_usd ?? 0
    if (!r?.ok) { failed.push({ key: 'main_links', reason: "the links call for the week's new main questions failed", cost_usd: out.cost_usd }); return out }
    out.asked = fresh.map(n => n.node_id)
    for (const l of r.links ?? []) {
        const a = home.get(l.from.node_id), b = home.get(l.to.node_id)
        if (Boolean(a) === Boolean(b)) continue   // main ↔ main is the weekly's own; company ↔ company is the parts'
        const key = a ?? b
        if (!out.byPart.has(key)) out.byPart.set(key, [])
        out.byPart.get(key).push(l)
        out.count++
    }
    logger.info(LOG, `the week's new main questions: ${fresh.length} linked to the company questions — ${out.count} link(s)`, { cost_usd: out.cost_usd.toFixed(3) })
    return out
}

// ─── 5d: the weekly review and closing ───
/** An industry part closes after this many weeks in a row neither called nor flagged (Roy, 2026-11-27). */
export const CLOSE_QUIET_WEEKS = 2
/** The days of company news a review reads (at most; since the last review when sooner). */
export const REVIEW_DAYS = 7
/** The update decisions a part's weekly review applies: it writes no new questions or options (Roy, 2026-11-27). */
export const REVIEW_DECISIONS = Object.freeze(['moves_option', 'resolves', 'none'])

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

/**
 * Does an OPEN part close this week (layers §8.6 6)? → `{ close, why, quiet_weeks }`. An industry: 2 weeks in a row out of
 * the openings (neither called nor flagged); a theme: no longer live; a single company: no live question left. Pure.
 */
export function closeVerdict(part, { candidateKeys = new Set(), liveThemes = new Set(), liveCount = 0 } = {}) {
    if (part.kind === 'ind') {
        const quiet = candidateKeys.has(part.key) ? 0 : (part.quiet_weeks ?? 0) + 1
        return { close: quiet >= CLOSE_QUIET_WEEKS, why: quiet >= CLOSE_QUIET_WEEKS ? `neither called nor flagged for ${quiet} weeks` : null, quiet_weeks: quiet }
    }
    if (part.kind === 'theme') return { close: !liveThemes.has(part.code), why: liveThemes.has(part.code) ? null : 'the theme is no longer live', quiet_weeks: 0 }
    return { close: liveCount === 0, why: liveCount === 0 ? 'every question is answered or ended' : null, quiet_weeks: 0 }
}

/** The weekly's header: a company part, only moves, resolutions and the due questions; `byCode` the EPS questions' numbers, whose odds may move but which are never resolved. Pure. */
export function reviewHeader(part, byCode = []) {
    return [`A COMPANY PART (${part.key}): ${clean(part.why, 600)}`,
        'THE NETWORK below is this part\'s questions only, about its companies; the articles are those companies\' news.',
        'Decide only `moves_option`, `resolves` or `none` this week: no new options, no new questions, nothing `outside`.',
        ...(byCode.length ? [`Question${byCode.length > 1 ? 's' : ''} ${byCode.join(', ')} (EPS against the consensus) ${byCode.length > 1 ? 'are' : 'is'} answered from the reported numbers by code, never by you: move the odds on news (a pre-announcement, a guidance change), never resolve ${byCode.length > 1 ? 'them' : 'it'}.`] : [])].join('\n')
}

/** The part's companies' news `from` → `until` → articles (noise out, at most PER_NAME a company). Never throws. */
export async function partNews(symbols, from, until) {
    try {
        const rows = (await _deps.news(symbols, from, until)).filter(r => !isNoise(r.title))
        const per = new Map()
        const kept = rows.filter(r => { const k = r.symbol ?? ''; per.set(k, (per.get(k) ?? 0) + 1); return per.get(k) <= PER_NAME })
        return { articles: mergeArticles([kept.map(r => toArticle({ ...r, published_at: String(r.publishedDate ?? r.published_at ?? r.date ?? '').replace(' ', 'T') || null, source: { name: r.site ?? r.publisher ?? 'FMP stock news' } }, 'FMP stock news'))], until), gap: null }
    } catch (err) { return { articles: [], gap: `news: ${err.message}` } }
}

/**
 * ONE part's weekly (layers §8.6 5): its companies' news since the last review, the network's own update call
 * (prompts/situation_update.md, the update's schema whole) on the part's live questions with a company header, the
 * resolution check, then update.applyAnswer — only moves, resolutions and the due questions are applied (the review
 * writes no new questions or options; any the model writes are listed `skipped`). An
 * EPS question's odds may move, but it is never resolved here (code answers it). No news and nothing due: no call.
 * → `{ ok, nodes, moved, resolved, refused, skipped, articles, cost_usd, gap }` (`nodes`: the part's, changed). Never throws.
 */
export async function reviewPart(part, nodes, { asOf, names = new Map() }) {
    const live = nodes.filter(n => n.status === 'live')
    const since = part.reviewed_on && part.reviewed_on > addDays(asOf, -REVIEW_DAYS) ? part.reviewed_on : addDays(asOf, -REVIEW_DAYS)
    if (!live.length) return { ok: true, nodes, moved: [], resolved: [], refused: [], skipped: [], articles: 0, cost_usd: 0, gap: null }
    const { articles, gap } = await partNews((part.picked ?? []).map(p => p.symbol), since, asOf)
    const due = live.some(n => !isEps(n) && n.resolve_by && n.resolve_by <= asOf)
    if (!articles.length && !due) return { ok: true, nodes, moved: [], resolved: [], refused: [], skipped: [], articles: 0, cost_usd: 0, gap }
    let cost = 0, payer = null
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    const onUsage = (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) }
    const list = numbered(nodes)
    // An EPS question is answered by CODE only (companyEarnings.resolveEps): the review may move its odds, never answer it.
    const byCode = list.filter(x => isEps(x.node)).map(x => x.n)
    let res
    try {
        res = await _deps.call({ model: modelFor(PART_MODEL), effort: PART_EFFORT, systemPrompt: _deps.updateSystem(), user: updatePrompt(asOf, since, list, articles, [], reviewHeader(part, byCode), { names }), schema: updateSchema(), onUsage })
    } catch (err) { return { ok: false, reason: `${part.key}: the review failed: ${err.message}`, cost_usd: cost } }
    if (!res?.data) return { ok: false, reason: `${part.key}: the review returned no answer`, cost_usd: cost }
    const skipped = (res.data.events ?? []).filter(e => !REVIEW_DECISIONS.includes(e.decision)).map(e => ({ decision: e.decision, summary: clean(e.summary, 300) }))
    const coded = new Set(byCode)
    const data = { ...res.data, events: (res.data.events ?? []).filter(e => REVIEW_DECISIONS.includes(e.decision) && !(e.decision === 'resolves' && coded.has(e.node))),
        due: (res.data.due ?? []).filter(d => !coded.has(d.node)) }
    const checked = await withChecks(data, list, asOf, names, _deps.check)
    cost += checked.cost_usd ?? 0
    const a = applyAnswer(checked.data, list, nodes, asOf, nodes[0]?.layer)
    const moved = a.decisions.filter(d => d.decision === 'moves_option' && d.applied).map(d => d.node_id)
    return { ok: true, nodes: a.nodes, moved, resolved: a.resolved, refused: a.refused, skipped, articles: articles.length, cost_usd: cost, gap: [gap, checked.gap].filter(Boolean).join('; ') || null }
}

/**
 * The company questions whose branch can no longer happen — its question answered another way, dropped, or GONE from the
 * network — dropped with anything under them: THE MAIN NETWORK'S RULE on every layer (propagate.dropOrphans over the head
 * and the parts together; one-source.md §2.6, Roy 2026-12-07: "main network rule" — the earlier "stands alone" for a
 * branch missing from the head, `was_under`, is gone). → `{ cnodes, dropped }`. Pure.
 */
export function dropFallen(head, cnodes) {
    const ids = new Set(cnodes.map(n => n.node_id))
    const r = dropOrphans([...(head?.nodes ?? []), ...cnodes])
    return { cnodes: r.nodes.filter(n => ids.has(n.node_id)), dropped: r.dropped.filter(d => ids.has(d.node.node_id)).map(d => d.node.node_id) }
}

// ─── 5f: the board ───
const KIND_ORDER = { ind: 0, theme: 1, co: 2 }
/**
 * The board's Companies section (layers §8.6 10): the parts open or closed-and-running, cap order (industries, themes,
 * single companies) then newest first; each with its companies (name, exposure, the latest score and call) and its
 * questions (live and answered; dropped left out). Read only. → `{ parts }`.
 */
export async function listParts() {
    const db = await _deps.db()
    const parts = await db.collection(PARTS).find({ status: { $in: ['open', 'closed'] } }, { projection: { _id: 0 } }).toArray()
    if (!parts.length) return { parts: [] }
    const keys = parts.map(p => p.key), symbols = [...new Set(parts.flatMap(p => (p.picked ?? []).map(c => c.symbol)))]
    const [nodes, looks] = await Promise.all([
        readCompany({ parts: keys, status: ['live', 'resolved'] }, { db, projection: HEAVY }),
        db.collection(LOOK).find({ symbol: { $in: symbols } }, { projection: { _id: 0, symbol: 1, name: 1 } }).toArray(),
    ])
    const name = new Map(looks.map(d => [d.symbol, d.name]))
    const shown = parts.map(p => {
        const rows = new Map((p.scores?.rows ?? []).map(r => [r.symbol, r]))
        return {
            key: p.key, kind: p.kind, source: p.source, status: p.status, name: p.name ?? null, symbol: p.symbol ?? null, code: p.code ?? null, basket: p.basket ?? null,
            why: p.why, opened_on: p.opened_on, reviewed_on: p.reviewed_on ?? null, closed_on: p.closed_on ?? null, closed_why: p.closed_why ?? null, scored_on: p.scores?.as_of ?? null,
            network: (p.network ?? []).map(b => ({ node_id: b.node_id, option: b.option, effects: b.effects.map(e => ({ symbol: String(e.code).slice(2), direction: e.direction, bucket: e.bucket })) })),
            companies: (p.picked ?? []).map(c => { const r = rows.get(c.symbol); return { symbol: c.symbol, name: name.get(c.symbol) ?? null, exposure: c.exposure, p_win: r?.p_win ?? null, p_lose: r?.p_lose ?? null, call: r?.call ?? null } }),
            questions: nodes.filter(n => n.part === p.key).sort((a, b) => String(a.resolve_by ?? '9').localeCompare(String(b.resolve_by ?? '9'))).map(n => ({
                node_id: n.node_id, question: n.question, status: n.status, resolve_by: n.resolve_by ?? null, given: n.given ?? null, was_under: n.was_under ?? null, about: n.about ?? [], resolved: n.resolved ?? null, earnings: n.earnings?.kind ?? null,
                options: n.options.map(o => ({ key: o.key, label: o.label, p: o.p, first: n.first_p?.[o.key] ?? null, effects: (o.effects ?? []).map(e => ({ symbol: String(e.code).slice(2), direction: e.direction, bucket: e.bucket })) })),
            })),
        }
    })
    shown.sort((a, b) => (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1) || String(b.opened_on).localeCompare(String(a.opened_on)))
    return { parts: shown }
}

// ─── the day ───
/**
 * THE DAILY SCORE (Roy, 2026-12-08: "if it's not a model call, let's score all of them every day"): every open part scored
 * on today's network read and its questions as they stand — scoreParts, code only, no model — written as the part's
 * `scores` and a history row a company a day. The WEEK's marks stay the weekly run's: `scores_week` (the baseline the
 * flags measure a move from, flags.moveBase) and the frozen calls are never touched here. → `{ ok, as_of, parts,
 * companies }`.
 */
export async function scoreDaily({ asOf = null } = {}) {
    const today = asOf ?? _deps.now().toISOString().slice(0, 10)
    const head = await _deps.head()
    if (!head) return { ok: false, reason: 'no network to score on' }
    const db = await _deps.db()
    const parts = await db.collection(PARTS).find({ status: 'open' }, { projection: { _id: 0 } }).toArray()
    if (!parts.length) return { ok: true, as_of: today, parts: 0, companies: 0 }
    const coNames = new Map((await db.collection(LOOK).find({}, { projection: { _id: 0, symbol: 1, name: 1 } }).toArray()).map(d => [d.symbol, d.name]))
    const keys = new Set(parts.map(p => p.key))
    const cnodes = (await readCompany({ parts: [...keys], status: ['live', 'resolved'] }, { db })).filter(n => keys.has(n.part))
    const scores = scoreParts(head, parts, cnodes, parts.flatMap(p => p.links ?? []), coNames, await partChains(parts))
    let companies = 0
    for (const p of parts) {
        const rows = scores.get(p.key) ?? []
        companies += rows.length
        // The week's baseline, once (a part scored by the weekly run before the daily one existed holds it as `scores`).
        const week = !p.scores_week && p.scores && p.scores.as_of !== today ? { scores_week: p.scores } : {}
        await db.collection(PARTS).updateOne({ key: p.key }, { $set: { scores: { as_of: today, head: head.run?.run_id ?? null, rows }, ...week } })
        // Marked daily: the trend read (building.js) takes the weekly rows only — a day's row the weekly run writes over
        // comes back unmarked (CR 2026-12-08: five daily rows read as five weeks).
        for (const h of scoreHistoryRows(p.key, today, rows)) await db.collection(COMPANY_SCORES).replaceOne({ _id: h._id }, { ...h, daily: true }, { upsert: true })
    }
    logger.info(LOG, 'the daily score', { as_of: today, parts: parts.length, companies })
    return { ok: true, as_of: today, parts: parts.length, companies }
}

// ─── the week ───
/**
 * The company parts for a week (layers §8.6, §8.8), in order:
 *   0. the EPS questions whose report is out, answered by CODE (companyEarnings.resolveEps; one with no actual 45 days
 *      on is dropped); the companies the OPEN parts' live EPS questions take (`taken`: one report, one question);
 *   1. the WEEKLY of every part with live questions (open, or closed and still running): reviewPart, inside `budget`;
 *      then the questions whose main branch fell are dropped (dropFallen);
 *   2. CLOSING (closeVerdict; a single company counts its own questions, not the EPS one): an open part closes, or is
 *      `gone` when nothing of it is live;
 *   3. the week's new main questions linked to the parts' questions, then the company side spread;
 *   4. every OPEN part scored (a closed part's questions run on until answered, but it makes no calls).
 * THE PARTS WRITE NOTHING OF THEIR OWN since 2026-12-05 (prometheus-company-layer.md §11): no new openings, no weekly
 * follow-ups, no stories — the house analyst writes the companies' questions (his runs commit them through
 * questions.commitQuestions → mapPart) and their story (his trade); a user's Forecast question still opens its own (userQuestion).
 * A part reviewed in the last 6 days is not reviewed again (a rerun the same week). `save: false` (the DRY RUN) reads no
 * stored part and writes nothing. → `{ ok, eps_resolved, eps_dropped, reviewed, closed, gone, kept, failed, scores,
 * grades, cost_usd }`.
 */
export async function runParts({ asOf = null, save = true, budget = Infinity } = {}) {
    const today = asOf ?? _deps.now().toISOString().slice(0, 10)
    const head = await _deps.head()
    if (!head) return { ok: false, reason: 'no network to hang the parts on' }
    const flags = await _deps.flags(null)
    if (!flags) return { ok: false, reason: 'no week flagged yet' }
    const db = await _deps.db()
    const stored = save ? await db.collection(PARTS).find({ status: { $in: ['open', 'closed'] } }, { projection: { _id: 0 } }).toArray() : []
    const themes = await _deps.themes().catch(() => [])
    const looks = await db.collection(LOOK).find({}, { projection: { _id: 0 } }).toArray()
    const coNames = new Map(looks.map(d => [d.symbol, d.name]))
    const codeNames = new Map(looks.map(d => [companyCode(d.symbol), d.name]))
    let cost = 0
    const failed = [], reviewed = []
    // The questions whose numbers were SET this week (reviewed moves): fresh anchors before the spread (5g).
    const setNow = new Set()

    // 1. The weekly.
    let cnodes = stored.length ? await readCompany({ parts: stored.map(p => p.key), status: ['live', 'resolved'] }, { db }) : []
    const before = new Map(cnodes.map(n => [n.node_id, JSON.stringify(n)]))
    // As read: a node written back only if nobody changed it meanwhile (review 2026-12-07: a question Proteus's grades
    // resolved during the run went back to live).
    const asRead = new Map(cnodes.map(n => [n.node_id, { status: n.status, changed_on: n.changed_on ?? null }]))
    const weekAgo = addDays(today, -(REVIEW_DAYS - 1))
    // 0. The EPS questions whose report is out, answered by CODE from FMP's numbers (companyEarnings.resolveEps): no model.
    const eps = await resolveEps(cnodes, today, resolve)
    cnodes = eps.nodes
    for (const g of eps.gaps) logger.warn(LOG, g)
    for (const p of stored) {
        // Proteus's questions in the part (a price path) are answered by code on the bars, never reviewed on the news.
        const mine = cnodes.filter(n => n.part === p.key && n.by !== PROTEUS_BY)
        if (!mine.some(n => n.status === 'live') || (p.reviewed_on && p.reviewed_on >= weekAgo)) continue
        if (cost >= budget) { failed.push({ key: p.key, reason: `the budget ($${budget}) is spent: not reviewed` }); continue }
        const r = await reviewPart(p, mine, { asOf: today, names: codeNames })
        cost += r.cost_usd ?? 0
        if (!r.ok) { failed.push({ key: p.key, reason: r.reason, cost_usd: r.cost_usd }); continue }
        const got = new Map(r.nodes.map(n => [n.node_id, n]))
        cnodes = cnodes.map(n => got.get(n.node_id) ?? n)
        for (const id of r.moved ?? []) setNow.add(id)
        p.reviewed_on = today
        reviewed.push({ key: p.key, articles: r.articles, moved: r.moved, resolved: r.resolved.map(x => ({ node_id: x.node_id, option: x.option, unforeseen: x.unforeseen })), refused: r.refused.length, skipped: r.skipped, gap: r.gap, cost_usd: r.cost_usd })
        logger.info(LOG, `${p.key}: reviewed — ${r.articles} articles, ${r.moved.length} moved, ${r.resolved.length} answered${r.skipped.length ? `, ${r.skipped.length} new question(s)/option(s) not applied (the review writes none)` : ''}`, { cost_usd: (r.cost_usd ?? 0).toFixed(3) })
    }
    const fallen = dropFallen(head, cnodes)
    cnodes = fallen.cnodes
    if (fallen.dropped.length) logger.info(LOG, 'follow-ups dropped with their branch (answered the other way, or gone)', { n: fallen.dropped.length })
    // The week's openings are still READ: an industry no longer called, a theme no longer live, closes (closeVerdict).
    const candidates = openers({ industries: head.industries ?? [], flags, themes })
    const candidateKeys = new Set(candidates.map(c => c.key)), liveThemes = new Set(themes.map(t => t.code))

    // 2. Closing. A single company closes when none of ITS questions is live (the EPS question runs on, never keeps it open).
    const liveOf = (key) => cnodes.filter(n => n.part === key && n.status === 'live').length
    const keep = [], closed = [], gone = []
    for (const p of stored) {
        if (p.status === 'closed') { if (!liveOf(p.key)) gone.push(p); continue }
        const v = closeVerdict(p, { candidateKeys, liveThemes, liveCount: ownLive(cnodes, p.key) })
        if (!v.close) { keep.push({ ...p, quiet_weeks: v.quiet_weeks }); continue }
        if (liveOf(p.key)) closed.push({ ...p, status: 'closed', closed_on: today, closed_why: v.why }); else gone.push({ ...p, closed_on: today, closed_why: v.why })
    }

    // 3. THE WEEK'S NEW MAIN QUESTIONS linked to the company questions (layers §8.9): a company question is linked to the
    // network when it is written; a main question written after it is linked to the company questions here, once.
    const goneKeys = new Set(gone.map(p => p.key))
    const running = stored.filter(p => !goneKeys.has(p.key))
    const tried = save ? new Set((await db.collection(MAINLINKS).find({}, { projection: { _id: 1 } }).toArray()).map(d => String(d._id))) : new Set()
    // The main questions are linked to the company's own questions; Proteus's hang off the house's by his own links.
    const mainNew = await linkNewMain(head, cnodes.filter(n => n.by !== PROTEUS_BY), running, tried, failed)
    cost += mainNew.cost_usd
    for (const p of stored) if (mainNew.byPart.has(p.key)) p.links = [...(p.links ?? []), ...mainNew.byPart.get(p.key)]

    // 3b. THE COMPANY SIDE SPREAD (5g, layers §8.9): the parts' questions moved along their links by what moved since their
    // anchors — a main branch, another part's question — the main network fixed beside them. A question whose numbers were
    // set this week, or that has no anchor yet, is anchored now.
    const runningKeys = new Set(running.map(p => p.key))
    const side = cnodes.filter(n => runningKeys.has(n.part))
    const anchorIds = side.filter(n => n.status === 'live' && (setNow.has(n.node_id) || !n.anchor)).map(n => n.node_id)
    const spread = spreadSide(side, running.flatMap(p => p.links ?? []), head.nodes ?? [], head.links ?? [], { anchorIds, asOf: today })
    const moved = new Map(spread.nodes.map(n => [n.node_id, n]))
    cnodes = cnodes.map(n => moved.get(n.node_id) ?? n)

    // 4. The scores of the open parts.
    const parts = keep.map(p => ({ ...p, links: stored.find(x => x.key === p.key)?.links ?? p.links }))
    const openKeys = new Set(parts.map(p => p.key))
    const scored = cnodes.filter(n => openKeys.has(n.part))
    const scores = scoreParts(head, parts, scored, parts.flatMap(p => p.links ?? []), coNames, await partChains(parts))
    let grades = null
    if (save) {
        const changed = cnodes.filter(n => before.get(n.node_id) !== JSON.stringify(n))
        const answered = []
        for (const n of changed) {
            const r = asRead.get(n.node_id)
            const w = await updateCompany(r ? { node_id: n.node_id, status: r.status, changed_on: r.changed_on } : { node_id: n.node_id }, n, { db, upsert: !r })
            if (r && w?.matchedCount === 0) { logger.info(LOG, 'a question changed during the run: not written back', { node_id: n.node_id }); continue }
            if (n.status === 'resolved' && r?.status !== 'resolved') answered.push(n)
        }
        // The questions answered this run (the EPS by code, the review on the news), graded — written first, so a grade
        // never stands for an answer that was not saved.
        const questionsGraded = answered.length ? await _deps.gradeQuestions(answered) : 0
        for (const id of mainNew.asked) await db.collection(MAINLINKS).updateOne({ _id: id }, { $set: { on: today } }, { upsert: true })
        // The week's new main questions' links, on the parts that hold their company end — through THE ONE LINK WRITER
        // (links.js: both ends checked, once a pair, one way), added, never the list re-set (review 2026-12-07).
        const ends = [...(head.nodes ?? []), ...cnodes]
        for (const p of stored) {
            if (!mainNew.byPart.has(p.key)) continue
            const r = await addLinks(db, p.key, mainNew.byPart.get(p.key), { nodes: ends, by: 'network' })
            if (r.refused.length) logger.info(LOG, `${p.key}: links refused by the writer`, { refused: r.refused.map(x => x.reason) })
        }
        for (const p of keep) await db.collection(PARTS).updateOne({ key: p.key }, { $set: { quiet_weeks: p.quiet_weeks ?? 0, reviewed_on: p.reviewed_on ?? null } })
        for (const p of closed) await db.collection(PARTS).updateOne({ key: p.key }, { $set: { status: 'closed', closed_on: p.closed_on, closed_why: p.closed_why, reviewed_on: p.reviewed_on ?? null } })
        for (const p of gone) await db.collection(PARTS).updateOne({ key: p.key }, { $set: { status: 'gone', gone_on: today, ...(p.closed_on ? { closed_on: p.closed_on, closed_why: p.closed_why } : {}) } })
        // Last week's scores kept beside (flags.js: a company's big move since the week before) — the WEEK's score
        // (`scores_week`), never the daily score's last day (scoreDaily, 2026-12-08); a part from before it, its `scores`.
        for (const p of parts) {
            const now = { as_of: today, head: head.run?.run_id ?? null, rows: scores.get(p.key) ?? [] }
            const lastWeek = p.scores_week ?? p.scores
            await db.collection(PARTS).updateOne({ key: p.key }, { $set: { scores: now, scores_week: now, ...(lastWeek && lastWeek.as_of !== today ? { scores_prev: lastWeek } : {}) } })
        }
        // EVERY week's scores KEPT (building.md §3, Roy 2026-12-07: "fix companies so their trend is identified also"): a row
        // a company a part a week — this week's, and last week's again (idempotent: the history starts with the week before).
        const history = parts.flatMap(p => [...scoreHistoryRows(p.key, today, scores.get(p.key) ?? []), ...(p.scores?.as_of && p.scores.as_of !== today ? scoreHistoryRows(p.key, p.scores.as_of, p.scores.rows ?? []) : [])])
        for (const h of history) await db.collection(COMPANY_SCORES).replaceOne({ _id: h._id }, h, { upsert: true })
        // 5e: the week's company calls frozen (one a company a week), then every old enough call graded.
        const frozen = callRecords(scores, new Map(looks.map(d => [d.symbol, d.basket])), today, head.run?.run_id ?? null)
        for (const c of frozen) for (const row of callRowsOf(c)) await db.collection(CALLS).replaceOne({ _id: row._id }, row, { upsert: true })
        grades = { frozen: frozen.length, questions: questionsGraded, ...(await _deps.grade(today)) }
    }
    return { ok: true, as_of: today, head: head.run?.run_id ?? null, candidates: candidates.length, main_links: mainNew.count, spread: { changes: spread.changes.length, rounds: spread.rounds, settled: spread.settled }, eps_resolved: eps.resolved, eps_dropped: eps.dropped, reviewed, dropped: fallen.dropped, closed: closed.map(p => p.key), gone: gone.map(p => p.key), kept: keep.map(p => p.key), failed, scores, grades, cost_usd: cost }
}
