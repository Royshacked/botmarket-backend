// HEATING UP · COOLING DOWN — THE GATHERER (docs/design/heating-cooling.md §4): one block per contract — its context now,
// its odds now and its odds over its last READS reads, with what changed between them. The DATA only: whether the
// house's case is heating, cooling or neither is the judge's (run.js). Two levels, judged apart: the GROUPS (sectors,
// industries, themes — read per network run) and the COMPANIES (the house's trade, with its setup riding in its block).

import { situationDb } from '../situation/sourceDb.js'
import { COLLECTIONS, listRuns, readRunKept } from '../situation/store.js'
import { windowView, pathsOf, flagLines } from '../situation/forecast.js'
import { readNetworkFlags } from '../situation/flags.js'
import { MARKET_LEVEL, SECTOR_LEVEL } from '../situation/market.js'
import { THEME_LEVEL } from '../situation/themes.js'
import { liveTrades, tradeHistory } from '../prometheus/store.js'
import { tradeOdds } from '../prometheus/view.js'
import { COLLECTION as SETUPS } from '../proteus/store.js'
import { logger } from '../logger.service.js'

const LOG = '[heat:gather]'

/** How far back a contract's odds are shown: since it went live, its last READS reads (Roy, 2026-12-08). */
export const READS = 8
/** The drivers a group block names, per window. */
export const DRIVERS = 2

const fin = (x) => Number.isFinite(x)
const r3 = (x) => (fin(x) ? Math.round(x * 1000) / 1000 : null)
const pc = (p) => (fin(p) ? `${Math.round(p * 100)}%` : '—')
const day = (iso) => String(iso ?? '').slice(0, 10)
const kindOf = (level) => (level === THEME_LEVEL ? 'theme' : level === SECTOR_LEVEL ? 'sector' : 'industry')
const nameOf = (r) => String(r.name ?? r.code).replace(/ \((theme|sector)\)$/, '')
const side = (w) => (w ? { p_win: w.p_win, p_lose: w.p_lose, call: w.call } : null)

// ─── the groups ───

/**
 * The group blocks from the last runs' rows (newest run last in `runs`) and the latest run's nodes and flags → one block
 * per sector / industry / theme scored in the latest run: `{ key, kind, name, near, far, path: [{ as_of, kind, near,
 * far }], drivers: { near, far }, flags }`. A group's path starts at the first of these runs it was scored in. Pure.
 */
export function groupBlocks({ runs, rowsByRun, latest, flags = null }) {
    const head = runs.at(-1)
    if (!head || !latest) return []
    const fl = flagLines(flags)
    const out = []
    for (const r of rowsByRun.get(head.run_id) ?? []) {
        if (r.level === MARKET_LEVEL) continue
        const path = runs.map(run => {
            const x = (rowsByRun.get(run.run_id) ?? []).find(y => String(y.code) === String(r.code))
            return x ? { as_of: run.as_of, kind: run.kind ?? null, near: side(windowView(x)), far: side(windowView(x.far)) } : null
        }).filter(Boolean)
        out.push({ key: String(r.code), kind: kindOf(r.level), name: nameOf(r), near: side(windowView(r)), far: side(windowView(r.far)), path,
            drivers: { near: pathsOf(r.paths, latest.nodes, r.code).slice(0, DRIVERS), far: pathsOf(r.far?.paths, latest.nodes, r.code).slice(0, DRIVERS) },
            flags: fl.filter(f => String(f.code) === String(r.code) || String(f.code) === `${r.level}:${r.code}`).map(f => f.line).filter(Boolean) })
    }
    return out
}

const oddsWords = (w) => (w ? `win ${pc(w.p_win)} / lose ${pc(w.p_lose)}${w.call ? ` (called ${w.call.toUpperCase()})` : ''}` : 'not scored')
// Short: 161 groups on one page (2026-12-08: three whole drivers a window made it ~250k characters).
const driverLine = (d) => `  · "${String(d.question).replace(/\?$/, '').slice(0, 130)}" → ${d.label}: ${d.helps ? 'helps' : 'hurts'}${d.resolve_by ? ` (by ${d.resolve_by})` : ''}`

/** A group block in words for the judge. Pure. */
export function groupText(b) {
    const L = [`## ${b.key} — ${b.name} (${b.kind})`, `NOW: near ${oddsWords(b.near)} · far ${oddsWords(b.far)}`]
    L.push(`ITS ODDS, read by read (oldest first): ${b.path.map(p => `${p.as_of}${p.kind && p.kind !== 'weekly' ? ` ${p.kind}` : ''}: near ${pc(p.near?.p_win)}/${pc(p.near?.p_lose)}, far ${pc(p.far?.p_win)}/${pc(p.far?.p_lose)}`).join(' → ')}`)
    if (b.drivers.near.length) L.push('What drives it, near:', ...b.drivers.near.map(driverLine))
    if (b.drivers.far.length) L.push('What drives it, far:', ...b.drivers.far.map(driverLine))
    if (b.flags.length) L.push(`Flags: ${b.flags.join(' | ')}`)
    return L.join('\n')
}

const _groupDeps = {
    runs: () => listRuns({ limit: READS }),
    rows: async (ids) => (await situationDb()).collection(COLLECTIONS.industries).find({ run_id: { $in: ids } },
        { projection: { _id: 0, run_id: 1, code: 1, level: 1, name: 1, p_win: 1, p_lose: 1, held: 1, paths: 1, 'far.p_win': 1, 'far.p_lose': 1, 'far.held': 1, 'far.paths': 1 } }).toArray(),
    latest: (id) => readRunKept(id),
    flags: (id) => readNetworkFlags(id),
}

/** The groups → `{ run: { run_id, as_of } | null, blocks }`. A failed flags read leaves them out. */
export async function gatherGroups(deps = _groupDeps) {
    const runs = [...(await deps.runs())].reverse()   // oldest first
    const head = runs.at(-1)
    if (!head) return { run: null, blocks: [] }
    const [rows, latest, flags] = await Promise.all([deps.rows(runs.map(r => r.run_id)), deps.latest(head.run_id),
        Promise.resolve(deps.flags(head.run_id)).catch(err => { logger.warn(LOG, 'the flags not read', err.message); return null })])
    const rowsByRun = new Map()
    for (const r of rows) { if (!rowsByRun.has(r.run_id)) rowsByRun.set(r.run_id, []); rowsByRun.get(r.run_id).push(r) }
    return { run: { run_id: head.run_id, as_of: head.as_of }, blocks: groupBlocks({ runs, rowsByRun, latest, flags }) }
}

// ─── the companies ───

/** A trade's BUY / SELL horizons with their odds. Pure. */
const horizonsOf = (t) => (t?.horizons ?? []).filter(h => ['buy', 'sell'].includes(h.verdict))
    .map(h => ({ key: h.key, verdict: h.verdict, ends_on: h.ends_on ?? null, pt: h.pt ?? null, odds: tradeOdds(h), conviction: h.conviction ?? null }))

/** A setup doc's best plan per horizon: the chance it fills AND reaches its target first. Pure. */
export function setupOdds(doc) {
    return (doc?.horizons ?? []).filter(h => h.setup && h.scenarios?.length).map(h => {
        const best = Math.max(...h.scenarios.map(s => (fin(s.odds?.fill) && fin(s.odds?.target_first) ? s.odds.fill * s.odds.target_first : -1)))
        return { key: h.key, verdict: h.verdict ?? null, ends_on: h.ends_on ?? null, odds: best >= 0 ? r3(best) : null }
    })
}

/**
 * One company's block from its trades (newest first, the live one at [0]) and its setup docs (newest first) → `{ key,
 * kind: 'company', symbol, price, price_on, why, horizons, path, setup }`, or null with no BUY / SELL horizon on its live
 * trade (nothing to heat: a HOLD is not a case). Pure.
 */
export function companyBlock({ trades, setups = [] }) {
    const live = trades?.[0]
    const horizons = horizonsOf(live)
    if (!live || !horizons.length) return null
    // The live setup — on this trade, or on an earlier version of it not yet redrawn (said so).
    const head = setups.find(s => s.status === 'live') ?? null
    const lastClose = setups.find(s => fin(s.close))
    const path = [...trades].slice(0, READS).reverse().map(t => ({ on: day(t.made_at), why: t.trigger?.kind ?? null, detail: t.trigger?.detail ? String(t.trigger.detail).slice(0, 160) : null, horizons: horizonsOf(t) }))
    const setupPath = [...setups].slice(0, READS).reverse().map(s => ({ on: day(s.made_at), why: s.trigger?.kind ?? null, horizons: setupOdds(s) }))
    return {
        key: live.symbol, kind: 'company', symbol: live.symbol,
        price: lastClose?.close ?? live.input?.price ?? null, price_on: lastClose ? (lastClose.as_of ?? day(lastClose.made_at)) : day(live.made_at),
        why: live.why ?? null, decided_by: live.horizons?.find(h => h.decided_by)?.decided_by ?? null, breaks: live.horizons?.find(h => h.breaks)?.breaks ?? null,
        horizons, path,
        setup: head ? { why: (head.horizons ?? []).find(h => h.why)?.why ?? null, now: setupOdds(head), path: setupPath, on_this_trade: head.trade_id === live.id } : null,
    }
}

/** A company block in words for the judge. Pure. */
export function companyText(b) {
    const L = [`## ${b.symbol} — $${b.price} (${b.price_on})`]
    if (b.why) L.push(`The case: ${b.why}`)
    for (const h of b.horizons) L.push(`- ${h.key}: ${h.verdict.toUpperCase()} to ${h.ends_on} · target $${h.pt} · odds ${pc(h.odds)}${h.conviction ? ` · ${h.conviction} conviction` : ''}`)
    if (b.decided_by) L.push(`Decided by: ${b.decided_by}`)
    if (b.breaks) L.push(`Breaks if: ${b.breaks}`)
    L.push(`THE TRADE, version by version (oldest first): ${b.path.map(p => `${p.on}${p.why ? ` [${p.why}]` : ''}: ${p.horizons.map(h => `${h.key} ${h.verdict.toUpperCase()} ${pc(h.odds)}`).join(', ') || 'no BUY / SELL'}`).join(' → ')}`)
    const last = b.path.at(-1)
    if (last?.detail) L.push(`What woke the last version: ${last.detail}`)
    if (b.setup) {
        L.push(`THE SETUP${b.setup.on_this_trade ? '' : ' (drawn on an earlier version of the trade, not yet redrawn)'}: ${b.setup.why ?? ''}`)
        L.push(`  its best plan's chance to fill AND reach the target first, redraw by redraw: ${b.setup.path.map(p => `${p.on}${p.why ? ` [${p.why}]` : ''}: ${p.horizons.map(h => `${h.key} ${pc(h.odds)}`).join(', ') || '—'}`).join(' → ')}`)
    } else L.push('THE SETUP: none on this trade.')
    return L.join('\n')
}

const _companyDeps = {
    trades: () => liveTrades(),
    history: (s) => tradeHistory(s, { limit: READS }),
    setups: async (s) => (await situationDb()).collection(SETUPS).find({ symbol: s }, { projection: { _id: 0 } }).sort({ made_at: -1 }).limit(READS).toArray(),
}

/** The companies → `{ blocks, skipped }`. A name whose history cannot be read is skipped and said. */
export async function gatherCompanies(deps = _companyDeps) {
    const blocks = [], skipped = []
    for (const t of await deps.trades()) {
        try {
            const [trades, setups] = await Promise.all([deps.history(t.symbol), deps.setups(t.symbol)])
            const b = companyBlock({ trades: trades?.length ? trades : [t], setups })
            if (b) blocks.push(b)
        } catch (err) {
            skipped.push({ symbol: t.symbol, why: err.message })
            logger.warn(LOG, 'a name not gathered', { symbol: t.symbol, error: err.message })
        }
    }
    return { blocks, skipped }
}
