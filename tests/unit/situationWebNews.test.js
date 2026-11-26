// A sector's news by web search (services/situation/webNews.js) and the provider call under it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readItems, urlKey, webPrompt, searchSector, searchMacro, MACRO_TOPICS, _setIO } from '../../services/situation/webNews.js'
import { callAnthropicWebSearch } from '../../providers/anthropic.provider.js'

const S = { code: '35', name: 'Health Care' }
const W = { from: '2025-01-01', until: '2025-01-07' }
const results = [{ url: 'https://www.cms.gov/rule/?utm=1' }, { url: 'https://stat.com/a' }]

test('readItems: only returned links and dates inside the window; a word before the first item costs nothing; one page is one article', () => {
    const r = readItems(['Here they are.2025-01-06 | https://cms.gov/rule | CMS | Rates cut | Cut by 2%; final in April', '- 2025-01-05 | http://cms.gov/rule/ | CMS | Also audits | Open for comment',
        '2025-01-06 | https://made.up/x | X | Title | text', '2024-12-31 | https://stat.com/a | STAT | Old | text', '2025-01-08 | https://stat.com/a | STAT | Late | text', '2025-02-31 | https://stat.com/a | STAT | No such day | text',
        'no date | https://stat.com/a | STAT | T | x', '2025-01-04 | https://stat.com/a | STAT | No text', 'A closing note.'].join('\n'), results, W.from, W.until)
    assert.equal(r.articles.length, 1)
    assert.deepEqual([r.articles[0].url, r.articles[0].published_at, r.articles[0].source], ['https://www.cms.gov/rule/?utm=1', '2025-01-06T00:00:00Z', 'CMS'])
    assert.match(r.articles[0].text, /final in April ALSO: Also audits\. Open for comment/)
    assert.deepEqual(r.refused, { line: 2, date: 3, url: 1 })
    assert.deepEqual(readItems(null, [], W.from, W.until).articles, [])
    assert.equal(urlKey('HTTPS://www.A.com/b/#x'), 'a.com/b')
})

test('searchSector: items, the cost, and a gap when nothing is usable or the call fails', async () => {
    _setIO({ payer: async () => null, system: () => 'SYS', call: async (a) => { assert.match(a.user, /ITS INDUSTRIES: Pharma\./); a.onUsage({ input_tokens: 1000, output_tokens: 10, server_tool_use: { web_search_requests: 5 } }, 'claude-opus-5-5'); return { text: '2025-01-06 | https://stat.com/a | STAT | T | x', results, searches: 5, stopReason: 'end_turn' } } })
    const r = await searchSector(S, { ...W, industries: ['Pharma'] })
    assert.deepEqual([r.articles.length, r.gaps], [1, []])
    assert.ok(r.cost_usd >= 0.05)
    _setIO({ call: async () => ({ text: 'Nothing.', results, searches: 5, stopReason: 'end_turn' }) })
    assert.match((await searchSector(S, W)).gaps[0], /Health Care web search: no usable item/)
    _setIO({ call: async () => { throw new Error('overloaded') } })
    assert.match((await searchSector(S, W)).gaps[0], /Health Care web search: overloaded/)
    assert.ok(!/INDUSTRIES/.test(webPrompt(S, W.from, W.until)))
})

test('searchMacro: one call a topic group with the macro prompt; one group failing keeps the other', async () => {
    const seen = []
    _setIO({ payer: async () => null, system: (k) => k, call: async (a) => { seen.push(a.systemPrompt); a.onUsage({ input_tokens: 1000, output_tokens: 10 }, 'claude-opus-5-5'); if (/Taiwan/.test(a.user)) throw new Error('down'); assert.match(a.user, /2025-01-01 to 2025-01-07/); return { text: '2025-01-06 | https://stat.com/a | STAT | T | x', results, searches: 5, stopReason: 'end_turn' } } })
    const r = await searchMacro(W)
    assert.deepEqual(seen, MACRO_TOPICS.map(() => 'macro'))
    assert.equal(r.articles.length, 1)
    assert.deepEqual(r.gaps, ['Macro world web search: down'])
    assert.ok(r.cost_usd > 0)
})

test('callAnthropicWebSearch: gathers text and returned links over a paused turn, counts searches, books every turn', async () => {
    const turns = [
        { model: 'm', stop_reason: 'pause_turn', usage: { server_tool_use: { web_search_requests: 2 } }, content: [{ type: 'web_search_tool_result', content: [{ url: 'u1', title: 't' }] }, { type: 'text', text: 'a' }] },
        { model: 'm', stop_reason: 'end_turn', usage: { server_tool_use: { web_search_requests: 1 } }, content: [{ type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error' } }, { type: 'web_search_tool_result', content: [{ url: 'u2' }] }, { type: 'text', text: 'b' }] },
    ]
    const sent = []
    let booked = 0
    const client = { beta: { messages: { stream: (req) => { sent.push({ ...req, messages: [...req.messages] }); return { finalMessage: async () => turns[sent.length - 1] } } } } }
    const r = await callAnthropicWebSearch({ model: 'm', systemPrompt: 'S', user: 'U', maxUses: 3, onUsage: () => { booked++ }, client })
    assert.deepEqual([r.text, r.results.map(x => x.url), r.searches, r.stopReason, booked], ['ab', ['u1', 'u2'], 3, 'end_turn', 2])
    assert.deepEqual(sent[0].tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }])
    assert.equal(sent[1].messages.length, 2)
})
