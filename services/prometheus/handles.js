// SHORT NAMES FOR THE NETWORK'S QUESTIONS, one run's (prometheus-company-layer.md §2; Roy, 2026-12-04: "fix but not
// plaster"). The network names a question by a 40-character id; a model copying it by hand garbles it (PWR's run of
// 2026-12-04 handed in `…b39223b1933f3`, one character too many), and every refusal that quoted the id handed it back
// to copy again. So he never sees one: every question he reads — in his state, a neighbour's, find_question — is
// named N1, N2, … in the order he first meets it; his hand-in and his `under` are translated back by code, and a
// refusal is said in his names. His own new questions keep their pq ids (questions.questionBook). Pure.

const HANDLE = /^N\d+$/i
const PQ = /^pq\d+$/i

/** A run's handle map → `{ of(id) → 'N3', id('N3') → node id | null, speak(text) → the text in handles }`. */
export function makeHandles() {
    const toHandle = new Map(), toId = new Map()
    return {
        /** The handle of a network question (given one the first time it is shown). A pq id or an empty one stays. */
        of(id) {
            const s = String(id ?? '').trim()
            if (!s || PQ.test(s) || HANDLE.test(s)) return s
            let h = toHandle.get(s)
            if (!h) { h = `N${toHandle.size + 1}`; toHandle.set(s, h); toId.set(h, s) }
            return h
        },
        /** The network id behind a handle he wrote ('n3', ' N3 ' too), else null. */
        id(h) {
            return toId.get(String(h ?? '').trim().toUpperCase()) ?? null
        },
        /** A text (a refusal) with every network id it carries said as its handle. */
        speak(text) {
            let out = String(text ?? '')
            for (const [id, h] of toHandle) out = out.split(id).join(h)
            return out
        },
        get size() { return toHandle.size },
    }
}
