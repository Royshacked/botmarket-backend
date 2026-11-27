// THE ONE-TIME CHECK OF OLD ANSWERS (Roy, 2026-11-27): every answered question in the latest situation run is put to the
// resolution check again — did what answered it happen ON OR AFTER the day the question was asked, and does it fit what
// the answer assumed? The suspects are LISTED for Roy, who reopens the wrong ones from the board ("The answer is wrong —
// reopen"). It changes nothing: it reads the latest run and makes one small model call.
//
//   node scripts/situation-check-answers.mjs            (the database in .env: DB_NAME)
//
// "Is there a military strike on Iran by May 2027?" was answered yes by a war already 267 days old when it was asked: the
// check now refuses such an answer on every update; this finds the ones answered before it did.
import dns from 'dns'
import 'dotenv/config'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const { latestRun, readRun, nodeHistory } = await import('../services/situation/store.js')
const { checkResolutions } = await import('../services/situation/outcomes.js')
const { askedOn } = await import('../services/situation/model.js')
const { closeDb } = await import('../providers/mongodb.provider.js')

try {
    const head = await latestRun()
    if (!head) { console.log('no situation run in', process.env.DB_NAME); process.exit(0) }
    const run = await readRun(head.run_id)
    const answered = run.nodes.filter(n => n.status === 'resolved' && n.resolved?.option)
    console.log(`${process.env.DB_NAME}: run ${head.run_id} (${head.kind}, ${head.as_of}) — ${answered.length} answered questions`)
    if (!answered.length) process.exit(0)
    const names = new Map((run.industries ?? []).map(r => [r.code, r.name]))
    // A question from before asked_on was kept: its asked day is the first run it appears in (its review date moves).
    for (const n of answered) if (!n.asked_on) { const h = await nodeHistory(n.node_id).catch(() => []); n.asked_on = h.map(x => x.as_of).sort()[0] ?? null }
    const items = answered.map(n => ({ node: n, option: n.resolved.option, evidence: n.resolved.evidence }))
    const r = await checkResolutions(items, head.as_of, names)
    if (!r.ok) { console.log('the check did not run:', r.reason); process.exit(1) }
    let suspects = 0
    answered.forEach((n, i) => {
        const c = r.checks[i]
        const flag = !c ? 'NO ANSWER FROM THE CHECK' : c.before_asked ? 'SUSPECT: answered by something from BEFORE it was asked' : !c.fits ? `SUSPECT: the answer does not fit (${c.unforeseen ?? 'no better label'})` : 'ok'
        if (flag !== 'ok') suspects++
        console.log(`\n${flag}\n  ${n.question}\n  asked ${askedOn(n) ?? 'unknown'} · answered "${n.options.find(o => o.key === n.resolved.option)?.label ?? n.resolved.option}" on ${n.resolved.on}\n  evidence: ${String(n.resolved.evidence ?? '').slice(0, 300)}\n  node ${n.node_id}`)
    })
    console.log(`\n${suspects} suspect(s) of ${answered.length}. Reopen a wrong one from the board (Questions → the question → "The answer is wrong — reopen"). Cost $${(r.cost_usd ?? 0).toFixed(3)}.`)
} finally {
    await closeDb().catch(() => {})
}
process.exit(0)
