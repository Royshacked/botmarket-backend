// THE NEWS (docs/design/network-architecture.md §9 step 1): ONE way to read the news of any entity, by web search. The model
// searches and lists items; CODE keeps an item only when its URL is one the searches returned and its date is inside the
// window, so nothing is written from memory and nothing is dated after the week.
//
// readNews(): the same message for every kind (what it is, its topics, what is under it); one prompt (prompts/network_news.md).
// searchWeb(): the search itself, also used by the old network's searches until the switch (situation/webNews.js).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callWebSearch } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { callOf } from './models.js'
import { KINDS } from './kinds.js'

const LOG = '[network.news]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/network_news.md'), LOG)

/** Searches one call may make. */
export const WEB_SEARCHES = 5
/** How far back the news is read when an entity has no state yet; after that, from its last state's week. */
export const FIRST_DAYS = 45

const _io = {
    call: (args) => callWebSearch(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: () => _system(),
}
export function _setIO(io) { Object.assign(_io, io) }

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

/** A URL as it is compared: no scheme, www, query, hash or trailing slash. Pure. */
export const urlKey = (u) => String(u ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '')

/**
 * The listed lines → `{ articles, refused: { line, date, url } }`: `YYYY-MM-DD | URL | source | headline | text`. An item is kept
 * only when its URL is one of the searches' `results` and its date is in the window. Two items of one page are one article. Pure.
 */
export function readItems(text, results, from, until) {
    const seen = new Map(results.map(r => [urlKey(r.url), r])), articles = [], refused = { line: 0, date: 0, url: 0 }
    for (const raw of String(text ?? '').split('\n')) {
        if (!raw.includes('|')) continue
        // From its date on: a word said before the first item ("Here they are.2026-11-24 | …") must not cost the item.
        const start = raw.search(/\d{4}-\d{2}-\d{2}\s*\|/)
        if (start === -1) { refused.line++; continue }
        const [date, url, source, title, ...rest] = raw.slice(start).split('|').map(x => x.trim())
        if (!title || !rest.length) { refused.line++; continue }
        if (!isDay(date) || date < from || date > until) { refused.date++; continue }
        const hit = seen.get(urlKey(url))
        if (!hit) { refused.url++; continue }
        const same = articles.find(a => a.url === hit.url)
        if (same) { same.text = `${same.text} ALSO: ${title}. ${rest.join(' ')}`.slice(0, 1000); continue }
        articles.push({ url: hit.url, title: title.slice(0, 300), source: source.slice(0, 120) || 'web', published_at: `${date}T00:00:00Z`, text: rest.join(' ').slice(0, 500) })
    }
    return { articles, refused }
}

/**
 * One search call → `{ articles, gaps, cost_usd, searches, refused }`. `name` for the log and the gap, `system` the prompt,
 * `user` the message. A failure is a gap; never throws.
 */
export async function searchWeb({ name, system, user, from, until }) {
    let cost = 0, payer = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    try {
        const r = await _io.call({ ...callOf('find_news'), systemPrompt: system, user, maxUses: WEB_SEARCHES,
            // A reply with no usage costs nothing we can count, and must not crash the read (call.js does the same).
            onUsage: (usage, m) => { if (!usage) return; cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
        const { articles, refused } = readItems(r.text, r.results ?? [], from, until)
        logger.info(LOG, `${name}: searched`, { searches: r.searches, articles: articles.length, refused, cost_usd: cost.toFixed(2) })
        const gaps = articles.length ? [] : [`${name} web search: no usable item (${r.searches} searches, ${r.stopReason ?? 'unknown stop'})`]
        return { articles, gaps, cost_usd: cost, searches: r.searches, refused }
    } catch (err) {
        logger.warn(LOG, `${name}: the web search failed`, { error: err.message })
        return { articles: [], gaps: [`${name} web search: ${err.message}`], cost_usd: cost, searches: 0, refused: null }
    }
}

/**
 * NOISE by its title (Roy, 2026-11-25: half of a sector's feed was it): a member of Congress's stock trade, a list of
 * dividend stocks, a law firm looking for shareholders. Nothing else: a wrong match hides real news from the model. Pure.
 */
const NOISE = Object.freeze([
    /\b(?:rep|sen)\. .*\b(?:shares|stock)\b|\b(?:shares|stock)\b.*\b(?:by|from) (?:rep|sen)\. /i,
    /\bdividend (?:stocks?|kings?|aristocrats?|champions?|growth (?:stocks?|leaders|etfs?))\b/i,
    /\b(?:shareholder|investor)s? (?:alert|notice|reminder)\b|\binvestors: contact\b|\b(?:llp|law firm|law offices)\b.*\b(?:investors|shareholders|securities|class action)\b|\binsiders breach\b|\bclass action\b.*\b(?:lead plaintiff|investors? (?:who|with)|deadline)\b/i,
])
export const isNoise = (title) => NOISE.some(re => re.test(String(title ?? '')))

/** The articles as numbered lines for a prompt (the number is how the model cites one). Pure. */
export function articleLines(articles) {
    return articles.map((a, i) => `[${i + 1}] ${a.published_at.slice(0, 10)} · ${a.source} · ${a.title}${a.text ? ` — ${a.text}` : ''}`).join('\n')
}

/** The window an entity's news is read over → `{ from, until }`: from its last state's week, or FIRST_DAYS back. Pure. */
export const newsWindow = (week, lastWeek = null) => ({ from: lastWeek ?? addDays(week, -FIRST_DAYS), until: week })

/** The message of one entity's search, the same for every kind. `underNames`: the names of what is under it. Pure. */
export function newsPrompt(entity, { from, until }, underNames = []) {
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}.`, entity.about ? `WHAT IT IS: ${entity.about}` : null,
        entity.sources.news.length ? `ITS TOPICS: ${entity.sources.news.join('; ')}.` : null,
        underNames.length ? `WHAT IS UNDER IT: ${underNames.join(', ')}.` : null,
        `THE WINDOW: ${from} to ${until}, both included. Today is ${until}.`, '', 'Search, then list the items.'].filter(x => x !== null).join('\n')
}

/** One entity's news for the window → searchWeb's answer. Never throws. */
export const readNews = (entity, window, underNames = []) => searchWeb({ name: entity.name, system: _io.system(), user: newsPrompt(entity, window, underNames), ...window })
