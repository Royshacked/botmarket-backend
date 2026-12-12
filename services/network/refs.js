// How a model's answer names the lists it was shown (docs/design/network-architecture.md §1: one mechanism, one place): a
// reference (Q1, T3, …) is read from the start of what it wrote ("Q1. By 2027…" is Q1), and an answer by its key or its
// exact label. The odds and the influence steps read through here.

/** `text`'s reference → `{ list: 'Q', n: 1 }` (n from 1), or null. `lists`: the letters allowed. Pure. */
export function refOf(text, lists = 'QT') {
    const m = String(text ?? '').trim().match(/^([A-Z])\s*(\d{1,3})\b/)
    return m && lists.includes(m[1]) ? { list: m[1], n: Number(m[2]) } : null
}

/** The answer of `q` named by `text`, by its key or its exact label → the answer, or null. Pure. */
export function answerOf(q, text) {
    const t = String(text ?? '').trim().toLowerCase()
    return q?.answers.find(a => a.key.toLowerCase() === t) ?? q?.answers.find(a => a.label.trim().toLowerCase() === t) ?? null
}
