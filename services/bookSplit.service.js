// A BOOK'S SPLIT: the strategic core and the network-led (tactical) part (docs/design/atlas-on-network.md §3, §10 step 3;
// Roy, 2026-12-01). Computed by code and handed to Atlas as numbers — never his to set.
//
//   the horizon decides the shares   under a year 20 / 80 (the near window) · 1–3 years 50 / 50 · 3–10 years 65 / 35 ·
//                                    10 years or more 80 / 20 (the far window)
//   the network's record scales the tactical part   IN TEST (no verdict either way) × 1.0 — Roy: "I don't care now that
//                                    network untested. I test it myself in paper mode" · FAILING (graded and wrong) × 0.5 ·
//                                    PASSING (the declared rule) × 1.0. What the tactical part gives up goes to the core.
//
// The record is the scorecard's (services/situation/scorecard.js), read KEPT: once calls are gradable it reads ~3 MB of index
// lines (28 s over the free tier), so Atlas's turn waits at most RECORD_WAIT_MS for it and otherwise uses the last kept read,
// or says the record was not read. Both "in test" and "passing" are × 1.0, so an unread record can only miss a shrink — said.
import { logger } from './logger.service.js'

const LOG = '[bookSplit]'

/** The four horizons of the mandate card, and the split each sets. */
// `cadence`: the tactical part's review clock (atlas-on-network.md M3): weekly for a swing book, monthly for longer — the
// core has its own, yearly (networkTriggers.coreYearly).
export const HORIZONS = Object.freeze({
    under_1y: { label: 'Under a year', core: 0.20, window: 'near', cadence: 'weekly' },
    '1_3y': { label: '1–3 years', core: 0.50, window: 'far', cadence: 'monthly' },
    '3_10y': { label: '3–10 years', core: 0.65, window: 'far', cadence: 'monthly' },
    '10y_plus': { label: '10 years or more', core: 0.80, window: 'far', cadence: 'monthly' },
})
/** The tactical part's factor by the network's record. */
export const RECORD_FACTOR = Object.freeze({ in_test: 1.0, failing: 0.5, passing: 1.0 })
/** Graded evidence enough to call the network FAILING: this many weekly 6-month results with a non-positive mean. */
export const MIN_GRADED_WEEKS = 12
/** How long the record's read is kept, and how long a turn waits for a fresh one. */
export const RECORD_KEEP_MS = 6 * 60 * 60 * 1000
export const RECORD_WAIT_MS = 3000
/** A failed read with nothing kept before it is retried after this long. */
export const RECORD_RETRY_MS = 10 * 60 * 1000

/**
 * A mandate's horizon — the card's label, the old words, or a phrase — → a HORIZONS key, or null (unknown: no split).
 * Old answers: tactical / swing → under a year, strategic → 3–10 years (atlas-on-network.md §10 step 3). Pure.
 */
export function normalizeHorizon(h) {
    let s = String(h ?? '').toLowerCase().trim()
    if (!s) return null
    if (HORIZONS[s]) return s
    for (const [k, v] of Object.entries(HORIZONS)) if (s === v.label.toLowerCase() || s === v.label.toLowerCase().replace('–', '-')) return k
    // Number words → digits ("one to three years").
    s = s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|eighteen|twenty|thirty)\b/g, (w) => String(NUMBER_WORDS[w]))
    if (/10\s*\+|10 years or more|more than (a )?decade|decades/.test(s)) return '10y_plus'
    // A RANGE reads by its upper end ("3 to 10 years" → 3–10, "12-24 months" → 1–3), months as years; then a single number.
    const unit = String.raw`\s*(y(?:ea)?rs?|months?|mos?)\b`
    const range = s.match(new RegExp(String.raw`(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)${unit}`))
    const one = range ? null : s.match(new RegExp(String.raw`(\d+(?:\.\d+)?)\s*\+?${unit}`))
    const m = range ? { n: Number(range[2]), u: range[3] } : one ? { n: Number(one[1]), u: one[2] } : null
    if (m && m.n > 0) {
        const years = /^m/.test(m.u) ? m.n / 12 : m.n
        // A range ending at 10 is the card's "3–10 years"; ten years alone is "10 years or more".
        return years < 1 ? 'under_1y' : years <= 3 ? '1_3y' : (range ? years <= 10 : years < 10) ? '3_10y' : '10y_plus'
    }
    if (/\bdecade\b|retire/.test(s)) return '10y_plus'
    if (/under a year|less than a year|\bweeks?\b|\bmonths?\b|tactical|swing|\bshort(?:[\s-]?term)?\b/.test(s)) return 'under_1y'
    if (/\bmedium\b/.test(s)) return '1_3y'
    if (/strategic|\blong\b|long[\s-]term|\byears\b/.test(s)) return '3_10y'
    return null
}
const NUMBER_WORDS = Object.freeze({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, eighteen: 18, twenty: 20, thirty: 30 })

/**
 * The scorecard → the network's record: 'passing' (the declared rule), 'failing' (graded and wrong: a Brier worse than equal
 * odds on enough questions, or MIN_GRADED_WEEKS of 6-month results whose mean is not above zero), else 'in_test'. A check that
 * fails for want of data (the 12 months, a t-stat on a handful of weeks) is still 'in_test'. Pure.
 */
export function recordOf(card) {
    const v = card?.verdict
    if (!v) return 'in_test'
    if (v.pass) return 'passing'
    const all = card.nodes?.all ?? {}
    const m6 = card.industries?.m6 ?? {}
    const enoughQuestions = (all.questions ?? 0) >= 100
    if (enoughQuestions && Number.isFinite(all.brier) && Number.isFinite(all.equal_odds) && all.brier >= all.equal_odds) return 'failing'
    if ((m6.n ?? 0) >= MIN_GRADED_WEEKS && Number.isFinite(m6.mean) && m6.mean <= 0) return 'failing'
    return 'in_test'
}

/**
 * The split → `{ horizon, label, window, core, tactical, factor, record, record_read }`, or null for an unknown horizon. The
 * tactical part is the horizon's share × the record's factor; the core takes the rest. `record_read`: false when the record
 * could not be read in time (then 'in_test' is assumed, and said). Pure.
 */
export function bookSplit({ horizon, record = 'in_test', recordRead = true } = {}) {
    const key = normalizeHorizon(horizon)
    if (!key) return null
    const h = HORIZONS[key]
    const factor = RECORD_FACTOR[record] ?? 1
    const tactical = Math.round((1 - h.core) * factor * 1000) / 1000
    return { horizon: key, label: h.label, window: h.window, core: Math.round((1 - tactical) * 1000) / 1000, tactical, factor, record, record_read: recordRead }
}

const WHY = Object.freeze({
    in_test: 'the network is in its forward test — no verdict either way, so its full share (Roy: tested in paper)',
    passing: 'the network passes its declared test — its full share',
    failing: 'the network is graded and failing — half its share',
})

/** The split as Atlas's prompt block. Pure; null without a split. */
export function splitSection(split) {
    if (!split) return null
    const pct = (x) => `${Math.round(x * 100)}%`
    return [
        `THE BOOK'S SPLIT (computed by code from the mandate's horizon and the network's record — use these numbers, never set your own):`,
        `Core ${pct(split.core)} · tactical ${pct(split.tactical)} — a ${split.label.toLowerCase()} book; ${WHY[split.record] ?? split.record}.`,
        `The CORE is built from the long-run expected returns (get_long_run_returns) and the school; the TACTICAL part from the house's forecast on the ${split.window.toUpperCase()} window (get_forecast, view "book", window "${split.window}").`,
        split.record_read ? null : "The network's record could not be read in time — its full share was assumed; say so if the user asks how the split was set.",
    ].filter(Boolean).join('\n')
}

// ─── the kept record ─────────────────────────────────────────────────────────

const _deps = {
    now: () => Date.now(),
    card: async () => (await import('./situation/scorecard.js')).buildScorecard(),
}
export function _setDeps(d) { Object.assign(_deps, d) }
let _kept = null   // { at, promise, record }
export function _resetKept() { _kept = null }

/**
 * The network's record, kept RECORD_KEEP_MS (one read in flight) → `{ record, read }`. Waits at most `waitMs` for a read
 * in flight; past it, the last kept record (read: true) or 'in_test' (read: false). Never throws.
 */
export async function networkRecord({ waitMs = RECORD_WAIT_MS } = {}) {
    const now = _deps.now()
    if (!_kept || now - _kept.at > (_kept.keep ?? RECORD_KEEP_MS)) {
        const last = _kept?.record ?? null
        const promise = Promise.resolve().then(() => _deps.card()).then(recordOf)
        const entry = { at: now, promise, record: last }
        _kept = entry
        promise.then(r => { entry.record = r }, err => {
            logger.warn(LOG, 'the scorecard was not read', err.message)
            // A failed read is retried only after RECORD_RETRY_MS — not on every Atlas turn (each one a 20–30 s read).
            if (_kept === entry) _kept = { at: now, promise: Promise.resolve(last ?? undefined), record: last, keep: last ? RECORD_KEEP_MS : RECORD_RETRY_MS }
        })
    }
    const entry = _kept
    if (!entry) return { record: 'in_test', read: false }
    let timer
    const timeout = new Promise(res => { timer = setTimeout(() => res(undefined), waitMs) })
    try {
        const r = await Promise.race([entry.promise.catch(() => undefined), timeout])
        if (r) return { record: r, read: true }
        return entry.record ? { record: entry.record, read: true } : { record: 'in_test', read: false }
    } finally { clearTimeout(timer) }
}

/** A mandate's split, with the kept record → the split or null (no mandate, an unknown horizon). Never throws. */
export async function splitFor(mandate, opts = {}) {
    if (!mandate?.horizon || !normalizeHorizon(mandate.horizon)) return null
    const { record, read } = await networkRecord(opts)
    return bookSplit({ horizon: mandate.horizon, record, recordRead: read })
}
