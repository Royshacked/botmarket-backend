import { test } from 'node:test'
import assert from 'node:assert/strict'

import { deliverTick, cardText, CARD_TYPE } from '../../services/today/deliver.js'

// Today's delivery (docs/design/today-list.md §8 4): one card a user a day, in Axl's thread (the push goes with it).

const LIST = { date: '2026-12-08', picks: [{ symbol: 'COHR' }, { symbol: 'ORC' }, { symbol: 'SPGI' }] }
function deps(o = {}) {
    const posted = []
    return { posted, d: {
        list: async () => LIST, userIds: async () => ['u1', 'u2', 'u3'], recipients: async () => new Set(['u2']),
        post: async (card) => { posted.push(card); return card.userId === 'u3' ? null : { id: 'm' } },
        now: () => Date.parse('2026-12-08T10:30:00Z'), ...o,
    } }
}

test('the card: one line naming the companies', () => {
    assert.equal(cardText(LIST), '3 companies for today: COHR, ORC, SPGI')
    assert.equal(cardText({ picks: [{ symbol: 'DX' }] }), '1 company for today: DX')
})

test('each user not yet sent gets one card from Axl, with the list to open; a failed post is retried next tick', async () => {
    const x = deps()
    const r = await deliverTick(x.d)
    assert.equal(r.sent, 1, 'u3 failed: not counted')
    assert.deepEqual(x.posted.map(c => c.userId), ['u1', 'u3'], 'u2 had it already')
    assert.deepEqual([x.posted[0].type, x.posted[0].botId, x.posted[0].content], [CARD_TYPE, 'axl', '3 companies for today: COHR, ORC, SPGI'])
    assert.deepEqual(x.posted[0].payload, { date: '2026-12-08', symbols: ['COHR', 'ORC', 'SPGI'] })
    assert.equal(x.posted[0].actions.primary.label, 'Open the list')
})

test('nothing sent: no list for today yet (yesterday\'s), an empty day, everyone sent, a failing read', async () => {
    assert.match((await deliverTick(deps({ list: async () => ({ ...LIST, date: '2026-12-07' }) }).d)).skipped, /no list today/)
    assert.match((await deliverTick(deps({ list: async () => ({ ...LIST, picks: [] }) }).d)).skipped, /nothing for today/)
    assert.match((await deliverTick(deps({ recipients: async () => new Set(['u1', 'u2', 'u3']) }).d)).skipped, /all sent/)
    assert.equal((await deliverTick(deps({ list: async () => { throw new Error('db down') } }).d)).error, 'db down')
})

// Review 2026-12-08: from UTC midnight, a card sent the evening before (ET) counted as the next morning's.
test('"had it?" is THIS list\'s date on the card, not a clock window', async () => {
    let asked = null
    await deliverTick(deps({ recipients: async (type, since, opts) => { asked = { type, since, opts }; return new Set() } }).d)
    assert.equal(asked.type, CARD_TYPE)
    assert.deepEqual(asked.opts, { payloadDate: '2026-12-08' })
    assert.ok(asked.since < Date.parse('2026-12-08T00:00:00Z'), 'the window only bounds the scan, back past the ET evening before')
})
