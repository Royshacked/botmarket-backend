// RE-MAP UNDER "BOTH SIDES" (docs/design/absolute-odds.md §3b; Roy, 2026-12-08: "Map the good side — a rule for all
// questions for all contracts"). Re-runs the mapping (prompts/situation_industries.md for the main network,
// situation_company_map.md for the company parts) on live questions and shows each answer's effects before and after.
//
//   node scripts/remap-both-sides.mjs            a SAMPLE — a few macro questions, two company parts — DRY RUN
//   node scripts/remap-both-sides.mjs --parts K1,K2 --questions "regex"   choose the sample
//   node scripts/remap-both-sides.mjs --apply    EVERY live question re-mapped and SAVED (2026-12-09), then re-scored
//       (add --main-only: the main network alone, step 2 skipped — the company questions keep their effects):
//       1. the main network's live questions (build.mapByLayer, as a build maps them);
//       2. every company part's live questions (mapPart, on the re-mapped main network) and its `network` branches —
//          Proteus's own questions left alone (they carry links, not effects);
//       3. the company questions written in place, the parts' `network` set; the head saved as a new `event` run (the
//          themeNow pattern: same nodes, links, states; the industries re-scored with the company questions beside);
//       4. the companies' daily score re-run on the new head (companyParts.scoreDaily).
//     The network's busy flag is held throughout; nothing is saved if the head moved meanwhile. Writes dev's network DB
//     (prod reads it) — run on dev only.
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { latestRun, readRun, saveRun, checkBundle, getBusy, setBusy, clearBusy } from '../services/situation/store.js'
import { mapByLayer, effectsFromNodes } from '../services/situation/build.js'
import { wouldBeEntries, scoreReady } from '../services/situation/industries.js'
import { readCompanyNet, scoreWithCompanies } from '../services/situation/companyNet.js'
import { scoreDaily } from '../services/situation/companyParts.js'
import { updateCompany } from '../services/situation/questionStore.js'
import { situationWriteDb } from '../services/situation/sourceDb.js'
import { PROTEUS_BY } from '../services/situation/companyNetDb.js'
import { carriedStats } from '../services/situation/model.js'
import { longStatus } from '../services/situation/horizon.js'
import { buildExposures } from '../services/situation/exposure.js'
import { mapBranches } from '../services/situation/industries.js'
import { mapPart, partBranches, factLine, PARTS } from '../services/situation/companyParts.js'
import { LOOK } from '../services/situation/companyLook.js'
import { readCompany } from '../services/situation/questionStore.js'
import { situationDb } from '../services/situation/sourceDb.js'
import { listThemes, withThemes, themeTargets } from '../services/situation/themes.js'
import { mapOntoThemes } from '../services/situation/odds.js'
import { withMarket, withSectors } from '../services/situation/market.js'
import { calcCost } from '../services/tokenUsage.service.js'

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null }
const Q_RE = new RegExp(arg('--questions') ?? 'main reason for its first cut|cut at least once at its meetings from March 2027|real consumer spending fall|core PCE inflation for September 2027|S&P 500 operating earnings per share growth|unemployment rate reach 4.5%|FDIC close another', 'i')
const PART_SYMBOLS = (arg('--parts') ?? 'LZB,CVCO').split(',')

const fx = (list) => (list ?? []).map(e => `${e.code} ${e.direction === 'up' ? '+' : '-'}${e.bucket[0]}`).join(' ') || '—'
const sum = (list) => { const m = (list ?? []).filter(e => /^M_/.test(e.code)); const u = (list ?? []).filter(e => e.direction === 'up').length; return `${u} up / ${(list ?? []).length - u} down${m.length ? ` · market ${fx(m)}` : ''}` }

const head = await readRun((await latestRun()).run_id)
const asOf = head.run.as_of

if (process.argv.includes('--apply')) process.exit(await applyAll() ? 0 : 1)

async function applyAll() {
    const busy = await getBusy()
    if (busy) { console.log(`the network is busy (${busy.kind} since ${busy.since}) — try again after it`); return false }
    await setBusy('remap')
    try {
        const today = new Date().toISOString().slice(0, 10)
        const t0 = Date.now()
        // ── 1. the main network ──
        const names = new Map(head.industries.map(r => [`${r.level}:${r.code}`, r.name]))
        const exp = await buildExposures(names)
        const inds = withMarket(withSectors(withThemes(exp.industries, await listThemes({ status: 'live' })), exp.sector_sens))
        const live = head.nodes.filter(n => n.status === 'live')
        const mm = await mapByLayer(live, inds)
        if (!mm.ok) { console.log(`the main mapping failed: ${mm.reason} — nothing saved`); return false }
        const liveIds = new Set(live.map(n => n.node_id))
        // A remap is whole: an answer the mapping left empty is empty now (update.js's rule for a re-mapped question).
        // ...then READY TO SCORE (industries.scoreReady — the step the build and every update take): saved without it, the
        // first update after the 2026-12-09 remap took 471 market effects off and the S&P went 62/38 → 34/63 overnight.
        const bulk = head.nodes.map(n => (liveIds.has(n.node_id) ? { ...n, options: n.options.map(o => ({ ...o, effects: mm.effects.get(`${n.node_id}|${o.key}`) ?? [] })) } : n))
        // ...and THE FOCUSED THEME PASS (odds.mapOntoThemes: each theme alone, as a theme made live gets): mapped against
        // every target at once, the themes lost most of their effects (2026-12-09: cyber security 46 to 0).
        const th = await mapOntoThemes(bulk, themeTargets(await listThemes({ status: 'live' })))
        if (th.failed.length) console.log(`themes NOT mapped alone: ${th.failed.join(', ')}`)
        console.log(`themes: ${th.added} effects added, each theme mapped alone`)
        const nodes = scoreReady(th.nodes).nodes
        const tally = (list) => { let up = 0, down = 0, empty = 0, all = 0; for (const n of list) if (n.status === 'live') for (const o of n.options) { all++; if (!(o.effects ?? []).length) empty++; for (const e of o.effects ?? []) e.direction === 'up' ? up++ : down++ } return `${up} up / ${down} down, ${empty} of ${all} answers empty` }
        console.log(`main: ${live.length} questions re-mapped ($${(mm.cost_usd ?? 0).toFixed(2)}) — was ${tally(head.nodes)} · now ${tally(nodes)} · one set: ${mm.set_cut ?? 0} cut after asking again`)
        const fhead = { ...head, nodes }

        // ── 2. the company parts ──
        const db = await situationDb()
        const cnodes = (await readCompany({ status: ['live'] }, { db })).filter(n => n.by !== PROTEUS_BY && n.part)
        const keys = [...new Set(cnodes.map(n => n.part))]
        // --main-only (2026-12-09, the ONE SET remap): the main network alone; the company questions keep their effects.
        const parts = process.argv.includes('--main-only') ? [] : await db.collection(PARTS).find({ key: { $in: keys } }, { projection: { _id: 0 } }).toArray()
        const looks = new Map((await db.collection(LOOK).find({}).toArray()).map(d => [d.symbol, d]))
        const byId = new Map(nodes.map(n => [n.node_id, n]))
        let coCost = 0
        const done = [], failed = []
        const queue = [...parts]
        const worker = async () => {
            for (let part; (part = queue.shift());) {
                const mine = cnodes.filter(n => n.part === part.key)
                if (!mine.length || !part.picked?.length) continue
                const targets = part.picked.map(p => { const d = looks.get(p.symbol) ?? { symbol: p.symbol }; return { ...p, name: d.name ?? p.symbol, basket: d.basket, fact: factLine(d, asOf) } })
                const above = new Map()
                for (const q of mine) for (let id = q.given?.node_id; id && byId.has(id) && !above.has(id); id = byId.get(id).given?.node_id) above.set(id, byId.get(id))
                const m = await mapPart(mine, targets, { head: fhead, above: [...above.values()], branches: partBranches(part, fhead), names, onUsage: (u, mdl) => { coCost += calcCost(mdl, u) } })
                if (!m.ok) { failed.push(`${part.key}: ${m.reason}`); continue }
                done.push({ part, nodes: m.nodes, network: m.network })
            }
        }
        await Promise.all(Array.from({ length: 8 }, worker))
        const after = done.flatMap(d => d.nodes)
        console.log(`companies: ${after.length} questions in ${done.length} of ${parts.length} parts re-mapped ($${coCost.toFixed(2)})${failed.length ? `; FAILED ${failed.length}: ${failed.join(' · ')}` : ''} — was ${tally(cnodes.filter(n => after.some(a => a.node_id === n.node_id)))} · now ${tally(after)}`)

        // ── 3. saved ──
        if ((await latestRun())?.run_id !== head.run.run_id) { console.log('the network moved while the remap ran — nothing saved; run again'); return false }
        // The run checked BEFORE anything is written (its industries are re-scored after the company questions are).
        const pre = checkBundle({ run: { kind: 'event', trigger: 'both sides remap', as_of: today }, state: head.state ?? null, sector_states: head.sector_states ?? [], nodes, links: head.links ?? [], dropped: head.dropped ?? null, industries: head.industries ?? [], forecasts: [], outside: [] })
        if (!pre.ok) { console.log(`the run would not save (${pre.reason}) — nothing written`); return false }
        const wdb = await situationWriteDb()
        let written = 0
        for (const d of done) {
            // Guarded: still live (a question answered meanwhile keeps its effects as they were).
            for (const n of d.nodes) { const r = await updateCompany({ node_id: n.node_id, status: 'live' }, { options: n.options }, { db: wdb }); written += r.matchedCount ?? 0 }
            await wdb.collection(PARTS).updateOne({ key: d.part.key }, { $set: { network: d.network } })
        }
        console.log(`companies: ${written} questions written, ${done.length} parts' network set`)
        const co = await readCompanyNet()
        const effects = effectsFromNodes(nodes)
        const industries = scoreWithCompanies(nodes, head.links ?? [], co, effects, inds, { asOf: today })
        const cost = (mm.cost_usd ?? 0) + th.cost_usd + coCost
        const stats = { cost_usd: cost, remap: { rule: 'both sides (absolute-odds.md §3b)', main: live.length, company: written, parts_failed: failed.length },
            entries: wouldBeEntries(head.industries ?? [], industries, today), long: longStatus(nodes, head.links ?? [], today), gaps: failed, ...carriedStats(head.run?.stats ?? {}) }
        const saved = await saveRun({ run: { kind: 'event', trigger: 'both sides remap (absolute-odds.md §3b)', as_of: today, parent_run_id: head.run.run_id }, state: head.state ?? null,
            sector_states: head.sector_states ?? [], nodes, links: head.links ?? [], dropped: head.dropped ?? null, industries, forecasts: [], outside: [], stats })
        if (!saved?.ok) { console.log(`the run was NOT saved: ${saved?.reason} (the company questions were)`); return false }
        console.log(`main: saved as run ${saved.run_id}`)
        const pct = (x) => Math.round((x ?? 0) * 100)
        for (const code of ['M_SPY', 'M_QQQ', 'M_IWM']) {
            const was = (head.industries ?? []).find(r => r.code === code), now = industries.find(r => r.code === code)
            if (now) console.log(`${now.name}: near ${pct(was?.p_win)}/${pct(was?.p_lose)} → ${pct(now.p_win)}/${pct(now.p_lose)} · far ${pct(was?.far?.p_win)}/${pct(was?.far?.p_lose)} → ${pct(now.far?.p_win)}/${pct(now.far?.p_lose)}`)
        }

        // ── 4. the companies re-scored ──
        const sc = await scoreDaily({ asOf: today })
        console.log(`companies re-scored: ${sc.ok ? `${sc.companies} in ${sc.parts} parts` : `FAILED ${sc.reason}`}`)
        console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s · cost $${cost.toFixed(2)}`)
        return sc.ok
    } finally {
        await clearBusy()
    }
}

// ── the main network ──
const qs = head.nodes.filter(n => n.status === 'live' && Q_RE.test(n.question))
const names = new Map(head.industries.map(r => [`${r.level}:${r.code}`, r.name]))
const exp = await buildExposures(names)
// The targets as the build sends them (treeBuild): the industries, the live themes, the sectors and the market.
const inds = withMarket(withSectors(withThemes(exp.industries, await listThemes({ status: 'live' })), exp.sector_sens))
const main = await mapBranches(qs, inds, { all: head.nodes })
console.log(`\n=== MAIN NETWORK: ${qs.length} questions · ${main.ok ? '' : `FAILED ${main.reason} · `}cost $${(main.cost_usd ?? 0).toFixed(2)} ===`)
for (const n of qs) {
    console.log(`\nQ ${n.question.slice(0, 110)}`)
    for (const o of n.options) {
        const now = main.effects?.get(`${n.node_id}|${o.key}`)
        console.log(`  ${`${Math.round(o.p * 100)}%`.padStart(4)} ${o.label.slice(0, 44).padEnd(44)} was ${sum(o.effects)}  →  now ${sum(now)}`)
    }
}

// ── two company parts ──
const db = await situationDb()
const parts = await db.collection(PARTS).find({ status: 'open', 'picked.symbol': { $in: PART_SYMBOLS } }).toArray()
let coCost = 0
for (const part of parts.slice(0, 2)) {
    const nodes = (await readCompany({ parts: [part.key], status: ['live'] }, { db })).filter(n => n.part === part.key)
    const syms = part.picked.map(p => p.symbol)
    const looks = await db.collection(LOOK).find({ symbol: { $in: syms } }).toArray()
    const targets = part.picked.map(p => { const d = looks.find(x => x.symbol === p.symbol) ?? { symbol: p.symbol }; return { ...p, name: d.name ?? p.symbol, basket: d.basket, fact: factLine(d, asOf) } })
    const byId = new Map(head.nodes.map(n => [n.node_id, n])), above = new Map()
    for (const q of nodes) for (let id = q.given?.node_id; id && byId.has(id) && !above.has(id); id = byId.get(id).given?.node_id) above.set(id, byId.get(id))
    const m = await mapPart(nodes, targets, { head, above: [...above.values()], branches: partBranches(part, head), names, onUsage: (u, mdl) => { coCost += calcCost(mdl, u) } })
    console.log(`\n=== COMPANY PART ${part.key} (${syms.join(', ')}): ${nodes.length} questions · ${m.ok ? 'mapped' : `FAILED ${m.reason}`} ===`)
    if (!m.ok) continue
    const after = new Map(m.nodes.map(n => [n.node_id, n]))
    for (const n of nodes) {
        console.log(`\nQ ${n.question.slice(0, 110)}`)
        for (const o of n.options) {
            const now = after.get(n.node_id)?.options.find(x => x.key === o.key)?.effects
            console.log(`  ${`${Math.round(o.p * 100)}%`.padStart(4)} ${o.label.slice(0, 44).padEnd(44)} was ${fx(o.effects)}  →  now ${fx(now)}`)
        }
    }
}
console.log(`\nCOST main $${(main.cost_usd ?? 0).toFixed(2)} · companies $${coCost.toFixed(2)} · nothing written`)
process.exit(0)
