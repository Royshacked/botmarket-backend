// THE COMPANY FOLLOW-UPS (Roy, 2026-11-29; situation-network-layers.md §8.8): a part's weekly grow, one level down from
// the network's (grow.js, trees §6). Once a week, for an OPEN part:
//   1. what to grow: its ANSWERED questions whose answer has nothing under it yet (the lone-question rule: grow it or
//      close it) first, then its live answers with nothing under them, the most likely and heaviest first, below the
//      depth limit — at most PER_ANSWER follow-ups an answer, never past the part's own limit (MAX_QUESTIONS);
//   2. its EARNINGS questions (companyEarnings.js): the EPS one written by code when it has none live (beside the limit),
//      and the model asked for a STORY one (what else the next report shows) when it has none live and there is room;
//   3. ONE Sonnet call (prompts/situation_company_grow.md) writes the follow-ups or ends each branch;
//   4. the part's usual chain after it: the network's odds on the new questions only (their chain shown), the mapping
//      onto the part's companies (companyParts.mapPart, relative to their industry);
//   5. THE CONTRACT (companyContract.js, Roy 2026-12-03): every picked company's up and down, near and far, asked where
//      empty — after the follow-ups, so what they fill is not asked twice;
//   6. ONE links call for everything new, against EVERY live question — the main network's and the other parts'
//      (`others`; layers §8.9).
// Nothing is saved here: companyParts.runParts saves what it returns.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callAnthropicStructured } from '../../providers/anthropic.provider.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { modelFor } from './testModel.js'
import { logger } from '../logger.service.js'
import { giveOdds, toNodes, storyLinks } from './odds.js'
import { nodesAsQuestions, loneAnswered } from './grow.js'
import { sameQuestion } from './trees.js'
import { LEVELS } from './state.js'
import { MAX_QUESTIONS, PART_MODEL, PART_EFFORT, ancestors, factLine, mapPart, ownLive, partLayer, partText, shapeCompanyQuestion, withWritten, linkCandidates } from './companyParts.js'
import { neededEps, isEps } from './companyEarnings.js'
import { fillCompanyContract } from './companyContract.js'

const LOG = '[situation.companyGrow]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_company_grow.md'), LOG)

/** At most this many follow-ups under one answer. */
export const PER_ANSWER = 2
/** A part's questions this many levels deep at most, counted from its first question still open (as the network's). */
export const COMPANY_DEPTH = 3
/** The branches one grow call is shown at most (the best first). */
export const GROW_BRANCHES = 10
const IMPACT = Object.freeze({ low: 1, medium: 2, high: 3 })

const _deps = {
    call: (args) => callAnthropicStructured(args), system: () => _prompt(),
    contract: (part, nodes, o) => fillCompanyContract(part, nodes, o),
    odds: (o) => giveOdds(o), links: (nodes, extra) => storyLinks(nodes, extra),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setDeps(d) { Object.assign(_deps, d) }

const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const pct = (p) => `${Math.round((p ?? 0) * 100)}%`

/** How deep a part's question sits: 1 + its live parents IN THE PART (an answered one starts the count again). Pure. */
export function partLevel(n, byId) {
    let d = 1
    for (let g = n.given; g && byId.get(g.node_id)?.status === 'live' && byId.get(g.node_id)?.part === n.part; g = byId.get(g.node_id).given) d++
    return d
}

/**
 * The branches to grow → `[{ node, option, happened }]`: the lone ANSWERED questions first (grow.loneAnswered), then
 * every live answer with nothing live under it and no `ends`, below COMPANY_DEPTH, by its chance × its impact; a live
 * EPS question's answers are not grown (its answer comes soon; what follows is grown once it has). At most `max`. Pure.
 */
export function growBranches(nodes, asOf, max = GROW_BRANCHES) {
    const byId = new Map(nodes.map(n => [n.node_id, n]))
    const under = new Set(nodes.filter(n => n.status === 'live' && n.given).map(n => `${n.given.node_id}|${n.given.option}`))
    const lone = loneAnswered(nodes, asOf).map(({ n, o }) => ({ node: n, option: o.key, happened: true }))
    const live = nodes.filter(n => n.status === 'live' && !isEps(n) && partLevel(n, byId) < COMPANY_DEPTH)
        .flatMap(n => n.options.filter(o => !o.ends && !under.has(`${n.node_id}|${o.key}`)).map(o => ({ node: n, option: o.key, happened: false, worth: (o.p ?? 0) * (IMPACT[n.impact] ?? 2) })))
        .sort((a, b) => b.worth - a.worth)
    return [...lone, ...live].slice(0, max).map(({ worth, ...b }) => b)
}

/** The chain above a branch in words, through the part and the main network. Pure. */
export function chainOf(node, option, byId) {
    const out = []
    for (let cur = node, o = option, guard = 0; cur && guard < 12; o = cur.given?.option, cur = cur.given ? byId.get(cur.given.node_id) : null, guard++) {
        out.unshift(`"${cur.question}" → ${cur.options.find(x => x.key === o)?.label ?? o}`)
    }
    return out.join('  ⇒  ')
}

export function growSchema() {
    const opt = { type: 'object', additionalProperties: false, required: ['key', 'label'], properties: { key: { type: 'string' }, label: { type: 'string' } } }
    return { type: 'object', additionalProperties: false, required: ['questions', 'ends'], properties: {
        questions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['question', 'options', 'under', 'about', 'impact', 'months', 'why', 'earnings'], properties: {
            question: { type: 'string' }, options: { type: 'array', items: opt }, under: { type: ['integer', 'null'] }, about: { type: 'array', items: { type: 'string' } },
            impact: { type: 'string', enum: [...LEVELS] }, months: { type: 'integer' }, why: { type: 'string' }, earnings: { type: 'boolean' } } } },
        ends: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['branch', 'why'], properties: { branch: { type: 'integer' }, why: { type: 'string' } } } } } }
}

/** The grow call's user turn. Pure. */
export function growPrompt(part, { asOf, companies, nodes, branches, byId, room, eps, needStory }) {
    const mark = (n) => (n.status === 'resolved' ? ` [ANSWERED ${n.resolved?.on ?? ''}: ${n.options.find(o => o.key === n.resolved?.option)?.label ?? n.resolved?.option}]` : '')
        + (isEps(n) ? ' [EPS, written and answered by code]' : n.earnings?.kind === 'story' ? ' [earnings]' : '')
    return [`AS-OF DATE: ${asOf}. THE PART: ${part.key}.`, clean(part.why, 800), '',
        `THE COMPANIES (${companies.length}; symbol, facts, exposure):`, ...companies.map(c => `- ${c.fact}; exposure — ${c.exposure}`), '',
        `THE PART'S QUESTIONS (${nodes.length}):`, ...nodes.map(n => `- ${n.question} — ${n.options.map(o => `${o.label} ${pct(o.p)}`).join(' / ')}${n.resolve_by ? ` (by ${n.resolve_by})` : ''}${mark(n)}`), '',
        `THE BRANCHES TO HANDLE (${branches.length}; \`under\` = the number):`,
        ...(branches.length ? branches.map((b, i) => `${i + 1}. ${chainOf(b.node, b.option, byId)}${b.happened ? '   (this HAPPENED: ask what comes next on it)' : `   (about ${pct(b.node.options.find(o => o.key === b.option)?.p)})`}`) : ['(none)']), '',
        eps ? `THE EPS QUESTION is written by code: "${eps}". Never write an EPS-against-the-consensus question.` : 'Never write an EPS-against-the-consensus question: code writes it.',
        needStory ? 'The part has NO live question on what a company\'s next report shows beyond EPS: write at least one (`earnings: true`), standing alone or under a branch.' : null,
        `At most ${room} new questions in all, at most ${PER_ANSWER} under one branch. Handle every branch: follow-ups, or an entry in \`ends\`.`].filter(x => x !== null).join('\n')
}

/** The part's picked companies as its calls read them, most exposed first, a single company's own first. Pure. */
export function companiesOf(part, docs, coNames, asOf) {
    const picked = [...(part.picked ?? [])].sort((a, b) => Number(b.symbol === part.symbol) - Number(a.symbol === part.symbol))
    return picked.map(p => { const d = docs.get(p.symbol); return { symbol: p.symbol, name: d?.name ?? coNames.get(`C_${p.symbol}`) ?? null, basket: d?.basket ?? null, exposure: p.exposure, fact: d ? factLine(d, asOf) : p.symbol } })
}

/**
 * Grow ONE part → `{ ok, nodes (existing nodes whose answers ended), added (new nodes: follow-ups and the contract's),
 * links, ended, eps (its symbol when an EPS question was written), contract (the part's contract record, or null), gaps,
 * cost_usd }` or `{ ok: false, reason, cost_usd }`. `nodes` the part's (live and answered); `others` every other part's
 * live questions (the links' candidates). Never throws.
 */
export async function growPart(part, nodes, o) {
    const f = await growFollowUps(part, nodes, o)
    if (!f.ok) return f
    const { asOf, head, looks = [], names = new Map(), coNames = new Map(), others = [] } = o
    let cost = f.cost_usd ?? 0, payer = null
    const gaps = [...(f.gaps ?? [])]
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    const onUsage = (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) }
    try {
        const docs = new Map(looks.map(d => [d.symbol, d]))
        const got = new Map(f.nodes.map(n => [n.node_id, n]))
        const cur = [...nodes.map(n => got.get(n.node_id) ?? n), ...f.added]
        const ct = await _deps.contract(part, cur, { asOf, head, companies: companiesOf(part, docs, coNames, asOf), docs, names, onUsage })
        cost += ct.extra_usd ?? 0
        gaps.push(...(ct.gaps ?? []), ...(ct.ok ? [] : [ct.reason]))
        const added = [...f.added, ...(ct.added ?? [])]
        let links = []
        if (added.length) {
            const fresh = new Set(added.map(n => n.node_id))
            const l = await _deps.links(added, linkCandidates(head, [...others, ...cur.filter(n => !fresh.has(n.node_id))]))
            cost += l.cost_usd ?? 0
            if (!l.ok) gaps.push(`${part.key}: the new questions' links call failed; they have none`)
            links = l.links ?? []
        }
        return { ...f, added, links, contract: ct.contract ?? part.contract ?? null, gaps, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, `${part.key}: the contract or links after the grow failed`, { error: err.message })
        return { ...f, links: [], contract: part.contract ?? null, gaps: [...gaps, `${part.key}: the contract or links failed: ${err.message}`], cost_usd: cost }
    }
}

/** The follow-ups and the earnings questions of ONE part, mapped, not linked (growPart links everything new at once). */
async function growFollowUps(part, nodes, { asOf, head, looks = [], names = new Map(), coNames = new Map(), taken = new Set() }) {
    let cost = 0, payer = null
    const gaps = []
    try { payer = await _deps.payer() } catch { /* unbooked */ }
    const onUsage = (usage, m) => { cost += calcCost(m, usage); if (payer) _deps.record(payer, m, usage).catch(() => {}) }
    try {
        const docs = new Map(looks.map(d => [d.symbol, d]))
        const companies = companiesOf(part, docs, coNames, asOf)
        const layer = partLayer(part, companies)
        const room = Math.max(0, MAX_QUESTIONS[part.kind] - ownLive(nodes, part.key))
        const live = nodes.filter(n => n.status === 'live')
        const needStory = room > 0 && !live.some(n => n.earnings?.kind === 'story')
        const branches = room > 0 ? growBranches(nodes, asOf) : []
        // A copy: the caller's `taken` learns the company only when the grow succeeds (below).
        const e = await neededEps(part, nodes, companies, layer, asOf, new Set(taken))
        if (e.gap) gaps.push(e.gap)
        if (!branches.length && !needStory && !e.question) return { ok: true, nodes: [], added: [], links: [], ended: 0, eps: null, gaps, cost_usd: 0 }

        const byId = new Map([...(head?.nodes ?? []), ...nodes].map(n => [n.node_id, n]))
        const pickedSet = new Set(companies.map(c => c.symbol))
        const written = []
        let ends = []
        if (branches.length || needStory) {
            const epsText = e.question?.question ?? live.find(isEps)?.question ?? null
            let res
            try {
                res = await _deps.call({ model: modelFor(PART_MODEL), effort: PART_EFFORT, systemPrompt: _deps.system(), user: growPrompt(part, { asOf, companies, nodes, branches, byId, room, eps: epsText, needStory }), schema: growSchema(), onUsage })
            } catch (err) { return { ok: false, reason: `${part.key}: the grow call failed: ${err.message}`, cost_usd: cost } }
            const per = new Map()
            const pseudo = branches.map(b => ({ node_id: b.node.node_id, option: b.option }))
            for (const [i, q] of (res?.data?.questions ?? []).entries()) {
                if (written.length >= room) break
                const s = shapeCompanyQuestion(q, `${part.key}#g${i + 1}`, part, { branches: pseudo, pickedSet, layer })
                if (!s) continue
                // A question the part (or this call) already asks is dropped (an EPS one never gets here: shapeCompanyQuestion).
                if ([...nodes, ...written].some(x => sameQuestion(x, s))) continue
                const k = s.given ? `${s.given.q}|${s.given.option}` : null
                if (k && (per.get(k) ?? 0) >= PER_ANSWER) continue
                if (k) per.set(k, (per.get(k) ?? 0) + 1)
                written.push(s)
            }
            const grownUnder = new Set(written.filter(q => q.given).map(q => `${q.given.q}|${q.given.option}`))
            ends = (res?.data?.ends ?? []).map(x => ({ b: branches[x.branch - 1], why: clean(x.why, 240) })).filter(x => x.b && x.why && !grownUnder.has(`${x.b.node.node_id}|${x.b.option}`))
        }
        const asked = [...written, ...(e.question ? [e.question] : [])]
        let cur = setEnds(nodes, ends.map(x => ({ node_id: x.b.node.node_id, option: x.b.option, ends: x.why })))
        if (!asked.length) return { ok: true, nodes: changedOnly(nodes, cur), added: [], links: [], ended: ends.length, eps: null, gaps, cost_usd: cost }

        // The odds on the new questions only, their chain shown (the part's questions and the main ones above them).
        const above = ancestors(cur.filter(n => n.given).map(n => ({ given: { q: n.given.node_id } })), head)
        const shown = [...above, ...cur]
        const text = partText(clean(part.why, 1200), companies, new Map(companies.map(c => [c.symbol, c.fact])), docs)
        const ask = () => _deps.odds({ text, questions: [...nodesAsQuestions(shown, asOf), ...asked], asOf, only: new Set(asked.map(q => q.id)) })
        let o = await ask()
        cost += o.cost_usd ?? 0
        // ONE RETRY when the odds come back empty (dev 2026-11-29: the Mortgage REITs' grow, as userQuestion's builds).
        if (!o.ok) { o = await ask(); cost += o.cost_usd ?? 0 }
        if (!o.ok) return { ok: false, reason: `${part.key}: no odds for the follow-ups (${o.reason})`, cost_usd: cost }
        gaps.push(...(o.gaps ?? []))
        const known = new Map(shown.map(n => [n.node_id, n]))
        const made = toNodes(asked, o.odds, asOf, { known })
        // A follow-up that did not become a node ends its answer, so it is not asked every week (as the network's grow).
        const held = new Set(made.nodes.filter(n => n.given).map(n => `${n.given.node_id}|${n.given.option}`))
        cur = setEnds(cur, written.filter(q => q.given && !held.has(`${q.given.q}|${q.given.option}`)).map(q => ({ node_id: q.given.q, option: q.given.option, ends: 'Its follow-up was dropped.' })))
        if (!made.nodes.length) return { ok: true, nodes: changedOnly(nodes, cur), added: [], links: [], ended: ends.length, eps: null, gaps: [...gaps, `${part.key}: every follow-up was dropped`], cost_usd: cost }
        const fresh = withWritten(made.nodes, asked, part.key)
        const m = await mapPart(fresh, companies, { head, above: shown, branches: [], names, onUsage })
        if (!m.ok) return { ok: false, reason: `${part.key}: the follow-ups were not mapped (${m.reason})`, cost_usd: cost }
        const eps = m.nodes.find(isEps)?.earnings.symbol ?? null
        if (eps) taken.add(eps)
        return { ok: true, nodes: changedOnly(nodes, cur), added: m.nodes, links: [], ended: ends.length, eps, gaps, cost_usd: cost }
    } catch (err) {
        logger.warn(LOG, `${part.key}: the grow failed`, { error: err.message })
        return { ok: false, reason: `${part.key}: the grow failed: ${err.message}`, cost_usd: cost }
    }
}

/** `[{ node_id, option, ends }]` written onto the nodes' options. Pure. */
function setEnds(nodes, list) {
    if (!list.length) return nodes
    const by = new Map(list.map(x => [`${x.node_id}|${x.option}`, x.ends]))
    return nodes.map(n => (n.options.some(o => by.has(`${n.node_id}|${o.key}`)) ? { ...n, options: n.options.map(o => (by.has(`${n.node_id}|${o.key}`) ? { ...o, ends: by.get(`${n.node_id}|${o.key}`) } : o)) } : n))
}
const changedOnly = (was, now) => now.filter((n, i) => n !== was[i])
