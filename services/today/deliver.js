// TODAY — THE DELIVERY (docs/design/today-list.md §8 4): the social-chat message, the notifications entry and the pulsing
// list button in the chat box header. Step 5 of the build — not built yet: the list is saved and served, nothing is sent.

import { logger } from '../logger.service.js'

const LOG = '[todayDeliver]'

/** Deliver the day's list to every user who has it on → `{ ok, sent }`. Never throws. */
export async function deliverToday(list) {
    logger.info(LOG, 'delivery not built yet (step 5): the list is saved, nothing sent', { date: list?.date, picks: list?.picks?.length ?? 0 })
    return { ok: true, sent: 0, pending: 'step 5' }
}
