// TALK FIRST and the PREFERENCES (docs/design/atlas-on-network.md §4, §10 step 4): the portfolio card asks "Anything you want
// in the book, or kept out?" with "Let's discuss it first" — then nothing goes to the background; Atlas keeps the floor and
// opens with the frame, the preferences go into the mandate, and the user's "build" moves the work to the builder's lane.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { makeSessionService } from '../../services/session.service.js'
import { makeAgentContextService } from '../../services/agentContext.service.js'
import { makeBuilds } from '../../services/desks/builds.js'
import { makeSessionTurn, TALK_BUILD, TALK_BUILD_DECIDE } from '../../services/desks/sessionTurn.js'
import { makeAsking } from '../../services/desks/asking.js'
import { portfolioQuestions, answersText, isDiscussFirst, DISCUSS_FIRST, DISCUSS_TAIL } from '../../services/desks/questions.js'
import { keepMarkers } from '../../services/desks/markers.js'
import { portfolioAgentService, preferencesLines, _buildMandateSection, TALK_FIRST_SECTION } from '../../services/agents/portfolio.agent.service.js'
import { ALL_EMIT_TAGS } from '../../services/llmStream.util.js'

const user = { _id: 'u1', role: 'user' }
const ACCOUNT = { id: 'paper1', mode: 'paper' }
const ANSWERS = (prefs) => ({
    objective: { choice: 'Growth' }, horizon: { choice: '10 years or more' }, drawdown: { choice: '20%' }, capital: { other: '$50,000' },
    preferences: prefs, account: { accountIds: ['paper1'] }, surprises: { choice: 'Ask me' },
})

function rig() {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const turns = []
    const runTurn = async (x) => { turns.push(x) }
    const builds = makeBuilds({ sessions, runTurn })
    const asks = makeAsking({ sessions, profiles: { read: async () => ({ notes: [], size: null }) }, runTurn, builds })
    return { db, sessions, builds, asks, turns }
}

test('the card asks the P1 question in place of "constraints", with "Let\'s discuss it first"', () => {
    const q = portfolioQuestions().find(x => x.id === 'preferences')
    assert.equal(q.question, 'Anything you want in the book, or kept out?')
    assert.equal(q.other, true, 'a theme, a name, an industry or a rule typed in')
    assert.deepEqual(q.options.map(o => o.label), [DISCUSS_FIRST, 'No preferences'])
    assert.ok(!portfolioQuestions().some(x => x.id === 'constraints'))
    assert.equal(isDiscussFirst({ preferences: { choice: DISCUSS_FIRST } }), true)
    assert.equal(isDiscussFirst({ preferences: { choice: DISCUSS_FIRST, other: 'nuclear' } }), false, 'typed text is a preference')
    assert.equal(isDiscussFirst({ preferences: { other: 'no tobacco' } }), false)
    assert.equal(isDiscussFirst(null), false)
})

test('the opening says talk first instead of build; the other answers build as before', () => {
    const qs = portfolioQuestions()
    const talk = answersText('portfolio', qs, ANSWERS({ choice: DISCUSS_FIRST }))
    assert.ok(talk.endsWith(DISCUSS_TAIL))
    assert.match(talk, /do NOT build yet[\s\S]*emit <build>\{\}<\/build>/)
    const build = answersText('portfolio', qs, ANSWERS({ other: 'nuclear in, tobacco out' }))
    assert.match(build, /Anything you want in the book, or kept out\? nuclear in, tobacco out/)
    assert.doesNotMatch(build, /do NOT build/)
})

test('answering "Let\'s discuss it first": no build, Atlas keeps the floor, the accounts wait on his state, his turn runs in the chat', async () => {
    const { sessions, asks, turns } = rig()
    const s = await sessions.getActive({ userId: 'u1' })
    const posted = await asks.post({ user, sessionId: s.sessionId, agent: 'portfolio' })
    const r = await asks.answer({ user, sessionId: s.sessionId, seq: posted.seq, answers: ANSWERS({ choice: DISCUSS_FIRST }), accounts: [ACCOUNT] })
    assert.equal(r.talk, true)
    const ses = await sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    assert.equal(ses.floor, 'portfolio', 'the chat stays with Atlas')
    const st = ses.agentState.portfolio
    assert.equal(st.build, undefined, 'nothing in the background')
    assert.deepEqual(st.talkFirst, { accounts: [ACCOUNT], mainAccountId: 'paper1', decide: false }, '"Ask me" waits with them')
    assert.equal(st.asked, true)
    assert.equal(st.asking, undefined)
    assert.deepEqual([turns[0].agent, turns[0].origin, turns[0].input.answered], ['portfolio', 'opening', true])
    assert.ok(turns[0].text.endsWith(DISCUSS_TAIL))
})

test('answering with preferences typed in builds in the background as before', async () => {
    const { sessions, asks } = rig()
    const s = await sessions.getActive({ userId: 'u1' })
    const posted = await asks.post({ user, sessionId: s.sessionId, agent: 'portfolio' })
    const r = await asks.answer({ user, sessionId: s.sessionId, seq: posted.seq, answers: ANSWERS({ other: 'nuclear in' }), accounts: [ACCOUNT] })
    assert.ok(r.build, 'a build')
    const ses = await sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    assert.equal(ses.floor, 'axl')
    assert.equal(ses.agentState.portfolio.build.status, 'building')
    assert.equal(ses.agentState.portfolio.talkFirst, undefined)
})

test('keepMarkers carries talkFirst through any desk\'s fold', () => {
    assert.deepEqual(keepMarkers({ mandate: { a: 1 } }, { talkFirst: { accounts: [ACCOUNT] } }).talkFirst, { accounts: [ACCOUNT] })
    assert.equal(keepMarkers({ x: 1 }, {}).talkFirst, undefined)
})

function talkRig(reply) {
    const r = rig()
    const contexts = makeAgentContextService({ getDb: async () => r.db })
    const seen = []
    const portfolio = {
        agent: 'portfolio',
        run: async ({ input }) => { seen.push(input); return reply },
        done: (x) => ({ reply: x.reply }),
        nextState: (p, res) => ({ mandate: res?.mandate ?? p?.mandate ?? null }),   // like portfolioNextState: a fixed list
    }
    const noCards = { post: async () => ({ reason: 'off' }), setAside: async ({ state }) => state }
    const turn = makeSessionTurn({ sessions: r.sessions, contexts, desks: { portfolio }, experience: async () => 'novice', profiles: { read: async () => ({ notes: [], size: null }) }, summarize: async () => 'S', asks: noCards, buildsSvc: r.builds })
    return { ...r, turn, seen }
}

test('a talk turn: the card\'s accounts bind it, the marker survives the fold, the chat stays with Atlas', async () => {
    const { sessions, turn, seen } = talkRig({ reply: 'The house leans down near; utilities win far. What do you want in?', mandate: { horizon: '10 years or more' } })
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.setFloor({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio' })
    await sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { asked: true, talkFirst: { accounts: [ACCOUNT], mainAccountId: 'paper1' } } })
    await turn({ user, sessionId: s.sessionId, agent: 'portfolio', text: 'nuclear, and no tobacco', origin: 'user' })
    assert.deepEqual(seen[0].accounts, [ACCOUNT])
    const ses = await sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    assert.equal(ses.floor, 'portfolio')
    assert.deepEqual(ses.agentState.portfolio.talkFirst.accounts, [ACCOUNT])
    assert.equal(ses.agentState.portfolio.build, undefined)
})

test('the user says build: the talk ends, the work goes to the background with the card\'s accounts, the chat back with Axl', async () => {
    const { sessions, turn, turns } = talkRig({ reply: 'Building it now.', build: true })
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.setFloor({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio' })
    await sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { asked: true, mandate: { objective: 'growth' }, talkFirst: { accounts: [ACCOUNT], mainAccountId: 'paper1' } } })
    await turn({ user, sessionId: s.sessionId, agent: 'portfolio', text: 'build it', origin: 'user' })
    const ses = await sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    const st = ses.agentState.portfolio
    assert.equal(st.talkFirst, undefined, 'the talk is over')
    assert.equal(st.build.status, 'building')
    assert.deepEqual(st.build.accounts, [ACCOUNT])
    assert.equal(ses.floor, 'axl')
    assert.deepEqual([turns.at(-1).agent, turns.at(-1).text, turns.at(-1).input.accounts[0].id, turns.at(-1).input.answered], ['portfolio', TALK_BUILD, 'paper1', true])
})

test('"Decide for me" on the card carries through the talk: the build goes all the way (the Milestone A drive)', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const posted = await r.asks.post({ user, sessionId: s.sessionId, agent: 'portfolio' })
    await r.asks.answer({ user, sessionId: s.sessionId, seq: posted.seq, answers: { ...ANSWERS({ choice: DISCUSS_FIRST }), surprises: { choice: 'Decide for me' } }, accounts: [ACCOUNT] })
    assert.equal((await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })).agentState.portfolio.talkFirst.decide, true)

    const { sessions, turn, turns } = talkRig({ reply: 'Building it now.', build: true })
    const t = await sessions.getActive({ userId: 'u1' })
    await sessions.setFloor({ sessionId: t.sessionId, userId: 'u1', agent: 'portfolio' })
    await sessions.setAgentState({ sessionId: t.sessionId, userId: 'u1', agent: 'portfolio', state: { asked: true, talkFirst: { accounts: [ACCOUNT], mainAccountId: 'paper1', decide: true } } })
    await turn({ user, sessionId: t.sessionId, agent: 'portfolio', text: 'build it', origin: 'user' })
    assert.equal(turns.at(-1).text, TALK_BUILD_DECIDE)
})

// Until 2026-12-02 a failed build did not hold the say-so back (the Milestone A review). Since M20 (Roy: an open build stays
// open until the user presses one of its buttons) a failed build is OPEN — Retry or Dismiss — and no new build starts over it.
test('an earlier build that failed HOLDS the say-so back — it is open until the user presses Retry or Dismiss (M20, 2026-12-02)', async () => {
    const { sessions, turn, turns } = talkRig({ reply: 'Building it now.', build: true })
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.setFloor({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio' })
    await sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { asked: true, build: { id: 'old', status: 'failed' }, talkFirst: { accounts: [ACCOUNT], mainAccountId: 'paper1' } } })
    await turn({ user, sessionId: s.sessionId, agent: 'portfolio', text: 'build it', origin: 'user' })
    const st = (await sessions.get({ sessionId: s.sessionId, userId: 'u1' })).agentState.portfolio
    assert.deepEqual([st.build.id, st.build.status], ['old', 'failed'])
    assert.equal(turns.length, 0, 'no build turn started')
})

test('a "build" outside a talk-first conversation starts nothing', async () => {
    const { sessions, turn, turns } = talkRig({ reply: 'ok', build: true })
    const s = await sessions.getActive({ userId: 'u1' })
    await sessions.setFloor({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio' })
    await sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'portfolio', state: { asked: true } })
    await turn({ user, sessionId: s.sessionId, agent: 'portfolio', text: 'hi', origin: 'user' })
    assert.equal((await sessions.get({ sessionId: s.sessionId, userId: 'u1' })).agentState.portfolio.build, undefined)
    assert.equal(turns.length, 0)
})

test('the mandate shows the preferences (sticky); malformed entries are left out', () => {
    const p = { want: [{ kind: 'theme', what: 'nuclear power' }, { what: 'NVDA' }, { kind: 'name' }], avoid: [{ kind: 'industry', what: 'tobacco' }], junk: 1 }
    assert.deepEqual(preferencesLines(p), ['  Want in: nuclear power (theme); NVDA', '  Keep out: tobacco (industry)'])
    assert.deepEqual(preferencesLines(null), [])
    assert.deepEqual(preferencesLines({ want: 'nuclear' }), [])
    const m = _buildMandateSection({ objective: 'growth', preferences: p })
    assert.match(m, /Preferences \(the user's — sticky[\s\S]*Want in: nuclear power \(theme\)[\s\S]*Keep out: tobacco/)
    assert.doesNotMatch(_buildMandateSection({ objective: 'growth' }), /Preferences/)
})

async function atlasTurn(args, raw = 'ok') {
    let seen
    const out = await portfolioAgentService.chatStream({ messages: [{ role: 'user', content: 'go' }], _run: async (b) => { seen = b; return raw }, _venueSection: async () => null, _splitFor: async () => null, ...args })
    const text = Array.isArray(seen.systemPrompt) ? seen.systemPrompt.map(b => b.text).join('') : seen.systemPrompt
    return { out, text }
}

test('Atlas: the TALK FIRST block only while talking first on a new book; <build> counts only then, and never streams', async () => {
    const on = await atlasTurn({ talkFirst: true }, 'Building it. <build>{}</build>')
    assert.ok(on.text.includes(TALK_FIRST_SECTION))
    assert.equal(on.out.build, true)
    assert.doesNotMatch(on.out.reply, /<build>/)
    const off = await atlasTurn({}, 'ok <build>{}</build>')
    assert.ok(!off.text.includes(TALK_FIRST_SECTION))
    assert.equal(off.out.build, undefined, 'not talking first')
    const saved = await atlasTurn({ talkFirst: true, portfolioId: 'p1' }, '<build>{}</build>')
    assert.equal(saved.out.build, undefined, 'never on a saved book')
    assert.ok(ALL_EMIT_TAGS.includes('build'))
    assert.match(TALK_FIRST_SECTION, /"preferences": \{ "want"/)
    assert.match(TALK_FIRST_SECTION, /never before they say so/)
})

test('"Decide for me": a school Atlas inferred is his to change; one the user named stays theirs (2026-12-02 drive)', async () => {
    const { readFileSync } = await import('node:fs')
    const prompt = readFileSync(new URL('../../prompts/portfolio_system_prompt.md', import.meta.url), 'utf8')
    assert.match(prompt, /The one exception — "Decide for me"/)
    assert.match(prompt, /A school the user NAMED stays theirs/)
    assert.match(TALK_BUILD_DECIDE, /a school you chose yourself included/)
})
