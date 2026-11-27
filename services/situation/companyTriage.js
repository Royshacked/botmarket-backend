// THE COMPANY TRIAGE (situation-network-layers.md §8.3, §8.5 5; step 4): the week's SURPRISES — what code found unusual for
// a company against its own history (companyFlags.js) — read by ONE cheap model call, at most TRIAGE_MAX items a week, in
// the flags' order (moves last). It passes only what could change who gains or loses, for the company or beyond. Code
// cannot judge "interesting"; the triage reads only what code found unusual, with its evidence: the week's headlines for
// the company (FMP), for a first 8-K item the filing's own words (EDGAR), and for a move the feed said nothing about, the
// cause one web search found (only its own links; none found is said).
// The verdicts are kept on the week's flags document (`triage`), every one, passed or not: the HIT RATE of passed items
// (did they lead to questions that moved or resolved?) is read from them once the company parts exist (step 5).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callAnthropicStructured, callAnthropicWebSearch } from '../../providers/anthropic.provider.js'
import { readItems } from './webNews.js'
import { fetchStockNews } from '../../providers/fmp.provider.js'
import { getDb } from '../../providers/mongodb.provider.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { modelFor } from './testModel.js'
import { latestRun, readRun } from './store.js'
import { FLAGS, readFlags, readFiling } from './companyFlags.js'
import { ITEMS } from './companyLook.js'

const LOG = '[situation.companyTriage]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_company_triage.md'), LOG)
const _moversPrompt = makePromptLoader(join(__dirname, '../../prompts/situation_company_movers.md'), LOG)

export const TRIAGE_MAX = 20
// THE MOVERS' SEARCH (Roy, 2026-11-27): a move the feed has no headline for is looked up on the web first, in ONE search
// call for all of them (dev's first run: BellRing +38% and Enanta −22% were passed over for want of any evidence).
export const MOVER_SEARCHES = 6, MOVER_WINDOW_DAYS = 14
export const COMPANY_TRIAGE_MODEL = 'claude-sonnet-5-5'
export const COMPANY_TRIAGE_EFFORT = 'low'
export const HEADLINES = 5, EXCERPT_CHARS = 1200, NEWS_DAYS = 7
const NEWS_GAP_MS = 450

const _deps = {
    db: () => getDb(), now: () => new Date(),
    flags: (week) => readFlags(week),
    call: (args) => callAnthropicStructured(args), system: () => _prompt(),
    search: (args) => callAnthropicWebSearch(args), moversSystem: () => _moversPrompt(),
    news: async (symbol, from, to) => { await new Promise(r => setTimeout(r, _deps.newsGap)); return fetchStockNews({ symbols: [symbol], from, to, limit: HEADLINES }) },
    newsGap: NEWS_GAP_MS,
    filing: (symbol, day, item) => readFiling(symbol, day, item),
    names: async () => { const run = await latestRun(); return new Map(((run && (await readRun(run.run_id))?.industries) ?? []).map(i => [`${i.level}:${i.code}`, i.name])) },
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const back = (asOf, days) => new Date(Date.parse(`${asOf}T00:00:00Z`) - days * 864e5).toISOString().slice(0, 10)

/** The items the triage reads → `{ items, cut }`: the first TRIAGE_MAX of the flags' ranked surprises. Pure. */
export function pickItems(surprising) {
    const all = surprising ?? []
    return { items: all.slice(0, TRIAGE_MAX), cut: Math.max(0, all.length - TRIAGE_MAX) }
}

/**
 * The filing's own words for an item: from the first "Item x.xx" heading followed by text, EXCERPT_CHARS of it; the
 * opening of the filing when no heading is found. Pure.
 */
export function filingExcerpt(text, item) {
    const t = clean(text, 200_000)
    const at = [...t.matchAll(new RegExp(`Item\\s*${item.replace('.', '\\.')}\\b`, 'gi'))].map(m => m.index)
    const from = at.length ? at.find(i => t.length - i > 200) ?? at[0] : 0
    return t.slice(from, from + EXCERPT_CHARS)
}

/** FMP's stock-news rows → `date · source: title` lines, newest first, HEADLINES at most. Pure. */
export function headlineLines(rows) {
    return (rows ?? []).filter(r => r?.title).sort((a, b) => String(b.publishedDate ?? '').localeCompare(String(a.publishedDate ?? '')))
        .slice(0, HEADLINES).map(r => `${String(r.publishedDate ?? '').slice(0, 10)} · ${clean(r.publisher ?? r.site ?? 'news', 40)}: ${clean(r.title, 200)}`)
}

/**
 * The search's lines → `Map(symbol → [line])`, only for `symbols` asked about, only URLs its own searches returned, dates
 * inside the window (webNews.readItems: `date | url | source | SYMBOL | cause`). Pure.
 */
export function readCauses(text, results, symbols, from, until) {
    const want = new Set(symbols), out = new Map()
    for (const a of readItems(text, results, from, until).articles) {
        for (const part of `${a.title}. ${a.text}`.split(' ALSO: ')) {
            const sym = clean(part.split('.')[0], 12).toUpperCase()
            if (!want.has(sym)) continue
            const cause = clean(part.slice(part.indexOf('.') + 1), 240)
            out.set(sym, [...(out.get(sym) ?? []), `${a.published_at.slice(0, 10)} · ${a.source}: ${cause} (${a.url})`])
        }
    }
    return out
}

/** One web search for the moves with no headline → `{ causes: Map, cost_usd, gap? }`. Never throws. */
async function explainMoves(items, asOf, onUsage) {
    const symbols = items.map(i => i.symbol), from = back(asOf, MOVER_WINDOW_DAYS)
    try {
        const r = await _deps.search({ model: modelFor(COMPANY_TRIAGE_MODEL), systemPrompt: _deps.moversSystem(), maxUses: Math.min(MOVER_SEARCHES, symbols.length), onUsage,
            user: [`THE WINDOW: ${from} to ${asOf}, both included.`, 'THE MOVES:', ...items.map(i => `- ${i.symbol} ${clean(i.name, 60)}: ${i.why}`), '', 'Search, then answer in lines.'].join('\n') })
        return { causes: readCauses(r.text, r.results ?? [], symbols, from, asOf) }
    } catch (err) { return { causes: new Map(), gap: `the movers' search failed: ${err.message}` } }
}

export function triageSchema() {
    return { type: 'object', additionalProperties: false, required: ['verdicts'],
        properties: { verdicts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'pass', 'beyond', 'why'],
            properties: { n: { type: 'integer' }, pass: { type: 'boolean' }, beyond: { type: 'boolean' }, why: { type: 'string' } } } } } }
}

/** The user turn: the as-of, then each item numbered with its company, industry, why and evidence. Pure. */
export function triagePrompt(asOf, items, names = new Map()) {
    return [`AS-OF DATE: ${asOf}. THE ITEMS (${items.length}):`, '',
        ...items.flatMap((it, i) => [
            `${i + 1}. ${it.symbol} ${clean(it.name, 60)} — industry: ${names.get(it.basket) ?? it.basket} — ${it.kind}${it.item ? ` ${it.item} (${ITEMS[it.item] ?? 'item'})` : ''} on ${it.day}: ${it.why}`,
            ...(it.headlines?.length ? ['   headlines this week:', ...it.headlines.map(h => `   - ${h}`)] : ['   headlines this week: none found']),
            ...(it.excerpt ? [`   the filing says: "${it.excerpt}"`] : []),
            ...(it.web?.length ? ['   the web says:', ...it.web.map(w => `   - ${w}`)] : it.searched ? ['   the web search found no cause'] : []),
            '']),
        'Answer every item.'].join('\n')
}

/**
 * The model's verdicts joined to the items → one verdict an item, in order; an item it did not answer is NOT passed and
 * says so (never guessed). Pure.
 */
export function readVerdicts(data, items) {
    const by = new Map((data?.verdicts ?? []).filter(v => Number.isInteger(v?.n)).map(v => [v.n, v]))
    return items.map((it, i) => {
        const v = by.get(i + 1)
        const base = { symbol: it.symbol, basket: it.basket, kind: it.kind, day: it.day, ...(it.item ? { item: it.item } : {}), ...(it.web?.length ? { web: it.web } : {}) }
        return v ? { ...base, pass: v.pass === true, beyond: v.beyond === true, why: clean(v.why, 300) } : { ...base, pass: false, beyond: false, why: 'the triage did not answer this item', unanswered: true }
    })
}

/**
 * Triage a week's surprises (the latest flagged week when `week` is not given) and keep the verdicts on its flags. Run
 * once a week: a week already triaged is returned as it is unless `force`. A failed call stores nothing (it is tried again).
 */
export async function triageWeek({ week = null, force = false } = {}) {
    const flags = await _deps.flags(week)
    if (!flags) return { ok: false, reason: week ? `no flags for the week of ${week}` : 'no week flagged yet' }
    if (flags.triage && !force) return { ok: true, already: true, ...flags.triage }
    const { items, cut } = pickItems(flags.surprising)
    const asOf = flags.as_of
    if (!items.length) {
        const triage = { at: _deps.now().toISOString(), model: null, cost_usd: 0, read: 0, cut: 0, passed: 0, verdicts: [], gaps: [] }
        await (await _deps.db()).collection(FLAGS).updateOne({ _id: flags._id }, { $set: { triage } })
        return { ok: true, ...triage }
    }
    // The evidence, item by item: a source that fails is a gap, the item still read.
    const gaps = []
    const withEvidence = []
    for (const it of items) {
        const ev = { ...it }
        try { ev.headlines = headlineLines(await _deps.news(it.symbol, back(asOf, NEWS_DAYS), asOf)) } catch (err) { gaps.push(`${it.symbol} headlines: ${err.message}`) }
        if (it.kind === 'first_item' && it.item) {
            try { const f = await _deps.filing(it.symbol, it.day, it.item); if (f) ev.excerpt = filingExcerpt(f.text, it.item) } catch (err) { gaps.push(`${it.symbol} ${it.item} filing: ${err.message}`) }
        }
        withEvidence.push(ev)
    }
    let cost = 0, payer = null, model = modelFor(COMPANY_TRIAGE_MODEL)
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    const onUsage = (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) }
    // The moves the feed said nothing about: one web search for all of them.
    const bare = withEvidence.filter(e => e.kind === 'move' && !e.headlines?.length)
    let searched = 0
    if (bare.length) {
        const found = await explainMoves(bare, asOf, onUsage)
        if (found.gap) gaps.push(found.gap)
        else for (const e of bare) { e.searched = true; e.web = found.causes.get(e.symbol) ?? []; searched++ }
    }
    const names = await _deps.names().catch(() => new Map())
    let res
    try {
        res = await _deps.call({ model, effort: COMPANY_TRIAGE_EFFORT, systemPrompt: _deps.system(), user: triagePrompt(asOf, withEvidence, names), schema: triageSchema(),
            onUsage: (usage, m) => { model = m; onUsage(usage, m) } })
    } catch (err) { logger.warn(LOG, 'the triage call failed', { error: err.message }); return { ok: false, reason: `the triage call failed: ${err.message}`, cost_usd: cost } }
    if (!res?.data) return { ok: false, reason: 'the triage returned no answer', cost_usd: cost }
    const verdicts = readVerdicts(res.data, withEvidence)
    const explained = withEvidence.filter(e => e.web?.length).length
    const triage = { at: _deps.now().toISOString(), model, cost_usd: cost, read: items.length, cut, passed: verdicts.filter(v => v.pass).length, searched, explained, verdicts, gaps }
    await (await _deps.db()).collection(FLAGS).updateOne({ _id: flags._id }, { $set: { triage } })
    logger.info(LOG, 'the week triaged', { week: flags._id, read: items.length, cut, passed: triage.passed, cost_usd: cost.toFixed(3), gaps: gaps.length })
    return { ok: true, ...triage }
}
