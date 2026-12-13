// THE HOUSE'S PLAN CHANGED UNDER A USER'S SETUP (docs/design/network-ui.md items 9 and 14; Roy, 2026-12-13). Only for a
// setup the user built from the house's plan (`house` on it — setup.fromHouse.js). When Proteus saves a new doc for the
// name (a redraw) or retires its setups (the trade turned HOLD / SELL, or the horizon ended), each such setup gets a card:
//
//   REDRAW, no position   the new plan shown — Confirm takes it (re-sized to the same risk), Dismiss keeps the user's
//   REDRAW, in position   the new targets and stop shown together — Confirm takes them all (the targets edited, the stop
//                         moved through Talos's manage path), Dismiss keeps them
//   RETIRED, no position  Confirm closes the setup, Dismiss keeps it
//   RETIRED, in position  Confirm goes out (exit now), Dismiss keeps going
//
// A plan the same as before makes no card. Either answer links the setup to the house's new doc, so the next change is
// read against it. The change waits on the setup (`house_change`) until answered; a newer change replaces it.
// The card goes through the one transport (notifyCard.postCard). Never throws into Proteus's run.

import { getDb } from '../providers/mongodb.provider.js'
import { ENTITIES } from './entity/entityCollection.js'
import { TERMINAL, isLivePosition } from './entity/vocabulary.js'
import { toUserSetups } from './setup.fromHouse.js'
import { sizePlan } from './mentorSummary.util.js'
import { postCard } from './notifyCard.js'
import { cardActions, botForKind } from '../api/chat/chat.service.js'
import { ownsEntity } from './entity/entityCrud.service.js'
import { logger } from './logger.service.js'

const LOG = '[houseChange]'

const _io = {
    coll: async () => (await getDb()).collection(ENTITIES),
    post: (card) => postCard(card, { tag: 'House plan changed', log: LOG }),
    commit: async (...a) => (await import('../api/setups/setupCommit.service.js')).setupCommit.commitSetup(...a),
    close: async (id, userId) => (await import('../api/setups/setupCommit.service.js')).setupCommit.closeSetup(id, userId),
    // A resting entry (`hit`) is pulled before a redraw (the in-place update keeps an order's levels), then re-armed.
    disarm: async (id, userId) => (await import('../api/setups/setups.service.js')).setupService.patchSetup(id, { status: 'waiting' }, userId),
    arm: async (id, userId) => (await import('../api/setups/setupCommit.service.js')).setupCommit.armSetup(id, userId),
    manage: async (id, userId, verb) => (await import('./talos.handoff.service.js')).talosHandoffService.manageSetup(id, userId, verb),
    now: () => new Date().toISOString(),
}
/** The card's sender: the setup kind's bot (chat.service botForKind). */
const SENDER = () => botForKind('setup')

/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

const legs = (s) => (s?.scenarios ?? []).map(x => [x.entry_legs?.[0]?.price ?? x.entry_legs?.[0]?.trigger ?? null, x.stop_legs?.[0]?.price ?? null, (x.target_legs ?? []).map(t => t.price)])
const firstOf = (s) => s?.scenarios?.[0] ?? null
const priceOf = (leg) => (Number.isFinite(leg?.price) ? leg.price : null)

/**
 * What the change is for one user setup → `{ kind: 'redraw' | 'retired', to, in_position, stop, targets }` or null (the same
 * plan). `after`: the house's new doc, or null (retired). The user setup's own horizon (`house.horizon`); a combined
 * plan's part by its group. Pure.
 */
export function changeOf(setup, after) {
    const in_position = isLivePosition(setup.status)
    const key = setup.group?.part ? 'combined' : setup.house?.horizon
    const r = after ? toUserSetups(after, key) : null
    const to = r?.ok ? (setup.group?.part ? r.setups.find(s => s.group?.part === setup.group.part) : r.setups[0]) ?? null : null
    if (!to) return { kind: 'retired', to: null, in_position, stop: null, targets: null }
    if (JSON.stringify(legs(to)) === JSON.stringify(legs(setup))) return null
    const s = firstOf(to)
    return { kind: 'redraw', to, in_position, stop: priceOf(s?.stop_legs?.[0]), targets: (s?.target_legs ?? []).map(priceOf).filter(x => x != null) }
}

/** The card's words. Pure. */
export function cardText(setup, ch) {
    const name = setup.asset
    if (ch.kind === 'retired') {
        return ch.in_position
            ? `The house no longer holds the plan behind your ${name} position. Confirm to go out now, or dismiss to keep going.`
            : `The house no longer holds the plan behind your ${name} setup. Confirm to close it, or dismiss to keep it.`
    }
    if (ch.in_position) return `The house moved the plan behind your ${name} position: stop ${ch.stop ?? '—'}, targets ${ch.targets?.join(' / ') || '—'}. Confirm to take them all, or dismiss to keep yours.`
    return `The house redrew the plan behind your ${name} setup. Confirm to take the new plan, or dismiss to keep yours.`
}

/**
 * Proteus saved a new doc for a name (`after`) or retired it (`after` null): each open user setup on the old doc (`before`)
 * gets its change and a card → `{ carded, same }`. Never throws (a failure is logged).
 */
export async function onHouseSetups({ before, after = null }) {
    const out = { carded: 0, same: 0 }
    if (!before?.id) return out
    try {
        const coll = await _io.coll()
        const mine = await coll.find({ kind: 'setup', 'house.setup_id': before.id, status: { $nin: TERMINAL } }).toArray()
        for (const s of mine) {
            const ch = changeOf(s, after)
            const link = after ? { 'house.setup_id': after.id, 'house.trade_id': after.trade_id ?? null, 'house.made_at': after.made_at ?? null } : {}
            if (!ch) { await coll.updateOne({ id: s.id }, { $set: link }); out.same++; continue }
            const change = { ...ch, from_setup_id: before.id, to_setup_id: after?.id ?? null, at: _io.now() }
            await coll.updateOne({ id: s.id }, { $set: { ...link, house_change: change } })
            await _io.post({ userId: String(s.userId), content: cardText(s, ch), type: 'house_change', botId: SENDER(),
                payload: { kind: ch.kind, in_position: ch.in_position, setupId: s.id, asset: s.asset, stop: ch.stop, targets: ch.targets },
                actions: cardActions(ch.kind === 'retired' ? (ch.in_position ? 'Go out' : 'Close it') : 'Confirm') })
            out.carded++
        }
        if (out.carded || out.same) logger.info(LOG, 'the house plan changed', { setup: before.id, ...out })
    } catch (err) {
        logger.warn(LOG, 'the change was not carded', { setup: before?.id, error: err.message })
    }
    return out
}

/**
 * The user's answer → `{ ok, done }` or `{ ok: false, reason }`. `confirm`: the change applied (see the header); `dismiss`:
 * their setup kept. `accounts` / `mainAccountId`: the venue, as the setup routes take it (a redraw re-generates the plan).
 */
export async function answerChange(id, userId, action, { accounts = [], mainAccountId = null, balance = null } = {}) {
    if (!['confirm', 'dismiss'].includes(action)) return { ok: false, reason: 'bad_action' }
    const coll = await _io.coll()
    const s = await coll.findOne({ id, kind: 'setup' })
    if (!s || !ownsEntity(s, userId)) return { ok: false, reason: 'not_found' }
    const ch = s.house_change
    if (!ch) return { ok: false, reason: 'no_change' }
    const clear = () => coll.updateOne({ id }, { $unset: { house_change: '' } })
    if (action === 'dismiss') { await clear(); return { ok: true, done: 'kept' } }
    if (ch.kind === 'retired') {
        const r = ch.in_position ? await _io.manage(id, userId, 'exit_now') : await _io.close(id, userId)
        if (r?.ok === false) return r
        await clear()
        return { ok: true, done: ch.in_position ? 'exited' : 'closed' }
    }
    // A redraw: the same risk as their setup's (its first plan's size over its own entry-to-stop).
    const cur = firstOf(s), entry = priceOf(cur?.entry_legs?.[0]), stop = priceOf(cur?.stop_legs?.[0]), qty = Number(cur?.quantity)
    const risk = Number.isFinite(entry) && Number.isFinite(stop) && qty > 0 ? Math.abs(entry - stop) * qty : null
    const sized = risk ? sizePlan(ch.to, { unit: 'risk_cash', value: risk }, { balance }).plan : ch.to
    // The setup's own accounts unless the user names others (the card has no account picker).
    const venue = Array.isArray(accounts) && accounts.length ? accounts : (s.accounts ?? [])
    if (!venue.length) return { ok: false, reason: 'no_venue' }
    const resting = s.status === 'hit'
    if (resting) { const d = await _io.disarm(id, userId); if (d?.ok === false) return { ok: false, reason: `the resting order was not pulled: ${d.reason}` } }
    const r = await _io.commit({ ...sized, group: s.group ?? null }, { userId, accounts: venue, mainAccountId: mainAccountId ?? s.mainAccountId ?? null, updateId: id })
    if (r?.ok === false) return r
    if (resting) { const a = await _io.arm(id, userId); if (a?.ok === false) return { ok: false, reason: `redrawn, not re-armed: ${a.reason}` } }
    // In a position the entry, stop and size stay as they are (the in-place update keeps them): the stop moves through Talos.
    if (ch.in_position && Number.isFinite(ch.stop) && ch.stop !== stop) {
        await coll.updateOne({ id }, { $set: { 'position_state.pending_action': { verdict: 'move_stop', proposal: { stop: ch.stop, why: 'the house moved its plan' }, at: _io.now() } } })
        const m = await _io.manage(id, userId, 'move_stop')
        if (m?.ok === false) return { ok: false, reason: `targets taken; the stop was not moved: ${m.reason}` }
    }
    await clear()
    return { ok: true, done: ch.in_position ? 'moved' : 'redrawn' }
}
