// THE HOUSE'S COMPANY RULE FOR A BOOK (Roy, 2026-12-08: "choose companies only if they are buy and to diversify choose
// ETFs, SPY, QQQ, bonds, or the mega cap companies"; mega caps "unless SELL").
//
// Every holding Atlas places is one of:
//   fund         an ETF or a fund (SPY, QQQ, a bond fund, a sector ETF) — always placeable;
//   pick         a company the house analyst rates BUY NOW (his nearest open horizon is a BUY — a BUY that comes only
//                after a wait is not one: the company page says "don't buy now");
//   diversifier  a mega cap (MEGA_CAP and over) the house does not rate SELL now — covered or not;
//   other        not a US company the profile knows (crypto, FX, futures, a foreign listing): the rule does not reach it.
// Anything else is REFUSED: a blocking check the go step hands back to Atlas, with what to put in its place. The rule is
// CODE — the prompt says it too, but a book that breaks it is never generated.

export const MEGA_CAP = 200e9

/** The house's verdict on a company NOW: his nearest horizon not yet ended → 'buy' | 'hold' | 'sell', or null (no trade). Pure. */
export function nowVerdict(trade, today) {
    const h = (trade?.horizons ?? []).filter(x => String(x.ends_on ?? '') > today).sort((a, b) => String(a.ends_on).localeCompare(String(b.ends_on)))[0]
    return h?.verdict ?? null
}

const bn = (x) => `$${Math.round(x / 1e9)}B`

/**
 * One holding's role → `{ role, why }`; `role` null = refused, `why` says why and what may take its place. `profile` the
 * company profile's `{ fund, cap }` (null: not one the profile knows); `verdict` nowVerdict's. Pure.
 */
export function pickRole(asset, { profile = null, verdict = null } = {}) {
    if (!profile) return { role: 'other', why: null }
    if (profile.fund) return { role: 'fund', why: null }
    if (verdict === 'buy') return { role: 'pick', why: null }
    const mega = Number(profile.cap) >= MEGA_CAP
    if (mega && verdict !== 'sell') return { role: 'diversifier', why: null }
    const rated = verdict === 'sell' ? 'the house rates it SELL' : verdict === 'hold' ? 'the house does not rate it BUY now' : 'the house does not cover it'
    const size = Number(profile.cap) > 0 ? `${bn(profile.cap)} in market value` : 'its market value unknown'
    const why = mega
        ? `${asset}: ${rated} — not even a mega cap diversifier may be rated SELL`
        : `${asset}: ${rated}, and it is no mega cap (${size}; a diversifier is ${bn(MEGA_CAP)}+)`
    return { role: null, why }
}

const _deps = {
    profile: async (asset) => {
        const { getListingFacts, getMarketCap } = await import('../providers/fmp.provider.js')
        const [facts, cap] = await Promise.all([getListingFacts(asset), getMarketCap(asset)])
        return facts ? { fund: facts.fund === true, cap } : null
    },
    trades: async () => (await import('./prometheus/store.js')).liveTrades(),
    today: () => new Date().toISOString().slice(0, 10),
}
/** Test seam (tests/setup.mjs stubs the reads). */
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * Every asset's role → `{ roles: Map(asset → { role, why }), refused: [why] }`. A profile that cannot be read leaves the
 * name as `other` (never refused on a failed read — said in the log by the caller's check). Never throws.
 */
export async function checkPicks(assets = [], deps = _deps) {
    const roles = new Map(), refused = []
    const list = [...new Set((assets ?? []).map(a => String(a ?? '').trim().toUpperCase()).filter(Boolean))]
    if (!list.length) return { roles, refused }
    const today = deps.today()
    const trades = await deps.trades().catch(() => null)
    // No trades read: the rule cannot be judged — nothing refused on a failed read.
    if (!trades) { for (const a of list) roles.set(a, { role: 'unread', why: null }); return { roles, refused } }
    const bySym = new Map(trades.map(t => [String(t.symbol).toUpperCase(), t]))
    await Promise.all(list.map(async (a) => {
        const profile = await deps.profile(a).catch(() => null)
        const r = pickRole(a, { profile, verdict: nowVerdict(bySym.get(a), today) })
        roles.set(a, r)
        if (!r.role) refused.push(r.why)
    }))
    return { roles, refused }
}
