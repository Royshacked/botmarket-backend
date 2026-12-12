// Step 4, ask (services/network/ask.js, windows.js; network-architecture.md §6, §9). No network call.
import { _setIO as _setCall } from '../../services/network/call.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkQuestion, readAsked, askContext, askPrompt, askEntity, askWeek, aboveOf, asksPerformance, refsIn, whyNew, _setIO } from '../../services/network/ask.js'
import { windowOf, dayAfter, NEAR_DAYS, FAR_DAYS } from '../../services/network/windows.js'
import { linkEntities, roundsOf } from '../../services/network/entities.js'
import { RECORDS } from '../../services/network/records.js'
import { KINDS } from '../../services/network/kinds.js'

_setCall({ payer: async () => null })
const WEEK = '2026-12-11'
const ENTITIES = linkEntities({ themes: [], covered: [], gics: new Map() }, [{ code: '453010', kind: 'industry', name: 'Semiconductors' }, { code: '451020', kind: 'industry', name: 'IT Services' }])
const by = new Map(ENTITIES.map(e => [e.code, e]))
const NOW = { happening: [{ text: 'Orders rose 9%.', as_of: '2026-12-08', tag: 'fact', sources: [] }], decides: [{ driver: 'AI spending', today: 'rising', up_if: 'more', down_if: 'less', sources: [] }], undecided: [] }
const STATE = { entity: 'S_45', week: WEEK, now: NOW, measured: [], parent_moves: [], nothing_new_since: null, model: 'm', run: 'r' }
const A = (key, moves, size, then = 'nothing as big comes next') => ({ key, label: key.replace(/_/g, ' '), moves, size, starts: moves === 'none' ? null : 'now', lasts: moves === 'none' ? null : 'quarters', then })
const Q = (over = {}) => ({ text: 'Will AI capex guidance for 2027 rise above $500bn by June 2027?', driver: 'AI spending', today: '$450bn (2026-11)',
    answers: [A('above', 'up', 'medium'), A('about_the_same', 'none', 'none', ''), A('below', 'down', 'medium')], as_today: 'about_the_same', one_sided: '', by: '2027-03-01', date: 'set', timing: false, decided_by: 'Q1 guidance calls', after: null, after_answer: null, why: 'it is their demand', ...over })
const QUIET = (side, window) => ({ side, window, answer: 'quiet', question: null, why: 'nothing can' })
let n = 0
_setIO({ id: () => `q_${++n}` })

test('the windows: near by 183 days, far by 730, nothing on the week or past it', () => {
    assert.deepEqual([windowOf(WEEK, WEEK), windowOf(WEEK, dayAfter(WEEK, NEAR_DAYS)), windowOf(WEEK, dayAfter(WEEK, NEAR_DAYS + 1)), windowOf(WEEK, dayAfter(WEEK, FAR_DAYS)), windowOf(WEEK, dayAfter(WEEK, FAR_DAYS + 1))],
        [null, 'near', 'far', 'far', null])
})

test('checkQuestion: the rules code holds (§6)', () => {
    assert.equal(checkQuestion(Q(), WEEK).ok, true)
    const why = (over) => checkQuestion(Q(over), WEEK).reason
    assert.match(why({ answers: [A('a', 'up', 'small')] }), /2 to 4 answers/)
    assert.match(why({ as_today: 'above' }), /as today.*moves up/)
    assert.match(why({ as_today: 'nope' }), /as_today/)
    assert.match(why({ answers: [A('above', 'up', 'none'), A('about_the_same', 'none', 'none'), A('below', 'down', 'small')] }), /moves up with no size/)
    assert.match(why({ answers: [A('above', 'up', 'small'), A('about_the_same', 'none', 'none')] }), /no better answer and worse answer/)
    assert.equal(checkQuestion(Q({ answers: [A('above', 'up', 'small'), A('about_the_same', 'none', 'none')], one_sided: 'it cannot fall below zero' }), WEEK).ok, true)
    assert.match(why({ by: dayAfter(WEEK, FAR_DAYS + 1) }), /is not after/, 'a question dated outside its window is refused')
    assert.match(why({ by: WEEK }), /is not after/)
    assert.match(why({ text: 'Will Semiconductors beat the S&P 500 by June?' }), /rises, falls or beats/)
    assert.match(why({ decided_by: ' ' }), /decided_by/)
    assert.match(why({ answers: [{ ...A('above', 'up', 'medium'), starts: null }, A('about_the_same', 'none', 'none'), A('below', 'down', 'medium')] }), /when that starts/)
    // A reference is read where the lists are known (readAsked); a product name in the entity's material is a name.
    assert.deepEqual(refsIn('After N1 finds growth above 3%, will it hold?', { N: 2, A: 0 }), ['N1'])
    assert.deepEqual(refsIn('Will TSMC N2 reach volume production by 2027-06-30?', { N: 3, A: 0 }, 'TSMC N2 ramp slipped'), [], 'a name in the material')
    assert.deepEqual(refsIn('Will A18 shipments beat plan?', { N: 3, A: 0 }), [], 'no A list: A18 is a name')
    assert.equal(asksPerformance('Will average hourly earnings growth trail the Consumer Price Index by June 2027?'), false, 'a price index is not the market')
    assert.equal(asksPerformance('Will banks outperform the market by June?'), true)
    assert.equal(checkQuestion(Q({ text: 'Will Q1 2027 revenue grow above 5%?' }), WEEK).ok, true, 'a quarter is not a reference')
    assert.equal(asksPerformance('Will the S&P 500 close above 7000 by June?'), true)
    assert.equal(asksPerformance('Will S&P 500 earnings growth stay above 8%?'), false)
    assert.equal(asksPerformance('Will crude stocks fall below 400m barrels?'), false)
})

test('the Question record refuses a date outside the windows', () => {
    const q = { id: 'q', entity: 'S_45', text: 't', by: '2027-03-01', asked_week: WEEK, answers: Q().answers, as_today: 'about_the_same', after: null, event: 'q', status: 'open' }
    assert.equal(RECORDS.question.check(q), null)
    assert.match(RECORDS.question.check({ ...q, by: dayAfter(WEEK, FAR_DAYS + 1) }), /window/)
})

test('readAsked: follow-ups hang under a moving answer, no sooner, and carry the first question as their event', () => {
    const own = [{ id: 'old1', entity: 'S_45', text: 'Old one', by: '2027-02-01', answers: Q().answers, as_today: 'about_the_same', event: 'old1', status: 'open' }]
    const ctx = { own, others: [], under: [], code: 'S_45' }
    const data = { questions: [Q(), Q({ text: 'Follow-up after above', after: 'N1', after_answer: 'above', by: '2027-06-01' }),
        Q({ text: 'Under as today', after: 'N1', after_answer: 'about_the_same' }), Q({ text: 'Too soon', after: 'N1', after_answer: 'below', by: '2027-01-01' }),
        Q({ text: 'Under an old one', after: 'Q1', after_answer: 'below', by: '2027-02-02' }), Q({ text: 'Under a refused one', after: 'N3', after_answer: 'above' }), Q({ text: 'Old one' })],
    places: [{ side: 'win', window: 'near', answer: 'new', question: 'N1', why: '' }, { side: 'lose', window: 'near', answer: 'existing', question: 'Q1', why: '' }, QUIET('win', 'far'), { side: 'lose', window: 'far', answer: 'quiet', question: null, why: '' }],
    under: [] }
    const r = readAsked(data, WEEK, ctx)
    assert.deepEqual(r.questions.map(q => q.text), [Q().text, 'Follow-up after above', 'Under an old one'])
    const [root, follow, old] = r.questions
    assert.deepEqual([follow.after, follow.event, old.after, old.event], [{ question: root.id, answer: 'above' }, root.id, { question: 'old1', answer: 'below' }, 'old1'])
    assert.equal(root.event, root.id)
    for (const want of [/N3.*"as today"/, /N4.*no later than what it hangs under/, /N6.*not a question that stands/, /N7.*already asked/, /lose \/ far: quiet without a reason/]) assert.ok(r.refused.some(x => want.test(x)), String(want))
    assert.deepEqual(r.places.map(p => p.filled), [true, true, true, false])
    assert.equal(r.places[1].question, 'old1')
})

test('readAsked: an answer neither followed up nor said why is a gap; places need the right window and way; everything under is accounted for', () => {
    const ctx = { own: [], others: [{ q: { id: 'eco1', entity: 'macro', text: 'Fed cuts?', by: '2027-03-01', answers: Q().answers, as_today: 'about_the_same' }, from: 'macro' }], under: ['451020', '453010'], code: 'S_45' }
    const data = { questions: [Q({ answers: [A('above', 'up', 'medium', ''), A('about_the_same', 'none', 'none', ''), A('below', 'down', 'medium')] })],
        places: [{ side: 'win', window: 'far', answer: 'new', question: 'N1', why: '' }, { side: 'lose', window: 'near', answer: 'existing', question: 'A1', why: 'the Fed' }, { side: 'win', window: 'near', answer: 'new', question: 'N1', why: '' }, QUIET('lose', 'far')],
        under: [{ entity: "453010: Semiconductors", questions: ["N1"], why: "" }, { entity: "451020", questions: [], why: "" }] }
    const r = readAsked(data, WEEK, ctx)
    assert.equal(r.questions.length, 1, 'kept, with the rule in the gaps')
    assert.ok(r.refused.some(x => /"above" is neither followed up/.test(x)))
    assert.ok(r.refused.some(x => /win \/ far:.*not in the far window/.test(x)))
    assert.deepEqual(r.places.map(p => [p.filled, p.question]), [[true, r.questions[0].id], [true, 'eco1'], [false, null], [true, null]])
    assert.deepEqual(r.under.map(u => [u.entity, u.accounted]), [['451020', false], ['453010', true]])
    assert.ok(r.refused.some(x => /451020, under it: neither/.test(x)))
})

test('set and assessed dates (Roy, 2026-12-12): an assessed outcome hangs under a timing question\'s "it happens", on its day', () => {
    assert.match(checkQuestion(Q({ date: 'someday' }), WEEK).reason, /set nor assessed/)
    const T = (over = {}) => Q({ text: 'Will the merger close by 2027-09-30?', date: 'assessed', timing: true, by: '2027-09-30', as_today: 'no',
        answers: [A('closes', 'none', 'none', ''), A('no', 'none', 'none', '')], ...over })
    assert.equal(checkQuestion(T(), WEEK).ok, true, 'a timing question may move nothing on either answer')
    assert.match(checkQuestion(T({ date: 'set' }), WEEK).reason, /assessed date/)
    assert.match(checkQuestion(T({ answers: [A('closes', 'none', 'none'), A('no', 'none', 'none'), A('maybe', 'up', 'small')] }), WEEK).reason, /two answers/)
    const ctx = { own: [], others: [], under: [], code: 'S_45' }
    const outcome = (over = {}) => Q({ text: 'On what terms does it close?', date: 'assessed', after: 'N1', after_answer: 'closes', by: '2027-09-30', ...over })
    const ok = readAsked({ questions: [T(), outcome()], places: [], under: [] }, WEEK, ctx)
    assert.deepEqual(ok.questions.map(q => [q.timing, q.date, q.after?.answer ?? null]), [[true, 'assessed', null], [false, 'assessed', 'closes']])
    assert.ok(!ok.refused.some(r => /^N[12]/.test(r)), ok.refused.join(' '))
    const late = readAsked({ questions: [T(), outcome({ by: '2027-10-30' })], places: [], under: [] }, WEEK, ctx)
    assert.ok(late.refused.some(r => /N2.*on its date \(2027-09-30\)/.test(r)))
    assert.ok(late.refused.some(r => /N1.*"closes" moves nothing and has no outcome/.test(r)))
    const alone = readAsked({ questions: [Q({ date: 'assessed' })], places: [], under: [] }, WEEK, ctx)
    assert.ok(alone.refused.some(r => /needs a timing question/.test(r)))
    const strait = readAsked({ questions: [T({ answers: [A('closes', 'down', 'large', 'the closing is the move'), A('no', 'none', 'none', '')] })], places: [], under: [] }, WEEK, ctx)
    assert.ok(!strait.refused.some(r => /^N1/.test(r)), 'an event that is itself the move needs no outcome')
})

test('askContext: its own open questions, those above (every layer up) and beside it, and what is under it', () => {
    const qs = [['macro', 'q_m'], ['world', 'q_w'], ['S_45', 'q_s'], ['S_10', 'q_e'], ['453010', 'q_i'], ['451020', 'q_b']].map(([entity, id]) => ({ id, entity, text: id, by: '2027-03-01', answers: Q().answers, as_today: 'about_the_same', status: 'open', asked_week: WEEK }))
    const semis = askContext(by.get('453010'), by, WEEK, { questions: [...qs, { id: 'x', entity: '453010', status: 'dropped', asked_week: WEEK }], odds: [], influences: [] })
    assert.deepEqual([semis.own.map(q => q.id), semis.others.map(o => o.q.id).sort(), semis.under], [['q_i'], ['q_b', 'q_m', 'q_s', 'q_w'], []])
    assert.deepEqual(aboveOf(by.get('453010'), by), ['S_45', 'macro', 'world'])
    const sector = askContext(by.get('S_45'), by, WEEK, { questions: qs, odds: [], influences: [] })
    assert.ok(sector.others.some(o => o.q.id === 'q_e'), 'another sector is beside it')
    assert.deepEqual(sector.under, ['451020', '453010'])
})

test('roundsOf: each entity after everything above it, the economy and the world before the sectors', () => {
    const rounds = roundsOf(ENTITIES.filter(e => e.layer !== null), by).map(r => r.map(e => e.kind))
    assert.deepEqual(rounds.map(r => [...new Set(r)].sort()), [['economy', 'world'], ['sector'], ['industry']])
})

test('askPrompt: one message for every kind, the windows as days, a kind with no value told so', () => {
    const ctx = { own: [], others: [], reaching: [], under: [] }
    for (const e of ENTITIES.filter(x => KINDS[x.kind].hasState)) assert.match(askPrompt(e, WEEK, { state: { ...STATE, entity: e.code }, context: ctx }), new RegExp(`^${KINDS[e.kind].word.toUpperCase()}: `))
    const p = askPrompt(by.get('macro'), WEEK, { state: STATE, context: { ...ctx, under: ['S_45'] }, names: new Map([['S_45', 'Information Technology']]), refused: ['N1: bad.'] })
    for (const want of [`by ${dayAfter(WEEK, NEAR_DAYS)} (183 days)`, `by ${dayAfter(WEEK, FAR_DAYS)} (730 days)`, 'IT HAS NO VALUE OF ITS OWN', '- S_45: Information Technology', 'YOUR LAST ANSWER BROKE', '- N1: bad.']) assert.ok(p.includes(want), want)
    assert.ok(!askPrompt(by.get('S_45'), WEEK, { state: STATE, context: ctx }).includes('NO VALUE OF ITS OWN'))
})

test('askEntity: a broken answer is sent back once; the better one is kept and what is still wrong is a gap', async () => {
    const ctx = { own: [], others: [], reaching: [], under: [] }
    const good = { questions: [Q()], places: [{ side: 'win', window: 'near', answer: 'new', question: 'N1', why: '' }, { side: 'lose', window: 'near', answer: 'new', question: 'N1', why: '' }, QUIET('win', 'far'), QUIET('lose', 'far')], under: [] }
    const calls = []
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => { calls.push(a); return { data: calls.length === 1 ? { ...good, places: [] } : good } } })
    const r = await askEntity(by.get('S_45'), WEEK, { state: STATE, context: ctx, run: 'r' })
    assert.deepEqual([r.ok, calls.length, r.asked.gaps, r.questions.length], [true, 2, [], 1])
    assert.match(calls[1].user, /YOUR LAST ANSWER BROKE/)
    for (const q of r.questions) assert.equal(RECORDS.question.check(q), null)
    assert.equal(RECORDS.state.check({ ...STATE, asked: r.asked }), null)
    calls.length = 0
    _setIO({ call: async (a) => { calls.push(a); return { data: { ...good, places: [] } } } })
    const still = await askEntity(by.get('S_45'), WEEK, { state: STATE, context: ctx })
    assert.deepEqual([still.ok, calls.length, still.asked.gaps.length], [true, 2, 4])
    _setIO({ call: async () => { throw new Error('down') } })
    assert.deepEqual(await askEntity(by.get('S_45'), WEEK, { state: STATE, context: ctx }).then(x => [x.ok, x.reason]), [false, 'the asking call failed: down'])
})

test('askWeek: the top layer first; only entities with a NOW; asked ones left unless redo, which drops what it asked once the new ones are in', async () => {
    const order = [], saved = []
    const good = { questions: [Q()], places: [{ side: 'win', window: 'near', answer: 'new', question: 'N1', why: '' }, { side: 'lose', window: 'near', answer: 'new', question: 'N1', why: '' }, QUIET('win', 'far'), QUIET('lose', 'far')], under: [] }
    const stored = { entity: ENTITIES, state: ['macro', 'S_45', '453010'].map(entity => ({ ...STATE, entity, ...(entity === 'S_45' ? { asked: { places: [], under: [], gaps: [] } } : {}) })),
        question: [{ ...Q(), id: 'mine', entity: '453010', asked_week: WEEK, status: 'open', event: 'mine' }], influence: [], odds: [] }
    _setIO({ read: async (record) => stored[record], series: async () => ({ measured: new Map(), gaps: [] }),
        call: async (a) => { order.push(a.user.split(':')[0]); return { data: good } },
        save: async (record, docs) => { saved.push([record, docs.map(d => d.status ?? d.entity)]); return {} } })
    const r = await askWeek(WEEK, { codes: ['macro', 'S_45', '453010'] })
    assert.deepEqual([...new Set(order)], ['ECONOMY', 'INDUSTRY'], 'the sector was asked already this week')
    assert.equal(r.asked, 2)
    order.length = 0; saved.length = 0
    await askWeek(WEEK, { codes: ['453010'], redo: true })
    assert.deepEqual(saved[0], ['question', ['dropped', 'open']], 'the old dropped and the new saved in one write')
    assert.deepEqual(saved.map(s => s[0]), ['question', 'state'])
    // A failed asking drops nothing: the entity keeps what it had.
    saved.length = 0
    _setIO({ read: async (record) => stored[record], series: async () => ({ measured: new Map(), gaps: [] }),
        call: async () => { throw new Error('timeout') }, save: async (record, docs) => { saved.push([record, docs.map(d => d.status ?? d.entity)]); return {} } })
    const failed = await askWeek(WEEK, { codes: ['453010'], redo: true })
    assert.deepEqual([failed.failed.length, saved.length], [1, 0])
})

test('whyNew: after its first week, a new question needs a NOW item that came since, or an empty place', () => {
    const own = [{ by: '2027-03-01', as_today: 'same', answers: [{ key: 'up', moves: 'up', size: 'medium', starts: 'now' }, { key: 'same', moves: 'none' }, { key: 'down', moves: 'down', size: 'medium', starts: 'now' }] }]
    const at = { week: WEEK, since: '2026-12-04', happening: [{ as_of: '2026-12-09', text: 'x' }, { as_of: '2026-12-01', text: 'old' }], own }
    assert.equal(whyNew('anything', { ...at, since: null }), null, 'first week: anything')
    assert.equal(whyNew('2026-12-09: the chip rules', at), null)
    assert.match(whyNew('2026-12-01: old news', at), /no item of its NOW that came since/)
    assert.match(whyNew('2026-12-10: not in its NOW', at), /no item/)
    assert.match(whyNew('place: win near', at), /already filled/)
    assert.equal(whyNew('place: win far', at), null, 'nothing of its own wins far')
    assert.match(whyNew('more coverage', at), /no reason/)
})

