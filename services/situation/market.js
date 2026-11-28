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
    const lines = [], gaps = []
    for (const m of MARKET) {
        try {
            const bars = (await _deps.bars(m.symbol, Date.parse(`${fromDay}T00:00:00Z`), now.getTime())).filter(b => b.close > 0).sort((a, b) => a.date.localeCompare(b.date))
            if (bars.length < 2) { gaps.push(`${m.symbol}: no bars`); continue }
            lines.push({ _id: `${MARKET_LEVEL}:${m.code}`, dates: bars.map(b => b.date), levels: bars.map(b => b.close) })
        } catch (err) { gaps.push(`${m.symbol}: ${err.message}`) }
    }
    return { lines, gaps }
}
