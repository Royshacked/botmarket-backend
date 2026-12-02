import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { makeSessionService } from '../../services/session.service.js'
import { makeChainRunner } from '../../services/chain/runner.js'
import { receiverOf, briefFor } from '../../services/chain/contracts.js'
import { KIND, makeArtifact } from '../../services/chain/artifact.js'
import { decisionFor, emitted } from '../../services/chain/rules.js'

// The chain runner (plan phase 5c): after every turn — hand on what was emitted, stop at the user's
// call, ask before taking over an agent's own work, cap the automatic steps, pause on an interjection,
// and pause-and-ask after a restart. On memDb, with a recording stand-in for the queued-turn runner.

function rig({ maxSteps, covered = ['NVDA'] } = {}) {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const roles = { admin1: 'admin' }
    // The seal — recorded, no database behind it. (Argus's list save before a research run left on 2026-11-09 with
    // his lists; its two tests live in git history, the runner branch they drove is gone.)
    const seals = []
    const sealing = { sealFromSession: async (a) => { seals.push(a); return { sealed: 1 } }, openForEdit: async () => ({ agent: 'x' }) }
    const runner = makeChainRunner({ sessions, loadUser: async (id) => ({ _id: id, role: roles[id] ?? 'trader' }), isCovered: async (t) => covered.includes(t), sealing, ...(maxSteps ? { maxSteps } : {}) })
    const queued = []
    runner.bindRunQueued(async (args) => { queued.push(args); return {} })
    return { sessions, runner, queued, seals }
}
const user = { _id: 'u1', role: 'user' }
const rows = (sessions, s) => sessions.messagesSince({ sessionId: s.sessionId, userId: 'u1' })
const header = (sessions, s) => sessions.get({ sessionId: s.sessionId, userId: 'u1' })

// A hand-off to Mentor through the runner's hop — the Prometheus read on the name he is building. These tests drove the
// chain's mechanics (decision card, busy, step cap) through Argus's single pick until he was deleted on 2026-11-28
// (forecast-view.md §7); the read is the hand-off to Mentor that is left. `chain` defaults to the session's, else a
// fresh one started by the analyst (not Mentor: a chain Mentor started ends on his decision instead of carding it).
async function readHanded({ sessions, runner }, s, chain = null) {
    const session = await sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    const art = makeArtifact({
        kind: KIND.PROMETHEUS_READ, from: { agent: 'analyst', label: 'Analyst' },
        items: [{ ticker: 'NVDA', horizon: 'swing', kind: 'coverage', state: 'ready', facts: 'Reclaiming the 50-day.', against: false }],
    })
    const live = session.chain && session.chain.status !== 'done' ? session.chain : null
    await runner._hop({ user, session, chain: chain ?? live ?? { id: 'c0', status: 'running', origin: 'analyst', steps: 0 }, art, from: 'analyst' })
}

// Argus (the stock picker) was deleted on 2026-11-28 (forecast-view.md §7) — his tests went with him.

test('a read handed to Mentor: a hand-off message, the floor, the chain step, Mentor\'s turn queued with the brief', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await readHanded(r, s)
    const [hand] = await rows(r.sessions, s)
    assert.equal(hand.kind, 'handoff')
    assert.equal(hand.agent, 'analyst')
    assert.equal(hand.to, 'mentor')
    assert.equal(hand.content, 'The analyst\'s read on NVDA for the swing trade is in: Reclaiming the 50-day. Check the trade against it and carry on building.')
    const h = await header(r.sessions, s)
    assert.equal(h.floor, 'mentor')
    assert.equal(h.chain.status, 'running')
    assert.equal(h.chain.steps, 1)
    assert.equal(h.agentState.mentor.chainId, h.chain.id)
    assert.equal(r.queued[0].agent, 'mentor')
    assert.equal(r.queued[0].origin, 'chain')
    assert.equal(r.queued[0].text, null)
})

test('inside a chain, the receiver needing the user stops it with a decision card', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await readHanded(r, s)
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { payload: { reply: 'Long or short?', gate: { stage: 'opening' } } } })
    const last = (await rows(r.sessions, s)).at(-1)
    assert.equal(last.kind, 'decision')
    assert.equal(last.agent, 'mentor')
    assert.equal((await header(r.sessions, s)).chain.status, 'waiting')
    assert.equal(r.queued.length, 1, 'nothing else ran')
})

test('outside a chain, a decision with no choice adds nothing — the desk’s own card carries it', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'user', out: { payload: { reply: 'x', gate: { stage: 'spans' } } } })
    assert.equal((await rows(r.sessions, s)).length, 0)
})

test('a research run Atlas started hands what came back to Atlas; one the user started just ends', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const art = makeArtifact({ kind: KIND.CANDIDATE_LIST, items: [{ ticker: 'NVDA' }], context: { queued: true, sector: 'Semis' } })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: {
        id: 'c1', status: 'awaiting', origin: 'portfolio', steps: 1, queue: { artifact: art, index: 0 }, awaiting: { agent: 'analyst', choices: ['next'] },
    } })
    await r.runner.resume({ user, sessionId: s.sessionId, choice: 'next' })
    const hand = (await rows(r.sessions, s)).at(-1)
    assert.equal(hand.to, 'portfolio')
    assert.equal(hand.content, 'Coverage is in for NVDA (Semis). Build from it.')
})

test('BUSY: the chain asks before taking over an agent’s own unsealed work; "set it aside" proceeds', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { draft: { asset: 'AMD' } } })
    await readHanded(r, s)
    const ask = (await rows(r.sessions, s)).at(-1)
    assert.equal(ask.agent, 'axl')
    assert.match(ask.content, /^There is other unsaved work with the trader/)
    assert.deepEqual(ask.ref.choices.map(c => c.id), ['finish', 'aside'])
    assert.equal(r.queued.length, 0)
    await r.runner.resume({ user, sessionId: s.sessionId, choice: 'aside' })
    assert.equal(r.queued.at(-1).agent, 'mentor')
    assert.equal((await header(r.sessions, s)).agentState.mentor.draft, null, 'the AMD work was set aside for the chain')
})

test('the step cap asks "keep going?" instead of running forever', async () => {
    const r = rig({ maxSteps: 1 })
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c1', status: 'running', origin: 'analyst', steps: 1 } })
    await readHanded(r, s)
    const ask = (await rows(r.sessions, s)).at(-1)
    assert.deepEqual(ask.ref.choices.map(c => c.id), ['more'])
    await r.runner.resume({ user, sessionId: s.sessionId, choice: 'more' })
    assert.equal(r.queued.at(-1).agent, 'mentor')
})

// (Continue picking the chain up again needed a reply that emits — Argus's pick was the one; since 2026-11-28 none does.)
test('a user interjection pauses the chain after the turn in flight', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c1', status: 'running', origin: 'axl', steps: 1 } })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'analyst', state: { chainId: 'c1' } })
    await r.runner.requestPause({ user, sessionId: s.sessionId })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'analyst', origin: 'chain', out: { payload: { reply: 'NVDA reads well' } } })
    const ask = (await rows(r.sessions, s)).at(-1)
    assert.match(ask.content, /^Paused while you spoke/)
    assert.equal(r.queued.length, 0)
    assert.equal((await header(r.sessions, s)).chain.status, 'waiting', 'nothing to continue: no artifact was emitted')
})

test('a stopped chain turn pauses the chain; a route ends it', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c1', status: 'running', origin: 'axl', steps: 1 } })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { stopped: true } })
    assert.equal((await header(r.sessions, s)).chain.status, 'paused')
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c2', status: 'running', origin: 'axl', steps: 1 } })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { payload: { reply: 'to the analyst', route: 'research' } } })
    assert.equal((await header(r.sessions, s)).chain.status, 'done')
})

test('after a restart the sweep pauses a running chain and asks; Continue re-runs the step that was cut off', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: {
        id: 'c1', status: 'running', origin: 'analyst', steps: 1, current: { to: 'mentor', input: { seed: { ticker: 'NVDA' } }, step: 1 },
    } })
    assert.equal(await r.runner.sweep(), 1)
    const ask = (await rows(r.sessions, s)).at(-1)
    assert.equal(ask.content, 'I was interrupted — continue?')
    assert.equal(ask.agent, 'mentor')
    assert.equal((await header(r.sessions, s)).chain.status, 'paused')
    await r.runner.resume({ user, sessionId: s.sessionId, choice: 'continue' })
    assert.equal(r.queued.at(-1).agent, 'mentor')
    assert.equal(r.queued.at(-1).input.seed.ticker, 'NVDA')
})

test('a tap that is not on offer is refused', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    assert.deepEqual(await r.runner.resume({ user, sessionId: s.sessionId, choice: 'research' }), { reason: 'no_such_choice' })
})

// ── the tables and the briefs ───────────────────────────────────────────────

test('receivers: a read → Mentor, a queue → Prometheus, a coverage set → Atlas; an unqueued list → nobody (Argus deleted 2026-11-28)', () => {
    assert.equal(receiverOf(makeArtifact({ kind: KIND.PROMETHEUS_READ, items: [{ ticker: 'X' }] })), 'mentor')
    assert.equal(receiverOf(makeArtifact({ kind: KIND.CANDIDATE_LIST, items: [{ ticker: 'X' }] })), null)
    assert.equal(receiverOf(makeArtifact({ kind: KIND.CANDIDATE_LIST, items: [{ ticker: 'X' }], context: { queued: true } })), 'analyst')
    assert.equal(receiverOf(makeArtifact({ kind: KIND.COVERAGE_SET })), 'portfolio')
    assert.throws(() => makeArtifact({ kind: 'mandate' }), /unknown artifact kind/)
})

test('Atlas’s brief says what did NOT come back, not just what did', () => {
    const b = briefFor(makeArtifact({ kind: KIND.COVERAGE_SET, items: [], context: { unfilled: ['Utilities'], declined: [{ ticker: 'SO', sector: 'Utilities' }] } }))
    assert.match(b.text, /^No coverage was initiated on this run\. These sleeves came back with NOTHING screened: Utilities\. Screened but NOT researched/)
})

test('no reply emits since Argus went (2026-11-28); a decision table row per desk', () => {
    assert.equal(emitted('scanner', { argus_pick: { ticker: 'NVDA' } }, { handoff: true }), null)
    assert.ok(decisionFor('portfolio', { plan: {} }, null))
    assert.ok(decisionFor('mentor', { setup: {}, readiness: { ready: true } }, null))
    assert.equal(decisionFor('mentor', { setup: {}, readiness: { ready: false } }, null), null)
    assert.equal(decisionFor('axl', { reply: 'hi' }, null), null)
})

// ── a sleeve settling into the chain (plan phase 5d) ────────────────────────

test('a settled sleeve becomes the portfolio manager’s line, then the coverage is handed to Atlas — saying what did not come back', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const sleeve = { userId: 'u1', sessionId: s.sessionId, sector: 'Utilities', school: 'income' }
    const taken = await r.runner.sleeveSettled(sleeve, { covered: ['SO'], passed: ['DUK'], failed: [], unresolved: [], screened: 12 })
    assert.equal(taken, true)
    const [line, hand] = await rows(r.sessions, s)
    assert.equal(line.agent, 'portfolio')   // Argus's until he was deleted, 2026-11-28
    assert.equal(line.content, 'Screened 12 for the Utilities sleeve (income) → 1 now in coverage: SO; 1 passed on (no edge).')
    assert.equal(hand.to, 'portfolio')
    assert.match(hand.content, /^Coverage is in for SO \(Utilities\)\. Build from it\. Screened but NOT researched/)
    assert.equal((await header(r.sessions, s)).chain.origin, 'portfolio')
    assert.equal(r.queued.at(-1).agent, 'portfolio')
})

test('an INDUSTRY sleeve settles under its industry and code — Atlas places by the sub-industry (2026-10-19)', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const sleeve = { userId: 'u1', sessionId: s.sessionId, sector: 'Information Technology', industry: 'Semiconductors', industryCode: '45301020', school: 'quality-value' }
    await r.runner.sleeveSettled(sleeve, { covered: [], passed: ['TINY'], failed: [], unresolved: [], screened: 4 })
    const [line, hand] = await rows(r.sessions, s)
    assert.equal(line.content, 'Screened 4 for the Semiconductors (45301020) sleeve (quality-value) → none came into coverage (1 passed on (no edge)).')
    // A name passed on is DECLINED, not "nothing screened" (the talk-first drive, 2026-12-02).
    assert.doesNotMatch(hand.content, /NOTHING screened/)
    assert.match(hand.content, /Screened but NOT researched \(no coverage initiated\): TINY \(Semiconductors \(45301020\)\)\./)
    assert.match(hand.content, /give me the choice/)
})

test('"Decide for me" rides the build into the hand-back: Atlas chooses — the ETF or reallocation — and does not ask (2026-12-02)', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { build: { id: 'b1', status: 'building', decide: true } } })
    await r.runner.sleeveSettled({ userId: 'u1', sessionId: s.sessionId, sector: null, industry: 'nuclear power theme', school: 'quality-value' },
        { covered: [], passed: ['PLUG'], failed: [], unresolved: [], screened: 3 })
    const [, hand] = await rows(r.sessions, s)
    assert.match(hand.content, /The user said "Decide for me": choose yourself/)
    assert.doesNotMatch(hand.content, /give me the choice/)
})

test('a NAMED sleeve whose names were all covered already: named by its note, READY — never "the null sleeve", never unfilled (Milestone A drive)', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.runner.sleeveSettled({ userId: 'u1', sessionId: s.sessionId, sector: null, industry: 'nuclear power theme', school: 'quality-value' },
        { covered: [], passed: [], failed: [], unresolved: [], screened: 8, alreadyCovered: 8 })
    const [line, hand] = await rows(r.sessions, s)
    assert.equal(line.content, 'Screened 8 for the nuclear power theme sleeve (quality-value) → all 8 already in coverage — nothing new to research.')
    assert.match(hand.content, /^Every name screened for nuclear power theme was ALREADY in coverage — nothing new was researched\. Build those sleeves from get_coverage now; where fewer than about three pass the mandate's school, the sleeve takes its ETF \(A NAME OR AN ETF\) — do not screen it again\.$/)
    const r2 = rig()
    const s2 = await r2.sessions.getActive({ userId: 'u1' })
    await r2.runner.sleeveSettled({ userId: 'u1', sessionId: s2.sessionId, sector: null }, { covered: [], passed: [], failed: [], unresolved: [], screened: 0 })
    const [line2, hand2] = await rows(r2.sessions, s2)
    assert.match(line2.content, /^Screened 0 for the named names sleeve → none came into coverage./)
    assert.match(hand2.content, /NOTHING screened: named names\./)
})

test('a hand-back queued WHILE its build builds names the build — so it runs only while that build still builds, and a Dismiss stops it (the talk-first drive, 2026-12-02)', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { build: { id: 'b7', status: 'building' } } })
    await r.runner.sleeveSettled({ userId: 'u1', sessionId: s.sessionId, sector: 'Utilities', school: null }, { covered: ['SO'], passed: [], failed: [], unresolved: [], screened: 1 })
    const q = r.queued.at(-1)
    assert.equal(q.input.buildId, 'b7')
    assert.equal(q.input.handBack, true)
    assert.match(q.turnId, /^build_b7_/, 'named for the build — Dismiss stops it')
    // A hand-back with no build behind it is an ordinary chain turn.
    const r2 = rig()
    const s2 = await r2.sessions.getActive({ userId: 'u1' })
    await r2.runner.sleeveSettled({ userId: 'u1', sessionId: s2.sessionId, sector: 'Utilities', school: null }, { covered: ['SO'], passed: [], failed: [], unresolved: [], screened: 1 })
    assert.equal(r2.queued.at(-1).input.handBack, undefined)
})

test('a sleeve that settles after its build is READY: its line only — no turn rebuilds the plan behind the summary (2026-12-02)', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { build: { id: 'b1', status: 'ready' } } })
    const before = r.queued.length
    assert.equal(await r.runner.sleeveSettled({ userId: 'u1', sessionId: s.sessionId, sector: 'Utilities', school: null }, { covered: ['SO'], passed: [], failed: [], unresolved: [], screened: 1 }), true)
    const msgs = await rows(r.sessions, s)
    assert.equal(msgs.length, 1)
    assert.match(msgs[0].content, /now in coverage: SO/)
    assert.equal(r.queued.length, before, 'no turn')
})

test('a sleeve whose session is gone is declined — the caller posts the card instead', async () => {
    const r = rig()
    assert.equal(await r.runner.sleeveSettled({ userId: 'u1', sessionId: 'nope', sector: 'X' }, { covered: [], passed: [], failed: [], unresolved: [], screened: 0 }), false)
})

test('a chain step the server starts on its own acts as the user WITH their role (an admin keeps admin reach)', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'admin1' })
    await r.runner.sleeveSettled({ userId: 'admin1', sessionId: s.sessionId, sector: 'Energy' }, { covered: ['XOM'], passed: [], failed: [], unresolved: [], screened: 3 })
    assert.equal(r.queued.at(-1).user.role, 'admin')
})

test('a finished run reports only names actually in coverage as covered — the rest as researched-not-covered', async () => {
    const r = rig({ covered: ['NVDA'] })
    const s = await r.sessions.getActive({ userId: 'u1' })
    const art = makeArtifact({ kind: KIND.CANDIDATE_LIST, items: [{ ticker: 'NVDA' }, { ticker: 'AMD' }], context: { queued: true, sector: 'Semis' } })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: {
        id: 'c1', status: 'awaiting', origin: 'portfolio', steps: 2, queue: { artifact: art, index: 1 }, awaiting: { agent: 'analyst', choices: ['next'] },
    } })
    await r.runner.resume({ user, sessionId: s.sessionId, choice: 'next' })
    const hand = (await rows(r.sessions, s)).at(-1)
    assert.ok(hand.content.startsWith('Coverage is in for NVDA (Semis). Build from it.'), hand.content)
    assert.ok(hand.content.includes('Screened but NOT researched (no coverage initiated): AMD (Semis).'), hand.content)
})

test('a stale tap on a finished chain does nothing; ending a chain clears what it was waiting on', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c1', status: 'done', origin: 'analyst', steps: 1, awaiting: { agent: 'axl', choices: ['aside'] } } })
    assert.deepEqual(await r.runner.resume({ user, sessionId: s.sessionId, choice: 'aside' }), { reason: 'no_such_choice' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c2', status: 'running', origin: 'axl', steps: 1, awaiting: { agent: 'x', choices: ['finish'] } } })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { payload: { reply: 'to the analyst', route: 'research' } } })
    const c = (await header(r.sessions, s)).chain
    assert.equal(c.status, 'done')
    assert.equal(c.awaiting, null)
})

test('a chain step that is refused or fails pauses the chain and offers to try again — never left running', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c1', status: 'running', origin: 'analyst', steps: 1, current: { to: 'mentor', input: {}, step: 1 } } })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { reason: 'error' } })
    const ask = (await rows(r.sessions, s)).at(-1)
    assert.equal(ask.content, 'That step did not go through — try it again?')
    assert.equal((await header(r.sessions, s)).chain.status, 'awaiting')
    await r.runner.resume({ user, sessionId: s.sessionId, choice: 'continue' })
    assert.equal(r.queued.at(-1).agent, 'mentor')
})

test('BUSY is about real work: Atlas’s own sleeve never asks, and a state that is only mode is not work', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    // Atlas holds its mandate AND a pending plan — but it started the chain, so its own sleeve comes straight back.
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { mandate: { a: 1 }, pendingPlan: { ideas: [] } } })
    await r.runner.sleeveSettled({ userId: 'u1', sessionId: s.sessionId, sector: 'Energy' }, { covered: ['XOM'], passed: [], failed: [], unresolved: [], screened: 3 })
    assert.equal(r.queued.at(-1).agent, 'portfolio')
    assert.deepEqual((await header(r.sessions, s)).agentState.portfolio.mandate, { a: 1 }, 'the mandate is kept, not wiped')
    // Mentor with only markers (no draft) is not busy.
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { view: { gate: null } } })
    await readHanded(r, s, { id: 'c9', status: 'running', origin: 'analyst', steps: 0 })
    assert.equal(r.queued.at(-1).agent, 'mentor')
})

// A COVERAGE reopened through Axl's <edit> is a REVISION BUILD (Roy, 2026-11-21: "I am revising NVDA — instead of the
// building line it only put a chip"): the analyst re-models it in the background; other kinds reopen as before.
test('an <edit> of coverage starts the analyst\'s revision build; a setup\'s edit does not', async () => {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const begun = []
    const runner = makeChainRunner({
        sessions, loadUser: async (id) => ({ _id: id, role: 'trader' }),
        findEdit: async ({ kind }) => ({ ok: true, id: kind === 'coverage' ? 'cov_NVDA_1' : 'set_1', doc: kind === 'coverage' ? { id: 'cov_NVDA_1', symbol: 'NVDA' } : { id: 'set_1', asset: 'AMD' } }),
        sealing: { openForEdit: async () => ({ agent: 'analyst' }), sealFromSession: async () => ({}) },
        builds: { begin: async (a) => { begun.push(a); return { run: true } } },
    })
    runner.bindRunQueued(async () => ({}))
    const s = await sessions.getActive({ userId: 'u1' })
    await runner.afterTurn({ user, sessionId: s.sessionId, agent: 'axl', origin: 'user', out: { payload: { reply: 'Reopening it.', edit: { kind: 'coverage', ref: 'NVDA' } } } })
    assert.equal(begun.length, 1)
    assert.equal(begun[0].agent, 'analyst')
    assert.equal(begun[0].title, 'NVDA revision')
    assert.match(begun[0].text, /REVISE the NVDA thesis/)
    await runner.afterTurn({ user, sessionId: s.sessionId, agent: 'axl', origin: 'user', out: { payload: { reply: 'Reopening it.', edit: { kind: 'setup', ref: 'AMD' } } } })
    assert.equal(begun.length, 1, 'a setup reopens on its desk, no build')
})
