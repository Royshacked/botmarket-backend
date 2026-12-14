// THE WEEKLY STORIES (Roy, 2026-12-14: "each entity in the old network had a story including the macro and geopolitics"):
// after a whole run is scored, one short call per entity read that week writes its paragraph from what the network holds —
// its NOW, its near / far, its warnings (warnings.js), and the questions moving it most, its own and those above it (the US
// economy, the world, its sector). Saved on its State (`story`), shown on its page and read by Axl. A failure is a gap; the
// rest are written.

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { makePromptLoader } from '../agentUtils.js'
import { logger } from '../logger.service.js'
import { stepCall } from './call.js'
import { read, save } from './store.js'
import { KINDS } from './kinds.js'
import { latestOdds } from './outlook.js'
import { latestWarnings } from './warnings.js'

const LOG = '[network.stories]'
const __dirname = dirname(fileURLToPath(import.meta.url))
const _prompt = makePromptLoader(join(__dirname, '../../prompts/network_story.md'), LOG)
const _macroPrompt = makePromptLoader(join(__dirname, '../../prompts/network_story_macro.md'), LOG)

/** The questions shown as moving it, the NOW items shown, and calls at once. */
export const MOVERS = 8, NOW_ITEMS = 6, CONCURRENCY = 6
const pct = (p) => (p == null ? '?' : `${Math.round(p * 100)}%`)
const clean = (s, n = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const _io = { read: (...a) => read(...a), save: (...a) => save(...a), call: (...a) => stepCall(...a), system: () => _prompt(), macroSystem: () => _macroPrompt() }
export function _setIO(io) { Object.assign(_io, io) }

const windowLine = (name, w) => (w ? `${name} (${w.from} to ${w.to}): rise ${pct(w.win?.[0])}, fall ${pct(w.lose?.[0])}; ${w.call ? `called ${w.call.side} ${w.call.size}` : 'no call'}` : `${name}: not clear (nothing acts then)`)

/**
 * One entity's message → text. `state` its State this week (scored); `states` all its States (for the warnings);
 * `questions` Map(id → question); `names` Map(code → name); `odds` Map(id → its latest odds). Pure.
 */
export function storyPrompt(entity, state, { states = [state], questions, names, odds }) {
    const s = state.scored ?? {}, warnings = latestWarnings(states)
    const movers = (s.events ?? []).slice(0, MOVERS).map(x => {
        const q = questions.get(x.event)
        if (!q) return null
        const p = odds.get(q.id)?.p ?? {}
        const answers = (q.answers ?? []).filter(a => a.moves !== 'none').map(a => `${clean(a.label, 80)} ${pct(p[a.key])}`).join(' / ')
        return `- ${clean(q.text, 220)} — ${x.v >= 0 ? 'helps' : 'hurts'}${q.entity === entity.code ? '' : ` (asked at ${names.get(q.entity) ?? q.entity})`}; decided ${q.date === 'set' ? 'on' : 'about'} ${q.by}${answers ? `; ${answers}` : ''}`
    }).filter(Boolean)
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK: ${state.week}.`, '',
        'ITS NOW:', ...((state.now?.happening ?? []).slice(0, NOW_ITEMS).map(i => `- ${clean(i.text, 300)} (${i.as_of})`)), ...((state.now?.decides ?? []).slice(0, 3).map(d => `- decides it: ${clean(typeof d === 'string' ? d : d.text, 200)}`)), '',
        'ITS FORECAST:', windowLine('Near', s.near), windowLine('Far', s.far), '',
        'WARNINGS:', ...(warnings.length ? warnings.map(w => `- ${w.kind === 'crisis' ? 'a large FALL' : 'a large RISE'} ${w.window}: ${pct(w.p)}${w.rise != null && w.rise > 0 ? `, up from ${pct(w.was)} last week` : ''}; carried by: ${w.carried_by.map(id => clean(questions.get(id)?.text, 120)).filter(Boolean).join(' | ') || 'its questions'}`) : ['(none)']), '',
        'WHAT MOVES IT MOST:', ...(movers.length ? movers : ['(nothing yet)']), '', 'Write its story.'].join('\n')
}

/** The pull of one answer's effect: its chance × its size, signed. */
const SIZE = { small: 1, medium: 2, large: 3 }

/**
 * THE ECONOMY'S AND THE WORLD'S STORY (Roy, 2026-12-14: "in the old network we had the economy story. I want it."): they
 * have no forecast of their own, so their message is their NOW, their own open questions with odds by the day decided, and
 * what they push on each sector — every live influence of their questions' answers on a sector, its chance × size, added
 * up — with the sectors' warnings. `influences` the live ones; `sectors` [{ code, name, states }]. Pure.
 */
export function macroPrompt(entity, state, { questions, odds, influences, sectors }) {
    const own = [...questions.values()].filter(q => q.entity === entity.code && q.status === 'open').sort((a, b) => String(a.by).localeCompare(String(b.by)))
    const ownIds = new Set(own.map(q => q.id)), sectorName = new Map(sectors.map(x => [x.code, x.name])), push = new Map()
    for (const i of influences) {
        if (!ownIds.has(i.from?.question) || !sectorName.has(i.to?.entity)) continue
        const p = odds.get(i.from.question)?.p?.[i.from.answer] ?? 0
        push.set(i.to.entity, (push.get(i.to.entity) ?? 0) + p * (SIZE[i.size] ?? 0) * (i.direction === 'down' ? -1 : 1))
    }
    const pushes = [...push].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    const warnings = sectors.flatMap(x => latestWarnings(x.states).map(w => `- ${x.name}: a large ${w.kind === 'crisis' ? 'FALL' : 'RISE'} ${w.window === 'near' ? 'near term' : 'long term'}, ${pct(w.p)}`))
    return [`${KINDS[entity.kind].word.toUpperCase()}: ${entity.name}. THE WEEK: ${state.week}.`, '',
        'ITS NOW:', ...((state.now?.happening ?? []).slice(0, NOW_ITEMS + 2).map(i => `- ${clean(i.text, 300)} (${i.as_of})`)), '',
        'ITS OPEN QUESTIONS, BY THE DAY DECIDED:', ...(own.length ? own.slice(0, 12).map(q => {
            const p = odds.get(q.id)?.p ?? {}
            return `- ${q.by}: ${clean(q.text, 200)} — ${(q.answers ?? []).map(a => `${clean(a.label, 70)} ${pct(p[a.key])}${a.moves !== 'none' ? '' : ' (as today)'}`).join(' / ')}`
        }) : ['(none)']), '',
        'WHAT IT PUSHES ON EACH SECTOR THIS WEEK (chance × size, added up; + helps, − weighs on):',
        ...(pushes.length ? pushes.map(([c, v]) => `- ${sectorName.get(c)}: ${v >= 0 ? 'helps' : 'weighs on'} (${v >= 0 ? '+' : ''}${v.toFixed(1)})`) : ['(nothing mapped yet)']), '',
        'SECTORS WITH A WARNING:', ...(warnings.length ? warnings : ['(none)']), '', 'Write its story.'].join('\n')
}

/**
 * The stories of the week: every entity with a value of its own whose State that week is scored (or those `codes`) →
 * `{ written, failed: [{ code, reason }], cost_usd }`. `apply: false` writes nothing (the calls still run and pay).
 */
export async function storyWeek(week, { codes = null, apply = true } = {}) {
    const [entities, states, questions, oddsAll] = await Promise.all([_io.read('entity', { active_until: null }), _io.read('state', {}), _io.read('question', {}), _io.read('odds', {})])
    const names = new Map(entities.map(e => [e.code, e.name])), byQ = new Map(questions.map(q => [q.id, q])), odds = latestOdds(oddsAll, week)
    const byEntity = Map.groupBy(states.filter(s => s.week <= week), s => s.entity)
    // Every entity with a value of its own whose week is scored, and the economy and the world (no value of their own) whose
    // week is read.
    const want = entities.filter(e => (KINDS[e.kind].calls || KINDS[e.kind].sends) && KINDS[e.kind].hasState && (!codes || codes.includes(e.code)))
        .map(e => ({ e, state: byEntity.get(e.code)?.find(s => s.week === week) })).filter(x => (KINDS[x.e.kind].calls ? x.state?.scored : x.state))
    const live = want.some(x => !KINDS[x.e.kind].calls) ? (await _io.read('influence', {})).filter(i => !i.ended && i.week <= week) : []
    const sectors = entities.filter(e => e.kind === 'sector').map(e => ({ code: e.code, name: e.name, states: byEntity.get(e.code) ?? [] }))
    const ask = (x) => (KINDS[x.e.kind].calls
        ? { system: _io.system(), user: storyPrompt(x.e, x.state, { states: byEntity.get(x.e.code), questions: byQ, names, odds }) }
        : { system: _io.macroSystem(), user: macroPrompt(x.e, x.state, { questions: byQ, odds, influences: live, sectors }) })
    const out = { written: 0, failed: [], cost_usd: 0 }, queue = [...want]
    const worker = async () => {
        for (let x = queue.shift(); x; x = queue.shift()) {
            try {
                // An empty reply (Luna sometimes answers blank) is asked once more.
                let r, text = ''
                for (let turn = 0; turn < 2 && !text; turn++) {
                    r = await _io.call('story', { ...ask(x),
                        schema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } } })
                    out.cost_usd += r.cost_usd
                    text = clean(r.data?.text, 1500)
                }
                if (!text) { out.failed.push({ code: x.e.code, reason: 'no story came back' }); continue }
                if (apply) await _io.save('state', [{ ...x.state, story: { text, week, model: r.model } }], { why: 'its weekly story', model: r.model })
                out.written++
            } catch (err) { out.cost_usd += err.cost_usd ?? 0; out.failed.push({ code: x.e.code, reason: err.message }) }
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    logger.info(LOG, 'the stories written', { written: out.written, failed: out.failed.length, cost_usd: out.cost_usd.toFixed(2) })
    return out
}
