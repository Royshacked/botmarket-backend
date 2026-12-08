import { test } from 'node:test'
import assert from 'node:assert/strict'

import { listCardRecipientsSince, _setDeps, CONVS, MSGS } from '../../api/chat/chat.service.js'

// The fan-out notifiers' dedupe read: who already had a card of a type since a time — and, for a notifier whose day is
// not the UTC day (Today's list, review 2026-12-08), only cards carrying that `payload.date`.

function fakeDb(msgs, convs) {
    const match = (doc, q) => Object.entries(q).every(([k, v]) => {
        const val = k.split('.').reduce((o, p) => o?.[p], doc)
        if (v && typeof v === 'object' && '$gte' in v) return val >= v.$gte
        if (v && typeof v === 'object' && '$in' in v) return v.$in.includes(val)
        return val === v
    })
    const coll = (rows) => ({ find: (q) => ({ toArray: async () => rows.filter(r => match(r, q)) }) })
    return { collection: (n) => (n === MSGS ? coll(msgs) : n === CONVS ? coll(convs) : null) }
}

test('listCardRecipientsSince: by type and time; with payloadDate, only that day\'s cards', async () => {
    const msgs = [
        { type: 'today_list', createdAt: 100, conversationId: 'c1', payload: { date: '2026-12-07' } },   // the evening before, ET
        { type: 'today_list', createdAt: 200, conversationId: 'c2', payload: { date: '2026-12-08' } },
        { type: 'market_brief', createdAt: 200, conversationId: 'c3', payload: null },
    ]
    const convs = [{ id: 'c1', participants: ['axl', 'u1'] }, { id: 'c2', participants: ['axl', 'u2'] }, { id: 'c3', participants: ['axl', 'u3'] }]
    const restore = _setDeps({ getDb: async () => fakeDb(msgs, convs) })
    try {
        assert.deepEqual([...await listCardRecipientsSince('today_list', 50)].sort(), ['u1', 'u2'])
        assert.deepEqual([...await listCardRecipientsSince('today_list', 50, { payloadDate: '2026-12-08' })], ['u2'])
        assert.deepEqual([...await listCardRecipientsSince('today_list', 150)], ['u2'])
    } finally { restore() }
})
