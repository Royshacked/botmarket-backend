// A USER'S QUESTION BUILT INTO THE NETWORK (services/situation/userQuestion.js; forecast-questions.md §4, Roy 2026-11-29):
// framed, given odds the house way, a node with effects and links, previewed (what it changes), and saved on Confirm as a
// new run from the latest — the users' places beside the caps (the oldest out), on Roy's review card.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkNode } from '../../services/situation/model.js'
import { buildUserQuestion, saveUserQuestion, applyQuestion, callMoves, summaryText, framePrompt, targetsOf, frameSchema } from '../../services/situation/userQuestion.js'
import { userOut, USER_CAP } from '../../services/situation/layers.js'
import { memDb } from '../helpers/memDb.js'
import { PARTS, CNODES, chooseParts } from '../../services/situation/companyParts.js'
import { LOOK } from '../../services/situation/companyLook.js'

const node = (id, question, ps, over = {}) => checkNode({ node_id: id, tree: `t_${id}`, question, set_by: 'llm', impact: 'high', layer: 'macro', asked_on: '2026-11-20', resolve_by: '2027-03-31',
    options: ps.map(([key, p, effects = []]) => ({ key, label: key[0].toUpperCase() + key.slice(1), p, signpost: 'x', effects })), ...over }).value
const up = (code, bucket = 'large') => ({ code, direction: 'up', bucket, why: 'w' })
const PREV = {
    run: { run_id: 'r1', kind: 'weekly', as_of: '2026-11-28', stats: { trees: { built_as: 'trees' }, sectors: { built: [] } } },
    state: { as_of: '2026-11-28', sections: {} }, sector_states: [],
    nodes: [node('n1', 'Does the Fed hike in January?', [['hikes', 0.4, [up('40101010')]], ['holds', 0.6]])],
    links: [], dropped: { dropped: [] },
    industries: [{ code: '40101010', name: 'Diversified Banks', level: 'sub_industry', p_win: 0.3, p_lose: 0.1, far: { p_win: 0.2, p_lose: 0.1 } }],
}

test('framePrompt and targets: the date, the user\'s date (or the house sets it), every scoring target by code', () => {
    const t = targetsOf({ industries: [...PREV.industries, { code: 'T_q', name: 'Quantum (theme)', level: 'theme' }] })
    assert.deepEqual(t[1], { code: 'T_q', name: 'Quantum', level: 'theme', theme: 'T_q' })
    const p = framePrompt('Will the Fed cut by June?', null, '2026-11-29', t)
    assert.match(p, /^TODAY: 2026-11-29\.\nTHE USER'S QUESTION: Will the Fed cut by June\?\nDECIDED BY: the house sets the date\./)
    assert.match(p, /40101010 — Diversified Banks\nT_q — Quantum$/)
    assert.match(framePrompt('Q?', 'Within 6 months', '2026-11-29', []), /DECIDED BY: Within 6 months \(the user's choice\)/)
    assert.ok(frameSchema().required.includes('refuse'))
})

test('the users\' places: USER_CAP beside the caps, the oldest out first; the house\'s questions never counted', () => {
    const users = Array.from({ length: USER_CAP + 2 }, (_, i) => node(`u${i}`, `Q${i}?`, [['yes', 0.5], ['no', 0.5]], { asked_by: { user: 'x', on: `2026-11-${String(10 + i).padStart(2, '0')}` } }))
    const out = userOut([...PREV.nodes, ...users])
    assert.deepEqual([...out.keys()].sort(), ['u0', 'u1'])
    assert.equal(users[0].asked_by.on, '2026-11-10', 'checkNode keeps asked_by')
})

test('applyQuestion: the question in, linked, spread and re-scored; callMoves names what moved 5 points; the summary says it', () => {
    const q = node('nq', 'Does the US enter a recession in 2027?', [['yes', 0.3, [up('40101010')]], ['no', 0.7]], { asked_by: { user: 'u1', on: '2026-11-29' } })
    const a = applyQuestion(PREV, { node: q, links: [{ from: { node_id: 'nq', option: 'yes' }, to: { node_id: 'n1', option: 'hikes' }, strength: 'small' }, { from: { node_id: 'gone', option: 'x' }, to: { node_id: 'n1', option: 'hikes' } }] })
    assert.ok(a.nodes.some(n => n.node_id === 'nq'))
    assert.equal(a.links.length, 1, 'a link to a node not in the run is dropped')
    assert.equal(a.industries.length, 1)
    assert.deepEqual(a.userDrops, [])
    const moves = callMoves(PREV.industries, [{ ...PREV.industries[0], p_win: 0.5 }])
    assert.deepEqual(moves.map(m => [m.name, m.window, m.win]), [['Diversified Banks', 'near', [0.3, 0.5]]])
    assert.deepEqual(callMoves(PREV.industries, PREV.industries), [])
    const s = summaryText(q, moves, new Map([['40101010', 'Diversified Banks']]))
    assert.match(s, /^\*\*Does the US enter a recession in 2027\?\*\* — decided by 2027-03-31\n\nThe house's odds:\n- Yes: 30% — moves Diversified Banks ↑\n- No: 70%/)
    assert.match(s, /Diversified Banks \(next 6 months\): win 30% → 50%/)
    assert.match(summaryText(q, []), /moves no call by 5 points/)
})

const deps = (over = {}) => {
    const saved = []
    return { saved, d: {
        latest: async () => ({ run_id: 'r1', as_of: '2026-11-28' }), read: async () => PREV, busy: async () => null, themes: async () => [],
        save: async (b) => { saved.push(b); return { ok: true, run_id: 'r2' } }, now: () => '2026-11-29', payer: async () => null, record: async () => {}, companies: async () => ({ nodes: [], links: [] }), stories: async () => ({ ok: true, stories: {} }), 
        call: async () => ({ data: { refuse: null, question: 'Does the US enter a recession in 2027?', layer: 'macro', options: [{ key: 'yes', label: 'Yes', rough: 30 }, { key: 'no', label: 'No', rough: 70 }], status_quo: 'no',
            impact: 'high', uncertainty: 'high', why: 'It moves rates and earnings.', industries: ['40101010', 'NOPE'], months: 13 } }),
        odds: async ({ only }) => ({ ok: true, odds: new Map([[[...only][0], { p: [0.3, 0.7], signposts: {}, resolve_by: '2027-12-31', reasoning: 'Growth is strong.', confidence: 'medium', lag: null }]]), cost_usd: 1.5 }),
        map: async (nodes) => ({ ok: true, effects: new Map([[`${nodes[0].node_id}|yes`, [{ code: '40101010', direction: 'down', bucket: 'large', why: 'loans' }]], [`${nodes[0].node_id}|no`, [{ code: '40101010', direction: 'up', bucket: 'large', why: 'x' }]]]), cost_usd: 0.2 }),
        links: async () => ({ ok: true, links: [], cost_usd: 0.1 }),
        ...over } }
}

test('the event build: framed, odds, mapped, linked → a draft (only the question) and a summary; nothing saved', async () => {
    const { d, saved } = deps()
    const r = await buildUserQuestion({ question: 'Will the US go into recession in 2027?', userId: 'u1' }, d)
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.draft.kind, 'event')
    assert.deepEqual([r.draft.node.question, r.draft.node.asked_by, r.draft.node.resolve_by], ['Does the US enter a recession in 2027?', { user: 'u1', on: '2026-11-29' }, '2027-12-31'])
    assert.deepEqual(r.draft.node.options[0].effects.map(e => e.code), ['40101010'])
    assert.deepEqual(r.draft.node.options[1].effects, [], 'the status quo ("no") moves nothing, whatever the mapping said')
    assert.equal(r.draft.head_run_id, 'r1')
    assert.ok(Math.abs(r.cost_usd - 1.8) < 1e-9)
    assert.match(r.summary, /The house's odds:\n- Yes: 30% — moves Diversified Banks ↓/)
    assert.equal(saved.length, 0)
})

test('the build says why it stops: refused by the framer, by the network\'s rules, asked already, no odds', async () => {
    const refuse = deps({ call: async () => ({ data: { ...((await deps().d.call()).data), refuse: 'it asks whether banks beat the market' } }) })
    assert.equal((await buildUserQuestion({ question: 'Do banks beat the S&P?' }, refuse.d)).reason, 'it asks whether banks beat the market')
    const one = deps({ call: async () => ({ data: { ...((await deps().d.call()).data), options: [{ key: 'yes', label: 'Yes', rough: 100 }] } }) })
    assert.match((await buildUserQuestion({ question: 'Q?' }, one.d)).reason, /2–4 answers/)
    const dup = deps({ call: async () => ({ data: { ...((await deps().d.call()).data), question: 'Does the Fed hike in January?' } }) })
    assert.equal((await buildUserQuestion({ question: 'Q?' }, dup.d)).reason, 'the house asks this already')
    const noOdds = deps({ odds: async () => ({ ok: false, reason: 'only 1 of 3 runs answered', cost_usd: 0.5 }) })
    assert.match((await buildUserQuestion({ question: 'Q?' }, noOdds.d)).reason, /^no odds: only 1 of 3/)
    assert.match((await buildUserQuestion({ question: 'Q?' }, deps({ latest: async () => { throw new Error('down') } }).d)).reason, /^the build failed \(down\)/)
})

test('Confirm: applied to the latest run NOW, saved as kind question (the run\'s date kept), on the review card, trees kept', async () => {
    const built = await buildUserQuestion({ question: 'Will the US go into recession in 2027?', userId: 'u1' }, deps().d)
    const { d, saved } = deps()
    const r = await saveUserQuestion(built.draft, d)
    assert.deepEqual([r.ok, r.run_id], [true, 'r2'])
    const b = saved[0]
    assert.deepEqual([b.run.kind, b.run.as_of, b.run.parent_run_id], ['question', '2026-11-28', 'r1'])
    assert.ok(b.nodes.some(n => n.node_id === built.draft.node.node_id && n.asked_by?.user === 'u1'))
    assert.deepEqual(b.stats.review, [{ node_id: built.draft.node.node_id, why: 'user_question' }])
    assert.deepEqual(b.stats.trees, { built_as: 'trees' })
    assert.equal(b.forecasts.length, 2)
    assert.equal(b.dropped.open + b.dropped.settled, 2)
    assert.equal((await saveUserQuestion(built.draft, deps({ busy: async () => ({ kind: 'weekly' }) }).d)).reason, 'network_busy')
    assert.equal((await saveUserQuestion(built.draft, deps({ read: async () => ({ ...PREV, nodes: [...PREV.nodes, built.draft.node] }) }).d)).reason, 'already_tracked')
    let n = 0
    assert.equal((await saveUserQuestion(built.draft, deps({ latest: async () => ({ run_id: n++ ? 'r9' : 'r1' }) }).d)).reason, 'head_moved')
    assert.equal((await saveUserQuestion({ kind: 'company' }, d)).reason, 'not_built')
})

// ── A COMPANY (§3): a one-company part on demand ──
const LOOKS = [{ symbol: 'QUBT', name: 'Quantum Computing Inc.', basket: 'sub_industry:45103010', cap: 2e9 }, { symbol: 'IONQ', name: 'IonQ', basket: 'sub_industry:45103010', cap: 9e9 },
    { symbol: 'TINY', name: 'Tiny Co', basket: 'sub_industry:45103010', cap: 1e8, illiquid: true }]
async function coDeps(over = {}) {
    const { db } = memDb()
    await db.collection(LOOK).insertMany(LOOKS.map(d => ({ ...d })))
    const built = []
    const qn = { ...node('cq1', 'Does QUBT report Q4 revenue above last year?', [['above', 0.66, [{ code: 'C_QUBT', direction: 'up', bucket: 'large', why: 'w' }]], ['below', 0.34]]), part: 'co:QUBT', status: 'live' }
    return { db, built, d: { ...deps().d, readDb: async () => db, writeDb: async () => db, fresh: async () => {},
        buildPart: async (part) => { built.push(part); return { ok: true, part: { key: part.key, kind: 'co', symbol: part.symbol, basket: part.basket, name: part.name, why: 'w', picked: [{ symbol: 'QUBT', exposure: 'x' }], network: [] }, nodes: [qn], links: [], cost_usd: 0.7 } },
        ...over } }
}

test('a company question: a co part on demand (the user\'s question its opening), previewed by its call; a name the look does not cover is said so', async () => {
    const { d, built } = await coDeps()
    const r = await buildUserQuestion({ question: 'Is QUBT good for investment?', check: { verdict: 'company', company: 'QUBT' }, userId: 'u1' }, d)
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual([built[0].key, built[0].kind, built[0].basket, built[0].source], ['co:QUBT', 'co', 'sub_industry:45103010', 'user'])
    assert.match(built[0].event.why, /^A USER asked: "Is QUBT good for investment\?"/)
    assert.deepEqual([r.draft.kind, r.draft.part.asked_by], ['company', { user: 'u1', on: '2026-11-29' }])
    assert.match(r.summary, /^\*\*QUBT — Quantum Computing Inc\.\*\*: the house's own read[\s\S]*What it will be read by:\n- Does QUBT report Q4 revenue above last year\? \(decided by 2027-03-31\) — Above 66% \/ Below 34%/)
    for (const sym of ['TINY', 'NOPE']) assert.match((await buildUserQuestion({ question: 'x', check: { verdict: 'company', company: sym } }, d)).reason, /only when they trade enough/)
})

test('Confirm a company: the part and its questions written, the read fresh; the users\' places full → the oldest closed; already open → refused', async () => {
    const { d, db } = await coDeps()
    for (let i = 0; i < USER_CAP; i++) await db.collection(PARTS).insertOne({ key: `co:U${i}`, kind: 'co', status: 'open', asked_by: { user: 'x', on: `2026-11-${String(10 + i).padStart(2, '0')}` } })
    await db.collection(PARTS).insertOne({ key: 'co:HOUSE', kind: 'co', status: 'open' })
    const built = await buildUserQuestion({ question: 'Is QUBT good?', check: { verdict: 'company', company: 'QUBT' }, userId: 'u1' }, d)
    let fresh = 0
    const r = await saveUserQuestion(built.draft, { ...d, fresh: async () => { fresh++ } })
    assert.deepEqual(r, { ok: true, part: 'co:QUBT' })
    const part = await db.collection(PARTS).findOne({ key: 'co:QUBT' })
    assert.deepEqual([part.status, part.asked_by.user, part.scores.head], ['open', 'u1', 'r1'])
    assert.equal((await db.collection(CNODES).find({ part: 'co:QUBT' }).toArray()).length, 1)
    assert.equal((await db.collection(PARTS).findOne({ key: 'co:U0' })).status, 'closed', 'the oldest user part')
    assert.equal((await db.collection(PARTS).findOne({ key: 'co:U1' })).status, 'open')
    assert.equal((await db.collection(PARTS).findOne({ key: 'co:HOUSE' })).status, 'open', 'never a house part')
    assert.equal(fresh, 1)
    assert.equal((await saveUserQuestion(built.draft, d)).reason, 'already_tracked')
    // The odds came back empty once: built again (one retry), the costs added.
    let calls = 0
    const flaky = await coDeps({ buildPart: async (part) => (++calls === 1 ? { ok: false, reason: `${part.key}: no odds (no odds were given)`, cost_usd: 0.05 } : (await coDeps()).d.buildPart(part)) })
    const again = await buildUserQuestion({ question: 'Is QUBT good?', check: { verdict: 'company', company: 'QUBT' } }, flaky.d)
    assert.deepEqual([again.ok, calls], [true, 2])
    assert.ok(Math.abs(again.cost_usd - 0.75) < 1e-9)
    assert.match((await buildUserQuestion({ question: 'x', check: { verdict: 'company', company: 'QUBT' } }, d)).reason, /already reads QUBT/)
})

test('chooseParts: a user\'s part keeps its own place beside CAPS.co — the house\'s openings still get theirs', () => {
    const open = [...Array.from({ length: 5 }, (_, i) => ({ key: `co:U${i}`, kind: 'co', asked_by: { user: 'x' } })), { key: 'co:H1', kind: 'co' }]
    const { open: fresh } = chooseParts([{ key: 'co:N1', kind: 'co' }, { key: 'co:N2', kind: 'co' }], open)
    assert.deepEqual(fresh.map(p => p.key), ['co:N1', 'co:N2'], 'only the one house part counts against the five')
})

test("Confirm's time (2026-12-03): on the build's head no run is read (the build's rows saved); a moved head re-scores; the head view's fresh read is never waited for", async () => {
    const { d, db } = await coDeps()
    const built = await buildUserQuestion({ question: 'Is QUBT good?', check: { verdict: 'company', company: 'QUBT' }, userId: 'u1' }, d)
    assert.equal(built.draft.head_run_id, 'r1')
    assert.ok(Array.isArray(built.draft.rows))
    let reads = 0
    const never = new Promise(() => {})
    const r = await saveUserQuestion(built.draft, { ...d, read: async () => { reads++; return PREV }, fresh: () => never })
    assert.deepEqual(r, { ok: true, part: 'co:QUBT' }, 'a fresh read that never ends does not hold the Confirm')
    assert.equal(reads, 0, 'the same head: no run read')
    assert.deepEqual((await db.collection(PARTS).findOne({ key: 'co:QUBT' })).scores.rows, built.draft.rows)
    // The head moved since the build: re-scored on the new one.
    const other = await coDeps()
    const b2 = await buildUserQuestion({ question: 'Is QUBT good?', check: { verdict: 'company', company: 'QUBT' }, userId: 'u1' }, other.d)
    let reads2 = 0
    const r2 = await saveUserQuestion(b2.draft, { ...other.d, latest: async () => ({ run_id: 'r2' }), read: async () => { reads2++; return PREV } })
    assert.equal(r2.ok, true)
    assert.equal(reads2, 1)
    assert.equal((await other.db.collection(PARTS).findOne({ key: 'co:QUBT' })).scores.head, 'r2')
})
