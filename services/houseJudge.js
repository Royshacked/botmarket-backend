// THE HOUSE'S HEADLESS JUDGE — one call on the research model with one submit tool: he hands in, code checks, a refusal
// names the fix, the first accepted hand-in is kept. The MECHANISM only, shared (For today, Heating up · Cooling down):
// what is judged, the page, the check and what an accepted hand-in becomes are the caller's.

import { makeToolHandler } from './agentUtils.js'
import { logger } from './logger.service.js'

/**
 * → `{ value, submits, fatal, error }`: `value` what `accept` returned for the accepted hand-in (null with none), `fatal`
 * the guard that ended it, `error` a call that broke off (after an accepted hand-in it is only logged). Never throws.
 *
 * @param {object} a
 * @param {Function} a.stream     the model call (resolveStreamFn's, injected)
 * @param {string}   a.system     the system prompt
 * @param {object}   a.spec       the submit tool's spec
 * @param {string}   a.opening    the page
 * @param {Function} a.check      (draft) → `{ ok, value }` | `{ ok: false, reason }`
 * @param {Function} a.accept     async (checked value) → what to keep; its reply line is `a.saidOf(kept)`
 * @param {Function} [a.saidOf]   (kept) → the words he is told on acceptance
 * @param {number}   a.maxSubmits a runaway guard on refused hand-ins
 * @param {number}   a.maxRounds  the call's continuations
 * @param {Function} a.onUsage    (usage) → void
 * @param {string}   a.log        the log tag
 */
export async function runJudge({ stream, system, spec, opening, check, accept, saidOf = () => 'Saved.', maxSubmits, maxRounds, onUsage, log }) {
    const out = { value: null, submits: 0, fatal: null, error: null }
    const onSubmit = async (draft) => {
        if (out.value) return 'Already saved — your work is done.'
        if (++out.submits > maxSubmits) { out.fatal = 'too many refused hand-ins'; logger.error(log, 'the hand-in guard fired', { submits: out.submits }); return 'Stopped: too many refused hand-ins. End now.' }
        const c = check(draft)
        // What he sent, in short (2026-12-08: two empty hand-ins before a good one — the shape tells why).
        if (!c.ok) { logger.info(log, 'a hand-in refused', { n: out.submits, reason: c.reason, sent: JSON.stringify(draft ?? null).slice(0, 300) }); return `Refused: ${c.reason}` }
        out.value = await accept(c.value)
        return `${saidOf(out.value)} Your work is done.`
    }
    const handlers = { [spec.name]: makeToolHandler(spec.name, (d) => onSubmit(d), (e) => `Could not save: ${e.message}`, log) }
    try {
        await stream({ promptOrMessages: [{ role: 'user', content: opening }], systemPrompt: system, tools: [spec], toolHandlers: handlers, maxContinuations: maxRounds, onUsage })
    } catch (err) {
        logger.warn(log, 'the run broke off', { error: err.message, saved: Boolean(out.value) })
        if (!out.value) out.error = err.message
    }
    return out
}
