// PROMETHEUS ON A SAMPLE OF NAMES, for Roy to read before the switch (docs/design/prometheus-company-layer.md §9.5).
// Each name is ONE real run (his model, his tools, real money), but by default a DRY one: his questions are NOT written
// into the network and his trade is NOT saved — both are kept in the report instead.
//
//   node scripts/prometheus-sample.mjs SYM [SYM …] [--save] [--out FILE]
//     --save   write his questions into the network and save his trades (a real, live run)
//     --save-clean  dry, but SAVE the trade of a run that wrote no question of his (it rests on the network's alone):
//                   real trades for a drive, nothing written into the network
//     --out    the report's path (default: scratch/prometheus-sample-<date>.md — scratch/ is not committed)
//
// With no symbols: ten from the network — the companies its open parts picked (by their call's strength), then names of
// the baskets it calls (the feed's plan), then one it does not hold.
import dns from 'dns'
import 'dotenv/config'
import { mkdirSync, writeFileSync } from 'fs'
import { dirname } from 'path'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const args = process.argv.slice(2)
const save = args.includes('--save')
const saveClean = args.includes('--save-clean')
const outAt = args.indexOf('--out')
const today = new Date().toISOString().slice(0, 10)
const out = outAt >= 0 ? args[outAt + 1] : `scratch/prometheus-sample-${today}.md`
let symbols = args.filter((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1)).map(s => s.toUpperCase())

const { runTrade, _setDeps } = await import('../services/prometheus/run.js')
const { companyState } = await import('../services/prometheus/state.js')
const { readHead } = await import('../services/situation/networkView.js')
const { feedPlan } = await import('../services/situation/feed.js')

if (!symbols.length) {
    const head = await readHead(undefined, { fresh: true })
    const plan = feedPlan(head)
    const fromParts = [...head.companies.entries()].map(([s, r]) => ({ s, k: Math.max(r.p_win ?? 0, r.p_lose ?? 0) })).sort((a, b) => b.k - a.k).map(x => x.s)
    const fromBaskets = plan.baskets.flatMap(b => b.members ?? []).filter(Boolean)
    symbols = [...new Set([...fromParts.slice(0, 6), ...fromBaskets.slice(0, 3)])].slice(0, 9)
    symbols.push('COST')
    console.log(`the sample: ${symbols.join(', ')}`)
}

const kept = new Map()
if (!save) {
    // DRY: his questions kept in the run (their pq ids stand), the trade kept in the report.
    _setDeps({
        commit: async (pending) => { kept.set('q', pending); return { ok: true, idOf: new Map(), nodes: pending.map(q => ({ node_id: q.id, question: q.question, status: 'live', options: q.options })), dropped: [], cost_usd: 0 } },
        save: async (t) => ({ ok: true, value: t }),
    })
}

const L = [`# Prometheus — sample of ${today}${save ? ' (SAVED, live)' : ' (dry: nothing written, nothing saved)'}`, '']
let spend = 0
for (const sym of symbols) {
    process.stdout.write(`${sym} … `)
    const t0 = Date.now()
    if (!save) kept.delete('q')
    const r = await runTrade(sym, { trigger: { kind: 'switch' }, context: 'A sample run for Roy to read before the switch.' })
    if (saveClean && r.ok && !kept.get('q')?.length) {
        const { saveTrade } = await import('../services/prometheus/store.js')
        const s = await saveTrade(r.trade)
        console.log(s.ok ? `  saved ${r.trade.id}` : `  not saved: ${s.reason}`)
    } else if (saveClean) console.log(r.ok ? '  not saved: he wrote questions of his own (dry)' : '  not saved: the run failed')
    spend += r.cost_usd ?? 0
    console.log(r.ok ? `${r.trade.has_trade ? 'TRADE' : 'no trade'} ($${(r.cost_usd ?? 0).toFixed(2)}, ${Math.round((Date.now() - t0) / 1000)}s)` : `FAILED: ${r.reason}`)
    L.push(`## ${sym}`, '')
    if (!r.ok) { L.push(`**Failed:** ${r.reason} (spent $${(r.cost_usd ?? 0).toFixed(2)})`, ''); continue }
    const t = r.trade
    L.push(`**${t.has_trade ? 'A trade' : 'No trade'}** — ${t.why}${t.illiquid ? ' · ILLIQUID' : ''} · $${(r.cost_usd ?? 0).toFixed(2)} · ${r.attempts} hand-in(s)`, '')
    for (const h of t.horizons) {
        L.push(`### ${h.ends_on} — ${h.verdict.toUpperCase()}${h.pt ? ` · PT $${h.pt} (${h.implied_pct >= 0 ? '+' : ''}${h.implied_pct}%, band $${h.pt_low}–$${h.pt_high}, σ ${h.sigma_pct}%)` : ' · quiet'} · ${h.conviction ?? ''}`)
        L.push(`Decided by: ${h.decided_by}${h.quiet ? ` · quiet: ${h.quiet}` : ''}${h.breaks ? ` · breaks: ${h.breaks}` : ''}`, '')
        for (const s of h.scenarios ?? []) L.push(`- **${s.key}** (${s.direction}, ${Math.round(s.p * 100)}%) $${s.price}${s.valued ? ` = ${s.valued.multiple}× ${s.method} on ${s.valued.forward_metric}` : ' (today)'} — ${s.label}${s.answers.length ? ` · rests on ${s.answers.map(a => `${a.node_id}/${a.option} ${Math.round(a.p * 100)}%`).join(', ')}` : ''}`)
        L.push('')
    }
    L.push('**The story**', '', t.story, '')
    const st = await companyState(sym).catch(() => null)
    if (st) L.push('<details><summary>The state he read</summary>', '', '```', (await import('../services/prometheus/state.js')).stateText(st), '```', '</details>', '')
}
L.push(`---`, `Total spend: $${spend.toFixed(2)}`)
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, L.join('\n'))
console.log(`report: ${out} · spend $${spend.toFixed(2)}`)
process.exit(0)
