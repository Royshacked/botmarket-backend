// RESCORE THE NETWORK under the scoring code as it is now — no model call, no question or effect changed (2026-12-09:
// "the indices are an output", absolute-odds.md §3). The head's nodes, links and effects as saved; the targets rebuilt
// as a remap builds them (exposures, sectors, themes, the market); the industries scored again beside the company
// questions and saved as a new `event` run; then the companies' daily score on the new head.
//
//   node scripts/rescore-network.mjs            DRY RUN — the call counts and the indices, before → after
//   node scripts/rescore-network.mjs --apply    saved (the network's busy flag held; nothing saved if the head moved)
//   add --map-themes: first THE FOCUSED THEME PASS (odds.mapOntoThemes: every live question mapped onto each live theme
//       alone, replacing that theme's effects; model calls per theme) — the repair after the 2026-12-09 remaps.
//
// Writes dev's network DB (prod reads it) — run on dev only.
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { latestRun, readRun, saveRun, getBusy, setBusy, clearBusy } from '../services/situation/store.js'
import { effectsFromNodes } from '../services/situation/build.js'
import { wouldBeEntries, callSide } from '../services/situation/industries.js'
import { readCompanyNet, scoreWithCompanies } from '../services/situation/companyNet.js'
import { scoreDaily } from '../services/situation/companyParts.js'
import { carriedStats } from '../services/situation/model.js'
import { longStatus } from '../services/situation/horizon.js'
import { buildExposures } from '../services/situation/exposure.js'
import { listThemes, withThemes, themeTargets } from '../services/situation/themes.js'
import { mapOntoThemes } from '../services/situation/odds.js'
import { scoreReady } from '../services/situation/industries.js'
import { withMarket, withSectors } from '../services/situation/market.js'

const APPLY = process.argv.includes('--apply')
const MAP_THEMES = process.argv.includes('--map-themes')
const pct = (x) => (x ? `${Math.round(x.p_win * 100)}/${Math.round(x.p_lose * 100)}` : '-')
const calls = (rows) => {
    const out = {}
    for (const w of ['near', 'far']) {
        const c = { up: 0, down: 0 }
        for (const r of rows) { if (r.level === 'market') continue; const s = callSide(w === 'near' ? r : r.far); if (s) c[s === 'win' ? 'up' : 'down']++ }
        out[w] = `${c.up} up / ${c.down} down`
    }
    return JSON.stringify(out)
}

async function main() {
    if (APPLY) {
        const busy = await getBusy()
        if (busy) { console.log(`the network is busy (${busy.kind} since ${busy.since}) — try again after it`); return false }
        await setBusy('rescore')
    }
    try {
        const head = await readRun((await latestRun()).run_id)
        const today = new Date().toISOString().slice(0, 10)
        const names = new Map(head.industries.map(r => [`${r.level}:${r.code}`, r.name]))
        const exp = await buildExposures(names)
        const inds = withMarket(withSectors(withThemes(exp.industries, await listThemes({ status: 'live' })), exp.sector_sens))
        let nodes = head.nodes, cost = 0
        if (MAP_THEMES) {
            const th = await mapOntoThemes(head.nodes, themeTargets(await listThemes({ status: 'live' })))
            cost = th.cost_usd
            if (th.failed.length) console.log(`themes NOT mapped alone: ${th.failed.join(', ')}`)
            nodes = scoreReady(th.nodes).nodes
            const per = (list) => { const c = {}; for (const n of list) if (n.status === 'live') for (const o of n.options) for (const e of o.effects ?? []) if (/^T_/.test(e.code)) c[e.code] = (c[e.code] ?? 0) + 1; return c }
            console.log(`themes mapped alone: ${th.added} effects added ($${cost.toFixed(2)}) · was ${JSON.stringify(per(head.nodes))} · now ${JSON.stringify(per(nodes))}`)
        }
        const industries = scoreWithCompanies(nodes, head.links ?? [], await readCompanyNet(), effectsFromNodes(nodes), inds, { asOf: today })
        console.log(`calls (60% + 40): was ${calls(head.industries)} · now ${calls(industries)}`)
        for (const code of ['M_SPY', 'M_QQQ', 'M_IWM']) {
            const was = head.industries.find(r => r.code === code), now = industries.find(r => r.code === code)
            if (now) console.log(`${now.name}: near ${pct(was)} → ${pct(now)} · far ${pct(was?.far)} → ${pct(now.far)}`)
        }
        for (const now of industries.filter(r => r.level === 'theme')) {
            const was = head.industries.find(r => r.code === now.code)
            console.log(`${now.name}: near ${pct(was)} → ${pct(now)} · far ${pct(was?.far)} → ${pct(now.far)}`)
        }
        const lost = head.industries.filter(r => r.level === 'theme' && !industries.some(x => x.code === r.code)).map(r => r.name)
        if (lost.length) console.log(`themes with no row now: ${lost.join(', ')}`)
        if (!APPLY) { console.log('dry run — nothing saved (add --apply)'); return true }
        if ((await latestRun())?.run_id !== head.run.run_id) { console.log('the network moved meanwhile — nothing saved; run again'); return false }
        const why = MAP_THEMES ? 'the themes mapped alone again, then rescored (odds.mapOntoThemes)' : 'rescored under the current scoring code'
        const stats = { cost_usd: cost, rescore: { why, themes_mapped: MAP_THEMES },
            entries: wouldBeEntries(head.industries ?? [], industries, today), long: longStatus(nodes, head.links ?? [], today), ...carriedStats(head.run?.stats ?? {}) }
        const saved = await saveRun({ run: { kind: 'event', trigger: `rescore: ${why}`, as_of: today, parent_run_id: head.run.run_id },
            state: head.state ?? null, sector_states: head.sector_states ?? [], nodes, links: head.links ?? [], dropped: head.dropped ?? null, industries, forecasts: [], outside: [], stats })
        if (!saved?.ok) { console.log(`NOT saved: ${saved?.reason}`); return false }
        // What was saved is what was scored: every effect counted back from the stored run.
        const n = (list) => list.reduce((s, x) => s + x.options.reduce((y, o) => y + (o.effects ?? []).length, 0), 0)
        const stored = await readRun(saved.run_id)
        console.log(`saved as run ${saved.run_id}: ${n(stored.nodes)} of ${n(nodes)} effects stored${n(stored.nodes) === n(nodes) ? '' : ' — EFFECTS LOST IN THE SAVE'}`)
        const sc = await scoreDaily({ asOf: today })
        console.log(`companies re-scored: ${sc.ok ? `${sc.companies} in ${sc.parts} parts` : `FAILED ${sc.reason}`}`)
        return sc.ok
    } finally {
        if (APPLY) await clearBusy()
    }
}

process.exit(await main() ? 0 : 1)
