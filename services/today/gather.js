// TODAY — THE GATHERER (docs/design/today-list.md §3): every covered company's chain, top down, in one compact block —
// the network's call it rides on, its trade (verdict, target, THE ODDS), its live setup (each plan's way in, distance,
// odds, worth, state) and its days ahead — with what changed since yesterday. The DATA only: which of them matter today
// is the judge's (judge.js). Nothing new is fetched but the daily bars the setup tracker reads.

import { liveTrades, tradeHistory } from '../prometheus/store.js'
import { allLiveSetups } from '../proteus/store.js'
import { networkView } from '../network/view.js'
import { fmpDaily } from '../stockProfile.service.js'
import { closedRows, trackDoc } from '../proteus/track.js'
import { tradeOdds } from '../prometheus/view.js'
import { sessionsBetween } from '../proteus/levels.js'
import { logger } from '../logger.service.js'

const LOG = '[today:gather]'

/** The days ahead a block shows its events for (§3: the next 10 sessions). */
export const AHEAD_SESSIONS = 10
/** A plan still in play: the setup is live while one of its plans is. */
const LIVE = new Set(['waiting', 'armed', 'open'])

const fin = (x) => Number.isFinite(x)
const r1 = (x) => (fin(x) ? Math.round(x * 10) / 10 : null)
const pctOf = (from, to) => (fin(from) && fin(to) && from > 0 ? r1((to / from - 1) * 100) : null)
const pc = (p) => (fin(p) ? `${Math.round(p * 100)}%` : '—')

/** The network's call the trade rides on (`network_call.near|far` → `{ on, name }`), read as it stands TODAY on the new
 *  network's view (network/view.js — its near and far, swing and long term) → `{ on, name, near, far }` with each
 *  `{ p_win, p_lose, call: 'win' | 'lose' | null }`, or null. A call on the company itself is not on the view: no reading. Pure. */
export function callNow(view, nc) {
    const ref = nc?.near ?? nc?.far
    if (!ref?.name || !view) return null
    // EVERY KIND THE VIEW SHOWS (Roy, 2026-12-14: "plug-in style — every entity that has a setup is read by For Today"): its
    // rows of any kind, the call's own kind first — an index, a sector, an industry, a theme, and whatever kind comes next.
    const listKind = { industries: 'industry', themes: 'theme', sectors: 'sector', indices: 'index' }
    const all = Object.entries(view).filter(([, v]) => Array.isArray(v)).flatMap(([k, v]) => v.filter(r => r?.name).map(r => ({ row: r, kind: r.kind ?? listKind[k] ?? k })))
    const own = all.filter(x => x.kind === ref.on).map(x => x.row)
    const pool = own.length ? own : all.map(x => x.row)
    // A trade saved before 2026-12-11 holds a theme's name with its suffix ("Quantum (theme)"); the view's is plain.
    const name = String(ref.name).replace(/ \(theme\)$/, '')
    const row = (pool ?? []).find(x => x.name === name)
    const at = (r, w) => {
        const x = r?.[w]
        return x ? { p_win: x.p_win ?? null, p_lose: x.p_lose ?? null, call: x.call?.side === 'up' ? 'win' : x.call?.side === 'down' ? 'lose' : null } : null
    }
    const sector = row?.sector ? (view.sectors ?? []).find(s => s.code === row.sector) : null
    return { on: ref.on, name, near: at(row, 'near'), far: at(row, 'far'), at_trade: { near: nc.near ?? null, far: nc.far ?? null },
        sector: sector ? { name: sector.name, near: at(sector, 'near'), far: at(sector, 'far') } : null }
}

/**
 * One company's block, or null when it has no live setup on a BUY / SELL horizon of its LIVE trade (a pick needs one —
 * Roy, 2026-12-08). `prev` the trade it superseded (for the odds then), `doc` its live setup doc, `rows` closed daily rows,
 * `since` the ISO instant "yesterday" starts. Pure.
 */
export function blockOf({ trade, prev = null, doc, rows, view, today, since }) {
    if (!trade || !doc || doc.trade_id !== trade.id) return null
    const price = rows?.at(-1)?.close ?? null
    const tracks = trackDoc(doc, rows ?? [])
    const lastDay = rows?.at(-1)?.date ?? null
    const horizons = []
    for (const th of trade.horizons ?? []) {
        if (!['buy', 'sell'].includes(th.verdict)) continue
        const sh = (doc.horizons ?? []).find(h => h.key === th.key && h.ends_on === th.ends_on)
        if (!sh?.setup) continue
        const tr = tracks[sh.key]?.scenarios ?? {}
        const plans = (sh.scenarios ?? []).map(s => {
            const t = tr[s.id] ?? { state: 'waiting' }
            const when = t.filled?.date ?? t.armed_on ?? t.died?.date ?? null
            return { id: s.id, label: s.label, way: s.entry.kind, entry: s.entry.price, stop: s.stop.price, target: s.targets?.[0]?.price ?? null,
                from_price_pct: pctOf(price, s.entry.price), fill: s.odds?.fill ?? null, target_first: s.odds?.target_first ?? null, worth: s.worth ?? null,
                state: t.state, state_since: when, changed_last_session: !!when && when === lastDay }
        }).filter(p => LIVE.has(p.state))
        if (!plans.length) continue
        const was = prev?.horizons?.find(h => h.ends_on === th.ends_on && h.verdict === th.verdict) ?? null
        horizons.push({ key: th.key, verdict: th.verdict, ends_on: th.ends_on, pt: th.pt ?? null, gain_pct: pctOf(price, th.pt),
            odds: tradeOdds(th), odds_was: was ? tradeOdds(was) : null, conviction: th.conviction ?? null, decided_by: th.decided_by ?? null, breaks: th.breaks ?? null,
            setup: { why: sh.why ?? null, redrawn: String(doc.made_at) >= since, plans } })
    }
    if (!horizons.length) return null
    const changed = String(trade.made_at) >= since ? (prev ? 'revised' : 'new') : null
    const events = [...(trade.input?.calendar ?? []).filter(e => e.kind !== 'question'), ...(doc.report?.date ? [{ date: doc.report.date, kind: 'report', what: 'the quarterly report' }] : [])]
        .filter(e => e.date >= today && sessionsBetween(today, e.date) <= AHEAD_SESSIONS)
        .filter((e, i, a) => a.findIndex(x => x.date === e.date && x.what === e.what) === i)
        .sort((a, b) => a.date.localeCompare(b.date))
    const questions = (trade.input?.calendar ?? []).filter(e => e.kind === 'question' && e.date >= today && sessionsBetween(today, e.date) <= AHEAD_SESSIONS)
    return { symbol: trade.symbol, price, as_of: lastDay, trade_changed: changed, why: trade.why ?? null,
        call: callNow(view, trade.input?.network_call), horizons, events, questions: questions.map(q => ({ date: q.date, what: q.what })) }
}

/** The market at the top of the judge's page: the week's headline, the market line and the index calls. Pure. */
export function marketText(view) {
    if (!view?.week) return 'THE MARKET: no network run could be read.'
    // The indices are a separate discussion (Roy, 2026-12-13): the new network does not score them yet.
    const L = [`THE MARKET (the network of ${view.week}): the indices are not scored on the new network yet — judge each name on its own.`]
    for (const s of view.sectors ?? []) for (const w of ['near', 'far']) { const c = s[w]?.call; if (c) L.push(`- ${s.name}: called ${c.side} ${c.size} ${w === 'near' ? 'near term (swing)' : 'long term'}`) }
    return L.join('\n')
}

const callWords = (c) => (c ? `win ${pc(c.p_win)} / lose ${pc(c.p_lose)}${c.call ? ` (called ${c.call})` : ''}` : 'not scored')

/** A block in words for the judge. Pure. */
export function blockText(b) {
    const L = [`## ${b.symbol} — $${b.price} (close ${b.as_of})${b.trade_changed ? ` · TRADE ${b.trade_changed.toUpperCase()} since yesterday` : ''}`]
    if (b.call) {
        L.push(`Rides on the ${b.call.on} "${b.call.name}": near ${callWords(b.call.near)}; far ${callWords(b.call.far)}`)
        if (b.call.sector) L.push(`Its sector ${b.call.sector.name}: near ${callWords(b.call.sector.near)}; far ${callWords(b.call.sector.far)}`)
    }
    // HEATING UP · COOLING DOWN read as one input (heating-cooling.md §6): the company's own, and its group's.
    for (const x of b.heat ?? []) L.push(`${x.dir === 'heating' ? 'HEATING UP' : 'COOLING DOWN'}${x.kind === 'company' ? ` (its ${x.what === 'both' ? 'trade and setup' : x.what}, ${x.horizon})` : ` — its ${x.kind} ${x.name}`}: ${x.line}`)
    if (b.why) L.push(`The case: ${b.why}`)
    for (const h of b.horizons) {
        L.push(`- ${h.key}: ${h.verdict.toUpperCase()} to ${h.ends_on} · target $${h.pt} (${h.gain_pct >= 0 ? '+' : ''}${h.gain_pct}%) · odds ${pc(h.odds)}${h.odds_was != null && h.odds_was !== h.odds ? ` (was ${pc(h.odds_was)})` : ''}${h.conviction ? ` · ${h.conviction} conviction` : ''}`)
        if (h.decided_by) L.push(`  decided by: ${h.decided_by}`)
        if (h.breaks) L.push(`  breaks if: ${h.breaks}`)
        L.push(`  the setup${h.setup.redrawn ? ' (REDRAWN since yesterday)' : ''}: ${h.setup.why ?? ''}`)
        for (const p of h.setup.plans) L.push(`  · ${p.id} "${p.label}": ${p.way} at $${p.entry} (${p.from_price_pct >= 0 ? '+' : ''}${p.from_price_pct}% from the price), stop $${p.stop}, target $${p.target} · fill ${pc(p.fill)}, target first ${pc(p.target_first)}, worth ${p.worth ?? '—'}R · ${p.state.toUpperCase()}${p.state_since ? ` since ${p.state_since}` : ''}${p.changed_last_session ? ' (in the last session)' : ''}`)
    }
    if (b.events.length) L.push(`Days ahead: ${b.events.map(e => `${e.date} ${e.what}`).join(' · ')}`)
    if (b.questions.length) L.push(`Decided in the days ahead: ${b.questions.map(q => `${q.date} ${q.what}`).join(' · ')}`)
    return L.join('\n')
}

const _deps = {
    // Only trades on companies the network read in its latest week (network/view.readSymbols; Roy 2026-12-13, option A).
    trades: async () => { const [t, read] = await Promise.all([liveTrades(), (await import('../network/view.js')).readSymbols()]); return t.filter(x => read.has(String(x.symbol).toUpperCase())) },
    history: (s) => tradeHistory(s, { limit: 2 }),
    setups: () => allLiveSetups(),
    view: () => networkView(),
    bars: (s, from, now) => fmpDaily(s, { timeSpan: 'day', multiplier: 1, from, to: now }),
    // "Since yesterday" is since the last list (a Monday's reads back to Friday's); the first list, the last 24 hours.
    lastList: async () => (await import('./store.js')).latestList(),
    heat: async (day) => (await import('../heat/store.js')).heatOf(day),
    now: () => new Date(),
}

const squashName = (s) => String(s ?? '').toLowerCase().replace(/ \((theme|sector)\)$/, '').replace(/[^a-z0-9]/g, '')
/** The day's heat on a block: its company's item, its call's and its sector's group items. Pure. */
export function heatOn(b, heat) {
    const groups = heat?.groups?.items ?? [], names = [b.call?.name, b.call?.sector?.name].filter(Boolean).map(squashName)
    return [...(heat?.companies?.items ?? []).filter(x => x.symbol === b.symbol), ...groups.filter(x => names.includes(squashName(x.name)))]
}

/**
 * WHAT THE LIST IS MADE FROM, as one string (Roy, 2026-12-14: "names for today say not to buy — how come?"; the core fix:
 * the list re-made when it changes, layer.js): each read name's live trade (its id and its BUY / SELL horizons) and its
 * setup (the doc's trade and when it was drawn). A revised trade, a redrawn or retired setup, a new setup — the string
 * changes. Plans dying on the day's bars are the next morning's (the list is made before the open). Pure.
 */
export function inputsOf(trades = [], setups = []) {
    const docOf = new Map(setups.map(d => [d.symbol, d]))
    return trades.map(t => {
        const sides = (t.horizons ?? []).filter(h => ['buy', 'sell'].includes(h.verdict)).map(h => `${h.key}:${h.verdict}:${h.ends_on}`).join(',')
        const d = docOf.get(t.symbol)
        return `${t.symbol}|${t.id}|${sides}|${d && d.trade_id === t.id ? d.made_at : '-'}`
    }).sort().join(';')
}

/** The inputs now (no bars read) → inputsOf's string. Throws on a failed read (the caller waits). */
export async function todayInputs(deps = _deps) {
    const [trades, setups] = await Promise.all([deps.trades(), deps.setups()])
    return inputsOf(trades, setups)
}

/**
 * Every covered company with a live setup → `{ today, view, blocks, skipped, inputs }`. A name whose bars cannot be read is skipped
 * and said (`skipped`), never guessed.
 */
export async function gatherToday(deps = _deps) {
    const now = deps.now()
    const today = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    const last = await Promise.resolve(deps.lastList?.()).catch(() => null)
    const dayAgo = new Date(now.getTime() - 24 * 3600_000).toISOString()
    // Since the last list made on an earlier day (review 2026-12-08: a list that came out late yesterday showed the
    // morning's revisions, and a 24h window flagged them again); 24h with none.
    const since = last?.made_at && last.date !== today ? last.made_at : dayAgo
    const [trades, setups, view, heat] = await Promise.all([deps.trades(), deps.setups(), Promise.resolve(deps.view()).catch(err => { logger.warn(LOG, 'the house view not read', err.message); return null }),
        Promise.resolve(deps.heat?.(today) ?? null).catch(err => { logger.warn(LOG, 'the heat not read', err.message); return null })])
    const docOf = new Map(setups.map(d => [d.symbol, d]))
    const blocks = [], skipped = []
    for (const trade of trades) {
        const doc = docOf.get(trade.symbol)
        if (!doc || doc.trade_id !== trade.id) continue
        try {
            const from = [doc.as_of, ...(doc.horizons ?? []).map(h => h.as_of)].filter(Boolean).sort()[0]
            const rows = closedRows(await deps.bars(trade.symbol, Date.parse(`${from}T00:00:00Z`) - 5 * 86_400_000, now.getTime()), now.getTime())
            if (!rows.length) { skipped.push({ symbol: trade.symbol, why: 'no bars' }); continue }
            const prev = String(trade.made_at) >= since ? ((await deps.history(trade.symbol)) ?? []).find(t => t.id === trade.prev) ?? null : null
            const b = blockOf({ trade, prev, doc, rows, view, today, since })
            if (b) blocks.push({ ...b, heat: heatOn(b, heat) })
        } catch (err) {
            skipped.push({ symbol: trade.symbol, why: err.message })
            logger.warn(LOG, 'a name not gathered', { symbol: trade.symbol, error: err.message })
        }
    }
    return { today, view, blocks, skipped, inputs: inputsOf(trades, setups) }
}
