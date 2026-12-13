import { test } from 'node:test'
import assert from 'node:assert/strict'

import { summaryText, entityText, questionLine, rankQuestions, companyOutlook, searchQuestions } from '../../services/network/story.js'

// The new network in words, for Axl (services/network/story.js).

const rd = (month, p_win, p_lose, call = null) => ({ month, by: '2027-06-01', p_win, p_lose, call })
const VIEW = { week: '2026-12-11',
    sectors: [{ code: 'S_10', name: 'Energy', readings: [rd(6, 0.2, 0.7, { side: 'down', size: 'medium' }), rd(24, 0.4, 0.5)] }],
    industries: [{ code: 'i1', name: 'Pharmaceuticals', readings: [rd(6, 0.65, 0.1, { side: 'up', size: 'small' })] }, { code: 'i2', name: 'Biotech', readings: [rd(6, 0.8, 0.05, { side: 'up', size: 'large' })] }],
    themes: [] }

test('summaryText: per kind, near and far, the calls up and down, strongest first; no week says so', () => {
    const t = summaryText(VIEW)
    assert.match(t, /network of 2026-12-11/)
    assert.match(t, /Sectors, near: up — none · down — Energy \(medium, 70%\)/)
    assert.match(t, /Industries, near: up — Biotech \(large, 80%\); Pharmaceuticals \(small, 65%\)/)
    assert.match(t, /Industries, far: up — none · down — none/)
    assert.match(summaryText({ week: null }), /no scored week/)
})

const timeline = Array.from({ length: 24 }, (_, k) => ({ by: 'x', p_win: k === 5 ? 0.7 : 0.4, p_lose: 0.2, call: k === 5 ? { side: 'up', size: 'small' } : null }))
const Q = { text: 'Will Q4 EPS beat?', date: '2027-01-28', dated: 'set', answers: [{ label: 'Beat', p: 0.6, moves: 'up', size: 'small' }, { label: 'Miss', p: 0.4, moves: 'down', size: 'medium' }] }
const PAGE = { code: 'C_ACME', name: 'Acme', kind: 'company', week: '2026-12-11', parents: [{ code: 'i1', name: 'Pharmaceuticals' }], timeline,
    now: [{ text: 'Raised guidance.', as_of: '2026-12-09' }], decided: [Q, { ...Q, text: 'Will the deal close?', date: '2027-06-30', dated: 'assessed', answers: [{ label: 'Yes', p: 0.3, moves: 'up', size: 'large' }, { label: 'No', p: 0.7, moves: 'none' }] }],
    movers: [{ text: 'Will the Fed cut?', helps: true, from: 'Economy', date: '2027-01-27', dated: 'set' }], companies: [] }

test('entityText: its reading near and far, what is happening, what is decided when (set or about), what moves it', () => {
    const t = entityText(PAGE)
    assert.match(t, /Acme \(company\) — under Pharmaceuticals/)
    assert.match(t, /By 6 months: called UP small \(win 70%, lose 20%\)\. By 24 months: no call \(win 40%, lose 20%\)/)
    assert.match(t, /- Raised guidance\. \(2026-12-09\)/)
    assert.match(t, /- Will Q4 EPS beat\? — decided on 2027-01-28: Beat 60% \(up small\) \/ Miss 40% \(down medium\)/)
    assert.match(t, /- Will the deal close\? — decided about 2027-06-30: Yes 30% \(up large\) \/ No 70%$/m)
    assert.match(t, /- Will the Fed cut\?: helps \(asked at Economy\), decided on 2027-01-27/)
    assert.equal(entityText(null), null)
    assert.equal(questionLine({ text: 'X?', answers: [] }), '- X?: ')
})

test('companyOutlook: its own reading and the ways up and down from its questions; unscored, its parent\'s; not held, null', async () => {
    const o = await companyOutlook('acme', { page: async (c) => (c === 'C_ACME' ? PAGE : null) })
    assert.deepEqual(o.odds.near, { on: 'company', name: 'Acme', call: 'win', p_win: 0.7, p_lose: 0.2 })
    assert.deepEqual(o.story.up.map(w => [w.answer, w.p]), [['Beat', 0.6], ['Yes', 0.3]])
    assert.deepEqual(o.story.down.map(w => w.answer), ['Miss'])
    const parent = { ...PAGE, code: 'i1', name: 'Pharmaceuticals', kind: 'industry' }
    const o2 = await companyOutlook('ACME', { page: async (c) => (c === 'C_ACME' ? { ...PAGE, timeline: [] } : c === 'i1' ? parent : null) })
    assert.deepEqual([o2.odds.near.on, o2.odds.near.name], ['industry', 'Pharmaceuticals'])
    assert.equal(await companyOutlook('ZZZ', { page: async () => null }), null)
})

test('rankQuestions / searchQuestions: two words shared at least, best first; nothing found says so', async () => {
    const qs = [{ id: 'a', entity: 'macro', text: 'Will the Fed cut rates in March 2027?', answers: [{ key: 'y', label: 'Yes' }, { key: 'n', label: 'No' }] },
        { id: 'b', entity: 'S_10', text: 'Will OPEC cut output?', answers: [] }, { id: 'c', entity: 'macro', text: 'Will the Fed hike?', answers: [] }]
    assert.deepEqual(rankQuestions('will the fed cut rates?', qs).map(q => q.id), ['a'])
    const read = async (record) => (record === 'question' ? qs : record === 'odds' ? [{ question: 'a', week: '2026-12-11', p: { y: 0.6, n: 0.4 } }] : [{ code: 'macro', name: 'The economy' }])
    const r = await searchQuestions('Does the Fed cut rates by March?', { read })
    assert.equal(r.found, true)
    assert.match(r.text, /Will the Fed cut rates in March 2027\?: Yes 60% \/ No 40% \[asked at The economy\]/)
    assert.deepEqual(await searchQuestions('bananas', { read }), { found: false })
})

test('entityText (code review 2026-12-13): the 6- and 24-month readings come from every month scored, not the timeline cut at the last question', () => {
    const page = { ...PAGE, timeline: timeline.slice(0, 3), readings: timeline }
    const t = entityText(page)
    assert.match(t, /By 6 months: called UP small/)
    assert.doesNotMatch(t, /By 6 months: not scored/)
})
