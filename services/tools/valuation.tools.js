// Analyst valuation tools (P2) — expose the consensus feeds + the deterministic valuation.engine as
// agent tools. get_consensus = the qualitative "what the Street thinks" read (the variant-perception
// anchor). compute_valuation = OUR price target from a justified multiple × a forward metric, with the
// GAP vs the Street. The agent supplies the judgment (which multiple, whose estimate); these tools
// supply the data + the math. Pure formatters are exported for tests.

import { getAnalystEstimates, getPriceTargetConsensus, getGradesConsensus, getGradesHistorical, getHistoricalMultiples, getFinancialSnapshot, getPeerMultiples } from '../../providers/fmp.provider.js'
import { computeValuation, computeEventDelta, VALUATION_METHODS } from '../valuation.engine.js'
import { fetchLastPrice } from '../lastPrice.service.js'
import { makeToolHandler } from '../agentUtils.js'

const LOG = '[valuationTools]'

// forward-metric field (on an estimates row) per valuation method.
const _FWD_FIELD = { pe: 'eps', ev_sales: 'revenue', ev_ebitda: 'ebitda' }

const _money = v => {
    if (!Number.isFinite(v)) return 'n/a'
    const a = Math.abs(v)
    if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`
    if (a >= 1e6) return `$${(v / 1e6).toFixed(0)}M`
    return `$${v.toFixed(0)}`
}
const _sign = n => (n >= 0 ? '+' : '')

// ─── pure formatters ─────────────────────────────────────────────────────────
/** Net rating score of a grades-historical row: (strong_buy+buy) − (sell+strong_sell). */
function _netGrade(r) { return (r.strong_buy + r.buy) - (r.sell + r.strong_sell) }

function _revisionTrend(gradesHist) {
    const h = Array.isArray(gradesHist) ? gradesHist.filter(Boolean) : []
    if (h.length < 2) return 'n/a'
    const newest = _netGrade(h[0]), oldest = _netGrade(h[h.length - 1])   // gradesHist is newest-first
    if (newest > oldest) return 'improving (ratings migrating UP — bullish revision)'
    if (newest < oldest) return 'deteriorating (ratings migrating DOWN)'
    return 'stable'
}

export function formatConsensus(sym, { estimates, pt, grades, gradesHist } = {}) {
    const S = String(sym || '').toUpperCase().trim()
    const lines = [`Street consensus for ${S}:`]
    // The years AHEAD, not one (Roy, 2026-12-03: in December FY2026 — four weeks left — was the only year shown) and the
    // next twelve months the valuation runs on.
    const next = estimates?.next
    const bits = (r) => [r.eps != null ? `EPS ${_r2(r.eps)}` : null, r.revenue != null ? `Revenue ${_money(r.revenue)}` : null, r.ebitda != null ? `EBITDA ${_money(r.ebitda)}` : null].filter(Boolean).join(', ') || 'n/a'
    if (next) {
        const listed = (estimates.rows ?? []).filter(r => r.date >= next.date).slice(0, ESTIMATE_YEARS)
        const ahead = listed.length ? listed : [next]
        const ntm = estimates.ntm
        lines.push('- Estimates by fiscal year:')
        for (const r of ahead) lines.push(`  - FY${r.fy}${r === next && ntm?.days_left != null ? ` (ends in ${ntm.days_left} days)` : ''}: ${bits(r)}${r.num_analysts ? ` [${r.num_analysts} analysts]` : ''}`)
        if (ntm && ntm.fy1) lines.push(`  - Next 12 months (${Math.round(ntm.w0 * 100)}% FY${ntm.fy0} + ${100 - Math.round(ntm.w0 * 100)}% FY${ntm.fy1}): ${bits(ntm)} — what compute_valuation uses`)
    } else lines.push('- Estimates: none available')
    lines.push(pt && pt.consensus != null ? `- Price target: consensus ${pt.consensus}${pt.low != null && pt.high != null ? ` (range ${pt.low}–${pt.high})` : ''}` : '- Price target: none')
    if (grades?.rating) {
        const c = grades.counts
        lines.push(`- Rating: ${grades.rating} — SB${c.strong_buy}/B${c.buy}/H${c.hold}/S${c.sell}/SS${c.strong_sell}`)
    } else lines.push('- Rating: none')
    lines.push(`- Revision trend: ${_revisionTrend(gradesHist)}`)
    return lines.join('\n')
}

/** The fiscal years of estimates get_consensus shows (the year ending next and the ones after). */
export const ESTIMATE_YEARS = 3
const _r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v)
/** The forward label: the next twelve months' blend, or the fiscal year. Pure. */
export const fwdLabel = (ntm, next) => (ntm?.fy1 ? `next 12 months, ${Math.round(ntm.w0 * 100)}% FY${ntm.fy0} + ${100 - Math.round(ntm.w0 * 100)}% FY${ntm.fy1}` : next?.fy ? `FY${next.fy}` : null)

/** Render a computeValuation() result as an LLM-ready read. `meta` carries {fy, consensusMetric}. */
export function valuationReadText(sym, method, result, meta = {}) {
    const S = String(sym || '').toUpperCase().trim()
    if (!result || result.ok !== true) {
        const why = {
            forward_metric_required: 'no positive forward metric (a loss can’t be multipled — try another method or estimate)',
            no_multiple: 'no justified multiple given and no usable history — provide a `multiple`',
            ev_needs_shares: 'EV method needs shares_out (+ net_debt) for the equity bridge — pass them or use pe',
        }[result?.reason] || result?.reason || 'unknown'
        return `Could not value ${S} on ${method}: ${why}.`
    }
    const m = result.multiple, pt = result.pt
    const ctx = [
        result.historical_median_multiple != null ? `own hist median ${result.historical_median_multiple}x` : null,
        result.peer_median_multiple != null ? `peers ${result.peer_median_multiple}x` : null,
    ].filter(Boolean)
    const fwdSrc = meta.consensusMetric ? 'consensus' : 'our estimate'
    const gapLine = result.gap
        ? `${_sign(result.gap.value)}${result.gap.value} (${_sign(result.gap.pct)}${result.gap.pct}%) vs Street`
        : 'n/a (no consensus PT)'
    // Deliberately says "vs the Street", never "bullish"/"bearish" unqualified. Being under the
    // consensus is a variant view about the CONSENSUS — it is not a view on the stock, and reading it
    // as one is what produced a `sell` rating on a name trading 10% BELOW its own price target.
    const edge = result.gap
        ? (result.gap.pct > 3 ? 'ABOVE the Street — a variant view vs consensus (relative; not yet a rating)' : result.gap.pct < -3 ? 'BELOW the Street — a variant view vs consensus (relative; not yet a rating)' : 'in line with the Street — thin edge, may not be worth covering')
        : 'no consensus to compare'
    // THE RATING LEG. The gap above is measured against the Street; a rating is measured against the
    // PRICE, and only this line carries it. Stated as what the target can and cannot support, because
    // the failure mode is silent: nothing downstream re-checks the direction of a rating.
    const marketLine = (result.current_price !== null && result.upside_pct !== null)
        ? `- vs the MARKET: price ${result.current_price} → our target implies ${_sign(result.upside_pct)}${result.upside_pct}%. `
          + (result.upside_pct > 0
              ? 'The target is ABOVE spot — this can only support a BUY-side rating (or hold). It cannot support a sell.'
              : result.upside_pct < 0
                  ? 'The target is BELOW spot — this can only support a SELL-side rating (or hold). It cannot support a buy.'
                  : 'The target IS spot — no implied return; this supports a hold.')
        : '- vs the MARKET: no price available — the implied return is unknown, so do not pitch a rating off this run.'
    // Spell out what the band IS. A sensitivity band read as a downside case is the failure this
    // whole field exists to prevent, so the agent is told plainly and nudged to model a real one.
    const legs = result.legs
    const bandLine = result.band_basis === 'scenario'
        ? `- Band basis: SCENARIO — bear ${legs.bear.multiple}x on ${legs.bear.forward_metric}, bull ${legs.bull.multiple}x on ${legs.bull.forward_metric}`
        : `- Band basis: MULTIPLE SENSITIVITY (±15% re-rate on UNCHANGED ${result.forward_metric}) — this is NOT a downside case. For a real bear/bull, pass \`scenarios\` with a trough/peak multiple AND the earnings that go with it.`

    return [
        `Our ${result.method.toUpperCase()} valuation of ${S}:`,
        `- Multiple: ${m.used}x (${m.basis}; range ${m.low}–${m.high}x)${ctx.length ? ` — ${ctx.join(', ')}` : ''}`,
        `- Forward metric: ${result.forward_metric} (${fwdSrc}${meta.fwd ? `, ${meta.fwd}` : meta.fy ? `, FY${meta.fy}` : ''})`,
        meta.bridge ? `- Equity bridge (latest quarter, filled in): ${meta.bridge}` : null,
        meta.peers ? `- Peers' forward multiples (same basis, next 12 months): ${meta.peers}` : '- Peers\' forward multiples: none available',
        `- OUR price target: ${result.our_pt} (bear ${pt.bear} / base ${pt.base} / bull ${pt.bull})`,
        bandLine,
        `- Street consensus PT: ${result.consensus_pt ?? 'n/a'}`,
        `- THE GAP: ${gapLine}`,
        `- Edge: ${edge}`,
        marketLine,
    ].filter(x => x !== null).join('\n')
}

/**
 * Render a computeEventDelta() result as an LLM-ready read, ending in the ONE LINE the agent copies
 * into its read's block (the catalyst read's <catalyst_read>) verbatim. The numbers are the tool's; the agent's job was the inputs.
 */
export function eventDeltaReadText(sym, result, meta = {}) {
    const S = String(sym || '').toUpperCase().trim()
    if (!result || result.ok !== true) {
        const why = {
            inputs_required: 'exposed_revenue_pct, shock_pct, incremental_margin and persistence_quarters are all required — say what you assumed for each',
            no_revenue:      'no forward revenue on the consensus feed — there is nothing to size against',
        }[result?.reason] ?? `could not size (${result?.reason ?? 'unknown'})`
        return `Event delta for ${S}: not computed — ${why}.`
    }
    const i = result.inputs
    const pctS = v => v == null ? 'n/a' : `${_sign(v)}${v.toFixed(1)}%`
    const moneyS = v => (Number.isFinite(v) && v < 0) ? `-${_money(-v)}` : _money(v)   // -$450M, not $-450M
    const lines = [
        `Event delta for ${S} — this event alone, multiple held constant (FY${meta.fy ?? '?'} consensus revenue ${_money(result.revenue)}, net income ${moneyS(result.net_income)}${result.spot ? `, spot ${result.spot}` : ''}):`,
        `- Inputs: ${(i.exposed_revenue_pct * 100).toFixed(1)}% of revenue exposed × shock ${_sign(i.shock_pct)}${(i.shock_pct * 100).toFixed(0)}% to that line`
            + `${i.shock_low != null || i.shock_high != null ? ` (band ${i.shock_low != null ? `${_sign(i.shock_low)}${(i.shock_low * 100).toFixed(0)}%` : '–'} to ${i.shock_high != null ? `${_sign(i.shock_high)}${(i.shock_high * 100).toFixed(0)}%` : '–'})` : ''}`
            + ` × ${(i.incremental_margin * 100).toFixed(0)}% incremental margin × ${i.persistence_quarters} quarter(s)${i.persistence_capped ? ' (capped at 4 — forward EPS is annual; beyond a year is a re-rating question)' : ''}`,
        `- Δ net income: ${moneyS(result.delta_net_income)} (band ${moneyS(result.delta_net_income_low)} to ${moneyS(result.delta_net_income_high)})`,
    ]
    if (result.reason === 'no_earnings_base') {
        lines.push('- Δ price: n/a — the company is loss-making on forward consensus, so there is no EPS base to express this against. State the dollar impact and say so.')
    } else {
        lines.push(`- Δ price at constant multiple: ${pctS(result.delta_price_pct)} (band ${pctS(result.delta_price_low)} to ${pctS(result.delta_price_high)})${result.implied_price != null ? ` → implied ${result.implied_price}` : ''}`)
        if (result.moved_pct != null) {
            lines.push(`- Moved since the event (vs SPY): ${pctS(result.moved_pct)} → still open: ${pctS(result.remaining_pct)}`
                + (result.remaining_pct != null && Math.sign(result.remaining_pct) !== Math.sign(result.delta_price_pct || 0) && result.delta_price_pct ? ' — the market has moved PAST what the event is worth' : ''))
        }
    }
    lines.push('- Copy this into your block as `delta`, unchanged:')
    lines.push(JSON.stringify({
        exposed_revenue_pct: i.exposed_revenue_pct, shock_pct: i.shock_pct, shock_low: i.shock_low, shock_high: i.shock_high,
        incremental_margin: i.incremental_margin, persistence_quarters: i.persistence_quarters,
        delta_price_pct: result.delta_price_pct, delta_price_low: result.delta_price_low, delta_price_high: result.delta_price_high,
        implied_price: result.implied_price, spot: result.spot, moved_pct: result.moved_pct, remaining_pct: result.remaining_pct,
        delta_net_income: result.delta_net_income, fy: meta.fy ?? null,
    }))
    return lines.join('\n')
}

// ─── handlers ────────────────────────────────────────────────────────────────
async function _getConsensus({ ticker }) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return 'Provide a ticker.'
    const [estimates, pt, grades, gradesHist] = await Promise.all([
        getAnalystEstimates(sym), getPriceTargetConsensus(sym), getGradesConsensus(sym), getGradesHistorical(sym),
    ])
    return formatConsensus(sym, { estimates, pt, grades, gradesHist })
}

async function _computeValuation({ ticker, method = 'pe', multiple, forward_metric, current_price, shares_out, net_debt, scenarios }) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return 'Provide a ticker.'
    const m = VALUATION_METHODS.includes(method) ? method : 'pe'

    // Spot is FETCHED, not asked for. It used to be an optional agent-supplied param, so an agent that
    // simply didn't pass it got a valuation measured only against the Street — no implied return, no
    // way to see that its target sat on the wrong side of the market. That is not an optional field:
    // the rating depends on it. The agent's own number still wins when it passes one.
    const needsBridge = m !== 'pe' && (!Number.isFinite(Number(shares_out)) || !Number.isFinite(Number(net_debt)))
    const [est, ptc, hist, spot, snap, peerRead] = await Promise.all([
        getAnalystEstimates(sym), getPriceTargetConsensus(sym), getHistoricalMultiples(sym, m),
        Number.isFinite(Number(current_price)) ? Number(current_price) : fetchLastPrice(sym).catch(() => null),
        needsBridge ? getFinancialSnapshot(sym).catch(() => null) : null,
        getPeerMultiples(sym, m).catch(() => ({ peers: [] })),
    ])
    const peers = peerRead?.peers ?? []
    // The forward metric is the NEXT TWELVE MONTHS (a 12-month target), not the fiscal year that ends next — in December
    // that year has weeks left (Roy, 2026-12-03). The year alone when there is no year after it.
    const consensusFwd = est?.ntm?.[_FWD_FIELD[m]] ?? (est?.next ? est.next[_FWD_FIELD[m]] : null)
    // THE EQUITY BRIDGE from the latest quarter when the agent gave none: an EV method needs it, and no tool gave it to him.
    const filled = []
    if (needsBridge && snap) {
        if (!Number.isFinite(Number(shares_out)) && snap.shares_diluted) { shares_out = snap.shares_diluted; filled.push(`diluted shares ${(snap.shares_diluted / 1e6).toFixed(1)}M`) }
        if (!Number.isFinite(Number(net_debt)) && snap.net_debt != null) { net_debt = snap.net_debt; filled.push(`net debt ${_money(snap.net_debt)} (debt ${_money(snap.debt)} − cash ${_money(snap.cash)})`) }
    }
    const usingConsensus = !Number.isFinite(Number(forward_metric))
    const fwd = usingConsensus ? consensusFwd : Number(forward_metric)

    const result = computeValuation({
        method: m,
        forward_metric: fwd,
        multiple,
        historical_multiples: hist,
        peer_multiples: peers.map(p => p.multiple),
        consensus_pt: ptc?.consensus ?? null,
        current_price: spot,
        shares_out,
        net_debt,
        scenarios,
    })
    return valuationReadText(sym, m, result, { fy: est?.next?.fy, fwd: usingConsensus ? fwdLabel(est?.ntm, est?.next) : null, consensusMetric: usingConsensus,
        bridge: filled.length ? `${filled.join(', ')} as of ${snap.as_of}` : null,
        peers: peers.length ? peers.map(p => `${p.symbol} ${p.multiple}x`).join(', ') : null })
}

async function _computeEventDelta({ ticker, exposed_revenue_pct, shock_pct, shock_low, shock_high, incremental_margin, persistence_quarters, moved_pct }) {
    const sym = String(ticker || '').toUpperCase().trim()
    if (!sym) return 'Provide a ticker.'
    // Forward revenue and net income from the same consensus feed get_consensus reads, spot fetched —
    // the agent supplies judgement, never the base numbers.
    const [est, spot] = await Promise.all([getAnalystEstimates(sym), fetchLastPrice(sym).catch(() => null)])
    const next = est?.next ?? null
    const result = computeEventDelta({
        exposed_revenue_pct, shock_pct, shock_low, shock_high, incremental_margin, persistence_quarters, moved_pct,
        revenue: next?.revenue, net_income: next?.net_income, spot,
    })
    return eventDeltaReadText(sym, result, { fy: next?.fy })
}

export const VALUATION_TOOLS = [
    {
        name: 'get_consensus',
        description: 'What the Street thinks about a stock — forward consensus estimates (EPS/revenue/EBITDA, next fiscal year), the consensus price target + range, the rating distribution, and the RATING REVISION TREND (are ratings migrating up or down). This is the variant-perception anchor: form your own view, then compare it here. US equities.',
        input_schema: { type: 'object', properties: { ticker: { type: 'string', description: 'e.g. AAPL, NVDA' } }, required: ['ticker'] },
    },
    {
        name: 'compute_valuation',
        description: 'Compute OUR price target for a stock, deterministically: a justified multiple × a forward metric, with the GAP vs the Street consensus. Supply `multiple` to express your justified re-rating (the edge lives here) — omit it to anchor on the stock’s own historical range — or, when that history is unstable (a revenue ramp), on its PEERS’ forward range (the reply lists each peer’s multiple). `forward_metric` overrides the consensus estimate with your own number (the other place an edge can live). Supply `scenarios` to get a REAL bear/bull — each leg priced off its own multiple AND its own earnings; without it the band is only a ±15% re-rate on unchanged earnings, which is NOT a downside case and must never be read as one (the reply states which you got). method: pe (× forward EPS), ev_sales / ev_ebitda (× forward revenue/EBITDA, needs shares_out + net_debt for the equity bridge).',
        input_schema: {
            type: 'object',
            properties: {
                ticker:         { type: 'string', description: 'e.g. AAPL, NVDA' },
                method:         { type: 'string', enum: VALUATION_METHODS, description: 'pe (default) | ev_sales | ev_ebitda' },
                multiple:       { type: 'number', description: 'Your justified multiple (e.g. 28 for 28x). Omit to derive from the stock’s own historical range.' },
                forward_metric: { type: 'number', description: 'Your own forward metric (EPS / revenue / EBITDA per method). Omit to use the consensus estimate.' },
                current_price:  { type: 'number', description: 'Optional OVERRIDE — spot is fetched for you and the reply always reports the implied return vs the market. Pass this only to value off a different price.' },
                shares_out:     { type: 'number', description: 'Shares outstanding — required for ev_* (the EV→equity bridge).' },
                net_debt:       { type: 'number', description: 'Net debt — for ev_* (defaults 0).' },
                scenarios:      {
                    type: 'object',
                    description: 'Your bear/bull CASES. In a real downturn the multiple compresses AND earnings fall — model both. Each leg takes its own `multiple` and/or `forward_metric`; whichever you omit inherits the base. Omit a leg to leave that side as plain ±15% sensitivity.',
                    properties: {
                        bear: { type: 'object', properties: { multiple: { type: 'number', description: 'Trough multiple in your downside case' }, forward_metric: { type: 'number', description: 'Downside EPS / revenue / EBITDA' } } },
                        bull: { type: 'object', properties: { multiple: { type: 'number', description: 'Peak multiple in your upside case' }, forward_metric: { type: 'number', description: 'Upside EPS / revenue / EBITDA' } } },
                    },
                },
            },
            required: ['ticker'],
        },
    },
    {
        name: 'compute_event_delta',
        description: 'What ONE event is worth to the price, alone: Δ net income = forward revenue × exposed share × shock × incremental margin × (quarters/4), expressed as Δ EPS % = Δ price % at a CONSTANT multiple, with a band from the shock range, then netted against the move since the event to say what is still open. Deterministic — you supply the four judgement inputs and it does the arithmetic on the Street’s forward revenue and net income (fetched, with spot). First-order only: no re-rating, no sentiment. Persistence caps at 4 quarters (forward EPS is annual). A loss-maker gets a dollar impact and no percentage.',
        input_schema: {
            type: 'object',
            properties: {
                ticker:               { type: 'string', description: 'e.g. CVX' },
                exposed_revenue_pct:  { type: 'number', description: 'Share of revenue the event reaches, 0–1 — your read of the segment or concentration note, or a figure the filing states. Say which in your text.' },
                shock_pct:            { type: 'number', description: 'Change to THAT line, signed, as a fraction: −0.30 = that revenue falls 30%; +0.15 = it rises 15%. Your central case.' },
                shock_low:            { type: 'number', description: 'Optional: the milder end of the shock (same sign convention). Gives the band.' },
                shock_high:           { type: 'number', description: 'Optional: the harsher end of the shock.' },
                incremental_margin:   { type: 'number', description: 'How much of a dollar on that line reaches net income, 0–1. A pass-through fee line is high (0.6–0.9); a full-cost product line is near the segment margin; a hedged line is low.' },
                persistence_quarters: { type: 'number', description: 'How many quarters the shock lasts, 0.25–8 (capped at 4 in the math).' },
                moved_pct:            { type: 'number', description: 'The excess move since the event in percent, vs SPY ("0.5% vs SPY" → 0.5). Omit if none was measured.' },
            },
            required: ['ticker', 'exposed_revenue_pct', 'shock_pct', 'incremental_margin', 'persistence_quarters'],
        },
    },
]

export const VALUATION_TOOL_HANDLERS = {
    get_consensus:     makeToolHandler('get_consensus',     _getConsensus,     (e, { ticker }) => `Could not fetch consensus for ${ticker}: ${e.message}`, LOG),
    compute_valuation: makeToolHandler('compute_valuation', _computeValuation, (e, { ticker }) => `Could not value ${ticker}: ${e.message}`, LOG),
    compute_event_delta: makeToolHandler('compute_event_delta', _computeEventDelta, (e, { ticker }) => `Could not size the event for ${ticker}: ${e.message}`, LOG),
}
