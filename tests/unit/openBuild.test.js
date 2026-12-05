import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { makeSessionService } from '../../services/session.service.js'
import { makeAgentContextService } from '../../services/agentContext.service.js'
import { makeBuilds } from '../../services/desks/builds.js'
import { makeSessionTurn } from '../../services/desks/sessionTurn.js'
import { makeStartTurn } from '../../services/desks/startTurn.js'
import { makeAct } from '../../services/desks/act.js'
import { makeSealing } from '../../services/desks/seal.js'
import { makeChainRunner } from '../../services/chain/runner.js'
import { DESK_DEFS } from '../../services/desks/index.js'
import { needsQuestions } from '../../services/desks/questions.js'
import { GUARDED, isBuildOpen, openBuilds, buildOpenMessage } from '../../services/desks/openBuild.js'
import { registerTurn, stopTurnsByPrefix, _turnCount } from '../../api/_shared/turnRegistry.js'
import { SHARED_REASONS } from '../../api/_shared/reason.util.js'

// AN OPEN BUILD STAYS OPEN UNTIL THE USER PRESSES ONE OF ITS BUTTONS (Roy, 2026-12-02 — modes-and-builders.md M20):
// never timed out or settled for them, no new build of that builder over it, and a Dismiss that sticks — a turn of the
// dismissed build that finishes later does not bring it back.

const user = { _id: 'u1', role: 'user' }
const tick = () => new Promise(r => setTimeout(r, 5))

function rig() {
    const { db } = memDb()
    const getDb = async () => db
    const sessions = makeSessionService({ getDb })
    const contexts = makeAgentContextService({ getDb })
    const turns = []
    const builds = makeBuilds({ sessions, depth: () => 0, runTurn: async (x) => { turns.push(x) } })
    return { db, sessions, contexts, builds, turns }
}
const stateOf = async (sessions, s, agent) => (await sessions.get({ sessionId: s.sessionId, userId: 'u1' })).agentState?.[agent]
const allRows = (sessions, s) => sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })
const noCards = { post: async () => ({ reason: 'off' }), setAside: async ({ state }) => state }
const turnWith = (r, desks) => makeSessionTurn({ sessions: r.sessions, contexts: r.contexts, desks, experience: async () => 'novice',
    profiles: { read: async () => ({ notes: [], size: null }) }, summarize: async () => 'S', asks: noCards, buildsSvc: r.builds })

// ── the one helper ─────────────────────────────────────────────────────────

test('a build is open in ANY status, for the trader and the portfolio manager — not the forecast (the analyst\'s went 2026-12-05)', () => {
    assert.deepEqual(GUARDED, ['mentor', 'portfolio'])
    for (const status of ['queued', 'building', 'awaiting', 'ready', 'declined', 'failed']) {
        assert.equal(isBuildOpen({ build: { id: 'b', status } }, 'mentor'), true, status)
    }
    assert.equal(isBuildOpen({ draft: {} }, 'mentor'), false)
    assert.equal(isBuildOpen(null, 'portfolio'), false)
    assert.equal(isBuildOpen({ build: { id: 'b', status: 'ready' } }, 'analyst'), false, "an old analyst build holds nobody")
    assert.equal(isBuildOpen({ build: { id: 'b', status: 'failed' } }, 'forecast'), false, 'Forecast is out of the rule')
    assert.deepEqual(openBuilds({ analyst: { build: { status: 'failed' } }, mentor: { build: { status: 'ready' } }, forecast: { build: { status: 'ready' } } }), ['mentor'])
    assert.equal(buildOpenMessage('portfolio'), 'Finish the open portfolio build first — Generate or Dismiss it')
    assert.equal(buildOpenMessage('mentor'), 'Finish the open setup build first — Generate or Dismiss it')
    assert.equal(SHARED_REASONS.build_open[0], 409)
})

test('the picker on a builder with ANY open build asks no new card — a failed one too; the forecast keeps its old rule', () => {
    assert.equal(needsQuestions('mentor', { build: { status: 'failed' } }, 'mode'), false)
    assert.equal(needsQuestions('portfolio', { build: { status: 'declined' } }, 'opening'), false)
    assert.equal(needsQuestions('forecast', { build: { status: 'failed' } }, 'mode'), true)
    assert.equal(needsQuestions('mentor', {}, 'mode'), true)
})

// ── D: Dismiss on a build with nothing on the table ────────────────────────

test('Dismiss takes a build off the table whatever its status — nothing on it yet is no refusal; the queue moves and its running turn is stopped', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const started = [], stopped = []
    const act = makeAct({ sessions: r.sessions, sealing: { putAside: async () => {} }, builds: { startNext: async (x) => { started.push(x.sessionId) } },
        stopTurns: (prefix, uid) => { stopped.push([prefix, uid]) } })
    const rev = async (agent) => (await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })).agentRev?.[agent] ?? 0
    for (const [agent, status] of [['mentor', 'building'], ['portfolio', 'queued'], ['mentor', 'awaiting']]) {
        await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent, state: { asked: true, build: { id: `b_${agent}`, status, title: 't', since: 1 } } })
        const out = await act.act({ user, sessionId: s.sessionId, agent, action: 'discard', args: {}, rev: await rev(agent) })
        assert.equal(out.reason, undefined, `${agent}: ${JSON.stringify(out)}`)
        assert.equal(await stateOf(r.sessions, s, agent), null, `${agent}'s table is clear`)
    }
    assert.equal(started.length, 3, 'each dismiss frees the slot')
    assert.deepEqual(stopped.map(x => x[0]), ['build_b_mentor_', 'build_b_portfolio_'], "a build at work (or queued) has its own turn stopped; one waiting on the user has none running")
    // Still nothing to discard on an empty table.
    assert.equal((await act.act({ user, sessionId: s.sessionId, agent: 'mentor', action: 'discard', args: {}, rev: await rev('mentor') })).reason, 'nothing_to_commit')
})

test("Later on a build being EDITED (an editing build's Dismiss) frees the slot too", async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const started = []
    const act = makeAct({ sessions: r.sessions, sealing: { putAside: async () => {} }, builds: { startNext: async (x) => { started.push(x.sessionId) } }, stopTurns: () => 0 })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { editing: { kind: 'setup', entityId: 's1' }, draft: { asset: 'MSFT' }, build: { id: 'b1', status: 'building', title: 'MSFT trade', since: 1 } } })
    const rev = (await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })).agentRev?.mentor ?? 0
    assert.equal((await act.act({ user, sessionId: s.sessionId, agent: 'mentor', action: 'discard', args: {}, rev })).reason, 'editing_use_later')
    const out = await act.act({ user, sessionId: s.sessionId, agent: 'mentor', action: 'later', args: {}, rev })
    assert.equal(out.reason, undefined, JSON.stringify(out))
    assert.equal(await stateOf(r.sessions, s, 'mentor'), null)
    assert.deepEqual(started, [s.sessionId])
})

test("a build's own turns are stopped by their name prefix, owner-scoped", () => {
    const acs = ['build_bX_1', 'build_bX_carry_2', 'build_bY_1'].map(id => { const ac = new AbortController(); registerTurn(id, ac, 'u1'); return [id, ac] })
    assert.equal(stopTurnsByPrefix('build_bX_', 'someone-else'), 0)
    assert.equal(stopTurnsByPrefix('build_bX_', 'u1'), 2)
    assert.deepEqual(acs.map(([, ac]) => ac.signal.aborted), [true, true, false])
    assert.equal(stopTurnsByPrefix('', 'u1'), 0)
    stopTurnsByPrefix('build_bY_', 'u1')
    assert.equal(_turnCount() >= 0, true)
})

// ── D: the race — a turn of the dismissed build finishing after the Dismiss ──

test('a queued turn of a DISMISSED build is dropped unrun — nothing written, the build not brought back', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    let ran = 0
    const mentor = { agent: 'mentor', run: async () => { ran++; return { reply: 'Levels drawn.' } }, done: (x) => ({ reply: x.reply }), nextState: (p) => ({ ...(p ?? {}), draft: { asset: 'NVDA' } }) }
    const turn = turnWith(r, { mentor })
    // The build's carry was queued, then the user dismissed it (the table is clear).
    const out = await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'carry on', origin: 'opening', input: { buildId: 'b_gone' } })
    assert.deepEqual(out, { stopped: true })
    assert.equal(ran, 0)
    assert.equal((await allRows(r.sessions, s)).length, 0, 'no opening line, no reply')
    assert.equal(await stateOf(r.sessions, s, 'mentor'), undefined)
    // A NEW build of the same builder is not this one: the old build's turn is still dropped.
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { build: { id: 'b_new', status: 'building', title: 'AMD trade' } } })
    assert.deepEqual(await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'carry on', origin: 'opening', input: { buildId: 'b_gone' } }), { stopped: true })
    assert.equal((await stateOf(r.sessions, s, 'mentor')).build.id, 'b_new')
})

test('a build dismissed WHILE its turn ran: the result is dropped — no reply in the pane, the build not resurrected', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.builds.start({ user, sessionId: s.sessionId, agent: 'mentor', state: { asked: true }, title: 'NVDA trade', text: 't', input: {} })
    const id = (await stateOf(r.sessions, s, 'mentor')).build.id
    // The model is mid-answer when the Dismiss lands (here: the table cleared from inside the run).
    const mentor = { agent: 'mentor', done: (x) => ({ reply: x.reply }), nextState: (p) => ({ ...(p ?? {}), draft: { asset: 'NVDA' } }),
        run: async () => { await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: null }); return { reply: 'Levels drawn.' } } }
    const out = await turnWith(r, { mentor })({ user, sessionId: s.sessionId, agent: 'mentor', text: 'answers', origin: 'opening', input: { answered: true, buildId: id } })
    assert.deepEqual(out, { stopped: true })
    assert.equal(await stateOf(r.sessions, s, 'mentor'), null, 'not written back')
    assert.equal((await allRows(r.sessions, s)).filter(x => x.role === 'assistant').length, 0, 'no reply for a build that is gone')
    // …and the settle after it settles nothing.
    assert.equal(await r.builds.settle({ user, sessionId: s.sessionId, agent: 'mentor', out, buildId: id }), null)
})

test("settle, ready and carry act only for the build the turn was run for", async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { draft: { asset: 'AMD' }, build: { id: 'b_new', status: 'building', title: 'AMD trade', since: 1 } } })
    assert.equal(await r.builds.settle({ user, sessionId: s.sessionId, agent: 'mentor', out: { reason: 'error' }, buildId: 'b_old' }), null, 'an old turn failing never fails the new build')
    assert.equal(await r.builds.ready({ user, sessionId: s.sessionId, agent: 'mentor', buildId: 'b_old' }), false)
    assert.equal(await r.builds.carry({ user, sessionId: s.sessionId, agent: 'mentor', buildId: 'b_old' }), false)
    assert.equal((await stateOf(r.sessions, s, 'mentor')).build.status, 'building')
    // A refused turn (a route's opening onto the open build) settles nothing either.
    assert.equal(await r.builds.settle({ user, sessionId: s.sessionId, agent: 'mentor', out: { reason: 'build_open' } }), null)
    // Every turn the build runs names it.
    await r.builds.carry({ user, sessionId: s.sessionId, agent: 'mentor', buildId: 'b_new' })
    assert.equal(r.turns.at(-1).input.buildId, 'b_new')
})

test('a sleeve sent for a build the user DISMISSED settles into nothing — no line, no hand-back', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const runner = makeChainRunner({ sessions: r.sessions, loadUser: async (uid) => ({ _id: uid, role: 'trader' }), isCovered: async () => true, sealing: { sealFromSession: async () => ({}) } })
    const queued = []
    runner.bindRunQueued(async (x) => { queued.push(x); return {} })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { mandate: { objective: 'growth' } } })
    const taken = await runner.sleeveSettled({ userId: 'u1', sessionId: s.sessionId, sector: 'Utilities', school: 'income', buildId: 'b_gone' }, { covered: ['SO'], passed: [], failed: [], unresolved: [], screened: 3 })
    assert.equal(taken, true, 'taken — no card either')
    assert.equal(queued.length, 0)
    assert.equal((await allRows(r.sessions, s)).length, 0)
    // The sleeve of the build that IS on the table still hands back.
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { build: { id: 'b_live', status: 'building', title: 'Growth book' } } })
    await runner.sleeveSettled({ userId: 'u1', sessionId: s.sessionId, sector: 'Utilities', school: 'income', buildId: 'b_live' }, { covered: ['SO'], passed: [], failed: [], unresolved: [], screened: 3 })
    assert.equal(queued.at(-1)?.agent, 'portfolio')
})

// ── C: no new build over an open one ───────────────────────────────────────

test("a route's opening or a hand-off onto a builder with an open build is refused build_open; its own turns and talking to it are not", async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    let ran = 0
    const mentor = { agent: 'mentor', run: async () => { ran++; return { reply: 'ok' } }, done: (x) => ({ reply: x.reply }), nextState: (p) => p }
    const turn = turnWith(r, { mentor })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { asked: true, build: { id: 'b1', status: 'ready', title: 'NVDA trade' } } })
    const refused = await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'Let us trade AMD', origin: 'opening' })
    assert.deepEqual(refused, { reason: 'build_open', agent: 'mentor', message: 'Finish the open setup build first — Generate or Dismiss it' })
    assert.equal((await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'AMD', origin: 'user', input: { seed: { ticker: 'AMD' } } })).reason, 'build_open')
    assert.equal(ran, 0)
    assert.equal((await allRows(r.sessions, s)).length, 0, 'nothing written for a refused opening')
    // Talking to the builder about its build, and the build's own turn: they run.
    await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'make the stop tighter', origin: 'user' })
    await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'carry on', origin: 'opening', input: { buildId: 'b1' } })
    assert.equal(ran, 2)
})

test("the trader's unsaved setup built in words is open too: a hand-off or a route of ANOTHER name is refused, naming it; the same name carries on (Roy, 2026-12-04)", async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    let ran = 0
    const mentor = { agent: 'mentor', run: async () => { ran++; return { reply: 'ok' } }, done: (x) => ({ reply: x.reply }), nextState: (p) => p }
    const turn = turnWith(r, { mentor })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { asked: true, active_asset: 'PWR', draft: { asset: 'PWR' } } })
    const refused = await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'I want to work on a LLY trade', origin: 'user', input: { seed: { ticker: 'LLY' } } })
    assert.deepEqual(refused, { reason: 'build_open', agent: 'mentor', message: 'Finish the open PWR setup first — Generate or Discard it' })
    assert.equal((await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'trade LLY', origin: 'opening', input: { routeSymbol: 'LLY' } })).reason, 'build_open')
    assert.equal(ran, 0)
    assert.equal((await allRows(r.sessions, s)).length, 0, 'nothing written')
    // The same name, and talking about the draft: they run.
    await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'PWR again', origin: 'user', input: { seed: { ticker: 'PWR' } } })
    await turn({ user, sessionId: s.sessionId, agent: 'mentor', text: 'what about LLY instead?', origin: 'user' })
    assert.equal(ran, 2)
    // startTurn refuses it at once, nothing queued.
    const { startTurn } = makeStartTurn({ sessions: r.sessions, sessionTurn: async () => { throw new Error('not queued') }, emitterFor: () => ({ emit: () => {}, status: () => {}, end: () => {} }) })
    assert.deepEqual(await startTurn({ user, sessionId: s.sessionId, text: 'LLY', agent: 'mentor', input: { seed: { ticker: 'LLY' } } }), { reason: 'build_open', agent: 'mentor', message: 'Finish the open PWR setup first — Generate or Discard it' })
})

test('startTurn refuses a hand-off (a seed) onto an open build at once, naming the builder — nothing queued', async () => {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const ran = []
    const { startTurn } = makeStartTurn({ sessions, sessionTurn: async (x) => { ran.push(x); return { payload: {} } }, emitterFor: () => ({ emit: () => {}, status: () => {}, end: () => {} }) })
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { build: { id: 'b1', status: 'failed', title: 'Growth book' } } })
    const out = await startTurn({ user, sessionId: s.sessionId, text: 'build from these', agent: 'portfolio', input: { seed: { ticker: 'SO' } } })
    assert.deepEqual(out, { reason: 'build_open', agent: 'portfolio', message: 'Finish the open portfolio build first — Generate or Dismiss it' })
    await tick()
    assert.equal(ran.length, 0)
    // Without a seed, it is the user talking to the builder: accepted.
    assert.equal((await startTurn({ user, sessionId: s.sessionId, text: 'why did it fail?', agent: 'portfolio' })).agent, 'portfolio')
})

test('a reopen never overwrites an open build of its builder — not with force, not the same item', async () => {
    const r = rig()
    const seal = makeSealing({ sessions: r.sessions, contexts: r.contexts, desks: DESK_DEFS })
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { build: { id: 'b1', status: 'building', title: 'NVDA trade' } } })
    const setup = { id: 'st1', asset: 'AMD' }
    assert.deepEqual(await seal.openForEdit({ userId: 'u1', sessionId: s.sessionId, kind: 'setup', entity: setup, force: true }), { reason: 'build_open', agent: 'mentor' })
    assert.equal((await stateOf(r.sessions, s, 'mentor')).build.id, 'b1', 'untouched')
})

test('New session (the user\'s) is refused while a builder has an open build — a commit\'s own ending is not guarded here', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.append({ sessionId: s.sessionId, userId: 'u1', message: { agent: 'axl', role: 'user', content: 'hi' } })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { build: { id: 'b1', status: 'declined', title: 'Growth book' } } })
    assert.deepEqual(await r.sessions.startNew({ userId: 'u1', guardBuilds: true }), { reason: 'build_open', agent: 'portfolio', agents: ['portfolio'] })
    assert.equal((await r.sessions.getActive({ userId: 'u1' })).sessionId, s.sessionId, 'the live session is kept')
    // Dismissed → New session goes through.
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: null })
    const next = await r.sessions.startNew({ userId: 'u1', guardBuilds: true })
    assert.notEqual(next.sessionId, s.sessionId)
})

test('History\'s resume (the user\'s) is refused while the live session holds an open build — the build is not put away (Roy: "yes")', async () => {
    const r = rig()
    const old = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.append({ sessionId: old.sessionId, userId: 'u1', message: { agent: 'axl', role: 'user', content: 'an old chat' } })
    const live = await r.sessions.startNew({ userId: 'u1' })   // the old one goes to History
    await r.sessions.append({ sessionId: live.sessionId, userId: 'u1', message: { agent: 'axl', role: 'user', content: 'hi' } })
    await r.sessions.setAgentState({ sessionId: live.sessionId, userId: 'u1', agent: 'mentor', state: { build: { id: 'b2', status: 'ready', title: 'NVDA setup' } } })
    assert.deepEqual(await r.sessions.resume({ sessionId: old.sessionId, userId: 'u1', guardBuilds: true }), { reason: 'build_open', agent: 'mentor', agents: ['mentor'] })
    assert.equal((await r.sessions.getActive({ userId: 'u1' })).sessionId, live.sessionId, 'the live session and its build are kept')
    await r.sessions.setAgentState({ sessionId: live.sessionId, userId: 'u1', agent: 'mentor', state: null })
    assert.equal((await r.sessions.resume({ sessionId: old.sessionId, userId: 'u1', guardBuilds: true })).session?.sessionId, old.sessionId, 'dismissed → it resumes')
})

test('Dismiss of a build AT WORK lands even on a revision its turn just moved — never refused stale over the turn it stopped', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const act = makeAct({ sessions: r.sessions, sealing: { putAside: async () => {} }, builds: { startNext: async () => {} }, stopTurns: () => 1 })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { build: { id: 'b1', status: 'building', title: 'Growth book', since: 1 } } })
    const out = await act.act({ user, sessionId: s.sessionId, agent: 'portfolio', action: 'discard', args: {}, rev: 999 })
    assert.equal(out.reason, undefined, JSON.stringify(out))
    assert.equal(await stateOf(r.sessions, s, 'portfolio'), null)
    // A READY one is the user looking at it: the revision still guards it.
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { pendingPlan: { ideas: [1] }, build: { id: 'b2', status: 'ready', title: 'Growth book', since: 1 } } })
    assert.equal((await act.act({ user, sessionId: s.sessionId, agent: 'portfolio', action: 'discard', args: {}, rev: 999 })).reason, 'stale_state')
})
