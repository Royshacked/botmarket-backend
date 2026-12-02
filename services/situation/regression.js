// WEEKLY SERIES AND THEIR REGRESSION — pure, no imports: the industries' sensitivities (exposure.js) and a book's own
// betas (allocationChecks.service) share them. Kept apart from exposure.js so a caller does not load its providers.

/** The ISO week key of a date (YYYY-Www), Monday-based. Pure. */
export function weekKey(iso) {
    const d = new Date(`${iso}T00:00:00Z`)
    const day = (d.getUTCDay() + 6) % 7
    d.setUTCDate(d.getUTCDate() - day + 3)
    const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4))
    const week = 1 + Math.round(((d - firstThu) / 864e5 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7)
    return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

/** Dated values → the LAST value of each week, `Map(week → value)`. Pure. */
export function weekly(points) {
    const out = new Map()
    for (const p of [...points].sort((a, b) => a.date.localeCompare(b.date))) if (Number.isFinite(p.value)) out.set(weekKey(p.date), p.value)
    return out
}

/** Ordinary least squares of y on x → `{ slope, t, n }` (null under 10 points or no spread). Pure. */
export function ols(x, y) {
    const n = Math.min(x.length, y.length)
    if (n < 10) return null
    const mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n
    let sxx = 0, sxy = 0
    for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my) }
    if (sxx === 0) return null
    const slope = sxy / sxx, a = my - slope * mx
    let sse = 0
    for (let i = 0; i < n; i++) sse += (y[i] - a - slope * x[i]) ** 2
    const se = Math.sqrt(sse / (n - 2) / sxx)
    return { slope, t: se > 0 ? slope / se : 0, n }
}
