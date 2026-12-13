// THE NETWORK'S SETTINGS (docs/design/network-architecture.md §10, §13): the knobs Roy turns as the budget grows, in one place.
// Each has a default for dev and an override in .env; nothing else in the network hard-codes them.
//
//   NETWORK_CALL_AT=0.6          the call: a side above this share…
//   NETWORK_CALL_LEAD=0.4        …this far ahead of the other…
//   NETWORK_CALL_RULE=or         …`or` (either is enough) or `and` (both) — Roy, 2026-12-12: "above 60% or above 40 diff"
//   NETWORK_COMPANY_GATE=up      companies are run only under an industry or theme with a call on these sides
//                                (`up`; `up,down`; `all` runs every company) — Roy, 2026-12-12: "company layer and questions
//                                will be only from industries or themes with up calls"
//   NETWORK_COMPANY_GATE_MONTHS=12   …a call by any month up to this one of its timeline
//   PROTEUS_SETUP_VERDICTS=buy   Proteus draws setups on the trade's horizons with these verdicts (`buy`; `buy,sell`) — or
//                                on a horizon a user asked for (Roy, 2026-12-13: "one gate for now is up industry and buy
//                                trade"; mentor-house-setups.md)

const env = (name) => (process.env[name] ?? '').trim()
const num = (name, fallback) => { const v = Number(env(name)); return env(name) && Number.isFinite(v) ? v : fallback }

/** The settings in force → `{ call: { at, lead, rule }, companies: { gate: null | ['up', ...], months }, setups: { verdicts } }`.
 *  Read at each use. */
export function policy() {
    const rule = env('NETWORK_CALL_RULE').toLowerCase() === 'and' ? 'and' : 'or'
    const gate = env('NETWORK_COMPANY_GATE').toLowerCase() || 'up'
    return {
        call: { at: num('NETWORK_CALL_AT', 0.6), lead: num('NETWORK_CALL_LEAD', 0.4), rule },
        companies: { gate: gate === 'all' ? null : gate.split(',').map(s => s.trim()).filter(s => s === 'up' || s === 'down'),
            months: Math.max(1, Math.round(num('NETWORK_COMPANY_GATE_MONTHS', 12))) },
        setups: { verdicts: (env('PROTEUS_SETUP_VERDICTS').toLowerCase() || 'buy').split(',').map(s => s.trim()).filter(s => s === 'buy' || s === 'sell') },
    }
}

/**
 * Is a company run this week → true when the gate is off, or one of its parents (an industry or a theme) has a call on a
 * gated side by any month up to `months` of its timeline. `scored`: Map(code → the State's `scored`). Pure.
 */
export function companyOpen(company, scored, { gate, months }) {
    if (!gate) return true
    return company.parents.some(p => (scored.get(p)?.months ?? []).slice(0, months).some(m => m.call && gate.includes(m.call.side)))
}

const TRUE = /^(1|true|yes|on)$/i
/**
 * THE HOUSE'S LAYERS ON (Prometheus, Proteus, For Today — their own loop since 2026-12-13, monitoring/houseLayers.monitor):
 * HOUSE_LAYERS=true. Unset, the old network's two switches decide as before (SITUATION_NETWORK and SITUATION_COMPANY both
 * on), so nothing changes until the setting is written — and switching the old network off then stops nothing of theirs.
 */
export function layersOn(env = process.env) {
    const v = String(env.HOUSE_LAYERS ?? '').trim()
    if (v) return TRUE.test(v)
    return TRUE.test(String(env.SITUATION_NETWORK ?? '').trim()) && TRUE.test(String(env.SITUATION_COMPANY ?? '').trim())
}
