// Writing the trees (services/situation/grow.js; docs/design/situation-network-trees.md §3).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shapeQuestion, writeTrees, pathChance, levelOf, treeText, chainText, gapPlaces, openOf, storiesSchema, growSchema, gapsSchema, _setIO } from '../../services/situation/grow.js'

const INDS = [{ code: '35101010', name: 'Devices' }, { code: '35202010', name: 'Pharma' }, { code: '45301020', name: 'Semis' }]
const CODES = new Set(INDS.map(i => i.code))
const opt = (key, rough = 50) => ({ key, label: key.toUpperCase(), rough })
const raw = (question, over = {}) => ({ question, layer: 'macro', tree: 'T one', options: [opt('yes', 60), opt('no', 40)], impact: 'high', uncertainty: 'high', why: 'w', industries: [], core: 'none', from_answered: null, under: null, ...over })
const END = (n) => ({ branch: n, follow_ups: [], ends: 'stops' })

/** A model that answers by kind; `seen` keeps every call. */
function model({ stories = [], grow = (n) => Array.from({ length: n }, (_, i) => END(i + 1)), gaps = () => ({ industries: [], questions: [] }), core = () => [] }) {
    const seen = []
    _setIO({ payer: async () => null, record: async () => {}, system: (k) => k, call: async (a) => {
        seen.push(a)
        a.onUsage({ input_tokens: 1000, output_tokens: 100 }, 'claude-opus-5-5')
        if (a.systemPrompt === 'stories') return { data: { stories: /and nothing else/.test(a.user) ? core(a.user) : stories } }
        if (a.systemPrompt === 'gaps') { const d = gaps(a.user); if (d instanceof Error) throw d; return { data: d } }
        const n = Number(/THE BRANCHES TO HANDLE \((\d+)\)/.exec(a.user)[1]), d = grow(n, a.user)
        if (d instanceof Error) throw d
        return { data: { branches: d } }
    } })
    return seen
}
const write = (over = {}) => writeTrees({ text: 'THE STATE', industries: INDS, sectors: [], ...over })

test('schemas: every object closed and fully required', () => {
    const walk = (s) => { if (s?.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk) } if (s?.items) walk(s.items) }
    for (const s of [storiesSchema(), growSchema(), gapsSchema()]) walk(s)
})

test('shapeQuestion: rough sums to one, unknown industries go, a follow-up loses "it never came"', () => {
    const a = shapeQuestion(raw('Q?', { industries: ['35202010', '35202010', '99'], options: [opt('yes', 30), opt('no', 30)] }), CODES)
    assert.deepEqual(a.options.map(o => o.rough), [0.5, 0.5])
    assert.deepEqual(a.industries, ['35202010'])
    assert.deepEqual(shapeQuestion(raw('Q?', { options: [opt('a'), opt('b'), opt('not_imposed')] }), CODES, { followUp: true }).options.map(o => o.key), ['a', 'b'])
    assert.match(shapeQuestion(raw('Q?', { options: [opt('a'), opt('not_imposed')] }), CODES, { followUp: true }).refused, /2–4 answers/)
    assert.equal(shapeQuestion(raw('Q?', { options: [opt('a'), opt('not_imposed')] }), CODES).refused, undefined)
    for (const bad of [raw(''), raw('Q?', { options: [opt('a'), opt('a')] }), raw('Q?', { impact: 'huge' }), null]) assert.ok(shapeQuestion(bad, CODES).refused)
    assert.deepEqual(shapeQuestion(raw('Q?', { options: [opt('a', 0), opt('b', 0)] }), CODES).options.map(o => o.rough), [0.5, 0.5])
})

test('writeTrees: every answer is grown or ended, level by level to the depth limit; follow-ups keep their branch and story', async () => {
    const seen = model({ stories: [raw('Start?')], grow: (n, user) => Array.from({ length: n }, (_, i) => (/→ YES {3}/.test(user.split('\n').find(l => l.startsWith(`${i + 1}. "`))) ? { branch: i + 1, follow_ups: [raw(`Next ${i + 1} of ${n}?`, { layer: '45' })], ends: null } : END(i + 1))) })
    const r = await write({ maxDepth: 3 })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.questions.map(q => q.given), [null, { q: 'q1', option: 'yes' }, { q: 'q2', option: 'yes' }])
    assert.deepEqual(r.questions.map(q => q.tree), ['t_one', 't_one', 't_one'])
    assert.equal(r.questions[1].layer, '45')
    assert.equal(r.questions[0].options[1].ends, 'stops')
    assert.equal(r.questions[2].options[0].ends, null)          // at the limit: not asked
    assert.equal(seen.filter(a => a.systemPrompt === 'grow').length, 2)
    assert.deepEqual([r.stats.grown, r.stats.ended, r.stats.failed], [2, 2, 0])
    assert.ok(r.cost_usd > 0)
    const byId = new Map(r.questions.map(q => [q.id, q]))
    assert.equal(levelOf(r.questions[2], byId), 3)
    assert.ok(Math.abs(pathChance(r.questions[2], 'yes', byId) - 0.216) < 1e-9)
    assert.match(chainText(r.questions[1], 'no', byId), /"Start\?" → YES {2}⇒ {2}"Next 1 of 2\?" → NO/)
    assert.match(treeText(r.questions), /^1\. \(macro\) Start\?[^\n]*\n {2}2\. \(45\) \[if YES\] Next/)
})

test('writeTrees: a branch not worth it, a full tree, a failed or partial grow call and a refused follow-up are counted, never lost quietly', async () => {
    model({ stories: [raw('Start?', { options: [opt('yes', 95), opt('no', 5)] })] })
    const weak = await write({ minWorth: 0.3 })
    assert.deepEqual([weak.stats.asked, weak.stats.not_worth], [1, 1])
    model({ stories: [raw('A?'), raw('B?')] })
    const full = await write({ maxQuestions: 3 })
    assert.deepEqual([full.stats.asked, full.stats.no_room], [1, 3])
    assert.match(full.gaps.join(), /not grown: 3 questions is the stop/)
    model({ stories: [raw('A?')], grow: () => new Error('down') })
    const down = await write()
    assert.equal(down.ok, true)
    assert.equal(down.stats.failed, 2)
    assert.match(down.gaps.join(), /2 branches were not grown: down/)
    model({ stories: [raw('A?')], grow: () => [{ branch: 1, follow_ups: [raw('Bad?', { options: [opt('x'), opt('not_announced')] })], ends: null }, { branch: 9, follow_ups: [], ends: 'x' }] })
    const part = await write()
    assert.equal(part.stats.failed, 2)
    assert.equal(part.stats.refused.length, 1)
    assert.equal(part.questions.length, 1)
    assert.equal(openOf(part.questions, part.questions, 4).length, 2)
})

test('writeTrees: the gaps — covered by the tree, by a new question, or nothing open; a new one can reopen an ended branch and is grown itself', async () => {
    const seen = model({
        stories: [raw('Start?', { industries: ['45301020'] })],
        gaps: (user) => { assert.match(user, /NO QUESTION NAMES \(2\)/); assert.match(user, /At most 2 new questions/); return {
            industries: [{ code: '35101010', covered_by: 1, nothing_open: null }, { code: '35202010', covered_by: null, nothing_open: null }, { code: '45301020', covered_by: 1, nothing_open: null }],
            questions: [raw('Pharma?', { layer: '35', under: 2, industries: ['35202010'], options: [opt('a'), opt('b'), opt('not_imposed')] }), raw('Alone?', { layer: '35', tree: 'own' }), raw('Third?')] } },
    })
    const r = await write({ sectors: ['35', '45'] })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.questions.map(q => q.question), ['Start?', 'Pharma?', 'Alone?'])
    assert.deepEqual(r.questions[1].given, { q: 'q1', option: 'no' })
    assert.equal(r.questions[0].options.find(o => o.key === 'no').ends, null)
    assert.equal(r.questions[2].tree, 'own')
    assert.deepEqual(r.questions[0].industries, ['45301020', '35101010'])
    assert.deepEqual(r.stats.coverage.find(c => c.sector === '35'), { sector: '35', industries: 2, open: 2, by_new: 1, by_tree: 1, nothing: 0 })
    assert.equal(r.stats.coverage.find(c => c.sector === '45').open, 0)
    assert.equal(seen.filter(a => a.systemPrompt === 'gaps').length, 1)
    assert.ok(r.questions.slice(1).every(q => q.options.every(o => o.ends === 'stops')))
    model({ stories: [raw('Start?')], gaps: () => new Error('down') })
    assert.match((await write({ sectors: ['35'] })).gaps.join(), /Health Care: its uncovered industries were not looked at \(down\)/)
    assert.deepEqual([6, 13, 24].map(gapPlaces), [2, 5, 8])
})

test('writeTrees: a story can start from an answered question; no usable story, or a failed call, is a clear failure', async () => {
    model({ stories: [raw('After it?', { from_answered: 1 }), raw('Other?', { from_answered: 7 })] })
    const r = await write({ answered: [{ node_id: 'n1', resolved: { option: 'imposed' } }] })
    assert.deepEqual(r.questions.map(q => q.answered), [{ node_id: 'n1', option: 'imposed' }, null])
    model({ stories: [raw('')] })
    assert.match((await write()).reason, /no usable story/)
    _setIO({ call: async () => { throw new Error('overloaded') } })
    assert.match((await write()).reason, /not written: overloaded/)
})

test('writeTrees: a core subject with no story is asked for once more; still none is a gap; another subject is not taken', async () => {
    const all = (xs) => xs.map(c => raw(`${c}?`, { core: c }))
    const seen = model({ stories: [raw('Fed?', { core: 'inflation_fed_rates' }), raw('Own?')], core: (user) => { assert.match(user, /nothing else: growth_jobs, energy, tariffs_trade, geopolitics/); return [...all(['growth_jobs', 'growth_jobs', 'energy', 'tariffs_trade']), raw('Extra?')] } })
    const r = await write({ maxDepth: 1 })
    assert.deepEqual(r.questions.map(q => q.core), ['inflation_fed_rates', null, 'growth_jobs', 'energy', 'tariffs_trade'])
    assert.equal(r.stats.stories, 5)
    assert.match(r.gaps.join(), /no story on geopolitics$/)
    assert.equal(seen.filter(a => a.systemPrompt === 'stories').length, 2)
    const full = model({ stories: all(['inflation_fed_rates', 'growth_jobs', 'energy', 'tariffs_trade', 'geopolitics']) })
    assert.deepEqual((await write({ maxDepth: 1 })).gaps, [])
    assert.equal(full.length, 1)
})

test('writeTrees: one question under two answers of the same question is counted', async () => {
    model({ stories: [raw('Start?')], grow: (n) => Array.from({ length: n }, (_, i) => ({ branch: i + 1, follow_ups: [raw('What is the Baker Hughes rig count in June?')], ends: null })) })
    assert.equal((await write({ maxDepth: 2 })).stats.repeated.length, 1)
})
