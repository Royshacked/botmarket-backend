// THE FORECAST MODE's shell (docs/design/forecast-questions.md §1, §2, §5; Roy 2026-11-29): the card, what its answer leads
// to (Axl answers what the house tracks; a new question is built), the weekly cap (Roy and Marce none), the desk's turn
// (code: READY with a draft, or NOT BUILT), Confirm.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { makeSessionService } from '../../services/session.service.js'
import { forecastQuestions, questionsFor, needsQuestions, checkAnswers, BY_HOUSE, SHOW_HOUSE, BUILD_MINE } from '../../services/desks/questions.js'
import { makeAsking } from '../../services/desks/asking.js'
import { makeModes, MODES } from '../../services/desks/modes.js'
import { makeBuilds, generatable, buildTitle, declineReason, BUILDERS, buildLines } from '../../services/desks/builds.js'
import { forecastNextState, NOT_BUILT, forecastPath, weekUsedLine, answerSummary, _run } from '../../services/desks/forecast.desk.js'
import { makeForecastActions } from '../../services/desks/actions/forecast.actions.js'
import { weekStart, canAsk, recordQuestion, markQuestion, COLLECTION } from '../../services/forecastQuestions.service.js'
import { deskOf, PIPELINE_KEYS } from '../../services/desks/registry.js'

const user = { _id: 'u1', role: 'user' }

test('the card: the question (typed), by when (the house by default), and what to do with a near one (shown by default)', () => {
    const q = forecastQuestions()
    assert.deepEqual(q.map(x => x.id), ['question', 'by', 'near'])
    assert.deepEqual([q[0].options, q[0].other], [[], true])
    assert.equal(q[1].default, BY_HOUSE)
    assert.deepEqual(q[2].options.map(o => o.label), [SHOW_HOUSE, BUILD_MINE])
    assert.ok(q.every(x => x.header.length <= 12), 'headers fit the chip')
    assert.deepEqual(questionsFor('forecast'), q)
    assert.equal(needsQuestions('forecast', null, 'mode'), true)
    assert.equal(needsQuestions('forecast', { draft: {} }, 'mode'), false)
    assert.equal(checkAnswers(q, { question: { other: 'Will the Fed cut by June?' }, by: { choice: BY_HOUSE }, near: { choice: SHOW_HOUSE } }).ok, true)
    assert.equal(checkAnswers(q, { by: { choice: BY_HOUSE }, near: { choice: SHOW_HOUSE } }).reason, 'unanswered:question')
})

test('the mode: a builder with no desk key (no <route> names it), not routable, on the picker', () => {
    assert.equal(MODES.forecast, 'forecast')
    assert.ok(BUILDERS.includes('forecast'))
    assert.deepEqual([deskOf('forecast').desk, deskOf('forecast').routable, deskOf('forecast').admin], [null, false, false])
    assert.ok(!PIPELINE_KEYS.includes('forecast'))
})

test('forecastPath: new, a near one built anyway, a company with no part of its OWN → build; what the house can answer → answer; no check → failed', () => {
    assert.equal(forecastPath({ ok: true, verdict: 'new' }), 'build')
    assert.equal(forecastPath({ ok: true, verdict: 'close' }, { near: SHOW_HOUSE }), 'answer')
    assert.equal(forecastPath({ ok: true, verdict: 'close' }, { near: BUILD_MINE }), 'build')
    assert.equal(forecastPath({ ok: true, verdict: 'company' }, { ownPart: true }), 'answer')
    assert.equal(forecastPath({ ok: true, verdict: 'company' }, { ownPart: false }), 'build', 'a member row in a theme\'s part is not its own read (QUBT, 2026-11-29)')
    for (const v of ['same', 'not_a_question', 'refused']) assert.equal(forecastPath({ ok: true, verdict: v }, { near: BUILD_MINE }), 'answer', v)
    assert.equal(forecastPath({ ok: false }), 'failed')
    assert.match(weekUsedLine('2026-12-07T00:00:00.000Z'), /the next one opens on Monday, Dec 7/)
})

test('the cap: one built question a week (Monday UTC), the allow-list none; a failed one does not count; a read failure lets it through', async () => {
    assert.equal(weekStart(new Date('2026-12-02T15:00:00Z')).toISOString(), '2026-11-30T00:00:00.000Z')
    assert.equal(weekStart(new Date('2026-11-30T00:00:00Z')).toISOString(), '2026-11-30T00:00:00.000Z')
    assert.equal(weekStart(new Date('2026-12-06T23:59:00Z')).toISOString(), '2026-11-30T00:00:00.000Z', 'Sunday is the week\'s end')
    // The cap's own query (countDocuments, $in, $gte) — memDb has neither, so a collection that answers just these.
    const docs = []
    const coll = {
        insertOne: async (d) => { docs.push({ ...d }) },
        updateOne: async ({ id }, { $set }) => { Object.assign(docs.find(d => d.id === id) ?? {}, $set) },
        findOne: async ({ id }) => docs.find(d => d.id === id) ?? null,
        countDocuments: async (q) => docs.filter(d => d.userId === q.userId && q.status.$in.includes(d.status) && d.created_at >= q.created_at.$gte).length,
    }
    const db = { collection: () => coll }
    const deps = { db: async () => db, now: () => new Date('2026-12-02T10:00:00Z'), unlimited: () => ['roy'] }
    assert.deepEqual(await canAsk('u1', deps), { ok: true })
    const id = await recordQuestion({ userId: 'u1', question: 'Will the Fed cut by June?', verdict: 'new' }, deps)
    assert.deepEqual(await canAsk('u1', deps), { ok: false, reason: 'week_used', next: '2026-12-07T00:00:00.000Z' })
    await markQuestion(id, { status: 'failed' }, deps)
    assert.equal((await canAsk('u1', deps)).ok, true, 'a failed build is not the week\'s question')
    await markQuestion(id, { status: 'saved', run_id: 'r9' }, deps)
    assert.equal((await db.collection(COLLECTION).findOne({ id })).run_id, 'r9')
    assert.equal((await canAsk('u1', { ...deps, now: () => new Date('2026-12-08T10:00:00Z') })).ok, true, 'next week')
    assert.deepEqual(await canAsk('roy', deps), { ok: true, unlimited: true })
    assert.equal((await canAsk('u1', { ...deps, db: async () => { throw new Error('down') } })).ok, true)
})

test('the builds: done is a draft on the table; its title is the question; its no is "NOT BUILT —"; Axl\'s line for it', () => {
    assert.equal(generatable({ draft: {} }, 'forecast'), true)
    assert.equal(generatable({}, 'forecast'), false)
    assert.equal(buildTitle('forecast', { question: { other: 'Will the Fed cut by June 2027 or will it hold through the summer?' } }), '"Will the Fed cut by June 2027 or will it hold t…"')
    assert.equal(declineReason(`${NOT_BUILT} the house's places are full.`, 'forecast'), "the house's places are full.")
    assert.equal(declineReason('No trade: x', 'forecast'), null)
    assert.match(buildLines({ forecast: { build: { status: 'ready', title: '"Q"' } } })[0], /the forecast .*READY — the user reviews it and Confirms it/)
    assert.match(buildLines({ forecast: { build: { status: 'ready', title: '"Q"' }, draft: { kind: 'answer' } } })[0], /ANSWERED from what the house already tracks — its summary is shown; nothing to confirm/)
})

// THE TURN ON ITS OWN LANE (Roy, 2026-11-29: "pulsing checking or building under the user prompt box and when finished
// offering a summary like with other builders; Axl can talk about it after it already exists").
const deskDeps = (check, over = {}) => {
    const log = { records: [], marks: [], builds: [] }
    return { log, d: { check: async () => check, ownPart: async () => false, company: async (s) => `${s} — the house's read`, matchText: async (m) => `${m.question}\n  • Hikes: 40%`,
        canAsk: async () => ({ ok: true }), record: async (row) => { log.records.push(row); return 'fq_9' },
        build: async (a) => { log.builds.push(a); return { ok: true, draft: { kind: 'event', node: {} }, summary: 'The house would track it.', cost_usd: 1.2 } },
        mark: async (id, set) => { log.marks.push([id, set.status]) }, ...over } }
}
const turn = (d, question = { text: 'Will the Fed hike in January?', near: SHOW_HOUSE }) => _run({ state: { question }, common: { userId: 'u1' } }, d)

test('the turn: what the house tracks ends READY with an ANSWER summary (Done only) — nothing built, nothing recorded, the week kept', async () => {
    const { d, log } = deskDeps({ ok: true, verdict: 'same', match: { question: 'Does the Fed raise rates in January?' } })
    const r = await turn(d)
    assert.deepEqual(r.draft, { kind: 'answer', verdict: 'same' })
    assert.match(r.reply, /^\*\*The house already tracks this\.\*\* Nothing was built — your weekly question is kept\.\n\nDoes the Fed raise rates in January\?/)
    assert.deepEqual([log.records, log.builds], [[], []])
    assert.equal(r.question.verdict, 'same')
    const co = await turn(deskDeps({ ok: true, verdict: 'company', company: 'GEV' }, { ownPart: async () => true }).d, { text: 'Is GEV good?', near: SHOW_HOUSE })
    assert.match(co.reply, /^\*\*The house already reads GEV on its own\.\*\*[\s\S]*GEV — the house's read/)
    assert.match(answerSummary({ verdict: 'close', differs: 'by Dec, not June' }, 'Q\n  ONLY IF "P?" → Yes: these odds hold on that branch alone — say so, never as plain odds.'),
        /near question\*\* — by Dec, not June[\s\S]*these odds hold only on that branch\.[\s\S]*choose "Build mine anyway"/)
    assert.match(answerSummary({ verdict: 'not_a_question', reason: 'a view' }), /Not a question the forecast can decide\*\* — a view[\s\S]*Ask it as an event/)
})

test('the turn: a new question spends the week (recorded, built) → READY to Confirm; a company with no part of its own is built', async () => {
    const { d, log } = deskDeps({ ok: true, verdict: 'new' })
    const r = await turn(d, { text: 'Will the US go into recession in 2027?', by: 'Within a year', near: SHOW_HOUSE })
    assert.deepEqual([r.reply, r.draft.kind, r.question.recordId], ['The house would track it.', 'event', 'fq_9'])
    assert.deepEqual([log.records[0].userId, log.records[0].verdict, log.builds[0].by, log.builds[0].userId], ['u1', 'new', 'Within a year', 'u1'])
    assert.deepEqual(log.marks, [['fq_9', 'ready']])
    const co = deskDeps({ ok: true, verdict: 'company', company: 'QUBT' })
    await turn(co.d, { text: 'Is QUBT good for investment?', near: SHOW_HOUSE })
    assert.equal(co.log.builds[0].check.company, 'QUBT', 'no part of its own: its part is opened')
    const near = deskDeps({ ok: true, verdict: 'close', match: { question: 'by Dec?' } })
    await turn(near.d, { text: 'Will the Fed cut by June?', near: BUILD_MINE })
    assert.equal(near.log.builds.length, 1, 'built anyway')
})

test('the turn: NOT BUILT with why — the week used (nothing recorded), the build\'s refusal (marked declined), a failed check', async () => {
    const capped = deskDeps({ ok: true, verdict: 'new' }, { canAsk: async () => ({ ok: false, reason: 'week_used', next: '2026-12-07T00:00:00.000Z' }) })
    const c = await turn(capped.d)
    assert.match(c.reply, /^NOT BUILT — your question for this week is built already — the next one opens on Monday, Dec 7\./)
    assert.deepEqual([c.draft, capped.log.records.length], [undefined, 0])
    const no = deskDeps({ ok: true, verdict: 'new' }, { build: async () => ({ ok: false, reason: 'it asks whether an industry beats the market' }) })
    const n = await turn(no.d)
    assert.equal(n.reply, `${NOT_BUILT} it asks whether an industry beats the market.`)
    assert.deepEqual(no.log.marks, [['fq_9', 'declined']])
    assert.equal(forecastNextState({ question: {}, draft: { old: 1 } }, n).draft, null)
    assert.match((await turn(deskDeps({ ok: false }).d)).reply, /^NOT BUILT — the check against the forecast could not run/)
    assert.match((await _run({ state: {} }, deskDeps({}).d)).reply, /^NOT BUILT — there is no question/)
})

test('Confirm saves a built question and clears the table; an ANSWER has nothing to confirm', async () => {
    const q = { text: 'Will the Fed cut by June?', recordId: 'fq_1' }
    const saved = []
    const reviewed = []
    const actions = makeForecastActions({ save: async (d) => ({ ok: true, run_id: 'r2', draft: d }), mark: async (id, set) => { saved.push([id, set]) }, review: async (id) => { reviewed.push(id) } })
    const r = await actions.generate({ state: { draft: { x: 1 }, question: q } })
    assert.deepEqual([r.result.saved, r.result.run_id, r.seal, r.after], [true, 'r2', null, {}])
    assert.deepEqual(saved, [['fq_1', { status: 'saved', run_id: 'r2' }]])
    assert.deepEqual(reviewed, ['r2'], "on Roy's review card")
    assert.equal((await actions.generate({ state: {} })).reason, 'nothing_to_commit')
    assert.equal((await actions.generate({ state: { draft: { kind: 'answer' } } })).reason, 'nothing_to_commit')
    assert.equal((await makeForecastActions({ save: async () => ({ ok: false, reason: 'head_moved' }) }).generate({ state: { draft: {} } })).reason, 'head_moved')
})

function rig() {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const turns = []
    const runTurn = async (x) => { turns.push(x) }
    const builds = makeBuilds({ sessions, depth: () => 0, runTurn })
    const asks = makeAsking({ sessions, profiles: { read: async () => null }, runTurn, builds, coverage: { listSymbols: async () => [], getCoverageBySymbol: async () => null } })
    return { sessions, asks, turns, modes: makeModes({ sessions, asks }) }
}
async function answered(answers) {
    const r = rig()
    const s = await r.sessions.getActive({ userId: 'u1' })
    const { card } = await (await r.modes.setMode({ user, sessionId: s.sessionId, mode: 'forecast' })).done
    const out = await r.asks.answer({ user, sessionId: s.sessionId, seq: card, answers })
    const after = await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    const rows = await r.sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })
    return { ...r, out, after, rows }
}
const A = (q, near = SHOW_HOUSE) => ({ question: { other: q }, by: { choice: BY_HOUSE }, near: { choice: near } })

test('the card answered: it leaves nothing, the floor is Axl\'s, and the forecast\'s build starts at once on its own lane — no Axl turn, no chat line', async () => {
    const { out, after, rows, turns } = await answered({ ...A('Will the US go into recession in 2027?'), by: { choice: 'Within a year' } })
    assert.equal(out.agent, 'forecast')
    assert.equal(after.floor, 'axl')
    const st = after.agentState.forecast
    assert.deepEqual([st.build.status, st.question.text, st.question.by, st.question.near, st.asked], ['building', 'Will the US go into recession in 2027?', 'Within a year', SHOW_HOUSE, true])
    assert.equal(rows[0].ref.hidden, true)
    assert.ok(!rows.some(r => r.role === 'assistant' && r.kind !== 'questions'), 'no chat line: the pulse says it')
    assert.deepEqual(turns.map(t => [t.agent, t.text, t.origin]), [['forecast', 'Will the US go into recession in 2027?', 'opening']], 'the build\'s first turn — never Axl\'s')
    assert.equal((await answered(A('short'))).out.reason, 'no_question')
})

test('the turn: a GROUP is answered from the house rows (a new theme proposed by the read) — nothing built, nothing recorded, the week kept', async () => {
    const { d, log } = deskDeps({ ok: true, verdict: 'group', group: { name: 'Nuclear power', code: null, related: ['55105010'] } }, { group: async (c, q) => `READ of ${c.group.name} for ${q}` })
    assert.equal(forecastPath({ ok: true, verdict: 'group' }), 'answer')
    const r = await turn(d, { text: 'Will nuclear power companies be interesting over time?', near: SHOW_HOUSE })
    assert.deepEqual(r.draft, { kind: 'answer', verdict: 'group' })
    assert.match(r.reply, /^\*\*The house's read on Nuclear power\.\*\* Nothing was built — your weekly question is kept\.\n\nREAD of Nuclear power for Will nuclear power companies/)
    assert.deepEqual([log.records, log.builds], [[], []])
})

test('the turn: a group ADDED as a theme says so in the header — not "nothing was built"; one not added keeps the plain header', async () => {
    const check = { ok: true, verdict: 'group', group: { name: 'Nuclear power', code: null, related: [] } }
    const live = await turn(deskDeps(check, { group: async () => ({ text: 'IN SHORT: x', added: { ok: true, live: true, scored: { ok: true } } }) }).d, { text: 'Is nuclear interesting?', near: SHOW_HOUSE })
    assert.match(live.reply, /^\*\*Nuclear power — added as a theme the house now tracks, and read just now\.\*\* Your weekly question is kept\.\n\nIN SHORT: x/)
    const not = await turn(deskDeps(check, { group: async () => ({ text: 'IN SHORT: y', added: { ok: true, live: false, reasons: ['r'] } }) }).d, { text: 'Is nuclear interesting?', near: SHOW_HOUSE })
    assert.match(not.reply, /^\*\*The house's read on Nuclear power\.\*\* Nothing was built/)
    assert.match(answerSummary(check, 'B', { added: { live: true, already: 'live' } }), /^\*\*The house's read on Nuclear power\.\*\*/)
})
