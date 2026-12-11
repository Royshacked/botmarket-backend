// BRANCHES → INDUSTRIES, AND THE INDUSTRY SCORES (docs/design/situation-network.md §6; plan steps 7–8).
//
// mapBranches: ONE structured call (prompts/situation_industries.md) maps every branch to industries — a direction and
// a size bucket, grounded in each industry's measured exposure and past reactions (exposure.js). Unknown codes dropped.
// In batches under a cheap test model, a branch left out asked again (askInBatches, 2026-12-09).
//
// scoreIndustries: summed over EVERY path, never the most probable one — by sampling the network. Each sample walks the
// nodes (a node under a branch only when that branch was drawn), drawing each node's option from its probabilities
// shifted by its links: a source branch that WAS drawn pushes its targets by shift × (1 − its marginal), one that was
// not by shift × (0 − its marginal), so a sample is a coherent path and the average stays at the network's numbers.
// Per industry: the chance it wins (net effect > 0), loses (< 0), the expected size, the agreement (the share of moving
// paths that point the majority way), and the branches behind it. Seeded, so one network always scores the same.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { makePromptLoader } from '../agentUtils.js'
import { BUCKETS, STARTS, LASTS } from './model.js'
import { agreeTimes, effectEnded, windowOf } from './horizon.js'
import { marginal } from './propagate.js'
import { storyRoots } from './trees.js'
import { exposureLine } from './exposure.js'
import { SET_OF } from './sets.js'
import { logger } from '../logger.service.js'
import { callOf, runsFor, mapBatch } from './models.js'
import { COMPANY_LEVEL, MARKET_LEVEL, SECTOR_LEVEL, chainOf, kindOfCode, isOutput } from './entities.js'

const LOG = '[situation.industries]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _system = makePromptLoader(join(__dirname, '../../prompts/situation_industries.md'), LOG)
// The influences on each entity's OWN value (network-architecture.md §5, step 4): the new network's; the live one keeps the first until the switch.
const _valueSystem = makePromptLoader(join(__dirname, '../../prompts/situation_influences.md'), LOG)

export const MAX_PER_BRANCH = 8
export const BUCKET_WEIGHT = Object.freeze({ small: 1, medium: 2, large: 3 })
export const SAMPLES = 5000
export const SEED = 20261123
/**
 * THE TAILS (coverage §6, Roy 2026-11-30): a sample's net at or past this weight is a LARGE move — one large effect, or
 * smaller ones adding up to it. The chance of it is the row's `tail`; the crisis and upside flags read it.
 */
export const TAIL_AT = 3

const _io = {
    call: (args) => callStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
    system: () => _system(), valueSystem: () => _valueSystem(),
}
export function _setIO(io) { Object.assign(_io, io) }

/** The structured answer's schema. Pure. */
export function mapSchema() {
    return {
        type: 'object', additionalProperties: false, required: ['branches'],
        properties: { branches: { type: 'array', items: {
            type: 'object', additionalProperties: false, required: ['branch', 'effects'],
            properties: {
                branch: { type: 'integer' },
                effects: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['code', 'direction', 'bucket', 'starts', 'lasts', 'why'],
                    properties: { code: { type: 'string' }, direction: { type: 'string', enum: ['up', 'down'] }, bucket: { type: 'string', enum: [...BUCKETS] },
                        starts: { type: 'string', enum: [...STARTS] }, lasts: { type: 'string', enum: [...LASTS] }, why: { type: 'string' } } } },
            },
        } } },
    }
}

/** What a node hangs under, in words (`"Tariffs?" → Broad ⇒ …`), or null. Pure. */
export function chainAbove(node, all) {
    const map = new Map(all.map(n => [n.node_id, n])), parts = [], seen = new Set([node.node_id])
    for (let g = node.given; g && map.has(g.node_id) && !seen.has(g.node_id); g = map.get(g.node_id).given) {
        const p = map.get(g.node_id)
        seen.add(p.node_id)
        parts.unshift(`"${p.question}" → ${p.options.find(o => o.key === g.option)?.label ?? g.option}`)
    }
    return parts.length ? parts.join(' ⇒ ') : null
}

/**
 * Every branch of the live network, numbered; `all` is where the questions above them are looked up. A question whose FRAME is
 * known (frame.js) carries where the thing stands now, and its answer that means "as today" is left out: it pushes nothing.
 * Pure.
 */
export function branchList(nodes, all = nodes) {
    const out = []
    for (const n of nodes) {
        if (n.status === 'dropped' || n.status === 'split') continue
        const after = chainAbove(n, all)
        for (const o of n.options) if (o.key !== n.frame?.today) out.push({ node_id: n.node_id, option: o.key, of: n.options.length, after, question: n.question, label: o.label, p: o.p, dormant: Boolean(o.dormant), by: n.status === 'resolved' ? n.resolved?.on ?? null : n.resolve_by ?? null,
            ...(n.frame ? { now: n.frame.now, today: n.options.find(x => x.key === n.frame.today)?.label ?? null } : {}) })
    }
    return out
}

/** The mapping's user message. Pure. */
export function mapPrompt(branches, industries, notes = null) {
    return [
        `THE INDUSTRIES (${industries.length}; code, name, evidence):`, ...industries.map(t => `${exposureLine(t)}${SET_OF.has(String(t.code)) ? ` [ONE SET: ${SET_OF.get(String(t.code))}]` : ''}`), '',
        `THE BRANCHES (${branches.length}):`,
        ...branches.map((b, i) => `${i + 1}. ${b.after ? `[after ${b.after}] ` : ''}"${b.question}" → ${b.label} (${Math.round(b.p * 100)}%${b.dormant ? ', dormant' : ''}${b.by ? `; answered by ${b.by}` : ''})${b.now || b.today ? ` [today: ${[b.now, b.today ? `the answer "${b.today}" is as today` : null].filter(Boolean).join('; ')}]` : ''}${notes?.[i] ? `\n   ASKED AGAIN — ${notes[i]}` : ''}`), '',
        `Map every branch: answer each number from 1 to ${branches.length} once — an empty list where it moves nothing. Use only the codes listed above, exactly as written.`,
    ].join('\n')
}

/** The model's answer → `Map("node|option" → [{ code, direction, bucket, why, starts, lasts }])`, unknown codes dropped. Pure. */
export function shapeEffects(data, branches, codes) {
    const out = new Map()
    let dropped = 0
    for (const b of data?.branches ?? []) {
        const br = branches[b.branch - 1]
        if (!br) continue
        const effects = []
        let held = 0   // the industries' and themes' places; the market (M_) and the sectors (S_) are on top of them
        for (const e of b.effects ?? []) {
            if (!codes.has(String(e.code)) || !['up', 'down'].includes(e.direction) || !BUCKETS.includes(e.bucket)) { dropped++; continue }
            if (effects.some(x => x.code === String(e.code))) continue
            const whole = [MARKET_LEVEL, SECTOR_LEVEL].includes(kindOfCode(e.code))
            if (!whole && held >= MAX_PER_BRANCH) continue
            effects.push({ code: String(e.code), direction: e.direction, bucket: e.bucket, why: String(e.why ?? '').slice(0, 300),
                ...(STARTS.includes(e.starts) ? { starts: e.starts } : {}), ...(LASTS.includes(e.lasts) ? { lasts: e.lasts } : {}) })
            if (!whole) held++
        }
        out.set(`${br.node_id}|${br.option}`, effects)
    }
    return { effects: out, dropped }
}

/**
 * Two runs' effects → only those both runs name for the same branch, with the same direction; the size is the SMALLER
 * of the two buckets, the start the LATER and the length the SHORTER (the first live build mapped Health Care Technology up on US strikes on Iran — one run's noise).
 * Pure.
 */
export function agreeEffects(a, b) {
    const out = new Map()
    let disagreed = 0
    for (const [k, xs] of a) {
        const ys = b.get(k) ?? []
        const kept = []
        for (const x of xs) {
            const y = ys.find(e => e.code === x.code && e.direction === x.direction)
            if (!y) { disagreed++; continue }
            kept.push({ ...x, bucket: BUCKET_WEIGHT[y.bucket] < BUCKET_WEIGHT[x.bucket] ? y.bucket : x.bucket, ...agreeTimes(x, y) })
        }
        disagreed += ys.filter(y => !xs.some(x => x.code === y.code && x.direction === y.direction)).length
        out.set(k, kept)
    }
    return { effects: out, disagreed }
}

const BUCKET_RANK = { small: 0, medium: 1, large: 2 }
/** An option's label with its numbers masked ("Hikes 50bp" → "hikes #bp") and its first number, or null without one. Pure. */
const degreeOf = (label) => {
    const s = String(label ?? '').toLowerCase().trim(), m = s.match(/-?\d+(?:\.\d+)?/)
    // A MAGNITUDE only (basis points, a percent, dollars, points, millions…), never a date: "by Q2" / "by Q4" are not degrees.
    if (!m || /\b(19|20)\d\d\b|\bq[1-4]\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(day|week|month|year|quarter)s?\b/.test(s)) return null
    if (!/bp|basis|%|\$|percent|point|pts?\b|million|billion|trillion|\bx\b/.test(s)) return null
    return { shape: s.replace(/-?\d+(?:\.\d+)?/g, '#'), n: Math.abs(Number(m[0])) }
}

/**
 * DEGREES (Roy, 2026-11-28: a 50bp hike mapped as better for mortgage lenders than 25bp, because one mapping run left an
 * effect off the larger answer and the two-run agreement dropped it). Two options of one question that are the same
 * words with different numbers ("Hikes 25bp" / "Hikes 50bp", "a 10% tariff" / "a 25% tariff") are DEGREES of one thing:
 * every target the smaller degree moves, the larger moves too — the same way and at least as much (its effect copied
 * when missing, raised to the smaller's size when below it, the same way only). → `{ nodes, filled: [{ node_id, option,
 * code }] }`. Pure.
 */
export function fillDegrees(nodes) {
    const filled = []
    const out = nodes.map(n => {
        const deg = n.options.map(o => ({ o, d: degreeOf(o.label) })).filter(x => x.d)
        if (deg.length < 2) return n
        let options = n.options
        for (const small of deg) for (const big of deg) {
            if (small.d.shape !== big.d.shape || !(big.d.n > small.d.n)) continue
            const fromEff = (options.find(o => o.key === small.o.key).effects ?? [])
            options = options.map(o => {
                if (o.key !== big.o.key) return o
                let effects = o.effects ?? []
                for (const e of fromEff) {
                    const had = effects.find(x => x.code === e.code)
                    if (!had) { effects = [...effects, { ...e, why: `as "${small.o.label}", at least (a larger degree)` }]; filled.push({ node_id: n.node_id, option: o.key, code: e.code }) }
                    else if (had.direction === e.direction && BUCKET_RANK[had.bucket] < BUCKET_RANK[e.bucket]) { effects = effects.map(x => (x.code === e.code ? { ...x, bucket: e.bucket } : x)); filled.push({ node_id: n.node_id, option: o.key, code: e.code }) }
                }
                return { ...o, effects }
            })
        }
        return options === n.options ? n : { ...n, options }
    })
    return { nodes: out, filled }
}

/** New effects (`node|option` → [effect]) added to the nodes' own, one per code: a code already mapped keeps its effect. Pure. */
export function addEffects(nodes, effects) {
    return nodes.map(n => (n.options.some(o => effects.get(`${n.node_id}|${o.key}`)?.length)
        ? { ...n, options: n.options.map(o => { const add = effects.get(`${n.node_id}|${o.key}`) ?? [], had = o.effects ?? []; return { ...o, effects: [...had, ...add.filter(e => !had.some(x => x.code === e.code))] } }) }
        : n))
}

/**
 * READY TO SCORE — the ONE step every mapped network passes before it is scored or saved (the build, the update, the
 * contract's check, the remap script): degrees filled (fillDegrees), then every answer moving ALL of a set or none of it
 * (setsWhole over the registry, sets.SET_OF — the market's three indexes today).
 * It replaced the market-breadth rule on 2026-12-09 (marketOnlyWide: a market effect only on an answer moving 4+
 * industries; Roy 2026-11-28). The prompt puts a market-wide answer on the MARKET and few industries, so the count deleted
 * the market's core drivers — the Fed, jobs, spending, inflation: 57 of the 71 likeliest answers that moved the S&P — and
 * the rest leaned down 2 to 1 (S&P near 62/38 → 34/63). The noise it was built against is the prompt's rule now
 * (situation_industries.md, THE MARKET). → `{ nodes, filled, set_cut }` (`set_cut`: answers cut). Pure.
 */
export function scoreReady(nodes) {
    const fd = fillDegrees(nodes)
    const sets = targetSets([...SET_OF.keys()].map(code => ({ code })))
    let cut = 0
    const out = !sets.size ? fd.nodes : fd.nodes.map(n => {
        const w = setsWhole(new Map(n.options.map(o => [o.key, o.effects ?? []])), sets)
        if (!w.keys.length) return n
        cut += w.keys.length
        return { ...n, options: n.options.map(o => ({ ...o, effects: w.effects.get(o.key) })) }
    })
    return { nodes: out, filled: fd.filled, set_cut: cut }
}

const branchKey = (b) => `${b.node_id}|${b.option}`

/**
 * ONE MAPPING RUN over a list of branches, the shared mechanism of mapBranches and companyParts.mapPart (2026-12-09):
 *   - BATCHES of `batch` branches (models.mapBatch — on under the dev test model, off otherwise), asked in parallel,
 *     each numbered from 1 in its own prompt;
 *   - THE COVERAGE CHECK, on any model: a branch the answers left out (not "answered empty" — absent) is asked again,
 *     once, in its own batches; one still missing is logged and stays empty;
 *   - THE ANSWER CHECK (`check(branch, its effects, every branch's effects)` → a note, or null; answerCheck): a branch whose answer fails
 *     it is asked again in the same second pass, its note beside it; the new answer replaces the old one.
 * `ask(chunk, notes)` → shapeEffects' `{ effects, dropped }` for that chunk, or null when the call failed (`notes`: one
 * per branch of the chunk, or null). A batch that fails fails the run (null): a run half-mapped would read as "moves
 * nothing". → `{ effects, dropped, asked_again, missing }`.
 */
export async function askInBatches(branches, ask, { batch = mapBatch(), log = LOG, what = 'mapping', check = null } = {}) {
    const size = Number.isFinite(batch) && batch > 0 ? batch : Math.max(1, branches.length)
    const chunks = (list) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out }
    const pass = async (list, noteOf = null) => {
        const res = await Promise.all(chunks(list).map(c => ask(c, noteOf ? c.map(noteOf) : null)))
        return res.some(r => !r) ? null : res
    }
    const first = await pass(branches)
    if (!first) return null
    const effects = new Map(), dropped = { n: 0 }
    const take = (res) => { for (const r of res) { dropped.n += r.dropped ?? 0; for (const [k, v] of r.effects) effects.set(k, v) } }
    take(first)
    const notes = new Map()
    if (check) for (const b of branches) { const list = effects.get(branchKey(b)); const note = list ? check(b, list, effects) : null; if (note) notes.set(branchKey(b), note) }
    const left = branches.filter(b => !effects.has(branchKey(b)) || notes.has(branchKey(b)))
    if (left.length) {
        const again = await pass(left, notes.size ? (b) => notes.get(branchKey(b)) ?? null : null)
        if (again) take(again)
    }
    const missing = branches.filter(b => !effects.has(branchKey(b)))
    if (missing.length) logger.warn(log, `a ${what} run left branches out`, { missing: missing.length, of: branches.length, asked_again: left.length })
    return { effects, dropped: dropped.n, asked_again: left.length, missing: missing.length }
}

// ─── ONE SET (2026-12-09) ───
// The S&P was mapped growth and jobs, the Nasdaq and the Russell rates and inflation, and the two read 79% up against 83%
// down; on dev 179 of 806 mapped branches moved PART of the market. Targets that are overlapping slices of one pool are
// declared in ONE registry by code (sets.SET_OF: the three indexes). A branch moves every code of a set, each with its
// own size and direction, or none of them. Any future group of that kind (oil benchmarks, Treasury maturities…) adds its
// codes to SET_OF and is checked the same way — nothing here names a code. Direction checks were measured and not built:
// a sector against most of its own industries 1 of 806, a GICS parent against its child 0, the market against most
// sectors 0.
/** Targets → Map(set → [codes]) for every set with two or more codes among them (`registry`: code → set). Pure. */
export function targetSets(targets, registry = SET_OF) {
    const sets = new Map()
    for (const t of targets ?? []) { const set = registry.get(String(t?.code)); if (set) sets.set(set, [...(sets.get(set) ?? []), String(t.code)]) }
    for (const [k, v] of sets) if (v.length < 2) sets.delete(k)
    return sets
}
/** The sets a branch's effects move only PART of → [{ set, moved, missing }] (empty when whole). Pure. */
export function setGaps(list, sets) {
    const had = new Set((list ?? []).map(e => String(e.code)))
    const out = []
    for (const [set, codes] of sets) {
        const moved = codes.filter(c => had.has(c))
        if (moved.length && moved.length < codes.length) out.push({ set, moved, missing: codes.filter(c => !had.has(c)) })
    }
    return out
}
/**
 * Effects → the same, a branch losing its effects on every set it moves only part of → `{ effects, cut, keys }` (`cut`:
 * the sets cut, `keys`: the branches cut). Pure.
 */
export function setsWhole(effects, sets) {
    const out = new Map(), keys = []
    let cut = 0
    for (const [k, list] of effects) {
        const gaps = setGaps(list, sets)
        if (!gaps.length) { out.set(k, list); continue }
        const drop = new Set(gaps.flatMap(g => sets.get(g.set)))
        out.set(k, list.filter(e => !drop.has(String(e.code))))
        cut += gaps.length
        keys.push(k)
    }
    return { effects: out, cut, keys }
}
/** The note a branch that moved part of a set is asked again with. Pure. */
export const setNote = (gaps) => gaps.map(g => `you moved ${g.moved.join(' and ')} but not ${g.missing.join(' or ')}: they are ONE SET (${g.set}).`).join(' ')
    + ' A branch that moves one code of a set moves EVERY code of it, each with its own size and direction; a branch that moves none of them is fine.'

// ─── ONE WAY (2026-12-10) ───
// "Do AT&T and Verizon add more fiber customers?" moved Satellite broadband down on all three answers, the weakest
// included: a constant push that says nothing about which answer comes (45 question-target pairs on dev; without its two
// the theme read 84/11 near, not 58/33). Asked again, never cut by code: some are real (every answer is bad news).
/**
 * The codes EVERY answer of a branch's question moves the same way → [{ code, direction }]. Nothing for a question not
 * wholly among `siblings` (the branches of its node) or not wholly answered. Pure.
 */
export function oneWay(branch, siblings, effects) {
    if (siblings.length < 2 || siblings.length !== branch.of) return []
    const lists = siblings.map(s => effects.get(branchKey(s)))
    if (lists.some(l => !l)) return []
    return (effects.get(branchKey(branch)) ?? []).filter(e => lists.every(l => l.some(x => x.code === e.code && x.direction === e.direction)))
        .map(e => ({ code: String(e.code), direction: e.direction }))
}
/** The note a question that moves a code one way on every answer is asked again with. Pure. */
export const oneWayNote = (list) => `every answer of this question moved ${list.map(x => `${x.code} ${x.direction}`).join(', ')}: an effect is what THIS answer changes against what is expected before it is known, so the better answer for a code moves it the other way, or not at all.`
    + ' Map it the same way on every answer only when each one really is news in that direction, and say why in `why`.'
const siblingsOf = (branches) => { const by = new Map(); for (const b of branches) by.set(b.node_id, [...(by.get(b.node_id) ?? []), b]); return by }
/** How many question-code pairs of a mapping still move one way on every answer. Pure. */
export function countOneWay(branches, effects) {
    let n = 0
    for (const sib of siblingsOf(branches).values()) n += oneWay(sib[0], sib, effects).length
    return n
}
/** THE ANSWER CHECK of every mapping (mapBranches, companyParts.mapPart), for askInBatches: ONE SET and ONE WAY. Pure. */
export function answerCheck(branches, sets) {
    const by = siblingsOf(branches)
    return (b, list, effects) => {
        const gaps = setGaps(list, sets), way = oneWay(b, by.get(b.node_id) ?? [], effects)
        return [gaps.length ? setNote(gaps) : null, way.length ? oneWayNote(way) : null].filter(Boolean).join(' ') || null
    }
}

/** The mapping's runs (models.js: `influences`), agreed → `{ ok, effects, cost_usd, dropped, disagreed, runs, missing }`; one answer
 *  alone is used as it is. `value`: the influences are on each entity's own value (step 4), not against the average industry. */
export async function mapBranches(nodes, industries, { all = nodes, value = false } = {}) {
    const branches = branchList(nodes, all), system = () => (value ? _io.valueSystem() : _io.system())
    let cost = 0, payer = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    const codes = new Set(industries.map(i => i.code))
    const ask = (chunk, notes) => _io.call({ ...callOf('influences'), systemPrompt: system(), user: mapPrompt(chunk, industries, notes), schema: mapSchema(),
        onUsage: (usage, m) => { cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
        .then(r => (r?.data ? shapeEffects(r.data, chunk, codes) : null))
        .catch(err => { logger.warn(LOG, 'a mapping run failed', { error: err.message }); return null })
    // ONE SET (targetSets): a branch that moved part of a set is asked again; still part after that, or after the two runs'
    // agreement (one run's code can fail to agree), its effects on that set are cut — logged, never filled in by code.
    const sets = targetSets(industries)
    const check = answerCheck(branches, sets)
    // Counted once per BRANCH, wherever it was cut (a run, or after the agreement) — not once per pass.
    const cutKeys = new Set()
    const whole = (effects) => { if (!sets.size) return effects; const w = setsWhole(effects, sets); for (const k of w.keys) cutKeys.add(k); return w.effects }
    const one = () => askInBatches(branches, ask, { check })
    const runs = (await Promise.all(Array.from({ length: runsFor('influences') }, one))).filter(Boolean)
    if (!runs.length) return { ok: false, reason: 'no mapping run answered', cost_usd: cost }
    const missing = Math.max(...runs.map(r => r.missing ?? 0))
    const done = (out) => {
        const cut = cutKeys.size
        if (cut) logger.warn(LOG, 'branches moved only part of a set after asking again: their effects on it cut', { cut })
        const one_way = countOneWay(branches, out.effects)
        if (one_way) logger.info(LOG, 'questions still moving a target one way on every answer, after asking again: kept', { one_way })
        return { ...out, set_cut: cut, one_way, missing, cost_usd: cost }
    }
    if (runs.length === 1) return done({ ok: true, effects: whole(runs[0].effects), dropped: runs[0].dropped, disagreed: null, runs: 1 })
    const agreed = agreeEffects(whole(runs[0].effects), whole(runs[1].effects))
    return done({ ok: true, effects: whole(agreed.effects), dropped: runs[0].dropped + runs[1].dropped, disagreed: agreed.disagreed, runs: 2 })
}

/** A small seeded random generator (mulberry32). Pure. */
export function rng(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6D2B79F5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/**
 * How strongly a topic's questions move together in a sample: the share of each question's draw that is its topic's own (a
 * one-factor Gaussian copula). Every answer keeps its own odds; only the company it keeps changes. 0: drawn apart, 1: the
 * topic decides them all. Between 0.5 and 0.85 the calls barely move (2026-12-10), so it was not tuned.
 */
export const TOPIC_PULL = 0.7
/** A standard normal draw from `rand` (Box–Muller). Pure but for `rand`. */
export const normal = (rand) => Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand())
/** The normal distribution's cumulative share at `x` (Abramowitz–Stegun 26.2.17, error under 1e-7). Pure. */
export function normalCdf(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x))
    const tail = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
    return x >= 0 ? 1 - tail : tail
}

/** Nodes in walking order: roots first, then each node after the branch it hangs under. Pure. */
export function walkOrder(nodes) {
    const live = nodes.filter(n => n.status !== 'dropped' && n.status !== 'split')
    const ids = new Set(live.map(n => n.node_id))
    const out = [], placed = new Set()
    let pending = live
    while (pending.length) {
        const next = []
        for (const n of pending) {
            if (!n.given || placed.has(n.given.node_id) || !ids.has(n.given.node_id)) { out.push(n); placed.add(n.node_id) } else next.push(n)
        }
        if (next.length === pending.length) { out.push(...next); break }
        pending = next
    }
    return out
}

// ─── ABSOLUTE ODDS (docs/design/absolute-odds.md; Roy, 2026-12-08: "all contracts odds against their entity") ───
/** The market an entity's own move takes (absolute-odds.md §3: the S&P 500 for all). */
export const ENTITY_MARKET = 'M_SPY'

/**
 * THE ENTITY'S OWN MOVE per branch → a new effects map on the `targets`' codes alone: for each branch and target, the
 * MOST SPECIFIC effect the branch mapped on the target's chain (a sector is mapped beside its industries — a summary,
 * never an extra layer), and a company's own effect (against its industry). Each a copy of its source — timing included
 * — with `code` the target's, `layer` (basket | own) and `from`. A market target keeps its own effects.
 * THE INDICES ARE AN OUTPUT, NEVER AN INPUT (Roy, 2026-12-09: "indices don't effect directly the industries state and
 * odds… S&P is a separate output"): the market's move is no longer added to every row (it was from 2026-12-08 — every
 * industry then took the S&P's lean, and the lists went one-sided: near 144 up / 0 down). The S&P, the Nasdaq and the
 * Russell are scored from the same questions beside the rows. `chains`: Map(C_ code → [its GICS codes most specific first, then its themes]).
 * Pure.
 */
export function absoluteEffects(effects, targets, chains = null) {
    const out = new Map()
    const plan = targets.map(t => ({ code: String(t.code), chain: chainOf(t.code, chains), company: kindOfCode(t.code) === COMPANY_LEVEL }))
    for (const [k, fx] of effects) {
        const by = new Map((fx ?? []).map(e => [String(e.code), e]))
        const list = []
        const add = (e, code, layer) => list.push({ ...e, code, layer, from: String(e.code) })
        for (const t of plan) {
            if (!t.chain) { const own = by.get(t.code); if (own) list.push(own); continue }
            const basket = t.chain.map(c => by.get(c)).find(Boolean)
            if (basket) add(basket, t.code, 'basket')
            if (t.company) { const own = by.get(t.code); if (own) add(own, t.code, 'own') }
        }
        // The market itself rides along, scored as its own row's chances (`market` on each row) — never added to a row's move.
        const m = by.get(ENTITY_MARKET)
        if (m && !plan.some(t => t.code === ENTITY_MARKET)) list.push(m)
        if (list.length) out.set(k, list)
    }
    return out
}

/**
 * Sample the network `samples` times and add up each industry's effects → rows for model.checkIndustry, best chance
 * of winning first. `industries` gives names; `effects` is mapBranches' map. With
 * `asOf`, a resolved question's effect that has ended (horizon.js) no longer counts, and each effect counts in one window: the
 * row's own numbers are the NEAR window's (0–6 months) and `far` holds the far one's (6–24); without it all is near.
 * `absolute` (the default; absolute-odds.md): each row is the entity's OWN move — absoluteEffects; `chains` its company
 * chains. `absolute: false` scores each code on its own effects (the relative read, before 2026-12-08).
 *
 * THE NEW NETWORK'S TWO RULES (network-architecture.md §5; off for the live one, so its scores stay as they are):
 * `frames`: the answer a question's frame calls TODAY moves nothing; its TOPIC takes the place of its story in the split, so
 * one subject asked in several stories counts once; and a topic's questions are drawn together. `minMove`: a sample is a win
 * or a loss only when the net reaches this size (in BUCKET_WEIGHT's units); in between it is flat. Pure.
 */
export function scoreIndustries(nodes, links, effects, industries, { samples = SAMPLES, seed = SEED, asOf = null, beside = null, split = true, absolute = true, chains = null, frames = false, minMove = 0 } = {}) {
    const order = walkOrder(nodes)
    const map = new Map(nodes.map(n => [n.node_id, n]))
    // THE STORY SPLIT (one-source.md §5b; Roy 2026-12-07 — double counting is the scoring's, not the caps'): in a sample, a
    // story's drawn effects on one industry count as ONE — their mean — so a story asked ten times moves it as much as a
    // story asked once. `split: false` sums them (before the change; the dev comparison).
    const frameOf = new Map(frames ? nodes.filter(n => n.frame).map(n => [n.node_id, n.frame]) : [])
    const story = new Map([...storyKeys(nodes)].map(([id, k]) => [id, frameOf.get(id)?.topic ? `topic:${frameOf.get(id).topic}` : k]))
    // A topic's questions, their answers in the topic's own order (less → more): what a shared draw needs.
    const ordered = new Map([...frameOf].filter(([, f]) => f.topic && f.sides).map(([id, f]) => { const os = map.get(id).options; return [id, os.map((_, i) => i).sort((a, b) => (f.sides[os[a].key] ?? 0) - (f.sides[os[b].key] ?? 0) || a - b)] }))
    const fx = absolute ? absoluteEffects(effects, industries, chains) : effects
    const acting = new Map(order.flatMap(n => n.options.map(o => [`${n.node_id}|${o.key}`, (frameOf.get(n.node_id)?.today === o.key ? [] : fx.get(`${n.node_id}|${o.key}`) ?? []).filter(e => !effectEnded(n, e, asOf))])))
    const marg = new Map(links.map(l => [l.link_id, marginal(nodes, l.from.node_id, l.from.option, map)]))
    const into = new Map()
    for (const l of links) if (l.live !== false) { if (!into.has(l.to.node_id)) into.set(l.to.node_id, []); into.get(l.to.node_id).push(l) }
    const names = new Map(industries.map(i => [i.code, i.name]))
    const levels = new Map(industries.map(i => [i.code, i.level]))
    // Only what a sample can draw: a dropped or split question's effects never fire, and an industry mapped only there
    // came out 0% / 0% with no path (prod, 2026-11-24: Rail and Cargo Ground, from a question dropped that run).
    // Each effect counts in ONE window (horizon.windowOf): two sums over the same samples.
    const inWindow = { near: new Map(), far: new Map() }
    for (const [k, fx] of acting) {
        const n = map.get(k.split('|')[0])
        for (const e of fx) { const w = windowOf(n, e, asOf); if (w) { if (!inWindow[w].has(k)) inWindow[w].set(k, []); inWindow[w].get(k).push(e) } }
    }
    const WINDOWS = Object.keys(inWindow)
    // OPEN: an industry some LIVE question acts on in that window. A call needs it (Roy, 2026-11-27: an answered question
    // is a path chosen; on it, a call is a forecast only while something is still undecided behind it).
    const open = { near: new Set(), far: new Set() }
    for (const w of WINDOWS) for (const [k, fx] of inWindow[w]) if (map.get(k.split('|')[0])?.status === 'live') for (const e of fx) open[w].add(e.code)
    const codes = [...new Set(WINDOWS.flatMap(w => [...inWindow[w].values()].flat().map(e => e.code)))]
    const tally = () => ({ win: new Map(codes.map(c => [c, 0])), lose: new Map(codes.map(c => [c, 0])), sumNet: new Map(codes.map(c => [c, 0])),
        heldWin: new Map(codes.map(c => [c, 0])), heldLose: new Map(codes.map(c => [c, 0])),   // over the OPEN questions alone
        bigWin: new Map(codes.map(c => [c, 0])), bigLose: new Map(codes.map(c => [c, 0])),     // a LARGE net move (TAIL_AT)
        contrib: new Map(codes.map(c => [c, new Map()])) })   // contrib: code → "node|option" → signed weight × count
    const sums = { near: tally(), far: tally() }
    const wins = (v) => v > 0 && v >= minMove - 1e-9
    const rand = rng(seed)
    // `beside` (a Set of node ids): nodes drawn BESIDE the network (the company questions, companyNet.scoreWithCompanies)
    // take their own random stream, so the network's draws are the same as without them — only a link moves them.
    const randBeside = rng(seed + 7919)
    const randTopic = rng(seed + 104729)   // the topics' own stream: a network without frames draws as it always did
    for (let s = 0; s < samples; s++) {
        const drawn = new Map()   // node_id → option
        const lean = new Map()    // topic → how far it leans in this sample
        for (const n of order) {
            if (n.given && drawn.get(n.given.node_id) !== n.given.option) continue
            const push = new Map(n.options.map(o => [o.key, 0]))
            for (const l of into.get(n.node_id) ?? []) {
                if (!push.has(l.to.option)) continue
                const src = drawn.has(l.from.node_id) ? (drawn.get(l.from.node_id) === l.from.option ? 1 : 0) : null
                if (src === null) continue
                push.set(l.to.option, push.get(l.to.option) + l.shift * (src - (marg.get(l.link_id) ?? 0)))
            }
            const w = n.options.map(o => Math.max(1e-9, o.p) * Math.exp(push.get(o.key)))
            const tot = w.reduce((a, b) => a + b, 0)
            const seq = ordered.get(n.node_id) ?? n.options.map((_, i) => i)
            let u
            if (ordered.has(n.node_id)) {
                const t = frameOf.get(n.node_id).topic
                if (!lean.has(t)) lean.set(t, normal(randTopic))
                u = normalCdf(TOPIC_PULL * lean.get(t) + Math.sqrt(1 - TOPIC_PULL ** 2) * normal(randTopic))
            } else u = (beside?.has(n.node_id) ? randBeside : rand)()
            let r = u * tot, pick = n.options[seq.at(-1)].key
            for (const i of seq) { r -= w[i]; if (r <= 0) { pick = n.options[i].key; break } }
            drawn.set(n.node_id, pick)
        }
        for (const w of WINDOWS) {
            const { win, lose, sumNet, contrib, heldWin, heldLose, bigWin, bigLose } = sums[w]
            const net = new Map(), held = new Map()
            // How many of a story's drawn effects (and its open ones') act on each industry: each counts 1/n of its weight.
            const many = new Map(), manyOpen = new Map()
            // Per LAYER too (absolute-odds.md §3): a branch's market and basket effects on one entity are two, not one averaged.
            const sk = (id, code, layer = '') => `${split ? story.get(id) : id}|${code}|${layer}`
            if (split) for (const [id, opt] of drawn) {
                const isOpen = map.get(id)?.status === 'live'
                for (const e of inWindow[w].get(`${id}|${opt}`) ?? []) {
                    many.set(sk(id, e.code, e.layer), (many.get(sk(id, e.code, e.layer)) ?? 0) + 1)
                    if (isOpen) manyOpen.set(sk(id, e.code, e.layer), (manyOpen.get(sk(id, e.code, e.layer)) ?? 0) + 1)
                }
            }
            for (const [id, opt] of drawn) {
                const isOpen = map.get(id)?.status === 'live'
                for (const e of inWindow[w].get(`${id}|${opt}`) ?? []) {
                    const full = (e.direction === 'up' ? 1 : -1) * BUCKET_WEIGHT[e.bucket]
                    const v = full / (split ? many.get(sk(id, e.code, e.layer)) : 1)
                    net.set(e.code, (net.get(e.code) ?? 0) + v)
                    if (isOpen) held.set(e.code, (held.get(e.code) ?? 0) + full / (split ? manyOpen.get(sk(id, e.code, e.layer)) : 1))
                    const c = contrib.get(e.code)
                    c.set(`${id}|${opt}`, (c.get(`${id}|${opt}`) ?? 0) + v)
                }
            }
            for (const [code, v] of net) {
                if (wins(v)) win.set(code, win.get(code) + 1)
                else if (wins(-v)) lose.set(code, lose.get(code) + 1)
                if (v >= TAIL_AT) bigWin.set(code, bigWin.get(code) + 1)
                else if (v <= -TAIL_AT) bigLose.set(code, bigLose.get(code) + 1)
                sumNet.set(code, sumNet.get(code) + v)
            }
            for (const [code, v] of held) { if (wins(v)) heldWin.set(code, heldWin.get(code) + 1); else if (wins(-v)) heldLose.set(code, heldLose.get(code) + 1) }
        }
    }
    const scoreIn = (w, code) => {
        const { win, lose, sumNet, contrib, heldWin, heldLose, bigWin, bigLose } = sums[w]
        const pw = win.get(code) / samples, pl = lose.get(code) / samples
        const mean = sumNet.get(code) / samples
        const moving = pw + pl
        const paths = [...contrib.get(code).entries()].map(([k, v]) => {
            const [node_id, option] = k.split('|')
            const n = map.get(node_id)
            return { node_id, option, question: n?.question ?? null, label: n?.options.find(o => o.key === option)?.label ?? option, weight: v / samples, resolve_by: n?.resolve_by ?? null }
        }).sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, 6)
        return { p_win: pw, p_lose: pl, bucket: Math.abs(mean) >= 2.5 ? 'large' : Math.abs(mean) >= 1 ? 'medium' : 'small',
            agreement: moving > 0 ? Math.max(pw, pl) / moving : null, expected: mean, paths, open: open[w].has(code),
            // The chances over what is still UNDECIDED (the open questions alone): a call must hold here too (callSide).
            held: { p_win: heldWin.get(code) / samples, p_lose: heldLose.get(code) / samples },
            // The chance of a LARGE move (TAIL_AT) either way: what the crisis and upside flags read.
            tail: { p_win: bigWin.get(code) / samples, p_lose: bigLose.get(code) / samples } }
    }
    const rows = codes.map(code => ({ level: levels.get(code) ?? 'sub_industry', code, name: names.get(code) ?? code, ...scoreIn('near', code), far: asOf ? scoreIn('far', code) : null }))
    if (!absolute) return rows.sort((a, b) => (b.p_win - b.p_lose) - (a.p_win - a.p_lose))
    // ABSOLUTE: each row carries the market's own chances in its window (`market`) — callSide reads its call against them;
    // the market's row is kept only when it was asked for.
    const mk = rows.find(r => r.code === ENTITY_MARKET)
    const vs = (x) => ({ p_win: x?.p_win ?? 0, p_lose: x?.p_lose ?? 0 })
    return rows.filter(r => r.code !== ENTITY_MARKET || levels.has(ENTITY_MARKET))
        .map(r => (isOutput(r) ? r : { ...r, market: vs(mk), ...(r.far ? { far: { ...r.far, market: vs(mk?.far) } } : {}) }))
        .sort((a, b) => (b.p_win - b.p_lose) - (a.p_win - a.p_lose))
}

/**
 * Each question's STORY → `Map(node id → key)`: the main network's named story (`tree`; `other` is none), else — a company
 * part's question, whose `tree` is its part, or one that named no story — the top of its follow-up chain. Pure.
 */
export function storyKeys(nodes) {
    const roots = storyRoots(nodes)
    return new Map(nodes.map(n => [n.node_id, !n.part && n.tree && n.tree !== 'other' ? `tree:${n.tree}` : `root:${roots.get(n.node_id)}`]))
}

/** A call is made at this chance of winning or losing (base §11.5). */
export const CALL_AT = 0.6
/** ...and only when that side leads the other by this much (Roy, 2026-12-09: "min 60 percent odds and the diff between
 *  win and lose is min 50", then 40 the same day). With no flat chance the two read as one bar (70 / 30); with a flat chance the gap is the
 *  tighter of the two (62 / 25 / 13 flat is not a call). */
export const CALL_GAP = 0.4

/** Does `x` call `side` ('p_win' | 'p_lose') at `at`: that chance reaches `at` and leads the other by CALL_GAP? Pure. */
const reaches = (x, side, at) => {
    const other = side === 'p_win' ? 'p_lose' : 'p_win'
    return x[side] >= at && x[side] - (x[other] ?? 0) >= CALL_GAP - 1e-9
}

/**
 * Is this score a CALL? Its chance of winning or losing reaches CALL_AT, leads the other side by CALL_GAP, AND something
 * still undecided acts on it (`open`: a live question; Roy 2026-11-27 — an answered event alone moves the score, it makes
 * no call). A score from before the mark counts as open. The same on ABSOLUTE odds — no comparison with the market (Roy,
 * 2026-12-09: "something is worth looking into if its odds say it's going up"; the S&P test is Prometheus's trade,
 * prometheus/pricing.houseSide). Pure.
 */
export function callSide(x, at = CALL_AT) {
    const side = !x ? null : reaches(x, 'p_win', at) ? 'p_win' : reaches(x, 'p_lose', at) ? 'p_lose' : null
    if (!side || x.open === false) return null
    // The tighter rule (Roy, 2026-11-27): the call must hold on the open questions ALONE (`held`) — an answered event
    // moves the score but cannot be what makes the call. A score from before the mark is taken as it is.
    if (x.held && !reaches(x.held, side, at)) return null
    return side === 'p_win' ? 'win' : 'lose'
}
export const isCall = (x, at = CALL_AT) => callSide(x, at) !== null


/**
 * The would-be entries (§11.4: no trades yet, the record only): an industry whose chance of winning (or losing) crossed
 * 30 / 50 / 70% since the previous run, upward. Pure.
 */
export const ENTRY_LEVELS = Object.freeze([0.3, 0.5, 0.7])
export function wouldBeEntries(prev, now, asOf) {
    const before = new Map((prev ?? []).map(r => [r.code, r]))
    const out = []
    for (const r of now) {
        const b = before.get(r.code)
        if (r.open === false) continue   // nothing undecided acts on it: no entry (as no call)
        for (const side of ['win', 'lose']) {
            const was = b ? b[`p_${side}`] : 0, is = r[`p_${side}`]
            for (const lv of ENTRY_LEVELS) if (was < lv && is >= lv) out.push({ code: r.code, name: r.name, side, level: lv, p: is, on: asOf })
        }
    }
    return out
}
