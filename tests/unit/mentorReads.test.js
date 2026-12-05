import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import {
    readKindFor, readTarget, coverageRead, readFor, requestRead, settlePending, pendingReads, onReadSettled, onReadWaiting,
    readPending, resumePending, _resetPending } from '../../services/mentorReads.service.js'
import { makeMentorActions } from '../../services/desks/actions/mentor.actions.js'
import { setupReason } from '../../api/setups/setupReasons.js'
import { makeSessionService } from '../../services/session.service.js'
import { makeChainRunner } from '../../services/chain/runner.js'
import { receiverOf, briefFor } from '../../services/chain/contracts.js'
import { KIND, makeArtifact } from '../../services/chain/artifact.js'
import { _buildReadSection } from '../../services/agents/mentor.agent.service.js'

// THE TRADER'S READS (docs/design/argus-rework.md step 3; Roy, 2026-11-11): before the trader builds, the house's read on
// the name for the horizon — since 2026-12-05 the house analyst's TRADE (prometheus-company-layer.md §11). Code checks it,
// asks for a missing one in his queue (the session on the row), and hands it to the trader when it lands.

const NOW = Date.parse('2026-11-11T15:00:00Z')
const DAY = 86_400_000
const ledger = (asset, settled = {}, claimed = {}) => ({ active_asset: asset, draft: { asset, build: { active: asset, names: [{ asset, settled, claimed }] } } })

beforeEach(() => _resetPending())

// ─── What each horizon needs; where the build stands ─────────────────────────

test('the read by horizon: coverage for swing and long term, none for short term swing (deleted 2026-11-29) or intraday', () => {
    assert.equal(readKindFor('swing'), 'coverage')
    assert.equal(readKindFor('long term'), 'coverage')
    assert.equal(readKindFor('short term swing'), null)
    assert.equal(readKindFor('intraday'), null)
    assert.equal(readKindFor('day'), null)
    assert.equal(readKindFor(null), 'coverage', 'no horizon yet: the DECIDING read (argus-rework.md §2.3)')
})

test('the target: the SETTLED horizon\'s read; none settled yet → the DECIDING read; a day trade needs none (Roy, 2026-11-12)', () => {
    assert.deepEqual(readTarget(ledger('nvda', { horizon: 'swing' })), { symbol: 'NVDA', horizon: 'swing' })
    assert.deepEqual(readTarget(ledger('NVDA', {}, { horizon: { value: 'swing', source: 'mentor' } })), { symbol: 'NVDA', horizon: null }, 'a claim is not settled: the experts decide')
    assert.equal(readTarget(ledger('NVDA', {}, { horizon: { value: 'intraday', source: 'hotlist' } })), null, 'a day board hand-off: no read')
    assert.equal(readTarget(ledger('NVDA', { horizon: 'intraday' })), null)
    assert.deepEqual(readTarget({ active_asset: 'NVDA', draft: null }), { symbol: 'NVDA', horizon: null }, '"let\'s trade NVDA" — a name and nothing else')
    assert.equal(readTarget(null), null)
})

// ─── Reading a read: his trade, else his queue ───────────────────────────────

const COV = { symbol: 'NVDA', status: 'active', rating: 'buy', conviction: { level: 'high' }, thesis: 'Data-centre demand outruns supply through 2027. More words.',
    price_target: { value: 230, horizon: '6m', target_date: '2027-05-01' } }
const H = (ends_on, verdict, pt) => ({ key: `h_${ends_on}`, ends_on, verdict, band: verdict, conviction: 'high', pt, pt_low: pt * 0.8, pt_high: pt * 1.2, breaks: `breaks ${ends_on}`, scenarios: [] })
const TRADE = { id: 'trd_n', symbol: 'NVDA', made_at: '2026-11-07T10:00:00.000Z', has_trade: true, why: 'demand outruns supply', story: 'Data-centre demand outruns supply through 2027. More words.',
    horizons: [H('2027-03-01', 'buy', 230), H('2027-11-01', 'buy', 300)] }

test('coverage as a read: his rating and target, the thesis\'s first sentence; against when not a Buy, broken or hit', () => {
    const r = coverageRead(COV)
    assert.equal(r.against, false)
    assert.match(r.facts, /^the analyst buy \(high conviction\), target 230\.00 by 2027-05-01 \(a 6m target\); thesis: Data-centre demand outruns supply through 2027\.$/)
    assert.equal(coverageRead({ ...COV, rating: 'hold' }).against, true)
    assert.match(coverageRead({ ...COV, status: 'thesis_broken' }).facts, /his thesis is BROKEN/)
    assert.equal(coverageRead({ ...COV, status: 'target_hit' }).against, true)
})

/** His store and queue, in memory: `trades` by symbol; `queue` rows { symbol, status, ahead, at }. */
function deps(over = {}) {
    const calls = { queued: [] }
    const trades = new Map(), queue = new Map()
    return {
        calls, trades, queue,
        trade: async (s) => trades.get(s) ?? null,
        queueState: async (s) => queue.get(s) ?? null,
        queueName: async (s, context, who) => { calls.queued.push({ s, context, who }); if (!queue.has(s)) queue.set(s, { status: 'queued', ahead: 0 }); return { ok: true, queued: true } },
        waitingSessions: async () => [],
        now: () => NOW,
        ...over,
    }
}

test('readFor: his trade is ready — the build\'s book, or deciding (his first not a HOLD) with when he looked; none needed, or no symbol, is kind null', async () => {
    const d = deps()
    d.trades.set('NVDA', TRADE)
    const r = await readFor('nvda', 'swing', d)
    assert.deepEqual([r.kind, r.state, r.against], ['coverage', 'ready', false])
    assert.match(r.facts, /target 230\.00 by 2027-03-01[\s\S]*his horizons: to 2027-03-01 BUY \(target 230\.00\); to 2027-11-01 BUY/)
    const decide = await readFor('NVDA', null, d)
    assert.deepEqual([decide.state, decide.decide, decide.researched], ['ready', true, TRADE.made_at])
    assert.deepEqual(await readFor('NVDA', 'intraday', d), { kind: null })
    assert.deepEqual(await readFor('', 'swing', d), { kind: null })
})

test('readFor: in his queue it waits (how many ahead); his run failed → failed; nothing → missing; a failed lookup is unknown', async () => {
    const d = deps()
    d.queue.set('AMD', { status: 'queued', ahead: 2 })
    assert.deepEqual(await readFor('AMD', 'swing', d), { kind: 'coverage', state: 'waiting', ahead: 2, running: false })
    d.queue.set('TSLA', { status: 'failed', at: '2026-11-11T14:00:00Z' })
    assert.deepEqual(await readFor('TSLA', 'swing', d), { kind: 'coverage', state: 'failed', at: Date.parse('2026-11-11T14:00:00Z') })
    assert.deepEqual(await readFor('ZZZ', null, d), { kind: 'coverage', state: 'missing', decide: true })
    assert.equal((await readFor('NVDA', 'swing', deps({ trade: async () => { throw new Error('down') } }))).state, 'unknown')
})

// ─── Asking for one ──────────────────────────────────────────────────────────

test('requestRead: a missing read goes in his queue with the build\'s session, the session remembered — asked once', async () => {
    const d = deps()
    const r = await requestRead({ symbol: 'nvda', horizon: 'swing', sessionId: 's1', userId: 'u1' }, d)
    assert.deepEqual([r.asked, r.state], [true, 'waiting'])
    assert.deepEqual(d.calls.queued.map(q => [q.s, q.who]), [['NVDA', { sessionId: 's1', userId: 'u1', horizon: 'swing' }]])
    assert.match(d.calls.queued[0].context, /building a swing trade on NVDA/)
    assert.deepEqual(pendingReads().map(p => [p.sessionId, p.symbol, p.kind]), [['s1', 'NVDA', 'coverage']])
    // Asked again while it waits: the chat is not told twice.
    assert.equal((await requestRead({ symbol: 'NVDA', horizon: 'swing', sessionId: 's1', userId: 'u1' }, d)).asked, false)
})

test('requestRead: a trade on file, a horizon with none, or a queue that refuses asks for nothing', async () => {
    const ready = deps()
    ready.trades.set('NVDA', TRADE)
    assert.equal((await requestRead({ symbol: 'NVDA', horizon: 'swing', sessionId: 's1' }, ready)).state, 'ready')
    assert.equal(ready.calls.queued.length, 0)
    assert.deepEqual(await requestRead({ symbol: 'NVDA', horizon: 'intraday', sessionId: 's1' }, deps()), { kind: null })
    const off = deps({ queueName: async () => ({ ok: false, reason: 'off' }) })
    assert.equal((await requestRead({ symbol: 'NVDA', horizon: 'swing', sessionId: 's1' }, off)).state, 'unknown')
    assert.equal(pendingReads().length, 0)
})

test('settle: a landed read goes to the hook and is forgotten; one still waiting updates the line; one his run dropped is told as failed', async () => {
    const handed = [], waiting = []
    onReadSettled(async (p, r) => { handed.push([p.symbol, r.state]); return true })
    onReadWaiting((p, r) => { waiting.push([p.symbol, r.ahead]) })
    const d = deps()
    for (const symbol of ['NVDA', 'AMD', 'TSLA']) await requestRead({ symbol, horizon: 'swing', sessionId: 's1', userId: 'u1' }, d)
    // His run lands NVDA; AMD is still in line; TSLA's row is gone with nothing made.
    d.trades.set('NVDA', TRADE)
    d.queue.set('AMD', { status: 'queued', ahead: 1 })
    d.queue.delete('TSLA')
    await settlePending(d)
    await new Promise(r => setImmediate(r))
    assert.deepEqual(handed, [['NVDA', 'ready'], ['TSLA', 'failed']])
    assert.deepEqual(waiting, [['AMD', 1]])
    assert.deepEqual(pendingReads().map(p => p.symbol), ['AMD'])
})

// ─── The chain: asking after Mentor's turn, handing the read on ──────────────

function rig({ target = { symbol: 'NVDA', horizon: 'swing' }, request } = {}) {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const asked = []
    const reads = {
        target: () => target,
        request: request ?? (async (a) => { asked.push(a); return { kind: 'coverage', state: 'waiting', ahead: 3, running: true, asked: true } }),
    }
    const runner = makeChainRunner({ sessions, loadUser: async (id) => ({ _id: id, role: 'trader' }), reads })
    const queued = []
    runner.bindRunQueued(async (args) => { queued.push(args); return {} })
    return { sessions, runner, queued, asked }
}
const user = { _id: 'u1', role: 'trader' }
const rows = (sessions, s) => sessions.messagesSince({ sessionId: s.sessionId, userId: 'u1' })

test('after a the trader turn with a name and a confirmed horizon, code asks for the read and the trader says so ONCE, with the line', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'user', out: { payload: { reply: 'Swing it is.' } } })
    assert.deepEqual(r.asked, [{ symbol: 'NVDA', horizon: 'swing', sessionId: s.sessionId, userId: 'u1' }])
    const [line] = await rows(r.sessions, s)
    assert.equal(line.agent, 'mentor')
    assert.equal(line.content, 'Before I build the swing trade on NVDA, I\'m reading the business first — the full coverage. It waits in line behind 3 names in the house\'s research (about four minutes each). I\'ll carry on as soon as it lands.')
})

test('no line when the read was not newly asked for, and a failed ask never breaks the turn', async () => {
    const quiet = rig({ request: async () => ({ kind: 'coverage', state: 'waiting', ahead: 0, asked: false }) })
    const s = await quiet.sessions.getActive({ userId: 'u1' })
    await quiet.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'user', out: { payload: { reply: 'ok' } } })
    assert.equal((await rows(quiet.sessions, s)).length, 0)
    const boom = rig({ request: async () => { throw new Error('down') } })
    const s2 = await boom.sessions.getActive({ userId: 'u1' })
    await boom.runner.afterTurn({ user, sessionId: s2.sessionId, agent: 'mentor', origin: 'user', out: { payload: { reply: 'ok' } } })
    assert.equal((await rows(boom.sessions, s2)).length, 0)
})

test('a landed read: the analyst\'s line, then the read handed to the trader and his turn queued — on the same name and horizon only', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const taken = await r.runner.readSettled({ userId: 'u1', sessionId: s.sessionId, symbol: 'NVDA', horizon: 'swing' },
        { kind: 'coverage', state: 'ready', facts: 'The analyst buy, target 230.00', against: false })
    assert.equal(taken, true)
    const [line, hand] = await rows(r.sessions, s)
    assert.equal(line.agent, 'analyst')
    assert.equal(line.content, 'NVDA, swing: The analyst buy, target 230.00')
    assert.equal(hand.kind, 'handoff')
    assert.equal(hand.to, 'mentor')
    assert.equal(hand.content, 'The analyst\'s read on NVDA for the swing trade is in: The analyst buy, target 230.00. Check the trade against it and carry on building.')
    assert.equal(r.queued[0].agent, 'mentor')
    assert.equal(r.queued[0].input.seed, undefined, 'no seed — the build on the table keeps its lens')

    // The user moved on to another name: the line stays, nothing is pushed into the new trade.
    const moved = rig({ target: { symbol: 'AMD', horizon: 'swing' } })
    const s2 = await moved.sessions.getActive({ userId: 'u1' })
    await moved.runner.readSettled({ userId: 'u1', sessionId: s2.sessionId, symbol: 'NVDA', horizon: 'swing' }, { kind: 'coverage', state: 'ready', facts: 'f' })
    assert.equal((await rows(moved.sessions, s2)).length, 1)
    assert.equal(moved.queued.length, 0)
    assert.equal(await moved.runner.readSettled({ userId: 'u1', sessionId: 'gone', symbol: 'NVDA', horizon: 'swing' }, { state: 'ready' }), false)
})

test('the read\'s brief: for the trade, AGAINST it (say so, ask once), or none could be made', () => {
    const art = (item) => makeArtifact({ kind: KIND.PROMETHEUS_READ, items: [{ ticker: 'NVDA', horizon: 'swing', ...item }] })
    assert.equal(receiverOf(art({})), 'mentor')
    assert.match(briefFor(art({ state: 'ready', facts: 'buy.', against: false })).text, /is in: buy\. Check the trade against it/)
    assert.equal(briefFor(art({ state: 'passed', facts: 'The analyst (priced_in): no trade.', against: true })).text,
        'The analyst\'s read on NVDA for the swing trade is in, and it is against the trade: The analyst (priced_in): no trade. Say so plainly in one line, as a warning the user may override — not a question of its own; the trade\'s one question stands.')
    assert.doesNotMatch(briefFor(art({ state: 'passed', facts: 'x', against: true })).text, /Roy|20\d\d-\d\d-\d\d/, 'the hand-off row is on screen: no citations in it')
    assert.match(briefFor(art({ state: 'failed' })).text, /could not make a read on NVDA for the swing trade\. Tell me in one line, and ask me once whether to build without it/)
})

// ─── Mentor's turn context, and Prometheus's opening ─────────────────────────

test('The trader\'s context each turn: the read to validate with; against → a warning, no question of its own; running → no finish yet; none intraday', () => {
    const base = { symbol: 'NVDA', horizon: 'swing', kind: 'coverage' }
    assert.match(_buildReadSection({ ...base, state: 'ready', facts: 'buy, target 230', against: false }), /THE ANALYST'S READ on NVDA for the swing trade \(his coverage\): buy, target 230\n {2}Validate the trade with it/)
    assert.match(_buildReadSection({ ...base, state: 'passed', facts: 'passed', against: true }), /is AGAINST it .*\n {2}If you have not said so yet, say it plainly in one line, as a WARNING they may override[\s\S]*never a question of its own/)
    assert.match(_buildReadSection({ ...base, state: 'waiting', ahead: 2 }), /THE ANALYST IS READING NVDA for the swing trade \(his coverage, 2 names ahead of it in the house's research\).*Do not finish the trade before then: no setup put up to generate/)
    assert.match(_buildReadSection({ ...base, state: 'missing' }), /THE ANALYST IS READING/)
    assert.match(_buildReadSection({ ...base, state: 'unknown' }), /could not be checked just now/)
    assert.equal(_buildReadSection({ symbol: 'NVDA', horizon: 'intraday', kind: null }), '')
    assert.equal(_buildReadSection(null), '')
})

// ─── The fixes after the step-3 bug hunt (Roy, 2026-11-11: "fix the rest") ───

test('#2 the gate: a read still running holds Generate; one in, failed or unchecked does not', async () => {
    const st = ledger('NVDA', { horizon: 'swing' })
    const waitingD = deps()
    waitingD.queue.set('NVDA', { status: 'queued', ahead: 0 })
    assert.equal(await readPending(st, waitingD), true)
    assert.equal(await readPending(st, deps()), true, 'missing — about to be asked')
    const ready = deps()
    ready.trades.set('NVDA', TRADE)
    assert.equal(await readPending(st, ready), false)
    assert.equal(await readPending(st, deps({ trade: async () => { throw new Error('down') } })), false, 'unknown opens it')
    assert.equal(await readPending(ledger('NVDA', { horizon: 'intraday' }), deps()), false)
})

test('#2 the press: Generate and Generate all are refused while the read runs, with a reason the user can read', async () => {
    const commit = { commitSetup: async () => { throw new Error('must not commit') }, generateSetups: async () => { throw new Error('must not commit') } }
    const acts = makeMentorActions({ commit, readPending: async () => true })
    const args = { accounts: [{ id: 'a1' }], mainAccountId: 'a1' }
    const state = { ...ledger('NVDA', { horizon: 'swing' }), drafts: { AMD: { asset: 'AMD' } } }
    assert.deepEqual(await acts.generate({ user: { _id: 'u1' }, state, args }), { reason: 'read_pending' })
    assert.deepEqual(await acts.generateAll({ user: { _id: 'u1' }, state, args }), { reason: 'read_pending' })
    assert.deepEqual(setupReason('read_pending'), [409, 'I am still reading this name — Generate opens when the read lands'])
})

test('#2 a failed read is remembered: not asked again, and Generate opens — the user decides', async () => {
    onReadSettled(async () => true)
    const d = deps()
    await requestRead({ symbol: 'TSLA', horizon: 'swing', sessionId: 's1', userId: 'u1' }, d)
    d.queue.delete('TSLA')
    await settlePending(d)   // his run left nothing: failed
    assert.equal((await readFor('TSLA', 'swing', d, { sessionId: 's1' })).state, 'failed')
    const again = await requestRead({ symbol: 'TSLA', horizon: 'swing', sessionId: 's1', userId: 'u1' }, { ...d, queueName: async () => { throw new Error('must not queue') } })
    assert.equal(again.state, 'failed')
    assert.equal(await readPending(ledger('TSLA', { horizon: 'swing' }), d, { sessionId: 's1' }), false)
    // A day later it may be asked again.
    assert.equal((await readFor('TSLA', 'swing', { ...d, now: () => NOW + DAY + 1 }, { sessionId: 's1' })).state, 'missing')
    // CR #4: another session's build on the same name is not touched by it.
    assert.equal((await readFor('TSLA', 'swing', d, { sessionId: 's2' })).state, 'missing')
})

test('CR #8: two settles at once hand one read on ONCE — the passes run in turn', async () => {
    const handed = []
    onReadSettled(async (p) => { handed.push(p.symbol); await new Promise(r => setTimeout(r, 5)); return true })
    const d = deps()
    await requestRead({ symbol: 'NVDA', horizon: 'swing', sessionId: 's1', userId: 'u1' }, d)
    d.trades.set('NVDA', TRADE)
    await Promise.all([settlePending(d), settlePending(d)])
    assert.deepEqual(handed, ['NVDA'])
})

test('CR #4: the trader is told a read failed — never left building without a word', () => {
    assert.match(_buildReadSection({ symbol: 'NVDA', horizon: 'swing', kind: 'coverage', state: 'failed' }),
        /THE ANALYST COULD NOT MAKE A READ on NVDA for the swing trade \(his coverage\).*ask the user whether to build without it/)
})

test('#4 a landed read does not take over another desk\'s running chain — the line is posted, nothing is handed on', async () => {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'chn_atlas', status: 'running', origin: 'portfolio', steps: 2 } })
    await r.runner.readSettled({ userId: 'u1', sessionId: s.sessionId, symbol: 'NVDA', horizon: 'swing' }, { kind: 'coverage', state: 'ready', facts: 'buy' })
    assert.deepEqual((await rows(r.sessions, s)).map(m => m.agent), ['analyst'])
    assert.equal(r.queued.length, 0)
    const h = await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    assert.equal(h.chain.origin, 'portfolio', 'The portfolio manager keeps its chain')
})

test('#5 after a restart the waiting reads are found again on his queue rows — the session rides on the row', async () => {
    const back = deps({ waitingSessions: async () => [{ symbol: 'NVDA', sessionId: 's9', userId: 'u1', horizon: 'swing' }] })
    assert.deepEqual(await resumePending(back), { resumed: 1 })
    assert.deepEqual(pendingReads().map(p => [p.sessionId, p.symbol, p.kind, p.userId, p.horizon]), [['s9', 'NVDA', 'coverage', 'u1', 'swing']])
    assert.deepEqual(await resumePending(deps({ waitingSessions: async () => { throw new Error('down') } })), { resumed: 0 })
})

// ─── The TSLA drive (2026-11-12): "let's trade TSLA" — a first reply with no worksheet still gets the experts asked ─
test("the name his reply was on (its <asset> tag) reaches the state, so the reads are asked after a first reply with no worksheet", async () => {
    const { mentorNextState } = await import('../../services/desks/mentor.desk.js')
    assert.equal(mentorNextState(null, { reply: 'Asking the analyst and the technical analyst.', taggedAsset: 'TSLA' }).active_asset, 'TSLA')
    assert.deepEqual(readTarget(mentorNextState(null, { reply: 'x', taggedAsset: 'TSLA' })), { symbol: 'TSLA', horizon: null })
})

test('a FRESH deciding read is handed to the trader at once (his verdict is the turn it runs), and only once per session and name', async () => {
    const r = rig({ target: { symbol: 'TSLA', horizon: null }, request: async () => ({ kind: 'coverage', state: 'ready', decide: true, facts: 'The analyst buy, target 480.00', against: false }) })
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setAgentState({ sessionId: s.sessionId, userId: 'u1', agent: 'mentor', state: { active_asset: 'TSLA', draft: null } })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'user', out: { payload: { reply: 'Asking them.' } } })
    const [line, hand] = await rows(r.sessions, s)
    assert.equal(line.agent, 'analyst')
    assert.equal(line.content, 'TSLA: The analyst buy, target 480.00', 'no "null" horizon in the line')
    assert.equal(hand.kind, 'handoff')
    assert.equal(r.queued[0].agent, 'mentor')
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { payload: { reply: 'Long, swing.' } } })
    assert.equal(r.queued.length, 1, 'handed once')
})

// ─── The TSLA drive (2026-11-12): no "paused" / "needs your call" cards inside Mentor's own read chain ─────────────
test("inside a chain MENTOR started on his own read: no pause card and no 'needs your call' card — the chain just ends", async () => {
    // The read was already handed (no new hand-off this turn — a hand-off takes the chain over, the test below).
    const r = rig({ target: null })
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c1', status: 'running', origin: 'mentor', steps: 1, pauseRequested: true } })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { payload: { reply: 'Long, swing.', setup: { asset: 'TSLA' }, readiness: { ready: true } } } })
    const said = (await rows(r.sessions, s)).map(m => m.content)
    assert.ok(!said.some(c => /Paused while you spoke|needs your call/.test(c)), said.join(' | '))
    assert.equal((await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })).chain.status, 'done')
})

test("a chain ANOTHER desk started still pauses and asks (the portfolio manager's sleeve going through the trader is not his own)", async () => {
    const r = rig({ target: null })
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.sessions.setChain({ sessionId: s.sessionId, userId: 'u1', chain: { id: 'c2', status: 'running', origin: 'portfolio', steps: 1, pauseRequested: true } })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { payload: { reply: 'x' } } })
    assert.ok((await rows(r.sessions, s)).some(m => /Paused while you spoke/.test(m.content)))
})

test('the horizon must fit the trade that can be built — a day trade only when the entry can fill today (the TSLA drive)', async () => {
    const { readFileSync } = await import('node:fs')
    const p = readFileSync(new URL('../../prompts/mentor_system_prompt.md', import.meta.url), 'utf8')
    assert.match(p, /\*\*The horizon must fit the trade you can\s+build\*\*/)
    assert.match(p, /within about one daily ATR of the price, so it can fill today, and nothing waits on a\s+day close/)
})

test('a deciding read that LANDED is handed once: the next turn finding it fresh does not hand it again (CR 2026-11-12)', async () => {
    const ready = { kind: 'coverage', state: 'ready', decide: true, facts: 'f', against: false }
    const r = rig({ target: { symbol: 'TSLA', horizon: null }, request: async () => ready })
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.runner.readSettled({ userId: 'u1', sessionId: s.sessionId, symbol: 'TSLA', horizon: null }, ready)
    const before = (await rows(r.sessions, s)).length
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'chain', out: { payload: { reply: 'Long, swing.' } } })
    assert.equal((await rows(r.sessions, s)).length, before, 'no second the analyst line, no second hand-off')
    assert.equal(r.queued.length, 1, 'one the trader turn queued, by the landing only')
})

test('a FRESH deciding read handed after a turn ends that turn: no decision card, no carry on top of the hand-off', async () => {
    const r = rig({ target: { symbol: 'TSLA', horizon: null }, request: async () => ({ kind: 'coverage', state: 'ready', decide: true, facts: 'f', against: false }) })
    const s = await r.sessions.getActive({ userId: 'u1' })
    await r.runner.afterTurn({ user, sessionId: s.sessionId, agent: 'mentor', origin: 'user', out: { payload: { reply: 'Asking them.', cut_short: true } } })
    assert.equal(r.queued.length, 1, 'only the hand-off turn')
    assert.equal(r.queued[0].agent, 'mentor')
    assert.equal((await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })).chain.status, 'running')
})

test('"not a long now" is a warning, not a refusal: their numbers are the override, and nothing is asked after them (the TSLA drive, 2026-11-12)', async () => {
    const { readFileSync } = await import('node:fs')
    const p = readFileSync(new URL('../../prompts/mentor_system_prompt.md', import.meta.url), 'utf8')
    assert.match(p, /\*\*"Not a long now" is a WARNING, not a refusal\*\*/)
    assert.match(p, /Their numbers after a "not a long now" are their override: build it\.\*\* Never\s+refuse once they gave them/)
    assert.match(p, /"all the way" is never answered with a question/)
    assert.doesNotMatch(p, /"Not a long now" is an answer: say why, and\s+stop there/)
})
