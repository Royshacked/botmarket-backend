// THE JOINED STATE (docs/design/situation-network-trees.md §3, step 2): the macro description, every sector's own, and the
// answered questions still at work, as ONE text. The stories are written, grown and given odds from it. Pure, no I/O.

import { sectorByCode } from './sectors.js'
import { effectEnded, windowOf } from './horizon.js'
import { themeLines } from '../house/themes.js'

/** The macro sections, then a sector's own (its backdrop is the macro state again, so it is left out). */
export const JOIN_MACRO = Object.freeze(['regime', 'policy', 'money', 'stories', 'prices', 'calendar'])
export const JOIN_SECTOR = Object.freeze(['news', 'policy', 'calendar', 'prices'])

const line = (i) => `- ${i.as_of} [${i.tag}] ${i.text}`
const block = (title, items) => (items?.length ? [`${title.toUpperCase()}:`, ...items.map(line)] : [])

/** One sector's part of the joined state; a sector that could not be read says so. Pure. */
export function sectorText(code, state) {
    const name = `SECTOR ${code} ${sectorByCode(code)?.name ?? ''}`.trim()
    if (!state) return `${name}\n(not read: say nothing of its news)`
    const body = JOIN_SECTOR.flatMap(s => block(s, state.sections[s]))
    return [name, ...(body.length ? body : ['- (nothing to report)'])].join('\n')
}

/** The answered questions still at work (build.carryAnswered): what happened and the industries it still moves. Pure. */
export function answeredLines(answered, asOf, names = new Map()) {
    return answered.map((n, i) => {
        const o = n.options.find(x => x.key === n.resolved?.option)
        const fx = (o?.effects ?? []).filter(e => !effectEnded(n, e, asOf) && windowOf(n, e, asOf))
        return `A${i + 1}. ${n.question} → ${o?.label ?? n.resolved?.option} (${n.resolved?.on}); still moves ${fx.map(e => `${names.get(e.code) ?? e.code} ${e.direction}`).join(', ') || 'nothing'}`
    })
}

/**
 * `state` the macro state, `sectorStates` the read sectors', `codes` every sector that should be there, `answered` the
 * answered questions still at work → the joined text. Pure.
 */
export function joinText({ state, sectorStates = [], codes = [], answered = [], names = new Map(), themes = [] }) {
    const by = new Map(sectorStates.map(s => [s.sector, s]))
    const all = [...new Set([...codes, ...by.keys()])].sort()
    return [
        `AS-OF DATE: ${state.as_of}. Nothing after it exists.`, '',
        'THE BIG PICTURE', ...JOIN_MACRO.flatMap(s => block(s, state.sections[s])), '',
        ...all.flatMap(c => [sectorText(c, by.get(c)), '']),
        // The live THEMES (themes.js, layers §8.4): what each is, its members and latest evidence.
        ...(themes.length ? [...themeLines(themes), ''] : []),
        'ALREADY ANSWERED, STILL AT WORK (never ask these again; a story may START from one):',
        ...(answered.length ? answeredLines(answered, state.as_of, names) : ['(none)']),
    ].join('\n')
}
