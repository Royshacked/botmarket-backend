// Federal Reserve / macro events provider, backed by FRED (Federal Reserve Bank
// of St. Louis) — a free API. Feeds the Axl Radar "Fed" tab with upcoming
// high-impact US macro data releases + FOMC rate decisions.
//
// FREE-PLAN NOTES:
//  - FRED is free (just needs FRED_API_KEY) and has no forecasts/actuals — it's
//    a schedule of *when* each indicator prints, not consensus estimates. Paid
//    providers (FMP/Finnhub economic-calendar) add forecast/actual columns.
//  - Release IDs below were verified against the live API. FOMC decisions are
//    NOT in FRED's release feed (release 101 reports every calendar day), so
//    meeting dates come from the static schedule — update it annually.

import { logger } from '../services/logger.service.js'
import { createTtlCache } from '../services/ttlCache.util.js'
import { getJson } from '../services/http.util.js'
import { config } from '../services/config.js'

const LOG  = '[fred]'
const FRED_API_KEY = config.fredApiKey
const BASE = 'https://api.stlouisfed.org/fred'

// Curated high-impact US macro data releases: FRED release_id → display meta.
// `time` is the standard US release time (ET) — a stable convention, since FRED
// only carries the date. `desc` is a hand-written one-liner (shown on hover).
// `short` is the name a month-calendar cell has room for (2026-10-14).
const MACRO_RELEASES = {
    50:  { event: 'Employment Situation (Jobs)', short: 'Jobs',    impact: 'high',   time: '8:30a',  desc: 'Monthly jobs added + unemployment rate (NFP)' },
    10:  { event: 'CPI (Inflation)',             short: 'CPI',     impact: 'high',   time: '8:30a',  desc: 'Monthly change in consumer prices' },
    54:  { event: 'PCE / Personal Income',       short: 'PCE',     impact: 'high',   time: '8:30a',  desc: "Fed's preferred inflation gauge + income/spending" },
    53:  { event: 'GDP',                         short: 'GDP',     impact: 'high',   time: '8:30a',  desc: 'Quarterly economic output growth' },
    46:  { event: 'PPI',                         short: 'PPI',     impact: 'medium', time: '8:30a',  desc: 'Monthly change in wholesale/producer prices' },
    192: { event: 'JOLTS (Job Openings)',        short: 'JOLTS',   impact: 'medium', time: '10:00a', desc: 'Job openings, hires & quits' },
    9:   { event: 'Retail Sales',                short: 'Retail',  impact: 'medium', time: '8:30a',  desc: 'Monthly change in retail spending' },
    27:  { event: 'Housing Starts',              short: 'Housing', impact: 'low',    time: '8:30a',  desc: 'New residential construction (starts & permits)' },
    180: { event: 'Jobless Claims',              short: 'Claims',  impact: 'low',    time: '8:30a',  desc: 'Weekly new unemployment filings' },
}

// FOMC rate-decision dates (announcement day, the meeting's second day) — federalreserve.gov schedules.
// Update this list each year when the Fed publishes the next calendar.
// 2027: the REVISED tentative schedule of 2026-11-12 (press release monetary20261112a). The October 26-27 meeting is
// strategy only, with no policy decision, so it is not listed; the December meeting moved to November 16-17.
const FOMC_DATES = [
    '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17',
    '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
    '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09',
    '2027-07-28', '2027-09-15', '2027-11-17',
    '2028-01-26',
]

// The window shifts slowly, so a few-hours cache is plenty.
// Room for a few months of the Floor calendar besides the rolling windows.
const _cache = createTtlCache({ ttlMs: 6 * 60 * 60 * 1000, max: 24 }) // "from|to" -> events[]

// Once per process: the list is a yearly chore, and a line per request would bury it.
let _fomcWarned = false
function _warnFomcOnce(to) {
    if (_fomcWarned) return
    _fomcWarned = true
    logger.warn(LOG, `FOMC_DATES ends ${FOMC_DATES.at(-1)} — a window to ${to} shows no rate decisions after it; add the next year's schedule`)
}

function _isoOffset(days) {
    return new Date(Date.now() + days * 864e5).toISOString().slice(0, 10)
}

async function _releaseDates(releaseId, from, to) {
    const url = `${BASE}/release/dates?release_id=${releaseId}&api_key=${FRED_API_KEY}`
              + `&file_type=json&realtime_start=${from}&realtime_end=${to}`
              + `&include_release_dates_with_no_data=true&sort_order=asc&limit=40`
    const data = await getJson(url, { label: 'FRED /release/dates' })
    return Array.isArray(data?.release_dates) ? data.release_dates.map(d => d.date) : []
}

// Merge curated data-release entries with the in-window FOMC decision dates,
// sorted soonest-first. Pure — extracted so the assembly logic is unit-testable.
export function _assembleFedEvents(releaseEntries, from, to, fomcDates = FOMC_DATES) {
    const fomc = fomcDates
        .filter(d => d >= from && d <= to)
        .map(date => ({
            date, event: 'FOMC Rate Decision', short: 'FOMC', impact: 'high', kind: 'fomc',
            time: '2:00p', desc: 'Fed interest-rate decision + policy statement',
        }))
    return [...releaseEntries, ...fomc].sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Upcoming US macro / Fed events over the next `days`, as
 * [{ date, event, impact, kind }] sorted soonest-first. Merges curated FRED data
 * releases with the static FOMC decision schedule. Cached 6h per window.
 */
export async function fetchFedEvents({ days = 45, backDays = 0 } = {}) {
    // `backDays` opens the window BACKWARDS. The Radar tab wants what is coming (the default, 0);
    // the strategy monitor wants what has already landed since it last published, which is the
    // opposite direction over the same feed.
    return fetchFedEventsRange(_isoOffset(-backDays), _isoOffset(days))
}

/**
 * The same events over an explicit window — `from`/`to` as YYYY-MM-DD, inclusive. The Floor's
 * month calendar reads any month, past or coming, so it cannot be expressed as "the next N days".
 * One fetch path for both: fetchFedEvents only works out its window and lands here.
 */
export async function fetchFedEventsRange(from, to) {
    if (!FRED_API_KEY) {
        logger.warn(LOG, 'FRED_API_KEY is not set — Fed calendar unavailable')
        return []
    }
    const key = `${from}|${to}`

    const cached = _cache.get(key)
    if (cached) return cached

    // The FOMC list is static; past its last date the calendar shows no rate decisions at all.
    if (to > FOMC_DATES.at(-1)) _warnFomcOnce(to)

    try {
        const ids = Object.keys(MACRO_RELEASES)
        let failed = 0
        const perRelease = await Promise.all(ids.map(async (id) => {
            try {
                const dates = await _releaseDates(id, from, to)
                return dates.map(date => ({ date, ...MACRO_RELEASES[id], kind: 'data' }))
            } catch (err) {
                failed += 1
                logger.warn(LOG, 'FRED release fetch failed', id, err.message)
                return []
            }
        }))

        const events = _assembleFedEvents(perRelease.flat(), from, to)

        // A window with a failed release is served but not cached (CR 2026-10-14): one failed CPI
        // read would otherwise leave that month's grid without its CPI day for six hours.
        if (!failed) _cache.set(key, events)
        return events
    } catch (err) {
        logger.error(LOG, 'Error getting Fed events', err)
        return []
    }
}

// ─── What the market has PRICED IN ────────────────────────────────────────────
//
// The macro analogue of a consensus price target: a hard, continuously-updated observable to hold a
// house view AGAINST. The most useful top-down work is not "where will CPI be" — it is "the market
// is pricing X, we think Y, here is why", and that framing needs X to be a number somebody else set.
//
// Breakevens are the free half of that. The market-implied POLICY PATH (fed funds futures / OIS) is
// the other half and has no clean free source, so it is deliberately absent rather than faked — a
// desk quoting a made-up path would be worse than one that admits it cannot see it.
//
// Read as EXPECTATIONS with a caveat: a breakeven is the nominal-minus-real spread, so it carries an
// inflation risk premium and is not a pure forecast. The prompt is told to say so.
const PRICED_IN_SERIES = [
    ['breakeven_5y',   'T5YIE',  '5-year breakeven inflation'],
    ['breakeven_10y',  'T10YIE', '10-year breakeven inflation'],
    ['forward_5y5y',   'T5YIFR', '5y5y forward inflation expectation'],
    ['real_yield_10y', 'DFII10', '10-year TIPS real yield'],
]

// ─── The macro indicators ────────────────────────────────────────────────────
//
// These used to come from FMP's /economic-indicators, which returns two or three rows ending
// 2025-12-01 — nine months stale, and four desks (Pythia, Prometheus, Atlas, the institutional
// trading tools) read them as current. Pythia's REGIME is named off them, and the whole house
// pipeline is steered from that regime, so a published view quoted "unemployment 4.40%" as a fact
// about a labour market it had not seen since December.
//
// FRED carries the same measures to within a month or two, and this module already has the client,
// the key and the reader. The curve and the sector tape stay on FMP: both are current there and
// FRED does not serve either as conveniently.
//
// LABELS ARE THE OLD ONES on purpose. The snapshot's format is unchanged, so nothing downstream
// re-learns how to read it — only the numbers stop being stale.
const MACRO_SERIES = [
    ['Real GDP',           'GDPC1'],      // real GDP, chained 2017 dollars, quarterly
    ['CPI',                'CPIAUCSL'],   // CPI-U, all items, index
    ['Inflation (YoY)',    'CPIAUCSL'],   // derived below — YoY change on the same index
    ['Unemployment',       'UNRATE'],
    ['Fed funds rate',     'FEDFUNDS'],
    ['Consumer sentiment', 'UMCSENT'],
]

const _macroIndCache = createTtlCache({ ttlMs: 6 * 60 * 60 * 1000, max: 2 })

/** An observation a year before `date`, for the year-on-year leg. Null when FRED has no print. */
async function _yearAgo(seriesId, date) {
    const d = new Date(`${date}T00:00:00.000Z`)
    if (Number.isNaN(d.getTime())) return null
    d.setUTCFullYear(d.getUTCFullYear() - 1)
    const to = d.toISOString().slice(0, 10)
    const url = `${BASE}/series/observations?series_id=${seriesId}&api_key=${FRED_API_KEY}`
              + `&file_type=json&sort_order=desc&limit=1&observation_end=${to}`
    const data = await getJson(url, { label: 'FRED /series/observations (year-ago)' })
    const o = data?.observations?.[0]
    const v = Number(o?.value)
    return (o?.date && Number.isFinite(v)) ? { value: v, date: o.date } : null
}

/**
 * The macro indicators, newest print each → `[{ label, value, date }]` in the snapshot's own shape.
 *
 * A series that fails is DROPPED rather than zeroed, exactly as the FMP version dropped one: a
 * missing print and a reading of nothing are different facts. An empty array is a legitimate
 * answer and the caller keeps its other legs.
 */
export async function fetchMacroIndicators() {
    if (!FRED_API_KEY) return []
    const hit = _macroIndCache.get('indicators')
    if (hit) return hit

    const out = []
    for (const [label, seriesId] of MACRO_SERIES) {
        try {
            const latest = await _latest(seriesId)
            if (!latest) continue

            if (label === 'Inflation (YoY)') {
                // FRED publishes the index, not the rate. Computing it here keeps the snapshot
                // reading the way every desk already expects, off a series that is actually current.
                const prior = await _yearAgo(seriesId, latest.date)
                if (!prior || !prior.value) continue
                out.push({ label, value: Number((((latest.value / prior.value) - 1) * 100).toFixed(2)), date: latest.date })
                continue
            }
            out.push({ label, value: latest.value, date: latest.date })
        } catch (err) {
            logger.warn(LOG, `macro indicator ${label} unavailable (the rest still return)`, err.message)
        }
    }
    if (out.length) _macroIndCache.set('indicators', out)
    return out
}

// Daily series, so an hour is plenty and it keeps a chatty turn off the wire.
const _pricedInCache = createTtlCache({ ttlMs: 60 * 60 * 1000, max: 4 })

/** Latest observation for one FRED series → { value, date } | null. FRED writes '.' for no print. */
async function _latest(seriesId) {
    const url = `${BASE}/series/observations?series_id=${seriesId}&api_key=${FRED_API_KEY}`
              + `&file_type=json&sort_order=desc&limit=1`
    const data = await getJson(url, { label: 'FRED /series/observations' })
    const o    = data?.observations?.[0]
    const v   = Number(o?.value)
    return (o?.date && Number.isFinite(v)) ? { value: v, date: o.date } : null
}

/**
 * What the market has priced in, structured → `{ asOf, breakeven_5y, breakeven_10y, forward_5y5y,
 * real_yield_10y }` with each leg `{ value, date }` or null.
 *
 * A leg that fails is null and the rest still return: a partial read is genuinely more useful than
 * none, and a caller can see exactly which number is missing rather than guessing why the whole
 * thing is empty.
 */
export async function getPricedInRaw() {
    if (!FRED_API_KEY) {
        logger.warn(LOG, 'FRED_API_KEY is not set — priced-in levels unavailable')
        return null
    }
    const hit = _pricedInCache.get('latest')
    if (hit) return hit

    const legs = await Promise.all(PRICED_IN_SERIES.map(async ([key, id]) => {
        try { return [key, await _latest(id)] }
        catch (err) { logger.warn(LOG, 'FRED priced-in leg failed', id, err.message); return [key, null] }
    }))
    const out = Object.fromEntries(legs)
    if (Object.values(out).every(v => v === null)) return null   // nothing read → say so, don't ship an empty shell

    out.asOf = legs.map(([, v]) => v?.date).filter(Boolean).sort().at(-1) ?? null
    _pricedInCache.set('latest', out)
    return out
}

/** The same read, LLM-ready. Pure formatter — exported for testing. */
export function formatPricedIn(raw) {
    if (!raw) return 'Market-implied levels unavailable right now — say so rather than substituting your own estimate.'
    const line = ([key, , label]) => {
        const leg = raw[key]
        return leg ? `  ${label.padEnd(36)} ${leg.value.toFixed(2)}%` : `  ${label.padEnd(36)} unavailable`
    }
    return [
        `What the market has PRICED IN (FRED, ${raw.asOf ?? 'latest'}) — the benchmark your view must beat:`,
        ...PRICED_IN_SERIES.map(line),
        '',
        'Breakevens are nominal-minus-real, so they carry an inflation risk premium and are not a pure',
        'forecast. The market-implied POLICY PATH is not available to us — do not state one as fact.',
    ].join('\n')
}

/** What the market has priced in, LLM-ready. Cached 1h. */
export async function getPricedIn() {
    return formatPricedIn(await getPricedInRaw())
}

/**
 * Macro catalysts that have ALREADY LANDED, as plain `YYYY-MM-DD` — the strategy monitor's trigger
 * feed. Backward-looking on purpose: the monitor asks "has anything happened since I last published
 * that contradicts the model", which is a question about the past, not the schedule.
 *
 * High-impact releases and FOMC decisions only. A low-impact print is not a reason to re-author a
 * 3-12 month sector view, and a trigger that fires on everything is one nobody can act on.
 *
 * The default lookback comfortably spans the monitor's own floor (30 days), so no catalyst can slip
 * through the gap between two reviews.
 */
export async function fetchMacroCatalystDates({ backDays = 60 } = {}) {
    const events = await fetchFedEvents({ days: 1, backDays }).catch(() => [])
    return [...new Set(events.filter(e => e?.kind === 'fomc' || e?.impact === 'high').map(e => e.date))].sort()
}

/**
 * One FRED series' observations from `from` (YYYY-MM-DD) → `[{ date, value }]`, oldest first, FRED's '.' (no print)
 * dropped. Throws on a failed request (the caller decides what a missing series means); [] without FRED_API_KEY.
 * The situation network's regime section reads levels and directions from it (services/situation/state.data.js).
 */
export async function fetchSeries(seriesId, { from } = {}) {
    if (!FRED_API_KEY) return []
    const url = `${BASE}/series/observations?series_id=${encodeURIComponent(seriesId)}&api_key=${FRED_API_KEY}`
              + `&file_type=json&sort_order=asc${from ? `&observation_start=${from}` : ''}`
    const data = await getJson(url, { label: 'FRED /series/observations (range)' })
    return (data?.observations ?? [])
        .map(o => ({ date: o?.date, value: Number(o?.value) }))
        .filter(o => o.date && Number.isFinite(o.value) && o.value !== null && String(o.value) !== '')
}
