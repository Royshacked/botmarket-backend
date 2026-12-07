// THE BUILD WITH TREES (docs/design/situation-network-trees.md §3, §5): read (macro + every sector, no questions) → join →
// write the trees → odds → nodes → links between stories → map → the limits → scores → one run saved whole.
//
// Not the live build yet: build.buildFull is, until the updates grow trees too (design §6). `save: false` is a dry build.
// `cache` (`{ get(stage), put(stage, value) }`) keeps each paid stage's result, so a build that died goes on from there.

import { buildState } from './state.js'
import { buildSectorStates, rankOf, withDescendants, anchorLinks, withMacroScores, userOut, REACH_MAX } from './layers.js'
import { IMPACT_WEIGHT } from './network.js'
import { buildExposures } from './exposure.js'
import { scoreIndustries, wouldBeEntries } from './industries.js'
import { withEffects, effectsFromNodes, carryAnswered } from './build.js'
import { joinText } from './join.js'
import { writeTrees, gapPlaces, MAX_DEPTH, MAX_QUESTIONS_GROWN } from './grow.js'
import { listThemes, withThemes } from './themes.js'
import { withMarket, withSectors } from './market.js'
import { giveOdds, toNodes, storyLinks, anchored, mapTrees } from './odds.js'
import { treeChecks, storyRoots, depthOf } from './trees.js'
import { reach } from './propagate.js'
import { SECTORS, SECTOR_CODES, MACRO, layerOf, sectorOf } from './sectors.js'
import { isLong, longStatus } from './horizon.js'
import { onlyPaths, coverageSummary, placesOf } from './coverage.js'
import { fillContract, asScored } from './contract.js'
import { saveRun, latestRun, readRun } from './store.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.treeBuild]'

/**
 * The limits (design §5), set by Roy 2026-11-26 from the unlimited dry build: depth 2 (a start and one level of
 * follow-ups), at most 35 starting stories, at most 100 open questions in all. `perStory`, `longStarts` and the sector
 * places are kept from before. `null` leaves them all off.
 */
// perStory 12 and total 130 (Roy, 2026-11-27): up to 4 sharpening follow-ups under an answer need the room (the dev build
// of that day cut 47 at 100).
// These are the NEWS room (Roy, 2026-11-30, coverage §4): a question that is some entity's ONLY path for a place is kept
// BESIDE them, uncounted (houseLimitOut) — the contract sets how many of those there are, not a guessed total.
// NO CONTENT LIMITS since 2026-12-07 (one-source.md §5b, Roy: "it's cutting the reality"): no story, start, long or sector
// places; double counting is the scoring's (industries.scoreIndustries splits a story's weight). `total` is a GUARD on a
// runaway, 10× the old 130, logged as an error when it cuts (applyLimits). `depth` stays (the follow-up rule's own).
export const LIMITS = Object.freeze({ total: 1300, starts: null, perStory: null, longStarts: null, sectorStarts: false, depth: 2, minWorth: 0 })

/** A question answered within this many days of the as-of date is kept ahead of every other under the limits. */
export const DUE_SOON_DAYS = 14

const _io = {
    state: (asOf) => buildState(asOf, { questions: false }), sectors: (o) => buildSectorStates({ ...o, questions: false }), exposures: (names) => buildExposures(names),
    write: (o) => writeTrees(o), odds: (o) => giveOdds(o), links: (nodes, extra) => storyLinks(nodes, extra), map: (nodes, inds, extra) => mapTrees(nodes, inds, extra),
    contract: (o) => fillContract(o),
    latest: () => latestRun(), read: (id) => readRun(id), save: (b) => saveRun(b),
    // The LIVE themes (layers §8.4): scored, mapped and asked about beside the industries. Unreadable → none, said.
    themes: () => listThemes({ status: 'live' }),
}
export function _setIO(io) { Object.assign(_io, io) }

/**
 * The nodes the limits move out → `Map(id → reason)`. Ranked by branch's chance × impact × uncertainty × reach; a question
 * ranks at least as high as anything under it, so it is never cut to keep its own follow-up. Only live OPEN questions are
 * counted; a cut one takes all under it. `industries` sets each sector's places for starting questions. A trend's cause and
 * rival (trees §5.1) rank at least as high as their trend, so they go before filler. Pure.
 */
export function limitOut(all, limits, opts = {}) {
    if (!limits) return new Map()
    // Users' questions (forecast-questions.md §6 1b) keep their own places beside the limits — the oldest out past USER_CAP —
    // and the house's limits count without them (and without what hangs under them).
    const users = new Set(withDescendants(all, all.filter(n => n.asked_by).map(n => n.node_id)))
    const out = houseLimitOut(all.filter(n => !users.has(n.node_id)), limits, opts)
    for (const id of withDescendants(all, [...userOut(all).keys()])) out.set(id, 'cap')
    return out
}

/**
 * The limits' RANKING, shared by the cut (houseLimitOut) and the line a new follow-up must clear (limitLine): each live
 * open question's `best` rank, the due-SOON ones, the SOLE paths kept beside the limits, and the order the cut walks.
 * Pure.
 */
function ranked(nodes, { asOf = null, industries = [] } = {}) {
    const map = new Map(nodes.map(n => [n.node_id, n])), roots = storyRoots(nodes)
    const own = new Map(nodes.map(n => [n.node_id, rankOf(n) * reach(nodes, n.node_id, map)])), best = new Map(own)
    for (const n of nodes) for (let g = n.given, seen = new Set(); g && map.has(g.node_id) && !seen.has(g.node_id); g = map.get(g.node_id).given) { seen.add(g.node_id); best.set(g.node_id, Math.max(best.get(g.node_id), own.get(n.node_id))) }
    const trendBest = new Map(nodes.filter(n => n.role === 'trend' && !n.given).map(n => [n.tree, best.get(n.node_id)]))
    for (const n of nodes) if ((n.role === 'cause' || n.role === 'rival') && trendBest.has(n.role_of)) best.set(n.node_id, Math.max(best.get(n.node_id), trendBest.get(n.role_of)))
    // DUE SOON (Roy, 2026-11-26): a question answered within DUE_SOON_DAYS goes first, with the questions above it (cutting a
    // parent cuts it): it is about to be graded, and the dev check cut "OPEC+ on 29 November" three days before.
    const soon = new Set()
    const by = asOf ? new Date(Date.parse(`${asOf}T00:00:00Z`) + DUE_SOON_DAYS * 864e5).toISOString().slice(0, 10) : null
    for (const n of nodes) if (by && n.status === 'live' && n.resolve_by && n.resolve_by <= by) for (let g = n, seen = new Set(); g && !seen.has(g.node_id); g = g.given ? map.get(g.given.node_id) : null) { seen.add(g.node_id); soon.add(g.node_id) }
    // THE CONTRACT (coverage §4, Roy 2026-11-30): a question that is some entity's ONLY path for a place (with those above
    // it) is kept BESIDE the limits and counted in none of them, as a user's question is: the contract decides it is asked,
    // and the limits are the news questions' room. Two questions filling the same place are not sole: they compete here.
    const sole = industries.length ? onlyPaths(asScored(nodes), industries, asOf) : new Set()
    const order = nodes.filter(n => n.status === 'live' && n.kind === 'open' && !sole.has(n.node_id)).sort((a, b) => soon.has(b.node_id) - soon.has(a.node_id) || best.get(b.node_id) - best.get(a.node_id) || depthOf(a, map) - depthOf(b, map))
    return { map, roots, best, soon, order }
}

function houseLimitOut(nodes, limits, { asOf = null, industries = [] } = {}) {
    const { map, roots, order, best } = ranked(nodes, { asOf, industries })
    const out = new Map(), used = { total: 0, macro: 0, starts: 0, long: 0, story: new Map(), sector: new Map() }
    const places = new Map(SECTOR_CODES.map(c => [c, gapPlaces(industries.filter(i => sectorOf(i.code) === c).length)]))
    const gone = (n) => { for (let g = n.given, seen = new Set(); g && map.has(g.node_id) && !seen.has(g.node_id); g = map.get(g.node_id).given) { seen.add(g.node_id); if (out.has(g.node_id)) return out.get(g.node_id) } return null }
    for (const n of order) {
        const layer = layerOf(n), root = roots.get(n.node_id), start = root === n.node_id, story = used.story.get(root) ?? 0
        const why = gone(n) ?? (limits.perStory != null && story >= limits.perStory ? 'story_full'
            : start && limits.starts != null && used.starts >= limits.starts ? 'starts_full'
                : start && layer === MACRO && limits.longStarts != null && isLong(n, asOf) && used.long >= limits.longStarts ? 'long_full'
                    : limits.total != null && used.total >= limits.total ? 'cap'
                        : limits.macro != null && layer === MACRO && used.macro >= limits.macro ? 'cap'
                            : start && layer !== MACRO && limits.sectorStarts && (used.sector.get(layer) ?? 0) >= places.get(layer) ? 'cap' : null)
        if (why) { out.set(n.node_id, why); continue }
        used.story.set(root, story + 1)
        used.total++
        if (start) used.starts++
        if (layer === MACRO) used.macro++
        if (start && layer === MACRO && isLong(n, asOf)) used.long++
        if (start && layer !== MACRO) used.sector.set(layer, (used.sector.get(layer) ?? 0) + 1)
    }
    // NO PLACE LEFT WITHOUT A PATH (review 2026-11-30): "only path" is known before the cut, so two questions filling one
    // place were both open to it — and both could go, the place emptied and paid for again next week. After the cut, a place
    // whose every path went gets its best-ranked one back, with the questions above it, beside the limits as a sole one is.
    if (industries.length) {
        for (const ids of placesOf(asScored(nodes), industries, asOf).values()) {
            if (!ids.size || ![...ids].every(id => out.has(id))) continue
            const keep = [...ids].sort((a, b) => (best.get(b) ?? 0) - (best.get(a) ?? 0))[0]
            for (let n = map.get(keep), seen = new Set(); n && !seen.has(n.node_id); n = n.given ? map.get(n.given.node_id) : null) { seen.add(n.node_id); out.delete(n.node_id) }
        }
    }
    return new Map(withDescendants(nodes, out.keys()).map(id => [id, out.get(id) ?? 'cap']))
}

/** The most a question's own rank can be (rankOf: high impact × fully open odds × the widest reach), before its reach. */
export const RANK_CEILING = IMPACT_WEIGHT.high * REACH_MAX

/**
 * THE LINE a new follow-up must clear to keep a place (Roy, 2026-11-30: the dev weekly wrote 163 follow-ups and the limits
 * cut 106 of them — written, given odds, mapped, then thrown away). When the news room (`limits.total`) is full, the
 * weakest `best` rank among the questions it keeps that are not due soon; 0 when there is room, or no total limit. A
 * follow-up's own rank is at most its branch's chance × RANK_CEILING (it ranks by its own reach), so a branch below
 * `line / RANK_CEILING` could only write a question the limits cut. Users' questions and sole paths are beside the
 * limits, as in limitOut. Pure.
 */
export function limitLine(all, limits, opts = {}) {
    if (!limits || limits.total == null) return 0
    const users = new Set(withDescendants(all, all.filter(n => n.asked_by).map(n => n.node_id)))
    const nodes = all.filter(n => !users.has(n.node_id)), out = houseLimitOut(nodes, limits, opts)
    const { best, soon, order } = ranked(nodes, opts)
    const kept = order.filter(n => !out.has(n.node_id))
    if (kept.length < limits.total) return 0
    const contested = kept.filter(n => !soon.has(n.node_id)).map(n => best.get(n.node_id))
    return contested.length ? Math.min(...contested) : 0
}

const NOTE = Object.freeze({ cap: 'over the limit of questions', story_full: 'its story was full', long_full: 'the places for long questions were full', starts_full: 'the places for starting stories were full' })

/** The limits applied: kept nodes (a branch whose follow-ups all went says so in `ends`), links, forecasts, dropped. Pure. */
export function applyLimits({ nodes, links, forecasts, dropped }, limits, opts = {}) {
    const out = limitOut(nodes, limits, opts)
    if (out.size) logger.error(LOG, 'THE RUNAWAY GUARD CUT QUESTIONS: the network passed its guard', { guard: limits?.total ?? null, cut: out.size })
    const kept = nodes.filter(n => !out.has(n.node_id)), ids = new Set(kept.map(n => n.node_id)), held = new Set(kept.filter(n => n.given).map(n => `${n.given.node_id}|${n.given.option}`))
    const lost = new Set(nodes.filter(n => out.has(n.node_id) && n.given && ids.has(n.given.node_id)).map(n => `${n.given.node_id}|${n.given.option}`))
    const marked = kept.map(n => (n.options.some(o => lost.has(`${n.node_id}|${o.key}`) && !held.has(`${n.node_id}|${o.key}`) && !o.ends)
        ? { ...n, options: n.options.map(o => (lost.has(`${n.node_id}|${o.key}`) && !held.has(`${n.node_id}|${o.key}`) && !o.ends ? { ...o, ends: 'Its follow-up was left out by a limit.' } : o)) } : n))
    return {
        nodes: marked, links: links.filter(l => ids.has(l.from.node_id) && ids.has(l.to.node_id)), forecasts: forecasts.filter(f => ids.has(f.node_id)),
        dropped: [...dropped, ...nodes.filter(n => out.has(n.node_id)).map(n => ({ question: n.question, options: n.options.map(o => o.label), reason: out.get(n.node_id), note: NOTE[out.get(n.node_id)], duplicate_of: null, flagged: true, layer: layerOf(n) }))],
    }
}

/** The scores of one network: industries over every path, and over the macro questions alone. Pure. */
export function scoreTrees(nodes, links, industries, asOf) {
    const effects = effectsFromNodes(nodes)
    return withMacroScores(scoreIndustries(nodes, links, effects, industries, { asOf }), nodes, links, effects, industries, { asOf })
}

/**
 * Build, and save unless `save: false` → `{ ok: true, run_id, stats, bundle, before }` (`before`: the network ahead of the
 * limits, `{ nodes, links, forecasts, dropped, industries }`) or `{ ok: false, stage, reason, cost_usd }`. Never throws.
 */
export async function buildTrees({ asOf = new Date().toISOString().slice(0, 10), limits = LIMITS, save = true, cache = null, maxQuestions = MAX_QUESTIONS_GROWN, ceiling = Infinity } = {}) {
    const cost = {}
    const total = () => Object.values(cost).reduce((s, x) => s + x, 0)
    const fail = (stage, reason) => { logger.warn(LOG, `the build failed at ${stage}`, { reason }); return { ok: false, stage, reason, cost_usd: total() } }
    // A paid stage: from the cache when it is there; kept once it worked. Past the builds' weekly ceiling (watch.js passes
    // what is left) no paid stage starts: the build stops and saves nothing.
    const stage = async (name, fn) => {
        const hit = await cache?.get(name)
        if (!hit && total() >= ceiling) throw Object.assign(new Error(`the weekly ceiling for builds would be passed before ${name} ($${total().toFixed(2)} spent); nothing saved`), { ceilingAt: name })
        const v = hit ?? await fn()
        cost[name] = v?.cost_usd ?? 0
        if (!hit && v?.ok !== false) await cache?.put(name, v)
        return v
    }
    try {
        const gaps = []
        const st = await stage('state', () => _io.state(asOf))
        if (!st.ok) return fail('state', st.reason)
        const sec = await stage('sectors', () => _io.sectors({ asOf, state: st.state, rows: st.numbers?.industries ?? [] }))
        const exp = await _io.exposures(new Map((st.numbers?.industries ?? []).map(r => [r.basket, r.name])))
        if (!exp.industries.length) return fail('exposures', `no industries: ${exp.gaps.join('; ')}`)
        const themes = await _io.themes().catch(err => { gaps.push(`the themes could not be read (${err.message}): none this run`); return [] })
        // The targets: the industries, the live themes, the sectors (coverage §5) and the market (layers §8.7 1).
        const inds = withMarket(withSectors(withThemes(exp.industries, themes), exp.sector_sens)), names = new Map(inds.map(i => [i.code, i.name]))
        const unread = (err) => { gaps.push(`the run before could not be read (${err.message}); its answered questions were not carried over`); return null }
        const prevRun = await _io.latest().catch(unread)
        const prev = prevRun ? await _io.read(prevRun.run_id).catch(unread) : null
        const answered = carryAnswered(prev?.nodes, asOf)
        const text = joinText({ state: st.state, sectorStates: sec.sectors.map(s => s.state.state), codes: SECTORS.map(s => s.code), answered, names, themes })
        const tr = await stage('trees', () => _io.write({ text, industries: inds.map(i => ({ code: i.code, name: i.name })), answered, themes: themes.map(t => ({ code: t.code, name: t.name })), maxDepth: limits?.depth ?? MAX_DEPTH, minWorth: limits?.minWorth ?? 0, maxQuestions }))
        if (!tr.ok) return fail('trees', tr.reason)
        const was = (q) => { const n = q.answered ? answered.find(a => a.node_id === q.answered.node_id) : null; return n ? `"${n.question}" → ${n.options.find(o => o.key === q.answered.option)?.label ?? q.answered.option}` : null }
        const od = await stage('odds', () => _io.odds({ text, questions: tr.questions, asOf, answeredText: was }))
        if (!od.ok) return fail('odds', od.reason)
        // Node ids are made once: a cached network keeps its own, or its links and effects would name nothing.
        const made = await stage('nodes', async () => toNodes(tr.questions, od.odds, asOf))
        if (!made.nodes.length) return fail('nodes', 'no question became a node')
        const ln = await stage('links', () => _io.links(made.nodes, answered))
        if (ln.ok === false) gaps.push('the links call failed: the stories are not linked')
        if (ln.companions?.unlinked) gaps.push(`${ln.companions.unlinked} causes or rivals are not linked to their trend`)
        const mapped = await stage('mapping', () => _io.map(made.nodes, inds, answered))
        if (!mapped.ok) return fail('mapping', mapped.reason)
        // A larger degree moves at least what the smaller one does (industries.fillDegrees).
        // …and the market only on answers that move much of the economy (industries.marketOnlyWide).
        // THE CONTRACT (coverage §3): every target's empty places asked for, the new questions given odds, mapped and linked.
        // Failed → a gap; the network as written goes on.
        const ct = await stage('contract', () => _io.contract({ text, nodes: withEffects(made.nodes, mapped.effects), targets: inds, asOf, answeredText: was }))
        gaps.push(...(ct.gaps ?? []))
        const written = ct.nodes?.length ? ct.nodes : withEffects(made.nodes, mapped.effects)
        const full = { nodes: asScored(written), links: [...(ln.links ?? []), ...(ct.links ?? [])], forecasts: [...made.forecasts, ...(ct.forecasts ?? [])], dropped: [...made.dropped, ...(ct.dropped ?? [])] }
        const cut = applyLimits(full, limits, { asOf, industries: inds })
        const nodes = anchorLinks(anchored([...cut.nodes, ...answered], cut.links), cut.links)
        const industries = scoreTrees(nodes, cut.links, inds, asOf)
        const live = nodes.filter(n => n.status === 'live')
        const counts = { open: live.filter(n => n.kind === 'open').length, settled: live.filter(n => n.kind === 'settled').length, resolved: nodes.filter(n => n.status === 'resolved').length }
        const stats = {
            cost_usd: total(), cost_by_stage: cost, gaps: [...(st.gaps ?? []), ...(sec.gaps ?? []), ...(exp.gaps ?? []), ...(tr.gaps ?? []), ...(od.gaps ?? []), ...gaps],
            // A build maps every question onto every target (the weekly maps a target added later: update.newTargets).
            mapped_targets: inds.map(i => i.code),
            nodes: nodes.length, links: cut.links.length, links_inside: ln.inside ?? 0, links_companions: ln.companions ?? null, dropped: cut.dropped.length, carried: answered.length, effects_dropped: mapped.dropped, effects_disagreed: mapped.disagreed,
            entries: wouldBeEntries(prev?.industries ?? [], industries, asOf), long: longStatus(nodes, cut.links, asOf),
            // The contract as it stands after the limits (coverage §7: Roy's card), and what the step did.
            coverage: { ...coverageSummary(nodes, inds, asOf, ct.quiet ?? [], ct.smaller ?? []), added: ct.added?.length ?? 0, rounds: ct.stats?.rounds ?? [] },
            trees: { ...tr.stats, checks: treeChecks(nodes, inds, { asOf, maxDepth: limits?.depth ?? MAX_DEPTH }) },
            sectors: { built: sec.sectors.map(s => s.sector.code), failed: sec.failed ?? [], counts: sec.counts ?? [], promoted: [] },
        }
        const bundle = {
            run: { kind: 'build', as_of: asOf, parent_run_id: prevRun?.run_id ?? null }, state: st.state, sector_states: sec.sectors.map(s => s.state.state), nodes, links: cut.links,
            dropped: { considered: counts.open + counts.settled + counts.resolved + cut.dropped.length, ...counts, dropped: cut.dropped }, industries, forecasts: cut.forecasts, stats,
        }
        const before = { ...full, nodes: [...full.nodes, ...answered], inds }
        if (!save) return { ok: true, run_id: null, stats, bundle, before }
        const saved = await _io.save(bundle)
        if (!saved.ok) return fail('save', saved.reason)
        logger.info(LOG, 'built', { run_id: saved.run_id, cost_usd: total().toFixed(2), nodes: nodes.length })
        return { ok: true, run_id: saved.run_id, stats, bundle, before }
    } catch (err) {
        if (err.ceilingAt) return { ...fail(err.ceilingAt, err.message), ceiling: true }
        logger.warn(LOG, 'the build failed', { error: err.message })
        return { ok: false, stage: 'unexpected', reason: err.message, cost_usd: total() }
    }
}
