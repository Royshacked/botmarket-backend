// HEATING UP · COOLING DOWN — WHAT READERS GET (docs/design/heating-cooling.md §5): the Analysis department's two lists
// (one mixed list per direction for now, Roy 2026-12-08: the groups first, then the companies, each in his rank) and
// Axl's words. Pure.

const pc = (p) => (Number.isFinite(p) ? `${Math.round(p * 100)}%` : '—')

const rowOf = (x) => ({
    dir: x.dir, rank: x.rank, kind: x.kind, key: x.key, name: x.name ?? x.symbol ?? x.key, line: x.line, move: x.move ?? null,
    ...(x.kind === 'company'
        ? { symbol: x.symbol, horizon: x.horizon, what: x.what, verdict: x.verdict, ends_on: x.ends_on ?? null, pt: x.pt ?? null, odds: x.odds ?? null, price: x.price ?? null }
        : { window: x.window, side: x.side, near: x.near ?? null, far: x.far ?? null }),
})

/** The day's heat for the UI → `{ date, made_at, groups_as_of, heating, cooling, none_why }`; `cost_usd` for the admin. */
export function heatView(doc, { admin = false } = {}) {
    if (!doc) return { date: null, heating: [], cooling: [], none_why: null }
    const items = [...(doc.groups?.items ?? []), ...(doc.companies?.items ?? [])].map(rowOf)
    const why = [doc.groups?.none_why, doc.companies?.none_why].filter(Boolean).join(' ') || null
    return { date: doc.date, made_at: doc.made_at, groups_as_of: doc.groups?.as_of ?? null,
        heating: items.filter(x => x.dir === 'heating'), cooling: items.filter(x => x.dir === 'cooling'), none_why: items.length ? null : why,
        ...(admin ? { cost_usd: doc.cost_usd ?? null } : {}) }
}

const moveWords = (m) => (m && m.then != null ? `${pc(m.then)} → ${pc(m.now)} since ${m.since}` : m?.now != null ? `now ${pc(m.now)}` : '')
const what = (x) => (x.kind === 'company'
    ? `${x.symbol}${x.name && x.name !== x.symbol ? ` (${x.name})` : ''} — the ${x.verdict?.toUpperCase()} to ${x.ends_on}${x.what !== 'trade' ? `, its ${x.what === 'both' ? 'trade and setup' : 'setup'}` : ''}: odds ${moveWords(x.move)}${x.what !== 'trade' && x.move?.setup ? `; the setup's chance ${moveWords(x.move.setup)}` : ''}`
    : `${x.name} (${x.kind}) — the ${x.window} case to ${x.side}: ${moveWords(x.move)}`)

/** Axl's view: get_forecast view "heat". Pure. */
export function heatText(v) {
    if (!v?.date) return 'The house has not judged what is heating up or cooling down yet.'
    const list = (rows) => rows.map(x => `- ${what(x)}. ${x.line}`).join('\n') || '- none'
    return [`HEATING UP · COOLING DOWN — the house's judgement of ${v.date} (groups as of ${v.groups_as_of ?? '—'}): whose CASE is getting stronger or weaker over its last reads. The direction is the case, not the price: a SELL getting stronger is heating. A forecast in test, not advice.`,
        `HEATING UP:\n${list(v.heating)}`, `COOLING DOWN:\n${list(v.cooling)}`, v.none_why ? `Nothing either way: ${v.none_why}` : null].filter(Boolean).join('\n\n')
}
