// TODAY — THE DELIVERY (docs/design/today-list.md §8 4, Roy 2026-12-08): once the day's list is out, every user who has
// not switched it off gets ONE card in the social chat (Axl's thread) — which also sends the push alert (postBotCard) —
// and the list's button pulses in the chat box header until it is opened (the client's). Runs on EVERY instance: the
// list is made on dev and read by prod (the network's database rule), but each instance's users are its own.
// Dedupe like the market brief's: "had today's?" is the card itself, so a restart mid-fan-out resumes, never doubles.

import { logger } from '../logger.service.js'
import { postCard } from '../notifyCard.js'
import { cardActions, listCardRecipientsSince } from '../../api/chat/chat.service.js'
import { listUserIdsWithout } from '../../api/user/user.model.js'
import { latestList } from './store.js'

const LOG = '[todayDeliver]'
export const CARD_TYPE = 'today_list'
/** The user preference that switches it off (`false`); missing is on. */
export const PREF = 'todayList'

const etDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

/** The card's line: "3 companies for today: COHR, ORC, SPGI". Pure. */
export function cardText(list) {
    const syms = (list?.picks ?? []).map(p => p.symbol)
    return `${syms.length} ${syms.length === 1 ? 'company' : 'companies'} for today: ${syms.join(', ')}`
}

const _deps = {
    list: () => latestList(),
    userIds: () => listUserIdsWithout(PREF),
    recipients: (type, since, opts) => listCardRecipientsSince(type, since, opts),
    post: (card, ctx) => postCard(card, ctx),
    now: () => Date.now(),
}

/** One tick → `{ sent, skipped? }`. Never throws: a user whose card fails is tried on the next tick. */
export async function deliverTick(deps = _deps) {
    try {
        const now = deps.now()
        const list = await deps.list()
        if (!list || list.date !== etDay(now)) return { sent: 0, skipped: 'no list today yet' }
        if (!list.picks?.length) return { sent: 0, skipped: 'nothing for today' }
        // "Had THIS list?" — its date on the card, not a clock window (review 2026-12-08: from UTC midnight, a card sent
        // the evening before, ET, counted as the next morning's). The window only bounds the scan.
        const since = Date.parse(`${list.date}T00:00:00Z`) - 86_400_000
        const [ids, already] = await Promise.all([deps.userIds(), deps.recipients(CARD_TYPE, since, { payloadDate: list.date })])
        const pending = ids.filter(id => !already.has(id))
        if (!pending.length) return { sent: 0, skipped: 'all sent' }
        let sent = 0
        for (const userId of pending) {
            const msg = await deps.post({ userId, botId: 'axl', type: CARD_TYPE, content: cardText(list), payload: { date: list.date, symbols: list.picks.map(p => p.symbol) },
                actions: cardActions('Open the list', { resolvesOn: 'open' }) }, { tag: 'Today list', log: LOG })
            if (msg) sent++
        }
        logger.info(LOG, 'the day\'s list sent', { date: list.date, sent, pending: pending.length })
        return { sent }
    } catch (err) {
        logger.warn(LOG, 'the tick failed', err.message)
        return { sent: 0, error: err.message }
    }
}
