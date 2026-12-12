// AN INDUSTRY'S OR A THEME'S OWN STATE (docs/design/network-architecture.md §3, §9 step 3; 2026-12-11) — the NOW: what is
// happening, what decides it, what is undecided; dated, sourced, short. "Group" = an industry or a theme, any entity of
// the registry's layer 2 (entities.isGroup): a new theme needs nothing here.
//
// buildGroupState(group): its news (webNews.searchGroup) and its price facts go to ONE structured call
// (prompts/situation_group_state.md). THE SECTOR'S MOVE IS ONE INPUT (§4a): priceFacts says how much of the group's move
// came from its sector (its ratio, moves.js) and how much is its own. The state carries no odds (the circle guard, §3).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { searchGroup } from './webNews.js'
import { articleLines, isNoise } from './news.js'
import { realDate, TAGS } from './model.js'
import { logger } from '../logger.service.js'
import { callOf } from '../network/models.js'

const LOG = '[situation.groupState]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/situation_group_state.md'), LOG)

/** How far back its news is searched: the first state, and every one after it. */
export const FIRST_DAYS = 45
export const NEXT_DAYS = 10
/** The windows its price is told over, in trading days. */
export const WINDOWS = Object.freeze([['1 month', 21], ['3 months', 63], ['12 months', 252]])

const _io = {
    news: (group, window) => searchGroup(group, window),
    call: (args) => callStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: () => _system(),
}
export function _setIO(io) { Object.assign(_io, io) }

const pct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`
const str = { type: 'string' }, cites = { type: 'array', items: { type: 'integer' } }
const list = (properties) => ({ type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } })
const daysBefore = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10)
const clean = (s, n = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** A line's move between two days, each read on or before it → a share, or null when it has no price that far back. Pure. */
function moved(line, from, to) {
    const at = (day) => { let i = line.dates.length - 1; while (i >= 0 && (line.dates[i] > day || !(line.levels[i] > 0))) i--; return i < 0 ? null : line.levels[i] }
    const a = at(from), b = at(to)
    return a && b ? b / a - 1 : null
}

/**
 * Its price in plain lines → [text]. `line` its own; `above` the sector it moves with most, `{ name, line, ratio, fit }` or
 * null; `market` the S&P 500's line. All over the SAME days, the group's own. Pure.
 */
export function priceFacts(line, above = null, market = null) {
    const out = [], to = line?.dates?.at(-1)
    if (!to) return out
    if (above && above.fit !== null) out.push(`It moves about ${above.ratio.toFixed(2)}% for each 1% ${above.name} moves, which explains ${Math.round(above.fit * 100)}% of its daily moves.`)
    for (const [name, n] of WINDOWS) {
        const from = line.dates[line.dates.length - 1 - n]
        const own = from ? moved(line, from, to) : null
        if (own === null) continue
        const sector = above ? moved(above.line, from, to) : null, sp = market ? moved(market, from, to) : null
        const split = sector === null ? '' : `; ${above.name} ${pct(sector)}, so about ${pct(sector * above.ratio)} from it and ${pct(own - sector * above.ratio)} its own`
        out.push(`${name} to ${to}: ${pct(own)}${split}${sp === null ? '' : ` (the S&P 500 ${pct(sp)})`}.`)
    }
    return out
}

/** The answer's schema. Pure. */
export const groupStateSchema = () => ({
    type: 'object', additionalProperties: false, required: ['now', 'decides', 'undecided', 'with_sector'],
    properties: {
        now: list({ text: str, as_of: str, cites, tag: { type: 'string', enum: [...TAGS] } }),
        decides: list({ driver: str, today: str, up_if: str, down_if: str, cites }),
        undecided: list({ text: str, when: str, cites }), with_sector: str,
    },
})

/** A state in plain lines, as the next step and the next week read it. Pure. */
export const stateLines = (s) => [
    'Now:', ...s.now.map(i => `- ${i.as_of} [${i.tag}] ${i.text}`),
    'What decides it:', ...s.decides.map(d => `- ${d.driver}. Today: ${d.today} Up if: ${d.up_if} Down if: ${d.down_if}`),
    'Undecided:', ...(s.undecided.length ? s.undecided.map(u => `- ${u.text} (${u.when})`) : ['- nothing']),
    ...(s.with_sector ? [`With its sector: ${s.with_sector}`] : []),
]

/** The header every step on a group begins with. Pure. */
export const groupHeader = (g, asOf) => [`${g.word.toUpperCase()}: ${g.name}. AS-OF DATE: ${asOf}. Nothing after it exists.`,
    g.about ? `WHAT IT IS: ${g.about}` : null, g.companies?.length ? `ITS LARGEST COMPANIES: ${g.companies.join(', ')}.` : null].filter(Boolean)

/** The sections of the sector's state a group reads: what is the sector's own (its prices and the macro backdrop are not). */
const FROM_SECTOR = Object.freeze(['news', 'policy', 'calendar'])

/** The user message. `g`: groupWeek.groupsOf's. Pure. */
export function groupPrompt(g, asOf, articles, gaps = []) {
    const none = ['- (none)'], items = FROM_SECTOR.flatMap(k => g.sector?.sections?.[k] ?? [])
    return [...groupHeader(g, asOf), '',
        "ITS PRICE AND ITS SECTOR'S MOVE (code, facts):", ...(g.prices.length ? g.prices.map(p => `- ${p}`) : none), '',
        ...(g.sector ? [`THE STATE OF THE SECTOR ABOVE IT: ${g.sector.name} (${g.sector.as_of}):`, ...(items.length ? items.map(i => `- ${i.as_of} [${i.tag}] ${i.text}`) : none), ''] : []),
        ...(g.last ? [`ITS LAST STATE (${g.last.as_of}):`, ...stateLines(g.last), ''] : []),
        ...(gaps.length ? [`MISSING FROM THE NEWS (say nothing that depends on these): ${gaps.join('; ')}`] : []),
        `THE ARTICLES (${articles.length}, cite by number):`, articles.length ? articleLines(articles) : '(none)', '', "Write the group's state."].join('\n')
}

/**
 * The model's answer held to the rules → `{ now, decides, undecided, with_sector, dropped }`: a cite is a real article's, a
 * date is real and not after `asOf`, a statement with no text goes. Each item keeps the links it rests on (`sources`), so
 * the state stands without its articles. Pure.
 */
export function shapeGroupState(data, asOf, articles) {
    let dropped = 0
    const rests = (ns) => [...new Set(ns ?? [])].map(n => articles[n - 1]).filter(Boolean).slice(0, 4)
    const sources = (ns) => rests(ns).map(a => ({ title: a.title.slice(0, 160), source: a.source, on: a.published_at.slice(0, 10), url: a.url }))
    const keep = (xs, field, shape) => (Array.isArray(xs) ? xs : []).map(x => (clean(x?.[field]) ? shape(x) : (dropped++, null))).filter(Boolean)
    const now = keep(data?.now, 'text', (i) => {
        const told = rests(i.cites).map(a => a.published_at.slice(0, 10)).sort().at(-1)
        const day = realDate(i.as_of) ? i.as_of : told ?? asOf
        return { text: clean(i.text), as_of: day > asOf ? asOf : day, tag: TAGS.includes(i.tag) ? i.tag : 'reading', sources: sources(i.cites) }
    })
    const decides = keep(data?.decides, 'driver', (d) => ({ driver: clean(d.driver, 120), today: clean(d.today), up_if: clean(d.up_if), down_if: clean(d.down_if), sources: sources(d.cites) }))
    const undecided = keep(data?.undecided, 'text', (u) => ({ text: clean(u.text), when: clean(u.when, 160) || 'no date', sources: sources(u.cites) }))
    return { now, decides, undecided, with_sector: clean(data?.with_sector), dropped }
}

/**
 * Write one group's state → `{ ok: true, state, gaps, cost_usd }` or `{ ok: false, reason, gaps, cost_usd }`. A state with
 * nothing happening or nothing deciding it is no state. No news is a gap, not a failure: every state is written once a week,
 * with news or without (§6). Never throws.
 */
export async function buildGroupState(g, asOf) {
    let cost = 0, payer = null
    try {
        try { payer = await _io.payer() } catch { /* unbooked */ }
        const news = await _io.news(g, { from: daysBefore(asOf, g.last ? NEXT_DAYS : FIRST_DAYS), until: asOf })
        cost += news.cost_usd ?? 0
        const articles = (news.articles ?? []).filter(a => !isNoise(a.title)), gaps = [...(news.gaps ?? [])]
        const r = await _io.call({ ...callOf('group_state'), systemPrompt: _io.system(), user: groupPrompt(g, asOf, articles, gaps), schema: groupStateSchema(),
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
        if (!r?.data) return { ok: false, reason: `the state call returned no answer (${r?.stopReason ?? 'unknown'})`, gaps, cost_usd: cost }
        const { dropped, ...state } = shapeGroupState(r.data, asOf, articles)
        if (!state.now.length || !state.decides.length) return { ok: false, reason: 'the state came back empty', gaps, cost_usd: cost }
        if (dropped) gaps.push(`${dropped} statements without text were dropped`)
        return { ok: true, state: { as_of: asOf, ...state, articles: articles.length }, gaps, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, `${g.name}: the state was not written`, { error: err.message })
        return { ok: false, reason: err.message, gaps: [], cost_usd: cost }
    }
}
