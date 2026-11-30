// A THEME MADE LIVE, SCORED NOW (Roy, 2026-11-30: "if it's reasonable it should create the theme and that's it — a bad
// experience to be thrown to another place and then confirm and at the end not getting any information"). A theme made
// live from a user's question is not left for the next weekly. The steps a weekly gives a new target, on the one theme:
//   1. the network's questions mapped onto it (update.newTargets' step);
//   2. its OWN story — what decides THAT group specifically (grow.themesWithoutOwn; the weekly's story step, themes only),
//      given odds and mapped onto every target (update.growWeekly);
//   3. its four places (win / lose × near / far) asked for where still empty (contract.fillContract);
//   4. the new questions linked, anchored and spread; every target scored again; saved as a new run.
// So the answer the user waits for is the theme's OWN read, built on what decides it — not only the broad drivers.

import { latestRun, readRun, saveRun, getBusy, setBusy, clearBusy } from './store.js'
import { listThemes, themeTargets, withThemes } from './themes.js'
import { mapTrees } from './odds.js'
import { linksFor } from './network.js'
import { addEffects, scoreIndustries, wouldBeEntries } from './industries.js'
import { fillContract, asScored } from './contract.js'
import { growText, growWeekly } from './update.js'
import { buildExposures } from './exposure.js'
import { withMarket, withSectors } from './market.js'
import { effectsFromNodes } from './build.js'
import { withMacroScores, anchorLinks } from './layers.js'
import { anchorFor, propagate } from './propagate.js'
import { storyRoots } from './trees.js'
import { carriedStats } from './model.js'
import { longStatus } from './horizon.js'
import { situationWriteDb } from './sourceDb.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.themeNow]'

const _io = {
    // The save writes through the narrow write, as a user's question does (userQuestion: on prod, dev's network).
    latest: () => latestRun(), read: (id) => readRun(id), save: (b) => saveRun(b, { db: () => situationWriteDb(), now: () => new Date().toISOString() }), busy: () => getBusy(),
    themes: () => listThemes({ status: 'live' }), map: (nodes, inds, extra) => mapTrees(nodes, inds, extra), contract: (o) => fillContract(o),
    exposures: (names) => buildExposures(names), grow: (o) => growWeekly(o), links: (nodes, ids) => linksFor(nodes, ids),
    // THE BUSY FLAG the scheduler respects (watch.isBusy), set through the narrow write: a weekly that started while this ran
    // would find the head moved at its save and throw its whole paid run away.
    lock: () => setBusy('theme', { db: () => situationWriteDb(), now: () => new Date().toISOString() }),
    unlock: () => clearBusy({ db: () => situationWriteDb(), now: () => new Date().toISOString() }),
}
export function _setIO(io) { Object.assign(_io, io) }

/**
 * Score the LIVE theme `code` into the network now → `{ ok, run_id, row, added, cost_usd }` (`row` the theme's scored row,
 * `added` the questions written for it — its own story and the contract's), or `{ ok: false, reason, cost_usd }` — then it
 * is scored at the next weekly, as any target the network was never mapped onto. A run going on, or the network moving
 * meanwhile: nothing saved. Never throws.
 */
export async function scoreThemeNow(code) {
    const busy = await Promise.resolve(_io.busy()).catch(() => null)
    if (busy) return { ok: false, reason: `a ${busy.kind} run is going on — the theme is scored at the next run`, cost_usd: 0 }
    try { await _io.lock() } catch (err) { return { ok: false, reason: `the network could not be held (${err.message})`, cost_usd: 0 } }
    try { return await scoreLocked(code) } finally { await Promise.resolve(_io.unlock()).catch(() => {}) }
}

/** scoreThemeNow under the busy flag. */
async function scoreLocked(code) {
    let cost = 0
    try {
        const head = await _io.latest()
        if (!head) return { ok: false, reason: 'no network yet', cost_usd: 0 }
        const prev = await _io.read(head.run_id), asOf = prev.run.as_of
        const themes = await _io.themes()
        const target = themeTargets(themes).find(t => t.code === code)
        if (!target) return { ok: false, reason: 'the theme is not live', cost_usd: 0 }
        // Every target, as the weekly reads them (the new questions are mapped onto all of them, not the theme alone).
        const exp = await _io.exposures(new Map((prev.industries ?? []).map(r => [`${r.level}:${r.code}`, r.name])))
        const targets = exp?.industries?.length
            ? withMarket(withSectors(withThemes(exp.industries.filter(i => !['theme', 'market', 'sector'].includes(i.level)), themes), exp.sector_sens))
            : [...(prev.industries ?? []).map(r => ({ code: r.code, name: r.name, level: r.level, ...(r.level === 'theme' ? { theme: r.theme } : {}) })).filter(r => r.code !== target.code), target]
        const names = new Map(targets.map(t => [String(t.code), t.name]))
        // 1. The network's questions mapped onto the theme alone.
        const m = await _io.map(prev.nodes.filter(n => n.status === 'live' || n.status === 'resolved'), [target], [])
        cost += m.cost_usd ?? 0
        if (!m.ok) return { ok: false, reason: `the questions were not mapped onto it (${m.reason})`, cost_usd: cost }
        let nodes = addEffects(prev.nodes, m.effects)
        // 2. Its OWN story (and any other live theme still without one), with odds, nodes and effects on every target.
        const g = await _io.grow({ nodes, prev, results: [], asOf, exposures: targets, names, themes, themesOnly: true })
        cost += g.cost_usd ?? 0
        const gaps = [...(g.gaps ?? [])]
        if (g.ok) nodes = g.nodes
        const grown = g.ok ? g.grown ?? [] : []
        // 3. Its four places, where still empty.
        const ct = await _io.contract({ text: growText(prev, nodes, [], asOf, names, themes), nodes, targets: [target], asOf, link: false })
        cost += ct.cost_usd ?? 0
        gaps.push(...(ct.gaps ?? []))
        if (ct.nodes?.length) nodes = ct.nodes
        const added = new Set([...grown, ...(ct.added ?? [])])
        // 4. Links for the new questions (across stories only), anchors, spreading; every target scored again.
        let links = [...(prev.links ?? [])]
        if (added.size) {
            const lk = await _io.links(nodes, [...added])
            cost += lk.cost_usd ?? 0
            if (lk.ok === false) gaps.push('the links call failed: the new questions are not linked')
            const root = storyRoots(nodes)
            links = [...links, ...(lk.links ?? []).filter(l => root.get(l.from.node_id) !== root.get(l.to.node_id))]
        }
        nodes = asScored(nodes)
        nodes = nodes.map(n => (added.has(n.node_id) ? { ...n, anchor: anchorFor(nodes, links, n.node_id, asOf) } : n))
        nodes = anchorLinks(nodes, links)
        const spread = propagate(nodes, links)
        nodes = spread.nodes
        const effects = effectsFromNodes(nodes)
        const industries = withMacroScores(scoreIndustries(nodes, links, effects, targets, { asOf }), nodes, links, effects, targets, { asOf })
        const carried = carriedStats(prev.run?.stats ?? {})
        const live = nodes.filter(n => n.status === 'live'), prevDropped = prev.dropped ?? {}
        const dropped = { ...prevDropped, open: live.filter(n => n.kind === 'open').length, settled: live.filter(n => n.kind === 'settled').length,
            resolved: nodes.filter(n => n.status === 'resolved').length, dropped: [...(prevDropped.dropped ?? []), ...(g.dropped ?? []), ...(ct.dropped ?? [])] }
        dropped.considered = dropped.open + dropped.settled + dropped.resolved + dropped.dropped.length
        // Every number set now is logged: the story's questions (their odds were set in the grow) and the contract's.
        const forecasts = nodes.filter(n => added.has(n.node_id) && n.status === 'live')
            .map(n => n.options.map(o => ({ node_id: n.node_id, option: o.key, p: o.p, set_by: 'llm', resolve_by: n.resolve_by, layer: n.layer ?? 'macro', follow_up: Boolean(n.given) }))).flat()
        const stats = {
            cost_usd: cost, theme_added: { code, own: grown.length, contract: (ct.added ?? []).length, quiet: ct.quiet?.length ?? 0 }, changes: spread.changes, rounds: spread.rounds, settled: spread.settled,
            review: [...grown.map(id => ({ node_id: id, why: 'new' })), ...(ct.added ?? []).map(id => ({ node_id: id, why: 'contract' }))],
            entries: wouldBeEntries(prev.industries ?? [], industries, asOf), long: longStatus(nodes, links, asOf), gaps, ...carried,
            ...(carried.mapped_targets ? { mapped_targets: [...new Set([...carried.mapped_targets, code])] } : {}),
        }
        if ((await _io.latest())?.run_id !== head.run_id) return { ok: false, reason: 'the network moved meanwhile — the theme is scored at the next run', cost_usd: cost }
        const saved = await _io.save({ run: { kind: 'event', trigger: `a theme made live: ${target.name}`, as_of: asOf, parent_run_id: head.run_id }, state: prev.state ?? null,
            sector_states: prev.sector_states ?? [], nodes, links, dropped, industries, forecasts, outside: [], stats })
        if (!saved?.ok) return { ok: false, reason: saved?.reason ?? 'the save failed', cost_usd: cost }
        logger.info(LOG, 'a theme scored', { code, run_id: saved.run_id, own: grown.length, contract: (ct.added ?? []).length, cost_usd: cost.toFixed(2) })
        return { ok: true, run_id: saved.run_id, row: industries.find(r => r.code === code) ?? null, added: [...added], own: grown.length, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'scoring a theme failed', { code, error: err.message })
        return { ok: false, reason: err.message, cost_usd: cost }
    }
}
