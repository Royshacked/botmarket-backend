import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { makeSessionService } from '../../services/session.service.js'
import { makeAskSpecialist, composeQuestion, routeNote } from '../../services/desks/subagent.js'
import { buildConversation } from '../../services/desks/context.js'
import { segmentOf } from '../../services/session.util.js'
import { specialistHint } from '../../services/desks/axl.desk.js'
import { isToolError, toolErrorText } from '../../services/toolResult.util.js'

// Axl's subagents (docs/design/modes-and-builders.md §3): the roles Axl asks answer INSIDE Axl's turn — as themselves, kept
// as their own rows, the floor never moving. The event analyst was the one true subagent until Echo was deleted
// (2026-11-30), the analyst the one askable builder until his desk went (2026-12-05). NO role is askable now — the
// mechanism stays for the next, so these tests ask a STUB under the analyst's old key (`roles`).

const user = { _id: 'u1', role: 'user' }
const ROLES = { research_analyst: 'analyst' }

function rig(deskImpl) {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const runs = [], frames = []
    const desks = {
        analyst: { agent: 'analyst', ask: async (args) => { runs.push(args); return deskImpl(args) } },
    }
    const ask = makeAskSpecialist({ sessions, desks, roles: ROLES })
    const emit = (type, data, as) => frames.push({ type, data, as })
    return { sessions, ask, runs, frames, emit }
}

test('composeQuestion: the ask, every company BY NAME, what is already known', () => {
    const q = composeQuestion({ question: 'Does the IPO affect other companies?', companies: [{ ticker: 'ant', name: 'Anthropic' }, { ticker: 'NVDA', name: '' }], context: 'Priced at $83, opened near $110.' })
    assert.equal(q, 'Does the IPO affect other companies?\n\nCompanies: ANT (Anthropic), NVDA.\n\nWhat is already known: Priced at $83, opened near $110.')
    assert.equal(composeQuestion({ question: 'Heatwave — who gains?', companies: [] }), 'Heatwave — who gains?')
})

// ONE VOICE (axl-one-voice.md §5, 2026-11-21): the answer is Axl's material — hidden, its tokens never streamed; Axl writes.
test('the analyst\'s answer is Axl\'s material: its question and answer hidden in its segment, no tokens on screen, Axl told to write it', async () => {
    const { sessions, ask, runs, frames, emit } = rig(({ common }) => {
        common.onToken('Broadcom scores 9.')
        common.onToolStart('get_coverage')
        return { reply: 'Broadcom scores 9.' }
    })
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.setFloor({ sessionId: s.sessionId, userId: 'u1', agent: 'axl' })
    await sessions.append({ sessionId: s.sessionId, userId: 'u1', message: { agent: 'axl', role: 'user', content: 'does the ANT ipo affect others?' } })
    const out = await ask({ user, sessionId: s.sessionId, emit })({ specialist: 'research_analyst', question: 'Does the ANT IPO reach other companies?', companies: [{ ticker: 'ANT', name: 'Anthropic' }] })

    assert.match(out, /^THE ANALYST'S ANSWER — your MATERIAL; nothing of it is on screen\. Write the answer yourself/)
    assert.match(out, /--- the analyst's answer ---\nBroadcom scores 9\./)
    // It read the question with the company named; only its tool status reached the screen, as Axl's working.
    const conv = runs[0].common.messages
    assert.match(conv.at(-1).content, /Companies: ANT \(Anthropic\)\./)
    assert.deepEqual(frames.map(f => `${f.type}:${f.as}`), ['status:undefined'])
    const rows = await sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })
    const [, q, a] = rows
    assert.deepEqual([q.agent, q.role, q.ref], ['analyst', 'user', { opening: true, via: 'axl' }])
    assert.deepEqual([a.agent, a.role, a.content, a.ref], ['analyst', 'assistant', 'Broadcom scores 9.', { via: 'axl', material: true }])
    assert.deepEqual(a.tools, ['get_coverage'])
    // The floor did not move.
    assert.equal((await sessions.get({ sessionId: s.sessionId, userId: 'u1' })).floor, 'axl')
})

test("Axl's next turn reads the answer, labelled as the role's; the role's own next turn reads its whole exchange", async () => {
    const { sessions, ask, emit } = rig(() => ({ reply: 'TSM is a layer-3 supplier, score 8.' }))
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.append({ sessionId: s.sessionId, userId: 'u1', message: { agent: 'axl', role: 'user', content: 'and the suppliers?' } })
    await ask({ user, sessionId: s.sessionId, emit })({ specialist: 'research_analyst', question: 'Which suppliers does the ANT IPO reach?', companies: [{ ticker: 'ANT', name: 'Anthropic' }] })
    const rows = await sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })

    const axl = buildConversation({ messages: rows, agent: 'axl' })
    assert.deepEqual(axl.map(m => m.role), ['user', 'assistant'])
    assert.equal(axl[1].content, "[The analyst's answer, shown to the user as written:]\nTSM is a layer-3 supplier, score 8.")
    // The store's own query agrees with the pure filter.
    const viaStore = await sessions.messagesForAgent({ sessionId: s.sessionId, userId: 'u1', agent: 'axl', afterSeq: 0 })
    assert.deepEqual(viaStore.map(m => m.seq), segmentOf(rows, 'axl').map(m => m.seq))

    const analyst = buildConversation({ messages: rows, agent: 'analyst' })
    assert.deepEqual(analyst.map(m => m.role), ['user', 'assistant'])
    assert.match(analyst[0].content, /Which suppliers/)
})

test('a hand-back ("not mine") and an offer to take the user to a builder come back to Axl as words — nobody moves', async () => {
    assert.match(routeNote({ route: 'reception', opening: 'show me the hotlist' }, 'analyst'), /says this question is not its own \("show me the hotlist"\) — answer it yourself/)
    assert.match(routeNote({ route: 'assist', routeSymbol: 'FN', opening: 'Build a trade on FN.' }, 'analyst'),
        /offered to take the user to the trader on FN: "Build a trade on FN\."\. Only if that is what the user asked for, end your reply with that route \(<route>assist FN<\/route>/)
    assert.equal(routeNote({ reply: 'x' }, 'analyst'), '')

    const { sessions, ask, emit } = rig(() => ({ reply: '', route: 'reception', opening: 'show me the hotlist' }))
    const s = await sessions.getActive({ userId: 'u1' })
    const out = await ask({ user, sessionId: s.sessionId, emit })({ specialist: 'research_analyst', question: 'show me the hotlist', companies: [] })
    assert.match(out, /not its own/)
    const rows = await sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })
    assert.equal(rows.filter(r => r.role === 'assistant').length, 0, 'a wordless hand-back writes no row')
})

test('a chart a specialist drew stays on screen: its own Axl row, outside the hidden material', async () => {
    const { sessions, ask, emit } = rig(({ common }) => { common.onChart({ symbol: 'TSLA', timeframe: 'day' }); return { reply: 'The recall reaches TSLA as a customer.' } })
    const s = await sessions.getActive({ userId: 'u1' })
    await ask({ user, sessionId: s.sessionId, emit })({ specialist: 'research_analyst', question: 'Who does the battery recall reach?', companies: [{ ticker: 'TSLA', name: 'Tesla' }] })
    const rows = await sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })
    assert.deepEqual([rows.at(-2).agent, rows.at(-2).ref], ['analyst', { via: 'axl', material: true }])
    assert.deepEqual([rows.at(-1).agent, rows.at(-1).content, rows.at(-1).ref], ['axl', "Here's the TSLA daily chart.", { chart: { ticker: 'TSLA', timeframe: 'day' } }])
})

test('refused before anything runs: an unknown specialist, no question, no companies; a failure is said, never thrown', async () => {
    const { sessions, ask, runs, emit } = rig(() => { throw new Error('model down') })
    const s = await sessions.getActive({ userId: 'u1' })
    const a = ask({ user, sessionId: s.sessionId, emit })
    for (const [args, re] of [
        [{ specialist: 'trader', question: 'x', companies: [] }, /specialist must be one of: research_analyst$/],
        [{ specialist: 'research_analyst', question: ' ', companies: [] }, /question is required/],
        [{ specialist: 'research_analyst', question: 'x' }, /companies is required/],
    ]) {
        const r = await a(args)
        assert.ok(isToolError(r)); assert.match(toolErrorText(r), re)
    }
    assert.equal(runs.length, 0)
    const failed = await a({ specialist: 'research_analyst', question: 'x', companies: [] })
    assert.ok(isToolError(failed)); assert.match(toolErrorText(failed), /the analyst failed \(model down\) — say so/)
})

test("Axl's summary fold keeps who said it: the specialist's answer is labelled as its, not the desk's", async () => {
    const { makeSummarizer } = await import('../../services/desks/summarize.js')
    let sent = null
    const summarize = makeSummarizer({ once: async ({ user }) => { sent = user; return 'ok' }, record: async () => {} })
    await summarize({ userId: 'u1', agent: 'axl', turns: [
        { agent: 'axl', role: 'user', kind: 'msg', content: 'does the ANT IPO reach others?' },
        { agent: 'analyst', role: 'assistant', kind: 'msg', content: 'Broadcom scores 9.', ref: { via: 'axl' } },
        { agent: 'axl', role: 'assistant', kind: 'msg', content: 'Ask about any name on the map.' },
    ] })
    assert.match(sent, /USER: does the ANT IPO reach others\?\nANALYST \(asked by the desk\): Broadcom scores 9\.\nDESK: Ask about any name on the map\./)
})

test("Axl's desk turns `via` into the hint: a subagent's role only", () => {
    assert.equal(specialistHint('echo'), null, 'Echo, the event analyst, was deleted on 2026-11-30')
    assert.equal(specialistHint('analyst'), null, 'an askable builder is no subagent')
    assert.equal(specialistHint('proteus'), null, 'Proteus is no subagent since 2026-11-21 (proteus-v2.md)')
    assert.equal(specialistHint('scanner'), null)
    assert.equal(specialistHint(undefined), null)
})

// The ANALYST is a builder Axl may also ASK (Roy, 2026-11-21: "how is NVDA for investment" is his, not Axl's): the question
// goes to his `ask` — never his build's `run` — with the question's companies, and his build state is not touched.
test('the analyst, asked: his ask answers (not his build), with the companies; the floor and his mode stay', async () => {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const asked = [], built = []
    const desks = { analyst: { agent: 'analyst', run: async (a) => { built.push(a); return { reply: 'a build' } }, ask: async (a) => { asked.push(a); return { reply: 'Strong buy, because Blackwell is sold out.' } } } }
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.setFloor({ sessionId: s.sessionId, userId: 'u1', agent: 'axl' })
    const out = await makeAskSpecialist({ sessions, desks, roles: ROLES })({ user, sessionId: s.sessionId, emit: () => {} })({ specialist: 'research_analyst', question: 'How is NVDA for investment?', companies: [{ ticker: 'NVDA', name: 'NVIDIA' }] })
    assert.match(out, /^THE ANALYST'S ANSWER — your MATERIAL/)
    assert.equal(built.length, 0)
    assert.deepEqual(asked[0].asked.companies, [{ ticker: 'NVDA', name: 'NVIDIA' }])
    const rows = await sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })
    assert.deepEqual([rows.at(-1).agent, rows.at(-1).content, rows.at(-1).ref], ['analyst', 'Strong buy, because Blackwell is sold out.', { via: 'axl', material: true }])
    const after = await sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    assert.equal(after.floor, 'axl')
    assert.equal(after.agentState?.analyst ?? null, null)
})

test('no role is askable since 2026-12-05: the real tool refuses every specialist, and Axl is not offered it', async () => {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const s = await sessions.getActive({ userId: 'u1' })
    const r = await makeAskSpecialist({ sessions })({ user, sessionId: s.sessionId, emit: () => {} })({ specialist: 'research_analyst', question: 'x', companies: [] })
    assert.ok(isToolError(r)); assert.match(toolErrorText(r), /specialist must be one of: $/)
    const { toolsForUser } = await import('../../services/agents/axl.agent.service.js')
    assert.equal(toolsForUser('u1').some(t => t.name === 'ask_specialist'), false)
})
