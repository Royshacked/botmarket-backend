// HOW MUCH ONE ENTITY MOVES WHEN ANOTHER MOVES (docs/design/network-architecture.md §4a; Roy, 2026-12-11: "the sector move
// goes into the state of industry, the industry move goes into the company state"). ONE service for every pair: a company
// with its industry and its themes, an industry or a theme with its sector, a sector with the S&P 500. Code only, no model.
// The move is ONE input of the state below it, beside that entity's own questions (an industry's and a theme's: groupState.js).
//
// The number, `ratio`: 1.4 = it moved 1.4% on a day the other moved 1%. `fit` (0 to 1): how much of its daily moves the
// other explains; the rest is its own. Measured on DAILY closes; tested 2026-12-11 on 2,348 companies (the ratio of the
// first 7 months against the next 7): daily beat 2-day and weekly returns, and beat taking 1.0 for everyone.
//
// A company is measured against the OTHERS in its industry or theme, never against itself (no echo, §4).
//
// TO PLUG A KIND IN: `movesWith` on its entry in entities.KINDS, and its line in MEASURED here. A new company, or a theme
// made live, needs nothing: it is measured on the next run.

import { situationDb } from './sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { KINDS, MARKET_LEVEL, SECTOR_LEVEL, THEME_LEVEL, COMPANY_LEVEL, companyCode, kindOfCode, sectorCode } from './entities.js'
import { groupLine, groupOf, ols } from './regression.js'
import { marketIndex, sectorIndex } from './market.js'
import { listThemes } from './themes.js'
import { readUniverse, dollarVolume, MIN_DOLLAR_VOLUME } from './companyLook.js'
import { dailyRows } from '../houseScan.candidates.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.moves]'
export const MOVES = 'situation_moves'
/**
 * How far a ratio usually sits from 1 (the test: 0.3 between companies, 0.2 between industries). A measurement less sure
 * than this is pulled toward 1: a company listed three weeks ago reads near 1 until its own prices say otherwise.
 */
export const USUAL_SPREAD = 0.3
/** A theme moves with a sector holding at least this share of its members. */
export const THEME_SECTOR_SHARE = 1 / 3

const _deps = {
    db: () => situationDb(), engineDb: () => getEngineDb(), now: () => new Date(),
    universe: (edb) => readUniverse(edb), themes: () => listThemes({ status: 'live' }),
    market: (from) => marketIndex(from), sectors: (from) => sectorIndex(from),
}
export function _setDeps(d) { Object.assign(_deps, d) }

const r3 = (x) => Math.round(x * 1000) / 1000

/**
 * How `line` moves with `other` (both `{ dates, levels }`), on the days both have → `{ ratio, fit, days }`; with too few
 * days to measure, `{ ratio: 1, fit: null, days }`. Pure.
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

/** An industry or a theme as the companies in it → its entity fields: the group a member is measured without. Pure. */
const groupFrom = (symbols, lines) => groupOf(new Map(symbols.filter(s => lines.has(s)).map(s => [s, lines.get(s)])))

/** The ETFs of a kind; one that could not be read stops the run (the last good measurement stands). */
async function etfs(read, ctx) {
    const { lines, gaps } = await read(ctx.from)
    if (gaps.length) throw new Error(gaps.join('; '))
    return lines.map(l => ({ code: kindCode(l._id), line: l }))
}
const kindCode = (id) => String(id).split(':')[1]

const baskets = (level) => (ctx) => ctx.index.filter(d => String(d._id).startsWith(`${level}:`)).map(d => {
    const code = kindCode(d._id)
    return { code, line: d, group: groupFrom(ctx.companies.filter(c => c.basket === d._id && c.liquid).map(c => c.symbol), ctx.lines) }
})

/** kind → its entities `[{ code, line: { dates, levels }, group?, …what its movesWith reads }]`. `group`: the companies in it. */
export const MEASURED = Object.freeze({
    [MARKET_LEVEL]: (ctx) => etfs(_deps.market, ctx),
    [SECTOR_LEVEL]: (ctx) => etfs(_deps.sectors, ctx),
    industry_group: baskets('industry_group'),
    industry: baskets('industry'),
    sub_industry: baskets('sub_industry'),
    [THEME_LEVEL]: (ctx) => ctx.themes.map(t => {
        const group = groupFrom(t.members, ctx.lines), held = t.members.map(s => ctx.sectorOf.get(s)).filter(Boolean)
        const sectors = [...new Set(held)].filter(s => held.filter(h => h === s).length >= held.length * THEME_SECTOR_SHARE).map(sectorCode)
        return { code: t.code, line: groupLine(group), group, sectors }
    }),
    [COMPANY_LEVEL]: (ctx) => ctx.companies.filter(c => ctx.lines.has(c.symbol)).map(c => ({
        code: companyCode(c.symbol), symbol: c.symbol, name: c.name, cap: c.cap, line: ctx.lines.get(c.symbol),
        basket: kindCode(c.basket), themes: ctx.themes.filter(t => t.members.includes(c.symbol)).map(t => t.code),
    })),
})

/** Every entity with its price line → `Map(code → entity)`. Throws when a source could not be read. */
export async function readEntities() {
    const ctx = await readAll(), entities = new Map()
    for (const [kind, list] of Object.entries(MEASURED)) {
        const es = await list(ctx)
        if (!es.length && kind !== THEME_LEVEL) throw new Error(`no ${kind} has a price line`)
        for (const e of es) entities.set(e.code, e)
    }
    return entities
}

/**
 * Every entity's moves → `[{ _id: code, kind, moves: [{ with, ratio, fit, days }] }]`. `entities`: `Map(code → entity)`. An
 * entity it should move with that has no line is left out. `only`: a Set of the codes wanted. Pure.
 */
export function movesOf(entities, only = null) {
    const out = []
    for (const [code, e] of entities) {
        if (only && !only.has(code)) continue
        const kind = kindOfCode(code), moves = []
        for (const other of KINDS[kind].movesWith?.(e) ?? []) {
            const o = entities.get(other)
            if (o) moves.push({ with: other, ...moveRatio(e.line, e.symbol && o.group ? groupLine(o.group, e.symbol) : o.line) })
        }
        if (moves.length) out.push({ _id: code, kind, moves })
    }
    return out
}

/** What every kind is measured from: the companies and their daily closes, the industry lines, the live themes. */
async function readAll() {
    const edb = await _deps.engineDb()
    const [universe, index, live] = await Promise.all([
        _deps.universe(edb), edb.collection('industry_index').find({}, { projection: { dates: 1, levels: 1 } }).toArray(), _deps.themes(),
    ])
    const themes = live.map(t => ({ code: t.code, members: t.members.map(m => m.symbol) }))
    const symbols = [...new Set([...universe.map(c => c.symbol), ...themes.flatMap(t => t.members)])]
    const [prices, gics] = await Promise.all([
        edb.collection('daily_prices_recent').find({ _id: { $in: symbols } }, { projection: { format: 1, dates: 1, close: 1, volume: 1 } }).toArray(),
        edb.collection('gics_companies').find({ symbol: { $in: themes.flatMap(t => t.members) } }, { projection: { _id: 0, symbol: 1, sector_code: 1 } }).toArray(),
    ])
    const rows = new Map(prices.map(d => [d._id, dailyRows(d)]))
    const today = _deps.now().toISOString().slice(0, 10)
    return {
        index, themes, from: index.map(d => d.dates[0]).sort()[0],
        lines: new Map([...rows].map(([s, r]) => [s, { dates: r.dates, levels: r.close }])),
        // Only a company that trades enough counts in its industry's move; every company is measured against it.
        companies: universe.map(c => ({ ...c, liquid: dollarVolume(rows.get(c.symbol), today) >= MIN_DOLLAR_VOLUME })),
        sectorOf: new Map(gics.map(g => [g.symbol, g.sector_code])),
    }
}

/**
 * Measure every pair and keep them, one document an entity → `{ ok, rows, saved }`, or `{ ok: false, reason }` (a source
 * could not be read: nothing is saved, the last good measurement stands). `save: false` measures only. Never throws.
 */
export async function measureMoves({ save = true } = {}) {
    try {
        const entities = await readEntities()
        const on = _deps.now().toISOString().slice(0, 10), rows = movesOf(entities).map(r => ({ ...r, on }))
        if (save) await (await _deps.db()).collection(MOVES).bulkWrite(rows.map(r => ({ replaceOne: { filter: { _id: r._id }, replacement: r, upsert: true } })), { ordered: false })
        logger.info(LOG, 'the moves measured', { entities: rows.length, saved: save })
        return { ok: true, rows, saved: save }
    } catch (err) {
        logger.warn(LOG, 'the moves were not measured: the last ones stand', { error: err.message })
        return { ok: false, reason: err.message }
    }
}
