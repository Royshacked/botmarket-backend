// WHAT TO DO NOW on a horizon of the house's trade (Roy, 2026-12-14, on SPCX: the Long term row said BUY, its page "wait
// until…": "in the rows it's a wait or hold — not buy"). ONE RULE for every place that says it: the trade's verdict says
// which way and by when; the house's setup (Proteus) says whether the way in is open TODAY. Pure.
//
//   hold                     → hold
//   a plan filled            → in      (the house is in)
//   the best plan's entry is today's price, from today → buy / sell (now)
//   the best plan waits      → wait    (for a price: `for: 'price'`, or a day: `for: 'day'`, `until`)
//   no plan, a HOLD before it → wait   (until that horizon ends: `for: 'horizon'`)
//   no plan                  → wait    (for an entry: `for: 'entry'`)
//
// The company page's bottom line (frontend houseTrade.utils.bottomLine) says the same in words.

/** A plan's worth — its expected value (win × reward : risk − lose) × its chance to fill (proteus model.worthOf); null unknown. */
const worthOf = (s) => { const o = s?.odds; return o && [o.win, o.lose, o.fill, s.rr].every(Number.isFinite) ? (o.win * s.rr - o.lose) * o.fill : null }

/** The plan a horizon is read by: the one worth most, else the first (the page's bestPlan). Pure. */
export function bestPlan(scenarios = []) {
    let best = scenarios[0] ?? null, w = worthOf(best)
    for (const s of scenarios.slice(1)) { const x = worthOf(s); if (x != null && (w == null || x > w)) { best = s; w = x } }
    return best
}

/**
 * The act now on `trade`'s horizon `key` → `{ act: 'hold'|'buy'|'sell'|'wait'|'in', for?, until? }`. `setups` is
 * proteus/view.setupsView's (null: none). Pure.
 */
export function nowOn(trade, setups, key) {
    const hs = trade?.horizons ?? [], j = hs.findIndex(h => h.key === key)
    const h = hs[j]
    if (!h || h.verdict === 'hold') return { act: 'hold' }
    const act = h.verdict === 'sell' ? 'sell' : 'buy'
    const s = (setups?.horizons ?? []).find(x => x.ends_on === h.ends_on) ?? null
    const plans = s?.setup ? s.scenarios ?? [] : []
    if (plans.some(p => p.filled)) return { act: 'in' }
    const plan = bestPlan(plans)
    if (plan) {
        const today = !plan.when || plan.when.kind === 'now'
        if (plan.entry?.kind === 'now' && today) return { act }
        return today ? { act: 'wait', for: 'price', price: plan.entry?.price ?? null } : { act: 'wait', for: 'day', until: plan.when.on ?? null }
    }
    const before = [...hs.slice(0, j)].reverse().find(x => x.verdict === 'hold')
    return before ? { act: 'wait', for: 'horizon', until: before.ends_on } : { act: 'wait', for: 'entry' }
}
