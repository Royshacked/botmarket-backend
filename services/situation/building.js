// WHAT IS BUILDING — one judged read across every contract (docs/design/building.md; Roy 2026-12-07: "If a certain industry
// is on 20 percent for buy, and a week after it's on 30 and a week after it's on 50 — it's still not a call but something is
// happening there"; "we have the data — why not judgement that takes into consideration the trend up and the why and is
// flexible about what is a rise?"; "on all contracts"; "for both directions"; "ready to accept future contracts").
//
//   1. THE SERIES, by code — a REGISTRY of readers, one a contract kind, each `read(ctx) → [series]` in ONE shape:
//        { kind, id, name, readings: [{ on, values: { [label]: number | string } }], labels: { [label]: { unit, sense } },
//          why: [{ on, text }] }
//      `unit` 'chance' (0–1, shown in %), '$', 'R', 'score' or 'text'; `sense` +1 when higher is better for the contract (up),
//      −1 when lower is, 0 when it has no side. No threshold; nothing filtered but a series too short to judge.
//   2. THE JUDGEMENT, by a model — what is BUILDING, up or down, its why (the reasons in the data), real or noise, what would
//      confirm or break it. Gradual or uneven, small or large: the model's call. Batched by kind.
//   3. THE CHECK, by code — every number cited must be a stored reading, and the direction claimed must be the series' own
//      (its sense × its last − first); a claim the data does not hold is dropped and logged.
//   4. OUT — `building` flags beside the week's other flags (flags.weeklyFlags).
//
// The judgement, the check and the flag never name a kind: a new contract is one reader registered (registerReader).

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { situationDb } from './sourceDb.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { modelFor } from './testModel.js'

const LOG = '[situation.building]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_building.md'), LOG)

/** The readings a series shows: the last this many. */
export const READINGS = 5
/** A series with fewer readings is not judged yet (one change is a move — flags.move — not something building). */
export const MIN_READINGS = 3
/** Series a call reads at most (one kind is split into calls of this many). */
export const BATCH = 60
export const BUILDING_MODEL = 'claude-sonnet-5-5', BUILDING_EFFORT = 'medium'
export const UNITS = Object.freeze(['chance', '$', 'R', 'score', 'text'])

// ─── The registry ──────────────────────────────────────────────────────────────────────────────────────────────────────

const READERS = new Map()

/** Register a contract kind's reader: `{ kind, label, read(ctx) → Promise<series[]> }`. A kind registered again replaces it. */
export function registerReader({ kind, label, read }) {
    if (!kind || typeof read !== 'function') throw new Error(`${LOG} a reader needs a kind and a read()`)
    READERS.set(kind, { kind, label: label ?? kind, read })
}
/** The readers registered, in registration order. */
export const readers = () => [...READERS.values()]
/** Test seam: the registry emptied (the defaults are registered again by registerDefaults). */
export function _clearReaders() { READERS.clear() }

// ─── The shape ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const day = (x) => (x ? String(x instanceof Date ? x.toISOString() : x).slice(0, 10) : null)
const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * A series made sound: readings sorted by date (oldest first), the last READINGS, values only of declared labels, a
 * label's numbers numbers. Null when the series is not usable. Pure.
 */
export function normalize(s) {
    if (!s?.kind || !s.id || !Array.isArray(s.readings)) return null
    const labels = Object.fromEntries(Object.entries(s.labels ?? {}).filter(([, l]) => UNITS.includes(l?.unit)).map(([k, l]) => [k, { unit: l.unit, sense: [1, -1].includes(l.sense) ? l.sense : 0 }]))
    const readings = s.readings.filter(r => day(r?.on)).map(r => ({ on: day(r.on), values: Object.fromEntries(Object.entries(r.values ?? {}).filter(([k, v]) => labels[k] && (labels[k].unit === 'text' ? typeof v === 'string' : Number.isFinite(v)))) }))
        .sort((a, b) => a.on.localeCompare(b.on)).slice(-READINGS)
    return { kind: s.kind, id: String(s.id), name: clean(s.name ?? s.id, 120), readings, labels, why: (s.why ?? []).filter(w => day(w?.on) && w.text).map(w => ({ on: day(w.on), text: clean(w.text, 300) })).slice(-READINGS * 2) }
}

/** How a value is shown to the model, and cited back: a chance in whole percent, a price to the cent, else as stored. Pure. */
export function shown(v, unit) {
    if (unit === 'text') return String(v)
    if (unit === 'chance') return `${Math.round(v * 100)}%`
    if (unit === '$') return `$${Number(v).toFixed(2)}`
    return String(Math.round(v * 100) / 100)
}

/** A series as the model reads it: numbered, its readings dated with every value shown, its reasons dated. Pure. */
export function seriesText(s, n) {
    const head = `${n}. [${s.kind}] ${s.name} (${s.id}) — ${Object.entries(s.labels).map(([k, l]) => `${k}${l.sense === 1 ? ' (higher is up)' : l.sense === -1 ? ' (lower is up)' : ''}`).join('; ')}`
    const rows = s.readings.map(r => `   ${r.on}: ${Object.entries(r.values).map(([k, v]) => `${k} ${shown(v, s.labels[k].unit)}`).join('; ')}`)
    const why = s.why.map(w => `   why ${w.on}: ${w.text}`)
    return [head, ...rows, ...why].join('\n')
}

export function buildingSchema() {
    const str = { type: 'string' }
    return { type: 'object', additionalProperties: false, required: ['building'], properties: { building: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['n', 'direction', 'label', 'what', 'why', 'real', 'confirm', 'breaks', 'cites'],
        properties: { n: { type: 'integer' }, direction: { type: 'string', enum: ['up', 'down'] }, label: str, what: str, why: str, real: { type: 'string', enum: ['real', 'noise', 'unclear'] },
            confirm: str, breaks: str, cites: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['on', 'label', 'value'], properties: { on: str, label: str, value: str } } } } } } } }
}

// ─── The check ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const close = (a, b, unit) => {
    if (unit === 'text') return String(a).trim().toLowerCase() === String(b).trim().toLowerCase()
    const x = Number(String(a).replace(/[$%,\s]/g, '')), y = Number(String(b).replace(/[$%,\s]/g, ''))
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false
    return Math.abs(x - y) <= (unit === 'chance' ? 1 : unit === '$' ? Math.max(0.01, Math.abs(y) * 0.005) : 0.01)
}

/** The series' own direction on a label: its sense × (last − first) — 'up', 'down' or null (flat, no side, too few). Pure. */
export function seriesDirection(s, label) {
    const l = s.labels[label]
    if (!l || l.unit === 'text' || !l.sense) return null
    const vs = s.readings.map(r => r.values[label]).filter(Number.isFinite)
    if (vs.length < 2) return null
    const d = l.sense * (vs.at(-1) - vs[0])
    return d > 0 ? 'up' : d < 0 ? 'down' : null
}

/**
 * The model's finding against its series → `{ ok: true, flag }` or `{ ok: false, why }`. The label it builds on must be a
 * number with a side, moving the way it says over the readings; every cited value a stored reading (as shown). Pure.
 */
export function checkFinding(f, s) {
    if (!s) return { ok: false, why: 'no such series' }
    const dir = seriesDirection(s, f.label)
    if (!dir) return { ok: false, why: `"${f.label}" is no number with a side in ${s.id}` }
    if (dir !== f.direction) return { ok: false, why: `${s.id}: said ${f.direction}, its ${f.label} went ${dir}` }
    if (!f.cites?.length) return { ok: false, why: `${s.id}: no reading cited` }
    for (const c of f.cites) {
        const r = s.readings.find(x => x.on === day(c.on)), l = s.labels[c.label]
        if (!r || !l || !(c.label in r.values)) return { ok: false, why: `${s.id}: no reading ${c.label} on ${c.on}` }
        if (!close(c.value, l.unit === 'chance' ? Math.round(r.values[c.label] * 100) : r.values[c.label], l.unit)) return { ok: false, why: `${s.id}: ${c.label} on ${c.on} was ${shown(r.values[c.label], l.unit)}, cited ${c.value}` }
    }
    const vs = s.readings.map(r => r.values[f.label]).filter(Number.isFinite)
    return { ok: true, flag: { kind: 'building', target: s.kind, code: s.id, name: s.name, direction: f.direction, label: f.label, unit: s.labels[f.label].unit,
        from: vs[0], to: vs.at(-1), since: s.readings.find(r => Number.isFinite(r.values[f.label]))?.on ?? null, real: f.real,
        line: clean(`${f.what} — ${f.why}`, 500), confirm: clean(f.confirm, 300), breaks: clean(f.breaks, 300), cites: f.cites.map(c => ({ on: day(c.on), label: c.label, value: clean(c.value, 40) })) } }
}

// ─── The read ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const _deps = {
    call: (args) => callStructured(args), system: () => _prompt(),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The week's building read → `{ flags, judged, dropped, gaps, cost_usd }`. Every reader's series (a failing reader is a gap,
 * the rest go on), the long-enough ones judged in batches by kind, each finding checked. Never throws.
 */
export async function buildingFlags(ctx = {}, { model = BUILDING_MODEL } = {}) {
    if (!READERS.size) registerDefaults()
    const out = { flags: [], judged: 0, dropped: [], gaps: [], cost_usd: 0 }
    const all = []
    for (const r of readers()) {
        try { all.push(...(await r.read(ctx)).map(normalize).filter(Boolean)) }
        catch (err) { out.gaps.push(`the ${r.label} could not be read for what is building (${err.message})`) }
    }
    const ready = all.filter(s => s.readings.length >= MIN_READINGS)
    out.judged = ready.length
    if (!ready.length) return out
    let payer = null
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    const kinds = [...new Set(ready.map(s => s.kind))]
    for (const kind of kinds) {
        const of = ready.filter(s => s.kind === kind)
        for (let i = 0; i < of.length; i += BATCH) {
            const batch = of.slice(i, i + BATCH)
            try {
                const res = await _deps.call({ model: modelFor(model), effort: BUILDING_EFFORT, systemPrompt: _deps.system(), schema: buildingSchema(), maxTokens: 16000,
                    user: [`AS-OF: ${ctx.asOf ?? 'this week'}. ${batch.length} ${kind} series, each with its last readings (oldest first) and the reasons recorded with them.`, '', ...batch.map((s, j) => seriesText(s, j + 1)), '', 'What is building?'].join('\n'),
                    onUsage: (usage, m) => { out.cost_usd += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) } })
                for (const f of res?.data?.building ?? []) {
                    const c = checkFinding(f, batch[f.n - 1])
                    if (c.ok) out.flags.push(c.flag)
                    else out.dropped.push(c.why)
                }
            } catch (err) { out.gaps.push(`what is building in the ${kind} series could not be judged (${err.message})`) }
        }
    }
    if (out.dropped.length) logger.warn(LOG, 'findings the data does not hold, dropped', { n: out.dropped.length, first: out.dropped.slice(0, 5) })
    logger.info(LOG, 'what is building', { judged: out.judged, flags: out.flags.length, dropped: out.dropped.length, cost_usd: out.cost_usd.toFixed(3) })
    return out
}

// ─── The default readers: the five contracts of 2026-12-07 ─────────────────────────────────────────────────────────────

const CHANCES = Object.freeze({ 'chance to win, 6m': { unit: 'chance', sense: 1 }, 'chance to lose, 6m': { unit: 'chance', sense: -1 }, 'chance to win, 6-24m': { unit: 'chance', sense: 1 }, 'chance to lose, 6-24m': { unit: 'chance', sense: -1 } })
const chanceValues = (r) => ({ 'chance to win, 6m': r.p_win, 'chance to lose, 6m': r.p_lose, 'chance to win, 6-24m': r.far?.p_win, 'chance to lose, 6-24m': r.far?.p_lose })
const pathWhy = (r) => [...(r.paths ?? []).slice(0, 2), ...(r.far?.paths ?? []).slice(0, 1)].map(p => `"${clean(p.question, 140)}" → ${clean(p.label, 60)} (${(p.weight ?? 0) >= 0 ? 'helps' : 'hurts'})`).join('; ')
const LEVEL_KIND = Object.freeze({ market: 'market', sector: 'sector', theme: 'theme', industry_group: 'industry', industry: 'industry', sub_industry: 'industry' })

/**
 * The network's targets (sectors, industries at every level, themes, the market): the head's line back a week at a time
 * (flags.weekBefore — never across a build), each run's rows. Pure over the runs it is given.
 */
export function networkSeries(runsRows) {
    const by = new Map()
    for (const { as_of, rows } of runsRows) {
        for (const r of rows ?? []) {
            const kind = LEVEL_KIND[r.level]
            if (!kind) continue
            const key = `${r.level}:${r.code}`
            const s = by.get(key) ?? { kind, id: r.code, name: kind === 'industry' ? `${r.name} (${String(r.level).replace('_', ' ')})` : r.name, labels: CHANCES, readings: [], why: [] }
            s.readings.push({ on: as_of, values: chanceValues(r) })
            const w = pathWhy(r)
            if (w) s.why.push({ on: as_of, text: w })
            by.set(key, s)
        }
    }
    return [...by.values()]
}

/** The companies' weekly scores (companyParts.COMPANY_SCORES), a series a company a part. Pure over the rows. */
export function companySeries(rows) {
    const by = new Map()
    for (const r of rows) {
        const key = `${r.part}|${r.code}`
        const s = by.get(key) ?? { kind: 'company', id: `${r.symbol} in ${r.part}`, name: `${r.name ?? r.symbol} (${r.symbol}, in ${r.part})`, labels: CHANCES, readings: [], why: [] }
        s.readings.push({ on: r.as_of, values: chanceValues(r) })
        const w = pathWhy(r)
        if (w) s.why.push({ on: r.as_of, text: w })
        by.set(key, s)
    }
    return [...by.values()]
}

/** A rating as a number: strong sell −2 … strong buy +2. Pure. */
export function ratingScore(v) {
    const s = String(v ?? '').toLowerCase()
    if (/strong.*buy/.test(s)) return 2
    if (/strong.*sell/.test(s)) return -2
    if (/buy|long/.test(s)) return 1
    if (/sell|short/.test(s)) return -1
    return 0
}

/**
 * Prometheus's trades: a name's revisions, oldest first — per horizon the rating and the price target. A horizon is known
 * by its END DATE (`to 2027-09-30`), never its place or key: a revision that adds or drops one (26 of 152 names on dev,
 * 2026-12-07) renumbers them, and its numbers would be compared with another horizon's. Pure.
 */
export function tradeSeries(revs) {
    const by = new Map()
    for (const t of [...revs].sort((a, b) => String(a.made_at).localeCompare(String(b.made_at)))) {
        const s = by.get(t.symbol) ?? { kind: 'trade', id: t.symbol, name: `the house's trade on ${t.symbol}`, labels: {}, readings: [], why: [] }
        const values = {}
        for (const h of t.horizons ?? []) {
            if (!h.ends_on) continue
            const to = `to ${h.ends_on}`
            s.labels[`rating, ${to}`] = { unit: 'text', sense: 0 }
            s.labels[`rating score, ${to}`] = { unit: 'score', sense: 1 }
            values[`rating, ${to}`] = String(h.verdict ?? 'none')
            values[`rating score, ${to}`] = ratingScore(h.verdict)
            if (Number.isFinite(h.pt)) { s.labels[`price target, ${to}`] = { unit: '$', sense: 1 }; values[`price target, ${to}`] = h.pt }
        }
        s.readings.push({ on: t.made_at, values })
        s.why.push({ on: t.made_at, text: `${t.trigger?.detail ?? t.trigger?.kind ?? 'revised'} — ${t.why ?? ''}` })
        by.set(t.symbol, s)
    }
    return [...by.values()]
}

/**
 * Proteus's setups: a name's horizon (by its END DATE, as the trades'), its revisions — scenario A's odds and expected R,
 * its entry. A new side or a new KIND of plan A (break / limit) starts the series again (its odds are another trade's). Pure.
 */
export function setupSeries(revs) {
    const by = new Map()
    for (const u of [...revs].sort((a, b) => String(a.made_at).localeCompare(String(b.made_at)))) {
        for (const h of u.horizons ?? []) {
            const a = (h.scenarios ?? []).find(x => x.id === 'A') ?? h.scenarios?.[0]
            if (!h.ends_on) continue
            const key = `${u.symbol}|${h.ends_on}`
            // A new SIDE or a new PLAN A is a new setup: its odds are another trade's, never compared with the old one's —
            // the series starts again from it (Roy, 2026-12-07).
            // The plan is known by its side and ENTRY KIND (a break or a limit: buy the breakout, buy the pullback) — never its
            // wording or price, which every revision rewrites.
            const plan = `${h.side ?? 'none'}|${a?.entry?.kind ?? 'none'}`
            if (by.get(key) && by.get(key).plan !== plan) by.delete(key)
            const s = by.get(key) ?? { plan, kind: 'setup', id: `${u.symbol} to ${h.ends_on}`, name: `the house's setup on ${u.symbol}, to ${h.ends_on} (${h.side ?? 'no side'})`,
                labels: { 'fill chance': { unit: 'chance', sense: 1 }, 'target-first chance': { unit: 'chance', sense: 1 }, 'stop-first chance': { unit: 'chance', sense: -1 }, 'expected R': { unit: 'R', sense: 1 }, entry: { unit: '$', sense: 0 }, rating: { unit: 'text', sense: 0 } },
                readings: [], why: [] }
            s.readings.push({ on: u.made_at, values: { 'fill chance': a?.odds?.fill, 'target-first chance': a?.odds?.target_first, 'stop-first chance': a?.odds?.stop_first, 'expected R': a?.ev, entry: a?.entry?.price, rating: String(h.verdict ?? 'none') } })
            s.why.push({ on: u.made_at, text: `${u.trigger?.detail ?? u.trigger?.kind ?? 'revised'} — plan A: ${a?.entry?.how ?? a?.label ?? 'none'} — ${h.why ?? ''}` })
            by.set(key, s)
        }
    }
    return [...by.values()].map(({ plan, ...s }) => s)
}

/** The five readers of 2026-12-07 registered (once; registerReader replaces by kind). */
export function registerDefaults() {
    registerReader({ kind: 'network', label: "network's targets", read: async ({ run_id }) => {
        const [{ readRun, listRuns }, { weekBefore }] = await Promise.all([import('./store.js'), import('./flags.js')])
        const runs = await listRuns({ limit: 60 })
        let cur = run_id ? runs.find(r => r.run_id === run_id) : runs[0]
        const line = []
        while (cur && line.length < READINGS) {
            line.push(cur)
            const prev = weekBefore(runs, cur)
            if (!prev || line.some(x => x.run_id === prev.run_id)) break
            cur = prev
        }
        const read = await Promise.all(line.map(async r => ({ as_of: r.as_of, rows: (await readRun(r.run_id))?.industries ?? [] })))
        return networkSeries(read)
    } })
    registerReader({ kind: 'company', label: "companies' scores", read: async ({ asOf }) => {
        const { COMPANY_SCORES } = await import('./companyParts.js')
        const since = new Date(Date.parse(`${asOf ?? day(new Date())}T00:00:00Z`) - (READINGS + 1) * 7 * 864e5).toISOString().slice(0, 10)
        // The WEEKLY rows only: the daily score's (companyParts.scoreDaily, marked daily) would read five days as five weeks.
        return companySeries(await (await situationDb()).collection(COMPANY_SCORES).find({ as_of: { $gte: since }, daily: { $ne: true } }, { projection: { _id: 0 } }).toArray())
    } })
    registerReader({ kind: 'trade', label: "house's trades", read: async () => {
        const [db, { COLLECTION }] = await Promise.all([situationDb(), import('../prometheus/store.js')])
        // (no `distinct`: the strict API refuses it) the names with a live one, then their revisions.
        const live = [...new Set((await db.collection(COLLECTION).find({ status: 'live' }, { projection: { _id: 0, symbol: 1 } }).toArray()).map(x => x.symbol))]
        return tradeSeries(await db.collection(COLLECTION).find({ symbol: { $in: live } }, { projection: { _id: 0, symbol: 1, made_at: 1, horizons: 1, trigger: 1, why: 1 } }).toArray())
    } })
    registerReader({ kind: 'setup', label: "house's setups", read: async () => {
        const [db, { COLLECTION }] = await Promise.all([situationDb(), import('../proteus/store.js')])
        // (no `distinct`: the strict API refuses it) the names with a live one, then their revisions.
        const live = [...new Set((await db.collection(COLLECTION).find({ status: 'live' }, { projection: { _id: 0, symbol: 1 } }).toArray()).map(x => x.symbol))]
        return setupSeries(await db.collection(COLLECTION).find({ symbol: { $in: live } }, { projection: { _id: 0, symbol: 1, made_at: 1, horizons: 1, trigger: 1 } }).toArray())
    } })
}
