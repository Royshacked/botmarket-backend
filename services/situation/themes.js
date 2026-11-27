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

export const THEMES = 'situation_themes'
export const MAX_LIVE = 10
export const THEME_STATUSES = Object.freeze(['proposed', 'live', 'dropped'])
export const NAMED_BY = Object.freeze(['roy', 'finder', 'scan'])
/** The level a theme carries among the scored rows. */
export const THEME_LEVEL = 'theme'

const _deps = {
    db: () => getDb(), now: () => new Date(),
    call: (args) => callAnthropicWebSearch(args), system: () => _prompt(),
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
        .filter(m => /^[A-Z][A-Z0-9.\-]{0,11}$/.test(m.symbol))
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
    const members = [], dropped = []
    for (const m of p.members) {
        const l = await _deps.listing(m.symbol).catch(() => null)
        if (l && l.activelyTrading !== false) members.push({ ...m, name: l.name || m.name }); else dropped.push(m.symbol)
    }
    logger.info(LOG, `${n}: proposed`, { members: members.length, dropped, evidence: p.evidence.length, refused: p.refused, cost_usd: cost.toFixed(2) })
    if (members.length < 2) return { ok: false, reason: `${n}: fewer than two listed members found (${dropped.length ? `not listed: ${dropped.join(', ')}` : 'none named'})`, cost_usd: cost }
    const saved = await proposeThemeRecord({ name: n, description: p.description, members, evidence: p.evidence, named_by })
    return saved.ok ? { ...saved, dropped, cost_usd: cost } : { ...saved, cost_usd: cost }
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
