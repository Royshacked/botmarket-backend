// ARCHIVED (Roy, 2026-12-16): the history is disconnected from the network — no step reads it, the week does not keep it up.
// Code and the `network_history` collection are kept for the long-history and learning project, after the network works
// (docs/design/state-chain.md §13, future-projects.md). Nothing in services/ imports this module.
//
// THE MEMORY, READ (docs/design/network-architecture.md §9d; Roy, 2026-12-15: "we will not start from zero"). The network's
// memory (history.js builds it, `network_history`) is FACTS: what happened to an entity, dated on its day, and what each did
// to its price beyond the market. Never odds: no step reads its own past odds back as evidence (the circle guard holds).
//
//   memoryLines(events)    CONTEXT for the models (state, ask, odds): what still acts, the last big ones, and a company's
//                          record against the Street — chosen by code, read by the model as dated facts.
//   earningsRecord(events) THE BASE RATE (odds step): its reports against the Street's estimate and the usual move after.
//   (not in the score)     THE MEMORY MOVES NO SCORE (Roy, 2026-12-16): history is CONTEXT only for now. Counted by rule
//                          (size × the share of its period ahead) its events piled up on the side the stock already went
//                          (NVDA 20 up, 4 down) and the price already holds most of each; tuning from it waits for the
//                          learning model. The network's own answered questions do count (score.solvedParts).
//   upkeepMemory(week)     THE MEMORY KEEPS GROWING, every weekly run (code but the backfill): the week's answered questions
//                          join it, new earnings reports join it, recent events are measured again as their days pass, and an
//                          entity read this week with no memory yet gets its two years built (history.buildHistory, the model).
// Pure where it can be; the reads are in `_io`.

import { logger } from '../logger.service.js'
import { AFTER, COLLECTION, YEARS, EARNINGS_YEARS, buildHistory, earningsEvents, eventStudy, historyWindow, lineOf } from './history.js'
import { KINDS } from './kinds.js'
import { policy } from './policy.js'
import { OPEN_ENDED_MONTHS } from './windows.js'

const LOG = '[network.memory]'
const DAY = 864e5
/** Memory lines a prompt gets, at most. */
export const MAX_LINES = 10
/** The reports the record reads, newest first. */
export const RECORD_REPORTS = 8

const _io = {
    db: async () => (await import('../house/sourceDb.js')).situationWriteDb(),
    read: async (...a) => (await import('./store.js')).read(...a),
    now: () => Date.now(),
    build: (e, o) => buildHistory(e, o),
    earnings: (sym, w) => earningsEvents(sym, w),
    bars: async (sym, from, to) => {
        const { getTickerAggregates } = await import('../../providers/candles.provider.js')
        return lineOf(await getTickerAggregates(sym, { timeSpan: 'day', multiplier: 1, from, to }))
    },
    lines: async () => (await import('./moves.js')).readLines(),
    moves: async () => (await import('./moves.js')).readMoves(),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

const ms = (d) => Date.parse(`${d}T00:00:00Z`)
const isCompany = (code) => /^C_/.test(String(code ?? ''))
const pct = (x, d = 1) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(d)}%`

/** Trading days between two days (≈ 252 a year). Pure. */
export const tradingDays = (from, to) => Math.max(0, Math.round((ms(to) - ms(from)) / DAY * 252 / 365))

/**
 * A company's record against the Street, from its reports (code) → `{ reports, beats, misses, day_move, after }` or null
 * (under 4 reports): the last RECORD_REPORTS, `day_move` the median size of the move beyond the market by the second day,
 * `after` the median signed move from the second day to the twenty-first (does it drift on). Pure.
 */
export function earningsRecord(events) {
    const rs = (events ?? []).filter(e => e.kind === 'earnings' && e.by === 'code' && Number.isFinite(e.surprise)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, RECORD_REPORTS)
    if (rs.length < 4) return null
    const med = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
    return {
        reports: rs.length, beats: rs.filter(e => e.surprise > 0).length, misses: rs.filter(e => e.surprise < 0).length,
        day_move: med(rs.map(e => Math.abs(e.abnormal?.[2] ?? NaN))),
        after: med(rs.map(e => (e.abnormal?.[21] ?? NaN) - (e.abnormal?.[2] ?? NaN))),
    }
}

/** The record in one line, or null. Pure. */
export function recordLine(r) {
    if (!r) return null
    return `Its last ${r.reports} reports: beat the Street's estimate ${r.beats} times, missed ${r.misses}` +
        (Number.isFinite(r.day_move) ? `; the price moved ${(r.day_move * 100).toFixed(1)}% beyond the market by the second day (the median, either way)` : '') +
        (Number.isFinite(r.after) ? `; from then to a month after, ${pct(r.after)} more (the median)` : '') + '.'
}

/** One event in a line: its day, what happened, which way and how much it moved the price beyond the market. Pure. */
export function eventLine(e) {
    const moved = [21, 5, 2, 1].find(h => Number.isFinite(e.abnormal?.[h]))
    const move = moved ? ` — the price ${pct(e.abnormal[moved])} beyond the market ${moved === 1 ? 'the day after' : `${moved} trading days after`}` : ''
    const size = e.size && e.size !== 'none' ? ` (${e.direction ?? '?'}, ${e.size}${e.expected ? `, ${e.expected}` : ''})` : ''
    return `- ${e.date}: ${String(e.what ?? '').replace(/\s+/g, ' ').trim().slice(0, 220)}${size}${move}`
}

/**
 * THE CONTEXT a prompt gets → lines (none: []): the events whose effect still acts on `today` (its date + lasts_months), then
 * the latest large or surprising ones that no longer do — newest first, MAX_LINES in all — and a company's record. Pure.
 */
export function memoryLines(events, today, { max = MAX_LINES } = {}) {
    const past = (events ?? []).filter(e => e?.date && e.date <= today).sort((a, b) => b.date.localeCompare(a.date))
    if (!past.length) return []
    const acting = past.filter(e => e.direction !== 'none' && Number.isFinite(e.lasts_months) && ms(e.date) + e.lasts_months * 30.44 * DAY > ms(today))
    const big = past.filter(e => !acting.includes(e) && (e.size === 'large' || e.expected === 'surprise') && e.direction !== 'none')
    const pick = [...acting.slice(0, Math.ceil(max * 0.7)), ...big].slice(0, max)
    const rec = recordLine(earningsRecord(events))
    return [
        ...(pick.filter(e => acting.includes(e)).length ? ['Still acting:', ...pick.filter(e => acting.includes(e)).map(eventLine)] : []),
        ...(pick.filter(e => !acting.includes(e)).length ? ['Earlier, large or a surprise:', ...pick.filter(e => !acting.includes(e)).map(eventLine)] : []),
        ...(rec ? [rec] : []),
    ]
}

/** The block a prompt carries, or [] with no memory. Pure. */
export function memoryBlock(lines) {
    return lines?.length ? ['WHAT ALREADY HAPPENED (its memory — facts dated on their day, measured by code; never ask them again):', ...lines, ''] : []
}

/** The memory of `codes` (all with none) → Map(code → events, oldest first). A failed read: an empty map, logged. */
export async function readMemory(codes = null) {
    try {
        const q = codes ? { entity: { $in: [...codes] } } : {}
        const rows = await (await _io.db()).collection(COLLECTION).find(q, { projection: { _id: 0 } }).toArray()
        const out = new Map()
        for (const e of rows.sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
            if (!out.has(e.entity)) out.set(e.entity, [])
            out.get(e.entity).push(e)
        }
        return out
    } catch (err) {
        logger.warn(LOG, 'the memory was not read (nothing from it)', err.message)
        return new Map()
    }
}

/** Each code's memory lines on `today` → Map(code → lines). Never throws. */
export async function memoryLinesOf(codes, today) {
    const mem = await readMemory(codes)
    return new Map([...mem].map(([c, es]) => [c, memoryLines(es, today)]))
}

/** An answered question as a memory event (the network's own, written on its day). Pure. */
export function answeredEvent(q) {
    const a = (q.answers ?? []).find(x => x.key === q.answered?.answer)
    if (!a || !q.answered?.on) return null
    const lasts = policy().timing.lasts[a.lasts]
    return {
        id: `q_${q.id}`, entity: q.entity, date: q.answered.on, kind: 'other', by: 'network',
        direction: a.moves === 'up' || a.moves === 'down' ? a.moves : 'none', size: a.moves === 'none' ? 'none' : a.size ?? 'none',
        lasts_months: Number.isFinite(lasts) ? lasts : lasts === Infinity ? OPEN_ENDED_MONTHS : 1, expected: null,
        what: `${q.text} → ${a.label}`, source: { question: q.id, url: q.answered.source ?? null },
    }
}

/** The marker of a memory built and found empty: no direction, no size, no price — read by nothing but the backfill. Pure. */
export const emptyMarker = (code, week) => ({ id: `none_${code}`, entity: code, date: week, kind: 'other', by: 'code', direction: 'none', size: 'none', lasts_months: 0, expected: null, what: '(its past was searched: nothing found)', abnormal: null })

/**
 * THE MEMORY KEPT UP, once a week (week.js, before the score) → `{ appended, reports, measured, backfilled, cost_usd, gaps }`:
 *   1. every answered question not in it joins it (its entity's memory);
 *   2. a company's new earnings reports join it (code);
 *   3. events younger than the study's longest span are measured again with the days that have passed (code);
 *   4. an entity read this week (`read`: codes) with no memory gets its two years built — the model, logged with its cost.
 * `apply: false` writes nothing and builds nothing. Never throws.
 */
export async function upkeepMemory(week, { read = [], apply = true } = {}) {
    const out = { appended: 0, reports: 0, measured: 0, backfilled: 0, cost_usd: 0, gaps: [] }
    try {
        const coll = (await _io.db()).collection(COLLECTION)
        const entities = await _io.read('entity', { active_until: null }), byCode = new Map(entities.map(e => [e.code, e]))
        const mem = await readMemory(), have = new Set([...mem.values()].flat().map(e => e.id))
        const add = []
        // 1. The answered questions.
        for (const q of await _io.read('question', { status: 'answered' })) {
            const e = answeredEvent(q)
            if (e && e.date <= week && !have.has(e.id) && byCode.has(e.entity)) { add.push(e); have.add(e.id) }
        }
        out.appended = add.length
        // 2. New reports, for the companies with a memory.
        for (const code of [...mem.keys()].filter(isCompany)) {
            const sym = byCode.get(code)?.facts?.symbol ?? code.slice(2)
            const r = await _io.earnings(sym, historyWindow(week, 1)).catch(err => ({ events: [], gaps: [err.message] }))
            const known = mem.get(code) ?? []
            for (const x of r.events ?? []) {
                if (known.some(k => k.kind === 'earnings' && Math.abs(ms(k.date) - ms(x.date)) <= 3 * DAY)) continue
                const id = `e_${code}_${x.date}`
                if (have.has(id)) continue
                add.push({ ...x, id, entity: code }); have.add(id); out.reports++
            }
        }
        // 3. Measured again: what is younger than the longest span (and what was just added), with a price line.
        const longest = Math.max(...AFTER), young = (e) => tradingDays(e.date, week) <= longest + 5
        const byEntity = new Map()
        for (const e of [...[...mem.values()].flat().filter(young), ...add]) {
            if (!byEntity.has(e.entity)) byEntity.set(e.entity, [])
            byEntity.get(e.entity).push(e)
        }
        const moves = await _io.moves().catch(() => new Map()), ratioOf = (c) => moves.get(c)?.moves?.find(m => m.with === 'M_SPY')?.ratio ?? null
        const from = ms(week) - (Math.ceil(longest * 365 / 252) + 30) * DAY, to = ms(week) + DAY
        const market = byEntity.size ? await _io.bars('SPY', from, to).catch(() => null) : null
        let lines = null
        const measured = []
        for (const [code, es] of byEntity) {
            const e = byCode.get(code), sym = KINDS[e?.kind]?.sources?.(e)?.price?.symbol ?? null
            let line = null
            try {
                if (sym) line = await _io.bars(sym, from, to)
                else { lines = lines ?? (await _io.lines()).lines; line = lines.get(code) ?? null }
            } catch (err) { out.gaps.push(`${code} prices: ${err.message}`) }
            const beta = code === 'M_SPY' ? 0 : ratioOf(code)
            if (!line || !market || !Number.isFinite(beta)) continue
            measured.push(...eventStudy(es, line, market, beta).map(x => ({ ...x, beta })))
        }
        out.measured = measured.length
        // 4. The backfill: read this week, no memory.
        const missing = read.filter(c => byCode.has(c) && !mem.has(c) && !add.some(x => x.entity === c))
        if (apply) {
            const at = new Date(), merged = new Map([...add.map(x => [x.id, { ...x, built_at: at }]), ...measured.map(x => [x.id, { ...x, built_at: at }])])
            for (const x of merged.values()) await coll.updateOne({ id: x.id, entity: x.entity }, { $set: x }, { upsert: true })
            if (missing.length) {
                const { lines: ls } = await _io.lines().catch(() => ({ lines: new Map() }))
                const mk = await _io.bars('SPY', ms(week) - (Math.max(YEARS, EARNINGS_YEARS) * 365 + 20) * DAY, ms(week) + DAY).catch(() => null)
                for (const c of missing) {
                    const r = await _io.build(byCode.get(c), { today: week, events: true, apply: true, line: ls.get(c) ?? null, market: mk, beta: ratioOf(c) })
                    out.backfilled++; out.cost_usd += r.cost_usd ?? 0
                    if (r.gaps?.length) out.gaps.push(...r.gaps.map(g => `${c}: ${g}`))
                    // Nothing found: a marker, so it is built once and not again every week (it moves nothing).
                    if (!r.events?.length) await coll.updateOne({ id: `none_${c}`, entity: c }, { $set: emptyMarker(c, week) }, { upsert: true })
                }
            }
        } else out.backfilled = missing.length
        logger.info(LOG, 'the memory kept up', { week, appended: out.appended, reports: out.reports, measured: out.measured, backfilled: out.backfilled, cost_usd: out.cost_usd.toFixed(2) })
    } catch (err) {
        out.gaps.push(err.message)
        logger.warn(LOG, 'the memory was not kept up (the run goes on)', err.message)
    }
    return out
}

