// THE NEWS BY WEB SEARCH (docs/design/situation-network-trees.md §9.6, Roy 2026-11-25): in place of GNews' ten macro topics and two
// a sector, whose feed was half off topic and whose daily quota (100) a build on dev and one on prod used up. One call per
// sector (prompts/situation_web_news.md) and two for the big picture (prompts/situation_web_macro.md) search and list items; CODE keeps an item only when its URL is one the searches
// returned and its date is inside the window, so nothing is written from memory and nothing is dated after `asOf`.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader } from '../agentUtils.js'
import { searchWeb, readItems, urlKey, WEB_SEARCHES, _setIO as setSearchIO } from '../network/news.js'

// The search itself is the new network's (network/news.js), one for both until the switch.
export { readItems, urlKey, WEB_SEARCHES }

const LOG = '[situation.webNews]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompts = {
    sector: makePromptLoader(join(__dirname, '../../prompts/situation_web_news.md'), LOG),
    macro: makePromptLoader(join(__dirname, '../../prompts/situation_web_macro.md'), LOG),
    group: makePromptLoader(join(__dirname, '../../prompts/situation_web_group.md'), LOG),
}

const _io = { system: (kind) => _prompts[kind]() }
/** `system` is this file's; the rest (call, record, payer) the shared search's. */
export function _setIO({ system, ...rest } = {}) { if (system) _io.system = system; setSearchIO(rest) }

/** The user message of a sector's search. Pure. */
export function webPrompt(sector, from, until, industries = []) {
    return [`SECTOR: ${sector.name} (US).`, `THE WINDOW: ${from} to ${until}, both included. Today is ${until}.`,
        industries.length ? `ITS INDUSTRIES: ${industries.join(', ')}.` : null, '', 'Search, then list the items.'].filter(x => x !== null).join('\n')
}

/** One search call → `{ articles, gaps, cost_usd, searches, refused }`. A failure is a gap; never throws. */
const search = (name, kind, user, window) => searchWeb({ name, system: _io.system(kind), user, ...window })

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
