// THE HOUSE'S COMPANY RULE FOR A BOOK (Roy, 2026-12-08: "choose companies only if they are buy and to diversify choose
// ETFs, SPY, QQQ, bonds, or the mega cap companies"; mega caps "unless SELL").
//
// Every holding Atlas places is one of:
//   fund         an ETF or a fund (SPY, QQQ, a bond fund, a sector ETF) — always placeable;
//   pick         a company the house analyst rates BUY NOW (his nearest open horizon is a BUY — a BUY that comes only
//                after a wait is not one: the company page says "don't buy now");
//   diversifier  a mega cap (MEGA_CAP and over) the house does not rate SELL now — covered or not;
//   other        not a US company the profile knows (crypto, FX, futures, a foreign listing): the rule does not reach it.
// Anything else is REFUSED — and so is a name that could not be CHECKED (the house's trades or its profile unread): never
// passed unchecked, said and logged, "try again in a moment". Anything refused is: a blocking check the go step hands back to Atlas, with what to put in its place. The rule is
// CODE — the prompt says it too, but a book that breaks it is never generated.

import { logger } from './logger.service.js'

const LOG = '[bookPicks]'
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
        // Throws on a failed read; null = FMP has no such listing (getProfileFacts).
        const { getProfileFacts } = await import('../providers/fmp.provider.js')
        return getProfileFacts(asset)
    },
    trades: async () => (await import('./prometheus/store.js')).liveTrades(),
    today: () => new Date().toISOString().slice(0, 10),
}
/** Test seam (tests/setup.mjs stubs the reads). */
export function _setDeps(d) { Object.assign(_deps, d) }

const unread = (a) => ({ role: null, unread: true, why: `${a}: could not be checked against the house's company rule just now (a data read failed) — try again in a moment` })

/**
 * Every asset's role → `{ roles: Map(asset → { role, why, unread? }), refused: [why] }`. A name whose trades or profile
 * cannot be read is REFUSED as unchecked (`unread: true`), and logged — never passed. Never throws.
 */
export async function checkPicks(assets = [], deps = _deps) {
    const roles = new Map(), refused = []
    const list = [...new Set((assets ?? []).map(a => String(a ?? '').trim().toUpperCase()).filter(Boolean))]
    if (!list.length) return { roles, refused }
    const today = deps.today()
    const trades = await deps.trades().catch(err => { logger.warn(LOG, "the house's trades could not be read", err.message); return null })
    if (!Array.isArray(trades)) {
        for (const a of list) { const r = unread(a); roles.set(a, r); refused.push(r.why) }
        return { roles, refused }
    }
    const bySym = new Map(trades.map(t => [String(t.symbol).toUpperCase(), t]))
    await Promise.all(list.map(async (a) => {
        let profile
        try { profile = await deps.profile(a) } catch (err) {
            logger.warn(LOG, `${a}: profile could not be read`, err.message)
            const r = unread(a); roles.set(a, r); refused.push(r.why); return
        }
        const r = pickRole(a, { profile, verdict: nowVerdict(bySym.get(a), today) })
        roles.set(a, r)
        if (!r.role) refused.push(r.why)
    }))
    return { roles, refused }
}
