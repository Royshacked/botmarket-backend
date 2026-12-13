// THE FORECAST VIEW ON THE NEW NETWORK (docs/design/network-ui.md; part 9 of network-architecture.md §13). What every user
// reads, built from the network's records — never its machinery (no question ids, no influences, no runs):
//
//   networkView()      the heat map's rows: the sectors, industries and themes, each with its timeline read at a few
//                      months (READ_MONTHS) and the reading the map colours by (VIEW_MONTH — the company gate's months)
//   entityPage(code)   one entity: its NOW, its timeline read month by month, what is decided when (its open questions,
//                      each with its date — set or assessed — and its answers' odds), the questions that move it most,
//                      and the companies under it with their calls and whether the house trades them
//   houseList()        THE ONE LIST (Roy, 2026-12-13: no Swing / Long term — no near / far any more): every live trade
//                      with a horizon the setup gate takes (BUY for now), each row its horizon's end and length — only
//                      on companies the network read in its latest week (readSymbols)
//
// No near / far: one dated timeline per entity, read at any date (§10). Pure where it can be; the reads are in `_io`.

import { read } from './store.js'
import { KINDS } from './kinds.js'
import { latestOdds } from './outlook.js'
import { policy } from './policy.js'
import { logger } from '../logger.service.js'

const LOG = '[network.view]'
/** The months a row is read at on the map and in the list (the timeline is month by month; these are its marks). */
export const READ_MONTHS = Object.freeze([1, 3, 6, 12, 24])
/** The longest horizon the list's diagonal is drawn against (a horizon this long or longer fills it). */
export const FULL_HORIZON_MONTHS = 24
/** The questions shown as moving an entity most (its score's events). */
export const MOVERS_SHOWN = 6

const _io = {
    read: (...a) => read(...a),
    trades: async () => (await import('../prometheus/store.js')).liveTrades(),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null)

/**
 * The companies the network READ in its latest week (a State that week — the gate opened them, or a user picked them) →
 * Set of symbols. The list and For Today show only trades on these (Roy, 2026-12-13, option A: a trade made on the old
 * network, on a company the gate keeps closed, stays stored and comes back when the gate opens it). Never throws.
 */
export async function readSymbols() {
    try {
        const states = await _io.read('state', {}, { projection: { entity: 1, week: 1 } })
        const week = states.map(s => s.week).sort().at(-1)
        return new Set(states.filter(s => s.week === week && /^C_/.test(s.entity)).map(s => s.entity.slice(2)))
    } catch (err) {
        logger.warn(LOG, 'the read companies were not read', err.message)
        return new Set()
    }
}

/** A month of the timeline as the view shows it → `{ by, p_win, p_lose, call }` (`call`: `{ side, size }` or null). The
 *  sizes are cumulative (score.js: risen by AT LEAST small, medium, large) — its chance up at all is the first. Pure. */
export function monthView(m) {
    if (!m) return null
    return { by: m.by, p_win: r3(m.win?.[0] ?? null), p_lose: r3(m.lose?.[0] ?? null), call: m.call ? { side: m.call.side, size: m.call.size } : null }
}

/** The readings at `months` (1-based: month 1 is the first) → `[{ month, ...monthView }]`, the ones the timeline has. Pure. */
export function readingsAt(scored, months = READ_MONTHS) {
    const all = scored?.months ?? []
    return months.filter(m => all[m - 1]).map(m => ({ month: m, ...monthView(all[m - 1]) }))
}

/** The map's colour for a row: win − lose at `month` (and its call). Null when the timeline is not that long. Pure. */
export function heatAt(scored, month) {
    const m = monthView(scored?.months?.[month - 1])
    return m ? { by: m.by, heat: r3(m.p_win - m.p_lose), p_win: m.p_win, p_lose: m.p_lose, call: m.call } : null
}

/** The latest week each entity was scored → Map(code → State). Pure. */
export function latestStates(states) {
    const out = new Map()
    for (const s of states) if (s.scored && (!out.has(s.entity) || out.get(s.entity).week < s.week)) out.set(s.entity, s)
    return out
}

/** The NOW in words → `[{ text, as_of }]` (what is happening, newest first). Pure. */
export function nowLines(now) {
    return [...(now?.happening ?? [])].sort((a, b) => String(b.as_of ?? '').localeCompare(String(a.as_of ?? ''))).map(h => ({ text: h.text, as_of: h.as_of ?? null }))
}

/** An open question as users see it → `{ text, date, dated: 'set' | 'assessed', answers: [{ label, p, moves, size }] }`. Pure. */
export function questionView(q, odds) {
    const p = odds?.p ?? {}
    return {
        text: q.text, date: q.by ?? null, dated: q.date === 'set' ? 'set' : 'assessed',
        answers: (q.answers ?? []).map(a => ({ label: a.label, p: r3(p[a.key] ?? null), moves: a.moves, size: a.size })),
    }
}

/**
 * The map's rows → `{ week, month, months, sectors, industries, themes }`; each row `{ code, name, sector?, heat, readings }`
 * (`heat` at `month`, default the company gate's months). `{ week: null }` before the first scored week. Never throws.
 */
export async function networkView({ month = policy().companies.months } = {}) {
    try {
        // The scores alone, two years of each timeline (the map reads no NOW and no later month).
        const [entities, states] = await Promise.all([_io.read('entity', { active_until: null }),
            _io.read('state', {}, { projection: { entity: 1, week: 1, 'scored.months': { $slice: FULL_HORIZON_MONTHS } } })])
        const last = latestStates(states)
        const week = [...last.values()].map(s => s.week).sort().at(-1) ?? null
        if (!week) return { week: null }
        const row = (e) => {
            const s = last.get(e.code)
            return { code: e.code, name: e.name, kind: e.kind, sector: e.kind === 'industry' ? (e.parents.find(p => p.startsWith('S_')) ?? null) : null,
                heat: heatAt(s?.scored, month), readings: readingsAt(s?.scored), week: s?.week ?? null }
        }
        const of = (kind) => entities.filter(e => e.kind === kind && KINDS[kind]?.calls !== false).map(row)
        return { week, month, months: READ_MONTHS, sectors: of('sector'), industries: of('industry'), themes: of('theme') }
    } catch (err) {
        logger.warn(LOG, 'the view was not read', err.message)
        return { week: null, error: 'not read' }
    }
}

/**
 * One entity's page → `{ code, name, kind, week, now, timeline, decided, movers, companies, parents }`, or null (not in the
 * network). `timeline`: every month up to its last question's (each monthView). `decided`: its open questions by date.
 * `movers`: the questions that move its score most (theirs or above it), with which way. `companies`: under an industry
 * or theme, each with its call at the map's month and whether the house trades it. Never throws.
 */
export async function entityPage(code, { month = policy().companies.months, entities = null } = {}) {
    try {
        // `entities`: the live entities already read (a caller reading several pages reads them once).
        entities ??= await _io.read('entity', { active_until: null })
        const byCode = new Map(entities.map(e => [e.code, e]))
        const e = byCode.get(code)
        if (!e) return null
        // Its own States in full; its companies' scores only (their call at the map's month).
        const [own, below, open] = await Promise.all([_io.read('state', { entity: code }),
            _io.read('state', { entity: { $in: e.under } }, { projection: { entity: 1, week: 1, 'scored.months': { $slice: FULL_HORIZON_MONTHS } } }),
            _io.read('question', { status: 'open', entity: code })])
        const states = [...own, ...below]
        const last = latestStates(states), s = last.get(code)
        const week = s?.week ?? null
        const mine = open
        // The questions moving it most: its own or above it (its score's events).
        const moverIds = (s?.scored?.events ?? []).slice(0, MOVERS_SHOWN).map(x => x.event).filter(id => !mine.some(q => q.id === id))
        const above = moverIds.length ? await _io.read('question', { id: { $in: moverIds } }) : []
        const odds = latestOdds(await _io.read('odds', { question: { $in: mine.map(q => q.id) } }), week ?? '9999')
        const lastDate = mine.map(q => q.by).filter(Boolean).sort().at(-1) ?? null
        const months = s?.scored?.months ?? []
        const upTo = lastDate ? Math.max(1, months.findIndex(m => m.by >= lastDate) + 1 || months.length) : Math.min(months.length, FULL_HORIZON_MONTHS)
        const qById = new Map([...mine, ...above].map(q => [q.id, q]))
        const traded = new Set((await Promise.resolve(_io.trades()).catch(() => [])).map(t => String(t.symbol).toUpperCase()))
        return {
            code, name: e.name, kind: e.kind, week, parents: e.parents.map(p => ({ code: p, name: byCode.get(p)?.name ?? p })),
            now: nowLines(s?.now),
            timeline: months.slice(0, upTo).map(monthView),
            // Every month scored, not cut at its last question: a reading at a fixed month (6, 24) reads these (code review 2026-12-13).
            readings: months.map(monthView),
            decided: mine.filter(q => q.by).sort((a, b) => a.by.localeCompare(b.by)).map(q => questionView(q, odds.get(q.id))),
            movers: (s?.scored?.events ?? []).slice(0, MOVERS_SHOWN).map(x => {
                const q = qById.get(x.event)
                return q ? { text: q.text, date: q.by ?? null, dated: q.date === 'set' ? 'set' : 'assessed', helps: x.v >= 0, from: q.entity === code ? null : (byCode.get(q.entity)?.name ?? q.entity) } : null
            }).filter(Boolean),
            companies: e.under.map(c => byCode.get(c)).filter(c => c?.kind === 'company').map(c => ({
                symbol: c.facts?.symbol ?? c.code.replace(/^C_/, ''), name: c.name, heat: heatAt(last.get(c.code)?.scored, month), traded: traded.has(String(c.facts?.symbol ?? '').toUpperCase()),
            })).sort((a, b) => Number(b.traded) - Number(a.traded) || (b.heat?.heat ?? -9) - (a.heat?.heat ?? -9)),
        }
    } catch (err) {
        logger.warn(LOG, 'the entity was not read', { code, error: err.message })
        return null
    }
}

/** Whole months from `today` to `end` (a date), at least 0. Pure. */
export function monthsTo(end, today = new Date().toISOString().slice(0, 10)) {
    if (!end) return null
    const a = new Date(`${today}T00:00:00Z`), b = new Date(`${end}T00:00:00Z`)
    return Math.max(0, Math.round(((b - a) / 86_400_000) / 30.44 * 10) / 10)
}

/**
 * THE ONE LIST → `[{ symbol, verdict, ends_on, months, fill, pt, implied_pct, odds, made_at }]`: each live trade's horizons
 * the setup gate takes (policy().setups — BUY for now), one row each, the nearest end first. `fill` the diagonal's share:
 * the horizon's length over FULL_HORIZON_MONTHS (capped at 1). `today` for the tests. Never throws (a failed read: []).
 */
export async function houseList({ today = new Date().toISOString().slice(0, 10) } = {}) {
    try {
        const verdicts = policy().setups.verdicts
        const { tradeOdds } = await import('../prometheus/view.js')
        const rows = [], read = await readSymbols()
        for (const t of await _io.trades()) {
            if (!read.has(String(t.symbol).toUpperCase())) continue
            for (const h of t.horizons ?? []) {
                if (!verdicts.includes(h.verdict) || (h.ends_on && h.ends_on <= today)) continue
                const months = monthsTo(h.ends_on, today)
                rows.push({ symbol: t.symbol, verdict: h.verdict, ends_on: h.ends_on ?? null, months, fill: months == null ? null : r3(Math.min(1, months / FULL_HORIZON_MONTHS)),
                    pt: h.pt ?? null, implied_pct: h.implied_pct ?? null, odds: tradeOdds(h), made_at: t.modeled_at ?? t.made_at ?? null })
            }
        }
        return rows.sort((a, b) => String(a.ends_on ?? '9').localeCompare(String(b.ends_on ?? '9')) || (b.odds ?? 0) - (a.odds ?? 0))
    } catch (err) {
        logger.warn(LOG, 'the list was not read', err.message)
        return []
    }
}
