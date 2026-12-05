import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    toTimelineMessage, segmentOf, cutContent, toContextMessages, capSealed, sessionTitle,
    MAX_CONTENT_CHARS, MAX_SEALED_MESSAGES, isScope,
} from '../../services/session.util.js'

// The unified chat's pure helpers (services/session.util.js). The rule they carry: the SESSION is the
// whole chat the user sees; a CONTEXT is one agent's own memory — and segmentOf is the line between them.

const msg = (agent, role, content, extra = {}) => ({ agent, role, kind: 'msg', content, ...extra })

// ── a timeline message ──────────────────────────────────────────────────────

test('a valid message is normalized: agent, role, kind, text, ref, to, timestamp', () => {
    const { message } = toTimelineMessage(msg('mentor', 'user', 'long NVDA'), 1000)
    assert.deepEqual(message, { agent: 'mentor', role: 'user', kind: 'msg', content: 'long NVDA', ref: null, to: null, at: 1000 })
})

test('an unknown agent, role or kind is refused', () => {
    assert.match(toTimelineMessage(msg('zeus', 'user', 'x')).error, /invalid agent/)
    assert.match(toTimelineMessage(msg('axl', 'system', 'x')).error, /role/)
    assert.match(toTimelineMessage({ ...msg('axl', 'user', 'x'), kind: 'nope' }).error, /invalid kind/)
    assert.match(toTimelineMessage(null).error, /object/)
})

test('a hand-off must name who receives it; `to` is dropped on anything else', () => {
    assert.match(toTimelineMessage({ agent: 'portfolio', role: 'assistant', kind: 'handoff', content: 'cover' }).error, /receiving agent/)
    const ok = toTimelineMessage({ agent: 'portfolio', role: 'assistant', kind: 'handoff', content: 'cover', to: 'analyst' })
    assert.equal(ok.message.to, 'analyst')
    assert.equal(toTimelineMessage(msg('axl', 'user', 'hi', { to: 'mentor' })).message.to, null)
})

test('an empty ordinary turn is refused; a card or seal line may carry no text', () => {
    assert.match(toTimelineMessage(msg('axl', 'user', '   ')).error, /non-empty/)
    assert.equal(toTimelineMessage({ agent: 'mentor', role: 'assistant', kind: 'sealed', content: '', ref: { kind: 'setup', id: 's1' } }).error, undefined)
})

test('an over-long message is CUT with a marker, never refused — the user’s words still land', () => {
    const long = 'x'.repeat(MAX_CONTENT_CHARS + 500)
    const out = cutContent(long)
    assert.equal(out.length, MAX_CONTENT_CHARS)
    assert.match(out, /cut: message too long/)
    assert.equal(cutContent('short'), 'short')
    assert.equal(cutContent(42), '')
})

// ── the segment — one agent's context ───────────────────────────────────────

test('an agent’s segment is its own turns and the hand-offs addressed to it — never another agent’s', () => {
    const timeline = [
        msg('axl', 'user', 'I want to invest'),
        msg('axl', 'assistant', 'Atlas, then'),
        msg('portfolio', 'user', 'growth, mid-cap'),
        msg('portfolio', 'assistant', 'mandate drafted'),
        { agent: 'portfolio', role: 'assistant', kind: 'handoff', content: 'Research semis', to: 'analyst' },
        msg('analyst', 'assistant', '8 names'),
        { agent: 'analyst', role: 'assistant', kind: 'handoff', content: 'Trade these', to: 'mentor' },
        { agent: 'mentor', role: 'assistant', kind: 'card', content: 'AMD setup filled' },
    ]
    assert.deepEqual(segmentOf(timeline, 'analyst').map(m => m.content), ['Research semis', '8 names', 'Trade these'])
    assert.deepEqual(segmentOf(timeline, 'portfolio').map(m => m.content), ['growth, mid-cap', 'mandate drafted', 'Research semis'])
    // A card row left from the reverted card mirror (2026-10-18) is part of no agent's conversation.
    assert.deepEqual(segmentOf(timeline, 'mentor').map(m => m.content), ['Trade these'])
    assert.deepEqual(segmentOf(null, 'axl'), [])
})

// ── sealing ─────────────────────────────────────────────────────────────────

test('sealed messages keep role + text + time, and only real turns', () => {
    const out = toContextMessages([
        { role: 'user', content: 'hi', at: 5 }, { role: 'system', content: 'x' }, { role: 'assistant', content: '  ' }, null,
        { role: 'assistant', content: 'yo' },
    ], 9)
    assert.deepEqual(out, [{ role: 'user', content: 'hi', at: 5 }, { role: 'assistant', content: 'yo', at: 9 }])
})

test('a sealed context keeps its newest messages', () => {
    const many = Array.from({ length: MAX_SEALED_MESSAGES + 5 }, (_, i) => ({ i }))
    const kept = capSealed(many)
    assert.equal(kept.length, MAX_SEALED_MESSAGES)
    assert.equal(kept[0].i, 5)
})

// ── titles and scopes ───────────────────────────────────────────────────────

test('a session is titled by its first user message, cut for a list row', () => {
    assert.equal(sessionTitle([{ role: 'assistant', content: 'Hi' }, { role: 'user', content: '  trade NVDA  ' }]), 'trade NVDA')
    assert.equal(sessionTitle([{ role: 'user', content: 'y'.repeat(200) }]).length, 80)
    assert.equal(sessionTitle([]), 'Untitled')
})

test('the scopes are the one chat and the admin desk', () => {
    for (const s of ['main', 'strategy']) assert.equal(isScope(s), true)
    for (const s of ['', 'mentor', 'aether', null, undefined]) assert.equal(isScope(s), false)
})

test('a reply keeps the tools it was written from — strings only, deduplicated, capped; never on a user turn (Roy, 2026-11-13)', async () => {
    const { toTimelineMessage, toolTrace, MAX_TOOL_TRACE } = await import('../../services/session.util.js')
    assert.deepEqual(toolTrace(['get_company_view NVDA', ' get_company_view NVDA ', '', null, 7, 'get_chart NVDA']), ['get_company_view NVDA', 'get_chart NVDA'])
    assert.equal(toolTrace(Array.from({ length: 50 }, (_, i) => `t${i}`)).length, MAX_TOOL_TRACE)
    assert.deepEqual(toolTrace('get_chart'), [])
    const reply = toTimelineMessage({ agent: 'analyst', role: 'assistant', content: 'x', tools: ['get_company_view NVDA'] }, 1)
    assert.deepEqual(reply.message.tools, ['get_company_view NVDA'])
    assert.equal('tools' in toTimelineMessage({ agent: 'analyst', role: 'assistant', content: 'x', tools: [] }, 1).message, false, 'no tools → no field')
    assert.equal('tools' in toTimelineMessage({ agent: 'analyst', role: 'user', content: 'x', tools: ['a'] }, 1).message, false)
})

test('"@role, …" reaches that role — full roles first, so "@event analyst" is never "@analyst"; the old names still work (one-axl.md)', async () => {
    const { parseMention } = await import('../../services/session.util.js')
    assert.deepEqual(parseMention('@trader, build NVDA'), { agent: 'mentor', text: 'build NVDA' })
    assert.deepEqual(parseMention('@Portfolio Manager: rebalance'), { agent: 'portfolio', text: 'rebalance' })
    assert.equal(parseMention('@event analyst who does it reach?'), null, 'Echo (the event analyst) was deleted on 2026-11-30 — and never the analyst')
    assert.equal(parseMention('@technical analyst how does TSLA trade?'), null, 'no technical analyst since 2026-11-21 — and never the analyst')
    assert.equal(parseMention('@analyst is it cheap?'), null, "the analyst's desk went 2026-12-05 — plain words to Axl")
    assert.equal(parseMention('@stock picker find me one'), null, 'Argus (the stock picker) was deleted on 2026-11-28')
    assert.deepEqual(parseMention('@mentor go'), { agent: 'mentor', text: 'go' }, 'the internal key still works')
    assert.equal(parseMention('@manager hi'), null, 'a word that is not a role on its own')
    assert.equal(parseMention('hi @trader'), null, 'only at the start')
})
