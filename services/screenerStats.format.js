// A NAME'S CHART IN ONE LINE, from the daily screener's overnight stats (daily_screener_stats). Shared by the trader's
// timing read (bookTiming) and the Hotlist's old stock-picker reads (hotlist.argus re-exports it until that file goes —
// forecast-view.md step 5). Pure.

/**
 * The trend against the 20- / 50-day (and a 200-day when given), the 5- and 20-session return with relative strength
 * against SPY, volume against its 50-day, where it sits in its 52-week range, and the NR7 / inside-day marks. Null
 * without a close.
 */
export function techLine(stats, { sma200 = null } = {}) {
    if (!stats?.close) return null
    const c = stats.close, sg = (v, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(d)}` : '—')
    const vs = (ma) => (Number.isFinite(ma) && ma > 0 ? (c > ma ? 'over' : 'under') : '?')
    const pct = (lvl) => (Number.isFinite(lvl) && lvl > 0 ? Math.abs((c / lvl - 1) * 100).toFixed(0) : '—')
    return [
        `trend ${vs(stats.sma20)} 20d · ${vs(stats.sma50)} 50d${sma200 != null ? ` · ${vs(sma200)} 200d` : ''}`,
        `5d ${sg(stats.ret5)}% (RS ${sg(stats.rs5)}) · 20d ${sg(stats.ret20)}% (RS ${sg(stats.rs20)})`,
        `vol ${Number.isFinite(stats.vol5_vs_50) ? `${stats.vol5_vs_50.toFixed(1)}×` : '—'} its 50d`,
        `${pct(stats.high52w)}% under 52w high · ${pct(stats.low52w)}% over 52w low`,
        ...(stats.nr7 ? ['NR7'] : []), ...(stats.inside_day ? ['inside day'] : []),
    ].join(' · ')
}
