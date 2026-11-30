// THE MARKET (situation-network-layers.md §8.7 1; Roy, 2026-11-28). Three targets beside the industries and the themes —
// the S&P 500, the Nasdaq-100 and the Russell 2000, as their ETFs — mapped by the same call, scored over every path and
// called by the same rule. Unlike an industry (graded against the average industry), the market is graded against CASH:
// a call's own return, a lose call's minus it, at 63 and 126 trading days — its own series beside the verdict, never
// in it. Lines from the router's daily bars (the engine keeps none for ETFs), read when a call is old enough to grade.

/** The level the market targets carry among the scored rows. */
export const MARKET_LEVEL = 'market'

/** The three, each with what it holds and what it leans on (the mapping reads it). */
export const MARKET = Object.freeze([
    { code: 'M_SPY', symbol: 'SPY', name: 'S&P 500 (SPY)', what: 'the 500 largest US companies, weighted by size: the US stock market as a whole; about a third in a handful of mega-cap tech names.' },
    { code: 'M_QQQ', symbol: 'QQQ', name: 'Nasdaq-100 (QQQ)', what: 'the 100 largest Nasdaq companies outside finance: large tech and growth, AI spending and chips, long-duration and so rate-sensitive; about half in a few mega-caps.' },
    { code: 'M_IWM', symbol: 'IWM', name: 'Russell 2000 (IWM)', what: 'about 2,000 small US companies: domestic sales, more floating-rate and high-yield debt, sensitive to rates, credit conditions and US growth; many regional banks.' },
])

export const isMarketCode = (code) => /^M_[A-Z]+$/.test(String(code ?? ''))

/** The market as mapping and scoring targets (the shape of an industry's row). Pure. */
export function marketTargets() {
    return MARKET.map(m => ({ basket: `${MARKET_LEVEL}:${m.code}`, level: MARKET_LEVEL, code: m.code, name: m.name, sens: null, reactions: [], market: { symbol: m.symbol, what: m.what } }))
}

/** The targets with the market added (each once). Pure. */
export function withMarket(targets = []) {
    const have = new Set(targets.map(t => t.code))
    return [...targets, ...marketTargets().filter(t => !have.has(t.code))]
}

// THE SECTORS AS ROWS (situation-network-coverage.md §5, Roy 2026-11-30). The 11 GICS sectors, as their SPDR ETFs,
// scored like the market: mapped DIRECTLY by the mapping step (a sector-wide effect — "rates up hurts Real Estate as a
// whole"), never summed from their industries (a sum of odds is not odds). Graded like a theme: its own series against
// the industries' average, and against cash beside. A sector call opens no company part (its industries' do).
export const SECTOR_LEVEL = 'sector'
export const SECTOR_ROWS = Object.freeze([
    { code: 'S_10', gics: '10', symbol: 'XLE', name: 'Energy (sector)', what: 'oil and gas producers, refiners, pipelines and services: crude and gas prices, OPEC+, drilling budgets.' },
    { code: 'S_15', gics: '15', symbol: 'XLB', name: 'Materials (sector)', what: 'chemicals, metals and mining, construction materials, packaging: global industrial demand, China, the dollar, input costs.' },
    { code: 'S_20', gics: '20', symbol: 'XLI', name: 'Industrials (sector)', what: 'aerospace and defense, machinery, transport, building products, services: capex, defense budgets, freight, the cycle.' },
    { code: 'S_25', gics: '25', symbol: 'XLY', name: 'Consumer Discretionary (sector)', what: 'retail, autos, homebuilders, hotels and leisure; heavy in Amazon and Tesla: consumer spending, jobs, rates, tariffs.' },
    { code: 'S_30', gics: '30', symbol: 'XLP', name: 'Consumer Staples (sector)', what: 'food, beverages, household goods, tobacco, grocers: defensive, input costs and pricing power, GLP-1 demand.' },
    { code: 'S_35', gics: '35', symbol: 'XLV', name: 'Health Care (sector)', what: 'pharma, biotech, devices, insurers, providers: drug pricing, Medicare and Medicaid policy, approvals.' },
    { code: 'S_40', gics: '40', symbol: 'XLF', name: 'Financials (sector)', what: 'banks, insurers, asset managers, exchanges, payments: the yield curve, credit losses, capital rules, deal flow.' },
    { code: 'S_45', gics: '45', symbol: 'XLK', name: 'Information Technology (sector)', what: 'semiconductors, software, hardware; heavy in a few mega-caps: AI spending, chip export rules, rates.' },
    { code: 'S_50', gics: '50', symbol: 'XLC', name: 'Communication Services (sector)', what: 'Alphabet and Meta, telecoms, media and games: advertising, AI spending, regulation and antitrust.' },
    { code: 'S_55', gics: '55', symbol: 'XLU', name: 'Utilities (sector)', what: 'electric, gas and water utilities, power producers: rates, power demand from data centres, regulation.' },
    { code: 'S_60', gics: '60', symbol: 'XLRE', name: 'Real Estate (sector)', what: 'REITs and real-estate services: long rates, occupancy and rents, credit for property.' },
])
export const isSectorRowCode = (code) => /^S_\d{2}$/.test(String(code ?? ''))

// A sector's NAME (FMP's or GICS's) → its GICS code. Moved from Echo's returns (echoReturns.service) with sectorEtf when
// Echo was deleted (2026-11-30); the fund now comes from SECTOR_ROWS, the same GICS → SPDR table.
const SECTOR_GICS = Object.freeze({
    energy: '10', 'basic materials': '15', materials: '15', industrials: '20', 'consumer cyclical': '25', 'consumer discretionary': '25',
    'consumer defensive': '30', 'consumer staples': '30', healthcare: '35', 'health care': '35', 'financial services': '40', financials: '40',
    technology: '45', 'information technology': '45', 'communication services': '50', utilities: '55', 'real estate': '60',
})
/** The SPDR fund for a sector name (FMP's or GICS's), or null — Prometheus's calls' sector yardstick. Pure. */
export function sectorEtf(sector) {
    const gics = SECTOR_GICS[String(sector ?? '').trim().toLowerCase()]
    return gics ? SECTOR_ROWS.find(s => s.gics === gics)?.symbol ?? null : null
}

/**
 * The sectors as mapping and scoring targets (the shape of an industry's row). `sens`: `{ S_10: sensitivities }` from
 * their ETFs (exposure.buildExposures' `sector_sens`), the mapping's evidence. Pure.
 */
export function sectorTargets(sens = {}) {
    return SECTOR_ROWS.map(s => ({ basket: `${SECTOR_LEVEL}:${s.code}`, level: SECTOR_LEVEL, code: s.code, name: s.name, sens: sens?.[s.code] ?? null, reactions: [], sector: { gics: s.gics, symbol: s.symbol, what: s.what } }))
}

/** The targets with the sectors added (each once), with their ETFs' sensitivities when given. Pure. */
export function withSectors(targets = [], sens = {}) {
    const have = new Set(targets.map(t => t.code))
    return [...targets, ...sectorTargets(sens).filter(t => !have.has(t.code))]
}

/** A level that is an INDEX row (the market, a sector) rather than an industry basket. */
export const isIndexLevel = (level) => level === MARKET_LEVEL || level === SECTOR_LEVEL

const _deps = {
    bars: async (symbol, fromMs, toMs) => {
        const { getTickerAggregates } = await import('../../providers/candles.provider.js')
        const bars = await getTickerAggregates(symbol, { timeSpan: 'day', multiplier: 1, from: fromMs, to: toMs })
        // The router's bars are stamped in SECONDS (FMP), milliseconds elsewhere: both read (as themes.js).
        return (bars ?? []).map(b => ({ date: new Date(b.timestamp < 1e12 ? b.timestamp * 1000 : b.timestamp).toISOString().slice(0, 10), close: b.close }))
    },
}
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The market's lines from `fromDay` to now → `{ lines: [{ _id: 'market:M_SPY', dates, levels }], gaps }` (the shape of
 * industry_index, for scorecard.sides). A symbol without bars is a named gap. Never throws.
 */
export async function marketIndex(fromDay, now = new Date()) {
    return etfLines(MARKET, MARKET_LEVEL, fromDay, now)
}

/** The sectors' lines (their ETFs), ids `sector:S_10`… — the shape of marketIndex. Never throws. */
export async function sectorIndex(fromDay, now = new Date()) {
    return etfLines(SECTOR_ROWS, SECTOR_LEVEL, fromDay, now)
}

async function etfLines(list, level, fromDay, now) {
    const lines = [], gaps = []
    for (const m of list) {
        try {
            const bars = (await _deps.bars(m.symbol, Date.parse(`${fromDay}T00:00:00Z`), now.getTime())).filter(b => b.close > 0).sort((a, b) => a.date.localeCompare(b.date))
            if (bars.length < 2) { gaps.push(`${m.symbol}: no bars`); continue }
            lines.push({ _id: `${level}:${m.code}`, dates: bars.map(b => b.date), levels: bars.map(b => b.close) })
        } catch (err) { gaps.push(`${m.symbol}: ${err.message}`) }
    }
    return { lines, gaps }
}
