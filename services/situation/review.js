// ROY'S REVIEW (docs/design/situation-network.md §11.1; plan step 10).
//
// After every run, ONE card to Roy (only Roy: the review is his, Marce sees the board): the open nodes that moved more
// than 10 points in the run or since his last review (the drift rule), new nodes, woken branches (early warnings) and
// resolutions, each with the model's number and why. The first build's card lists every open node. Silence = accept
// (update.js resets the drift baseline for what the card showed). An OVERRIDE (the board, or Axl on Roy's word) is a
// new run: the node at Roy's numbers, re-anchored, spread, the industries re-scored; both numbers are logged.

import { postCard } from '../notifyCard.js'
import { readRun, latestRun, saveRun, getBusy, ungradeForecasts, lastOdds } from './store.js'
import { readCompanyNet, spreadSide, scoreWithCompanies } from './companyNet.js'
import { wouldBeEntries, isCall } from './industries.js'
import { effectsFromNodes } from './build.js'
import { layerOf, originOf, layerName } from './sectors.js'
import { canSeeSituation } from './access.js'
import { isFollowUp, withKind, carriedStats } from './model.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.review]'

const _io = {
    read: (id) => readRun(id), latest: () => latestRun(), save: (b) => saveRun(b), busy: () => getBusy(),
    companies: () => readCompanyNet(),
    post: (card, ctx) => postCard(card, ctx),
    roy: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    now: () => new Date(),
    ungrade: (id, on) => ungradeForecasts(id, on), lastOdds: (id, before) => lastOdds(id, before),
}
export function _setIO(io) { Object.assign(_io, io) }

const pct = (p) => `${Math.round(p * 100)}%`
const opts = (n) => n.options.map(o => `${o.label} ${pct(o.p)}`).join(' / ')
/** A sector question says its sector (layers §2); a macro one says nothing. */
const where = (n) => (layerOf(n) === 'macro' ? '' : `[${layerName(layerOf(n))}] `)

/** The card's lines for a run. The first build lists every open node. Pure. */
export function cardLines(run) {
    const nodes = new Map((run.nodes ?? []).map(n => [n.node_id, n]))
    const lines = []
    if (run.run.kind === 'build' || run.run.kind === 'sectors') {
        const sectorsOnly = run.run.kind === 'sectors'
        for (const n of run.nodes.filter(x => x.kind === 'open' && x.status === 'live' && (!sectorsOnly || layerOf(x) !== 'macro'))) lines.push(`• ${where(n)}${n.question} — ${opts(n)}`)
        return { title: sectorsOnly ? `The sector layer is built (${run.run.as_of}): ${lines.length} open sector questions to review` : `The situation network is built (${run.run.as_of}): ${lines.length} open questions to review`, lines }
    }
    const label = { moved: 'moved', drift: 'drifted since your last review', new: 'new', woken: 'EARLY WARNING — a dormant branch woke', resolved: 'resolved', promoted: 'moved up to the macro layer', reworded: 'reworded by the outcomes review', contract: "asked to fill an entity's empty place", user_question: "a user's question — drop it if it is not one the house should ask" }
    const unforeseen = new Set(run.run.stats?.unforeseen ?? [])
    for (const it of run.run.stats?.review ?? []) {
        const n = nodes.get(it.node_id)
        if (!n) continue
        if (it.why === 'resolved') lines.push(`• Resolved: ${where(n)}${n.question} → ${n.options.find(o => o.key === it.option)?.label ?? it.option}${unforeseen.has(n.node_id) ? ' (NOT FORESEEN: its options did not have what happened)' : ''}`)
        else if (it.why === 'outcome_added') lines.push(`• Outcome added: ${where(n)}${n.question} + "${n.options.find(o => o.key === it.option)?.label ?? it.option}" — ${opts(n)}`)
        else if (it.why === 'follow_up') {
            const p = nodes.get(it.parent)
            lines.push(`• Follow-up: ${where(n)}${n.question}, if ${p ? `"${p.options.find(o => o.key === it.option)?.label ?? it.option}" (${p.question})` : it.option} — ${opts(n)}`)
        } else if (it.why === 'woken') lines.push(`• ${label.woken}: ${where(n)}${n.question} → ${n.options.find(o => o.key === it.option)?.label ?? it.option} (${pct(n.options.find(o => o.key === it.option)?.p ?? 0)})`)
        else lines.push(`• ${where(n)}${n.question} (${label[it.why] ?? it.why}${it.by ? `, ${Math.round(it.by * 100)} pts` : ''}) — ${opts(n)}`)
    }
    const kind = run.run.kind === 'event' ? `Event update: ${run.run.trigger}` : run.run.kind === 'rebuild' ? 'Monthly rebuild' : run.run.kind === 'question' ? "A user's question added" : 'Weekly update'
    return { title: `${kind} (${run.run.as_of}): ${lines.length ? `${lines.length} to review` : 'nothing past your review line'}`, lines }
}

/** How many entities a coverage line names before "…and N more". */
export const COVERAGE_SHOWN = 12
const SIDE = { win: 'up', lose: 'down' }

/**
 * THE CONTRACT on Roy's card (coverage §7): how many places are empty or quiet, which entities, and the market's danger
 * and good paths (the S&P 500's top paths each way). Nothing for a run without coverage stats (before 2026-11-30). Pure.
 */
export function coverageLines(run) {
    const c = run.run.stats?.coverage
    if (!c) return []
    const by = (xs) => {
        const m = new Map()
        for (const p of xs) { if (!m.has(p.code)) m.set(p.code, { name: p.name, places: [] }); m.get(p.code).places.push(`${SIDE[p.side]} ${p.window}`) }
        return [...m.values()]
    }
    const named = (xs) => `${xs.slice(0, COVERAGE_SHOWN).map(e => `${e.name} (${e.places.join(', ')})`).join('; ')}${xs.length > COVERAGE_SHOWN ? ` …and ${xs.length - COVERAGE_SHOWN} more` : ''}`
    const lines = [`Coverage: ${c.filled} of ${c.places} places filled across ${c.entities} entities; ${c.empty} empty, ${c.quiet} quiet, ${c.smaller ?? 0} asked but mapped smaller${c.added ? ` (${c.added} questions added for them)` : ''}.`]
    // NARROW (why: 'narrow'): the market question asked moves too few industries for the market-breadth rule — said apart.
    const empty = by(c.empty_list ?? []), quiet = by(c.quiet_list ?? []), smaller = by((c.smaller_list ?? []).filter(p => p.why !== 'narrow')), narrow = by((c.smaller_list ?? []).filter(p => p.why === 'narrow'))
    if (empty.length) lines.push(`Empty: ${named(empty)}`)
    if (quiet.length) lines.push(`Quiet (no driver now; asked again next week): ${named(quiet)}`)
    if (narrow.length) lines.push(`Asked, too narrow to move the market (the question moves too few industries for a market effect): ${named(narrow)}`)
    if (smaller.length) lines.push(`Asked, mapped smaller (a question exists; its effect is judged under medium; asked again when it resolves or is mapped otherwise): ${named(smaller)}`)
    const spy = (run.industries ?? []).find(r => r.code === 'M_SPY')
    if (spy) {
        const paths = [...(spy.paths ?? []), ...(spy.far?.paths ?? [])]
        const side = (s) => paths.filter(p => Math.sign(p.weight) === s).sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, 3).map(p => `${p.question} → ${p.label}`)
        const danger = side(-1), good = side(1)
        if (danger.length) lines.push(`Market danger paths: ${danger.join('; ')}`)
        if (good.length) lines.push(`Market good paths: ${good.join('; ')}`)
    }
    return lines
}

/** Post the run's card to Roy. Nothing to review → no card. Never throws. */
export async function postReviewCard(run_id) {
    try {
        const run = await _io.read(run_id)
        if (!run) return null
        const { title, lines } = cardLines(run)
        if (!lines.length) return null
        const userId = await _io.roy()
        if (!userId || !canSeeSituation(userId)) return null
        const top = (run.industries ?? []).filter(r => isCall(r)).slice(0, 6)
            .map(r => `${r.name} ${r.p_win >= 0.6 ? `wins ${pct(r.p_win)}` : `loses ${pct(r.p_lose)}`}`)
        const content = [title, '', ...lines.slice(0, 30), lines.length > 30 ? `…and ${lines.length - 30} more on the board.` : null,
            top.length ? `\nIndustry calls (≥ 60%, 40 points ahead): ${top.join(' · ')}` : null,
            ...(coverageLines(run).length ? ['', ...coverageLines(run)] : []),
            '\nSilence accepts these numbers. To change one, open the board or tell me the number.'].filter(x => x !== null).join('\n')
        return _io.post({ userId, botId: 'axl', type: 'situation_review', content, payload: { kind: 'situation_review', run_id, items: run.run.stats?.review ?? [] } }, { tag: 'Situation review card', log: LOG })
    } catch (err) {
        logger.warn(LOG, 'the review card failed', { error: err.message })
        return null
    }
}

/**
 * Roy's override of one node's numbers → a new run (kind 'event', trigger "Roy's override"). `p` is `{ option: number }`
 * over the node's options; it is renormalised. → `{ ok, run_id }` or `{ ok: false, reason }`.
 */
export async function overrideNode(node_id, p, userId) {
    if (!canSeeSituation(userId)) return { ok: false, reason: 'not allowed' }
    // An update running now would save over this override (code review 2026-11-23): wait for it.
    const busy = await _io.busy()
    if (busy) return { ok: false, reason: `a ${busy.kind} update is running (since ${busy.since}) — try again in a few minutes` }
    const head = await _io.latest()
    if (!head) return { ok: false, reason: 'no network yet' }
    const prev = await _io.read(head.run_id)
    const n = prev.nodes.find(x => x.node_id === node_id && x.status === 'live')
    if (!n) return { ok: false, reason: 'no live node with that id' }
    const xs = n.options.map(o => Math.max(0, Number(p?.[o.key]) || 0))
    const sum = xs.reduce((a, b) => a + b, 0)
    if (!(sum > 0)) return { ok: false, reason: 'give a number for at least one option' }
    const asOf = _io.now().toISOString().slice(0, 10)
    let nodes = prev.nodes.map(x => (x.node_id !== node_id ? x : {
        ...x, set_by: 'roy', options: x.options.map((o, i) => ({ ...o, p: xs[i] / sum })),
        review: { on: asOf, p: Object.fromEntries(x.options.map((o, i) => [o.key, xs[i] / sum])) },
    }))
    // Spread and scored with the company questions beside the network (companyNet.js, layers §8.9), as the weekly does.
    const co = await _io.companies()
    const spread = spreadSide(nodes, prev.links, co.nodes, co.links, { anchorIds: [node_id], asOf })
    const inds = (prev.industries ?? []).map(r => ({ code: r.code, name: r.name, level: r.level }))
    const effects = effectsFromNodes(spread.nodes)
    const industries = scoreWithCompanies(spread.nodes, prev.links, co, effects, inds, { asOf })
    const forecasts = n.options.map((o, i) => ({ node_id, option: o.key, p: xs[i] / sum, set_by: 'roy', llm_p: o.p, resolve_by: n.resolve_by, layer: originOf(n), follow_up: isFollowUp(n, prev.nodes) }))
    // The network must still be where this override started from.
    if ((await _io.latest())?.run_id !== head.run_id) return { ok: false, reason: 'the network changed meanwhile — open it again and re-enter your numbers' }
    const saved = await _io.save({
        run: { kind: 'event', as_of: asOf, trigger: "Roy's override", parent_run_id: head.run_id },
        state: prev.state ? { ...prev.state, as_of: asOf } : null, sector_states: prev.sector_states ?? [], nodes: spread.nodes, links: prev.links, dropped: prev.dropped, industries, forecasts,
        stats: { cost_usd: 0, override: { node_id, by: String(userId), llm: Object.fromEntries(n.options.map(o => [o.key, o.p])) }, changes: spread.changes, rounds: spread.rounds,
            review: [], entries: wouldBeEntries(prev.industries, industries, asOf), sectors: prev.run?.stats?.sectors ?? null,
            // A tree network stays one (update.isTreeRun; without it one override turned the next weekly layered), with its
            // targets and its coverage record (model.carriedStats).
            ...carriedStats(prev.run?.stats) },
    })
    return saved.ok ? { ok: true, run_id: saved.run_id, changes: spread.changes.length } : saved
}

/**
 * REOPEN a wrong answer (Roy, 2026-11-27: "Is there a military strike on Iran?" was answered yes by a war already running;
 * no new strike had happened). The question is live again with its odds as last set before the answer (equal when there are
 * none), the grading that answer made is undone, and the next weekly's Grow gives its answers follow-ups. A new run, like an
 * override; `reason` is kept on it. → `{ ok, run_id }` or `{ ok: false, reason }`.
 */
export async function reopenNode(node_id, reason, userId) {
    if (!canSeeSituation(userId)) return { ok: false, reason: 'not allowed' }
    const why = String(reason ?? '').trim().slice(0, 400)
    if (!why) return { ok: false, reason: 'say why the answer is wrong' }
    const busy = await _io.busy()
    if (busy) return { ok: false, reason: `a ${busy.kind} update is running (since ${busy.since}) — try again in a few minutes` }
    const head = await _io.latest()
    if (!head) return { ok: false, reason: 'no network yet' }
    const prev = await _io.read(head.run_id)
    const n = prev.nodes.find(x => x.node_id === node_id && x.status === 'resolved')
    if (!n) return { ok: false, reason: 'no answered question with that id in the latest run' }
    const asOf = _io.now().toISOString().slice(0, 10)
    const was = await _io.lastOdds(node_id, n.resolved?.on ?? asOf).catch(() => null)
    const raw = n.options.map(o => Math.max(0, Number(was?.[o.key]) || 0)), sum = raw.reduce((a, b) => a + b, 0)
    const p = sum > 0 ? raw.map(x => x / sum) : n.options.map(() => 1 / n.options.length)
    const reopened = withKind({
        ...n, status: 'live', resolved: null,
        options: n.options.map((o, i) => ({ ...o, p: p[i], signpost: o.signpost || 'no signpost was given' })),
        review: { on: asOf, p: Object.fromEntries(n.options.map((o, i) => [o.key, p[i]])) },
    })
    let nodes = prev.nodes.map(x => (x.node_id === node_id ? reopened : x))
    // Spread and scored with the company questions beside the network (companyNet.js, layers §8.9), as the weekly does.
    const co = await _io.companies()
    const spread = spreadSide(nodes, prev.links, co.nodes, co.links, { anchorIds: [node_id], asOf })
    const inds = (prev.industries ?? []).map(r => ({ code: r.code, name: r.name, level: r.level }))
    const effects = effectsFromNodes(spread.nodes)
    const industries = scoreWithCompanies(spread.nodes, prev.links, co, effects, inds, { asOf })
    // Its odds are logged again, to be graded when it really resolves.
    const forecasts = reopened.options.map(o => ({ node_id, option: o.key, p: o.p, set_by: 'llm', resolve_by: n.resolve_by, layer: originOf(n), follow_up: isFollowUp(n, prev.nodes) }))
    if ((await _io.latest())?.run_id !== head.run_id) return { ok: false, reason: 'the network changed meanwhile — open it again and reopen it then' }
    const saved = await _io.save({
        run: { kind: 'event', as_of: asOf, trigger: 'Roy reopened a wrong answer', parent_run_id: head.run_id },
        state: prev.state ? { ...prev.state, as_of: asOf } : null, sector_states: prev.sector_states ?? [], nodes: spread.nodes, links: prev.links, dropped: prev.dropped, industries, forecasts,
        stats: { cost_usd: 0, reopened: { node_id, was: n.resolved?.option ?? null, answered_on: n.resolved?.on ?? null, reason: why, by: String(userId), odds_from: sum > 0 ? 'last set' : 'equal' },
            changes: spread.changes, rounds: spread.rounds, review: [{ node_id, why: 'reopened' }], entries: wouldBeEntries(prev.industries, industries, asOf), sectors: prev.run?.stats?.sectors ?? null,
            ...carriedStats(prev.run?.stats) },
    })
    if (!saved.ok) return saved
    // Only once the reopened network is SAVED: the wrong answer's grading is undone.
    const ungraded = n.resolved?.on ? await _io.ungrade(node_id, n.resolved.on).catch(err => { logger.warn(LOG, 'undoing the grading failed', { error: err.message }); return null }) : 0
    return { ok: true, run_id: saved.run_id, ungraded, changes: spread.changes.length }
}
