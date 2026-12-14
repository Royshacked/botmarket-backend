// THE HOUSE'S READ ON THE NEW NETWORK (Roy, 2026-12-14: "switch off the old network — it creates confusion"): what the
// Forecast view's "The view" and "Covered" tabs showed from the old network (its weekly note, its book), now from the new one.
//   houseRead() — The view: the economy's and the world's stories, this week's calls (near / far, up / down) and warnings.
//   houseBook() — Covered: every live trade's horizons on a name the network reads, swing and long term, any verdict.

import { read } from './store.js'
import { networkView, houseList } from './view.js'
import { warningsOf } from './warnings.js'
import { logger } from '../logger.service.js'

const LOG = '[network:houseRead]'
const _io = {
    read: (...a) => read(...a),
    view: (o) => networkView(o),
    list: (o) => houseList(o),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

const SIDES = { up: 'win', down: 'lose' }

/** Rows of the map's view (both windows read the same rows) → `{ near: { up, down }, far: { up, down } }`, each a list of
 *  `{ code, name, kind, symbol?, p }`, the strongest first. `p` the called side's chance at the called size. Pure. */
export function callsOf(rows) {
    const out = { near: { up: [], down: [] }, far: { up: [], down: [] } }
    for (const r of rows ?? []) {
        for (const w of ['near', 'far']) {
            const c = r?.[w]?.call
            if (!c || !out[w][c.side]) continue
            out[w][c.side].push({ code: r.code, name: r.name, kind: r.kind, ...(r.symbol ? { symbol: r.symbol } : {}), size: c.size ?? null, p: r[w][`p_${SIDES[c.side]}`] ?? null })
        }
    }
    for (const w of ['near', 'far']) for (const s of ['up', 'down']) out[w][s].sort((a, b) => (b.p ?? 0) - (a.p ?? 0))
    return out
}

/**
 * THE VIEW → `{ week, house, calls, warnings }`, or `{ week: null }` before a first week. `warnings`: every entity's
 * (warnings.js), `[{ code, name, kind, kind_of_warning, window, p, rise }]`, crisis first, the largest first. Never throws.
 */
export async function houseRead() {
    try {
        const v = await _io.view({ window: 'near' })
        if (!v?.week) return { week: null }
        const rows = [...(v.indices ?? []), ...(v.sectors ?? []), ...(v.industries ?? []), ...(v.themes ?? [])]
        const [entities, states] = await Promise.all([_io.read('entity', { active_until: null }, { projection: { code: 1, name: 1, kind: 1 } }),
            _io.read('state', {}, { projection: { entity: 1, week: 1, 'scored.near': 1, 'scored.far': 1, 'scored.final': 1, 'scored.events': 1 } })])
        const byEntity = new Map()
        for (const s of states) if (s.scored) { if (!byEntity.has(s.entity)) byEntity.set(s.entity, []); byEntity.get(s.entity).push(s) }
        const warnings = []
        for (const e of entities) {
            const ss = (byEntity.get(e.code) ?? []).sort((a, b) => b.week.localeCompare(a.week))
            if (!ss.length || ss[0].week !== v.week) continue
            for (const w of warningsOf(ss[0].scored, ss[1]?.scored?.final ? ss[1].scored : null)) {
                warnings.push({ code: e.code, name: e.name, kind: e.kind, warning: w.kind, window: w.window, p: w.p, rise: w.rise })
            }
        }
        warnings.sort((a, b) => (a.warning === 'crisis' ? -1 : 1) - (b.warning === 'crisis' ? -1 : 1) || b.p - a.p)
        return { week: v.week, house: v.house ?? [], calls: callsOf(rows), warnings }
    } catch (err) {
        logger.warn(LOG, 'the house read was not read', err.message)
        return { week: null }
    }
}

/**
 * COVERED → `{ swing: [row], long_term: [row] }`, the shape the old book had (the client's coveredRows): one row a horizon of
 * each live trade on a name the network reads, any verdict — `{ symbol, name, rating, odds, target, upside_pct, target_date }`.
 * Never throws (a failed read: both empty).
 */
export async function houseBook() {
    try {
        const [rows, entities] = await Promise.all([_io.list({ verdicts: ['buy', 'sell', 'hold'] }),
            _io.read('entity', { active_until: null }, { projection: { code: 1, name: 1, facts: 1 } }).catch(() => [])])
        const names = new Map()
        for (const e of entities ?? []) {
            const sym = e?.facts?.symbol ?? (/^C_/.test(e?.code ?? '') ? e.code.slice(2) : null)
            if (sym) names.set(String(sym).toUpperCase(), e.name)
        }
        const book = { swing: [], long_term: [] }
        for (const r of rows) {
            for (const h of r.horizons ?? [r]) {
                book[r.term]?.push({ symbol: r.symbol, name: names.get(String(r.symbol).toUpperCase()) ?? null, rating: h.verdict, odds: h.odds ?? null,
                    target: h.pt ?? null, upside_pct: h.implied_pct ?? null, target_date: h.ends_on ?? null })
            }
        }
        return book
    } catch (err) {
        logger.warn(LOG, 'the book was not read', err.message)
        return { swing: [], long_term: [] }
    }
}
