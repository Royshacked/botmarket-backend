// SIZES — ONE SHARED MECHANISM (docs/design/network-architecture.md §9b; Roy, 2026-12-15: "a shared mechanism to all";
// "the move should be effected from the effect itself (a big contract vs a small contract) and the regular move the way
// Prometheus measures it").
//
// A size is read from two parts:
//   1. THE EFFECT — the size the network gives an answer for an entity (small · medium · large), relative to that entity:
//      the model's judgment, read elsewhere;
//   2. THE REGULAR MOVE — the entity's own σ over the window, measured from its price line the way Prometheus measures a
//      stock (stockProfile: σ a month / a quarter / a day, stretched with time). It turns a size into percent by SIZE_SIGMA
//      (Prometheus's size guide, moved here so trades and the network read the same numbers).
//
// SIZE_SIGMA IS MEASURED (§9c, 2026-12-15): the memory's 1,592 priced company events over two years (network_history), each
// move beyond the market at +21 and +63 trading days in the name's own σ over that span, the noise taken out (robust:
// √(median z² / 0.455 − 1)), × 0.92 (σ beyond the market is that share of a stock's whole σ, median of the 40). News judged
// large ≈ 1.1σ, medium ≈ 0.7σ, small ≈ 0.65σ; earnings reports ≈ 1σ whatever the surprise. The labels stay three (Roy: the
// ongoing learning keeps them apart and re-measures them); `none` is not measured (no move) and stays ¼σ.
//
// WHICH ENTITIES GET WHICH (Roy, 2026-12-15): the input says. A kind with `sizedByMove` (companies and the indices, which have
// prices) reads the effect AND the move; the rest (sectors, industries, themes: no price line yet) the effect only, as words.
// A kind switches by its flag (kinds.js), with no change here. Pure.

/**
 * THE SPAN AN EVENT'S SIZE IS MEASURED ON, in months: SIZE_SIGMA is an event's move at +21 and +63 trading days in the name's
 * σ over that span, so ONE event is worth its size × the σ over these months — whatever window it falls in (the expected
 * return adds events up on it; view.expectedReturn). The ladder's thresholds stay on the window's σ (a move by the window's end).
 */
export const EFFECT_MONTHS = 3
/** A size as a share of the σ over the window. */
export const SIZE_SIGMA = Object.freeze({ none: 0.25, small: 0.65, medium: 0.7, large: 1.1 })
/** The sizes a window's ladder reads, smallest first (the score's win / lose arrays, by index). */
export const LADDER_SIZES = Object.freeze(['small', 'medium', 'large'])
/** A window is marked "a big move likely" when the chance of a LARGE move either way is at least this. A setting. */
export const BIG_AT = 0.35

/** A stored stock profile → its σ on the scales read: `{ day, swing, long }` as fractions per the scale's period, or null. Pure. */
export function sigmaOfProfile(profile, longRun = null) {
    const s = profile?.scales
    if (!s) return null
    const pick = (k) => (typeof s[k]?.sigma === 'number' && s[k].sigma > 0 ? s[k].sigma : null)
    const out = { day: pick('day'), swing: pick('swing'), long: pick('long') }
    if (!Object.values(out).some(Boolean)) return null
    // The two-year normal move, spikes capped (normalMove.service.js, §9c step 2): blended in by horizonSigma.
    return longRun > 0 ? { ...out, long_run: longRun } : out
}

/**
 * THE NORMAL MOVE OVER A HORIZON, BLENDED (§9c step 2, 2026-12-15). The recent σ (60 daily returns — the swing scale) is the
 * truth for the next weeks; over longer horizons a stock's move returns to its own long-run level (two years of daily
 * returns, spikes capped — `long_run`). The standard volatility forecast (GARCH-style): the variance a month moves from the
 * recent level toward the long-run one with a half-life of NORMAL_HALF_LIFE months; over h months the average is
 *   LR² + (R² − LR²) · (1 − e^(−λh)) / (λh),  λ = ln 2 / half-life.
 * Measured 2026-12-15 on the 44 read names: NVDA 24.5% a month recent vs 13.0% long-run (a spike); GSAT 2.9% vs 14.8% (a deal
 * pinning its price — the recent one is right near, the blend lifts it slowly). A month's σ, or null. Pure.
 */
export const NORMAL_HALF_LIFE = 2
export function blendedMonthSigma(recent, longRun, months, halfLife = NORMAL_HALF_LIFE) {
    if (!(recent > 0)) return longRun > 0 ? longRun : null
    if (!(longRun > 0) || !(months > 0)) return recent
    const lam = Math.LN2 / halfLife, w = (1 - Math.exp(-lam * months)) / (lam * months)
    return Math.sqrt(longRun ** 2 + (recent ** 2 - longRun ** 2) * w)
}

/**
 * A σ over `months`, as a fraction → the month scale's × √months, else the quarter's × √(months / 3), else the day's
 * × √(21 × months); null with none. `sigma`: `{ day, swing, long }` (prometheus/state.sigmaOf). Pure.
 */
export function horizonSigma(sigma, months) {
    if (!(months > 0)) return null
    if (sigma?.swing > 0) return blendedMonthSigma(sigma.swing, sigma.long_run, months) * Math.sqrt(months)
    if (sigma?.long > 0) return sigma.long * Math.sqrt(months / 3)
    if (sigma?.day > 0) return sigma.day * Math.sqrt(21 * months)
    return null
}

/**
 * What each size is worth for an entity over `months` → `{ small, medium, large }` as fractions, or null (sized by the
 * effect only: its kind is not sized by its move, or its σ is not known). `byMove`: the kind's flag. Pure.
 */
export function sizeMoves({ byMove, sigma, months }) {
    if (!byMove) return null
    const s = horizonSigma(sigma, months)
    if (!(s > 0)) return null
    return Object.fromEntries(LADDER_SIZES.map(k => [k, Math.round(SIZE_SIGMA[k] * s * 1000) / 1000]))
}

/**
 * The score's units (an answer's size weight, SIZE_WEIGHT in score.js: small 1, medium 2, large 3) in σ of the window and back
 * (Roy, 2026-12-15: the return a user sees is in percent). Straight between the sizes' points (0 → 0, 1 → small, 2 → medium,
 * 3 → large), past large on the last step's slope; the sign kept. Pure.
 */
const UNIT_POINTS = () => [[0, 0], [1, SIZE_SIGMA.small], [2, SIZE_SIGMA.medium], [3, SIZE_SIGMA.large]]
export function sigmaOfUnits(v) {
    if (!Number.isFinite(v) || v === 0) return 0
    const a = Math.abs(v), pts = UNIT_POINTS()
    for (let i = 1; i < pts.length; i++) if (a <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return Math.sign(v) * (y0 + (y1 - y0) * (a - x0) / (x1 - x0)) }
    const [x0, y0] = pts.at(-2), [x1, y1] = pts.at(-1)
    return Math.sign(v) * (y1 + (a - x1) * (y1 - y0) / (x1 - x0))
}
/** σ → the score's units (sigmaOfUnits read back). Pure. */
export function unitsOfSigma(z) {
    if (!Number.isFinite(z) || z === 0) return 0
    const a = Math.abs(z), pts = UNIT_POINTS()
    for (let i = 1; i < pts.length; i++) if (a <= pts[i][1]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return Math.sign(z) * (x0 + (x1 - x0) * (a - y0) / (y1 - y0)) }
    const [x0, y0] = pts.at(-2), [x1, y1] = pts.at(-1)
    return Math.sign(z) * (x1 + (a - y1) * (x1 - x0) / (y1 - y0))
}

const pct = (x) => `${Math.round(x * 100)}%`

/**
 * A score's window (`{ win: [3], lose: [3] }`, the chance of rising and of falling by at least each size) → its LADDER:
 * `{ up: [p…], down: [p…], moves: { small, medium, large } | null, big, line }`. `moves`: sizeMoves's, or null (words only).
 * `big`: a large move either way at BIG_AT or more. `line`: the window in one line. Null with no window. Pure.
 */
export function ladderOf(w, moves = null) {
    if (!w || !Array.isArray(w.win) || !Array.isArray(w.lose)) return null
    const up = LADDER_SIZES.map((_, i) => w.win[i] ?? null), down = LADDER_SIZES.map((_, i) => w.lose[i] ?? null)
    const big = (up[2] ?? 0) >= BIG_AT || (down[2] ?? 0) >= BIG_AT
    const by = (k) => (moves?.[k] ? `${pct(moves[k])}+` : `a ${k} move`)
    const side = (word, ps) => (ps[0] == null ? null : `${pct(ps[0])} ${word} (${pct(ps[1] ?? 0)} by ${by('medium')}, ${pct(ps[2] ?? 0)} by ${by('large')})`)
    const line = [side('up', up), side('down', down)].filter(Boolean).join(' · ')
    return { up, down, moves, big, line }
}
