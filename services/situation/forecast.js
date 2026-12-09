// THE FORECAST VIEW (docs/design/forecast-view.md §2; Roy, 2026-11-28): the situation network's results for EVERY user,
// read-only. The network itself runs admin-only; this is what it says, the same for everyone:
//
//   forecastView()       what's on the table — the week's write-up (one model note per run, writeNote), the network's
//                        flags, the market (SPY / QQQ / IWM: pushed up / down by its events, never a price forecast),
//                        every industry it scores (the heat map: win − lose, near and far, by sector), the themes, the
//                        no questions (users do not see how it works)
//   forecastLists()      the house's Swing / Long term lists with the timing read — its own read (the lists take ~10 s
//                        from the laptop, the drive of 2026-11-28), kept LISTS_KEEP_MS so the view never waits on them
//   industryStory(code)  one industry or theme: its calls, the branches behind them with why, its flags, its companies
//                        (those with a company call first, then the basket by size)
//   companyStory(symbol) one company: the network's view (its own call, its industry's, its themes) with the branches
//                        behind it and Proteus's measured read (its place on the lists is the client's, from
//                        forecastLists; the analyst's thesis is the client's coverage, already loaded)
//
// Read only, no model on any read. Never throws: a missing run is `{ run: null }`, a failed piece is left out.
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { situationDb } from './sourceDb.js'
import { getEngineDb } from '../engineDb.js'
import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { testModel } from './testModel.js'
import { latestRun, readRunKept, COLLECTIONS } from './store.js'
import { callSide } from './industries.js'
import { MARKET_LEVEL, MARKET, SECTOR_LEVEL, SECTOR_ROWS } from './market.js'
import { THEME_LEVEL, listThemes } from './themes.js'
import { readNetworkFlags } from './flags.js'
import { readHead, networkView, viewLine, leadCall, forecastOf, BOOK_WINDOW } from './networkView.js'
import { PARTS, COMPANY_SCORES } from './companyParts.js'
import { readCompany, HEAVY } from './questionStore.js'
import { companyPaths, groupPaths } from './companyStory.js'
import { tradeView } from '../prometheus/view.js'
import { setupsView } from '../proteus/view.js'

const LOG = '[situation.forecast]'
/** A trade read that FAILED (companyStory) — not "no trade". */
const UNREAD = Symbol('trade unread')
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_forecast.md'), LOG)

export const NOTES = 'situation_forecast_notes'
// The week's note is written as STORYLINES on Opus (Roy, 2026-11-29, after the samples: "amazing") — once a week, ~$0.30. It
// keeps Opus even when SITUATION_MODEL moves the network's calls to Sonnet; only the dev test model overrides it.
export const NOTE_MODEL = 'claude-opus-5-5', NOTE_EFFORT = 'medium'
/** The open questions the writer reads: the ones that reach furthest. */
export const NOTE_QUESTIONS = 45
/** The branches behind a called company that the writer reads. */
export const NOTE_BRANCHES = 5
/** The open questions shown "on the table": the ones that move the most targets. */
export const QUESTIONS_SHOWN = 8
/** The branches shown behind a row, per window. */
export const PATHS_SHOWN = 6
/** An industry's companies shown. */
export const COMPANIES_SHOWN = 40
/** The lists' read is kept this long (they change with the week's research, not by the minute). */
export const LISTS_KEEP_MS = 5 * 60 * 1000
const FIELD = Object.freeze({ sub_industry: 'sub_code', industry: 'industry_code', industry_group: 'group_code', sector: 'sector_code' })

const _deps = {
    db: () => situationDb(), engineDb: () => getEngineDb(),
    latest: () => latestRun(), read: (id) => readRunKept(id), flags: (id) => readNetworkFlags(id),
    names: async () => SECTOR_NAMES, themes: () => listThemes({ status: 'live' }), head: () => readHead(),
    view: (s) => networkView(s),
    book: async () => (await import('../houseBook.service.js')).houseBook(),
    profile: async (s) => (await import('../stockProfile.service.js')).storedProfile(s),
    rowLines: async () => (await import('../stockProfile.format.js')).rowLines,
    covered: async () => (await import('../../api/strategy/industryData.service.js')).coveredSymbols(),
    // The house analyst's live trade — the company read (prometheus-company-layer.md §9.6, §11) — and his story in the parts'.
    trade: async (s) => (await import('../prometheus/store.js')).liveTrade(s),
    groupStory: async (code) => (await import('./groupStory.js')).groupStoryOf(code),
    // THE ODDS DAY BY DAY (Roy, 2026-12-08: the company page's chart). A company's own: its weekly scores kept
    // (COMPANY_SCORES) and the scores its parts still hold (this week's and the week before — the history began 2026-12-07);
    // a group's: its row in every complete run.
    companyScores: async (sym) => {
        const db = await situationDb()
        const [kept, parts] = await Promise.all([
            db.collection(COMPANY_SCORES).find({ symbol: sym }, { projection: { _id: 0, part: 1, as_of: 1, p_win: 1, p_lose: 1, 'far.p_win': 1, 'far.p_lose': 1 } }).toArray(),
            db.collection(PARTS).find({ 'scores.rows.code': `C_${sym}` }, { projection: { _id: 0, key: 1, scores: 1, scores_prev: 1 } }).toArray(),
        ])
        const held = parts.flatMap(p => [p.scores, p.scores_prev].filter(s => s?.as_of).flatMap(s => (s.rows ?? []).filter(r => r.code === `C_${sym}`)
            .map(r => ({ part: p.key, as_of: s.as_of, p_win: r.p_win, p_lose: r.p_lose, far: r.far ? { p_win: r.far.p_win, p_lose: r.far.p_lose } : null }))))
        return [...kept, ...held]
    },
    groupScores: async (code) => {
        const db = await situationDb()
        const rows = await db.collection(COLLECTIONS.industries).find({ code: String(code) }, { projection: { _id: 0, run_id: 1, p_win: 1, p_lose: 1, 'far.p_win': 1, 'far.p_lose': 1 } }).toArray()
        const runs = await db.collection(COLLECTIONS.runs).find({ run_id: { $in: rows.map(r => r.run_id) }, complete: true }, { projection: { _id: 0, run_id: 1, as_of: 1, finished_at: 1 } }).toArray()
        const at = new Map(runs.map(r => [r.run_id, r]))
        return rows.filter(r => at.has(r.run_id)).map(r => ({ as_of: at.get(r.run_id).as_of, at: at.get(r.run_id).finished_at ?? null, p_win: r.p_win, p_lose: r.p_lose, far: r.far ?? null }))
    },
    setups: async (s) => (await import('../proteus/store.js')).liveSetups(s),
    exposures: async () => (await import('./exposure.js')).readExposures(),
    call: (args) => callStructured(args), system: () => _prompt(),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    // The company layer for the note: the open parts (their scored rows carry the paths behind each call) and their questions.
    parts: async () => (await situationDb()).collection(PARTS).find({ status: 'open' }, { projection: { _id: 0, key: 1, kind: 1, name: 1, symbol: 1, why: 1, picked: 1, 'scores.rows': 1 } }).toArray(),
    // The users' company parts for the "Asked by users" strip (forecast-questions.md §6 4) — never who asked.
    userParts: async () => (await situationDb()).collection(PARTS).find({ status: 'open', 'asked_by.on': { $exists: true } }, { projection: { _id: 0, key: 1, symbol: 1, name: 1, 'asked_by.on': 1, 'scores.rows': 1 } }).toArray(),
    cnodes: (keys) => readCompany({ parts: keys, proteus: false }, { projection: { node_id: 1, part: 1, question: 1, resolve_by: 1, options: 1 } }),
    // A company's story (companyStory.js): the running parts that picked it, with their stored stories, and their live questions.
    companyParts: async (sym) => {
        const db = await situationDb()
        const parts = await db.collection(PARTS).find({ status: { $in: ['open', 'closed'] }, 'picked.symbol': sym }, { projection: { _id: 0, key: 1, name: 1, why: 1, picked: 1, network: 1, stories: 1 } }).toArray()
        const cnodes = parts.length ? await readCompany({ parts: parts.map(x => x.key), proteus: false }, { db, projection: HEAVY }) : []
        return { parts, cnodes }
    },
}
export function _setDeps(d) { Object.assign(_deps, d) }

let _lists = null   // { at, promise }
let _book = null    // { at, promise } — the house's whole book, shared by the lists and Covered
export function _resetKept() { _lists = null; _book = null }

/**
 * THE HOUSE'S BOOK, KEPT (Roy, 2026-11-29: "covered names dont load" — prod's book took 15 s+ and was rebuilt on every
 * open of Covered, past the client's 30 s): one read for LISTS_KEEP_MS, one in flight, shared by the lists (forecastLists)
 * and Covered (GET /api/forecast/book). A failed read is not kept. → the book, or throws.
 */
export function keptBook(deps = _deps) {
    const now = Date.now()
    if (!_book || now - _book.at > LISTS_KEEP_MS) {
        const promise = Promise.resolve(deps.book())
        _book = { at: now, promise }
        promise.catch(() => { if (_book?.promise === promise) _book = null })
    }
    return _book.promise
}

/**
 * The eleven GICS sectors by code — fixed by GICS. The map only needs their names; reading them from the engine's
 * companies (readBasketNames) scanned every company, ~9 s from the laptop (the drive of 2026-11-28).
 */
export const SECTOR_NAMES = new Map(Object.entries({
    10: 'Energy', 15: 'Materials', 20: 'Industrials', 25: 'Consumer Discretionary', 30: 'Consumer Staples', 35: 'Health Care',
    40: 'Financials', 45: 'Information Technology', 50: 'Communication Services', 55: 'Utilities', 60: 'Real Estate',
}).map(([k, v]) => [`sector:${k}`, v]))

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
    const held = x.held && typeof x.held.p_win === 'number' ? x.held : null
    const heat = held ? held.p_win - held.p_lose : all
    // `lean`: the numbers the colour is made of — what a tile shows, so its numbers and its colour never disagree (the
    // drive of 2026-11-28: Fertilizers read "38% / 0%" on a red tile).
    return { p_win: r3(x.p_win), p_lose: r3(x.p_lose), call: callSide(x), heat: r3(heat), settled: r3(all - heat),
        lean: { p_win: r3(held ? held.p_win : x.p_win), p_lose: r3(held ? held.p_lose : x.p_lose) } }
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
    return (doc?.flags ?? []).map(f => ({ kind: f.kind, code: f.code ?? f.basket ?? null, name: f.name ?? f.question ?? null, line: f.line ?? null, toward: f.toward ?? null,
        // A crisis / upside flag's window and chance (flags.tailFlags, coverage §6).
        ...(f.window ? { window: f.window } : {}), ...(typeof f.p === 'number' ? { p: r3(f.p) } : {}),
        // What is building (building.js): its contract kind, the way it builds, and whether it looks real.
        ...(f.kind === 'building' ? { target: f.target ?? null, direction: f.direction ?? null, real: f.real ?? null } : {}) }))
}

/**
 * A market or sector row's chance of a LARGE move (its `tail`, coverage §6), near and far → `{ near: { up, down } | null,
 * far: … }`; a row from before the tails has none. Pure.
 */
export function tailView(r) {
    const of = (t) => (t && typeof t.p_win === 'number' ? { up: r3(t.p_win), down: r3(t.p_lose) } : null)
    return { near: of(r?.tail), far: of(r?.far?.tail) }
}

/** The crisis / upside flags of one row (by its code), for the market and sector lists. Pure. */
export const tailFlagsOf = (flags, code) => flags.filter(f => (f.kind === 'crisis' || f.kind === 'upside') && String(f.code) === String(code)).map(f => ({ kind: f.kind, window: f.window ?? null, p: f.p ?? null, line: f.line ?? null }))

/** A list row as the view shows it. Pure. */
const listRow = (r) => ({ symbol: r.symbol, forecast: r.forecast ?? null, name: r.name ?? null, industry: r.industry ?? null, rating: r.rating ?? null, odds: r.odds ?? null, price: r.price ?? null, target: r.target ?? null,
    upside_pct: r.upside_pct ?? null, target_date: r.target_date ?? null, timing: r.timing ?? null, origin: r.origin ? { source: r.origin.source, subject: r.origin.subject ?? null, kind: r.origin.kind ?? null } : null })

/**
 * The whole view → `{ run: { run_id, as_of }, note, flags, market, industries, sectors, themes }`, or
 * `{ run: null }` before the first run. Never throws (a failed piece is null / empty).
 */
export async function forecastView(deps = _deps) {
    try {
        const latest = await deps.latest()
        if (!latest) return { run: null }
        const [run, names, note, flags] = await Promise.all([
            deps.read(latest.run_id), Promise.resolve(deps.names()).catch(() => new Map()),
            // The run's own note and flags; a run without them (a "Run now": they are written after scheduled runs) shows the
            // latest ones, each carrying its own date.
            readNote(latest.run_id, deps).then(n => n ?? readNote(null, deps)).catch(() => null),
            Promise.resolve(deps.flags(latest.run_id)).then(f => f ?? deps.flags(null)).catch(() => null),
        ])
        if (!run) return { run: null }
        const rows = run.industries ?? [], fl = flagLines(flags)
        // THE MARKET (coverage §7, Roy 2026-11-30): each index near and far, its chance of a LARGE move, and its crisis /
        // upside flags with their lines — the drivers in words, never the questions.
        const market = rows.filter(r => r.level === MARKET_LEVEL).map(r => ({ code: r.code, name: r.name, symbol: MARKET.find(m => m.code === r.code)?.symbol ?? null,
            near: { up: r3(r.p_win), down: r3(r.p_lose) }, far: r.far ? { up: r3(r.far.p_win), down: r3(r.far.p_lose) } : null, tail: tailView(r), flags: tailFlagsOf(fl, r.code) }))
        // THE SECTORS as rows (coverage §5): their own list, as the market's.
        const sectorRows = rows.filter(r => r.level === SECTOR_LEVEL).map(r => ({ code: r.code, name: String(r.name).replace(/ \(sector\)$/, ''), symbol: SECTOR_ROWS.find(s => s.code === r.code)?.symbol ?? null,
            gics: SECTOR_ROWS.find(s => s.code === r.code)?.gics ?? null, near: windowView(r), far: windowView(r.far), tail: tailView(r), flags: tailFlagsOf(fl, r.code) }))
        const industries = rows.filter(r => r.level !== MARKET_LEVEL && r.level !== THEME_LEVEL && r.level !== SECTOR_LEVEL).map(r => ({
            code: String(r.code), level: r.level, name: r.name, sector: sectorOf(r.code), near: windowView(r), far: windowView(r.far),
        }))
        const sectors = Object.fromEntries([...new Set(industries.map(i => i.sector).filter(Boolean))].map(s => [s, names.get(`sector:${s}`) ?? s]))
        const themes = rows.filter(r => r.level === THEME_LEVEL).map(r => ({ code: String(r.code), name: String(r.name).replace(/ \(theme\)$/, ''), near: windowView(r), far: windowView(r.far) }))
        return {
            // No questions (Roy, 2026-11-28: users do not see how the network works) — tableQuestions stays for the note's writer.
            run: { run_id: latest.run_id, as_of: run.run.as_of }, note, flags: fl, market, sector_rows: sectorRows, industries, sectors, themes,
            asked: askedByUsers(run, await Promise.resolve(deps.userParts?.()).catch(() => []) ?? []),
        }
    } catch (err) {
        logger.warn(LOG, 'the view was not read', err.message)
        return { run: null, error: 'not read' }
    }
}

/**
 * ASKED BY USERS (forecast-questions.md §6 4; Roy, 2026-11-29): the users' questions now in the house's forecast — an event's
 * question with its likeliest answers and date; a company's call — newest first. Never who asked. Pure.
 */
export function askedByUsers(run, userParts = [], limit = 10) {
    const events = (run?.nodes ?? []).filter(n => n.status === 'live' && n.asked_by).map(n => ({
        kind: 'event', question: n.question, resolve_by: n.resolve_by ?? null, on: n.asked_by.on ?? null,
        answers: [...(n.options ?? [])].sort((a, b) => (b.p ?? 0) - (a.p ?? 0)).slice(0, 2).map(o => ({ label: o.label, p: r3(o.p) })),
    }))
    const companies = userParts.map(p => {
        const row = (p.scores?.rows ?? []).find(r => r.symbol === p.symbol) ?? null
        return { kind: 'company', symbol: p.symbol, name: p.name ?? null, on: p.asked_by?.on ?? null, near: row ? windowView(row) : null }
    })
    return [...events, ...companies].sort((a, b) => String(b.on ?? '').localeCompare(String(a.on ?? ''))).slice(0, limit)
}

/**
 * A GROUP'S READ (the Forecast mode's "group", Roy 2026-11-30): the rows with these codes, in order, from the latest run →
 * `{ as_of, rows: [{ code, name, level, near, far, tail, flags }] }` (a code the run does not score is left out), or null
 * before the first run. No questions. Never throws.
 */
export async function groupRead(codes = [], deps = _deps) {
    try {
        const latest = await deps.latest()
        if (!latest) return null
        const [run, flags] = await Promise.all([deps.read(latest.run_id), Promise.resolve(deps.flags(latest.run_id)).then(f => f ?? deps.flags(null)).catch(() => null)])
        const fl = flagLines(flags), by = new Map((run?.industries ?? []).map(r => [String(r.code), r]))
        const rows = codes.map(String).filter(c => by.has(c)).map(c => {
            const r = by.get(c)
            return { code: c, name: String(r.name), level: r.level ?? 'sub_industry', near: windowView(r), far: windowView(r.far), tail: tailView(r),
                flags: fl.filter(f => String(f.code) === c || String(f.code) === `${r.level}:${c}`).map(f => ({ kind: f.kind, window: f.window ?? null, line: f.line ?? null })) }
        })
        return { as_of: run?.run?.as_of ?? null, rows }
    } catch (err) {
        logger.warn(LOG, 'the group was not read', { codes, error: err.message })
        return null
    }
}

/**
 * The house's Swing / Long term lists → `{ swing: [rows], long_term: [rows], timing_record }` — the names ON a list, live,
 * with the timing read; or null when they could not be read. Kept LISTS_KEEP_MS, one read in flight. Never throws.
 */
export async function forecastLists(deps = _deps) {
    const now = Date.now()
    if (!_lists || now - _lists.at > LISTS_KEEP_MS) {
        const promise = keptBook(deps).then(book => ({
            ...Object.fromEntries(['swing', 'long_term'].map(b => [b, (book?.[b] ?? []).filter(r => r.list === 'on' && r.state === 'live').map(listRow)])),
            timing_record: book?.record?.timing ?? null,
        }))
        _lists = { at: now, promise }
        promise.catch(() => { if (_lists?.promise === promise) _lists = null })
    }
    try {
        return await _lists.promise
    } catch (err) {
        logger.warn(LOG, 'the lists were not read', err.message)
        return null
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
            // A SECTOR row (coverage §5) is coded S_ + its GICS two digits; its companies are the sector's.
            const key = r.level === SECTOR_LEVEL ? String(r.code).replace(/^S_/, '') : String(r.code)
            cos = await edb.collection('gics_companies').find({ [FIELD[r.level]]: key, stale: { $ne: true }, duplicate_of: null },
                { projection: { _id: 0, symbol: 1, name: 1, market_cap: 1 } }).sort({ market_cap: -1 }).limit(COMPANIES_SHOWN).toArray()
        }
        const cov = new Set([...(covered ?? [])].map(s => String(s).toUpperCase()))
        const companies = cos.map(c => {
            const own = head?.companies.get(c.symbol) ?? null
            return { symbol: c.symbol, name: c.name ?? null, market_cap: c.market_cap ?? null, covered: cov.has(c.symbol),
                call: own ? { near: windowView(own), far: windowView(own.far), part: own.part } : null }
        }).sort((a, b) => (b.call ? 1 : 0) - (a.call ? 1 : 0))
        const name = isTheme ? String(r.name).replace(/ \(theme\)$/, '') : String(r.name).replace(/ \(sector\)$/, ' as a whole')
        return {
            run: { run_id: latest.run_id, as_of: run.run.as_of },
            row: { code: String(r.code), level: r.level, name, near: windowView(r), far: windowView(r.far) },
            paths: { near: pathsOf(r.paths, run.nodes, r.code), far: pathsOf(r.far?.paths, run.nodes, r.code) },
            flags: flagLines(flags).filter(f => String(f.code) === String(r.code) || (r.level && String(f.code) === `${r.level}:${r.code}`)),
            // ITS STORY, as a company's (Roy, 2026-12-08: "the same as with companies"): the last weekly paragraph
            // (groupStory.js) and what could lift / sink it, read live from this run.
            story: await groupStoryRead(r.code, run, deps),
            // Its odds day by day, as a company page's charts (Roy, 2026-12-08).
            odds_path: await groupOddsPath(r.code, deps),
            companies,
        }
    } catch (err) {
        logger.warn(LOG, 'the industry was not read', { code, error: err.message })
        return null
    }
}

/** A group's story → `{ text, written_on, up, down, questions }`, or null with neither. Never throws. */
async function groupStoryRead(code, run, deps) {
    try {
        const paths = groupPaths(code, { headNodes: run?.nodes ?? [], asOf: run?.run?.as_of ?? null })
        const own = await Promise.resolve(deps.groupStory?.(code)).catch(() => null)
        if (!own && !paths.up.length && !paths.down.length) return null
        return { text: own?.text ?? null, written_on: own?.on ?? null, up: paths.up, down: paths.down, questions: paths.questions }
    } catch (err) {
        logger.warn(LOG, "the group's story was not read", { code, error: err.message })
        return null
    }
}

/**
 * Scores over time → one point a day, oldest first: `[{ on, p_win, p_lose }]` for `window` (near | far). On a day with two
 * reads the later run wins, and for a company the part that speaks for it now (`part`); a day with no read is left out. Pure.
 */
export function oddsSeries(rows, window, { part = null } = {}) {
    const by = new Map()
    // The speaking part first; then the later read; then, two parts the same day, the part key (a stable pick — Mongo's
    // order is not, and the chart switched parts day to day: CR 2026-12-08).
    const rank = (r) => [part && r.part === part ? 1 : 0, String(r.at ?? ''), String(r.part ?? '')]
    for (const r of rows ?? []) {
        const w = window === 'far' ? r.far : r
        // 0% and 0%: no question reached it that day (the network's early build) — no read, not odds of nothing.
        if (!r?.as_of || typeof w?.p_win !== 'number' || w.p_win + (w.p_lose ?? 0) === 0) continue
        const had = by.get(r.as_of)
        const [a, b] = [rank(r), had ? rank(had.r) : null]
        const before = (x, y) => x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] < y[2]
        if (!had || before(a, b)) by.set(r.as_of, { r, on: r.as_of, p_win: w.p_win, p_lose: w.p_lose ?? null })
    }
    return [...by.values()].sort((x, y) => x.on.localeCompare(y.on)).map(({ on, p_win, p_lose }) => ({ on, p_win, p_lose }))
}

/**
 * The company page's chart (Roy, 2026-12-08: "odds on the y axis, days on the x axis"): each window's odds day by day, read
 * from the SAME place as its opening line (forecastOf — the company's own scores, else the group that speaks for it) →
 * `{ near: [{ on, p_win, p_lose }], far: [...] }`. A failed read is an empty series. Never throws.
 */
export async function oddsPath(view, deps = _deps) {
    const one = async (window) => {
        const f = forecastOf(view, window)
        if (!f) return []
        try {
            if (f.on === 'company') return oddsSeries(await deps.companyScores(view.symbol), window, { part: view.company?.part ?? null })
            const g = [...(view.industries ?? []), ...(view.themes ?? [])].find(r => r.name === f.name)
            return g ? oddsSeries(await deps.groupScores(g.code), window) : []
        } catch (err) {
            logger.warn(LOG, 'the odds path was not read', { symbol: view.symbol, window, error: err.message })
            return []
        }
    }
    const [near, far] = await Promise.all([one('near'), one('far')])
    return { near, far }
}

/** A group's odds day by day → `{ near, far }` (its row in every complete run); a failed read is empty. Never throws. */
export async function groupOddsPath(code, deps = _deps) {
    try {
        const rows = await deps.groupScores(code)
        return { near: oddsSeries(rows, 'near'), far: oddsSeries(rows, 'far') }
    } catch (err) {
        logger.warn(LOG, 'the group\'s odds path was not read', { code, error: err.message })
        return { near: [], far: [] }
    }
}

/**
 * One company → `{ symbol, run, view, line, lead: { near, far }, odds, odds_path, paths, measured, trade, setups, story }`.
 * `paths`: the branches behind its own call (a company part's), else behind its industry's. `odds_path`: oddsPath's.
 * `measured`: Proteus's bottom lines on the swing and long term scales (stored only — no fetch on a read). Never throws
 * (null without a run).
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
        const [entry, rowLines, trade] = await Promise.all([Promise.resolve(deps.profile(sym)).catch(() => null), Promise.resolve(deps.rowLines()).catch(() => null),
            Promise.resolve().then(() => deps.trade(sym)).catch(err => { logger.warn(LOG, 'his trade could not be read', { symbol: sym, error: err.message }); return UNREAD })])
        const [story, odds_path] = await Promise.all([storyOf(sym, run, view.as_of, deps), oddsPath(view, deps)])
        // The house's setups on his trade (proteus-setup-layer.md §6 6): only those on the live trade; a failed read is none.
        const setups = trade && trade !== UNREAD ? await Promise.resolve().then(() => deps.setups?.(sym)).then(d => setupsView(d, trade)).catch(err => { logger.warn(LOG, 'the setups could not be read', { symbol: sym, error: err.message }); return null }) : null
        const measured = entry && rowLines ? Object.fromEntries(['swing', 'long'].map(s => [s, rowLines(entry, s)?.bottom?.text ?? null])) : null
        return {
            symbol: sym, run: { run_id: latest.run_id, as_of: view.as_of }, view, line: viewLine(view),
            lead: { near: leadCall(view, BOOK_WINDOW.swing), far: leadCall(view, BOOK_WINDOW.long_term) },
            // The ODDS even with no call (Roy, 2026-11-29: "even if it doesn't reach the 60 percent — am I supposed to see the
            // odds?"): the lead call's, else the company's own scores, else its basket's — the rows' forecastOf.
            odds: { near: forecastOf(view, 'near'), far: forecastOf(view, 'far') }, odds_path,
            paths: behind, measured,
            // His trade: the horizons, their targets and odds, the story. A failed read is said as one (trade_unread), never
            // as "he has not looked" (CR 2026-12-04).
            ...(trade === UNREAD ? { trade: null, trade_unread: true } : { trade: tradeView(trade) }),
            setups,
            // THE STORY (Roy, 2026-12-03; forecast-view.md §2b): what could lift it, what could sink it, the open questions,
            // and the week's written paragraph — from the company parts that read it; null when none does.
            // With his trade the paragraph is his story (one name, one story, §4).
            story: trade?.story ? { ...(story ?? { about: [], up: [], down: [], questions: [] }), text: trade.story, written_on: String(trade.modeled_at ?? trade.made_at).slice(0, 10), by: 'prometheus' } : story,
        }
    } catch (err) {
        logger.warn(LOG, 'the company was not read', { symbol: sym, error: err.message })
        return null
    }
}

/**
 * A company's story from the parts that read it → `{ text, written_on, about, up, down, questions }` or null (no part picked
 * it, or nothing moves it). The text is the stored week's (its own part's first). Never throws.
 */
async function storyOf(sym, run, asOf, deps) {
    try {
        const { parts, cnodes } = await deps.companyParts(sym)
        if (!parts?.length) return null
        const paths = companyPaths(sym, { parts, cnodes, headNodes: run?.nodes ?? [], asOf })
        const own = [...parts].sort((a, b) => Number(b.key === `co:${sym}`) - Number(a.key === `co:${sym}`)).map(p => p.stories?.[sym]).find(Boolean) ?? null
        if (!paths.up.length && !paths.down.length && !own) return null
        return { text: own?.text ?? null, written_on: own?.on ?? null, about: paths.about, up: paths.up, down: paths.down, questions: paths.questions }
    } catch (err) {
        logger.warn(LOG, "the company's story was not read", { symbol: sym, error: err.message })
        return null
    }
}

// ─── a BOOK's read (docs/design/atlas-on-network.md §10 step 1; Roy, 2026-12-01) ───

/** The branches of a called row that make its STORY (its strongest, pathsOf's order). */
export const STORY_PATHS = 3

/**
 * THE STORIES the called rows rest on (atlas-on-network.md 4d: diversify by story, not only by sector): each question among
 * a row's STORY_PATHS strongest branches is a story; a story carried by two or more rows is ONE bet across them →
 * `[{ node_id, question, rows: [{ code, name, call, helps }] }]`, the most carried first. `rows`: `{ code, name, call, paths }`.
 * Pure.
 */
export function storiesOf(rows = []) {
    const by = new Map()
    for (const r of rows) {
        const seen = new Set()
        for (const p of (r.paths ?? []).slice(0, STORY_PATHS)) {
            if (!p?.node_id || seen.has(p.node_id)) continue
            seen.add(p.node_id)
            if (!by.has(p.node_id)) by.set(p.node_id, { node_id: p.node_id, question: p.question, rows: [] })
            by.get(p.node_id).rows.push({ code: r.code, name: r.name, call: r.call, helps: p.helps })
        }
    }
    return [...by.values()].filter(s => s.rows.length >= 2).sort((a, b) => b.rows.length - a.rows.length)
}

/**
 * THE HOUSE'S FORECAST AS A BOOK READS IT, on ONE window (near: 0–6 months · far: 6–24) → `{ run, window, market, sectors,
 * win, lose, stories, exposures_at }`, or `{ run: null }`:
 *   market   SPY / QQQ / IWM — pushed up / down, the chance of a large move, the crisis / upside flags
 *   sectors  the sector rows (their ETFs): the benchmark check — the call, the large move, flags, sensitivities
 *   win/lose every industry and theme CALLED on the window, strongest first: its chance, its sector, the branches behind
 *            it (its story), its flags, its sensitivities (exposure.js, the last kept read; null for a theme)
 *   stories  storiesOf(win + lose)
 * One run read; no model. Never throws.
 */
export async function bookRead({ window = 'far' } = {}, deps = _deps) {
    const w = window === 'near' ? 'near' : 'far'
    try {
        const latest = await deps.latest()
        if (!latest) return { run: null }
        const [run, flags, exp] = await Promise.all([
            deps.read(latest.run_id),
            Promise.resolve(deps.flags(latest.run_id)).then(f => f ?? deps.flags(null)).catch(() => null),
            Promise.resolve(deps.exposures?.()).catch(() => null),
        ])
        if (!run) return { run: null }
        const fl = flagLines(flags), sens = exp?.rows ?? {}
        const of = (r) => (w === 'near' ? r : r?.far)
        // A flag ON THIS WINDOW: a `move` is the near scores' week (flags.js), so a far read showed "win 66% → 42%, no call"
        // under "called to WIN 80%" (the live read of 2026-12-01); a crisis / upside flag carries its own window; the
        // company flags (beats, filings) have none and speak to both.
        const onWindow = (f) => (f.kind === 'move' ? w === 'near' : f.window ? f.window === w : true)
        const flagsOf = (r) => fl.filter(f => (String(f.code) === String(r.code) || String(f.code) === `${r.level}:${r.code}`) && onWindow(f))
            .map(f => ({ kind: f.kind, window: f.window ?? null, line: f.line ?? null }))
        const rows = run.industries ?? []
        const market = rows.filter(r => r.level === MARKET_LEVEL).map(r => ({ code: r.code, name: r.name, symbol: MARKET.find(m => m.code === r.code)?.symbol ?? null,
            // The market's crisis / upside flags on THIS window too (the Milestone A drive: a 10-year book was told the
            // Russell 2000's "next 6 months" crisis flag).
            up: r3(of(r)?.p_win), down: r3(of(r)?.p_lose), tail: tailView(r)[w], flags: tailFlagsOf(fl, r.code).filter(onWindow) }))
        const sectors = rows.filter(r => r.level === SECTOR_LEVEL).map(r => ({ code: r.code, name: String(r.name).replace(/ \(sector\)$/, ''),
            symbol: SECTOR_ROWS.find(s => s.code === r.code)?.symbol ?? null, view: windowView(of(r)), tail: tailView(r)[w], flags: flagsOf(r), sens: sens[r.code] ?? null }))
        const called = rows.filter(r => r.level !== MARKET_LEVEL && r.level !== SECTOR_LEVEL).map(r => {
            const v = windowView(of(r))
            if (!v?.call) return null
            const theme = r.level === THEME_LEVEL
            return { code: String(r.code), level: r.level, name: theme ? String(r.name).replace(/ \(theme\)$/, '') : r.name, sector: theme ? null : sectorOf(r.code),
                call: v.call, p: v.call === 'win' ? v.p_win : v.p_lose, tail: tailView(r)[w],
                paths: pathsOf(of(r)?.paths, run.nodes, r.code), flags: flagsOf(r), sens: theme ? null : sens[String(r.code)] ?? null }
        }).filter(Boolean).sort((a, b) => b.p - a.p)
        const win = called.filter(r => r.call === 'win'), lose = called.filter(r => r.call === 'lose')
        return { run: { run_id: latest.run_id, as_of: run.run.as_of }, window: w, market, sectors, win, lose, stories: storiesOf(called), exposures_at: exp?.at ?? null }
    } catch (err) {
        logger.warn(LOG, 'the book read failed', { window: w, error: err.message })
        return { run: null, error: 'not read' }
    }
}

// ─── the week's write-up: STORYLINES (Roy, 2026-11-29: "more like stories") ───

export function noteSchema() {
    const str = { type: 'string' }
    const name = { type: 'object', additionalProperties: false, required: ['symbol', 'line'], properties: { symbol: str, line: str } }
    return { type: 'object', additionalProperties: false, required: ['headline', 'storylines', 'companies', 'market'], properties: {
        headline: str, market: str, companies: { type: 'array', items: name },
        storylines: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'story', 'could_go', 'watch', 'touches', 'names'], properties: {
            title: str, story: str, could_go: { type: 'array', items: str }, watch: str, touches: { type: 'array', items: str }, names: { type: 'array', items: name } } } },
    } }
}

const _pct = (p) => `${Math.round((p ?? 0) * 100)}%`
const _readings = (sections) => Object.values(sections ?? {}).flat().filter(x => x?.tag === 'reading').map(x => `- ${clean(x.text, 600)}`)

/**
 * The writer's user turn. Pure. `run` the network's run (state, sector states, questions, scores); `flags` the week's;
 * `parts` the open company parts (scored rows with paths); `cnodes` their live questions. The material for STORIES: the
 * network's own readings of the world (not the raw series), the furthest-reaching open questions with their odds, who each
 * outcome moves and why, the calls, what changed — and for every CALLED company the branches behind ITS call, forward
 * (Roy, 2026-11-29: explain a call by what is ahead, not by what was). The company's own line is what the business is.
 */
export function notePrompt(run, flags, { parts = [], cnodes = [] } = {}) {
    const names = new Map((run.industries ?? []).map(r => [String(r.code), String(r.name).replace(/ \(theme\)$/, ' (theme)')]))
    const world = [`MACRO (as of ${run.state?.as_of ?? run.run.as_of}):`, ..._readings(run.state?.sections),
        ...(run.sector_states ?? []).flatMap(st => { const r = _readings(st.sections); return r.length ? [`${String(st.sector).toUpperCase()}:`, ...r] : [] })]
    const live = (run.nodes ?? []).filter(n => n.status === 'live' && n.kind === 'open')
    const reach = (n) => new Set(n.options.flatMap(o => (o.effects ?? []).map(e => String(e.code)))).size
    const qs = [...live].sort((a, b) => reach(b) - reach(a)).slice(0, NOTE_QUESTIONS).map(n => [
        `- ${n.question} (decided by ${n.resolve_by ?? 'n/a'})`,
        ...n.options.filter(o => !o.dormant).map(o => {
            const eff = (o.effects ?? []).slice(0, 6).map(e => `${names.get(String(e.code)) ?? e.code} ${e.direction === 'up' ? '↑' : '↓'}`).join(', ')
            return `    • ${o.label} — ${_pct(o.p)}${eff ? ` → ${eff}` : ''}`
        }),
        n.reasoning ? `    why: ${clean(n.reasoning, 400)}` : null,
    ].filter(Boolean).join('\n'))
    const rows = (run.industries ?? []).filter(r => r.level !== MARKET_LEVEL)
    const calls = (w, side) => rows.map(r => ({ r, x: w === 'near' ? r : r.far })).filter(({ x }) => x && callSide(x) === side)
        .map(({ r, x }) => `${names.get(String(r.code))} ${_pct(side === 'win' ? x.p_win : x.p_lose)}`).join('; ') || 'none'
    const market = (run.industries ?? []).filter(r => r.level === MARKET_LEVEL)
    // Every option's odds and date, from the main questions and the parts' own.
    const optP = new Map([...(run.nodes ?? []), ...cnodes].flatMap(n => (n.options ?? []).map(o => [`${n.node_id}|${o.key}`, { p: o.p, by: n.resolve_by ?? null }])))
    const companyBlock = parts.map(pt => {
        const byRow = new Map((pt.scores?.rows ?? []).map(r => [r.symbol, r]))
        const cos = (pt.picked ?? []).map(c => {
            const r = byRow.get(c.symbol)
            const call = r ? callSide(r) : null
            const what = clean(String(c.exposure ?? '').split(/[;.]/)[0], 160)
            const head = `    ${c.symbol}${c.name ? ` (${c.name})` : ''}${call ? ` — CALLED TO ${call.toUpperCase()} (${_pct(call === 'win' ? r.p_win : r.p_lose)})` : r ? ` — no call (win ${_pct(r.p_win)}, lose ${_pct(r.p_lose)})` : ''}${what ? ` · the business: ${what}` : ''}`
            if (!call) return head
            // The branches behind ITS call, strongest first: what is AHEAD and when it is decided.
            const ahead = [...(r.paths ?? [])].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, NOTE_BRANCHES).map(x => {
                const o = optP.get(`${x.node_id}|${x.option}`)
                return `        ↳ if "${String(x.question ?? '').replace(/\?$/, '')}" → ${x.label}${o?.p != null ? ` (${_pct(o.p)})` : ''}: ${x.weight >= 0 ? 'helps' : 'hurts'}${(x.resolve_by ?? o?.by) ? `, decided by ${x.resolve_by ?? o.by}` : ''}`
            })
            return [head, ...ahead].join('\n')
        })
        return [`- PART: ${pt.name ?? pt.symbol ?? pt.key} (${pt.kind === 'ind' ? 'an industry' : pt.kind === 'theme' ? 'a theme' : 'one company'})`, ...cos].join('\n')
    })
    const fl = flagLines(flags)
    return [
        'THE WORLD AS THE HOUSE READS IT:', ...world, '',
        `THE OPEN QUESTIONS (${qs.length} that reach furthest; options with the house's odds, and who each moves):`, ...qs, '',
        `FAVOURED, next 6 months: ${calls('near', 'win')}`, `HURT, next 6 months: ${calls('near', 'lose')}`,
        `FAVOURED, 6–24 months: ${calls('far', 'win')}`, `HURT, 6–24 months: ${calls('far', 'lose')}`,
        market.length ? `THE MARKET (how likely the events push each index up / down on balance — not a price forecast): ${market.map(m => `${m.name} up ${_pct(m.p_win)} / down ${_pct(m.p_lose)}`).join('; ')}` : 'THE MARKET: not scored this week — say nothing about it.',
        '', `THE COMPANY LAYER (${companyBlock.length} open parts; a CALL is 60%+ to win or lose, 40 points ahead of the other side, over the next 6 months; under each called company, the branches ahead that drive ITS call):`, ...companyBlock,
        fl.length ? `\nWHAT CHANGED THIS WEEK: ${fl.map(f => f.line ?? f.name).join(' | ')}` : '',
        `\nTHE NOTE IS DATED ${run.run.as_of}.`,
    ].join('\n')
}

/**
 * The model's answer held to what was given → the stored note. Pure. Storylines 1–6; `touches` kept only for industries and
 * themes the run scores, as `{ code, name }` (the page links them); `names` and `companies` only for symbols in the company
 * layer (`symbols`); text trimmed.
 */
export function shapeNote(d, run, symbols = new Set()) {
    const byName = new Map((run.industries ?? []).filter(r => r.level !== MARKET_LEVEL).map(r => [String(r.name).replace(/ \(theme\)$/, '').toLowerCase(), { code: String(r.code), name: String(r.name).replace(/ \(theme\)$/, '') }]))
    const nameList = (xs) => (Array.isArray(xs) ? xs : []).map(n => ({ symbol: String(n?.symbol ?? '').toUpperCase().trim(), line: clean(n?.line, 400) }))
        .filter(n => symbols.has(n.symbol) && n.line).filter((n, i, a) => a.findIndex(x => x.symbol === n.symbol) === i)
    const storylines = (Array.isArray(d?.storylines) ? d.storylines : []).slice(0, 6).map(st => ({
        title: clean(st?.title, 120), story: clean(st?.story, 1600),
        could_go: (Array.isArray(st?.could_go) ? st.could_go : []).map(x => clean(x, 400)).filter(Boolean).slice(0, 4),
        watch: clean(st?.watch, 300),
        touches: [...new Map((Array.isArray(st?.touches) ? st.touches : []).map(t => byName.get(String(t).replace(/ \(theme\)$/, '').toLowerCase().trim())).filter(Boolean).map(t => [t.code, t])).values()].slice(0, 8),
        names: nameList(st?.names).slice(0, 8),
    })).filter(st => st.title && st.story)
    return { headline: clean(d?.headline, 700), storylines, companies: nameList(d?.companies).slice(0, 20), market: clean(d?.market, 700) }
}

/**
 * The stored note for a run (or, with no run_id, the latest) → `{ headline, storylines, companies, market, as_of, at }` (a note
 * from before the storylines: `{ market, industries, themes, can_happen, … }`) or null.
 */
export async function readNote(run_id, deps = _deps) {
    const db = await deps.db()
    const projection = { _id: 0, headline: 1, storylines: 1, companies: 1, market: 1, industries: 1, themes: 1, can_happen: 1, as_of: 1, at: 1 }
    // No run_id: the latest note written.
    return run_id ? db.collection(NOTES).findOne({ _id: run_id }, { projection })
        : db.collection(NOTES).find({}, { projection }).sort({ as_of: -1, at: -1 }).limit(1).next()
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
        const parts = await Promise.resolve(deps.parts?.()).catch(() => []) ?? []
        const cnodes = parts.length ? await Promise.resolve(deps.cnodes?.(parts.map(pt => pt.key))).catch(() => []) ?? [] : []
        let payer = null
        try { payer = await deps.payer() } catch { /* unbooked */ }
        let cost = 0
        const res = await deps.call({ model: testModel() ?? NOTE_MODEL, effort: NOTE_EFFORT, systemPrompt: deps.system(), user: notePrompt(run, flags, { parts, cnodes }),
            schema: noteSchema(), maxTokens: 10000,
            onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) deps.record(payer, m, usage).catch(() => {}) } })
        const symbols = new Set(parts.flatMap(pt => (pt.picked ?? []).map(c => String(c.symbol).toUpperCase())))
        const note = { ...shapeNote(res?.data ?? {}, run, symbols), as_of: run.run.as_of, at: new Date().toISOString() }
        if (!note.storylines.length) return { ok: false, reason: 'the note came back without a storyline' }
        await (await deps.db()).collection(NOTES).replaceOne({ _id: run_id }, { _id: run_id, run_id, ...note, cost_usd: cost }, { upsert: true })
        logger.info(LOG, 'the week\'s note written', { run_id, cost_usd: cost.toFixed(3) })
        return { ok: true, note, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'the note failed', err.message)
        return { ok: false, reason: err.message }
    }
}
