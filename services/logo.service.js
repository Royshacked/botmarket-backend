// COMPANY LOGOS (Roy, 2026-12-03; docs/design/forecast-view.md §8e): one pass-through for every logo the app shows — the
// company page, the Forecast view's lists, the Menu's lists and Axl's chat. Nothing is stored in the database (the M0's
// 512 MB): a logo is kept in memory and the browser keeps it 30 days.
//
// THE ORDER (Brandfetch dropped by Roy, the same day — FMP covers 99.4% of the 2,788-company universe):
//   1. FMP   https://financialmodelingprep.com/image-stock/<TICKER>.png — no key; 404 when it has none. Its stand-ins are
//            treated as none: one shared flag image, and 16-pixel images (under 400 bytes, e.g. CVBF's red bar).
//   2. Massive  ticker details → branding.icon_url, two keyed calls — ~5 a minute shared with the candles, so only for
//            FMP's gaps (~29), ONE at a time and at most one lookup a minute; a gap met while the gate is shut is a miss
//            for now (not remembered), tried again later.
//   3. none   the page shows the ticker's first letter (CompanyLogo).

import crypto from 'node:crypto'
import { createTtlCache } from './ttlCache.util.js'
import { config } from './config.js'
import { logger } from './logger.service.js'

const LOG = '[logo]'
const FMP_URL = (s) => `https://financialmodelingprep.com/image-stock/${encodeURIComponent(s)}.png`
const MASSIVE_URL = (s) => `https://api.massive.com/v3/reference/tickers/${encodeURIComponent(s)}`
/** FMP's shared "no logo" flag (HNGE, SLDE, VOYG, SMA, ASIC, OMDA on 2026-12-03). */
const FMP_STANDINS = new Set(['413521d6b4e0f713ac6854faac7aacbed648e578c48bb5e9a0d435cabbee22d0'])
const TINY_BYTES = 400
const MASSIVE_GAP_MS = 60 * 1000
const FETCH_MS = 8000
/** What a symbol may be: letters, digits, dot and dash (BRK-A, BF.B), up to 12. */
const SYMBOL = /^[A-Z0-9.-]{1,12}$/

const _deps = {
    fetch: (url, opts) => fetch(url, { ...opts, signal: AbortSignal.timeout(FETCH_MS) }),
    massiveKey: () => config.massiveApiKey,
    now: () => Date.now(),
}
export function _setDeps(d) { Object.assign(_deps, d) }

// Found logos for a week (~8 KB each, 800 at most ≈ 6 MB); a known miss for a day.
const found = createTtlCache({ ttlMs: 7 * 24 * 60 * 60 * 1000, max: 800 })
const missing = createTtlCache({ ttlMs: 24 * 60 * 60 * 1000, max: 2000 })
const inflight = new Map()
let massiveAt = 0, massiveBusy = false
export function _reset() { found.clear(); missing.clear(); inflight.clear(); massiveAt = 0; massiveBusy = false }

/** A symbol as the route takes it, or null. Pure. */
export function cleanSymbol(s) {
    const v = String(s ?? '').trim().toUpperCase()
    return SYMBOL.test(v) ? v : null
}

/** Is FMP's image a real logo (not its flag stand-in, not a 16-pixel one)? Pure. */
export function isRealFmpLogo(buf) {
    if (!buf || buf.length < TINY_BYTES) return false
    return !FMP_STANDINS.has(crypto.createHash('sha256').update(buf).digest('hex'))
}

async function fromFmp(symbol) {
    const res = await _deps.fetch(FMP_URL(symbol))
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return isRealFmpLogo(buf) ? { buf, type: res.headers.get('content-type') || 'image/png', source: 'fmp' } : null
}

/** Massive's icon, or null (none), or undefined (the gate is shut: not now). */
async function fromMassive(symbol) {
    const key = _deps.massiveKey()
    if (!key) return null
    if (massiveBusy || _deps.now() - massiveAt < MASSIVE_GAP_MS) return undefined
    massiveBusy = true
    massiveAt = _deps.now()
    try {
        const auth = { headers: { Authorization: `Bearer ${key}` } }
        const res = await _deps.fetch(MASSIVE_URL(symbol), auth)
        if (res.status === 429) return undefined
        if (!res.ok) return null
        const icon = (await res.json())?.results?.branding?.icon_url
        if (!icon) return null
        const img = await _deps.fetch(icon, auth)
        if (img.status === 429) return undefined
        if (!img.ok) return null
        return { buf: Buffer.from(await img.arrayBuffer()), type: img.headers.get('content-type') || 'image/png', source: 'massive' }
    } finally { massiveBusy = false }
}

async function lookUp(symbol) {
    try {
        const fmp = await fromFmp(symbol)
        if (fmp) return found.set(symbol, fmp)
        const massive = await fromMassive(symbol)
        if (massive) return found.set(symbol, massive)
        if (massive === null) missing.set(symbol, true)
        return null
    } catch (err) {
        logger.warn(LOG, `no logo read for ${symbol}`, err.message)
        return null
    }
}

/**
 * A company's logo → `{ buf, type, source }`, or null (none, or not reachable now). Never throws. One lookup per symbol
 * at a time; kept as above.
 */
export async function getLogo(rawSymbol) {
    const symbol = cleanSymbol(rawSymbol)
    if (!symbol) return null
    const hit = found.get(symbol)
    if (hit) return hit
    if (missing.get(symbol)) return null
    if (inflight.has(symbol)) return inflight.get(symbol)
    const p = lookUp(symbol).finally(() => inflight.delete(symbol))
    inflight.set(symbol, p)
    return p
}
