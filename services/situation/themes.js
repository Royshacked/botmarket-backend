// THEMES (situation-network-layers.md §8.4; Roy, 2026-11-27): a named group of listed companies that may cross industries
// (Grid equipment, Quantum, GLP-1 pills) — a unit PARALLEL to an industry. The network maps every branch to the live themes
// as it does to the industries, scores and calls them over the same paths, and asks stories that decide them; a theme's
// calls are graded as their OWN series (a price index of its members: to be built before grading), so the industry test is
// unchanged. Its own company layer comes with the company stage.
//
// A theme is PROPOSED (its members and dated evidence from a web search, proposeTheme) and goes LIVE only when Roy
// confirms it; at most MAX_LIVE live at once. Inside the network a theme is a row like an industry: level 'theme',
// code `T_<slug>`, so the mapping, the scores, the call rule and the limits work for it unchanged.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { getDb } from '../../providers/mongodb.provider.js'
import { callAnthropicWebSearch } from '../../providers/anthropic.provider.js'
import { getListingProfile } from '../../providers/fmp.provider.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { realDate } from './model.js'
import { readItems, WEB_MODEL } from './webNews.js'
import { modelFor } from './testModel.js'

const LOG = '[situation.themes]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_theme_propose.md'), LOG)
const _finderPrompt = makePromptLoader(join(__dirname, '../../prompts/situation_theme_finder.md'), LOG)

export const THEMES = 'situation_themes'
export const MAX_LIVE = 10
export const THEME_STATUSES = Object.freeze(['proposed', 'live', 'dropped'])
export const NAMED_BY = Object.freeze(['roy', 'finder', 'scan'])
/** The level a theme carries among the scored rows. */
export const THEME_LEVEL = 'theme'

const _deps = {
    db: () => getDb(), now: () => new Date(),
    call: (args) => callAnthropicWebSearch(args), system: () => _prompt(), finderSystem: () => _finderPrompt(),
    listing: (symbol) => getListingProfile(symbol),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setDeps(d) { Object.assign(_deps, d) }

const text = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
/** A theme's code from its name: `T_` and a lower_snake slug, 24 characters of whole words after it. Pure. */
export const themeCode = (name) => {
    const words = String(name ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    // Whole words while they fit (a first word longer than 24 is cut): "Satellite broadband", not "satellite_broadban".
    let slug = (words[0] ?? '').slice(0, 24)
    for (const w of words.slice(1)) { if (slug.length + 1 + w.length > 24) break; slug += `_${w}` }
    return `T_${slug}`
}
/** Is this a theme's code? Pure. */
export const isThemeCode = (code) => /^T_[a-z0-9_]+$/.test(String(code ?? ''))

/** A theme record, checked → `{ ok, value }` or `{ ok: false, reason }`. Pure. */
export function checkTheme(input = {}) {
    const name = text(input.name, 60)
    if (!name) return { ok: false, reason: 'a theme needs its name' }
    const code = input.code && isThemeCode(input.code) ? input.code : themeCode(name)
    if (code.length < 3) return { ok: false, reason: 'a theme needs a name with letters' }
    const status = THEME_STATUSES.includes(input.status) ? input.status : 'proposed'
    const members = (Array.isArray(input.members) ? input.members : [])
        .map(m => ({ symbol: text(m?.symbol, 12).toUpperCase(), name: text(m?.name, 80), why: text(m?.why, 200) || null }))
        .filter(m => /^[A-Z][A-Z0-9.-]{0,11}$/.test(m.symbol))
        .filter((m, i, xs) => xs.findIndex(y => y.symbol === m.symbol) === i).slice(0, 40)
    if (status === 'live' && members.length < 2) return { ok: false, reason: `${name}: a live theme needs at least two member companies` }
    const evidence = (Array.isArray(input.evidence) ? input.evidence : [])
        .map(e => ({ date: realDate(e?.date) ? e.date : null, text: text(e?.text, 300), url: text(e?.url, 400) || null })).filter(e => e.text).slice(0, 12)
    return { ok: true, value: {
        code, name, status, description: text(input.description, 600) || null, members, evidence,
        named_by: NAMED_BY.includes(input.named_by) ? input.named_by : 'roy',
        created_on: realDate(input.created_on) ? input.created_on : null, confirmed_on: realDate(input.confirmed_on) ? input.confirmed_on : null,
        dropped_on: realDate(input.dropped_on) ? input.dropped_on : null,
    } }
}

/**
 * The live themes as rows beside the industries `{ basket, level: 'theme', code, name, sens: null, reactions: [], theme }`:
 * the mapping reads them (exposure.exposureLine says what each is), the scoring scores them. Pure.
 */
export function themeTargets(themes = []) {
    return themes.filter(t => t.status === 'live').map(t => ({ basket: `${THEME_LEVEL}:${t.code}`, level: THEME_LEVEL, code: t.code, name: `${t.name} (theme)`, sens: null, reactions: [],
        theme: { description: t.description, members: t.members.map(m => m.symbol) } }))
}

/** The industries with the live themes added (each once). Pure. */
export function withThemes(industries = [], themes = []) {
    const have = new Set(industries.map(i => i.code))
    return [...industries, ...themeTargets(themes).filter(t => !have.has(t.code))]
}

/** The live themes for the joined reading: what each is and its latest evidence, so the stories can decide them. Pure. */
export function themeLines(themes = []) {
    const live = themes.filter(t => t.status === 'live')
    if (!live.length) return []
    return ['THE THEMES TO WATCH (each a group of listed companies across industries; code, name, members, evidence):',
        ...live.map(t => `- ${t.code} ${t.name}: ${t.description ?? ''} Members: ${t.members.map(m => m.symbol).join(', ')}.${t.evidence.length ? ` Latest: ${t.evidence.slice(0, 3).map(e => `${e.date ?? 'undated'} ${e.text}`).join('; ')}` : ''}`)]
}

// ─── the proposer (Roy, 2026-11-27: the model proposes the members, Roy confirms) ───
export const EVIDENCE_DAYS = 120
export const THEME_SEARCHES = 6

/** The answer's lines → `{ description, members, evidence, refused }`; evidence kept as webNews keeps news. Pure. */
export function readProposal(text, results, from, until) {
    const lines = String(text ?? '').split('\n').map(l => l.trim())
    const description = lines.find(l => /^DESCRIPTION\s*\|/.test(l))?.split('|').slice(1).join('|').trim() || null
    const members = lines.filter(l => /^MEMBER\s*\|/.test(l)).map(l => l.split('|').map(x => x.trim()))
        .map(([, symbol, name, ...why]) => ({ symbol: String(symbol ?? '').toUpperCase(), name: name ?? '', why: why.join(' ') }))
    // Four fields here, the feed's five (date, url, source, title, text): the one sentence is the title.
    const ev = readItems(lines.filter(l => /^EVIDENCE\s*\|/.test(l)).map(l => `${l.replace(/^EVIDENCE\s*\|\s*/, '')} |`).join('\n'), results, from, until)
    return { description, members, evidence: ev.articles.map(a => ({ date: a.published_at.slice(0, 10), text: a.text || a.title, url: a.url })), refused: ev.refused }
}

/**
 * Propose a theme by web search: its description, members and dated evidence → saved as PROPOSED (Roy confirms).
 * A member the listings do not know, or no longer trading, is dropped and named. → `{ ok, theme, dropped, cost_usd }`.
 */
export async function proposeTheme({ name, note = null, named_by = 'roy', model = WEB_MODEL } = {}) {
    const n = text(name, 60)
    if (!n) return { ok: false, reason: 'a theme needs its name' }
    const until = _deps.now().toISOString().slice(0, 10)
    const from = new Date(Date.parse(`${until}T00:00:00Z`) - EVIDENCE_DAYS * 86400000).toISOString().slice(0, 10)
    let cost = 0, payer = null
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    let r
    try {
        r = await _deps.call({ model: modelFor(model), systemPrompt: _deps.system(), maxUses: THEME_SEARCHES,
            user: [`THE THEME: ${n}.`, note ? `THE NOTE: ${text(note, 500)}` : null, `THE WINDOW: ${from} to ${until}, both included. Today is ${until}.`, '', 'Search, then answer in lines.'].filter(Boolean).join('\n'),
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) } })
    } catch (err) { return { ok: false, reason: `the search failed: ${err.message}`, cost_usd: cost } }
    const p = readProposal(r.text, r.results ?? [], from, until)
    const { members, dropped } = await listedOnly(p.members)
    logger.info(LOG, `${n}: proposed`, { members: members.length, dropped, evidence: p.evidence.length, refused: p.refused, cost_usd: cost.toFixed(2) })
    if (members.length < 2) return { ok: false, reason: `${n}: fewer than two listed members found (${dropped.length ? `not listed: ${dropped.join(', ')}` : 'none named'})`, cost_usd: cost }
    const saved = await proposeThemeRecord({ name: n, description: p.description, members, evidence: p.evidence, named_by })
    return saved.ok ? { ...saved, dropped, cost_usd: cost } : { ...saved, cost_usd: cost }
}

/** Members the listings know and still trade → `{ members, dropped }` (the listing's name kept). */
async function listedOnly(list) {
    const members = [], dropped = []
    for (const m of list) {
        const l = await _deps.listing(m.symbol).catch(() => null)
        if (l && l.activelyTrading !== false) members.push({ ...m, name: l.name || m.name }); else dropped.push(m.symbol)
    }
    return { members, dropped }
}

// ─── the THEME FINDER (layers §8.4 way 2): a model with web search, once a month at the rebuild; proposals only ───
export const FINDER_MAX = 3
export const FINDER_SEARCHES = 8

/** The answer's THEME blocks → `[{ name, description, members, evidence, refused }]`, at most FINDER_MAX. Pure. */
export function readFinder(text, results, from, until) {
    const blocks = []
    for (const line of String(text ?? '').split('\n')) {
        const t = line.trim()
        if (/^THEME\s*\|/.test(t)) blocks.push({ name: t.split('|').slice(1).join('|').trim(), lines: [] })
        else if (blocks.length) blocks.at(-1).lines.push(t)
    }
    return blocks.filter(b => b.name).slice(0, FINDER_MAX).map(b => ({ name: b.name.slice(0, 60), ...readProposal(b.lines.join('\n'), results, from, until) }))
}

/** The most leads the finder is shown. */
export const LEADS_MAX = 30

/**
 * LEADS from the company scan (layers §8.7 3; Roy, 2026-11-28): the week's flagged companies across industries — big
 * events, surprises the triage passed, the themes heating up — in one line each, for the finder to search a topic several
 * of them share that no theme covers. `flags` the company flags of the week. Pure.
 */
export function themeLeads(flags) {
    if (!flags) return []
    const passed = new Set((flags.triage?.verdicts ?? []).filter(v => v.pass).map(v => `${v.symbol}|${v.kind}|${v.day}`))
    const lines = [
        ...(flags.big ?? []).map(e => `${e.symbol} ${text(e.name, 50)}: ${text(e.why ?? e.kind, 160)}`),
        ...(flags.surprising ?? []).filter(s => passed.has(`${s.symbol}|${s.kind}|${s.day}`)).map(s => `${s.symbol} ${text(s.name, 50)}: ${text(s.why ?? s.kind, 160)}`),
        ...(flags.heat ?? []).map(h => `the theme ${h.name} is heating up: ${h.signals.map(s => `${s.signal} at ${s.showing.join(', ')}`).join('; ')}`),
    ]
    return [...new Set(lines)].slice(0, LEADS_MAX)
}

/**
 * Look for new themes → each saved as PROPOSED, `named_by: 'finder'` (Roy confirms). One already on file — proposed,
 * live or dropped, by its code — is never proposed again. `leads` the company scan's (themeLeads), shown as leads, never
 * as evidence. Never throws. → `{ proposed: [code], skipped: [{ name, why }], gaps, cost_usd }`.
 */
export async function findThemes({ asOf = null, model = WEB_MODEL, leads = [] } = {}) {
    const until = asOf ?? _deps.now().toISOString().slice(0, 10)
    const from = new Date(Date.parse(`${until}T00:00:00Z`) - EVIDENCE_DAYS * 86400000).toISOString().slice(0, 10)
    const out = { proposed: [], skipped: [], gaps: [], cost_usd: 0 }
    let known
    try { known = await listThemes() } catch (err) { out.gaps.push(`the theme finder could not read the themes (${err.message}): not run`); return out }
    let payer = null
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    let r
    try {
        r = await _deps.call({ model: modelFor(model), systemPrompt: _deps.finderSystem(), maxUses: FINDER_SEARCHES,
            user: [`THE THEMES ALREADY ON THE LIST (never propose these, in any wording): ${known.map(t => t.name).join('; ') || '(none)'}.`,
                `THE WINDOW: ${from} to ${until}, both included. Today is ${until}.`,
                ...(leads.length ? ['', `LEADS FROM THE HOUSE'S COMPANY SCAN (${leads.length}; companies flagged recently, across industries). When several share a topic that no theme on the list covers, it may be a new theme: search it like any other before proposing it. A lead alone is never evidence.`, ...leads.map(l => `- ${l}`)] : []),
                '', 'Search, then answer in lines.'].join('\n'),
            onUsage: (usage, m) => { out.cost_usd += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) } })
    } catch (err) { out.gaps.push(`the theme finder's search failed: ${err.message}`); return out }
    const codes = new Set(known.map(t => t.code))
    for (const f of readFinder(r.text, r.results ?? [], from, until)) {
        const code = themeCode(f.name)
        if (codes.has(code)) { out.skipped.push({ name: f.name, why: 'already on file' }); continue }
        if (!f.evidence.length) { out.skipped.push({ name: f.name, why: 'no evidence from the searches inside the window' }); continue }
        const { members, dropped } = await listedOnly(f.members)
        if (members.length < 2) { out.skipped.push({ name: f.name, why: `fewer than two listed members${dropped.length ? ` (not listed: ${dropped.join(', ')})` : ''}` }); continue }
        const saved = await proposeThemeRecord({ name: f.name, description: f.description, members, evidence: f.evidence, named_by: 'finder', created_on: until })
        if (saved.ok) { out.proposed.push(saved.theme.code); codes.add(saved.theme.code) } else out.skipped.push({ name: f.name, why: saved.reason })
    }
    logger.info(LOG, 'the theme finder ran', { proposed: out.proposed, skipped: out.skipped, cost_usd: out.cost_usd.toFixed(2) })
    return out
}

/** The finder's record: what it proposed, what Roy made live, what he dropped (layers §8.4: its hit rate is tracked). Pure. */
export function finderRecord(themes = []) {
    const by = themes.filter(t => t.named_by === 'finder')
    return { proposed: by.length, confirmed: by.filter(t => t.confirmed_on).length, dropped: by.filter(t => t.status === 'dropped').length, waiting: by.filter(t => t.status === 'proposed').length }
}

// ─── the theme index (layers §8.4: a theme is graded against a basket of its members, as an industry against its own) ───
/**
 * Members' daily closes `Map(symbol → [{ date, close }])` → the equal-weight line `{ dates, levels }`, from 100: each day the
 * average of the members' returns that day (a member without that day or the day before sits it out; a day with none of
 * them is not a bar). The industry_index's equal-weight shape, so the scorecard reads both alike. Pure.
 */
export function themeLevels(series) {
    const by = [...series.values()].map(rows => new Map(rows.filter(r => r.close > 0).map(r => [r.date, r.close])))
    const dates = [...new Set(by.flatMap(m => [...m.keys()]))].sort()
    const out = { dates: [], levels: [] }
    let level = 100, prev = null
    for (const d of dates) {
        if (prev) {
            const rs = by.filter(m => m.has(d) && m.has(prev)).map(m => m.get(d) / m.get(prev) - 1)
            if (!rs.length) continue
            level *= 1 + rs.reduce((s, x) => s + x, 0) / rs.length
        }
        out.dates.push(d); out.levels.push(level); prev = d
    }
    return out
}

export const INDEX_FROM_DAYS = 30
/** The members' daily bars, by symbol; a failed one is left out. */
async function _memberBars(symbols, fromMs, toMs) {
    const { getTickerAggregates } = await import('../../providers/candles.provider.js')
    const out = new Map()
    for (const s of symbols) {
        const bars = await getTickerAggregates(s, { timeSpan: 'day', multiplier: 1, from: fromMs, to: toMs }).catch(() => null)
        // The router's bars are stamped in SECONDS (FMP), milliseconds elsewhere: both read.
        if (bars?.length) out.set(s, bars.map(b => ({ date: new Date(b.timestamp < 1e12 ? b.timestamp * 1000 : b.timestamp).toISOString().slice(0, 10), close: b.close })))
    }
    return out
}
_deps.bars = _memberBars

/**
 * Every theme ever live → its line `{ _id: 'theme:<code>', dates, levels, members }`, from INDEX_FROM_DAYS before it was
 * confirmed to today, over its CURRENT members (a member's later edit changes the past line: named, a known limit).
 * A theme with fewer than two members' bars gets no line. → `{ lines, gaps }`.
 */
export async function themeIndex() {
    const all = (await listThemes()).filter(t => t.confirmed_on)
    const lines = [], gaps = []
    const toMs = _deps.now().getTime()
    for (const t of all) {
        const fromMs = Date.parse(`${t.confirmed_on}T00:00:00Z`) - INDEX_FROM_DAYS * 86400000
        const series = await _deps.bars(t.members.map(m => m.symbol), fromMs, toMs)
        if (series.size < 2) { gaps.push(`${t.name}: prices for ${series.size} of ${t.members.length} members, no line`); continue }
        if (series.size < t.members.length) gaps.push(`${t.name}: no prices for ${t.members.filter(m => !series.has(m.symbol)).map(m => m.symbol).join(', ')}`)
        lines.push({ _id: `${THEME_LEVEL}:${t.code}`, members: [...series.keys()], ...themeLevels(series) })
    }
    return { lines, gaps }
}

// ─── the store ───
/** The themes, optionally of one status, oldest first. */
export async function listThemes({ status = null } = {}) {
    const db = await _deps.db()
    return db.collection(THEMES).find(status ? { status } : {}, { projection: { _id: 0 } }).sort({ created_on: 1, code: 1 }).toArray()
}

/** Save a theme as PROPOSED (a new one, or new members and evidence for one not yet live). → `{ ok, theme }`. */
export async function proposeThemeRecord(input) {
    const today = _deps.now().toISOString().slice(0, 10)
    const c = checkTheme({ ...input, status: 'proposed', created_on: input.created_on ?? today })
    if (!c.ok) return c
    const db = await _deps.db()
    const was = await db.collection(THEMES).findOne({ code: c.value.code }, { projection: { _id: 0 } })
    if (was?.status === 'live') return { ok: false, reason: `${was.name} is live already` }
    // Codes are cut to 24 characters: another theme with the same start keeps its code, this one needs another name.
    if (was && was.name.toLowerCase() !== c.value.name.toLowerCase()) return { ok: false, reason: `the code ${c.value.code} belongs to "${was.name}": name this theme differently` }
    await db.collection(THEMES).updateOne({ code: c.value.code }, { $set: { ...c.value, created_on: was?.created_on ?? c.value.created_on } }, { upsert: true })
    return { ok: true, theme: c.value }
}

/** Roy confirms a proposed theme (optionally with his own member list): it goes LIVE, if fewer than MAX_LIVE are. */
export async function confirmTheme(code, { members = null } = {}) {
    const db = await _deps.db()
    const t = await db.collection(THEMES).findOne({ code }, { projection: { _id: 0 } })
    if (!t) return { ok: false, reason: 'no such theme' }
    if (t.status === 'live') return { ok: false, reason: `${t.name} is live already` }
    const live = await db.collection(THEMES).countDocuments({ status: 'live' })
    if (live >= MAX_LIVE) return { ok: false, reason: `${MAX_LIVE} themes are live already: drop one first` }
    const c = checkTheme({ ...t, members: members ?? t.members, status: 'live', confirmed_on: _deps.now().toISOString().slice(0, 10), dropped_on: null })
    if (!c.ok) return c
    await db.collection(THEMES).updateOne({ code }, { $set: c.value })
    return { ok: true, theme: c.value }
}

/** Roy drops a theme: it leaves the network from the next run; its record stays. */
export async function dropTheme(code) {
    const db = await _deps.db()
    const r = await db.collection(THEMES).updateOne({ code, status: { $ne: 'dropped' } }, { $set: { status: 'dropped', dropped_on: _deps.now().toISOString().slice(0, 10) } })
    return r.matchedCount ? { ok: true } : { ok: false, reason: 'no such theme, or dropped already' }
}
