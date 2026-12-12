// MEASURED SERIES AND THEIR PAST (docs/design/network-architecture.md §5): ONE service for every entity's measured series. For
// each: today's level and date, its last 12 months' average, and how far it moved over 3, 6, 12 and 18 months since 1985, as five
// shares of the past cases. The asking step sets its ranges by them, the odds step starts from them.
//
// Why code: asked to recall them, Luna missed the past badly (core inflation staying in range: 45% given, 73% measured), and
// thinking harder did not change that (2026-12-11).
//
// How a series is read (`read` in the catalogue), and so how its past is told:
//   level   a price, an index or a count: how far it moved, in % (a rate, unit '%': in points)
//   yoy     a year-on-year pace: in points, from a level like today's (a pace comes back toward its usual one)
//   qoq     a quarter's annualised pace, measured anew each period: its AVERAGE over the months ahead, from a level like today's
//   change  a month's change, measured anew each period: the same as qoq
//
// TO ADD A SERIES: one line in SERIES, and its id in an entity's sources (kinds.js).

import { fetchSeries } from '../../providers/fred.provider.js'

export const FROM = '1985-01-01'
export const STRETCHES = Object.freeze([3, 6, 12, 18])
export const SHARES = Object.freeze([0.1, 0.25, 0.5, 0.75, 0.9])
/** Fewer past cases than this say nothing. */
export const MIN_CASES = 24

/** The catalogue: FRED id → what it is, its unit, how it is read, and (`past`) an older series standing for its past. */
export const SERIES = Object.freeze({
    GDPC1: { label: 'Real GDP growth (quarter, annualised)', unit: '%', read: 'qoq' },
    UNRATE: { label: 'Unemployment rate', unit: '%', read: 'level' },
    PAYEMS: { label: 'Payrolls, monthly change', unit: 'k', read: 'change' },
    CPIAUCSL: { label: 'CPI inflation (year on year)', unit: '%', read: 'yoy' },
    PCEPILFE: { label: 'Core PCE inflation (year on year)', unit: '%', read: 'yoy' },
    DFEDTARU: { label: 'Fed funds target (upper)', unit: '%', read: 'level', past: 'FEDFUNDS' },
    DGS10: { label: '10-year Treasury yield', unit: '%', read: 'level' },
    DGS2: { label: '2-year Treasury yield', unit: '%', read: 'level' },
    DTWEXBGS: { label: 'US dollar, broad index', unit: '', read: 'level' },
    DCOILBRENTEU: { label: 'Brent crude, $/bbl', unit: '$', read: 'level' },
    ICSA: { label: 'Weekly jobless claims', unit: '', read: 'level' },
    MORTGAGE30US: { label: '30-year mortgage rate (Freddie Mac)', unit: '%', read: 'level' },
    MICH: { label: 'Inflation expected over 12 months (University of Michigan)', unit: '%', read: 'level' },
    UMCSENT: { label: 'Consumer sentiment (University of Michigan)', unit: '', read: 'level' },
    RSAFS: { label: 'Retail sales (year on year)', unit: '%', read: 'yoy' },
    RSFSDP: { label: 'Restaurant and bar sales (year on year)', unit: '%', read: 'yoy' },
    PCEC96: { label: 'Real consumer spending (year on year)', unit: '%', read: 'yoy' },
    CES0500000003: { label: 'Average hourly earnings (year on year)', unit: '%', read: 'yoy' },
    NEWORDER: { label: 'Core capital goods orders (year on year)', unit: '%', read: 'yoy' },
    USPBS: { label: 'Professional and business services jobs (year on year)', unit: '%', read: 'yoy' },
    HOUST: { label: 'Housing starts, thousands a year', unit: '', read: 'level' },
    EXHOSLUSM495S: { label: 'Existing home sales a year', unit: '', read: 'level' },
    TOTALSA: { label: 'Vehicle sales, millions a year', unit: '', read: 'level' },
    DRCCLACBS: { label: 'Credit card delinquency rate, banks', unit: '%', read: 'level' },
    DHHNGSP: { label: 'Natural gas, Henry Hub, $/MMBtu', unit: '$', read: 'level' },
    PCOPPUSDM: { label: 'Copper, $/tonne', unit: '$', read: 'level' },
})

const _io = { fetch: (id, from) => fetchSeries(id, { from }) }
export function _setIO(io) { Object.assign(_io, io) }

const monthOf = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length

/** A series' observations as its reading: a year-on-year change, a quarter's annualised growth, a month's change, or as is. Pure. */
export function pointsOf(read, obs) {
    if (read === 'yoy') {
        const byMonth = new Map(obs.map(o => [o.date.slice(0, 7), o.value]))
        return obs.map(o => {
            const prev = byMonth.get(`${Number(o.date.slice(0, 4)) - 1}${o.date.slice(4, 7)}`)
            return prev ? { date: o.date, value: (o.value / prev - 1) * 100 } : null
        }).filter(Boolean)
    }
    if (read === 'qoq') return obs.slice(1).map((o, i) => ({ date: o.date, value: ((o.value / obs[i].value) ** 4 - 1) * 100 }))
    if (read === 'change') return obs.slice(1).map((o, i) => ({ date: o.date, value: o.value - obs[i].value }))
    return obs
}

/** Points as one value a month (the month's mean) → `Map(month → value)`, the oldest first. Pure. */
export function byMonth(points) {
    const all = new Map()
    for (const p of points) { const m = monthOf(p.date); all.set(m, [...(all.get(m) ?? []), p.value]) }
    return new Map([...all].sort((a, b) => a[0] - b[0]).map(([m, xs]) => [m, mean(xs)]))
}

/** The values at SHARES of a list: `[10%, 25%, 50%, 75%, 90%]`. Pure. */
export function sharesOf(values) {
    const xs = [...values].sort((a, b) => a - b)
    return SHARES.map(p => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))])
}

/** How a past move is told: `pct` (in %), `points`, `from_like` (points, from a level like today's), `ahead` (the average ahead). Pure. */
export const pastKind = ({ read, unit }) => (read === 'qoq' || read === 'change' ? 'ahead' : read === 'yoy' ? 'from_like' : unit === '%' ? 'points' : 'pct')

/**
 * What a series did over each stretch → `{ kind, usual, like, stretches: [{ months, cases, shares }] }`, or null with too short a
 * past. `usual`: its own level's shares, for a pace; `like`: the third of its past today's level is in. Pure.
 */
export function pastOf(spec, points, today) {
    const past = byMonth(points), kind = pastKind(spec), levels = [...past.values()]
    if (levels.length < MIN_CASES) return null
    const sorted = [...levels].sort((a, b) => a - b), cut = (p) => sorted[Math.floor(p * sorted.length)]
    const third = (v) => (v < cut(1 / 3) ? 'lowest' : v < cut(2 / 3) ? 'middle' : 'highest')
    const comesBack = kind === 'from_like' || kind === 'ahead', like = comesBack ? third(today) : null
    const stretches = STRETCHES.map(months => {
        const cases = []
        for (const [m, v] of past) {
            if (like && third(v) !== like) continue
            if (kind === 'ahead') {
                const ahead = []
                for (let i = 1; i <= months; i++) if (past.has(m + i)) ahead.push(past.get(m + i))
                if (past.has(m + months)) cases.push(mean(ahead))
            } else if (past.has(m + months)) cases.push(kind === 'pct' ? (past.get(m + months) / v - 1) * 100 : past.get(m + months) - v)
        }
        return { months, cases: cases.length, shares: cases.length >= MIN_CASES ? sharesOf(cases) : null }
    }).filter(s => s.shares)
    return stretches.length ? { kind, usual: comesBack ? sharesOf(levels) : null, like, stretches } : null
}

/** One series measured at `asOf` → `{ id, label, unit, date, value, avg12, past }`, or null when it has no point by then. Pure. */
export function measure(id, obs, pastObs = obs, asOf) {
    const spec = SERIES[id], until = (xs) => (xs ?? []).filter(o => o.date <= asOf)
    const points = pointsOf(spec.read, until(obs))
    if (!points.length) return null
    const last = points.at(-1), year = points.filter(p => monthOf(p.date) > monthOf(last.date) - 12)
    return { id, label: spec.label, unit: spec.unit, date: last.date, value: last.value, avg12: mean(year.map(p => p.value)), past: pastOf(spec, pointsOf(spec.read, until(pastObs)), last.value) }
}

/**
 * Every series named, measured at `asOf` → `{ measured: Map(id → measure), gaps: [text] }`. Each is fetched once however many
 * entities name it; one that fails or has nothing by `asOf` is a gap. Never throws.
 */
export async function readSeries(ids, asOf) {
    const measured = new Map(), gaps = []
    await Promise.all([...new Set(ids)].map(async (id) => {
        if (!SERIES[id]) { gaps.push(`${id}: not in the catalogue`); return }
        try {
            const obs = await _io.fetch(id, FROM), older = SERIES[id].past ? await _io.fetch(SERIES[id].past, FROM) : obs
            const m = measure(id, obs, older, asOf)
            if (m) measured.set(id, m); else gaps.push(`${id}: nothing by ${asOf}`)
        } catch (err) { gaps.push(`${id}: ${err.message}`) }
    }))
    return { measured, gaps: gaps.sort() }
}

const signed = (v, digits) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`

/** One measure in plain lines, the same for every prompt that reads it. Pure. */
export function measureLines(m) {
    const digits = m.unit === 'k' ? 0 : m.unit === '%' ? 2 : Math.abs(m.value) >= 1000 ? 0 : 2
    const told = (v) => (m.unit === '$' ? `$${v.toFixed(digits)}` : `${v.toFixed(digits)}${m.unit}`)
    const head = `- ${m.label}: ${told(m.value)} (${m.date}); its last 12 months averaged ${told(m.avg12)}.`
    const p = m.past
    if (!p) return [head]
    const name = { pct: 'moved, in %', points: 'moved, in points', from_like: `moved, in points, from a level like today's (its ${p.like} third)`,
        ahead: `averaged over the months ahead, from a level like today's (its ${p.like} third)` }[p.kind]
    const list = (xs) => xs.map(v => (p.kind === 'ahead' ? told(v) : signed(v, p.kind === 'pct' ? 0 : 2))).join(' / ')
    return [head, ...(p.usual ? [`    usual level: ${p.usual.map(told).join(' / ')}`] : []), `    ${name}: ${p.stretches.map(s => `${s.months} months ${list(s.shares)}`).join('; ')}`]
}

/** Measures as the text every prompt reads, or '' for none. Pure. */
export function measuredText(measures) {
    if (!measures.length) return ''
    return [`MEASURED LEVELS AND THEIR PAST (code, official series since ${FROM.slice(0, 4)}). Each list of five numbers: 10%, 25%, 50%, 75% and 90% of the past cases were below them, so half of the cases lie between the second and the fourth.`,
        ...measures.flatMap(measureLines)].join('\n')
}
