import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DESKS, AGENT_KEYS, PIPELINE_KEYS, ADMIN_PIPELINE_KEYS, ENTITY_KINDS, agentAtDesk, agentForKind, deskOf, entryOf, handBackOf } from '../../services/desks/registry.js'
import { VALID_PIPELINES, ADMIN_DESKS, ROUTABLE_DESKS, EDIT_KIND_DESKS } from '../../services/routing.util.js'
import { SESSION_AGENTS, CONTEXT_KINDS } from '../../services/session.util.js'

// The one desk registry (services/desks/registry.js). Five hand-kept lists derive from it now; these pin
// that each derived list is EXACTLY what it replaced, so the move changed no route, no gate and no prompt.

test("the pipelines a route may name: the seven it always was less Aether's (2026-11-18), Proteus's `technicals` (2026-11-12, gone 2026-11-21 — proteus-v2.md), and `reception`, back to Axl (2026-11-13)", () => {
    // Pythia's `strategy` left with her sleep (2026-11-28, `asleep` in the registry).
    // Argus's `scan` left with him (2026-11-28, forecast-view.md §7); Echo's `events` (2026-11-19) with Echo (2026-11-30);
    // the analyst's `research` with his desk (2026-12-05, prometheus-company-layer.md §11 step 6).
    assert.deepEqual([...VALID_PIPELINES].sort(), ['assist', 'portfolio', 'reception', 'trade'])
    assert.deepEqual([...PIPELINE_KEYS].sort(), [...VALID_PIPELINES].sort())
})

test('no admin-only desk: Pythia sleeps (2026-11-28; Aether went with the event board, 2026-11-18)', () => {
    assert.deepEqual([...ADMIN_DESKS], [])
    assert.deepEqual([...ADMIN_PIPELINE_KEYS], [])
})

test('the routable desks, IN PROMPT ORDER — assist, portfolio (Proteus no desk since 2026-11-21, Argus deleted 2026-11-28, Echo 2026-11-30, the analyst 2026-12-05)', () => {
    // buildRouteRule lists them in this order inside every desk's prompt; a reorder is a prompt change.
    assert.deepEqual(Object.keys(ROUTABLE_DESKS), ['assist', 'portfolio'])
    assert.deepEqual(Object.values(ROUTABLE_DESKS).map(d => d.agent), ['mentor', 'portfolio'])
    for (const d of Object.values(ROUTABLE_DESKS)) assert.ok(d.brand && d.does, d.agent)
    // All open. (Argus's `scan` — Mentor's only — was deleted 2026-11-28; Echo's `events` — nobody's — 2026-11-30.)
    assert.deepEqual(Object.fromEntries(Object.entries(ROUTABLE_DESKS).map(([k, d]) => [k, d.routedFrom])),
        { assist: null, portfolio: null })
})

test('the roles Axl ASKS (modes-and-builders.md M2): none — the analyst (askable 2026-11-21) went 2026-12-05, the event analyst 2026-11-30', async () => {
    const { SUBAGENTS, isSubagent } = await import('../../services/desks/registry.js')
    assert.deepEqual({ ...SUBAGENTS }, {})
    for (const a of ['axl', 'echo', 'mentor', 'portfolio', 'analyst', 'scanner', 'strategy', 'proteus', 'nobody']) assert.equal(isSubagent(a), false, a)
})

test('an <edit> reopens the two editable kinds at the desk that owns each — `scan` left with Argus’s lists (2026-11-09), `coverage` with the analyst\'s desk (2026-12-05)', () => {
    assert.deepEqual({ ...EDIT_KIND_DESKS }, { setup: 'assist', portfolio: 'portfolio' })
})

test('the session store speaks for every agent and seals onto every kind a desk produces', () => {
    // `scanner` left with Argus (2026-11-28), `echo` with Echo (2026-11-30).
    assert.deepEqual([...SESSION_AGENTS].sort(), ['analyst', 'axl', 'forecast', 'mentor', 'portfolio', 'strategy'])
    // `scan` left on 2026-11-09: Argus's single pick rides the chain to Mentor and produces no entity of its own.
    // `coverage` left on 2026-12-05 with the old coverage (prometheus-company-layer.md §11 step 6c).
    assert.deepEqual([...CONTEXT_KINDS].sort(), ['industry_view', 'portfolio', 'setup'])
    assert.equal(agentForKind('scan'), null)
    assert.deepEqual([...SESSION_AGENTS], [...AGENT_KEYS])
    assert.deepEqual([...CONTEXT_KINDS], [...ENTITY_KINDS])
})

test('history depth per desk is what each agent carried before the move', () => {
    const depth = Object.fromEntries(Object.values(DESKS).map(d => [d.agent, d.maxMessages]))
    // Argus (`scanner`, 10) was deleted on 2026-11-28, Echo (`echo`, 10) on 2026-11-30.
    assert.deepEqual(depth, { axl: 20, analyst: 8, mentor: 8, portfolio: 10, strategy: 8, forecast: 4 })
})

test('the admin desks talk in their own scope; everyone else in the one chat', () => {
    for (const d of Object.values(DESKS)) assert.equal(d.scope, d.admin ? d.agent : 'main', d.agent)
})

test('a route lands on the agent its desk enters at — every trade starts at Mentor, `trade` included', () => {
    assert.deepEqual(entryOf('trade'), { agent: 'mentor', state: null })
    assert.deepEqual(entryOf('assist'), { agent: 'mentor', state: null })
    assert.equal(entryOf('scan'), null)                // Argus's desk, deleted 2026-11-28
    assert.equal(entryOf('nowhere'), null)
})

// Argus (the stock picker) was deleted on 2026-11-28 (forecast-view.md §7) — his tests went with him.
test('a hand-back: none is left since Argus went (2026-11-28) — handBackOf answers null for every pair', () => {
    for (const [from, to] of [['mentor', 'scanner'], ['axl', 'mentor'], ['mentor', 'analyst'], ['portfolio', 'analyst']]) {
        assert.equal(handBackOf(from, to), null, `${from} → ${to}`)
    }
})

test('lookups: agent at a desk, agent for a kind, entry for an agent', () => {
    assert.equal(agentAtDesk('assist'), 'mentor')
    assert.equal(agentAtDesk('trade'), null)          // a composite names no one agent
    assert.equal(agentForKind('portfolio'), 'portfolio')
    assert.equal(agentForKind('coverage'), null)      // the old coverage, 2026-12-05
    assert.equal(agentForKind('call'), null)          // deleted 2026-11-10
    assert.equal(deskOf('axl').desk, null)
    assert.equal(deskOf('zeus'), null)
})

test('the analyst\'s desk is RETIRED (2026-12-05): his key stays for old messages and his work\'s lines, but he never speaks, is never mentioned, never holds the floor', async () => {
    const d = deskOf('analyst')
    assert.deepEqual([d.retired, d.routable, d.editable, d.desk, d.askable], [true, false, false, null, undefined])
    const { canSpeak } = await import('../../services/desks/sessionTurn.js')
    assert.equal(canSpeak('analyst', { scope: 'main' }, { role: 'admin' }), false)
    assert.equal(canSpeak('mentor', { scope: 'main' }, { role: 'trader' }), true)
    const { parseMention } = await import('../../services/session.util.js')
    assert.equal(parseMention('@analyst how is NVDA?'), null, 'plain words to Axl')
    assert.equal(parseMention('@prometheus how is NVDA?'), null)
    assert.equal(parseMention('@trader NVDA long').agent, 'mentor')
    const { DESK_DEFS } = await import('../../services/desks/index.js')
    assert.equal(DESK_DEFS.analyst, undefined, 'no desk runs: a press or a turn for him answers invalid_agent')
})
