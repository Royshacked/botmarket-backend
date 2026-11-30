// THE CONTRACT STEP (docs/design/situation-network-coverage.md §3, Roy 2026-11-30): after the network is written, given
// odds and mapped, every entity's EMPTY places (coverage.js) are asked for, group by group (grow.writeContract); the new
// questions get odds (theirs only), nodes (under their branch, if any) and effects; then the places are counted again and
// what is still empty is asked ONCE more (CONTRACT_ROUNDS), so a build or a weekly cannot loop. A place the model calls
// QUIET (no medium-or-large driver now, with a reason) is not asked again in this run; the next weekly asks it again.
// THE CLAIMS: the writer says which question fills each place (a new one, or an EXISTING one the mapping missed). After
// the mapping, a claim the mapping did not bear out is mapped AGAIN for that pair alone (the mapping, not the writer,
// decides effects — two runs, agreed); a pair the mapping had already judged (an effect on that code, but smaller or the
// other way) is a disagreement, counted, not overridden.
// The build and the weekly both run it, before the limits (which keep a place's only path beside them: treeBuild).

import { writeContract } from './grow.js'
import { giveOdds, toNodes, mapTrees } from './odds.js'
import { linksFor } from './network.js'
import { fillDegrees, marketOnlyWide, addEffects } from './industries.js'
import { placesOf, emptyPlaces, placeGroups, placeKey, coverageSummary, effectSig } from './coverage.js'
import { sectorOf } from './sectors.js'
import { storyRoots } from './trees.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.contract]'
/** The contract is asked at most this many times a run: once, then once more for what is still empty. */
export const CONTRACT_ROUNDS = 2

const _io = {
    write: (o) => writeContract(o), odds: (o) => giveOdds(o), map: (nodes, inds, extra) => mapTrees(nodes, inds, extra),
    links: (nodes, ids) => linksFor(nodes, ids),
}
export function _setIO(io) { Object.assign(_io, io) }

/** The nodes as the places see them: degrees filled, the market only on wide answers (as the run will score them). Pure. */
export const asScored = (nodes) => marketOnlyWide(fillDegrees(nodes).nodes).nodes

/**
 * The writer's claims against the network as scored → `{ filled, remap, disagreed, narrow, lost }` (each a list of claims +
 * node_id, but the counts): `filled` the claims the mapping bore out; `narrow` those the mapping DID bear out on the raw
 * node but the market-breadth rule took off (industries.marketOnlyWide: a market effect stays only on an answer that moves
 * many industries) — a remap cannot change that, so it is not asked for; `remap` those whose question has no effect on
 * that code at all (the mapping never judged the pair); `disagreed` those it judged otherwise; `lost` those whose
 * question did not become a live node. `nodes` as scored; `raw` before the scoring rules (defaults to `nodes`). Pure.
 */
export function checkClaims(claims, idOf, nodes, targets, asOf, raw = nodes) {
    const places = placesOf(nodes, targets, asOf), rawPlaces = raw === nodes ? places : placesOf(raw, targets, asOf), byId = new Map(nodes.map(n => [n.node_id, n]))
    const out = { filled: 0, remap: [], disagreed: [], narrow: [], lost: 0 }
    for (const c of claims) {
        const id = idOf.get(c.id) ?? (byId.has(c.id) ? c.id : null), n = id ? byId.get(id) : null
        if (!n || n.status !== 'live') { out.lost++; continue }
        const key = placeKey(c.code, c.side, c.window)
        if (places.get(key)?.has(id)) { out.filled++; continue }
        if (rawPlaces.get(key)?.has(id)) { out.narrow.push({ ...c, node_id: id }); continue }
        const judged = n.options.some(o => (o.effects ?? []).some(e => String(e.code) === c.code))
        ;(judged ? out.disagreed : out.remap).push({ ...c, node_id: id })
    }
    return out
}

/**
 * Fill the empty places of `targets` → `{ ok, nodes, added: [node_id], links, forecasts, dropped, quiet, coverage, stats,
 * gaps, cost_usd }`. `nodes` the network as it stands, MAPPED (the new ones come back mapped too, and an answer reopened by
 * a question hung under it has its `ends` cleared). `link: false` leaves the links to the caller (the weekly links every
 * new question in one call). `budget`: what the step may spend (the weekly's ceiling left); past it no paid call starts.
 * `smaller`: the MAPPED-SMALLER places carried from the run before, still holding (coverage.heldSmaller): not asked again.
 * Returns `smaller` too: those, and the places this run's claims were judged smaller on.
 * Never throws: a failed round is a gap, and what the earlier rounds added is kept.
 */
export async function fillContract({ text, nodes, targets, asOf, answeredText = () => null, rounds = CONTRACT_ROUNDS, link = true, budget = Infinity, smaller: carried = [] }) {
    let cur = nodes, cost = 0
    const gaps = [], added = [], forecasts = [], dropped = [], quiet = [], rounds_run = []
    // A place not to ask (again) this run: quiet, or mapped smaller (carried, or judged so in an earlier round).
    const said = new Set(carried.map(x => placeKey(x.code, x.side, x.window)))
    const smaller = new Map(carried.map(x => [placeKey(x.code, x.side, x.window), x]))
    const qText = new Map(cur.map(n => [n.node_id, n.question]))
    // A claim the mapping judged smaller (or another way) — or one the market-breadth rule took off (`why: 'narrow'`):
    // recorded with the question and its mapping of that code.
    const judgedSmaller = (claims, why = null) => {
        // As the run will score them (fillDegrees, marketOnlyWide): the signature is checked against scored nodes later.
        const byId = new Map(asScored(cur).map(n => [n.node_id, n]))
        for (const c of claims) {
            const k = placeKey(c.code, c.side, c.window), n = byId.get(c.node_id)
            if (!n || smaller.has(k)) continue
            smaller.set(k, { code: c.code, side: c.side, window: c.window, node_id: c.node_id, question: n.question ?? qText.get(c.node_id) ?? null, sig: effectSig(n, c.code), ...(why ? { why } : {}) })
            said.add(k)
        }
    }
    const stop = () => (cost >= budget ? `the ceiling (${cost.toFixed(2)} spent of ${Number(budget).toFixed(2)})` : null)
    try {
        for (let round = 0; round < rounds; round++) {
            const empty = emptyPlaces(placesOf(asScored(cur), targets, asOf), targets, said)
            if (!empty.length) break
            const why = stop()
            if (why) { gaps.push(`the contract step stopped before round ${round + 1}: ${why}`); break }
            const w = await _io.write({ text, nodes: cur, groups: placeGroups(empty, targets, sectorOf), industries: targets, asOf })
            cost += w.cost_usd ?? 0
            gaps.push(...(w.gaps ?? []))
            if (!w.ok) { gaps.push(`the contract step failed in round ${round + 1} (${w.reason})`); break }
            for (const q of w.quiet) { const k = placeKey(q.code, q.side, q.window); if (!said.has(k)) { said.add(k); quiet.push(q) } }
            const row = { empty: empty.length, questions: w.added.length, claims: (w.claims ?? []).length, quiet: w.quiet.length, unanswered: w.stats?.unanswered ?? 0,
                refused: w.stats?.refused?.length ?? 0, duplicates: w.stats?.duplicates?.length ?? 0 }
            rounds_run.push(row)
            // The new questions: odds (theirs only), nodes under their branches, effects.
            let idOf = new Map()
            if (w.added.length) {
                const before = stop()
                if (before) { gaps.push(`the contract's ${w.added.length} new questions were not given odds: ${before}`); break }
                const od = await _io.odds({ text, questions: w.questions, asOf, only: new Set(w.added.map(q => q.id)), answeredText })
                cost += od.cost_usd ?? 0
                gaps.push(...(od.gaps ?? []))
                if (!od.ok) gaps.push(`the contract's ${w.added.length} questions got no odds (${od.reason ?? 'no answer'})`)
                else {
                    const known = new Map(cur.map(n => [n.node_id, n]))
                    const made = toNodes(w.added, od.odds, asOf, { known })
                    dropped.push(...made.dropped)
                    idOf = made.idOf ?? new Map()
                    if (made.nodes.length) {
                        // An answer that had ENDED and now has a question under it is open again.
                        const reopened = new Set(made.nodes.filter(n => n.given && known.has(n.given.node_id)).map(n => `${n.given.node_id}|${n.given.option}`))
                        if (reopened.size) cur = cur.map(n => (n.options.some(o => o.ends && reopened.has(`${n.node_id}|${o.key}`)) ? { ...n, options: n.options.map(o => (reopened.has(`${n.node_id}|${o.key}`) ? { ...o, ends: null } : o)) } : n))
                        const halt = stop()
                        const mp = halt ? { ok: false, reason: halt, cost_usd: 0 } : await _io.map(made.nodes, targets, cur)
                        cost += mp.cost_usd ?? 0
                        if (!mp.ok) gaps.push(`the contract's new questions were not mapped (${mp.reason}); they fill no place this run`)
                        const mapped = mp.ok ? made.nodes.map(n => ({ ...n, options: n.options.map(o => ({ ...o, effects: mp.effects.get(`${n.node_id}|${o.key}`) ?? [] })) })) : made.nodes
                        cur = [...cur, ...mapped]
                        added.push(...mapped.map(n => n.node_id))
                        forecasts.push(...made.forecasts)
                    }
                }
            }
            // THE CLAIMS checked against the mapping; a pair it never judged is mapped again, alone.
            const ck = checkClaims(w.claims ?? [], idOf, asScored(cur), targets, asOf, fillDegrees(cur).nodes)
            Object.assign(row, { claims_filled: ck.filled, remapped: ck.remap.length, disagreed: ck.disagreed.length, narrow: ck.narrow.length, lost: ck.lost })
            judgedSmaller(ck.disagreed)
            judgedSmaller(ck.narrow, 'narrow')
            if (ck.remap.length && !stop()) {
                const ids = new Set(ck.remap.map(c => c.node_id)), codes = new Set(ck.remap.map(c => c.code))
                const pairs = new Set(ck.remap.map(c => `${c.node_id}|${c.code}`))
                const mr = await _io.map(cur.filter(n => ids.has(n.node_id)), targets.filter(t => codes.has(String(t.code))), cur)
                cost += mr.cost_usd ?? 0
                if (!mr.ok) gaps.push(`the claimed places were not mapped again (${mr.reason})`)
                else {
                    // Only the pairs the writer claimed: the mapping's word on them, added where it had none.
                    const keep = new Map([...mr.effects].map(([k, fx]) => [k, fx.filter(e => pairs.has(`${k.split('|')[0]}|${e.code}`))]))
                    cur = addEffects(cur, keep)
                    const again = checkClaims(ck.remap, new Map(), asScored(cur), targets, asOf)
                    row.remap_filled = again.filled
                    // Mapped again, ALONE, and still not borne out: that is the mapping's judgement — smaller, or nothing on that
                    // code — recorded as such and not asked again while it holds.
                    judgedSmaller([...again.disagreed, ...again.remap])
                }
            }
        }
        let links = []
        if (link && added.length && !stop()) {
            const lk = await _io.links(cur, added)
            cost += lk.cost_usd ?? 0
            if (lk.ok === false) gaps.push('the links call failed: the contract questions are not linked')
            const root = storyRoots(cur)
            links = (lk.links ?? []).filter(l => root.get(l.from.node_id) !== root.get(l.to.node_id))
        }
        const coverage = coverageSummary(asScored(cur), targets, asOf, quiet, [...smaller.values()])
        logger.info(LOG, 'the contract filled', { added: added.length, quiet: quiet.length, smaller: coverage.smaller, empty: coverage.empty, rounds: rounds_run.length, cost_usd: cost.toFixed(2) })
        return { ok: true, nodes: cur, added, links, forecasts, dropped, quiet, smaller: [...smaller.values()], coverage, stats: { rounds: rounds_run }, gaps, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, 'the contract step failed', { error: err.message })
        return { ok: false, nodes: cur, added, links: [], forecasts, dropped, quiet, smaller: [...smaller.values()], coverage: null, stats: { rounds: rounds_run }, gaps: [...gaps, `the contract step failed (${err.message})`], cost_usd: cost }
    }
}
