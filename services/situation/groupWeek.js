// EVERY INDUSTRY'S AND THEME'S WEEK (docs/design/network-architecture.md §6 steps 1, 3, 4; §9 step 3; 2026-12-11): its news,
// its state, its own questions. runGroupWeek() goes over every group the last run scores, writes the state of each that has
// none this week, then asks; a run that died goes on where it stopped. Beside the live network, which does not read it.
//
// NOT ON A SCHEDULE: it costs money every week and nothing reads it until the switch (§9 step 7). scripts/group-states.mjs
// runs it.

import { latestRun, readRun } from './store.js'
import { isGroup, kindOf, wordOf, plainName, THEME_LEVEL, COMPANY_LEVEL, kindOfCode } from './entities.js'
import { readEntities, movesOf } from './moves.js'
import { listThemes } from '../house/themes.js'
import { layerOf, layerName, MACRO } from './sectors.js'
import { buildGroupState, priceFacts } from './groupState.js'
import { askOwn } from './ownQuestions.js'
import { lastStates, openQuestions, saveState, saveAsked } from './groupStore.js'
import { modelsNow } from '../network/models.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.groupWeek]'
/** A state this many days old is written again. */
export const WEEK_DAYS = 6
/** Groups at the same time. */
export const CONCURRENCY = 6
/** The companies a group is told by. */
export const COMPANIES = 10
/** A guard on a runaway, logged when it stops the run (no limits while developing). About twice the dearest week measured. */
export const MAX_USD = 100
/** The index every group's price is told beside. */
const MARKET = 'M_SPY'
/** The steps whose models a state and its questions are saved with. */
const MODELS = Object.freeze(['find_news', 'group_state', 'ask_own'])

const _deps = {
    latest: () => latestRun(), read: (id) => readRun(id), entities: () => readEntities(), themes: () => listThemes({ status: 'live' }),
    last: () => lastStates(), open: () => openQuestions(), state: (g, asOf) => buildGroupState(g, asOf), ask: (g, asOf, s, o) => askOwn(g, asOf, s, o),
    saveState: (d) => saveState(d), saveAsked: (d) => saveAsked(d), today: () => new Date().toISOString().slice(0, 10),
}
export function _setDeps(d) { Object.assign(_deps, d) }

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5)

/** The network's live questions that reach an entity → `[{ question_id, question, resolve_by, options, from }]`. Pure. */
export const reaching = (nodes, code) => (nodes ?? []).filter(n => n.status === 'live' && n.options.some(o => (o.effects ?? []).some(e => String(e.code) === code)))
    .map(n => ({ question_id: n.node_id, question: n.question, resolve_by: n.resolve_by, options: n.options.map(o => ({ key: o.key, label: o.label })), from: layerOf(n) === MACRO ? 'the economy' : layerName(layerOf(n)) }))

/**
 * Every group of a run with what its steps read → `[{ code, kind, word, name, about, companies, prices, sector, others }]`.
 * `sector`: the state of the one it moves with most, or null (a theme spread over many). Pure.
 */
export function groupsOf(run, entities, themes = []) {
    const about = new Map(themes.map(t => [t.code, t])), rows = run.industries ?? [], names = new Map(rows.map(r => [String(r.code), plainName(r)]))
    const groups = rows.filter(isGroup), codes = new Set(groups.map(r => String(r.code)))
    const moves = new Map(movesOf(entities, codes).map(m => [m._id, m.moves]))
    const companies = [...entities].filter(([code]) => kindOfCode(code) === COMPANY_LEVEL).map(([, c]) => c).sort((a, b) => (b.cap ?? 0) - (a.cap ?? 0))
    return groups.map(r => {
        const code = String(r.code), theme = kindOf(r) === THEME_LEVEL ? about.get(code) : null
        const most = [...(moves.get(code) ?? [])].sort((a, b) => (b.fit ?? 0) - (a.fit ?? 0))[0] ?? null
        const above = most ? { name: names.get(most.with) ?? most.with, line: entities.get(most.with).line, ratio: most.ratio, fit: most.fit } : null
        const state = most ? (run.sector_states ?? []).find(s => `S_${s.sector}` === most.with) : null
        const held = theme ? (theme.members ?? []).map(m => `${m.symbol}${m.name ? ` ${m.name}` : ''}`) : companies.filter(c => c.basket === code).map(c => `${c.symbol}${c.name ? ` ${c.name}` : ''}`)
        return {
            code, kind: kindOf(r), word: wordOf(r), name: plainName(r), about: theme?.description ?? null, companies: held.slice(0, COMPANIES),
            prices: priceFacts(entities.get(code)?.line, above, entities.get(MARKET)?.line),
            sector: state ? { name: above.name, as_of: state.as_of, sections: state.sections } : null, others: reaching(run.nodes, code),
        }
    })
}

/**
 * The groups' week → `{ ok, as_of, written, asked, fresh, failed: [{ code, name, reason }], questions, unfilled, cost_usd }`.
 * `only`: these codes; `force`: also those with a state this week; `save: false`: nothing is kept and `results` holds what
 * was written. One group's failure never stops the others. Never throws.
 */
export async function runGroupWeek({ asOf = _deps.today(), only = null, force = false, save = true, concurrency = CONCURRENCY } = {}) {
    const out = { ok: true, as_of: asOf, written: 0, asked: 0, fresh: 0, failed: [], questions: 0, unfilled: 0, cost_usd: 0, results: [] }
    try {
        const { todo, last, open, run_id } = await dueGroups({ asOf, only, force })
        out.fresh = todo.fresh
        const models = Object.fromEntries(Object.entries(modelsNow()).filter(([s]) => MODELS.includes(s)))
        const one = async (g) => {
            const had = last.get(g.code), half = !force && had && had.asked === false && daysBetween(had.as_of, asOf) < WEEK_DAYS
            let state = half ? had.state : null, day = half ? had.as_of : asOf
            if (!state) {
                const s = await _deps.state({ ...g, last: had && had.as_of < asOf ? had.state : null }, asOf)
                out.cost_usd += s.cost_usd ?? 0
                if (!s.ok) throw new Error(s.reason)
                state = s.state
                if (save) await _deps.saveState({ code: g.code, name: g.name, kind: g.kind, as_of: day, state, gaps: s.gaps, from_run: run_id, models, cost_usd: s.cost_usd })
                out.written++
            }
            const a = await _deps.ask(g, asOf, state, { own: open.get(g.code) ?? [], others: g.others })
            out.cost_usd += a.cost_usd ?? 0
            if (!a.ok) throw new Error(a.reason)
            if (save) await _deps.saveAsked({ code: g.code, as_of: day, questions: a.questions, places: a.places, gaps: a.gaps, cost_usd: a.cost_usd, models })
            else out.results.push({ code: g.code, name: g.name, state, questions: a.questions, places: a.places, gaps: a.gaps })
            out.asked++
            out.questions += a.questions.length
            out.unfilled += a.places.filter(p => !p.filled).length
        }
        const queue = [...todo.groups]
        const worker = async () => {
            for (let g = queue.shift(); g; g = queue.shift()) {
                if (out.cost_usd >= MAX_USD) { out.failed.push({ code: g.code, name: g.name, reason: 'the runaway guard stopped the run' }); continue }
                try { await one(g) } catch (err) { out.failed.push({ code: g.code, name: g.name, reason: err.message }) }
            }
        }
        await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker))
        if (out.cost_usd >= MAX_USD) logger.error(LOG, 'THE RUNAWAY GUARD stopped the groups\' week', { cost_usd: out.cost_usd.toFixed(2), left: out.failed.length })
        logger.info(LOG, "the groups' week", { written: out.written, asked: out.asked, fresh: out.fresh, failed: out.failed.length, questions: out.questions, unfilled: out.unfilled, cost_usd: out.cost_usd.toFixed(2) })
        return out
    } catch (err) {
        logger.warn(LOG, "the groups' week did not run", { error: err.message })
        return { ...out, ok: false, reason: err.message }
    }
}

/**
 * Who is due and what their steps read → `{ todo: { groups, fresh }, last, open, run_id }`. Due: no state this week, or one
 * never asked. Throws when a source could not be read.
 */
export async function dueGroups({ asOf = _deps.today(), only = null, force = false } = {}) {
    const head = await _deps.latest()
    if (!head) throw new Error('no complete run to read')
    const [run, entities, themes, last, open] = await Promise.all([_deps.read(head.run_id), _deps.entities(), _deps.themes(), _deps.last(), _deps.open()])
    const all = groupsOf(run, entities, themes).filter(g => !only || only.includes(g.code))
    const unknown = (only ?? []).filter(c => !all.some(g => g.code === c))
    if (unknown.length) throw new Error(`no such industry or theme in the last run: ${unknown.join(', ')}`)
    const isFresh = (g) => { const s = last.get(g.code); return !force && s?.asked === true && daysBetween(s.as_of, asOf) < WEEK_DAYS }
    const groups = all.filter(g => !isFresh(g))
    return { todo: { groups, fresh: all.length - groups.length }, last, open, run_id: head.run_id }
}
