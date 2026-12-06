// LAB (2026-12-06, docs/design/proteus-setup-layer.md §6 3–4 and §7 step 1): the constants of stockProfile VERSION 3.
//   1. THE YEARLY SCALE (H = 252, σ over a year) — long side: is its normal pullback a constant × σ over H on every name,
//      as v2 found at H 5 / 21 / 63 (lab-proteus-horizon.mjs)? And its target from the entry (lab-proteus-target.mjs's C).
//   2. THE SHORT SIDE at every scale — the bounces inside falls that went on (counterLegs short) and the short's target
//      from the entry; the profile reuses the long side's constants today.
// A measure of how stocks move — never shown to Proteus as a rule (§3 6). Daily bars of data/tmp/lab-fit-bars.json (102
// large caps, 10 years; survivors, so the long side is flattered and the short side's falls are fewer).
//   node scripts/lab-proteus-v3-scales.mjs
import fs from 'fs'
const { sigmaSeries, swingLegs, counterLegs, pairRecord } = await import('../services/stockProfile.engine.js')
const cache = JSON.parse(fs.readFileSync('data/tmp/lab-fit-bars.json', 'utf8'))

const SCALES = [
    { name: 'short term swing', H: 5, rev: 1, cap: 15, K: 2.08, T: 0.69 },
    { name: 'swing', H: 21, rev: 1, cap: 63, K: 1.73, T: 0.81 },
    { name: 'long term', H: 63, rev: 0.5, cap: 189, K: 0.94, T: 0.70 },
    { name: 'yearly (rev 0.5)', H: 252, rev: 0.5, cap: 504 },
    { name: 'yearly (rev 0.33)', H: 252, rev: 0.33, cap: 504 },
]
const MIN = 8
const q = (xs, p) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : null }
const corr = (x, y) => { const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n; let nu = 0, vx = 0, vy = 0; for (let i = 0; i < n; i++) { nu += (x[i] - mx) * (y[i] - my); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2 } return vx && vy ? nu / Math.sqrt(vx * vy) : NaN }
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—')
const pc = (x) => (Number.isFinite(x) ? `${(100 * x).toFixed(0)}%` : '—')

/** From each entry: the best move for the side (in σ) within `cap` bars, stopped out at K σ. Every `step`th entry. */
function excursions(bars, sig, from, to, K, cap, short, step) {
    const out = []
    for (let i = from; i < to - cap; i += step) {
        const s = sig[i]
        if (!(s > 0)) continue
        const c = bars[i].close, stop = short ? c * (1 + K * s) : c * (1 - K * s)
        let best = 0
        for (let j = i + 1; j <= i + cap; j++) {
            if (short ? bars[j].high >= stop : bars[j].low <= stop) break
            best = Math.max(best, short ? 1 - bars[j].low / c : bars[j].high / c - 1)
        }
        out.push(best / s)
    }
    return out
}

for (const sc of SCALES) {
    const cfg = { unit: sc.H, look: 60, cap: sc.cap, session: false }
    const step = sc.H >= 252 ? 5 : 1
    for (const short of [false, true]) {
        const per = []
        for (const [sym, bars] of Object.entries(cache)) {
            if (bars.length < 1500) continue
            const h = Math.floor(bars.length / 2)
            const sig = sigmaSeries(bars, cfg, null)
            const legs1 = swingLegs(bars.slice(0, h), sig.slice(0, h), 0, sc.rev), legs2 = swingLegs(bars, sig, h, sc.rev)
            const n1 = counterLegs(legs1, short).map(l => l.size / l.sig), n2 = counterLegs(legs2, short).map(l => l.size / l.sig)
            per.push({ sym, bars, sig, h, n1, n2, k1: n1.length >= MIN ? q(n1, 0.75) : null, k2: n2.length >= MIN ? q(n2, 0.75) : null })
        }
        const both = per.filter(p => p.k1 != null && p.k2 != null)
        // the POOLED constant when too few names have enough pullbacks in both halves (the yearly scale): every name's
        // pullbacks together, first half → second
        const pool1 = per.flatMap(p => p.n1), pool2 = per.flatMap(p => p.n2)
        const K = both.length >= 10 ? q(both.map(p => p.k1), 0.5) : q(pool1, 0.75)
        const K2 = both.length >= 10 ? q(both.map(p => p.k2), 0.5) : q(pool2, 0.75)
        console.log(`\n══ ${sc.name.toUpperCase()} — ${short ? 'SHORT' : 'LONG'} side · H ${sc.H}, turns at ${sc.rev}σ, trades ≤ ${sc.cap} sessions${sc.K ? ` · v2's constants stop ${sc.K}σ / target ${sc.T}σ` : ''} ══`)
        console.log(`  counter-moves: ${pool1.length} + ${pool2.length} (halves); names with ${MIN}+ in both halves: ${both.length}/${per.length}`)
        console.log(`  1. the stop (75th pct counter-move): ${f2(K)}σ first half → ${f2(K2)}σ second${both.length >= 10 ? ` (per-name medians; a name's own difference carries: corr ${f2(corr(both.map(p => p.k1), both.map(p => p.k2)))})` : ' (pooled — too few per name)'}`)
        if (!Number.isFinite(K)) continue
        // 2. the target from the entry: what 70% of entries reached within the cap before the stop
        const ex1 = per.map(p => q(excursions(p.bars, p.sig, 0, p.h, K, sc.cap, short, step), 0.3)).filter(Number.isFinite)
        const ex2 = per.map(p => q(excursions(p.bars, p.sig, p.h, p.bars.length, K, sc.cap, short, step), 0.3)).filter(Number.isFinite)
        const T = q(ex1, 0.5)
        console.log(`  2. the target from the entry (30th pct of the best move before the stop, median name): ${f2(T)}σ first half → ${f2(q(ex2, 0.5))}σ second (${f2(T / K)} : 1)`)
        // 3. the record at those levels, second half
        const recs = per.map(p => pairRecord(p.bars, p.sig, cfg, null, K, T, { short, from: p.h })).filter(r => r.enough)
        const med = (f) => q(recs.map(f), 0.5)
        console.log(`  3. second half at ${f2(K)}σ / ${f2(T)}σ: target first ${pc(med(r => r.win))}, stop first ${pc(med(r => 1 - r.win - r.never))}, not finished ${pc(med(r => r.never))}, ~${med(r => r.median_bars)} sessions (${recs.length} names)`)
        const pcts = per.map(p => K * p.sig.at(-1))
        console.log(`  4. the stop in % on today's σ: median ${pc(q(pcts, 0.5))}, middle half ${pc(q(pcts, 0.25))}–${pc(q(pcts, 0.75))}`)
    }
}
process.exit(0)
