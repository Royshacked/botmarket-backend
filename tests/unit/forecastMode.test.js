// THE FORECAST MODE's shell (docs/design/forecast-questions.md §1, §2, §5; Roy 2026-11-29): the card, what its answer leads
// to (Axl answers what the house tracks; a new question is built), the weekly cap (Roy and Marce none), the desk's turn
// (code: READY with a draft, or NOT BUILT), Confirm.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memDb } from '../helpers/memDb.js'
import { makeSessionService } from '../../services/session.service.js'
import { forecastQuestions, questionsFor, needsQuestions, checkAnswers, BY_HOUSE, SHOW_HOUSE, BUILD_MINE } from '../../services/desks/questions.js'
import { makeAsking, forecastPath, weekUsedLine } from '../../services/desks/asking.js'
import { forecastNote } from '../../services/desks/forecastNote.js'
import { makeModes, MODES } from '../../services/desks/modes.js'
import { makeBuilds, generatable, buildTitle, declineReason, BUILDERS, buildLines } from '../../services/desks/builds.js'
import { forecastDesk, forecastNextState, NOT_BUILT, _setDeps as setDeskDeps } from '../../services/desks/forecast.desk.js'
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

test('forecastPath: new, a near one built anyway, a company with no part → build; everything the house can answer → Axl', () => {
    assert.equal(forecastPath({ ok: true, verdict: 'new' }), 'build')
    assert.equal(forecastPath({ ok: true, verdict: 'close' }, { near: SHOW_HOUSE }), 'answer')
    assert.equal(forecastPath({ ok: true, verdict: 'close' }, { near: BUILD_MINE }), 'build')
    assert.equal(forecastPath({ ok: true, verdict: 'company' }, { hasPart: true }), 'answer')
    assert.equal(forecastPath({ ok: true, verdict: 'company' }, { hasPart: false }), 'build')
    for (const v of ['same', 'not_a_question', 'refused']) assert.equal(forecastPath({ ok: true, verdict: v }, { near: BUILD_MINE }), 'answer', v)
    assert.equal(forecastPath({ ok: false }), 'answer', 'a failed check: Axl says what he can')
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
})

test('the desk\'s turn is code: READY with the draft and the record marked; NOT BUILT with why; Confirm saves, clears the table', async () => {
    const marks = []
    setDeskDeps({ build: async ({ question }) => ({ ok: true, draft: { question }, summary: 'The house would track it.', cost_usd: 1.2 }), mark: async (id, set) => { marks.push([id, set.status]) } })
    const q = { text: 'Will the Fed cut by June?', recordId: 'fq_1' }
    const ok = await forecastDesk.run({ state: { question: q } })
    assert.deepEqual([ok.reply, ok.draft], ['The house would track it.', { question: 'Will the Fed cut by June?' }])
    assert.deepEqual(forecastNextState({ question: q }, ok), { question: q, draft: { question: 'Will the Fed cut by June?' } })
    setDeskDeps({ build: async () => ({ ok: false, reason: 'it asks whether an industry beats the market' }) })
    const no = await forecastDesk.run({ state: { question: q } })
    assert.equal(no.reply, `${NOT_BUILT} it asks whether an industry beats the market.`)
    assert.equal(forecastNextState({ question: q, draft: { old: 1 } }, no).draft, null)
    assert.deepEqual(marks, [['fq_1', 'ready'], ['fq_1', 'declined']])
    assert.match((await forecastDesk.run({ state: {} })).reply, /^NOT BUILT — there is no question/)

    const saved = []
    const reviewed = []
    const actions = makeForecastActions({ save: async (d) => ({ ok: true, run_id: 'r2', draft: d }), mark: async (id, set) => { saved.push([id, set]) }, review: async (id) => { reviewed.push(id) } })
    const r = await actions.generate({ state: { draft: { x: 1 }, question: q } })
    assert.deepEqual([r.result.saved, r.result.run_id, r.seal, r.after], [true, 'r2', null, {}])
    assert.deepEqual(saved, [['fq_1', { status: 'saved', run_id: 'r2' }]])
    assert.deepEqual(reviewed, ['r2'], "on Roy's review card")
    assert.equal((await actions.generate({ state: {} })).reason, 'nothing_to_commit')
    assert.equal((await makeForecastActions({ save: async () => ({ ok: false, reason: 'head_moved' }) }).generate({ state: { draft: {} } })).reason, 'head_moved')
})

function rig(forecast) {
    const { db } = memDb()
    const sessions = makeSessionService({ getDb: async () => db })
    const turns = []
    const runTurn = async (x) => { turns.push(x) }
    const builds = makeBuilds({ sessions, depth: () => 0, runTurn })
    const asks = makeAsking({ sessions, profiles: { read: async () => null }, runTurn, builds, coverage: { listSymbols: async () => [], getCoverageBySymbol: async () => null }, forecast })
    return { sessions, asks, turns, modes: makeModes({ sessions, asks }) }
}
const FC = (check, over = {}) => ({ check: async () => check, hasPart: async () => false, canAsk: async () => ({ ok: true }), record: async () => 'fq_9', ...over })
async function answered(forecast, answers) {
    const r = rig(forecast)
    const s = await r.sessions.getActive({ userId: 'u1' })
    const { card } = await (await r.modes.setMode({ user, sessionId: s.sessionId, mode: 'forecast' })).done
    const out = await r.asks.answer({ user, sessionId: s.sessionId, seq: card, answers })
    const after = await r.sessions.get({ sessionId: s.sessionId, userId: 'u1' })
    const rows = await r.sessions.allMessagesSince({ sessionId: s.sessionId, userId: 'u1', afterSeq: 0 })
    return { ...r, out, after, rows }
}
const A = (q, near = SHOW_HOUSE) => ({ question: { other: q }, by: { choice: BY_HOUSE }, near: { choice: near } })

test('a question the house tracks: the card leaves nothing, the floor is Axl\'s, and his turn runs on the user\'s question — nothing built', async () => {
    const { out, after, rows, turns } = await answered(FC({ ok: true, verdict: 'same', match: { question: 'Q' } }), A('Will the Fed hike in January?'))
    assert.deepEqual([out.agent, out.answered], ['axl', true])
    assert.equal(after.floor, 'axl')
    assert.equal(after.agentState.forecast.build, undefined)
    assert.equal(rows[0].ref.hidden, true)
    assert.deepEqual(turns.map(t => [t.agent, t.text, t.origin]), [['axl', 'Will the Fed hike in January?', 'user']])
    // Axl is told why nothing was built (Roy, 2026-11-29: "no indication in ui that something happens").
    assert.deepEqual(turns[0].input.forecast, { verdict: 'same', reason: null, near: 'Q', company: null })
})

test('forecastNote: why a Forecast-mode question was not built, said first — the week\'s question kept; none on any other turn', () => {
    assert.match(forecastNote({ verdict: 'same' }), /FORECAST MODE[\s\S]*NOT built: the house already tracks this exact question\. Nothing was built and their weekly question is kept\. Say that in ONE short line first/)
    assert.match(forecastNote({ verdict: 'close', near: 'Does the Fed cut by Dec 31?' }), /a near question \("Does the Fed cut by Dec 31\?"\)[\s\S]*"Build mine anyway"/)
    assert.match(forecastNote({ verdict: 'not_a_question', reason: 'a view' }), /asks for a view or advice[\s\S]*\(a view\)[\s\S]*as an event/)
    assert.match(forecastNote({ verdict: 'failed' }), /could not run just now/)
    assert.equal(forecastNote(null), null)
    assert.equal(forecastNote({}), null)
})

test('a new question: recorded, then the forecast build starts in the background with the question on its table; Axl\'s chat', async () => {
    const recorded = []
    const { out, after, turns } = await answered(FC({ ok: true, verdict: 'new' }, { record: async (row) => { recorded.push(row); return 'fq_9' } }), { ...A('Will the US go into recession in 2027?'), by: { choice: 'Within a year' } })
    assert.equal(out.agent, 'forecast')
    assert.equal(after.floor, 'axl')
    const st = after.agentState.forecast
    assert.deepEqual([st.build.status, st.question.text, st.question.by, st.question.recordId, st.asked], ['building', 'Will the US go into recession in 2027?', 'Within a year', 'fq_9', true])
    assert.deepEqual([recorded[0].userId, recorded[0].verdict], ['u1', 'new'])
    // No chat line for a build: its pulse under the prompt says it (Roy, 2026-11-29).
    const { rows } = await answered(FC({ ok: true, verdict: 'new' }), A('Will the US go into recession in 2027?'))
    assert.ok(!rows.some(r => r.agent === 'forecast' && r.role === 'assistant' && r.kind !== 'questions'))
    assert.deepEqual(turns.map(t => [t.agent, t.text, t.origin]), [['forecast', 'Will the US go into recession in 2027?', 'opening']], 'the build\'s first turn')
})

test('a near one built anyway is a build; the week used: a line from the forecast, nothing built, nothing recorded', async () => {
    const near = await answered(FC({ ok: true, verdict: 'close', match: { question: 'by Dec?' } }), A('Will the Fed cut by June?', BUILD_MINE))
    assert.equal(near.after.agentState.forecast.build.status, 'building')
    assert.equal(near.after.agentState.forecast.question.near.question, 'by Dec?')
    let recorded = 0
    const capped = await answered(FC({ ok: true, verdict: 'new' }, { canAsk: async () => ({ ok: false, reason: 'week_used', next: '2026-12-07T00:00:00.000Z' }), record: async () => { recorded++ } }), A('Will the US go into recession in 2027?'))
    assert.equal(capped.out.capped, true)
    assert.equal(capped.after.agentState.forecast.build, undefined)
    assert.match(capped.rows.at(-1).content, /You've built your question for this week — the next one opens on Monday, Dec 7/)
    assert.equal(recorded, 0)
    assert.equal((await answered(FC({ ok: true, verdict: 'new' }), A('short'))).out.reason, 'no_question')
})
