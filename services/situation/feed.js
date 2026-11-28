// THE NETWORK'S NAMES TO PROMETHEUS (docs/design/forecast-view.md §4; Roy, 2026-11-28 — the network replaces Pythia's
// chain, and Argus, who picked her names, is gone). Once a week, after the company parts are scored (companyWatch's
// 'feed' step), names go to the research queue as the HOUSE's (source `network`), and Prometheus researches them in the
// same run and on the same budget the chain had (houseResearch.researchQueued):
//
//   1. COMPANIES the network calls TO WIN in an open company part — near → the swing book, else far → long term;
//   2. for each industry or theme it calls TO WIN with no open part, up to PER_BASKET names in the CODE's order (Roy,
//      2026-11-28: houseScan.candidates — a liquidity floor, ordered by the book; a theme: its members in order) — near
//      → swing, far → long term (a basket called on both windows sends to both).
//
// THE LONG SIDE ONLY: the lists are Buys (as the chain sent nothing for an Avoid). A name covered already, in line, or
// passed on in the last REJECTED_DAYS is not sent. At most MAX_NAMES a week, companies first, then the strongest call.
// What travels (context): the call, its odds, the window, the branches behind it — Prometheus's opening
// (researchRun.networkOpening). The daily pick-up (resumeFeed) restarts names a dead or busy run left waiting.
// Never throws: the caller is the company tick.
import { getDb } from '../../providers/mongodb.provider.js'
import { readHead } from './networkView.js'
import { callSide } from './industries.js'
import { THEME_LEVEL } from './themes.js'
import { PARTS } from './companyParts.js'
import { coveredSymbols } from '../../api/strategy/industryData.service.js'
import { industryCandidates } from '../houseScan.candidates.js'
import { researchQueueService } from '../researchQueue.service.js'
import { houseResearchService, RESUME_WEEKS, BUDGET_WINDOW_MS } from '../houseResearch.service.js'
import { config } from '../config.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.feed]'
export const SOURCE = 'network'
/** Names a called basket sends (Roy, 2026-11-28: "a few per industry"). */
export const PER_BASKET = 3
/** The week's ceiling (forecast-view.md §4: ~10–20 a week). */
export const MAX_NAMES = 25
/** The branches that travel with a name. */
export const BEHIND = 3
/** A name Prometheus (or the admin) passed on stays out this long — the chain's rule (houseScan REJECTED_DAYS). */
export const REJECTED_DAYS = 56

const DAY = 86_400_000
const _deps = {
    db: () => getDb(), now: () => Date.now(),
    head: () => readHead(undefined, { fresh: true }),
    covered: () => coveredSymbols(),
    candidates: (code, level, book, covered) => industryCandidates({ code }, book, { level, covered }),
    enqueue: (row) => researchQueueService.enqueue(row),
    listQueue: (q) => researchQueueService.listQueue(q),
    research: (args) => houseResearchService.researchQueued(args),
    resume: (symbols, research) => houseResearchService.resumeQueued(symbols, research, undefined, { source: SOURCE }),
    maxUsd: () => config.houseResearchMaxUsd,
}
export function _setDeps(d) { Object.assign(_deps, d) }

const up = (s) => String(s ?? '').toUpperCase().trim()

/** The branches that push a score toward a win, strongest first → `[{ question, label, helps }]`. Pure. */
export function behindOf(paths = []) {
    return [...paths].filter(p => p.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, BEHIND)
        .map(p => ({ question: String(p.question ?? '').slice(0, 200), label: String(p.label ?? '').slice(0, 120), helps: true }))
}

/** The window a win call speaks for → `{ book, p, paths }` per book called to win. Pure. */
function winBooks(r) {
    const out = []
    if (callSide(r) === 'win') out.push({ book: 'swing', p: r.p_win, paths: r.paths ?? [] })
    if (r.far && callSide(r.far) === 'win') out.push({ book: 'long_term', p: r.far.p_win, paths: r.far.paths ?? [] })
    return out
}

/**
 * The week's plan from the network's read. `head` (networkView.readHead), `openBaskets` the codes of the baskets and
 * themes with an open part. → `{ companies: [{ symbol, book, p, part, behind }], baskets: [{ code, level, name, book,
 * p, behind, members? }] }` — companies by odds, baskets by odds. A company sends ONE book (swing first). Pure.
 */
export function feedPlan(head, openBaskets = new Set()) {
    if (!head) return { companies: [], baskets: [] }
    const companies = []
    for (const [symbol, r] of head.companies) {
        const w = winBooks(r)[0]
        if (w) companies.push({ symbol, book: w.book, p: w.p, part: r.part ?? null, behind: behindOf(w.paths) })
    }
    const members = new Map(head.themes.map(t => [t.code, t.members]))
    const baskets = []
    for (const r of head.rows.values()) {
        if (openBaskets.has(String(r.code))) continue
        for (const w of winBooks(r)) {
            baskets.push({ code: String(r.code), level: r.level, name: r.name, book: w.book, p: w.p, behind: behindOf(w.paths),
                ...(r.level === THEME_LEVEL ? { members: members.get(r.code) ?? [] } : {}) })
        }
    }
    const byP = (a, b) => b.p - a.p || String(a.symbol ?? a.code).localeCompare(String(b.symbol ?? b.code))
    return { companies: companies.sort(byP), baskets: baskets.sort(byP) }
}

/** What travels to Prometheus with a name (researchRun.networkOpening reads it). Pure. */
export function feedContext(send, head) {
    const kind = send.symbol ? 'company' : send.level === THEME_LEVEL ? 'theme' : 'industry'
    const subject = send.symbol ?? String(send.name ?? send.code).replace(/ \(theme\)$/, '')
    const window = send.book === 'long_term' ? 'far' : 'near'
    return {
        network: true,
        reason: `The situation network: ${kind === 'company' ? subject : `${kind} ${subject}`} to win (${Math.round(send.p * 100)}%, ${window})`,
        kind, subject, code: send.code ?? null, part: send.part ?? null, book: send.book, call: 'win', p: send.p,
        as_of: head.as_of, run_id: head.run_id, behind: send.behind,
    }
}

/** The basket codes with an OPEN part (an industry part's basket is `level:code`; a theme part carries its code). */
async function openBaskets(deps) {
    const db = await deps.db()
    const parts = await db.collection(PARTS).find({ status: 'open' }, { projection: { _id: 0, kind: 1, basket: 1, code: 1 } }).toArray()
    return new Set(parts.map(p => (p.kind === 'theme' ? p.code : p.kind === 'ind' ? String(p.basket ?? '').split(':').pop() : null)).filter(Boolean))
}

/**
 * The week's feed: plan, queue, research. → `{ ok, queued: [{ symbol, book, from }], skipped_full, research }`.
 * Never throws.
 */
export async function runFeed({ deps = _deps, max = MAX_NAMES, perBasket = PER_BASKET } = {}) {
    const queued = []
    let skippedFull = 0
    try {
        const head = await deps.head()
        if (!head) return { ok: false, reason: 'no run', queued, skipped_full: 0 }
        const plan = feedPlan(head, await openBaskets(deps))
        const covered = new Set([...(await deps.covered() ?? [])].map(up))
        const cutoff = deps.now() - REJECTED_DAYS * DAY
        const rejected = new Set(((await deps.listQueue({ status: 'rejected', limit: 1000 }).catch(() => [])) ?? [])
            .filter(r => Date.parse(r.updated_at ?? r.created_at ?? '') >= cutoff).map(r => up(r.symbol)))
        const taken = new Set(((await deps.listQueue({ status: ['queued', 'in_research'], limit: 1000 }).catch(() => [])) ?? []).map(r => up(r.symbol)))
        const free = (s) => !covered.has(s) && !rejected.has(s) && !taken.has(s)
        const send = async (symbol, s, from) => {
            if (queued.length >= max) { skippedFull++; return false }
            taken.add(symbol)
            const q = await deps.enqueue({ symbol, source: SOURCE, requestedBy: 'house', context: feedContext(s, head) })
            if (q?.ok && !q.duplicate) { queued.push({ symbol, book: s.book, from }); return true }
            return false
        }
        for (const c of plan.companies) if (free(up(c.symbol))) await send(up(c.symbol), c, 'company')
        for (const b of plan.baskets) {
            if (queued.length >= max) { skippedFull++; continue }
            let names
            try {
                names = b.level === THEME_LEVEL ? b.members.map(up)
                    : ((await deps.candidates(b.code, b.level, b.book, covered))?.rows ?? []).map(r => up(r.symbol))
            } catch (err) {
                logger.warn(LOG, 'one basket failed — the week goes on', { code: b.code, error: err.message })
                continue
            }
            let sent = 0
            for (const s of names) {
                if (sent >= perBasket) break
                if (free(s) && await send(s, b, b.code)) sent++
            }
        }
        const research = await deps.research(researchArgs(queued.map(q => q.symbol), deps))
        logger.info(LOG, 'feed', { companies: plan.companies.length, baskets: plan.baskets.length, queued: queued.length, skipped_full: skippedFull, research: research?.outcome })
        return { ok: true, queued, skipped_full: skippedFull, research }
    } catch (err) {
        logger.warn(LOG, 'feed stopped', { error: err.message, queued: queued.length })
        return { ok: false, reason: err.message, queued, skipped_full: skippedFull }
    }
}

/** The research pipe's arguments for the network's names (its own budget window, the house's research budget). */
function researchArgs(symbols, deps) {
    return { symbols, source: SOURCE, maxUsd: deps.maxUsd(), budgetSince: new Date(deps.now() - BUDGET_WINDOW_MS).toISOString() }
}

/**
 * The daily pick-up: the network's names still waiting from the last RESUME_WEEKS weeks — a busy run, a spent budget, a
 * restart — go back in line and are researched. → houseResearch's outcome. Never throws.
 */
export async function resumeFeed({ deps = _deps } = {}) {
    try {
        const since = new Date(deps.now() - RESUME_WEEKS * 7 * DAY).toISOString()
        const rows = (await deps.listQueue({ status: ['queued', 'in_research'], source: SOURCE, since, limit: 500 })) ?? []
        const symbols = [...new Set(rows.map(r => up(r.symbol)))]
        return await deps.resume(symbols, () => deps.research(researchArgs(symbols, deps)))
    } catch (err) {
        logger.warn(LOG, 'pick-up failed', { error: err.message })
        return { ok: false, outcome: 'error', detail: err.message }
    }
}
