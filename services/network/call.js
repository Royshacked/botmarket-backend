// ONE MODEL CALL FOR EVERY STEP (docs/design/network-architecture.md §1: one mechanism, one place): a step's structured call
// on its model from the table (models.js), its usage booked to the house ledger, its cost counted. The state, the asking, the
// odds and the influences all call through here; each keeps its own prompt and reads its own answer.

import { callStructured } from '../llmStructured.js'
import { recordUsage, calcCost } from '../tokenUsage.service.js'
import { callOf } from './models.js'

const _io = {
    call: (args) => callStructured(args),
    record: (payer, model, usage) => recordUsage(payer, model, usage, 'situation', { monitor: true }),
    payer: async () => { const { houseLedgerUserId } = await import('../../api/user/user.model.js'); return houseLedgerUserId() },
}
export function _setIO(io) { Object.assign(_io, io) }

/** A provider's refusal of a strict schema (too many properties or enum values, or a shape it will not hold). */
export const SCHEMA_REFUSED = /\b400\b[^]*\b(?:schema|json_schema|response_format|enum)\b|\b(?:schema|response_format)\b[^]*\b(?:too (?:large|many|long)|exceed|limit|not supported|invalid)\b/i

/**
 * One call of a step → `{ data, stopReason, model, cost_usd }`. `system`: its prompt; `strict`: the schema is held strictly
 * (every field required). `call`: a step's own seam, for its tests. Throws what the call throws, with the cost so far on
 * the error (`cost_usd`).
 */
export async function stepCall(step, { system, user, schema, strict = false, call = _io.call }) {
    let cost = 0, payer = null
    try { payer = await _io.payer() } catch { /* unbooked */ }
    const how = callOf(step)
    const once = (held) => call({ ...how, strict: held, systemPrompt: system, user, schema,
        // A reply with no usage (an error body, an empty stream) costs nothing we can count, and must not crash the step.
        onUsage: (usage, m) => { if (!usage) return; cost += calcCost(m, usage); if (payer) _io.record(payer, m, usage).catch(() => {}) } })
    try {
        let r
        try { r = await once(strict) } catch (err) {
            // A provider that refuses a schema this big held strictly: once more, not held — each step's own check reads it.
            if (!strict || !SCHEMA_REFUSED.test(String(err?.message ?? ''))) throw err
            r = await once(false)
        }
        return { data: r?.data ?? null, stopReason: r?.stopReason ?? null, model: how.model, cost_usd: cost }
    } catch (err) {
        err.cost_usd = cost
        throw err
    }
}
