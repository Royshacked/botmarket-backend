// HEATING UP · COOLING DOWN — THE HAND-IN CHECKED (docs/design/heating-cooling.md §4): only gathered contracts, once each,
// a direction and the case it is about, a plain line (For today's rules: no prices, no percentages, no house machinery —
// one shared check); the row's numbers (the odds then → now, since when) are filled from the block, never from him. Pure.

import { NUMBERS, MACHINERY } from '../today/model.js'

export const DIRS = Object.freeze(['heating', 'cooling'])
const str = (x, max = 400) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null)
const fin = (x) => Number.isFinite(x)

/** The line users read → null when fine, else the reason. Pure. */
export function lineProblem(line) {
    if (!line) return 'the line users read is missing'
    if (NUMBERS.test(line)) return 'no prices or percentages in the line — the row writes the numbers beside it'
    const m = line.match(MACHINERY)
    return m ? `"${m[0]}" is not for users — plain words, never how the house works` : null
}

/** How far odds may move AGAINST the direction he gives (noise): flat odds with a case building may still heat (§3). */
export const AGAINST = 0.02
const pc = (p) => `${Math.round(p * 100)}%`

/**
 * The direction against the measured move → the reason, else null. His judgement decides whether a move is real and how
 * it ranks; it cannot call a rise cooling (the first live run, 2026-12-08: a group whose odds to lose went 65% → 97% was
 * listed as cooling, a setup whose chance fell as heating). Refused only when BOTH the move since `then` and the latest
 * step (`prev` → now) go against him: a case that rose and has now turned (30% → 80% → 60%) is his to call cooling
 * (Roy, 2026-12-08: "that's why we have judgement"). Pure.
 */
export function againstMove(dir, m, what) {
    if (!m || !fin(m.now) || !fin(m.then)) return null
    const sign = dir === 'heating' ? -1 : 1
    const against = (from) => !fin(from) || sign * (m.now - from) > AGAINST
    if (!against(m.then) || (fin(m.prev) && !against(m.prev))) return null
    return `its ${what} went ${pc(m.then)} → ${pc(m.now)} since ${m.since}${fin(m.prev) && m.prev !== m.then ? ` (${pc(m.prev)} the read before)` : ''}: that case got ${dir === 'heating' ? 'weaker — cooling' : 'stronger — heating'}, or leave it out`
}

/** The read before the latest in a path → its value, else null. */
const prevOf = (path, at) => { const p = path.length > 1 ? at(path.at(-2)) : null; return fin(p) ? p : null }

/** A group's odds then → now on the case's side (`win` | `lose`) and window. Pure. */
export function groupMove(b, window, side) {
    const at = (w) => w?.[window]?.[side === 'win' ? 'p_win' : 'p_lose']
    const first = b.path.find(p => fin(at(p)))
    return { now: fin(at(b)) ? at(b) : null, then: first && first !== b.path.at(-1) ? at(first) : null, since: first && first !== b.path.at(-1) ? first.as_of : null, prev: prevOf(b.path, at) }
}

/** A company's odds then → now for a horizon: the trade's, and its setup's best plan (`setup` when it rides). Pure. */
export function companyMove(b, key) {
    const h = b.horizons.find(x => x.key === key)
    const firstTrade = b.path.find(p => p.horizons.some(x => x.key === key && x.verdict === h?.verdict && fin(x.odds)))
    const tradeThen = firstTrade && firstTrade !== b.path.at(-1) ? firstTrade.horizons.find(x => x.key === key && x.verdict === h.verdict).odds : null
    const sNow = b.setup?.now?.find(x => x.key === key)?.odds ?? null
    const firstSetup = b.setup?.path?.find(p => p.horizons.some(x => x.key === key && fin(x.odds)))
    const setupThen = firstSetup && firstSetup !== b.setup.path.at(-1) ? firstSetup.horizons.find(x => x.key === key).odds : null
    const tradeAt = (p) => p.horizons.find(x => x.key === key && x.verdict === h?.verdict)?.odds
    return { now: h?.odds ?? null, then: tradeThen, since: tradeThen != null ? firstTrade.on : null, prev: prevOf(b.path, tradeAt),
        setup: b.setup ? { now: sNow, then: setupThen, since: setupThen != null ? firstSetup.on : null, prev: prevOf(b.setup.path, (p) => p.horizons.find(x => x.key === key)?.odds) } : null }
}

/**
 * The GROUPS hand-in `{ heating: [{ key, window, side, line }], cooling: [...], none_why }` → `{ ok, value: { items,
 * none_why } }` or `{ ok: false, reason }`. `side`: the case the move is about — "win" (the group doing well) or "lose";
 * heating = that case getting stronger. Pure.
 */
export function checkGroups(draft, { blocks }) {
    const byKey = new Map(blocks.map(b => [b.key, b]))
    const seen = new Set(), items = []
    for (const dir of DIRS) {
        for (const [i, x] of (Array.isArray(draft?.[dir]) ? draft[dir] : []).entries()) {
            const at = `${dir} ${i + 1}`
            const b = byKey.get(String(x?.key ?? '').trim())
            if (!b) return { ok: false, reason: `${at}: ${x?.key ?? '(no key)'} is not one of the groups — use the code after "##"` }
            if (seen.has(b.key)) return { ok: false, reason: `${at}: ${b.name} is listed twice — once, in one direction` }
            seen.add(b.key)
            if (!['near', 'far'].includes(x.window)) return { ok: false, reason: `${at} (${b.name}): window is "near" or "far"` }
            if (!['win', 'lose'].includes(x.side)) return { ok: false, reason: `${at} (${b.name}): side is "win" or "lose" — the case that is heating or cooling` }
            const move = groupMove(b, x.window, x.side)
            const against = againstMove(dir, move, `${x.window} odds to ${x.side}`)
            if (against) return { ok: false, reason: `${at} (${b.name}): ${against}` }
            const line = str(x.line)
            const p = lineProblem(line)
            if (p) return { ok: false, reason: `${at} (${b.name}): ${p}` }
            items.push({ dir, rank: items.filter(y => y.dir === dir).length + 1, kind: b.kind, key: b.key, name: b.name, window: x.window, side: x.side, line,
                move, near: b.near, far: b.far })
        }
    }
    return checkedOrWhy(items, draft)
}

/**
 * The COMPANIES hand-in `{ heating: [{ symbol, horizon, what, line }], cooling: [...], none_why }` → as checkGroups.
 * `what`: "trade", "setup" or "both" — what is heating or cooling (a setup can, Roy 2026-12-08). The case is the
 * horizon's verdict: a SELL getting stronger heats. Pure.
 */
export function checkCompanies(draft, { blocks }) {
    const bySym = new Map(blocks.map(b => [b.symbol, b]))
    const seen = new Set(), items = []
    for (const dir of DIRS) {
        for (const [i, x] of (Array.isArray(draft?.[dir]) ? draft[dir] : []).entries()) {
            const at = `${dir} ${i + 1}`
            const sym = String(x?.symbol ?? '').toUpperCase().trim()
            const b = bySym.get(sym)
            if (!b) return { ok: false, reason: `${at}: ${sym || '(no symbol)'} is not one of the companies` }
            if (seen.has(sym)) return { ok: false, reason: `${at}: ${sym} is listed twice — once, in one direction` }
            seen.add(sym)
            const h = b.horizons.find(y => y.key === x.horizon)
            if (!h) return { ok: false, reason: `${at} (${sym}): horizon ${x?.horizon ?? '(none)'} is not one of its (${b.horizons.map(y => y.key).join(', ')})` }
            if (!['trade', 'setup', 'both'].includes(x.what)) return { ok: false, reason: `${at} (${sym}): what is "trade", "setup" or "both"` }
            if (x.what !== 'trade' && !b.setup) return { ok: false, reason: `${at} (${sym}): it has no setup — what is "trade"` }
            const move = companyMove(b, h.key)
            const against = (x.what !== 'setup' ? againstMove(dir, move, `trade's odds (${h.verdict.toUpperCase()})`) : null)
                ?? (x.what !== 'trade' ? againstMove(dir, move.setup, 'setup\'s chance to fill and reach its target') : null)
            if (against) return { ok: false, reason: `${at} (${sym}): ${against}` }
            const line = str(x.line)
            const p = lineProblem(line)
            if (p) return { ok: false, reason: `${at} (${sym}): ${p}` }
            items.push({ dir, rank: items.filter(y => y.dir === dir).length + 1, kind: 'company', key: sym, symbol: sym, horizon: h.key, what: x.what, line,
                verdict: h.verdict, ends_on: h.ends_on, pt: h.pt, odds: h.odds, price: b.price, price_on: b.price_on, move })
        }
    }
    return checkedOrWhy(items, draft)
}

function checkedOrWhy(items, draft) {
    if (items.length) return { ok: true, value: { items, none_why: null } }
    const why = str(draft?.none_why, 600)
    return why ? { ok: true, value: { items: [], none_why: why } } : { ok: false, reason: 'nothing listed: say why nothing is heating or cooling (none_why), or list them' }
}
