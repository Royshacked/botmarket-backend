// ONE STRUCTURED CALL, ANY MODEL (services/llmStructured.js; Roy 2026-12-07: the network on Luna while he develops).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { structuredRoute, callStructured, callWebSearch, _setDeps } from '../../services/llmStructured.js'
import { callOpenAICompatStructured, callOpenAICompatWebSearch, SEARCH_RESULTS, readJsonAnswer, compatEffort } from '../../providers/openaiCompat.provider.js'

test('the route: Luna to OpenRouter with its wire; a Claude model, listed or not, to Anthropic', () => {
    assert.deepEqual(structuredRoute('gpt-6-luna'), { provider: 'openai-compat', endpoint: 'openrouter', wire: 'openai/gpt-6-luna' })
    assert.deepEqual(structuredRoute('claude-opus-5-5'), { provider: 'anthropic' })
    assert.deepEqual(structuredRoute('claude-sonnet-5-5'), { provider: 'anthropic' }, 'not in the desk registry: still Anthropic, as before')
    assert.deepEqual(structuredRoute(undefined), { provider: 'anthropic' })
})

test('callStructured and callWebSearch: each model on its own house; a search asked on Luna runs on Luna', async () => {
    const seen = []
    _setDeps({ anthropic: async (a) => { seen.push(['anthropic', a.model]); return { data: { ok: 1 } } }, compat: async (a) => { seen.push(['compat', a.model, a.wire]); return { data: { ok: 2 } } }, search: async (a) => { seen.push(['search', a.model]); return { text: '' } }, compatSearch: async (a) => { seen.push(['compatSearch', a.model, a.wire]); return { text: '' } } })
    assert.deepEqual((await callStructured({ model: 'gpt-6-luna', schema: {} })).data, { ok: 2 })
    assert.deepEqual((await callStructured({ model: 'claude-sonnet-5-5', schema: {} })).data, { ok: 1 })
    await callWebSearch({ model: 'gpt-6-luna' })
    await callWebSearch({ model: 'claude-opus-5-5' })
    assert.deepEqual(seen, [['compat', 'gpt-6-luna', 'openai/gpt-6-luna'], ['anthropic', 'claude-sonnet-5-5'], ['compatSearch', 'gpt-6-luna', 'openai/gpt-6-luna'], ['search', 'claude-opus-5-5']])
})

test('readJsonAnswer: plain, fenced or prefixed JSON read; nothing or prose is null. compatEffort floors off to low', () => {
    assert.deepEqual(readJsonAnswer('{"a":1}'), { a: 1 })
    assert.deepEqual(readJsonAnswer('```json\n{"a":1}\n```'), { a: 1 })
    assert.deepEqual(readJsonAnswer('Here it is: {"a":{"b":2}}'), { a: { b: 2 } })
    assert.equal(readJsonAnswer(''), null)
    assert.equal(readJsonAnswer('no json here'), null)
    assert.deepEqual(['off', 'low', 'medium', 'high', undefined].map(compatEffort), ['low', 'low', 'medium', 'high', 'low'])
})

const fakeClient = (replies, sent = []) => ({ chat: { completions: { create: async (body) => { sent.push(body); return replies.shift() } } } })
const reply = (content, finish = 'stop') => ({ model: 'openai/gpt-6-luna', choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } })

test('callOpenAICompatStructured: the schema as json_schema, the effort as reasoning; an empty reply asked again once; usage booked each time', async () => {
    const sent = [], used = []
    const r = await callOpenAICompatStructured({ wire: 'openai/gpt-6-luna', model: 'gpt-6-luna', systemPrompt: [{ type: 'text', text: 'SYS' }], user: 'U', schema: { type: 'object' }, effort: 'medium',
        onUsage: (u, m) => used.push(m), client: fakeClient([reply(''), reply('{"odds":[1]}')], sent) })
    assert.deepEqual(r, { data: { odds: [1] }, model: 'gpt-6-luna', stopReason: 'end_turn' })
    assert.equal(sent.length, 2)
    assert.deepEqual(sent[0].response_format, { type: 'json_schema', json_schema: { name: 'answer', strict: false, schema: { type: 'object' } } })
    assert.deepEqual(sent[0].reasoning, { effort: 'medium' })
    assert.deepEqual(sent[0].messages.map(m => m.role), ['system', 'user'])
    assert.deepEqual(used, ['gpt-6-luna', 'gpt-6-luna'])
    const twice = await callOpenAICompatStructured({ wire: 'openai/gpt-6-luna', model: 'gpt-6-luna', systemPrompt: 'S', user: 'U', schema: {}, client: fakeClient([reply('nope'), reply('still not')]) })
    assert.deepEqual([twice.data, twice.stopReason], [null, 'unreadable'])
    const cut = await callOpenAICompatStructured({ wire: 'openai/gpt-6-luna', model: 'gpt-6-luna', systemPrompt: 'S', user: 'U', schema: {}, client: fakeClient([reply('{"a"', 'length')]) })
    assert.deepEqual([cut.data, cut.stopReason], [null, 'max_tokens'])
    await assert.rejects(callOpenAICompatStructured({ wire: 'openai/gpt-6-luna', model: 'gpt-6-luna', systemPrompt: 'S', user: 'U', schema: {}, client: fakeClient([{ ...reply('{}'), model: 'other/model' }]) }), /provider served/)
    const strict = []
    await callOpenAICompatStructured({ wire: 'openai/gpt-6-luna', model: 'gpt-6-luna', systemPrompt: 'S', user: 'U', schema: {}, strict: true, client: fakeClient([reply('{}')], strict) })
    assert.equal(strict[0].response_format.json_schema.strict, true, 'a schema written strict is sent strict')
})

test('callOpenAICompatWebSearch: the pages found come back beside the text; the searches and the charged cost are booked; an empty answer is asked once more', async () => {
    const sent = [], used = [], found = (url) => ({ type: 'url_citation', url_citation: { url, title: 'T' } })
    const said = (content, annotations, finish = 'stop') => ({ model: 'openai/gpt-6-luna', choices: [{ message: { content, annotations }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.04, server_tool_use_details: { web_search_requests: 7 } } })
    const ask = (replies, over = {}) => callOpenAICompatWebSearch({ wire: 'openai/gpt-6-luna', model: 'gpt-6-luna', systemPrompt: 'S', user: 'U', maxUses: 5, onUsage: (u, m) => used.push([m, u.cost_usd]), client: fakeClient(replies, sent), ...over })
    assert.deepEqual(await ask([said('2026-12-10 | https://a.com | A', [found('https://a.com'), { type: 'other' }])]),
        { text: '2026-12-10 | https://a.com | A', results: [{ url: 'https://a.com', title: 'T', page_age: null }], searches: 7, model: 'gpt-6-luna', stopReason: 'end_turn' })
    assert.deepEqual(sent[0].tools, [{ type: 'openrouter:web_search', parameters: { engine: 'exa', max_results: SEARCH_RESULTS, max_total_results: 5 * SEARCH_RESULTS } }])
    assert.equal(sent[0].reasoning.effort, 'medium')
    const twice = await ask([said('', undefined), said('x', [found('https://b.com')])])
    assert.deepEqual([twice.text, twice.searches, used.length], ['x', 14, 3])
    assert.equal((await ask([said(null), said('')])).text, '', 'empty twice: an empty answer, never a throw')
    const cut = await ask([said('', [], 'length')])
    assert.deepEqual([cut.stopReason, cut.searches], ['max_tokens', 7])
    await assert.rejects(ask([{ ...said('x'), model: 'other/model' }]), /provider served/)
})
