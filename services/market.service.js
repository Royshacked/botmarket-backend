/**
 * Market-hours helpers.
 *
 * Single source of truth shared by the monitor (skip intraday checks when
 * closed) and the API (tell the UI whether an order can be placed, and when the
 * market next opens). Holidays are NOT excluded — same approximation the monitor
 * has always used.
 *
 * The session is chosen from the idea's explicit `asset_class` (set by the chat
 * assistant) when available, falling back to a symbol heuristic (`_sessionForSymbol`:
 * crypto → index future → fiat pair → equity) for ideas that predate the class field
 * and for callers that only ever see a ticker. Four session classes:
 *   • crypto  — 24/7 (no gate).
 *   • forex   — 24/5: Sun 17:00 ET → Fri 17:00 ET, continuous (no daily break).
 *   • futures — CME equity-index hours: near-24/5. Sun 18:00 ET → Fri 17:00 ET,
 *               with a daily 17:00–18:00 ET maintenance break. Covers the index
 *               futures (NQ/ES/YM/RTY) and their cTrader cash-CFD aliases
 *               (US100/US500/US30/US2000) — they fill outside the equity session.
 *   • equity  — US regular session, 9:30 AM – 4:00 PM ET, weekdays (stocks + ETFs).
 */

import { normSymbol, baseSymbol } from './brokerSymbol.service.js'
import { parseTimeframe } from './timeframe.service.js'

const ET   = 'America/New_York'
const OPEN  = 9 * 60 + 30   // 09:30 in minutes  (equity RTH open)
const CLOSE = 16 * 60       // 16:00 in minutes  (equity RTH close)

// Futures session boundaries (ET, in minutes from midnight).
const FUT_DAY_CLOSE = 17 * 60   // 17:00 — daily close / start of maintenance break
const FUT_EVE_OPEN  = 18 * 60   // 18:00 — daily reopen after the break (and Sunday open)

// Forex session boundary (ET, minutes from midnight): Sun 17:00 open, Fri 17:00 close.
const FX_OPEN_CLOSE = 17 * 60

/** Wall-clock ET as a Date whose get*() fields read as ET (parsed in local tz). */
function _etWall(date = new Date()) {
    return new Date(date.toLocaleString('en-US', { timeZone: ET }))
}

/**
 * Offset (ms) of a timezone from UTC at a given instant — negative west of UTC. Exported for the
 * FMP price provider, whose bars are stamped in ET wall-clock and need the same conversion (it
 * carried its own copy).
 */
export function tzOffsetMs(date, tz) {
    const asTz  = new Date(date.toLocaleString('en-US', { timeZone: tz }))
    const asUtc = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }))
    return asTz.getTime() - asUtc.getTime()
}

// Crypto base tickers whose fiat-quoted pairs (e.g. BTCUSD) are 24/7. A pair like
// BTCUSD is otherwise indistinguishable from a forex pair (EURUSD) by shape alone,
// so we recognise it by a known crypto base. Extend as brokers add instruments.
const CRYPTO_BASES = [
    'BTC', 'XBT', 'ETH', 'LTC', 'XRP', 'BCH', 'ADA', 'SOL', 'DOT', 'DOGE',
    'LINK', 'XLM', 'EOS', 'TRX', 'BNB', 'UNI', 'AVAX', 'MATIC', 'ATOM', 'ALGO',
    'XMR', 'ETC', 'NEO', 'FIL', 'AAVE', 'SHIB', 'APE', 'NEAR', 'FTM', 'ICP',
]
const CRYPTO_BASE_SET = new Set(CRYPTO_BASES)
// <crypto base><fiat quote>, e.g. BTCUSD / ETHEUR (separators already stripped).
const CRYPTO_FIAT_PAIR = new RegExp(`^(${CRYPTO_BASES.join('|')})(USD|EUR|GBP|JPY|AUD)$`)

/** Crypto assets trade 24/7 — no market-hours gate. */
export function isCrypto(symbol) {
    const s = String(symbol ?? '').toUpperCase().replace(/[/\-_]/g, '')
    if (!s) return false
    if (/(USDT|USDC)$/.test(s)) return true   // stablecoin quote → always crypto
    if (CRYPTO_FIAT_PAIR.test(s)) return true  // known crypto base + fiat quote (BTCUSD…)
    return CRYPTO_BASE_SET.has(s)              // bare base symbol (e.g. "BTC")
}

// Index futures and their cTrader cash-CFD aliases. Both the app-canonical names
// (NQ…) and the broker names (US100…) appear in the wild (see brokerSymbol.service),
// so we recognise both. These follow CME equity-index hours, NOT the cash session.
const INDEX_FUTURES = new Set([
    'NQ', 'ES', 'YM', 'RTY',            // app canonical (CME index futures)
    'US100', 'US500', 'US30', 'US2000', // cTrader cash-CFD aliases
])

/** True for an index future / its cash-CFD alias (near-24/5 hours, not equity RTH). */
export function isFutures(symbol) {
    if (symbol == null) return false
    return INDEX_FUTURES.has(normSymbol(symbol))   // 'US-100' → 'US100'
        || INDEX_FUTURES.has(baseSymbol(symbol))   // 'US100.cash' → 'US100'
}

// Exchange suffixes that mean "listed somewhere other than a US venue". Yahoo/FMP style, and the
// reason this list is explicit rather than "anything after a dot": a dotted suffix is ALSO how a US
// share class is written (BRK.B, BF.B), and treating those as foreign would drop a real US holding.
// So a suffix is foreign only if it is named here; anything else after the dot is read as a class.
const NON_US_EXCHANGE_SUFFIXES = new Set([
    'TA',                                            // Tel Aviv
    'L', 'IL',                                       // London
    'TO', 'V', 'NE', 'CN',                           // Canada
    'AX', 'NZ',                                      // Australia / NZ
    'HK', 'SS', 'SZ', 'SI', 'KS', 'KQ', 'TW', 'TWO', // Asia
    'T', 'JP',                                       // Tokyo
    'NS', 'BO',                                      // India
    'DE', 'F', 'BE', 'MU', 'SG', 'DU', 'HM',         // Germany
    'PA', 'AS', 'BR', 'LS', 'MC', 'MI', 'VI', 'IR',  // Euronext + southern Europe
    'SW', 'ST', 'OL', 'CO', 'HE', 'IC', 'RG', 'TL',  // Switzerland + Nordics/Baltics
    'MX', 'SA', 'BA', 'SN',                          // Latin America
    'JO', 'IS', 'WA', 'PR', 'BD', 'AT',              // Africa / CEE / Greece
])

/**
 * True when a symbol names a listing on a non-US venue.
 *
 * Used by adoption (docs/design/adopted-book.md): a holding we cannot price, hold or monitor in the
 * US market is EXCLUDED from an adopted book rather than carried as an unmanageable row — being in a
 * book means being valued, weighted, researched and reviewed, and none of that is available for a
 * foreign line today. The user is told which ones and why; they are not silently dropped.
 *
 * ADRs are deliberately NOT caught here: NSRGY and BABA are US-quoted, priced in USD by the feed, and
 * tradable — which is the whole test. Only the foreign PRIMARY listing (NESN.SW) is excluded.
 */
export function isNonUsListing(symbol) {
    const s = String(symbol ?? '').trim().toUpperCase()
    const dot = s.lastIndexOf('.')
    if (dot < 1) return false
    return NON_US_EXCHANGE_SUFFIXES.has(s.slice(dot + 1))
}

// ISO-4217 codes for the currencies our data feeds actually quote pairs in. A six-character
// symbol made of two of these is a forex pair (EURUSD, GBPJPY, USDCHF…).
const FIAT_CODES = new Set([
    'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF',   // majors
    'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'TRY', 'ZAR',   // European + EM crosses
    'MXN', 'SGD', 'HKD', 'CNH', 'CNY', 'INR', 'ILS', 'RUB',
])

/**
 * True for a fiat currency pair (24/5 hours, not equity RTH).
 *
 * Order matters at every call site: BTCUSD is SIX characters of two known codes only if you
 * forget BTC isn't fiat — so `isCrypto` must be asked first. It is, in `_sessionForSymbol`,
 * and BTC/ETH/… are deliberately absent from FIAT_CODES as a second line of defence.
 *
 * This exists because the classless fallback used to answer "equity" for everything that was
 * neither crypto nor an index future, which told every caller that EURUSD is shut at 3am.
 */
export function isForex(symbol) {
    if (symbol == null) return false
    const s = normSymbol(symbol)   // 'EUR/USD' / 'EURUSD=X' → 'EURUSD'
    if (s.length !== 6) return false
    return FIAT_CODES.has(s.slice(0, 3)) && FIAT_CODES.has(s.slice(3))
}

/**
 * True during the CME equity-index session: Sun 18:00 ET → Fri 17:00 ET, minus the
 * daily 17:00–18:00 ET maintenance break (Mon–Thu). Holidays not excluded.
 */
export function isFuturesOpen(date = new Date()) {
    const et   = _etWall(date)
    const day  = et.getDay()
    const mins = et.getHours() * 60 + et.getMinutes()

    if (day === 6) return false                  // Saturday: closed all day
    if (day === 0) return mins >= FUT_EVE_OPEN    // Sunday: opens 18:00 ET
    if (day === 5) return mins < FUT_DAY_CLOSE    // Friday: closes 17:00 ET into the weekend
    // Mon–Thu: open except the 17:00–18:00 ET maintenance break.
    return mins < FUT_DAY_CLOSE || mins >= FUT_EVE_OPEN
}

/** Epoch ms of the next futures-session open. Returns now if already open. */
export function nextFuturesOpenMs(date = new Date()) {
    if (isFuturesOpen(date)) return date.getTime()

    const et   = _etWall(date)
    const day  = et.getDay()
    const mins = et.getHours() * 60 + et.getMinutes()

    // Daily maintenance break (Mon–Thu) or Sunday pre-open: reopens the same day at 18:00 ET.
    if ((day >= 1 && day <= 4 && mins >= FUT_DAY_CLOSE) || day === 0) {
        return date.getTime() + (FUT_EVE_OPEN - mins) * 60_000
    }
    // Weekend close (Fri ≥17:00 / Sat): walk forward to Sunday 18:00 ET.
    const minutesToMidnight = 24 * 60 - mins
    const fullDaysToSunday  = day === 5 ? 1 : 0   // Fri→Sun spans Sat; Sat→Sun spans none
    return date.getTime() + (minutesToMidnight + fullDaysToSunday * 24 * 60 + FUT_EVE_OPEN) * 60_000
}

/**
 * True during the forex week: Sun 17:00 ET → Fri 17:00 ET, continuous (no daily
 * maintenance break). Holidays not excluded.
 */
export function isForexOpen(date = new Date()) {
    const et   = _etWall(date)
    const day  = et.getDay()
    const mins = et.getHours() * 60 + et.getMinutes()

    if (day === 6) return false                    // Saturday: closed all day
    if (day === 0) return mins >= FX_OPEN_CLOSE     // Sunday: opens 17:00 ET
    if (day === 5) return mins < FX_OPEN_CLOSE      // Friday: closes 17:00 ET into the weekend
    return true                                     // Mon–Thu: open all day
}

/** Epoch ms of the next forex-session open (Sun 17:00 ET). Returns now if open. */
export function nextForexOpenMs(date = new Date()) {
    if (isForexOpen(date)) return date.getTime()

    const et   = _etWall(date)
    const day  = et.getDay()
    const mins = et.getHours() * 60 + et.getMinutes()

    // Sunday before the open → reopens later today at 17:00 ET.
    if (day === 0 && mins < FX_OPEN_CLOSE) return date.getTime() + (FX_OPEN_CLOSE - mins) * 60_000

    // Weekend close (Fri ≥17:00 / Sat) → walk forward to Sunday 17:00 ET.
    const minutesToMidnight = 24 * 60 - mins
    const fullDaysToSunday  = day === 5 ? 1 : 0   // Fri→Sun spans Sat; Sat→Sun spans none
    return date.getTime() + (minutesToMidnight + fullDaysToSunday * 24 * 60 + FX_OPEN_CLOSE) * 60_000
}

/**
 * The US equity session's close on `day` (YYYY-MM-DD, ET), in minutes after midnight ET: 13:00 on the NYSE's rule-based
 * early closes — the day after Thanksgiving (the 4th Thursday of November), Christmas Eve and July 3 when they fall on a
 * weekday (July 3 is a full holiday when July 4 is a Saturday) — else 16:00. Holidays are not known here. Pure.
 */
export function equityCloseMin(day) {
    const [y, m, d] = String(day).split('-').map(Number)
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
    if (wd === 0 || wd === 6) return CLOSE
    const thanksgiving = 22 + ((4 - new Date(Date.UTC(y, 10, 1)).getUTCDay() + 7) % 7)
    const early = (m === 11 && d === thanksgiving + 1) || (m === 12 && d === 24)
        || (m === 7 && d === 3 && new Date(Date.UTC(y, 6, 4)).getUTCDay() !== 6)
    return early ? 13 * 60 : CLOSE
}

/**
 * THE NYSE'S FULL HOLIDAYS on `day` (YYYY-MM-DD, ET) → its name, or null. Rule-based like equityCloseMin (no table to
 * keep): New Year's Day, Martin Luther King Jr. Day, Washington's Birthday, Good Friday, Memorial Day, Juneteenth,
 * Independence Day, Labor Day, Thanksgiving, Christmas. A fixed date on a Saturday is kept the Friday before, on a
 * Sunday the Monday after — except New Year's Day on a Saturday, not kept at all (the NYSE's rule). One-off closures
 * (a national day of mourning) are not known. Pure.
 * Read by Today's list (2026-12-08: no list, no card on a holiday); the session gates above still ignore holidays.
 */
export function nyseHoliday(day) {
    const [y, m, d] = String(day).split('-').map(Number)
    if (!y || !m || !d) return null
    const wdOf = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay()
    const wd = wdOf(y, m, d)
    if (wd === 0 || wd === 6) return null
    // The nth weekday `w` of month `mm` (n = -1: the last).
    const nth = (mm, w, n) => {
        if (n > 0) return 1 + ((w - wdOf(y, mm, 1) + 7) % 7) + (n - 1) * 7
        const last = new Date(Date.UTC(y, mm, 0)).getUTCDate()
        return last - ((wdOf(y, mm, last) - w + 7) % 7)
    }
    // A fixed date as kept: Sat → Fri before, Sun → Mon after (so Dec 31 can keep the next year's New Year's Day — not
    // the NYSE's way, handled below).
    const kept = (mm, dd) => {
        const w = wdOf(y, mm, dd)
        const t = new Date(Date.UTC(y, mm - 1, dd + (w === 6 ? -1 : w === 0 ? 1 : 0)))
        return [t.getUTCMonth() + 1, t.getUTCDate()]
    }
    const is = ([mm, dd]) => m === mm && d === dd
    // Good Friday: two days before Easter Sunday (anonymous Gregorian computus).
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, dd_ = Math.floor(b / 4), e = b % 4
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - dd_ - g + 15) % 30
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, mm_ = Math.floor((a + 11 * h + 22 * l) / 451)
    const easterMonth = Math.floor((h + l - 7 * mm_ + 114) / 31), easterDay = ((h + l - 7 * mm_ + 114) % 31) + 1
    const gf = new Date(Date.UTC(y, easterMonth - 1, easterDay - 2))
    if (m === 1 && d === 1) return 'New Year’s Day'
    if (m === 1 && d === 2 && wd === 1) return 'New Year’s Day'   // Jan 1 on a Sunday
    if (m === 1 && d === nth(1, 1, 3)) return 'Martin Luther King Jr. Day'
    if (m === 2 && d === nth(2, 1, 3)) return 'Washington’s Birthday'
    if (m === gf.getUTCMonth() + 1 && d === gf.getUTCDate()) return 'Good Friday'
    if (m === 5 && d === nth(5, 1, -1)) return 'Memorial Day'
    if (y >= 2022 && is(kept(6, 19))) return 'Juneteenth'
    if (is(kept(7, 4))) return 'Independence Day'
    if (m === 9 && d === nth(9, 1, 1)) return 'Labor Day'
    if (m === 11 && d === nth(11, 4, 4)) return 'Thanksgiving Day'
    if (is(kept(12, 25))) return 'Christmas Day'
    return null
}

/** True between 9:30 and 16:00 ET on a weekday. */
export function isMarketOpen(date = new Date()) {
    const et  = _etWall(date)
    const day = et.getDay()
    if (day === 0 || day === 6) return false
    const mins = et.getHours() * 60 + et.getMinutes()
    return mins >= OPEN && mins < CLOSE
}

/**
 * Epoch ms of the next regular-session open (9:30 ET). Returns now if already
 * open. DST transitions during the gap may shift the result by up to an hour
 * (twice a year) — acceptable for a "next open" hint.
 */
export function nextMarketOpenMs(date = new Date()) {
    if (isMarketOpen(date)) return date.getTime()

    const et   = _etWall(date)
    const day  = et.getDay()
    const mins = et.getHours() * 60 + et.getMinutes()

    let minutesUntil
    if (day >= 1 && day <= 5 && mins < OPEN) {
        // Opens later today
        minutesUntil = OPEN - mins
    } else {
        // Walk forward to the next weekday's 09:30
        const minutesToMidnight = 24 * 60 - mins
        let addDays  = 1
        let probeDay = (day + 1) % 7
        while (probeDay === 0 || probeDay === 6) {
            addDays++
            probeDay = (probeDay + 1) % 7
        }
        minutesUntil = minutesToMidnight + (addDays - 1) * 24 * 60 + OPEN
    }
    return date.getTime() + minutesUntil * 60_000
}

/**
 * Resolve an explicit asset class (set by the chat assistant) to a session, or null
 * when missing/unrecognised so the caller falls back to the symbol heuristic.
 * @param {string} [assetClass] 'stock'|'etf'|'futures'|'forex'|'crypto' (synonyms ok)
 * @returns {'crypto'|'forex'|'futures'|'equity'|null}
 */
function _sessionForClass(assetClass) {
    if (!assetClass) return null
    switch (String(assetClass).toLowerCase().trim()) {
        case 'crypto': case 'cryptocurrency':                       return 'crypto'
        case 'forex':  case 'fx': case 'currency': case 'currencies': return 'forex'
        case 'future': case 'futures':                              return 'futures'
        case 'stock':  case 'stocks': case 'equity': case 'equities': case 'etf': return 'equity'
        default:                                                    return null
    }
}

/**
 * Heuristic session from the symbol alone (back-compat for ideas with no class, and the only
 * thing available to a caller that knows a ticker but not its class — e.g. the `get_quote`
 * market-status rider). Crypto is tested FIRST so BTCUSD never reads as a fiat pair.
 */
function _sessionForSymbol(symbol) {
    if (isCrypto(symbol))  return 'crypto'
    if (isFutures(symbol)) return 'futures'
    if (isForex(symbol))   return 'forex'
    return 'equity'
}

/**
 * THE session classifier — explicit class first, symbol heuristic second. Everything that needs
 * to know which calendar an asset trades on goes through here, so a caller can never disagree
 * with the gate about what kind of thing it is looking at.
 * @param {string} symbol
 * @param {string} [assetClass]
 * @returns {'crypto'|'forex'|'futures'|'equity'}
 */
export function sessionFor(symbol, assetClass) {
    return _sessionForClass(assetClass) ?? _sessionForSymbol(symbol)
}

/**
 * Whether an asset's market is tradeable right now. Single gate used by the monitor
 * and order-state logic. Prefers the explicit `assetClass` (assistant-set); falls
 * back to a symbol heuristic for ideas saved before the class field existed.
 * @param {string} symbol
 * @param {string} [assetClass]
 * @param {Date}   [date]  instant to evaluate (defaults to now; injectable for tests)
 */
export function isAssetOpen(symbol, assetClass, date = new Date()) {
    switch (sessionFor(symbol, assetClass)) {
        case 'crypto':  return true
        case 'forex':   return isForexOpen(date)
        case 'futures': return isFuturesOpen(date)
        default:        return isMarketOpen(date)
    }
}

/**
 * Market status for an asset (class-aware, symbol fallback). THE one read — the HTTP endpoint,
 * the FE hook, the monitors' sleep-until and the agent-facing formatter all consume this, so
 * there is exactly one answer to "is this open" in the app.
 *
 * `session` and `phase` are carried alongside so a caller that wants to SAY something about the
 * status (the agent formatter) doesn't have to re-derive the classification and risk drifting
 * from the gate. Existing consumers read `open`/`nextOpenMs` and ignore the rest.
 *
 * @param {string} symbol
 * @param {string} [assetClass]
 * @param {Date}   [date]  instant to evaluate (defaults to now; injectable for tests)
 * @returns {{ open: boolean, isCrypto: boolean, nextOpenMs: number|null, session: string, phase: string }}
 */
export function getMarketStatus(symbol, assetClass, date = new Date()) {
    const session = sessionFor(symbol, assetClass)
    const phase   = sessionPhase(symbol, assetClass, date)
    const base    = { isCrypto: session === 'crypto', session, phase }

    switch (session) {
        case 'crypto':
            return { open: true, nextOpenMs: null, ...base }
        case 'forex': {
            const open = isForexOpen(date)
            return { open, nextOpenMs: open ? null : nextForexOpenMs(date), ...base }
        }
        case 'futures': {
            const open = isFuturesOpen(date)
            return { open, nextOpenMs: open ? null : nextFuturesOpenMs(date), ...base }
        }
        default: {
            const open = isMarketOpen(date)
            return { open, nextOpenMs: open ? null : nextMarketOpenMs(date), ...base }
        }
    }
}

/**
 * Coarse SESSION-OF-DAY phase, for weighting an intraday entry/management decision.
 * Asset-class-aware: crypto/forex are ~24h → '24h' (session texture immaterial); index futures use the
 * equity cash-session texture during RTH and 'overnight' outside it; equities get the RTH phase plus
 * pre/after-market and weekend. ET-based (DST-correct via _etWall). This is a LABEL the assessment
 * prompt interprets like a discretionary trader — not a hard rule. Pure (date injectable for tests).
 * @returns {'24h'|'overnight'|'closed'|'pre-market'|'after-hours'|'opening'|'mid'|'lunch'|'power'|'into-close'}
 */
export function sessionPhase(symbol, assetClass, date = new Date()) {
    const session = _sessionForClass(assetClass) ?? _sessionForSymbol(symbol)
    if (session === 'crypto' || session === 'forex') return '24h'

    const et  = _etWall(date)
    const day = et.getDay()
    if (day === 0 || day === 6) return session === 'futures' ? 'overnight' : 'closed'
    const mins = et.getHours() * 60 + et.getMinutes()

    // Outside equity RTH: index futures still trade (thin 'overnight'); equities are pre/after-market.
    if (mins < OPEN)   return session === 'futures' ? 'overnight' : 'pre-market'
    if (mins >= CLOSE) return session === 'futures' ? 'overnight' : 'after-hours'

    // Within the RTH cash session — the texture that matters for equities AND index futures.
    if (mins < 10 * 60)          return 'opening'     // 09:30–10:00
    if (mins < 11 * 60 + 30)     return 'mid'         // 10:00–11:30
    if (mins < 13 * 60 + 30)     return 'lunch'       // 11:30–13:30 (thin, chop-prone)
    if (mins < 15 * 60)          return 'mid'         // 13:30–15:00
    if (mins < 15 * 60 + 50)     return 'power'       // 15:00–15:50 (power hour)
    return 'into-close'                               // 15:50–16:00
}

/**
 * Epoch ms of the start of the current trading "day" for an asset — the boundary a
 * cumulative-volume condition sums from (see [[project_intrabar_cumulative_volume]]).
 *   • equity → today's RTH open, 09:30 ET (pre/post-market ignored for now).
 *   • crypto / futures / forex → UTC midnight of the current UTC date.
 * Futures use calendar midnight by design — this intentionally differs from the
 * exchange's ~18:00 ET session reset.
 * @param {string} symbol
 * @param {string} [assetClass]
 * @param {Date}   [date]
 * @returns {number} epoch ms
 */
export function sessionStartMs(symbol, assetClass, date = new Date()) {
    const session = _sessionForClass(assetClass) ?? _sessionForSymbol(symbol)
    if (session === 'equity') {
        const et  = _etWall(date)
        const off = tzOffsetMs(date, ET)   // ET→UTC offset (negative)
        // 09:30 on the ET calendar date, expressed in UTC ms.
        return Date.UTC(et.getFullYear(), et.getMonth(), et.getDate(), 9, 30) - off
    }
    // crypto / futures / forex → UTC midnight of the current UTC date.
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}


// ─── Candle closes ─────────────────────────────────────────────────────────────
//
// Talos reads on every candle close of the rung it is watching (docs/design/talos-per-candle.md),
// so "when does the next `rung` bar close for this instrument" has to have exactly one answer in
// the app. It lives here, beside the gate, because it IS session math: a 4hr bar that would close
// at 20:00 ET closes at 16:00 when the equity session does, and a daily bar closes when the
// session closes, not at midnight.
//
// Alignment follows the providers' bars, and barStartMs below is the one statement of it: intraday
// bars are multiples of the width from an ANCHOR — the 09:30 ET open for an equity (FMP's hourly
// bars run 09:30, 10:30 … and its 4hr bars 09:30–13:30, 13:30–16:00), ET midnight for futures,
// UTC midnight for crypto and forex — and a bar cut short by the session close closes WITH the
// session. Daily/weekly/monthly bars close at the session's daily close (equity 16:00 ET,
// futures/forex 17:00 ET, crypto 00:00 UTC), on the last trading day of the week/month
// respectively. Holidays are not excluded — same approximation as the gate.
//
// UNTIL 2026-10-21 EQUITY BARS WERE ANCHORED AT MIDNIGHT TOO, which is not where the provider puts
// them: a 4hr read woke at 12:00 ET onto a bar that closes at 13:30, the FMP dedupe stamped the
// 09:30 hourly bar "09:00", and the 2hr/4hr bars built from hourlies were counted back from the
// newest bar, so they started somewhere different every day and spanned two sessions. EXPD
// (2026-10-19) was read at 13:24 ET, six minutes before the retest bar it was waiting for closed.
// FOREX moved from ET to UTC midnight the same week: FMP's forex bars sit on the UTC grid (its
// dedupe floors them on the epoch), so an ET-anchored 4hr schedule woke an hour off every bar, and
// 2hr/4hr bars the fallback built from hourlies landed on a different grid from FMP's own.

/**
 * Where the `widthMin` intraday bar that contains `ms` STARTS, for this instrument. THE answer the
 * scheduler (nextCandleCloseMs), the provider's dedupe (fmp.price) and the 2hr/4hr aggregation
 * (candleInterval.aggregateCandles) all take, so a bar is the same bar in all three. Pure.
 *
 * @param {string} symbol
 * @param {string|null} assetClass
 * @param {number} ms        any instant inside the bar
 * @param {number} widthMin  bar width in minutes
 * @returns {number} epoch ms
 */
export function barStartMs(symbol, assetClass, ms, widthMin) {
    const widthMs = widthMin * 60_000
    const session = sessionFor(symbol, assetClass)
    let anchor
    if (session === 'crypto' || session === 'forex') {
        const t = new Date(ms)
        anchor = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())
    } else {
        const { y, m, d } = _etParts(ms)
        anchor = _etMs(y, m, d, session === 'equity' ? OPEN : 0)
    }
    return anchor + Math.floor((ms - anchor) / widthMs) * widthMs
}

/**
 * barStartMs as a bucket key over EPOCH-SECOND candle timestamps — what aggregateCandles takes to
 * build a `widthMin` bar from finer ones. Pure.
 */
export function barBucketOf(symbol, assetClass, widthMin) {
    return tsSec => barStartMs(symbol, assetClass, tsSec * 1000, widthMin)
}

/** ET daily close, in minutes from midnight, per session. Crypto closes its day at UTC midnight. */
const DAILY_CLOSE_MIN = { equity: CLOSE, futures: FUT_DAY_CLOSE, forex: FX_OPEN_CLOSE }

/** ET calendar parts of an instant. */
function _etParts(ms) {
    const et = _etWall(new Date(ms))
    return { y: et.getFullYear(), m: et.getMonth(), d: et.getDate() }
}

/** ET wall-clock (calendar date + minutes from midnight) → epoch ms. */
function _etMs(y, m, d, mins) {
    const guess = Date.UTC(y, m, d, Math.floor(mins / 60), mins % 60)
    return guess - tzOffsetMs(new Date(guess), ET)
}

/** Day of week of an ET calendar date. */
const _dow = (y, m, d) => new Date(y, m, d).getDay()
const _isWeekday = (y, m, d) => { const w = _dow(y, m, d); return w >= 1 && w <= 5 }

/**
 * Epoch ms of the next `rung` candle close for an asset, strictly after `nowMs`. Unknown rung →
 * null, so the caller owns the fallback. Pure given `nowMs`.
 *
 * @param {string} symbol
 * @param {string} [assetClass]
 * @param {string} rung         '5min' … '4hr' | 'day' | 'week' | 'month'
 * @param {number} [nowMs]
 * @returns {number|null}
 */
export function nextCandleCloseMs(symbol, assetClass, rung, nowMs = Date.now()) {
    const spec = parseTimeframe(rung)
    if (!spec || !rung) return null
    const session = sessionFor(symbol, assetClass)

    switch (spec.timeSpan) {
        case 'minute': return _nextIntradayClose(symbol, assetClass, session, spec.multiplier, nowMs)
        case 'hour':   return _nextIntradayClose(symbol, assetClass, session, spec.multiplier * 60, nowMs)
        case 'day':    return _nextDailyClose(session, nowMs)
        case 'week':   return _nextWeeklyClose(session, nowMs)
        case 'month':  return _nextMonthlyClose(session, nowMs)
        default:       return null
    }
}

function _nextIntradayClose(symbol, assetClass, session, widthMin, nowMs) {
    const widthMs = widthMin * 60_000
    // A shut market has no bar in progress: the first bar of the next session is the one closing.
    const start = isAssetOpen(symbol, assetClass, new Date(nowMs))
        ? nowMs
        : getMarketStatus(symbol, assetClass, new Date(nowMs)).nextOpenMs

    // The end of the bar `start` falls in — the same bar the provider serves (barStartMs).
    const candidate = barStartMs(symbol, assetClass, start, widthMin) + widthMs
    if (session === 'crypto') return candidate

    // The session may shut before the clock boundary — then the bar closes with the session. The
    // gate is the one place that knows every session's close, so ask it rather than repeat it.
    for (let t = start + 60_000; t < candidate; t += 60_000) {
        if (!isAssetOpen(symbol, assetClass, new Date(t))) return t
    }
    return candidate
}

function _nextDailyClose(session, nowMs) {
    if (session === 'crypto') {
        const t = new Date(nowMs)
        return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1)
    }
    const closeMin  = DAILY_CLOSE_MIN[session]
    const { y, m, d } = _etParts(nowMs)
    for (let dd = 0; dd < 8; dd++) {
        if (!_isWeekday(y, m, d + dd)) continue
        const at = _etMs(y, m, d + dd, closeMin)
        if (at > nowMs) return at
    }
    return null   // unreachable: eight days always hold a weekday close after now
}

function _nextWeeklyClose(session, nowMs) {
    if (session === 'crypto') {
        // A crypto week closes at Monday 00:00 UTC.
        const t = new Date(nowMs)
        const dow = t.getUTCDay()
        const daysToMonday = ((8 - dow) % 7) || 7
        return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + daysToMonday)
    }
    const closeMin  = DAILY_CLOSE_MIN[session]
    const { y, m, d } = _etParts(nowMs)
    for (let dd = 0; dd < 8; dd++) {
        if (_dow(y, m, d + dd) !== 5) continue
        const at = _etMs(y, m, d + dd, closeMin)
        if (at > nowMs) return at
    }
    return null
}

function _nextMonthlyClose(session, nowMs) {
    if (session === 'crypto') {
        const t = new Date(nowMs)
        return Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)
    }
    const closeMin = DAILY_CLOSE_MIN[session]
    const { y, m } = _etParts(nowMs)
    for (let mm = 0; mm < 2; mm++) {
        // Walk back from the month's last calendar day to its last weekday.
        let d = new Date(y, m + mm + 1, 0).getDate()
        while (!_isWeekday(y, m + mm, d)) d--
        const at = _etMs(y, m + mm, d, closeMin)
        if (at > nowMs) return at
    }
    return null
}
