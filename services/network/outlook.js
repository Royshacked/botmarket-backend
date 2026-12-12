// THE OUTLOOK (docs/design/network-architecture.md §4): built by code from the records when it is read, never written by a model
// and never stored. An entity's outlook is its open questions with their latest odds, and the influences that reach it from
// other questions' answers, with the odds of those answers; an influence ended by a later mapping no longer reaches it.
//
// THE CIRCLE GUARD: a step that gives an entity's odds reads the outlook of its NEIGHBOURS (`neighboursOutlook`), never its
// own; no model reads its own numbers back as evidence.

import { neighboursOf } from './entities.js'

/** Each question's latest odds on or before the week → `Map(question → odds)`. Pure. */
export function latestOdds(odds, week) {
    const last = new Map()
    for (const o of odds) if (o.week <= week && (!last.has(o.question) || last.get(o.question).week < o.week)) last.set(o.question, o)
    return last
}

/**
 * One entity's outlook for the week → `{ entity, questions: [{ id, text, by, after, answers: [{ key, label, moves, size, p }] }],
 * reaching: [{ from: { question, answer, entity, text, label, p }, to, direction, size, starts, lasts, shift, why }] }`. `records`:
 * `{ questions, odds, influences }`, all of them; `p` is null for a question with no odds yet. Pure.
 */
export function outlookOf(code, week, { questions, odds, influences }) {
    const latest = latestOdds(odds, week), byId = new Map(questions.map(q => [q.id, q]))
    const pOf = (qid, key) => latest.get(qid)?.p?.[key] ?? null
    const open = questions.filter(q => q.entity === code && q.status === 'open' && q.asked_week <= week)
    const ownIds = new Set(open.map(q => q.id))
    const reaching = influences.filter(i => i.week <= week && !(i.ended && i.ended <= week) && (i.to.entity === code || ownIds.has(i.to.question)) && byId.get(i.from.question)?.status === 'open')
        .map(i => {
            const q = byId.get(i.from.question)
            return { from: { ...i.from, entity: q.entity, text: q.text, label: q.answers.find(a => a.key === i.from.answer)?.label ?? i.from.answer, p: pOf(q.id, i.from.answer) },
                to: i.to, direction: i.direction ?? null, size: i.size ?? null, starts: i.starts ?? null, lasts: i.lasts ?? null, shift: i.shift ?? null, why: i.why }
        })
    return {
        entity: code,
        questions: open.map(q => ({ id: q.id, text: q.text, by: q.by, after: q.after, answers: q.answers.map(a => ({ key: a.key, label: a.label, moves: a.moves, size: a.size, p: pOf(q.id, a.key) })) })),
        reaching,
    }
}

/**
 * The outlooks of an entity's neighbours, never its own (the circle guard) → `[outlook]`, the empty ones left out. What reaches a
 * neighbour from the entity's OWN questions is left out too: it is its own odds coming back. Pure.
 */
export function neighboursOutlook(entity, byCode, week, records) {
    return neighboursOf(entity, byCode).map(c => outlookOf(c, week, records))
        .map(o => ({ ...o, reaching: o.reaching.filter(r => r.from.entity !== entity.code) }))
        .filter(o => o.questions.length || o.reaching.length)
}

const pct = (p) => (p === null ? 'no odds yet' : `${Math.round(p * 100)}%`)

/** An outlook in plain lines for a prompt. `names`: Map(code → name). Pure. */
export function outlookLines(o, names = new Map()) {
    const name = (c) => names.get(c) ?? c
    return [`${name(o.entity)}:`,
        ...o.questions.flatMap(q => [`- by ${q.by}: ${q.text}`, ...q.answers.map(a => `    ${a.label}: ${pct(a.p)} (${a.moves === 'none' ? 'moves nothing' : `${a.moves}, ${a.size}`})`)]),
        ...o.reaching.map(r => `- from ${name(r.from.entity)}: if "${r.from.label}" (${pct(r.from.p)}), ${r.to.entity ? `${r.direction}, ${r.size}, from ${r.starts}, for ${r.lasts}` : `"${r.to.answer}" of another question ${r.shift > 0 ? 'more' : 'less'} likely`}: ${r.why}`)]
}
