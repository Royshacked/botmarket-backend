// THE FINDER (Roy, 2026-12-14: "The finder finds things that can emerge, finds big events that might happen (openai ipo).
// When finder finds something he goes for it. No need confirmation. Build it in a way that we can add areas to it."):
// once a week, at the start of a whole run, before the entities are brought up to date and asked. Each AREA searches for one
// kind of thing and puts what it finds straight into the network:
//
//   themes         new fields emerging → a theme, live at once when reasonable (house/themes.js); the run's refresh then
//                  adds it as an entity and asks it this week
//   possibilities  big one-off events that MIGHT happen, with or without a date (a giant's IPO, a deal, a ruling, a conflict)
//                  → a `possibility` record naming the entities it would move; their asking turns it into questions (ask.js)
//
// TO ADD AN AREA: one entry in AREAS — `run({ week, entities, apply })` → `{ found: [...], gaps: [...], cost_usd }`.
// Nothing else. An area that fails is logged and the others go on; the run goes on with what was found.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callWebSearch } from '../llmStructured.js'
import { calcCost, recordUsage } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { callOf } from './models.js'
import { readItems } from './news.js'
import { read, save } from './store.js'
import { KINDS } from './kinds.js'
import { findThemes, liveFound } from '../house/themes.js'

const LOG = '[network.finder]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/network_find_possibilities.md'), LOG)

/** How far back the evidence may go, the searches a run makes, and a runaway guard on what one answer brings (logged). */
export const EVIDENCE_DAYS = 120
export const SEARCHES = 6
/**
 * The possibilities are searched in FOCUSED passes, one call each (one pass over everything found 2 on 2026-12-14, no OpenAI
 * IPO): each looks only at its kind of event. To widen the search, add a focus.
 */
export const FOCUSES = Object.freeze([
    'listings: private companies preparing to go public (large IPOs, direct listings, spin-offs)',
    'deals: mergers, acquisitions and break-ups awaiting a decision or approval',
    'rulings and regulators: court cases, antitrust actions, laws and rules being decided',
    'trade: tariffs, export controls, trade deals and sanctions being negotiated or threatened',
    'conflicts and geopolitics: wars, blockades, ceasefires, elections and political crises',
    'launches and approvals: products, drug approvals, technologies and capacity that would change a market',
    'credit and stress: defaults, bailouts, failures and funding crises that could spread',
])
export const GUARD = 40
const DAY = 86400000

const _deps = {
    call: (args) => callWebSearch(args), system: () => _prompt(), read: (...a) => read(...a), save: (...a) => save(...a),
    findThemes: (o) => findThemes(o), liveFound: (codes) => liveFound(codes),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
}
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (s, n = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
/** A possibility's id from its name: lower_snake, so the same name found again is the same record. Pure. */
export const possibilityId = (name) => `p_${clean(name, 80).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48)}`

/**
 * The answer's POSSIBILITY blocks → `[{ name, what, date, on, evidence, touches, refused }]`. A touch names an entity of the
 * network by code (`codes`: Set); one it does not know is dropped, said in `refused`. Evidence is kept as the news is: a URL
 * the searches returned, dated inside the window. Pure.
 */
export function readPossibilities(text, results, from, until, codes) {
    const blocks = []
    for (const line of String(text ?? '').split('\n')) {
        const t = line.trim()
        if (/^POSSIBILITY\s*\|/.test(t)) blocks.push({ name: clean(t.split('|').slice(1).join('|'), 80), lines: [] })
        else if (blocks.length) blocks.at(-1).lines.push(t)
    }
    const named = blocks.filter(b => b.name)
    if (named.length > GUARD) logger.error(LOG, 'the guard cut the finder\'s answer', { possibilities: named.length, kept: GUARD })
    return named.slice(0, GUARD).map(b => {
        const field = (key) => b.lines.filter(l => new RegExp(`^${key}\\s*\\|`).test(l)).map(l => l.split('|').slice(1).map(x => x.trim()))
        const refused = []
        const [date = []] = field('DATE'), set = String(date[0] ?? '').toLowerCase() === 'set' && /^\d{4}-\d{2}-\d{2}$/.test(date[1] ?? '') && date[1] > until
        const touches = []
        for (const [code, ...why] of field('TOUCHES')) {
            const c = clean(code, 40)
            if (!codes.has(c)) { refused.push(`${c}: not an entity of the network`); continue }
            if (!touches.some(t => t.entity === c)) touches.push({ entity: c, why: clean(why.join(' '), 200) || 'moved by it' })
        }
        const ev = readItems(field('EVIDENCE').map(f => `${f.join(' | ')} |`).join('\n'), results, from, until)
        return {
            name: b.name, what: clean(field('WHAT')[0]?.join(' '), 400), date: set ? 'set' : 'assessed', on: set ? date[1] : null,
            evidence: ev.articles.map(a => ({ date: a.published_at.slice(0, 10), text: a.text || a.title, url: a.url })), touches,
            refused: [...refused, ...(ev.refused.line + ev.refused.date + ev.refused.url ? [`evidence thrown away: ${ev.refused.url} not from the searches, ${ev.refused.date} out of the window, ${ev.refused.line} not readable`] : [])],
        }
    })
}

/**
 * The open possibilities that are DONE → `[{ ...p, status: 'closed', closed: { week, why } }]`: its asker said it would not
 * move its value (`none`), or the question that asks it is no longer open (answered or dropped). The latest accounting of
 * each, from the States' `asked.possibilities`. One that is closed and on the table again is found again. Pure.
 */
export function donePossibilities(possibilities, states, questions, week) {
    const status = new Map(questions.map(q => [q.id, q.status])), last = new Map()
    for (const s of [...states].sort((a, b) => a.week.localeCompare(b.week))) for (const a of s.asked?.possibilities ?? []) if (a.accounted !== false) last.set(a.possibility, { ...a, entity: s.entity })
    return possibilities.filter(p => p.status === 'open').flatMap(p => {
        const a = last.get(p.id)
        if (!a) return []
        const why = a.answer === 'none' ? `${a.entity}: it would not move its value (${a.why})`
            : a.question && status.has(a.question) && status.get(a.question) !== 'open' ? `its question is ${status.get(a.question)}` : null
        return why ? [{ ...p, status: 'closed', closed: { week, why } }] : []
    })
}

/** The list of the network's entities shown to the finder: one line each, every kind with a value of its own. Pure. */
export const entityLines = (entities) => entities.filter(e => KINDS[e.kind]?.hasState)
    .map(e => `${e.code} | ${e.kind} | ${clean(e.name, 80)}`)

/** THE AREAS. Each finds one kind of thing and puts it in the network; `apply: false` writes nothing of its own. */
export const AREAS = Object.freeze({
    themes: {
        about: 'new fields emerging, as themes (live at once when reasonable)',
        run: async ({ week, apply }) => {
            if (!apply) return { found: [], gaps: ['themes: not run dry (the theme finder writes its proposals)'], cost_usd: 0 }
            const r = await _deps.findThemes({ asOf: week })
            const live = r.proposed?.length ? await _deps.liveFound(r.proposed) : { live: [], held: [] }
            return { found: live.live, held: live.held, skipped: r.skipped ?? [], gaps: r.gaps ?? [], cost_usd: r.cost_usd ?? 0 }
        },
    },
    possibilities: {
        about: 'big events that might happen, with or without a date, and the entities they would move',
        run: async ({ week, entities, apply }) => {
            const from = new Date(Date.parse(`${week}T00:00:00Z`) - EVIDENCE_DAYS * DAY).toISOString().slice(0, 10)
            // First the done ones are closed (asked and answered, or ruled out), so the list the searches are shown is what is open.
            const all = await _deps.read('possibility', {})
            const done = donePossibilities(all, await _deps.read('state', {}), await _deps.read('question', {}), week)
            if (apply && done.length) await _deps.save('possibility', done, { why: 'done: answered or ruled out', run: `find_${week}`, model: null })
            const closed = new Set(done.map(p => p.id)), known = all.filter(p => p.status === 'open' && !closed.has(p.id))
            const codes = new Set(entities.map(e => e.code)), lines = entityLines(entities)
            let cost = 0, payer = null
            try { payer = await _deps.payer() } catch { /* unbooked */ }
            const ids = new Set(known.map(p => p.id)), names = known.map(p => p.name), found = [], gaps = []
            // One pass a focus, one after the other: what an earlier pass found is on the list the next one is shown.
            for (const focus of FOCUSES) {
                let r
                try {
                    r = await _deps.call({ ...callOf('find_possibilities'), systemPrompt: _deps.system(), maxUses: SEARCHES,
                        user: [`THIS PASS LOOKS ONLY AT ${focus.toUpperCase()}.`, `THE WINDOW: ${from} to ${week}, both included. Today is ${week}. Nothing after it exists.`, '',
                            `ALREADY ON THE LIST (never add these again, in any wording): ${names.join('; ') || '(none)'}.`, '',
                            'THE NETWORK\'S ENTITIES (CODE | kind | name):', ...lines, '', 'Search, then answer in lines.'].join('\n'),
                        onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) } })
                } catch (err) { gaps.push(`${focus.split(':')[0]}: the search failed (${err.message})`); continue }
                for (const p of readPossibilities(r.text, r.results ?? [], from, week, codes)) {
                    const id = possibilityId(p.name)
                    if (ids.has(id)) { gaps.push(`${p.name}: already on the list`); continue }
                    if (!p.touches.length) { gaps.push(`${p.name}: it names no entity of the network`); continue }
                    if (!p.evidence.length) { gaps.push(`${p.name}: no evidence from the searches inside the window`); continue }
                    ids.add(id); names.push(p.name)
                    found.push({ id, name: p.name, what: p.what || p.name, date: p.date, on: p.on, evidence: p.evidence, touches: p.touches, focus: focus.split(':')[0], found_week: week, status: 'open' })
                }
            }
            if (apply && found.length) await _deps.save('possibility', found, { why: 'the finder found it', run: `find_${week}`, model: callOf('find_possibilities').model })
            return { found, closed: done.map(p => p.id), gaps, cost_usd: cost }
        },
    },
})

/**
 * The finder for the week: every area (or those named), one after the other → `{ areas: { key: result }, cost_usd }`.
 * Never throws: an area that fails says so in its gaps.
 */
export async function findWeek(week, { areas = Object.keys(AREAS), apply = true } = {}) {
    const entities = await _deps.read('entity', { active_until: null })
    const out = { areas: {}, cost_usd: 0 }
    for (const key of areas.filter(k => AREAS[k])) {
        try { out.areas[key] = await AREAS[key].run({ week, entities, apply }) } catch (err) { out.areas[key] = { found: [], gaps: [`${key} failed: ${err.message}`], cost_usd: 0 } }
        out.cost_usd += out.areas[key].cost_usd ?? 0
        logger.info(LOG, `${key}: found`, { found: out.areas[key].found.length, gaps: out.areas[key].gaps.length, cost_usd: (out.areas[key].cost_usd ?? 0).toFixed(2) })
    }
    return out
}
