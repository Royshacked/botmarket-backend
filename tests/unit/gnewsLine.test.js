// GNews limits per second: one request at a time, its retries included, and a pause after its END (gnews.provider.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchGNews, _setSpacing } from '../../providers/gnews.provider.js'

test('fetchGNews: callers at once go one by one, spaced from the end; one failing does not block the next', async () => {
    const keep = globalThis.fetch
    const at = []
    let live = 0, most = 0
    _setSpacing(60)
    globalThis.fetch = async (url) => {
        const q = new URL(url).searchParams.get('q')
        live++; most = Math.max(most, live)
        const start = Date.now()
        await new Promise(r => setTimeout(r, 40))
        live--
        at.push({ q, start, end: Date.now() })
        return q === 'b' ? new Response(JSON.stringify({ errors: ['quota'] }), { status: 403 }) : new Response(JSON.stringify({ articles: [] }), { status: 200 })
    }
    try {
        const r = await Promise.allSettled(['a', 'b', 'c'].map(q => fetchGNews({ query: q })))
        assert.deepEqual(r.map(x => x.status), ['fulfilled', 'rejected', 'fulfilled'])
        assert.match(r[1].reason.message, /403/)
        assert.deepEqual(at.map(x => x.q), ['a', 'b', 'c'])
        assert.equal(most, 1)
        for (let i = 1; i < at.length; i++) assert.ok(at[i].start - at[i - 1].end >= 50, `gap ${at[i].start - at[i - 1].end}`)
    } finally { globalThis.fetch = keep; _setSpacing(1300) }
})
