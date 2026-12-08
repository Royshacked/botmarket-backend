// A GROUP'S STORY AS THE NETWORK TELLS IT (Roy, 2026-12-08: "the same as with companies") — an industry, a theme or a sector
// as a whole: a short paragraph from its paths (companyStory.groupPaths — what could lift it, what could sink it), written
// once a weekly (or build) run is in, batched one call a sector (the themes one call), stored by code in
// `situation_group_stories` (the prefix: prod reads dev's). The lift / sink lines themselves are read live from the latest
// run by the page (forecast.industryStory); the paragraph is the last weekly's.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { makePromptLoader } from '../agentUtils.js'
import { recordUsage } from '../tokenUsage.service.js'
import { logger } from '../logger.service.js'
import { config } from '../config.js'
import { situationDb, situationWriteDb, readsElsewhere } from './sourceDb.js'
import { COLLECTIONS } from './store.js'
import { groupPaths, STORY_MODEL, STORY_EFFORT } from './companyStory.js'
import { modelFor } from './testModel.js'
import { MARKET_LEVEL } from './market.js'
import { THEME_LEVEL } from './themes.js'

const LOG = '[situation.groupStory]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_group_story.md'), LOG)

export const COLLECTION = 'situation_group_stories'
/** The runs that write the week's stories (event runs keep them; their lines are read live). */
export const STORY_KINDS = Object.freeze(['weekly', 'build'])
/** A runaway guard: failed batches in a row before the tick stops for the run (logged). */
export const MAX_FAILS = 3

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const pct = (p) => (p == null ? 'n/a' : `${Math.round(p * 100)}%`)
const nameOf = (r) => String(r.name ?? r.code).replace(/ \((theme|sector)\)$/, '')
const kindOf = (r) => (r.level === THEME_LEVEL ? 'theme' : String(r.code).startsWith('S_') ? 'sector as a whole' : 'industry')
/** The batch a row is written in: its sector's two digits, or the themes. Pure. */
export const batchOf = (r) => (r.level === THEME_LEVEL ? 'themes' : String(r.code).replace(/^S_/, '').slice(0, 2))

/** One batch's user turn: each group's lift / sink lines in plain words. Pure. */
export function storyPrompt(groups, asOf) {
    const line = (l) => `  - ${l.under ? `(${l.under}) ` : ''}"${l.question}" → ${l.answer} (${pct(l.p)}; ${l.size}, ${l.window === 'near' ? 'within 6 months' : l.window === 'far' ? '6–24 months out' : 'later'}; decided by ${l.decided_by ?? 'n/a'}): ${l.why ?? 'no reason given'}`
    return [`AS-OF DATE: ${asOf}.`, '',
        ...groups.flatMap(g => [`GROUP ${g.code} — ${g.name} (${g.kind}): near win ${pct(g.near?.p_win)} / lose ${pct(g.near?.p_lose)}; far win ${pct(g.far?.p_win)} / lose ${pct(g.far?.p_lose)}`,
            '  WHAT COULD LIFT IT:', ...(g.up.length ? g.up.map(line) : ['  - (nothing the network asks)']),
            '  WHAT COULD SINK IT:', ...(g.down.length ? g.down.map(line) : ['  - (nothing the network asks)']), '']),
        'Write the story of each group.'].join('\n')
}

export function storySchema() {
    return { type: 'object', additionalProperties: false, required: ['stories'], properties: {
        stories: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['code', 'text'], properties: { code: { type: 'string' }, text: { type: 'string' } } } } } }
}

/** The groups of a run with their paths, by batch → Map(batch → [group]). A group with no path is left out. Pure. */
export function groupsOf(run) {
    const by = new Map()
    for (const r of run?.industries ?? []) {
        if (r.level === MARKET_LEVEL) continue
        const p = groupPaths(r.code, { headNodes: run.nodes ?? [], asOf: run.run?.as_of ?? null })
        if (!p.up.length && !p.down.length) continue
        const g = { code: String(r.code), name: nameOf(r), kind: kindOf(r), near: { p_win: r.p_win, p_lose: r.p_lose }, far: r.far ? { p_win: r.far.p_win, p_lose: r.far.p_lose } : null, up: p.up, down: p.down }
        const b = batchOf(r)
        if (!by.has(b)) by.set(b, [])
        by.get(b).push(g)
    }
    return by
}

const _deps = {
    on: () => !readsElsewhere() && config.situationNetwork,
    latest: async () => (await situationDb()).collection(COLLECTIONS.runs).find({ complete: true, kind: { $in: STORY_KINDS } }, { projection: { _id: 0, run_id: 1, as_of: 1, kind: 1 } }).sort({ as_of: -1, finished_at: -1 }).limit(1).next(),
    read: async (id) => (await import('./store.js')).readRun(id),
    written: async (run_id) => (await (await situationDb()).collection(COLLECTION).find({ run_id }, { projection: { _id: 0, code: 1 } }).toArray()).map(x => x.code),
    save: async (rows) => {
        const coll = (await situationWriteDb()).collection(COLLECTION)
        if (rows.length) await coll.bulkWrite(rows.map(r => ({ replaceOne: { filter: { code: r.code }, replacement: r, upsert: true } })))
    },
    call: (args) => callStructured(args),
    system: () => _prompt(),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    now: () => new Date().toISOString(),
}
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

let _busy = false, _fails = { run: null, n: 0 }
/** Test seam. */
export function _reset() { _busy = false; _fails = { run: null, n: 0 } }

/**
 * One tick: the latest weekly / build run's groups without a story are written, a batch at a time (all due batches in this
 * tick) → `{ off } | { busy } | { done } | { stopped } | { wrote, failed }`. Never throws.
 */
export async function groupStoryTick(deps = _deps) {
    if (!(await deps.on())) return { off: true }
    if (_busy) return { busy: true }
    _busy = true
    try {
        const head = await deps.latest()
        if (!head) return { done: null }
        const have = new Set(await deps.written(head.run_id))
        const run = await deps.read(head.run_id)
        const due = [...groupsOf(run).entries()].map(([b, gs]) => [b, gs.filter(g => !have.has(g.code))]).filter(([, gs]) => gs.length)
        if (!due.length) return { done: head.run_id }
        if (_fails.run === head.run_id && _fails.n >= MAX_FAILS) return { stopped: `${MAX_FAILS} failed batches on ${head.run_id}` }
        let payer = null
        try { payer = await deps.payer() } catch { /* unbooked */ }
        const model = modelFor(STORY_MODEL)
        let wrote = 0, failed = 0
        for (const [batch, groups] of due) {
            try {
                const res = await deps.call({ model, effort: STORY_EFFORT, systemPrompt: deps.system(), user: storyPrompt(groups, head.as_of), schema: storySchema(),
                    onUsage: (u, m = model) => { if (payer) Promise.resolve(deps.record(payer, m, u)).catch(() => {}) } })
                const asked = new Map(groups.map(g => [g.code, g]))
                const rows = (res?.data?.stories ?? []).map(s => ({ code: clean(s.code, 40), text: clean(s.text, 1500) }))
                    .filter(s => asked.has(s.code) && s.text)
                    .map(s => ({ code: s.code, name: asked.get(s.code).name, text: s.text, on: head.as_of, run_id: head.run_id, written_at: deps.now() }))
                // A group the call left out is written next tick (it stays due); one that never comes is the guard's.
                if (!rows.length) throw new Error('the story call gave no story')
                await deps.save(rows)
                wrote += rows.length
            } catch (err) {
                failed++
                _fails = { run: head.run_id, n: _fails.run === head.run_id ? _fails.n + 1 : 1 }
                const log = _fails.n >= MAX_FAILS ? logger.error : logger.warn
                log(LOG, `batch ${batch}: the stories were not written`, { run_id: head.run_id, error: err.message, fails: _fails.n })
                if (_fails.n >= MAX_FAILS) break
            }
        }
        logger.info(LOG, 'group stories written', { run_id: head.run_id, wrote, failed })
        return { wrote, failed }
    } catch (err) {
        logger.warn(LOG, 'the tick failed', err.message)
        return { error: err.message }
    } finally {
        _busy = false
    }
}

/** A group's written story → `{ text, on }`, or null. */
export async function groupStoryOf(code) {
    const d = await (await situationDb()).collection(COLLECTION).findOne({ code: String(code) }, { projection: { _id: 0, text: 1, on: 1 } })
    return d?.text ? { text: d.text, on: d.on ?? null } : null
}
