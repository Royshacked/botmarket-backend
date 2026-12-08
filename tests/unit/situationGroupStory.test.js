import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { groupPaths } from '../../services/situation/companyStory.js'
import { groupsOf, groupStoryTick, storyPrompt, batchOf, _reset, MAX_FAILS } from '../../services/situation/groupStory.js'

// A group's story, the same as a company's (Roy, 2026-12-08).

const node = (id, q, opts, o = {}) => ({ node_id: id, question: q, status: 'live', kind: 'open', resolve_by: '2027-01-31', options: opts, ...o })
const opt = (key, p, effects) => ({ key, label: key, p, effects })
const NODES = [
    node('n1', 'Does oil rise?', [opt('yes', 0.6, [{ code: '101010', direction: 'up', bucket: 'medium', why: 'more rigs' }]), opt('no', 0.4, [{ code: '101010', direction: 'down', bucket: 'small', why: 'fewer rigs' }])]),
    node('n2', 'Is it done?', [opt('x', 1, [{ code: '101010', direction: 'up', bucket: 'large' }])], { status: 'resolved' }),
    node('n3', 'Theme?', [opt('a', 0.5, [{ code: 'T_x', direction: 'down', bucket: 'small' }])]),
]
const RUN = { run: { as_of: '2026-12-07' }, nodes: NODES, industries: [
    { code: '101010', level: 'sub_industry', name: 'Drilling', p_win: 0.6, p_lose: 0.2, far: { p_win: 0.5, p_lose: 0.3 } },
    { code: 'T_x', level: 'theme', name: 'Robots (theme)', p_win: 0.3, p_lose: 0.5 },
    { code: '151010', level: 'sub_industry', name: 'Quiet', p_win: 0.3, p_lose: 0.3 },
    { code: 'market', level: 'market', name: 'SPY' },
] }

test('groupPaths: live questions moving the code, lift and sink as a company\'s lines; resolved ones out', () => {
    const p = groupPaths('101010', { headNodes: NODES, asOf: '2026-12-07' })
    assert.deepEqual(p.up.map(l => [l.question, l.answer, l.p, l.size]), [['Does oil rise?', 'yes', 0.6, 'medium']])
    assert.deepEqual(p.down.map(l => l.answer), ['no'])
    assert.equal(p.questions.length, 1)
})

test('groupsOf: batched by sector (themes apart), a group with no path left out, no market', () => {
    const by = groupsOf(RUN)
    assert.deepEqual([...by.keys()], ['10', 'themes'])
    assert.deepEqual(by.get('themes')[0].name, 'Robots')
    assert.equal(batchOf({ code: 'S_45', level: 'sector' }), '45')
    assert.match(storyPrompt(by.get('10'), '2026-12-07'), /GROUP 101010 — Drilling \(industry\): near win 60% \/ lose 20%/)
})

function deps(o = {}) {
    const saved = [], calls = []
    return { saved, calls, d: {
        on: async () => true, latest: async () => ({ run_id: 'r1', as_of: '2026-12-07' }), read: async () => RUN, written: async () => [],
        save: async (rows) => { saved.push(...rows) }, system: () => 's', payer: async () => null, record: () => {}, now: () => 'now',
        call: async ({ user }) => { calls.push(user); return { data: { stories: [...user.matchAll(/GROUP (\S+) —/g)].map(m => ({ code: m[1], text: `Story of ${m[1]}.` })) } } },
        ...o } }
}
beforeEach(() => _reset())

test('the tick writes every due group, a call a batch; then done; off on a reader', async () => {
    const x = deps()
    assert.deepEqual(await groupStoryTick(x.d), { wrote: 2, failed: 0 })
    assert.equal(x.calls.length, 2)
    assert.deepEqual(x.saved.map(r => [r.code, r.text, r.on, r.run_id]), [['101010', 'Story of 101010.', '2026-12-07', 'r1'], ['T_x', 'Story of T_x.', '2026-12-07', 'r1']])
    assert.deepEqual(await groupStoryTick({ ...x.d, written: async () => ['101010', 'T_x'] }), { done: 'r1' })
    assert.deepEqual(await groupStoryTick({ ...x.d, on: async () => false }), { off: true })
})

test('a failing call: counted, and after MAX_FAILS the run is stopped (logged)', async () => {
    const x = deps({ call: async () => { throw new Error('down') } })
    const r = await groupStoryTick(x.d)
    assert.deepEqual(r, { wrote: 0, failed: 2 })
    await groupStoryTick(x.d)
    assert.match((await groupStoryTick(x.d)).stopped, new RegExp(`${MAX_FAILS} failed batches`))
})

test('a story for a code not asked is dropped', async () => {
    const x = deps({ call: async () => ({ data: { stories: [{ code: 'ZZZ', text: 'x' }, { code: '101010', text: 'ok' }] } }) })
    await groupStoryTick(x.d)
    assert.deepEqual(x.saved.map(r => r.code), ['101010'])
})
