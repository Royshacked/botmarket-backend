// The OpenAI-compatible read loop — how a NON-Anthropic Talos candidate is read.
//
// WHY ONE ADAPTER. Every candidate outside Anthropic (TALOS_MODELS, provider 'openai-compat') speaks
// the OpenAI chat-completions wire format. So the app carries ONE translation of its read — tools,
// tool results, usage — and the same adapter that runs the evaluation is the one that would ship if
// a candidate won. WHICH ACCOUNT it talks to is an `endpoint` (base URL + key) on the registry
// entry, not a second loop: OpenRouter fronts most vendors behind one key; Mistral is read on
// their own API.
//
// WHAT IS SHARED with the Anthropic loop in talos.assess.js: the prompts (untouched — they are the
// desk's judgment), the tool KIT and its dispatch (makeAssessToolRunner runs the calls exactly as it
// does for Claude, symbol scope and all), the runaway backstop, the parse, the recorder's trace.
// WHAT IS TRANSLATED here, and only here: the tool schemas, the tool-call shape, the tool-result
// shape (an image cannot ride in an OpenAI `tool` message — it follows as a `user` message), the
// usage. Everything translated is a pure function with a test.
//
// WHAT IS LOST, on purpose: `web_search` (an Anthropic server tool — a condition that needs the
// web comes back `unchecked`, which is already the prompt's rule), the prompt cache markers (these
// vendors cache automatically or not at all) and the thinking config (vendor defaults).

import OpenAI from 'openai'
import { config } from '../services/config.js'
import { logger } from '../services/logger.service.js'
import { createTagSuppressor, TOOL_BUDGET_LANDING, EMPTY_REPLY_NUDGE, LEAK_REPLY_NUDGE, isChannelLeak, MAX_PARALLEL_TOOLS, makeVisionBudget } from '../services/llmStream.util.js'
import { mapLimit } from '../services/concurrency.util.js'
import { _runTool } from './anthropic.provider.js'
import { WEB_SEARCH_COMPAT, makeWebSearchCompatHandler } from '../services/tools/webSearchCompat.tools.js'
import { stallGuard } from './streamStall.js'

const LOG = '[openaiCompat]'

/** The accounts an OpenAI-format read can go to. `key` is read per client build. */
export const ENDPOINTS = Object.freeze({
    openrouter: { baseURL: 'https://openrouter.ai/api/v1', key: () => config.openrouterApiKey,
        // OpenRouter's attribution header — optional; it makes the account's usage page say which
        // app spent what.
        headers: { 'X-Title': 'TRADVICE Talos' } },
    mistral:    { baseURL: 'https://api.mistral.ai/v1',    key: () => config.mistralApiKey },
})

const _clients = new Map()
function _clientFor(endpoint) {
    const ep = ENDPOINTS[endpoint]
    if (!ep) throw new Error(`unknown endpoint "${endpoint}"`)
    if (!_clients.has(endpoint)) {
        _clients.set(endpoint, new OpenAI({ apiKey: ep.key(), baseURL: ep.baseURL, defaultHeaders: ep.headers }))
    }
    return _clients.get(endpoint)
}

// ─── Translators (pure) ────────────────────────────────────────────────────────

/**
 * OpenRouter's web search SERVER tool (docs: openrouter.ai/docs/guides/features/server-tools/web-search). Bounded:
 * five results a search, fifteen a request — each search is billed (native: the provider's price; Exa $0.007).
 */
export const OPENROUTER_WEB_SEARCH = Object.freeze({
    type: 'openrouter:web_search',
    parameters: { max_results: 5, max_total_results: 15, search_context_size: 'medium' },
})

/**
 * The rounds of one turn that may search (code review 2026-10-11). `max_total_results` bounds ONE request, and a
 * turn is up to maxContinuations requests, so without this a turn could run ~30 billed searches. The research
 * happens early; later rounds read, reason and land.
 */
export const SEARCH_ROUNDS = 3

/** Does this endpoint run its own web search? OpenRouter does, unless OPENROUTER_WEB_SEARCH=gnews. */
export function serverSearchFor(endpoint) {
    return endpoint === 'openrouter' && config.openrouterWebSearch !== 'gnews'
}

/**
 * Anthropic tool definitions → OpenAI function tools.
 *
 * A server tool (`type: web_search_*`) has no OpenAI twin. It used to be dropped, which left every
 * desk prompt naming a `web_search` the model could not see — on Luna it duly reported the tool as
 * unavailable. It is now SUBSTITUTED with a real function tool of the same name
 * (services/tools/webSearchCompat.tools.js), so the ladder means the same thing on every model.
 */
export function toOpenAITools(tools, { serverSearch = false } = {}) {
    const out = []
    for (const t of tools ?? []) {
        if (typeof t?.type === 'string' && t.type.startsWith('web_search')) {
            // On OpenRouter the model gets the REAL web search (Roy, 2026-10-11): OpenRouter's server tool, which
            // the model calls as often as it needs and OpenRouter runs (native search where the model has one —
            // Luna does — else Exa). The GNews function stands in only where no server search exists: GNews is
            // news, not the web, and its daily quota ran out on the first live Pythia week.
            out.push(serverSearch ? OPENROUTER_WEB_SEARCH
                : { type: 'function', function: { name: WEB_SEARCH_COMPAT.name, description: WEB_SEARCH_COMPAT.description, parameters: WEB_SEARCH_COMPAT.input_schema } })
            continue
        }
        if (!t?.name || !t?.input_schema) continue
        out.push({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: t.input_schema } })
    }
    return out
}

/**
 * An OpenAI assistant message's `tool_calls` → Anthropic `tool_use` blocks, so the shared runner
 * dispatches them unchanged. Unparseable arguments become `{}` — the handler's own validation then
 * answers with its normal error string, which the model can act on.
 */
export function toToolUses(message) {
    return (message?.tool_calls ?? [])
        .filter(c => c?.type === 'function' && c.function?.name)
        .map(c => {
            let input = {}
            try { input = JSON.parse(c.function.arguments || '{}') } catch { /* {} */ }
            return { type: 'tool_use', id: c.id, name: c.function.name, input: input && typeof input === 'object' ? input : {} }
        })
}

/**
 * The runner's `tool_result` blocks → the OpenAI messages that answer a tool turn.
 *
 * Every call gets a `tool` message (the API requires one per tool_call_id, immediately after the
 * assistant turn). A result that carries an IMAGE — get_chart — cannot: OpenAI tool messages are
 * text. So its text rides in the tool message with a pointer, and every image of the round follows
 * in ONE `user` message after the tool messages, labelled with the tool call it belongs to.
 */
export function toToolMessages(results) {
    const toolMsgs = []
    const images   = []
    for (const r of results ?? []) {
        if (r?.type !== 'tool_result') continue
        const parts = Array.isArray(r.content) ? r.content : [{ type: 'text', text: String(r.content ?? '') }]
        const text  = parts.filter(p => p?.type === 'text').map(p => p.text).join('\n')
        const imgs  = parts.filter(p => p?.type === 'image' && p.source?.type === 'base64' && p.source.data)
        for (const img of imgs) {
            images.push({ type: 'image_url', image_url: { url: `data:${img.source.media_type || 'image/png'};base64,${img.source.data}` } })
        }
        const pointer = imgs.length ? `\n[${imgs.length} image(s) from this call follow in the next user message]` : ''
        toolMsgs.push({ role: 'tool', tool_call_id: r.tool_use_id, content: (text || (r.is_error ? 'error' : '')) + pointer })
    }
    if (images.length) {
        toolMsgs.push({ role: 'user', content: [{ type: 'text', text: 'The image(s) returned by the tool call(s) above:' }, ...images] })
    }
    return toolMsgs
}

/** OpenAI usage → the Anthropic-shaped usage the ledger books (services/tokenUsage.service). */
export function toAnthropicUsage(usage) {
    if (!usage) return null
    const searches = Number((usage.server_tool_use ?? usage.server_tool_use_details)?.web_search_requests ?? usage.web_search_requests ?? 0) || 0
    // OpenRouter reports what the request COST (usage accounting) — tokens and its server tools' searches together,
    // at the price it charged. The ledger books that when present (tokenUsage.calcCost): the streamed usage carries
    // no search count, so a search-only estimate would have booked those searches at $0 (code review 2026-10-11).
    const cost = Number(usage.cost)
    return {
        ...(Number.isFinite(cost) && cost >= 0 ? { cost_usd: cost } : {}),
        input_tokens:            Number(usage.prompt_tokens ?? 0) || 0,
        output_tokens:           Number(usage.completion_tokens ?? 0) || 0,
        // Reported, not subtracted: the cached share is inside prompt_tokens and the row for these
        // models prices cacheRead at 0, so the prompt is charged at the input rate in full.
        cache_read_input_tokens: Number(usage.prompt_tokens_details?.cached_tokens ?? 0) || 0,
        // OpenRouter's web_search server tool counts its searches here; the ledger books each one in the same
        // field Anthropic's searches ride in ($10 per 1,000 — native OpenAI search is priced alike).
        ...(searches ? { server_tool_use: { web_search_requests: searches } } : {}),
    }
}

/** `finish_reason` → the stop_reason vocabulary the read loop already handles. */
export function toStopReason(finishReason, hasToolCalls) {
    if (hasToolCalls || finishReason === 'tool_calls') return 'tool_use'
    if (finishReason === 'length') return 'max_tokens'
    return 'end_turn'
}

/** Did the provider serve the model that was asked for? OpenRouter echoes its own slug back. */
export function servedModelMatches(served, wire) {
    if (!served) return true   // no claim to check
    const tail = String(wire).split('/').pop()
    return String(served).includes(tail)
}

// ─── The loop ──────────────────────────────────────────────────────────────────

/**
 * One read, OpenAI wire format. Mirrors the Anthropic loop in talos.assess.js: request → run the
 * calls → answer → until the model stops asking. Fills `trace` the same way (format 'openai').
 *
 * Returns `{ text, stopReason }` or `{ runaway: true }`. Throws on IO — the caller maps that to
 * `_failReason: 'io'` exactly as it does for Claude. A served model that is not the one asked for
 * is an IO failure too: a silently substituted candidate would corrupt the comparison.
 *
 * @param {object} p
 * @param {string} p.endpoint     which account (ENDPOINTS key — TALOS_MODELS[id].endpoint)
 * @param {string} p.wire         the slug the endpoint is sent (TALOS_MODELS[id].wire)
 * @param {string} p.model        the registry id, for the ledger (its PRICING row)
 * @param {string} p.systemText
 * @param {string} p.userText
 * @param {Array}  p.tools        Anthropic-shaped, as built for the read
 * @param {Function} p.runToolUses  the shared runner (makeAssessToolRunner)
 * @param {Function} p.onUsage    (usage, model) per round
 * @param {object} p.trace        the recorder's trace, filled here
 */
export async function runOpenAICompatRead({
    endpoint = 'openrouter', wire, model, systemText, userText, tools, runToolUses, onUsage, trace = {},
    maxTokens = 16_000, runawayRounds = 25, log = LOG, tag = '', client = null,
}) {
    client ??= _clientFor(endpoint)
    const oaTools  = toOpenAITools(tools)
    const messages = [
        { role: 'system', content: systemText },
        { role: 'user',   content: userText },
    ]
    Object.assign(trace, { format: 'openai', endpoint, wire, tools: oaTools, messages, usage: trace.usage ?? [], rounds: 0 })

    for (let round = 0; ; round++) {
        const res = await client.chat.completions.create({
            model: wire, messages, tools: oaTools, tool_choice: 'auto', max_tokens: maxTokens,
        })
        if (!servedModelMatches(res?.model, wire)) {
            throw new Error(`provider served "${res?.model}" for "${wire}"`)
        }
        const choice  = res?.choices?.[0]
        const message = choice?.message ?? { role: 'assistant', content: '' }
        const usage   = toAnthropicUsage(res?.usage)
        onUsage?.(usage, model)
        trace.usage.push(usage)
        trace.rounds = round + 1

        const uses = toToolUses(message)
        const stopReason = toStopReason(choice?.finish_reason, uses.length > 0)
        trace.stopReason = stopReason
        messages.push({ role: 'assistant', content: message.content ?? null, ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}) })

        if (stopReason !== 'tool_use') {
            return { text: String(message.content ?? ''), stopReason }
        }

        const results = await runToolUses(uses)
        messages.push(...toToolMessages(results))

        if (round >= runawayRounds) {
            logger.error(log, `${tag} RUNAWAY: ${round + 1} tool rounds — abandoning the read`)
            return { runaway: true }
        }
    }
}

/**
 * ONE call, no tools, optionally with a picture — the compat twin of `callAnthropicOnce`.
 *
 * It exists so a one-shot read can follow the HOUSE MODEL wherever it points. Until now the chart
 * vision read was pinned to the Anthropic default while every desk turn ran on the house pick, so
 * the pictures quietly cost more than the conversation did (measured 2026-09-29: $0.26 of vision
 * against $0.19 of desk).
 *
 * The image translation is the same one `toToolMessages` uses — a base64 PNG becomes an
 * `image_url` data URI part, which is how every OpenAI-shaped vendor takes one.
 */
export async function callOpenAICompatOnce({
    endpoint = 'openrouter', wire, model, systemText, userText, image = null,
    maxTokens = 1024, onUsage, client = null,
}) {
    client ??= _clientFor(endpoint)
    const content = image
        ? [{ type: 'text', text: userText }, { type: 'image_url', image_url: { url: `data:image/png;base64,${image}` } }]
        : userText

    const res = await client.chat.completions.create({
        model: wire,
        messages: [{ role: 'system', content: systemText }, { role: 'user', content }],
        max_tokens: maxTokens,
    })
    if (!servedModelMatches(res?.model, wire)) throw new Error(`provider served "${res?.model}" for "${wire}"`)
    onUsage?.(toAnthropicUsage(res?.usage), model)
    return String(res?.choices?.[0]?.message?.content ?? '')
}

/** The reasoning effort a compat call asks for (OpenRouter's `reasoning.effort`): 'off' floors to low, as on Anthropic; xhigh passes. */
export const compatEffort = (effort) => (['medium', 'high', 'xhigh'].includes(effort) ? effort : 'low')

/**
 * The text of a structured answer → the parsed object, or null. A model that wraps its JSON in a code fence or writes a
 * word before it (seen on reasoning models) is read from the first `{` to the last `}`. Pure.
 */
export function readJsonAnswer(text) {
    const s = String(text ?? '').trim()
    try { return JSON.parse(s) } catch { /* below */ }
    const a = s.indexOf('{'), b = s.lastIndexOf('}')
    if (a < 0 || b <= a) return null
    try { return JSON.parse(s.slice(a, b + 1)) } catch { return null }
}

/**
 * ONE structured call — the compat twin of `callAnthropicStructured`, same answer `{ data, model, stopReason }`: the
 * schema as OpenAI's `json_schema` response format (not strict by default: the network's schemas are written for Anthropic;
 * `strict: true` for a schema written strict, every field required — Luna leaves out fields a loose schema lets it), the
 * effort as `reasoning.effort`. An empty or unreadable answer is retried once (Luna's empty replies, 2026-11-01), then
 * `data: null`. A transport error throws, as the Anthropic one does.
 */
export async function callOpenAICompatStructured({
    endpoint = 'openrouter', wire, model, systemPrompt, user, schema, effort = 'high', maxTokens = 64000, onUsage, client = null, strict = false,
}) {
    client ??= _clientFor(endpoint)
    const ask = () => client.chat.completions.create({
        model: wire,
        messages: [{ role: 'system', content: toSystemText(systemPrompt) }, { role: 'user', content: user }],
        response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: Boolean(strict), schema } },
        reasoning: { effort: compatEffort(effort) },
        max_tokens: maxTokens,
    })
    let last = { data: null, model, stopReason: 'unreadable' }
    for (let attempt = 0; attempt < 2; attempt++) {
        const res = await ask()
        if (!servedModelMatches(res?.model, wire)) throw new Error(`provider served "${res?.model}" for "${wire}"`)
        onUsage?.(toAnthropicUsage(res?.usage), model)
        const choice = res?.choices?.[0]
        const finish = choice?.finish_reason ?? null
        if (finish === 'length') { logger.warn(LOG, `structured call ran out of tokens on ${model} — no answer`); return { data: null, model, stopReason: 'max_tokens' } }
        const data = readJsonAnswer(choice?.message?.content)
        if (data && typeof data === 'object') return { data, model, stopReason: 'end_turn' }
        logger.warn(LOG, `structured call on ${model} returned ${choice?.message?.content ? 'unreadable JSON' : 'nothing'}${attempt === 0 ? ' — asked again' : ''}`)
        last = { data: null, model, stopReason: choice?.message?.content ? 'unreadable' : 'empty' }
    }
    return last
}

/** Results one search of callOpenAICompatWebSearch may bring. */
export const SEARCH_RESULTS = 8
/** Its output budget: a list of at most 25 lines, and the thinking before it. */
const SEARCH_MAX_TOKENS = 32000

/**
 * ONE call that may search the web and answers in text — the compat twin of `callAnthropicWebSearch`, same answer `{ text,
 * results: [{ url, title, page_age }], searches, model, stopReason }`. The EXA engine on purpose (2026-12-11): the model's
 * native search returns no list of the pages it found, so a link could not be told from an invented one; and it cost $0.15 a
 * call against $0.04. `maxUses` bounds the results of the request (its searches × SEARCH_RESULTS). An empty answer is asked
 * again once. A transport error throws.
 */
export async function callOpenAICompatWebSearch({
    endpoint = 'openrouter', wire, model, systemPrompt, user, effort = 'medium', maxUses = 5, maxTokens = SEARCH_MAX_TOKENS, onUsage, client = null,
}) {
    client ??= _clientFor(endpoint)
    const results = []
    let searches = 0, text = '', stopReason = null
    for (let attempt = 0; attempt < 2 && !text.trim(); attempt++) {
        const res = await client.chat.completions.create({
            model: wire,
            messages: [{ role: 'system', content: toSystemText(systemPrompt) }, { role: 'user', content: user }],
            tools: [{ type: OPENROUTER_WEB_SEARCH.type, parameters: { engine: 'exa', max_results: SEARCH_RESULTS, max_total_results: maxUses * SEARCH_RESULTS } }],
            reasoning: { effort: compatEffort(effort) },
            max_tokens: maxTokens,
        })
        if (!servedModelMatches(res?.model, wire)) throw new Error(`provider served "${res?.model}" for "${wire}"`)
        const usage = toAnthropicUsage(res?.usage), choice = res?.choices?.[0]
        onUsage?.(usage, model)
        searches += usage?.server_tool_use?.web_search_requests ?? 0
        for (const a of choice?.message?.annotations ?? []) if (a?.url_citation?.url) results.push({ url: a.url_citation.url, title: a.url_citation.title ?? null, page_age: null })
        text = choice?.message?.content ?? ''
        stopReason = toStopReason(choice?.finish_reason ?? null, false)
        if (stopReason === 'max_tokens') break
    }
    if (!text.trim()) logger.warn(LOG, `a web search on ${model} came back empty`, { stopReason })
    return { text, results, searches, model, stopReason }
}

// ─── The desks' streaming loop ─────────────────────────────────────────────────
// The streaming twin of streamAnthropicWithTools, same signature, for a chat desk on a non-Anthropic
// candidate (llmModels MODELS, provider 'openai-compat'). Same tag suppressor (services/llmStream.util
// — it was written provider-agnostic for exactly this), same _runTool and handler contract, same
// onToken / onToolStart / onReasoning / onUsage hooks. Translated here: the system blocks, the
// history, the streamed tool-call deltas, the tool results (images follow as a user message), the
// usage. `web_search` becomes OpenRouter's `openrouter:web_search` server tool when the endpoint is OpenRouter
// (offered on the first SEARCH_ROUNDS rounds of a turn), the GNews function stand-in elsewhere.

/** Anthropic system blocks (or a string) → one system string. Cache markers are Anthropic's. */
export function toSystemText(systemPrompt) {
    if (typeof systemPrompt === 'string') return systemPrompt
    return (systemPrompt ?? []).filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n\n')
}

/** Anthropic-shaped history (string content, or text/image blocks) → OpenAI messages. Pure. */
export function toOpenAIMessages(promptOrMessages) {
    if (typeof promptOrMessages === 'string') return [{ role: 'user', content: promptOrMessages }]
    return (promptOrMessages ?? []).map(m => {
        if (typeof m.content === 'string') return { role: m.role, content: m.content }
        const parts = (m.content ?? []).map(b => {
            if (b?.type === 'text')  return { type: 'text', text: b.text }
            if (b?.type === 'image' && b.source?.type === 'base64') {
                return { type: 'image_url', image_url: { url: `data:${b.source.media_type || 'image/png'};base64,${b.source.data}` } }
            }
            return null
        }).filter(Boolean)
        // An assistant turn is text only in OpenAI's format; a user turn may carry parts.
        return m.role === 'assistant'
            ? { role: 'assistant', content: parts.filter(p => p.type === 'text').map(p => p.text).join('\n') }
            : { role: m.role, content: parts }
    })
}

/**
 * Fold one streamed chunk's tool-call deltas into the accumulator (index → {id, name, args}).
 * OpenAI streams a call's `id` and `name` on its first delta and the `arguments` string in pieces.
 * Mutates; exported for tests.
 */
export function foldToolCallDeltas(acc, deltas) {
    for (const d of deltas ?? []) {
        const i = d.index ?? 0
        const cur = acc[i] ?? (acc[i] = { id: null, name: null, args: '' })
        if (d.id) cur.id = d.id
        if (d.function?.name) cur.name = (cur.name ?? '') + d.function.name
        if (d.function?.arguments) cur.args += d.function.arguments
    }
    return acc
}

/** The accumulator → the assistant message's `tool_calls` and the runner's `tool_use` blocks. */
export function finishToolCalls(acc) {
    const calls = Object.values(acc).filter(c => c.id && c.name)
    const toolCalls = calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }))
    return { toolCalls, uses: toToolUses({ tool_calls: toolCalls }) }
}

const STREAM_MAX_TOKENS = 16_000

/**
 * @param {object} p  streamAnthropicWithTools's parameters, plus `endpoint` + `wire` (bound by the
 *                    MODELS entry) and `client` (tests). `model` is the registry id, for the ledger.
 * @returns {Promise<string>} the reply's visible text, emit tags suppressed
 */
export async function streamOpenAICompatWithTools({
    endpoint = 'openrouter', wire, model,
    promptOrMessages, systemPrompt, tools = [], toolHandlers = {}, maxContinuations = 10, onBudgetSpent,
    onToken, tagCaptures = [], onToolStart, onReasoning, onUsage, signal, client = null,
    stall = stallGuard,   // the stall guard (streamStall) — a seam for tests
    maxTokens = null,     // a desk's own output budget (Mentor's — the reasoning counts against it); null → STREAM_MAX_TOKENS
}) {
    client ??= _clientFor(endpoint)
    if (!wire) throw new Error('streamOpenAICompatWithTools: wire is required — llmModels binds it')
    const suppressor = createTagSuppressor({ onToken, captures: tagCaptures })
    const serverSearch = serverSearchFor(endpoint)
    const oaTools    = toOpenAITools(tools, { serverSearch })
    // The GNews stand-in needs a handler; the server tool is run by OpenRouter and never reaches the loop.
    const wantsWeb   = !serverSearch && (tools ?? []).some(t => typeof t?.type === 'string' && t.type.startsWith('web_search'))
    // The desk cannot supply this one: on Anthropic the VENDOR runs web_search, so no handler for
    // it has ever existed in a toolset. The substitute needs one, and this is the only layer that
    // knows the substitution happened.
    const handlers = wantsWeb
        ? { ...toolHandlers, [WEB_SEARCH_COMPAT.name]: toolHandlers[WEB_SEARCH_COMPAT.name] ?? makeWebSearchCompatHandler(LOG) }
        : toolHandlers
    const messages   = [{ role: 'system', content: toSystemText(systemPrompt) }, ...toOpenAIMessages(promptOrMessages)]

    // One ctx for the whole turn — see the Anthropic loop; the vision budget counts across rounds.
    const toolCtx = { onUsage, visionBudget: makeVisionBudget(config.visionMaxUsesPerTurn) }

    // ONE extra round, tools off, when a round after tools lands EMPTY (EMPTY_REPLY_NUDGE) — the bound grows by one then.
    let nudged = false
    for (let i = 0; i < maxContinuations + (nudged ? 1 : 0); i++) {
        if (signal?.aborted) { suppressor.flush(); return '' }

        // The landing round — same rule as the Anthropic loop: tools off, land as text. TOOL_BUDGET_LANDING.
        // The nudged round is a landing too: the model already has what it read, and only has to write.
        const landing = i >= maxContinuations - 1 || nudged

        // The server search is offered on the first SEARCH_ROUNDS rounds only — each search is billed.
        const roundTools = serverSearch && i >= SEARCH_ROUNDS ? oaTools.filter(t => t.type !== OPENROUTER_WEB_SEARCH.type) : oaTools
        // Cut a round that stops sending (streamStall) — the request and its stream share the guard's signal.
        const guard = stall({ signal })
        let text   = ''
        let finish = null
        let usage  = null
        let served = null
        let reasoned = 0
        const acc  = {}
        const announced = new Set()
        try {
            const stream = await client.chat.completions.create({
                model: wire, messages, max_tokens: maxTokens ?? STREAM_MAX_TOKENS, stream: true,
                stream_options: { include_usage: true },
                // OpenRouter's usage accounting: the response's usage carries `cost`. Other endpoints may refuse the field.
                ...(endpoint === 'openrouter' ? { usage: { include: true } } : {}),
                ...(roundTools.length ? { tools: roundTools, tool_choice: landing ? 'none' : 'auto' } : {}),
            }, { signal: guard.signal })
            for await (const chunk of stream) {
                guard.touch()
                served ??= chunk.model ?? null
                if (chunk.usage) usage = chunk.usage
                const choice = chunk.choices?.[0]
                if (!choice) continue
                const d = choice.delta ?? {}
                if (typeof d.content === 'string' && d.content) { text += d.content; suppressor.push(d.content) }
                // OpenRouter normalises reasoning onto `reasoning`; some vendors spell it reasoning_content.
                const r = d.reasoning ?? d.reasoning_content
                if (typeof r === 'string' && r) { reasoned += r.length; onReasoning?.(r) }
                if (d.tool_calls?.length) {
                    foldToolCallDeltas(acc, d.tool_calls)
                    for (const c of d.tool_calls) {
                        const idx  = c.index ?? 0
                        const name = acc[idx]?.name
                        if (name && !announced.has(idx)) { announced.add(idx); onToolStart?.(name) }
                    }
                }
                if (choice.finish_reason) finish = choice.finish_reason
            }
        } catch (err) {
            // The stall, not the user: fail the turn with a clear reason (the chain offers "try it again").
            if (guard.stalled) { logger.warn(LOG, `stream stalled on ${wire}`, guard.error.message); throw guard.error }
            if (signal?.aborted || err?.name === 'AbortError') { suppressor.flush(); return text }
            throw err
        } finally {
            guard.done()
        }

        if (!servedModelMatches(served, wire)) throw new Error(`provider served "${served}" for "${wire}"`)
        if (usage) onUsage?.(toAnthropicUsage(usage), model)

        const { toolCalls, uses } = finishToolCalls(acc)
        const stopReason = toStopReason(finish, uses.length > 0)

        if (stopReason !== 'tool_use') {
            if (stopReason === 'max_tokens') logger.warn(LOG, `reply cut by max_tokens on ${wire} after ${text.length} chars`)
            // AN EMPTY LANDING IS A SILENT FAILURE: the user sees their message and nothing under it.
            if (!text.trim()) logger.warn(LOG, `empty reply on ${wire}`, { round: i, finish, reasoningChars: reasoned, landing, nudged })
            // Asked once, and only after tools ran: a first round with nothing to say is a model question, not this.
            if (!text.trim() && i > 0 && !nudged && stopReason !== 'max_tokens') {
                nudged = true
                messages.push({ role: 'user', content: EMPTY_REPLY_NUDGE })
                continue
            }
            // A round that LEAKED its tool syntax as the reply (isChannelLeak) is no reply either: asked once to write it,
            // the leaked text not kept (the stored reply is the return value — the cleaner drops any leak left in it).
            if (isChannelLeak(text) && !nudged) {
                logger.warn(LOG, `channel leak on ${wire}`, { round: i, chars: text.length, sample: text.slice(0, 120) })
                nudged = true
                suppressor.reset()   // what streamed of the leak is withdrawn from the chat
                messages.push({ role: 'user', content: LEAK_REPLY_NUDGE })
                continue
            }
            suppressor.flush()
            return text
        }

        messages.push({ role: 'assistant', content: text || null, tool_calls: toolCalls })
        // Bounded, and for the reason the Anthropic loop states: the model decides how wide a round
        // is, the transport decides how much of it hits a provider at once.
        const results = await mapLimit(uses, u => _runTool(handlers, u, toolCtx),
            { concurrency: MAX_PARALLEL_TOOLS })
        messages.push(...toToolMessages(results))
        if (i === maxContinuations - 2) { messages.push({ role: 'user', content: TOOL_BUDGET_LANDING }); onBudgetSpent?.() }
    }

    throw new Error(`OpenAI-compat stream tool loop exceeded maxContinuations (${maxContinuations})`)
}
