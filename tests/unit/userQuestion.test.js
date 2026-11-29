// A USER'S QUESTION BUILT INTO THE NETWORK (services/situation/userQuestion.js; forecast-questions.md §4, Roy 2026-11-29):
// framed, given odds the house way, a node with effects and links, previewed (what it changes), and saved on Confirm as a
// new run from the latest — the users' places beside the caps (the oldest out), on Roy's review card.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkNode } from '../../services/situation/model.js'
import { buildUserQuestion, saveUserQuestion, applyQuestion, callMoves, summaryText, framePrompt, targetsOf, frameSchema } from '../../services/situation/userQuestion.js'
import { userOut, USER_CAP } from '../../services/situation/layers.js'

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
        save: async (b) => { saved.push(b); return { ok: true, run_id: 'r2' } }, now: () => '2026-11-29', payer: async () => null, record: async () => {},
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

test('the build says why it stops: refused by the framer, by the network\'s rules, asked already, no odds, a company (next step)', async () => {
    const refuse = deps({ call: async () => ({ data: { ...((await deps().d.call()).data), refuse: 'it asks whether banks beat the market' } }) })
    assert.equal((await buildUserQuestion({ question: 'Do banks beat the S&P?' }, refuse.d)).reason, 'it asks whether banks beat the market')
    const one = deps({ call: async () => ({ data: { ...((await deps().d.call()).data), options: [{ key: 'yes', label: 'Yes', rough: 100 }] } }) })
    assert.match((await buildUserQuestion({ question: 'Q?' }, one.d)).reason, /2–4 answers/)
    const dup = deps({ call: async () => ({ data: { ...((await deps().d.call()).data), question: 'Does the Fed hike in January?' } }) })
    assert.equal((await buildUserQuestion({ question: 'Q?' }, dup.d)).reason, 'the house asks this already')
    const noOdds = deps({ odds: async () => ({ ok: false, reason: 'only 1 of 3 runs answered', cost_usd: 0.5 }) })
    assert.match((await buildUserQuestion({ question: 'Q?' }, noOdds.d)).reason, /^no odds: only 1 of 3/)
    assert.match((await buildUserQuestion({ question: 'Is QUBT good?', check: { verdict: 'company', company: 'QUBT' } }, deps().d)).reason, /single company is built next/)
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
