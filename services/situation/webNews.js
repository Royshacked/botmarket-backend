// THE NEWS BY WEB SEARCH (docs/design/situation-network-trees.md §9.6, Roy 2026-11-25): in place of GNews' ten macro topics and two
// a sector, whose feed was half off topic and whose daily quota (100) a build on dev and one on prod used up. One call per
// sector (prompts/situation_web_news.md) and two for the big picture (prompts/situation_web_macro.md) search and list items; CODE keeps an item only when its URL is one the searches
// returned and its date is inside the window, so nothing is written from memory and nothing is dated after `asOf`.

import { callWebSearch } from '../llmStructured.js'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { realDate } from './model.js'
import { logger } from '../logger.service.js'
import { callOf } from './models.js'

const LOG = '[situation.webNews]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompts = {
    sector: makePromptLoader(join(__dirname, '../../prompts/situation_web_news.md'), LOG),
    macro: makePromptLoader(join(__dirname, '../../prompts/situation_web_macro.md'), LOG),
    group: makePromptLoader(join(__dirname, '../../prompts/situation_web_group.md'), LOG),
}

export const WEB_SEARCHES = 5

const _io = {
    call: (args) => callWebSearch(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: (kind) => _prompts[kind](),
}
export function _setIO(io) { Object.assign(_io, io) }

/** A URL as it is compared: no scheme, www, query, hash or trailing slash. Pure. */
export const urlKey = (u) => String(u ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '')

/**
 * The listed lines → `{ articles, refused: { line, date, url } }` in the feed's shape. `results` are the searches' own.
 * Pure.
 */
export function readItems(text, results, from, until) {
    const seen = new Map(results.map(r => [urlKey(r.url), r])), articles = [], refused = { line: 0, date: 0, url: 0 }
    for (const raw of String(text ?? '').split('\n')) {
        if (!raw.includes('|')) continue
        // From its date on: a word said before the first item ("Here they are.2026-11-24 | …") must not cost the item.
        const start = raw.search(/\d{4}-\d{2}-\d{2}\s*\|/)
        if (start === -1) { refused.line++; continue }
        const line = raw.slice(start)
        const [date, url, source, title, ...rest] = line.split('|').map(x => x.trim())
        if (!title || !rest.length) { refused.line++; continue }
        if (!realDate(date) || date < from || date > until) { refused.date++; continue }
        const hit = seen.get(urlKey(url))
        if (!hit) { refused.url++; continue }
        // Two items from one page are one article with both: the feed dedupes by URL.
        const same = articles.find(a => a.url === hit.url)
        if (same) { same.text = `${same.text} ALSO: ${title}. ${rest.join(' ')}`.slice(0, 1000); continue }
        articles.push({ url: hit.url, title: title.slice(0, 300), source: source.slice(0, 120) || 'web', published_at: `${date}T00:00:00Z`, text: rest.join(' ').slice(0, 500) })
    }
    return { articles, refused }
}

/** The user message of a sector's search. Pure. */
export function webPrompt(sector, from, until, industries = []) {
    return [`SECTOR: ${sector.name} (US).`, `THE WINDOW: ${from} to ${until}, both included. Today is ${until}.`,
        industries.length ? `ITS INDUSTRIES: ${industries.join(', ')}.` : null, '', 'Search, then list the items.'].filter(x => x !== null).join('\n')
}

/** One search call → `{ articles, gaps, cost_usd, searches, refused }`. A failure is a gap; never throws. */
async function search(name, kind, user, { from, until }) {
    let cost = 0, payer = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    try {
        const r = await _io.call({ ...callOf('find_news'), systemPrompt: _io.system(kind), user, maxUses: WEB_SEARCHES,
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
        const { articles, refused } = readItems(r.text, r.results, from, until)
        logger.info(LOG, `${name}: searched`, { searches: r.searches, articles: articles.length, refused, cost_usd: cost.toFixed(2) })
        const gaps = articles.length ? [] : [`${name} web search: no usable item (${r.searches} searches, ${r.stopReason ?? 'unknown stop'})`]
        return { articles, gaps, cost_usd: cost, searches: r.searches, refused }
    } catch (err) {
        logger.warn(LOG, `${name}: the web search failed`, { error: err.message })
        return { articles: [], gaps: [`${name} web search: ${err.message}`], cost_usd: cost, searches: 0, refused: null }
    }
}

/** One sector's items for the window. */
export const searchSector = (sector, { from, until, industries = [] } = {}) => search(sector.name, 'sector', webPrompt(sector, from, until, industries), { from, until })

/** One industry's or theme's items for the window (groupState.js): `word` industry | theme, `companies` its largest. */
export const searchGroup = ({ name, word, about = null, companies = [] }, { from, until }) => search(name, 'group',
    [`${word.toUpperCase()}: ${name} (US).`, about ? `WHAT IT IS: ${about}` : null, companies.length ? `ITS LARGEST COMPANIES: ${companies.join(', ')}.` : null,
        `THE WINDOW: ${from} to ${until}, both included. Today is ${until}.`, '', 'Search, then list the items.'].filter(x => x !== null).join('\n'), { from, until })

/** The macro topics, one call each group (GNews' ten queries until 2026-11-25, its quota spent by two builds). */
export const MACRO_TOPICS = Object.freeze([
    ['Macro economy', ['the Federal Reserve and interest rates', 'inflation', 'growth, jobs and consumers', 'tariffs and trade policy', 'the US budget, taxes and Treasury yields', 'banks, private credit and financial stress']],
    ['Macro world', ['China: economy, trade and technology', 'Taiwan', 'Russia and Ukraine', 'Iran and the Middle East', 'oil, gas and OPEC', 'sanctions and export controls', 'AI and data-center spending']],
])
/** The macro news for the window, every group → `{ articles, gaps, cost_usd }`. Never throws. */
export async function searchMacro({ from, until } = {}) {
    const res = await Promise.all(MACRO_TOPICS.map(([name, topics]) => search(name, 'macro',
        [`THE TOPICS: ${topics.join('; ')}.`, `THE WINDOW: ${from} to ${until}, both included. Today is ${until}.`, '', 'Search, then list the items.'].join('\n'), { from, until })))
    return { articles: res.flatMap(r => r.articles), gaps: res.flatMap(r => r.gaps), cost_usd: res.reduce((s, r) => s + r.cost_usd, 0) }
}
