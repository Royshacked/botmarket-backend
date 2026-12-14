// THE MOVE OF THE LAYER ABOVE (docs/design/network-architecture.md §7a): how much an entity moves when an entity above it moves
// (`ratio`: 1.4 = it moved 1.4% on a day the other moved 1%) and how much of its daily moves that explains (`fit`, 0 to 1), from
// daily closes. ONE service for every pair: each entity with each of its parents, and with the indices (facts about it, never
// influences). The state (§4) holds them as facts; the pass (§10) carries a parent's simulated move through them.
//
// The same for every kind: an entity's line is its price source (kinds.js) — its own price, or the equal-weight move of its
// members. An entity measured against a group it is in is measured against the OTHERS (no echo). A new kind is its price source.
//
// Daily closes: tested 2026-12-11 on 2,348 companies (the ratio of the first 7 months against the next 7), daily beat 2-day and
// weekly returns, and beat taking 1.0 for everyone. The old network's situation/moves.js measures with this file's moveRatio.

import { situationDb } from '../house/sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { dailyRows } from '../houseScan.candidates.js'
import { logger } from '../logger.service.js'
import { KINDS, kindOf } from './kinds.js'
import { groupLine, groupOf, ols } from './regression.js'
import { MIN_CAP, MIN_DOLLAR_VOLUME, isCommon, dollarVolume } from './universe.js'
import { read } from './store.js'

const LOG = '[network.moves]'
export const MOVES = 'network_moves'
/**
 * How far a ratio usually sits from 1 (the test: 0.3 between companies, 0.2 between industries). A measurement less sure than
 * this is pulled toward 1: a company listed three weeks ago reads near 1 until its own prices say otherwise.
 */
export const USUAL_SPREAD = 0.3
/** How far back the lines are read for a symbol the engine keeps no prices of (a fund). */
export const FUND_DAYS = 800

const _deps = {
    db: () => situationDb(), engineDb: () => getEngineDb(), now: () => new Date(), read: (...a) => read(...a),
    bars: async (symbol, fromMs, toMs) => {
        const { getTickerAggregates } = await import('../../providers/candles.provider.js')
        const bars = await getTickerAggregates(symbol, { timeSpan: 'day', multiplier: 1, from: fromMs, to: toMs })
        // Stamped in SECONDS (FMP), milliseconds elsewhere: both read.
        return (bars ?? []).map(b => ({ date: new Date(b.timestamp < 1e12 ? b.timestamp * 1000 : b.timestamp).toISOString().slice(0, 10), close: b.close }))
    },
}
export function _setDeps(d) { Object.assign(_deps, d) }

const r3 = (x) => Math.round(x * 1000) / 1000

/**
 * How `line` moves with `other` (both `{ dates, levels }`), on the days both have → `{ ratio, fit, days }`; with too few days to
 * measure, `{ ratio: 1, fit: null, days }`. Pure.
 */
export function moveRatio(line, other) {
    const at = new Map(other.dates.map((d, i) => [d, other.levels[i]]))
    const x = [], y = []
    let prev = null
    for (let i = 0; i < line.dates.length; i++) {
        const own = line.levels[i], its = at.get(line.dates[i])
        if (!(own > 0 && its > 0)) continue
        if (prev) { y.push(own / prev.own - 1); x.push(its / prev.its - 1) }
        prev = { own, its }
    }
    const m = ols(x, y)
    if (!m) return { ratio: 1, fit: null, days: x.length }
    const sure = USUAL_SPREAD ** 2 / (USUAL_SPREAD ** 2 + m.se ** 2)
    return { ratio: r3(1 + sure * (m.slope - 1)), fit: r3(m.r2), days: x.length }
}

/** What an entity is measured against: its parents, then every index. Pure. */
export const measuredWith = (entity, byCode) => [...entity.parents, ...[...byCode.values()].filter(o => kindOf(o.code) === 'index' && o.code !== entity.code).map(o => o.code)]

/**
 * Every entity's line → `{ lines: Map(code → line), groups: Map(code → { group, members }) }`. `prices`: Map(symbol → { dates,
 * levels }); `members`: Map(code → symbols that count). An entity with no price source, or none read, has no line. Pure.
 */
export function linesOf(entities, prices, members) {
    const lines = new Map(), groups = new Map()
    for (const e of entities) {
        const price = e.sources.price
        if (price?.symbol && prices.has(price.symbol)) lines.set(e.code, prices.get(price.symbol))
        if (price?.group) {
            const own = (members.get(e.code) ?? []).filter(s => prices.has(s))
            if (!own.length) continue
            const group = groupOf(new Map(own.map(s => [s, prices.get(s)])))
            groups.set(e.code, { group, members: new Set(own) })
            lines.set(e.code, groupLine(group))
        }
    }
    return { lines, groups }
}

/**
 * Every entity's moves → `[{ _id: code, moves: [{ with, ratio, fit, days }] }]`: each with what it is measured against that has a
 * line; against a group it is in, the group without it. Pure.
 */
export function movesOf(entities, byCode, { lines, groups }) {
    const out = []
    for (const e of entities) {
        const line = lines.get(e.code)
        if (!line) continue
        const symbol = e.sources.price?.symbol, moves = []
        for (const other of measuredWith(e, byCode)) {
            const g = groups.get(other), with_ = g && symbol && g.members.has(symbol) ? (g.members.size > 1 ? groupLine(g.group, symbol) : null) : lines.get(other)
            if (with_) moves.push({ with: other, ...moveRatio(line, with_) })
        }
        if (moves.length) out.push({ _id: e.code, moves })
    }
    return out
}

/** The companies that count → `[{ symbol, gics }]` (a common share, a cap of at least MIN_CAP; liquidity is read from prices). */
async function readCompanies(edb) {
    const rows = await edb.collection('gics_companies').find({ stale: { $ne: true }, duplicate_of: null }, { projection: { _id: 0, symbol: 1, name: 1, market_cap: 1, sub_code: 1 } }).toArray()
    return rows.filter(c => (c.market_cap ?? 0) >= MIN_CAP && isCommon(c)).map(c => ({ symbol: c.symbol, gics: c.sub_code }))
}

/** Daily closes for the symbols → Map(symbol → { dates, levels, volume? }): the engine's, else the candle router's (a fund). */
async function readPrices(edb, symbols, today) {
    const docs = await edb.collection('daily_prices_recent').find({ _id: { $in: symbols } }, { projection: { format: 1, dates: 1, close: 1, volume: 1 } }).toArray()
    const prices = new Map(docs.map(d => { const r = dailyRows(d); return [d._id, { dates: r.dates, levels: r.close, close: r.close, volume: r.volume }] }))
    const gaps = []
    for (const s of symbols.filter(x => !prices.has(x))) {
        try {
            const bars = (await _deps.bars(s, Date.parse(`${today}T00:00:00Z`) - FUND_DAYS * 864e5, Date.parse(`${today}T00:00:00Z`))).filter(b => b.close > 0).sort((a, b) => a.date.localeCompare(b.date))
            if (bars.length > 1) prices.set(s, { dates: bars.map(b => b.date), levels: bars.map(b => b.close) }); else gaps.push(`${s}: no bars`)
        } catch (err) { gaps.push(`${s}: ${err.message}`) }
    }
    return { prices, gaps }
}

/**
 * Every active entity's price line as of today → `{ entities, byCode, lines, groups, gaps, today }` (linesOf over the engine's
 * closes): ONE reading for the moves and for grading the calls (grade.js). Throws when the engine cannot be read.
 */
export async function readLines() {
    const entities = await _deps.read('entity', { active_until: null }), byCode = new Map(entities.map(e => [e.code, e]))
    const edb = await _deps.engineDb(), companies = await readCompanies(edb), today = _deps.now().toISOString().slice(0, 10)
    const memberOf = new Map(entities.filter(e => KINDS[e.kind].members).map(e => [e.code, KINDS[e.kind].members(e, { companies, byCode })]))
    const symbols = [...new Set([...entities.map(e => e.sources.price?.symbol).filter(Boolean), ...[...memberOf.values()].flat()])]
    const { prices, gaps } = await readPrices(edb, symbols, today)
    // Only a company that trades enough counts in a group's move.
    const liquid = (s) => !prices.get(s)?.volume || (dollarVolume(prices.get(s), today) ?? 0) >= MIN_DOLLAR_VOLUME
    const members = new Map([...memberOf].map(([c, ss]) => [c, ss.filter(liquid)]))
    return { entities, byCode, ...linesOf(entities, prices, members), gaps, today }
}

/**
 * Measure every active entity against what it moves with, and keep them, one row an entity → `{ ok, rows, gaps }`, or `{ ok:
 * false, reason }` (nothing is saved; the last measurement stands). `save: false` measures only. Never throws.
 */
export async function measureMoves({ save = true } = {}) {
    try {
        const { entities, byCode, lines, groups, gaps, today } = await readLines()
        const rows = movesOf(entities, byCode, { lines, groups }).map(r => ({ ...r, on: today }))
        if (save && rows.length) await (await _deps.db()).collection(MOVES).bulkWrite(rows.map(r => ({ replaceOne: { filter: { _id: r._id }, replacement: r, upsert: true } })), { ordered: false })
        logger.info(LOG, 'the moves measured', { entities: rows.length, gaps: gaps.length, saved: save })
        return { ok: true, rows, gaps }
    } catch (err) {
        logger.warn(LOG, 'the moves were not measured: the last ones stand', { error: err.message })
        return { ok: false, reason: err.message }
    }
}

/** Every entity's measured moves → `Map(code → { moves, on })`. */
export async function readMoves() {
    const rows = await (await _deps.db()).collection(MOVES).find({}).toArray()
    return new Map(rows.map(r => [r._id, { moves: r.moves ?? [], on: r.on ?? null }]))
}

/**
 * An entity's moves as its state holds them → `[{ with, ratio, fit, days, on }]`: with its parents and the indices. AN INDEX's
 * are its sector weights (Roy, 2026-12-14: its move is its sectors', weighted), not a measurement. Pure.
 */
export function parentMovesOf(entity, moves) {
    if (entity.kind === 'index') return Object.entries(entity.facts?.weights ?? {}).map(([w, ratio]) => ({ with: w, ratio, fit: null, days: 0, on: null, weight: true }))
    const row = moves.get(entity.code)
    if (!row) return []
    return row.moves.filter(m => entity.parents.includes(m.with) || kindOf(m.with) === 'index')
        .map(m => ({ with: m.with, ratio: m.ratio, fit: m.fit ?? null, days: m.days ?? 0, on: row.on }))
}

/** A move in a plain line: "It moves about 1.40% for each 1% Energy moves; that explains 41% of its daily moves." Pure. */
export function moveLine(m, name = m.with) {
    if (m.weight) return `${name} is ${Math.round(m.ratio * 1000) / 10}% of it (its fund's sector weight).`
    const told = `It moves about ${m.ratio.toFixed(2)}% for each 1% ${name} moves`
    return m.fit === null ? `${told} (too few days to tell; ${m.days} days).` : `${told}; that explains ${Math.round(m.fit * 100)}% of its daily moves (${m.days} days).`
}
