// THE FORECAST VIEW (docs/design/forecast-view.md §2; Roy, 2026-11-28): the situation network's results for EVERY user,
// read-only. The network itself runs admin-only; this is what it says, the same for everyone:
//
//   forecastView()       what's on the table — the week's write-up (one model note per run, writeNote), the network's
//                        flags, the market (SPY / QQQ / IWM: pushed up / down by its events, never a price forecast),
//                        every industry it scores (the heat map: win − lose, near and far, by sector), the themes, the
//                        main questions open, and the house's Swing / Long term lists with the timing read
//   industryStory(code)  one industry or theme: its calls, the branches behind them with why, its flags, its companies
//                        (those with a company call first, then the basket by size)
//   companyStory(symbol) one company: the network's view (its own call, its industry's, its themes) with the branches
//                        behind it, Proteus's measured read, its place on the lists and the timing read (the analyst's
//                        thesis is the client's coverage, already loaded)
//
// Read only, no model on any read. Never throws: a missing run is `{ run: null }`, a failed piece is left out.
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { getDb } from '../../providers/mongodb.provider.js'
import { getEngineDb } from '../engineDb.js'
import { callAnthropicStructured } from '../../providers/anthropic.provider.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { modelFor } from './testModel.js'
import { latestRun, readRun } from './store.js'
import { callSide } from './industries.js'
import { MARKET_LEVEL, MARKET } from './market.js'
import { THEME_LEVEL, listThemes } from './themes.js'
import { readNetworkFlags } from './flags.js'
import { readBasketNames } from './companyLook.js'
import { readHead, networkView, viewLine, leadCall, BOOK_WINDOW } from './networkView.js'
import { formatSummary } from '../tools/situation.tools.js'

const LOG = '[situation.forecast]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_forecast.md'), LOG)

export const NOTES = 'situation_forecast_notes'
export const NOTE_MODEL = 'claude-sonnet-5-5', NOTE_EFFORT = 'low'
/** The open questions shown "on the table": the ones that move the most targets. */
export const QUESTIONS_SHOWN = 8
/** The branches shown behind a row, per window. */
export const PATHS_SHOWN = 6
/** An industry's companies shown. */
export const COMPANIES_SHOWN = 40
const FIELD = Object.freeze({ sub_industry: 'sub_code', industry: 'industry_code', industry_group: 'group_code', sector: 'sector_code' })

const _deps = {
    db: () => getDb(), engineDb: () => getEngineDb(),
    latest: () => latestRun(), read: (id) => readRun(id), flags: (id) => readNetworkFlags(id),
    names: () => readBasketNames(), themes: () => listThemes({ status: 'live' }), head: () => readHead(),
    view: (s) => networkView(s),
    book: async () => (await import('../houseBook.service.js')).houseBook(),
    profile: async (s) => (await import('../stockProfile.service.js')).storedProfile(s),
    rowLines: async () => (await import('../stockProfile.format.js')).rowLines,
    covered: async () => (await import('../../api/strategy/industryData.service.js')).coveredSymbols(),
    call: (args) => callAnthropicStructured(args), system: () => _prompt(),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null)

/**
 * A score's window as the view shows it → `{ p_win, p_lose, call, heat, settled }`, or null. `heat` (the map's colour) is
 * win − lose over what is still UNDECIDED (`held`: the open questions alone) — the way a call is made (callSide), so an
 * industry moved only by an answered event (Machinery at 100% on Deere's outlook, the dev run of 2026-11-27) is not
 * painted as the network's lean. `settled`: how much of the score an answered event makes (win − lose over all, less the
 * heat). A score from before `held` was kept: its own win − lose. Pure.
 */
export function windowView(x) {
    if (!x || typeof x.p_win !== 'number') return null
    const all = x.p_win - x.p_lose
    const heat = x.held && typeof x.held.p_win === 'number' ? x.held.p_win - x.held.p_lose : all
    return { p_win: r3(x.p_win), p_lose: r3(x.p_lose), call: callSide(x), heat: r3(heat), settled: r3(all - heat) }
}

/** The sector a GICS basket sits in — its code's first two digits. Pure. */
export const sectorOf = (code) => (/^\d{2,8}$/.test(String(code)) ? String(code).slice(0, 2) : null)

/** The branches behind a row's window → `[{ question, label, helps, why, resolve_by }]`, strongest first. Pure. */
export function pathsOf(paths, nodes, code) {
    const byId = new Map((nodes ?? []).map(n => [n.node_id, n]))
    return [...(paths ?? [])].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, PATHS_SHOWN).map(p => {
        const n = byId.get(p.node_id)
        const why = n?.options.find(o => o.key === p.option)?.effects?.find(e => String(e.code) === String(code))?.why ?? null
        return { node_id: p.node_id, option: p.option, question: p.question, label: p.label, helps: p.weight >= 0, why: why ? clean(why, 300) : null, resolve_by: p.resolve_by ?? n?.resolve_by ?? null }
    })
}

/** The open questions that move the most targets → `[{ question, options: [{ label, p }], reach, resolve_by }]`. Pure. */
export function tableQuestions(nodes, n = QUESTIONS_SHOWN) {
    return (nodes ?? []).filter(x => x.status === 'live' && x.kind === 'open')
        .map(x => ({ node_id: x.node_id, question: x.question, resolve_by: x.resolve_by ?? null,
            reach: new Set(x.options.flatMap(o => (o.effects ?? []).map(e => String(e.code)))).size,
            options: x.options.filter(o => !o.dormant).map(o => ({ key: o.key, label: o.label, p: r3(o.p) })) }))
        .sort((a, b) => b.reach - a.reach).slice(0, n)
}

/** The flags as the view lists them (the kind, what, the line). Pure. */
export function flagLines(doc) {
    return (doc?.flags ?? []).map(f => ({ kind: f.kind, code: f.code ?? f.basket ?? null, name: f.name ?? f.question ?? null, line: f.line ?? null, toward: f.toward ?? null }))
}

/** A list row as the view shows it. Pure. */
const listRow = (r) => ({ symbol: r.symbol, name: r.name ?? null, industry: r.industry ?? null, rating: r.rating ?? null, price: r.price ?? null, target: r.target ?? null,
    upside_pct: r.upside_pct ?? null, target_date: r.target_date ?? null, timing: r.timing ?? null, origin: r.origin ? { source: r.origin.source, subject: r.origin.subject ?? null, kind: r.origin.kind ?? null } : null })

/**
 * The whole view → `{ run: { run_id, as_of }, note, flags, market, industries, themes, questions, lists, timing_record,
 * sectors }`, or `{ run: null }` before the first run. Never throws (a failed piece is null / empty).
 */
export async function forecastView(deps = _deps) {
    try {
        const latest = await deps.latest()
        if (!latest) return { run: null }
        const [run, names, note, flags, book] = await Promise.all([
            deps.read(latest.run_id), Promise.resolve(deps.names()).catch(() => new Map()),
            readNote(latest.run_id, deps).catch(() => null), Promise.resolve(deps.flags(latest.run_id)).catch(() => null),
            Promise.resolve(deps.book()).catch(err => { logger.warn(LOG, 'the lists were not read', err.message); return null }),
        ])
        if (!run) return { run: null }
        const rows = run.industries ?? []
        const market = rows.filter(r => r.level === MARKET_LEVEL).map(r => ({ code: r.code, name: r.name, symbol: MARKET.find(m => m.code === r.code)?.symbol ?? null,
            near: { up: r3(r.p_win), down: r3(r.p_lose) }, far: r.far ? { up: r3(r.far.p_win), down: r3(r.far.p_lose) } : null }))
        const industries = rows.filter(r => r.level !== MARKET_LEVEL && r.level !== THEME_LEVEL).map(r => ({
            code: String(r.code), level: r.level, name: r.name, sector: sectorOf(r.code), near: windowView(r), far: windowView(r.far),
        }))
        const sectors = Object.fromEntries([...new Set(industries.map(i => i.sector).filter(Boolean))].map(s => [s, names.get(`sector:${s}`) ?? s]))
        const themes = rows.filter(r => r.level === THEME_LEVEL).map(r => ({ code: String(r.code), name: String(r.name).replace(/ \(theme\)$/, ''), near: windowView(r), far: windowView(r.far) }))
        const lists = book ? Object.fromEntries(['swing', 'long_term'].map(b => [b, (book[b] ?? []).filter(r => r.list === 'on' && r.state === 'live').map(listRow)])) : null
        return {
            run: { run_id: latest.run_id, as_of: run.run.as_of }, note, flags: flagLines(flags), market, industries, sectors, themes,
            questions: tableQuestions(run.nodes), lists, timing_record: book?.record?.timing ?? null,
        }
    } catch (err) {
        logger.warn(LOG, 'the view was not read', err.message)
        return { run: null, error: 'not read' }
    }
}

/**
 * One industry or theme by code → `{ run, row: { code, level, name, near, far }, paths: { near, far }, flags, companies }`
 * or null (not scored). Companies: an industry's basket from the engine's companies (size order, COMPANIES_SHOWN), a
 * theme's members — each with the network's company call (an open part) and whether the analyst covers it; the called
 * first. Never throws.
 */
export async function industryStory(code, deps = _deps) {
    try {
        const latest = await deps.latest()
        if (!latest) return null
        const [run, head, flags, covered] = await Promise.all([deps.read(latest.run_id), deps.head(), Promise.resolve(deps.flags(latest.run_id)).catch(() => null),
            Promise.resolve(deps.covered()).catch(() => [])])
        const r = (run?.industries ?? []).find(x => String(x.code) === String(code) && x.level !== MARKET_LEVEL)
        if (!r) return null
        const isTheme = r.level === THEME_LEVEL
        let cos = []
        if (isTheme) {
            const t = (await Promise.resolve(deps.themes()).catch(() => [])).find(x => x.code === r.code)
            cos = (t?.members ?? []).map(m => ({ symbol: String(m.symbol ?? m).toUpperCase(), name: m.name ?? null, market_cap: null }))
        } else if (FIELD[r.level]) {
            const edb = await deps.engineDb()
            cos = await edb.collection('gics_companies').find({ [FIELD[r.level]]: String(r.code), stale: { $ne: true }, duplicate_of: null },
                { projection: { _id: 0, symbol: 1, name: 1, market_cap: 1 } }).sort({ market_cap: -1 }).limit(COMPANIES_SHOWN).toArray()
        }
        const cov = new Set([...(covered ?? [])].map(s => String(s).toUpperCase()))
        const companies = cos.map(c => {
            const own = head?.companies.get(c.symbol) ?? null
            return { symbol: c.symbol, name: c.name ?? null, market_cap: c.market_cap ?? null, covered: cov.has(c.symbol),
                call: own ? { near: windowView(own), far: windowView(own.far), part: own.part } : null }
        }).sort((a, b) => (b.call ? 1 : 0) - (a.call ? 1 : 0))
        const name = isTheme ? String(r.name).replace(/ \(theme\)$/, '') : r.name
        return {
            run: { run_id: latest.run_id, as_of: run.run.as_of },
            row: { code: String(r.code), level: r.level, name, near: windowView(r), far: windowView(r.far) },
            paths: { near: pathsOf(r.paths, run.nodes, r.code), far: pathsOf(r.far?.paths, run.nodes, r.code) },
            flags: flagLines(flags).filter(f => String(f.code) === String(r.code) || (r.level && String(f.code) === `${r.level}:${r.code}`)),
            companies,
        }
    } catch (err) {
        logger.warn(LOG, 'the industry was not read', { code, error: err.message })
        return null
    }
}

/**
 * One company → `{ symbol, run, view, line, lead: { near, far }, paths, measured, list }`. `paths`: the branches behind
 * its own call (a company part's), else behind its industry's. `measured`: Proteus's bottom lines on the swing and long
 * term scales (stored only — no fetch on a read). `list`: the Swing / Long term row it is on, with the timing read.
 * Never throws (null without a run).
 */
export async function companyStory(symbol, deps = _deps) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    try {
        const [latest, view, head] = await Promise.all([deps.latest(), deps.view(sym), deps.head()])
        if (!latest || !view) return null
        const run = await deps.read(latest.run_id)
        const own = head?.companies.get(sym) ?? null
        const ind = view.industries[0] ? (run?.industries ?? []).find(r => String(r.code) === String(view.industries[0].code)) : null
        const behind = own
            ? { on: 'company', name: sym, near: pathsOf(own.paths, [...(run?.nodes ?? [])], `C_${sym}`), far: pathsOf(own.far?.paths, run?.nodes, `C_${sym}`) }
            : ind ? { on: 'industry', name: ind.name, near: pathsOf(ind.paths, run?.nodes, ind.code), far: pathsOf(ind.far?.paths, run?.nodes, ind.code) } : null
        const [entry, rowLines, book] = await Promise.all([Promise.resolve(deps.profile(sym)).catch(() => null), Promise.resolve(deps.rowLines()).catch(() => null),
            Promise.resolve(deps.book()).catch(() => null)])
        const measured = entry && rowLines ? Object.fromEntries(['swing', 'long'].map(s => [s, rowLines(entry, s)?.bottom?.text ?? null])) : null
        const on = book ? ['swing', 'long_term'].map(b => ({ b, r: (book[b] ?? []).find(x => x.symbol === sym && x.list === 'on') })).find(x => x.r) : null
        return {
            symbol: sym, run: { run_id: latest.run_id, as_of: view.as_of }, view, line: viewLine(view),
            lead: { near: leadCall(view, BOOK_WINDOW.swing), far: leadCall(view, BOOK_WINDOW.long_term) },
            paths: behind, measured, list: on ? { book: on.b, ...listRow(on.r) } : null,
        }
    } catch (err) {
        logger.warn(LOG, 'the company was not read', { symbol: sym, error: err.message })
        return null
    }
}

// ─── the week's write-up ───

export function noteSchema() {
    const s = { type: 'string' }
    return { type: 'object', additionalProperties: false, required: ['market', 'industries', 'themes', 'can_happen'],
        properties: { market: s, industries: s, themes: s, can_happen: { type: 'array', items: s } } }
}

/** The writer's user turn: the network's summary, the themes, the week's flags. Pure. */
export function notePrompt(run, flags) {
    const themeRows = (run.industries ?? []).filter(r => r.level === THEME_LEVEL)
    const pct = (p) => `${Math.round((p ?? 0) * 100)}%`
    return [
        formatSummary(run),
        themeRows.length ? `THEMES (near; far): ${themeRows.map(r => `${r.name} win ${pct(r.p_win)} / lose ${pct(r.p_lose)}; ${r.far ? `win ${pct(r.far.p_win)} / lose ${pct(r.far.p_lose)}` : 'n/a'}`).join(' | ')}` : 'THEMES: none live.',
        flagLines(flags).length ? `THIS WEEK'S FLAGS: ${flagLines(flags).map(f => `[${f.kind}] ${f.line ?? f.name}`).join(' | ')}` : "THIS WEEK'S FLAGS: none.",
    ].join('\n\n')
}

/** The stored note for a run → `{ market, industries, themes, can_happen, as_of, at }` or null. */
export async function readNote(run_id, deps = _deps) {
    const db = await deps.db()
    return db.collection(NOTES).findOne({ _id: run_id }, { projection: { _id: 0, market: 1, industries: 1, themes: 1, can_happen: 1, as_of: 1, at: 1 } })
}

/**
 * Write the week's note for a run (one call, the house ledger), replacing any → `{ ok, note, cost_usd }`. After each
 * scheduled run (watch.js) and on the admin's ask. Never throws.
 */
export async function writeNote(run_id, deps = _deps) {
    try {
        const run = await deps.read(run_id)
        if (!run) return { ok: false, reason: 'no such run' }
        const flags = await Promise.resolve(deps.flags(run_id)).catch(() => null)
        let payer = null
        try { payer = await deps.payer() } catch { /* unbooked */ }
        let cost = 0
        const res = await deps.call({ model: modelFor(NOTE_MODEL), effort: NOTE_EFFORT, systemPrompt: deps.system(), user: notePrompt(run, flags), schema: noteSchema(),
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) deps.record(payer, m, usage).catch(() => {}) } })
        const d = res?.data ?? {}
        const note = { market: clean(d.market, 900), industries: clean(d.industries, 1200), themes: clean(d.themes, 900),
            can_happen: (Array.isArray(d.can_happen) ? d.can_happen : []).map(x => clean(x, 400)).filter(Boolean).slice(0, 5),
            as_of: run.run.as_of, at: new Date().toISOString() }
        await (await deps.db()).collection(NOTES).replaceOne({ _id: run_id }, { _id: run_id, run_id, ...note, cost_usd: cost }, { upsert: true })
        logger.info(LOG, 'the week\'s note written', { run_id, cost_usd: cost.toFixed(3) })
        return { ok: true, note, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'the note failed', err.message)
        return { ok: false, reason: err.message }
    }
}
