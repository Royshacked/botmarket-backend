// A COMPANY'S STORY AS THE NETWORK TELLS IT (Roy, 2026-12-03: "When I click qubt row in forecast view — I see the
// forecast win and lose rates — but no story … what can develop for the good and what can develop for the bad";
// docs/design/forecast-view.md §2b). Two pieces, both from what the company layer already holds:
//
//   companyPaths(symbol, { parts, cnodes, headNodes, asOf })   PURE — every live question that moves the company: the
//       parts' own questions (their answers' effects on `C_<symbol>`) and the main branches mapped onto it
//       (`part.network`), each answer as a line — its chance (reached through the branch it hangs under), how much and
//       when it moves the company, why, what to watch, when it is decided — split into what could LIFT it and what
//       could SINK it (the likeliest and largest first), with the open questions whole and the parts' reading of the
//       company (its exposure, what opened the part).
//   writeStories(part, nodes, head, asOf)   ONE Sonnet call a part (prompts/situation_company_story.md): a short story
//       for each picked company from its companyPaths — no new facts. Written in the company tick (runParts) every week
//       and at a user's company build; stored on the part (`stories: { SYMBOL: { text, on } }`), read for free.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { callStructured } from '../llmStructured.js'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { modelFor } from './testModel.js'
import { windowOf } from './horizon.js'
import { marginal } from './propagate.js'

const LOG = '[situation.companyStory]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/situation_company_story.md'), LOG)

export const STORY_MODEL = 'claude-sonnet-5-5', STORY_EFFORT = 'low'
/** The lines shown on each side, at most. */
export const SIDE_SHOWN = 8
const SIZE = Object.freeze({ small: 1, medium: 2, large: 3 })
const clean = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const r3 = (x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : null)

const _deps = { call: (args) => callStructured(args), system: () => _prompt() }
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * One company's paths → `{ symbol, about: [{ part, exposure, opened }], up: [line], down: [line], questions: [{ node_id,
 * question, decided_by, options: [{ label, p }], source }] }`. A line: `{ node_id, question, answer, p, size, window,
 * why, watch, decided_by, under, source: 'company' | 'network' }` — `p` the chance the answer happens (through any branch
 * above it), `under` the branch it hangs under in words. `parts`: the running parts that picked the company; `cnodes`
 * their questions; `headNodes` the main network's. Pure.
 */
export function companyPaths(symbol, { parts = [], cnodes = [], headNodes = [], asOf = null } = {}) {
    const sym = String(symbol ?? '').toUpperCase(), code = `C_${sym}`
    const mine = parts.filter(p => (p.picked ?? []).some(c => c.symbol === sym))
    const keys = new Set(mine.map(p => p.key))
    const all = [...headNodes, ...cnodes]
    const L = pathLines(all, asOf)
    for (const n of cnodes) {
        if (n.status !== 'live' || !keys.has(n.part)) continue
        for (const o of n.options) L.add(n, o, (o.effects ?? []).find(e => String(e.code) === code), 'company')
    }
    // The main branches mapped onto the company (mapPart's `network`), live ones only.
    for (const p of mine) for (const b of p.network ?? []) {
        const n = L.byId.get(b.node_id), o = n?.options.find(x => x.key === b.option)
        if (n?.status === 'live' && o) L.add(n, o, (b.effects ?? []).find(e => String(e.code) === code), 'network')
    }
    // A company's own part first: what the reading said about it there.
    const about = [...mine].sort((a, b) => Number(b.key === `co:${sym}`) - Number(a.key === `co:${sym}`))
        .map(p => ({ part: p.key, name: p.name ?? null, exposure: clean(p.picked.find(c => c.symbol === sym)?.exposure, 400) || null, opened: p.why ? clean(p.why, 400) : null }))
    return { symbol: sym, about, up: L.side('up'), down: L.side('down'), questions: L.questions() }
}

/**
 * A GROUP's paths (an industry, a theme, a sector as a whole — Roy 2026-12-08: "the same as with companies"): every live
 * question of the main network whose answer moves its code, as companyPaths' lines → `{ code, up, down, questions }`. Pure.
 */
export function groupPaths(code, { headNodes = [], asOf = null } = {}) {
    const c = String(code ?? ''), L = pathLines(headNodes, asOf)
    for (const n of headNodes) {
        if (n.status !== 'live') continue
        for (const o of n.options) if (!o.dormant) L.add(n, o, (o.effects ?? []).find(e => String(e.code) === c), 'network')
    }
    return { code: c, up: L.side('up'), down: L.side('down'), questions: L.questions() }
}

/**
 * THE LINES OF A STORY (one mechanism, companies and groups): `add(node, option, effect, source)` an answer that moves the
 * subject, `side('up' | 'down')` the lines on that side (the likeliest and largest first, SIDE_SHOWN at most),
 * `questions()` the questions asked. `all` every node a branch may hang under. Pure.
 */
function pathLines(all, asOf) {
    const byId = new Map(all.map(n => [n.node_id, n]))
    const underText = (n) => {
        const parent = n?.given ? byId.get(n.given.node_id) : null
        return parent ? `if "${clean(parent.question, 200)}" → ${parent.options.find(o => o.key === n.given.option)?.label ?? n.given.option}` : null
    }
    const lines = [], seen = new Set(), asked = new Map()
    const add = (n, o, e, source) => {
        const k = `${n.node_id}|${o.key}`
        if (seen.has(k) || !e || (e.direction !== 'up' && e.direction !== 'down')) return
        seen.add(k)
        lines.push({ node_id: n.node_id, question: clean(n.question, 300), answer: o.label, p: r3(marginal(all, n.node_id, o.key, byId)), size: e.bucket ?? 'small',
            window: windowOf(n, e, asOf) ?? 'later', why: e.why ? clean(e.why, 300) : null, watch: o.signpost ? clean(o.signpost, 240) : null,
            decided_by: n.resolve_by ?? null, under: underText(n), source, direction: e.direction })
        if (!asked.has(n.node_id)) asked.set(n.node_id, { node_id: n.node_id, question: clean(n.question, 300), decided_by: n.resolve_by ?? null, source,
            options: n.options.filter(x => !x.dormant).map(x => ({ label: x.label, p: r3(marginal(all, n.node_id, x.key, byId)) })) })
    }
    const rank = (l) => (l.p ?? 0) * (SIZE[l.size] ?? 1)
    const side = (d) => lines.filter(l => l.direction === d).sort((a, b) => rank(b) - rank(a)).slice(0, SIDE_SHOWN).map(({ direction, ...l }) => l)
    return { byId, add, side, questions: () => [...asked.values()] }
}

/** The story call's user turn for one part: each picked company's paths in plain lines. Pure. */
export function storyPrompt(part, stories, asOf) {
    const pct = (p) => (p == null ? 'n/a' : `${Math.round(p * 100)}%`)
    const line = (l) => `  - ${l.under ? `(${l.under}) ` : ''}"${l.question}" → ${l.answer} (${pct(l.p)}; ${l.size}, ${l.window === 'near' ? 'within 6 months' : l.window === 'far' ? '6–24 months out' : 'later'}; decided by ${l.decided_by ?? 'n/a'}): ${l.why ?? 'no reason given'}`
    return [`AS-OF DATE: ${asOf}. THE PART: ${part.key}${part.name ? ` (${part.name})` : ''}.`, part.why ? clean(part.why, 800) : null, '',
        ...stories.flatMap(s => [`COMPANY ${s.symbol}${s.about[0]?.exposure ? ` — exposure: ${s.about[0].exposure}` : ''}`,
            '  WHAT COULD LIFT IT:', ...(s.up.length ? s.up.map(line) : ['  - (nothing the network asks)']),
            '  WHAT COULD SINK IT:', ...(s.down.length ? s.down.map(line) : ['  - (nothing the network asks)']), '']),
        'Write the story of each company.'].filter(x => x !== null).join('\n')
}

export function storySchema() {
    return { type: 'object', additionalProperties: false, required: ['stories'], properties: {
        stories: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['symbol', 'text'], properties: { symbol: { type: 'string' }, text: { type: 'string' } } } } } }
}

/**
 * The stories of one part's picked companies → `{ ok, stories: { SYMBOL: { text, on } } }` (one call; a company
 * with no path is left out; nothing → no call). `nodes` the part's questions; `head` the main network (its nodes).
 * `onUsage(usage, model)` books the call. Never throws.
 */
export async function writeStories(part, nodes, head, asOf, { onUsage = () => {} } = {}) {
    try {
        const stories = (part.picked ?? []).map(c => companyPaths(c.symbol, { parts: [part], cnodes: nodes, headNodes: head?.nodes ?? [], asOf }))
            .filter(s => s.up.length || s.down.length)
        if (!stories.length) return { ok: true, stories: {} }
        const res = await _deps.call({ model: modelFor(STORY_MODEL), effort: STORY_EFFORT, systemPrompt: _deps.system(), user: storyPrompt(part, stories, asOf), schema: storySchema(), onUsage })
        const asked = new Set(stories.map(s => s.symbol))
        const out = {}
        for (const s of res?.data?.stories ?? []) {
            const sym = clean(s.symbol, 12).toUpperCase().replace(/^C_/, ''), text = clean(s.text, 1500)
            if (asked.has(sym) && text) out[sym] = { text, on: asOf }
        }
        return { ok: Object.keys(out).length > 0, stories: out, ...(Object.keys(out).length ? {} : { reason: 'the story call gave no story' }) }
    } catch (err) {
        logger.warn(LOG, `${part.key}: the stories were not written`, { error: err.message })
        return { ok: false, stories: {}, reason: err.message }
    }
}
