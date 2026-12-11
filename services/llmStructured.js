// ONE STRUCTURED CALL, ANY MODEL (CLAUDE.md: a shared mechanism is one service). A caller names a model and gets
// `{ data, model, stopReason }` whichever house it lives in: a Claude model through Anthropic (callAnthropicStructured), a
// registry candidate on an OpenAI-compatible endpoint (llmModels: provider 'openai-compat' — Luna on OpenRouter) through
// callOpenAICompatStructured. Built for the network on Luna while Roy develops (2026-12-07); the network's modules take it
// as their `call`. A model the registry does not list goes to Anthropic, as every structured call did before.

import { callAnthropicStructured, callAnthropicWebSearch } from '../providers/anthropic.provider.js'
import { callOpenAICompatStructured } from '../providers/openaiCompat.provider.js'
import { modelRoute, isAllowedModel } from './llmModels.js'

/** Where a model's structured call goes → `{ provider: 'anthropic' }` or `{ provider: 'openai-compat', endpoint, wire }`. Pure. */
export function structuredRoute(model) {
    if (!isAllowedModel(model)) return { provider: 'anthropic' }
    const r = modelRoute(model)
    return r.provider === 'openai-compat' ? { provider: 'openai-compat', endpoint: r.endpoint, wire: r.wire } : { provider: 'anthropic' }
}

/** The model a WEB SEARCH runs on when the one asked for is not Anthropic's: the network's web reads use Anthropic's
 *  server search, so on Luna they stay on Sonnet (≈$5 a week on dev, 2026-12-01..07) until a search on Luna is tried. */
export const SEARCH_FALLBACK_MODEL = 'claude-sonnet-5-5'
/** The model a web search asked of `model` runs on. Pure. */
export const searchModel = (model) => (structuredRoute(model).provider === 'anthropic' ? model : SEARCH_FALLBACK_MODEL)

const _deps = { anthropic: (a) => callAnthropicStructured(a), compat: (a) => callOpenAICompatStructured(a), search: (a) => callAnthropicWebSearch(a) }
/** Test seam. */
export function _setDeps(d) { Object.assign(_deps, d) }

/** A web-searching call (callAnthropicWebSearch's arguments and answer): on its model when that is Anthropic's, else on
 *  SEARCH_FALLBACK_MODEL — the usage is booked on the model that ran. */
export async function callWebSearch(args = {}) {
    return _deps.search({ ...args, model: searchModel(args.model) })
}

/** The structured call on `args.model`'s own house. Same arguments and answer as callAnthropicStructured. */
export async function callStructured(args = {}) {
    const r = structuredRoute(args.model)
    return r.provider === 'openai-compat' ? _deps.compat({ ...args, endpoint: r.endpoint, wire: r.wire }) : _deps.anthropic(args)
}
