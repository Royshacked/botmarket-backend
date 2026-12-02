// The HOUSE's industry limit on a book (docs/design/pythia-assessment.md §10, build step 7; Roy, 2026-10-11).
// One mechanism for both places Atlas commits money — constructing a book (portfolio.agent `_sizePlan`) and adding
// a name to one (portfolioRebalance `_addItem`):
//
//   • INDUSTRY CAP no GICS SUB-INDUSTRY holds more than a third of the book; the excess goes to the other
//                  industries in proportion, and what cannot go anywhere stays in cash
//
// Clamped in CODE, not asked of the model. A name the engine never classified has no industry: it is not capped.
// (The hype brake and the AVOID flag, both read off Pythia's verdicts, were deleted on 2026-12-02 —
// atlas-on-network.md §10 step 10.)

import { readCompaniesBySymbol } from '../api/strategy/industryData.service.js'
import { logger } from './logger.service.js'

const LOG = '[industryLimits]'
export const INDUSTRY_CAP = 1 / 3

const _pct = (v) => `${Math.round(v * 100)}%`

/**
 * A mandate that IS one industry (Roy, 2026-10-11: "let a single-industry mandate override the cap") — the user said
 * so, and Atlas recorded it as `concentration: "single_industry"`. Pure.
 */
export function isSingleIndustry(mandate) {
    return mandate?.concentration === 'single_industry'
}

/**
 * The share of the book that must sit in ONE sub-industry before a single-industry mandate lifts the cap (code review
 * 2026-10-11: the mandate field is written by the model, so the book itself has to bear it out — an ordinary book
 * with the flag keeps its cap).
 */
export const SINGLE_INDUSTRY_MIN = 0.8

/** The largest share of `total` any one sub-industry holds in these weights. Pure. */
export function topIndustryShare(items, bySymbol = {}) {
    const total = items.reduce((s, i) => s + (i.weight > 0 ? i.weight : 0), 0)
    if (!(total > 0)) return 0
    const by = new Map()
    for (const i of items) {
        const c = bySymbol[String(i.asset ?? '').toUpperCase()]?.code
        if (c && i.weight > 0) by.set(c, (by.get(c) ?? 0) + i.weight)
    }
    return Math.max(0, ...by.values()) / total
}

/**
 * The cap for this book: none when the mandate is single-industry AND the book is (≥ SINGLE_INDUSTRY_MIN in one
 * sub-industry), else INDUSTRY_CAP. → `{ cap, note }`, `note` saying why a flag was not honoured. Pure.
 */
export function capFor(mandate, items, bySymbol = {}) {
    if (!isSingleIndustry(mandate)) return { cap: INDUSTRY_CAP, note: null }
    const top = topIndustryShare(items, bySymbol)
    if (top >= SINGLE_INDUSTRY_MIN - 1e-9) return { cap: Infinity, note: 'Industry cap off: the mandate is a single-industry book.' }
    return { cap: INDUSTRY_CAP, note: `The mandate says single-industry, but no industry holds ${_pct(SINGLE_INDUSTRY_MIN)} of this book (the largest ${_pct(top)}) — the cap stays.` }
}

/**
 * Apply the cap to weights. Pure. `items`: `[{ asset, weight }]` (weights > 0, any sum); `bySymbol`: the
 * industryClassification shape (`{ SYM: { code, name } }`). The output weights sum to the input's total minus what
 * had to stay in cash. → `{ weights: [number], cash, notes: [string], capped: [code] }`.
 */
export function applyIndustryLimits(items, bySymbol = {}, { cap = INDUSTRY_CAP } = {}) {
    const total = items.reduce((s, i) => s + (i.weight > 0 ? i.weight : 0), 0)
    const notes = []
    if (!(total > 0)) return { weights: items.map(() => 0), cash: 0, notes, capped: [] }
    const info = items.map(i => bySymbol[String(i.asset ?? '').toUpperCase()] ?? null)
    let w = items.map(i => (i.weight > 0 ? i.weight : 0))

    // Industry cap, water-filled: cap the heaviest sub-industry, hand its excess to the uncapped classified ones,
    // repeat. Unclassified names take a share of the excess too but are never capped. What no one can take is cash.
    const key = (k) => info[k]?.code ?? null
    const capped = new Set()
    const capAbs = cap * total
    for (let guard = 0; Number.isFinite(capAbs) && guard < items.length + 1; guard++) {
        const byCode = new Map()
        w.forEach((x, k) => { const c = key(k); if (c) byCode.set(c, (byCode.get(c) ?? 0) + x) })
        const over = [...byCode.entries()].filter(([c, s]) => s > capAbs + 1e-12 && !capped.has(c))
        if (!over.length) break
        let excess = 0
        for (const [c, s] of over) {
            const f = capAbs / s
            w = w.map((x, k) => (key(k) === c ? x * f : x))
            excess += s - capAbs
            capped.add(c)
        }
        const takers = w.map((x, k) => (x > 0 && !capped.has(key(k)) ? k : -1)).filter(k => k >= 0)
        const room = takers.reduce((s, k) => s + w[k], 0)
        if (room > 0) w = w.map((x, k) => (takers.includes(k) ? x + excess * x / room : x))
    }
    const invested = w.reduce((a, b) => a + b, 0)
    const cash = Math.max(0, total - invested)
    for (const c of capped) {
        const name = info.find(v => v?.code === c)?.name ?? c
        notes.push(`Industry cap: ${name} held to a third of the book.`)
    }
    if (cash > 1e-9) notes.push(`${_pct(cash / total)} left in cash — too few industries to spread it without passing the cap.`)

    return { weights: w, cash, notes, capped: [...capped] }
}

/**
 * The industry of each symbol, CLASSIFICATION ONLY → `{ SYM: { code, name, sector, assessment: null } }` (Roy, 2026-11-28:
 * Atlas's Pythia reads switched off — she sleeps, forecast-view.md §5). The industry CAP needs only the code.
 */
export async function industryClassification(symbols) {
    const cos = await readCompaniesBySymbol(symbols)
    return Object.fromEntries(Object.entries(cos).map(([s, c]) => [s, { code: c.sub_code ?? null, name: c.sub_industry ?? null, sector: c.sector ?? null, assessment: null }]))
}

const _deps = { views: (symbols) => industryClassification(symbols) }
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The industries of these symbols, or {} when the read fails — a limit that cannot read the industries does not
 * apply (and says so in the log) rather than blocking a book.
 */
export async function industriesFor(symbols, deps = _deps) {
    try {
        return await deps.views(symbols)
    } catch (err) {
        logger.warn(LOG, 'industries not read — limits not applied', err.message)
        return {}
    }
}

/**
 * The cap on ONE name added to a book by WEIGHT — an edit-mode add (`POST /api/trade-ideas` with a portfolioId),
 * where the book has no live value yet and its siblings carry ratios (code review 2026-10-11: those adds bypassed
 * every limit). `siblings`: `[{ asset, allocationRatio }]` of the book's open ideas. → `{ ok: true, allocationRatio,
 * notes }` or `{ ok: false, reason: 'industry_cap', detail }`. Pure.
 */
export function limitAddByRatio(spec, siblings, bySymbol = {}, { mandate = null } = {}) {
    const asset = String(spec?.asset ?? '').toUpperCase()
    const mine = bySymbol[asset]
    const notes = []
    let ratio = Number(spec?.allocationRatio) > 0 ? Number(spec.allocationRatio) : null
    if (!mine?.code || ratio == null) return { ok: true, allocationRatio: ratio, notes }
    const book = (siblings ?? []).map(s => ({ asset: s.asset, weight: Number(s.allocationRatio) || 0 })).concat([{ asset, weight: ratio }])
    if (capFor(mandate, book, bySymbol).cap === Infinity) return { ok: true, allocationRatio: ratio, notes }
    const total = book.reduce((s, i) => s + (i.weight > 0 ? i.weight : 0), 0) || 1
    const already = book.slice(0, -1).filter(s => bySymbol[String(s.asset).toUpperCase()]?.code === mine.code).reduce((s, i) => s + i.weight, 0)
    const room = INDUSTRY_CAP * total - already
    if (room <= 1e-9) return { ok: false, reason: 'industry_cap', detail: `${mine.name ?? mine.code} already holds a third of the book` }
    if (ratio > room) { ratio = room; notes.push(`Industry cap: ${asset} cut to keep ${mine.name ?? mine.code} at a third of the book.`) }
    return { ok: true, allocationRatio: ratio, notes }
}
