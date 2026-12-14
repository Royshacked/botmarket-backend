// Step 3, the state, and the OUTLOOK (services/network/state.js, outlook.js, moves.js; network-architecture.md §4, §7a, §9).
// No network call.
import { _setIO as _setCall } from '../../services/network/call.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { statePrompt, shapeNow, writeState, lastStates, layersOf, stateLines, stateWeek, _setIO } from '../../services/network/state.js'
import { outlookOf, neighboursOutlook, latestOdds, outlookLines } from '../../services/network/outlook.js'
import { parentMovesOf, moveLine } from '../../services/network/moves.js'
import { linkEntities, neighboursOf } from '../../services/network/entities.js'
import { RECORDS } from '../../services/network/records.js'
import { KINDS } from '../../services/network/kinds.js'

_setCall({ payer: async () => null })
const WEEK = '2026-12-11'
const ENTITIES = linkEntities({ themes: [], covered: [], gics: new Map() }, [{ code: '453010', kind: 'industry', name: 'Semiconductors' }, { code: '451020', kind: 'industry', name: 'IT Services' }])
const by = new Map(ENTITIES.map(e => [e.code, e]))
const ART = [{ title: 'Chip orders rose', source: 'Reuters', published_at: '2026-12-08T00:00:00Z', url: 'https://a.com/1', text: 'Up 9%.' },
    { title: 'SHAREHOLDER ALERT: class action', source: 'PR', published_at: '2026-12-09T00:00:00Z', url: 'https://b.com', text: '' }]
const NOW = { happening: [{ text: 'Orders rose 9%.', as_of: '2026-12-08', tag: 'fact', sources: [] }], decides: [{ driver: 'AI spending', today: 'rising', up_if: 'more', down_if: 'less', sources: [] }], undecided: [] }
const ANSWER = { happening: [{ text: 'Orders rose 9%.', as_of: '2026-12-08', cites: [1], tag: 'fact' }], decides: [{ driver: 'AI spending', today: 'rising', up_if: 'more', down_if: 'less', cites: [1] }], undecided: [{ text: 'Export rule', when: '2027-03', cites: [] }] }

test('the NOW: one message for every kind; code adds the measures, the moves, the last NOW and what was answered', () => {
    for (const e of ENTITIES.filter(x => KINDS[x.kind].hasState)) assert.match(statePrompt(e, WEEK, { articles: [] }), new RegExp(`^${KINDS[e.kind].word.toUpperCase()}: `), e.code)
    const p = statePrompt(by.get('453010'), WEEK, { articles: ART.slice(0, 1), parentMoves: [{ with: 'S_45', ratio: 1.4, fit: 0.41, days: 500 }], names: new Map([['S_45', 'Information Technology']]),
        last: { week: '2026-12-04', now: NOW }, answered: [{ text: 'Will the rule pass?', answered: { answer: 'yes', on: '2026-12-10' }, answers: [{ key: 'yes', label: 'It passed' }] }] })
    for (const want of ['INDUSTRY: Semiconductors. THE WEEK\'S DATE: 2026-12-11', 'It moves about 1.40% for each 1% Information Technology moves; that explains 41%', 'ITS LAST NOW (2026-12-04):', '"Will the rule pass?" was answered: It passed.', '[1] 2026-12-08']) assert.ok(p.includes(want), want)
})

test('shapeNow: cites become sources, a date after the week is the week, an empty statement is dropped', () => {
    const { now, dropped } = shapeNow({ ...ANSWER, happening: [...ANSWER.happening, { text: 'Later', as_of: '2027-01-01', cites: [5], tag: 'x' }, { text: ' ', as_of: WEEK, cites: [], tag: 'fact' }] }, WEEK, ART)
    assert.deepEqual([now.happening.length, dropped, now.happening[1].as_of, now.happening[1].tag, now.happening[0].sources[0].url], [2, 1, WEEK, 'reading', 'https://a.com/1'])
    assert.deepEqual(now.undecided[0], { text: 'Export rule', when: '2027-03', sources: [] })
})

test('writeState: the model writes it; no news and nothing answered keeps the last one by code; only its own series kept', async () => {
    const calls = []
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => { calls.push(a); return { data: ANSWER } } })
    const m = (id) => ({ id, label: id, unit: '%', date: '2026-12-09', value: 4.9, avg12: 4.5, past: null })
    const got = { articles: ART, measured: [m('DGS10'), m('GDPC1')], gaps: [] }
    const macro = await writeState(by.get('macro'), WEEK, { got, run: 'r' })
    assert.equal(macro.ok, true)
    assert.equal(RECORDS.state.check(macro.state), null)
    assert.deepEqual([macro.state.measured.length, calls.length, calls[0].user.includes('SHAREHOLDER')], [2, 1, false], 'noise is dropped')
    const semis = await writeState(by.get('453010'), WEEK, { got, moves: [{ with: 'S_45', ratio: 1.4, fit: 0.4, days: 9 }] })
    assert.deepEqual([semis.state.measured, semis.state.parent_moves.length], [[], 1], 'an industry keeps none of the economy\'s series')
    const kept = await writeState(by.get('S_45'), WEEK, { got: { articles: [], measured: [], gaps: ['none'] }, last: { week: '2026-12-04', now: NOW, nothing_new_since: null } })
    assert.deepEqual([kept.state.now, kept.state.nothing_new_since, kept.state.model, calls.length], [NOW, '2026-12-04', null, 2])
    assert.equal(RECORDS.state.check({ ...kept.state, entity: 'S_45', week: WEEK }), null)
    _setIO({ call: async () => ({ data: { happening: [], decides: [], undecided: [] } }) })
    assert.deepEqual(await writeState(by.get('world'), WEEK, { got }).then(r => [r.ok, r.reason]), [false, 'the NOW came back empty'])
    _setIO({ call: async () => { throw new Error('down') } })
    assert.deepEqual(await writeState(by.get('world'), WEEK, { got }).then(r => [r.ok, r.reason]), [false, 'down'])
})

test('lastStates and layersOf', () => {
    const s = [{ entity: 'a', week: '2026-11-27' }, { entity: 'a', week: '2026-12-04' }, { entity: 'a', week: WEEK }, { entity: 'b', week: WEEK }]
    assert.deepEqual([...lastStates(s, WEEK)].map(([c, x]) => [c, x.week]), [['a', '2026-12-04']])
    assert.deepEqual(layersOf(ENTITIES.filter(e => e.layer !== null)), [1, 2])
})

test('stateWeek: the top layer first; the index writes its own now (2026-12-14); one written this week is left; a failure stops nothing', async () => {
    const order = [], saved = []
    _setIO({
        read: async (record) => (record === 'entity' ? ENTITIES : record === 'state' ? [{ entity: 'world', week: WEEK }] : []),
        moves: async () => new Map([['453010', { moves: [{ with: 'S_45', ratio: 1.2, fit: 0.5, days: 300 }, { with: 'M_SPY', ratio: 1.1, fit: 0.3, days: 300 }, { with: '451020', ratio: 0.5, fit: 0.1, days: 300 }], on: WEEK }]]),
        readWeek: async (es) => { order.push(es.map(e => e.layer)); return { read: new Map(es.map(e => [e.code, { articles: ART, measured: [], gaps: [] }])), cost_usd: 0.1 } },
        call: async (a) => (a.user.startsWith('INDUSTRY: IT Services') ? { data: null, stopReason: 'refused' } : { data: ANSWER }),
        save: async (record, docs) => { saved.push(...docs) },
    })
    const r = await stateWeek(WEEK)
    assert.deepEqual(order.map(l => [...new Set(l)]), [[1], [2]])
    assert.equal(saved.some(s => s.entity === 'world'), false)
    assert.ok(saved.some(s => s.entity.startsWith('M_')), 'an index has a NOW of its own')
    assert.deepEqual([r.written, r.failed.map(f => f.code)], [ENTITIES.filter(e => e.layer !== null).length - 2, ['451020']])
    assert.deepEqual(saved.find(s => s.entity === '453010').parent_moves.map(m => m.with), ['S_45', 'M_SPY'], 'its parent and the index, not a neighbour')
    assert.ok(stateLines(saved.find(s => s.entity === '453010')).join('\n').includes('HOW IT MOVES WITH WHAT IS ABOVE IT (code):'))
    saved.length = 0
    _setIO({ save: async (record, docs) => { if (docs[0].entity === 'S_45') throw new Error('db down'); saved.push(...docs) } })
    const again = await stateWeek(WEEK, { redo: true })
    assert.deepEqual(again.failed.map(f => [f.code, f.reason]), [['451020', 'the state call returned no answer (refused)'], ['S_45', 'not saved: db down']])
    assert.ok(saved.length > 5, 'each state saved on its own: one failed save loses only itself')
})

test('moves: a parent\'s and an index\'s; the line says the ratio and how much it explains', () => {
    const moves = new Map([['S_45', { moves: [{ with: 'macro', ratio: 1, fit: 0.2, days: 10 }, { with: 'M_QQQ', ratio: 1.3, fit: null, days: 4 }], on: WEEK }]])
    assert.deepEqual(parentMovesOf(by.get('S_45'), moves).map(m => m.with), ['macro', 'M_QQQ'])
    assert.deepEqual(parentMovesOf(by.get('world'), moves), [])
    assert.equal(moveLine({ with: 'M_QQQ', ratio: 1.3, fit: null, days: 4 }, 'Nasdaq-100'), 'It moves about 1.30% for each 1% Nasdaq-100 moves (too few days to tell; 4 days).')
})

test('neighbours: above, below and beside, never itself', () => {
    assert.deepEqual(neighboursOf(by.get('macro'), by).sort(), [...by.get('macro').under, 'world'].sort())
    assert.ok(neighboursOf(by.get('453010'), by).includes('451020') && neighboursOf(by.get('453010'), by).includes('S_45'))
    assert.equal(neighboursOf(by.get('453010'), by).includes('S_10'), false)
    assert.deepEqual(neighboursOf(by.get('M_SPY'), by), [])
})

test('the OUTLOOK: open questions with their latest odds, what reaches it; the circle guard keeps its own numbers out', () => {
    const q = (id, entity, extra = {}) => ({ id, entity, text: `${id}?`, by: '2027-06-01', asked_week: '2026-12-04', status: 'open', after: null, answers: [{ key: 'a', label: 'A', moves: 'up', size: 'small' }, { key: 'b', label: 'B', moves: 'none', size: 'none' }], ...extra })
    const records = {
        questions: [q('q1', 'S_45'), q('q2', '453010'), q('q3', '453010', { status: 'answered' }), q('q4', 'S_45', { asked_week: '2026-12-18' })],
        odds: [{ question: 'q1', week: '2026-12-04', p: { a: 0.3, b: 0.7 } }, { question: 'q1', week: WEEK, p: { a: 0.6, b: 0.4 } }, { question: 'q1', week: '2026-12-18', p: { a: 1, b: 0 } }],
        influences: [{ from: { question: 'q1', answer: 'a' }, to: { entity: '453010' }, direction: 'up', size: 'medium', starts: 'now', lasts: 'quarters', why: 'w', week: WEEK },
            { from: { question: 'q2', answer: 'a' }, to: { entity: 'S_45' }, direction: 'up', size: 'small', starts: 'now', lasts: 'weeks', why: 'back', week: WEEK }],
    }
    assert.equal(latestOdds(records.odds, WEEK).get('q1').week, WEEK)
    const o = outlookOf('453010', WEEK, records)
    assert.deepEqual([o.questions.map(x => x.id), o.reaching.map(r => [r.from.entity, r.from.p])], [['q2'], [['S_45', 0.6]]])
    const n = neighboursOutlook(by.get('453010'), by, WEEK, records)
    assert.equal(n.some(x => x.entity === '453010'), false, 'never its own')
    assert.deepEqual(n.find(x => x.entity === 'S_45').reaching, [], 'its own answer reaching a neighbour is its own number coming back')
    assert.match(outlookLines(o, new Map([['S_45', 'IT']])).join('\n'), /- from IT: if "A" \(60%\), up, medium, from now, for quarters: w/)
})
