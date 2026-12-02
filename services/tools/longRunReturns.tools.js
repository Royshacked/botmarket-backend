/**
 * `get_long_run_returns` — the house's long-run expected returns by asset class (docs/design/atlas-on-network.md §3, §10
 * step 2; services/longRunReturns.service.js), as text for Atlas: what the STRATEGIC CORE of a long book is built from.
 * UNBOUND — no userId: the numbers are the market's. READ-ONLY.
 */
import { makeToolHandler } from '../agentUtils.js'
import { longRunReturns, CAPE_NORMAL_SINCE, REVERSION_SHARE, HORIZON_YEARS } from '../longRunReturns.service.js'

const LOG = '[longRunReturns.tools]'

export const LONG_RUN_TOOL_SPEC = {
    get_long_run_returns: `The house's LONG-RUN EXPECTED RETURNS — a year over the next ${HORIZON_YEARS} years, nominal, by asset class: cash, Treasuries, TIPS, investment-grade and high-yield bonds, US large caps (building blocks: cash paid to holders + real growth + inflation + a valuation change, with its range and a check) and US small caps (low confidence). Computed by code from today's yields, the house's own company statements and Shiller's CAPE. Use it for the STRATEGIC CORE of a book of a year or more — the asset mix and the equity share inside the mandate — never for a swing book's timing (that is the house's forecast, get_forecast). Give the numbers as the house's, with the date; then cross-check them against the published long-run estimates (J.P. Morgan's Long-Term Capital Market Assumptions, Vanguard, BlackRock) via web_search, citing each with its date, and where ours differs by more than about 2 points, say why — usually the valuation term. Never a promise of any one year's return. No arguments.`,
}

// Half-up on the PERCENT, past float noise: (0.0215 * 100).toFixed(1) is "2.1" — the blocks then did not add up on the page.
const fix = (x, d) => (Math.round(Math.abs(x) * 100 * 10 ** d * (1 + 1e-12)) / 10 ** d).toFixed(d)
const pct = (x, d = 1) => (Number.isFinite(x) ? `${x < 0 ? '−' : ''}${fix(x, d)}%` : 'n/a')
const sgn = (x, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${fix(x, d)}%` : 'n/a')
const pts = (x) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${fix(x, 1)} points` : 'n/a')

/** The large-cap row's blocks in words. Pure. */
function largeLine(r, valuation) {
    const b = r.blocks
    if (!b) return `- ${r.name}: n/a — the house's market yields are not in (see NOT READ below); use the published estimates.`
    const s = r.set ?? {}
    // Two decimals on this line: its parts are summed by the reader.
    const cash = `cash paid to holders ${pct(b.parts.cash_yield, 2)} (dividends ${pct(s.dividend_yield, 2)} + net buybacks ${pct(s.buyback_yield, 2)})`
    const blocks = `${cash} + real growth ${pct(b.parts.real_growth, 2)} + inflation ${pct(b.parts.inflation, 2)}`
    const normal = valuation?.cape_medians?.[`since_${CAPE_NORMAL_SINCE}`]
    const half = REVERSION_SHARE === 0.5 ? 'halfway' : `${Math.round(REVERSION_SHARE * 100)}% of the way`
    const head = b.expected !== null
        ? `- ${r.name}: ${pct(b.expected, 2)} = ${blocks} ${sgn(b.parts.valuation, 2)} valuation (CAPE ${valuation.cape.toFixed(1)} moving ${half} to ${normal.toFixed(1)}, its median since ${CAPE_NORMAL_SINCE}, over ${HORIZON_YEARS} years; Shiller's data to ${valuation.as_of}).`
        : `- ${r.name}: ${pct(b.range.no_reversion, 2)} BEFORE valuation = ${blocks}. The valuation term is missing (no Shiller data yet) — say the figure is before any change in valuation, and lean on the published estimates.`
    const range = b.range.full_reversion !== null ? `  Range: ${pct(b.range.no_reversion)} if valuations hold, ${pct(b.range.full_reversion)} if the CAPE returns all the way to ${normal.toFixed(1)}.` : null
    const check = b.check !== null
        ? `  Check: the earnings yield ${pct(s.earnings_yield)} + inflation = ${pct(b.check)}, against ${pct(b.range.no_reversion)} before valuation — ${b.flagged ? `APART by ${pts(b.check_gap)}: say so; one of the blocks may be off` : 'they agree'}.`
        : null
    const data = `  From ${s.n} of the ${s.n + leftCount(s.left_out)} largest companies${leftWords(s.left_out)}${s.as_of ? ` (their statements as of ${s.as_of})` : ''}.`
    return [head, range, check, data].filter(Boolean).join('\n')
}

// The engine's gates (aether-engine fundamentals/market_yields.py) in words.
const LEFT_WORDS = Object.freeze({ bad_data: 'as bad data', implausible: 'with implausible figures', unfilled: 'with a quarter not filled in',
    short: 'without four quarters in a row', no_statements: 'with no statements', no_market_cap: 'with no market cap' })
const leftCount = (left) => Object.values(left ?? {}).reduce((a, b) => a + b, 0)
/** "; 8 left out with a quarter not filled in, 4 …" — or ''. Pure. */
export function leftWords(left) {
    const parts = Object.entries(left ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${LEFT_WORDS[k] ?? k}`)
    return parts.length ? `; left out: ${parts.join(', ')}` : ''
}

/** The read as text. Pure. */
export function formatLongRun(v) {
    if (!v?.rows?.length) return `The long-run returns could not be read just now${v?.gaps?.length ? ` (${v.gaps.join('; ')})` : ''}. Use the published estimates via web_search, and say so.`
    const lines = v.rows.map(r => {
        if (r.key === 'us_large') return largeLine(r, v.valuation)
        const val = Number.isFinite(r.expected) ? pct(r.expected) : 'n/a'
        const set = r.set ? ` (${r.set.n} companies${leftWords(r.set.left_out)})` : ''
        return `- ${r.name}: ${val} — ${r.how}${set}${r.as_of ? ` (${r.as_of})` : ''}.`
    })
    return [
        `THE HOUSE'S LONG-RUN EXPECTED RETURNS — a year over the next ${HORIZON_YEARS} years, nominal, as of ${v.as_of}. Estimates from today's prices and yields, not a forecast of any one year; not advice.`,
        ...lines,
        Number.isFinite(v.equity_premium) ? `EQUITY PREMIUM (US large caps over the 10-year): ${pts(v.equity_premium)}.` : null,
        `THE CORE'S ETFs — each class is held through one, placeable in the CORE without the house's coverage (the only exemption): ${v.rows.filter(r => r.etf).map(r => `${r.name.replace(/ \(.*\)$/, '')} ${r.etf}`).join(' · ')}.`,
        "CROSS-CHECK when you can: the published long-run estimates (J.P. Morgan, Vanguard, BlackRock) via web_search, each with its date. When your search cannot reach them, say these are the house's figures alone — never hold the build for it.",
        v.gaps?.length ? `NOT READ: ${v.gaps.join('; ')}.` : null,
    ].filter(Boolean).join('\n')
}

const _deps = { read: () => longRunReturns() }

/** @returns {{ get_long_run_returns: Function }} */
export function makeLongRunHandlers(deps = _deps) {
    return {
        get_long_run_returns: makeToolHandler('get_long_run_returns', async () => formatLongRun(await deps.read()),
            (err) => `Could not read the long-run returns: ${err.message}`, LOG),
    }
}
