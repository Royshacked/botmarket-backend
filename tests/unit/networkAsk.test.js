// Step 4, ask (services/network/ask.js, windows.js; network-architecture.md §6, §9). No network call.
import { _setIO as _setCall } from '../../services/network/call.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkQuestion, readAsked, askContext, askPrompt, askEntity, askWeek, offCentre, aboveOf, asksPerformance, refsIn, whyNew, _setIO } from '../../services/network/ask.js'
import { dayAfter, monthOf } from '../../services/network/windows.js'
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
    answers: [A('above', 'up', 'medium'), A('about_the_same', 'none', 'none', ''), A('below', 'down', 'medium')], as_today: 'about_the_same', one_sided: '', by: '2027-03-01', date: 'set', asks: 'measure', timing: false, decided_by: 'Q1 guidance calls', after: null, after_answer: null, why: 'it is their demand', ...over })
let n = 0
_setIO({ id: () => `q_${++n}` })

test('the timeline: a day falls in its month from the week, month 1 at the least, with no end', () => {
    assert.deepEqual([monthOf(WEEK, WEEK), monthOf(WEEK, dayAfter(WEEK, 1)), monthOf(WEEK, dayAfter(WEEK, 30)), monthOf(WEEK, dayAfter(WEEK, 31)), monthOf(WEEK, dayAfter(WEEK, 3650))],
        [1, 1, 1, 2, 120])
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
    assert.equal(checkQuestion(Q({ by: dayAfter(WEEK, 3650) }), WEEK).ok, true, 'no limit on how far ahead (Roy, 2026-12-12)')
    assert.match(why({ by: WEEK }), /is not a day after/)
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

test('the Question record refuses a date on or before its week, and none past it', () => {
    const q = { id: 'q', entity: 'S_45', text: 't', by: '2027-03-01', asked_week: WEEK, answers: Q().answers, as_today: 'about_the_same', after: null, event: 'q', status: 'open' }
    assert.equal(RECORDS.question.check(q), null)
    assert.equal(RECORDS.question.check({ ...q, by: dayAfter(WEEK, 3650) }), null)
    assert.match(RECORDS.question.check({ ...q, by: WEEK }), /not a day after/)
})

test('readAsked: follow-ups hang under a moving answer, no sooner, and carry the first question as their event', () => {
    const own = [{ id: 'old1', entity: 'S_45', text: 'Old one', by: '2027-02-01', answers: Q().answers, as_today: 'about_the_same', event: 'old1', status: 'open' }]
    const ctx = { own, others: [], under: [], code: 'S_45' }
    const data = { questions: [Q(), Q({ text: 'Follow-up after above', after: 'N1', after_answer: 'above', by: '2027-06-01' }),
        Q({ text: 'Under as today', after: 'N1', after_answer: 'about_the_same' }), Q({ text: 'Too soon', after: 'N1', after_answer: 'below', by: '2027-01-01' }),
        Q({ text: 'Under an old one', after: 'Q1', after_answer: 'below', by: '2027-02-02' }), Q({ text: 'Under a refused one', after: 'N3', after_answer: 'above' }), Q({ text: 'Old one' })],
    places: [{ side: 'win', answer: 'new', question: 'N1', why: '' }, { side: 'lose', answer: 'quiet', question: null, why: '' }],
    under: [] }
    const r = readAsked(data, WEEK, ctx)
    assert.deepEqual(r.questions.map(q => q.text), [Q().text, 'Follow-up after above', 'Under an old one'])
    const [root, follow, old] = r.questions
    assert.deepEqual([follow.after, follow.event, old.after, old.event], [{ question: root.id, answer: 'above' }, root.id, { question: 'old1', answer: 'below' }, 'old1'])
    assert.equal(root.event, root.id)
    for (const want of [/N3.*"as today"/, /N4.*no later than what it hangs under/, /N6.*not a question that stands/, /N7.*already asked/, /lose: quiet without a reason/]) assert.ok(r.refused.some(x => want.test(x)), String(want))
    assert.deepEqual(r.places.map(p => p.filled), [true, false])
})

test('readAsked: an answer neither followed up nor said why is a gap; places need the right way; everything under is accounted for', () => {
    const ctx = { own: [], others: [{ q: { id: 'eco1', entity: 'macro', text: 'Fed cuts?', by: '2027-03-01', answers: Q().answers, as_today: 'about_the_same' }, from: 'macro' }], under: ['451020', '453010'], code: 'S_45' }
    const data = { questions: [Q({ answers: [A('above', 'up', 'medium', ''), A('about_the_same', 'none', 'none', ''), A('below', 'down', 'medium')] })],
        places: [{ side: 'win', answer: 'new', question: 'N1', why: '' }, { side: 'lose', answer: 'existing', question: 'A1', why: 'the Fed' }],
        under: [{ entity: "453010: Semiconductors", questions: ["N1"], why: "" }, { entity: "451020", questions: [], why: "" }] }
    const r = readAsked(data, WEEK, ctx)
    assert.equal(r.questions.length, 1, 'kept, with the rule in the gaps')
    assert.ok(r.refused.some(x => /"above" is neither followed up/.test(x)))
    assert.deepEqual(r.places.map(p => [p.filled, p.question]), [[true, r.questions[0].id], [true, 'eco1']])
    assert.deepEqual(r.under.map(u => [u.entity, u.accounted]), [['451020', false], ['453010', true]])
    assert.ok(r.refused.some(x => /451020, under it: neither/.test(x)))
})

test('set and assessed dates (Roy, 2026-12-12): an assessed outcome hangs under a timing question\'s "it happens", on its day', () => {
    assert.match(checkQuestion(Q({ date: 'someday' }), WEEK).reason, /set nor assessed/)
    const T = (over = {}) => Q({ text: 'Will the merger close by 2027-09-30?', date: 'assessed', timing: true, asks: 'event', by: '2027-09-30', as_today: 'no',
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
    const rounds = roundsOf(ENTITIES.filter(e => e.kind !== 'index'), by).map(r => r.map(e => e.kind))
    assert.deepEqual(rounds.map(r => [...new Set(r)].sort()), [['economy', 'world'], ['sector'], ['industry']])
    // An index with its sectors is read after them (Roy, 2026-12-14).
    const spy = { code: 'M_SPY', kind: 'index', layer: 2, parents: ['S_45', 'S_40'] }
    assert.deepEqual(roundsOf([...ENTITIES.filter(e => e.kind !== 'index'), spy], new Map([...by, ['M_SPY', spy]])).findIndex(r => r.includes(spy)), 2)
})

test('askPrompt: one message for every kind, the timeline with no end, a kind with no value told so', () => {
    const ctx = { own: [], others: [], reaching: [], under: [] }
    for (const e of ENTITIES.filter(x => KINDS[x.kind].hasState)) assert.match(askPrompt(e, WEEK, { state: { ...STATE, entity: e.code }, context: ctx }), new RegExp(`^${KINDS[e.kind].word.toUpperCase()}: `))
    const p = askPrompt(by.get('macro'), WEEK, { state: STATE, context: { ...ctx, under: ['S_45'] }, names: new Map([['S_45', 'Information Technology']]), refused: ['N1: bad.'] })
    for (const want of ['THE TIMELINE', 'as far ahead as it is decided', 'IT HAS NO VALUE OF ITS OWN', '- S_45: Information Technology', 'YOUR LAST ANSWER BROKE', '- N1: bad.']) assert.ok(p.includes(want), want)
    assert.ok(!askPrompt(by.get('S_45'), WEEK, { state: STATE, context: ctx }).includes('NO VALUE OF ITS OWN'))
})

test('askEntity: a broken answer is sent back once; the better one is kept and what is still wrong is a gap', async () => {
    const ctx = { own: [], others: [], reaching: [], under: [] }
    const good = { questions: [Q()], places: [{ side: 'win', answer: 'new', question: 'N1', why: '' }, { side: 'lose', answer: 'new', question: 'N1', why: '' }], under: [] }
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
    assert.deepEqual([still.ok, calls.length, still.asked.gaps.length], [true, 2, 2])
    _setIO({ call: async () => { throw new Error('down') } })
    assert.deepEqual(await askEntity(by.get('S_45'), WEEK, { state: STATE, context: ctx }).then(x => [x.ok, x.reason]), [false, 'the asking call failed: down'])
})

test('askWeek: the top layer first; only entities with a NOW; asked ones left unless redo, which drops what it asked once the new ones are in', async () => {
    const order = [], saved = []
    const good = { questions: [Q()], places: [{ side: 'win', answer: 'new', question: 'N1', why: '' }, { side: 'lose', answer: 'new', question: 'N1', why: '' }], under: [] }
    const stored = { entity: ENTITIES, state: ['macro', 'S_45', '453010'].map(entity => ({ ...STATE, entity, scored: { near: 'an old score' }, ...(entity === 'S_45' ? { asked: { places: [], under: [], gaps: [] } } : {}) })),
        question: [{ ...Q(), id: 'mine', entity: '453010', asked_week: WEEK, status: 'open', event: 'mine' }], influence: [], odds: [] }
    _setIO({ read: async (record) => stored[record], series: async () => ({ measured: new Map(), gaps: [] }),
        call: async (a) => { order.push(a.user.split(':')[0]); return { data: good } },
        save: async (record, docs) => { saved.push([record, docs.map(d => d.status ?? d.entity), docs]); return {} } })
    const r = await askWeek(WEEK, { codes: ['macro', 'S_45', '453010'] })
    assert.deepEqual([...new Set(order)], ['ECONOMY', 'INDUSTRY'], 'the sector was asked already this week')
    // Asked in an earlier week but with no open question left: asked as if for the first time; with one, told what is new.
    const earlier = { ...STATE, week: '2026-12-04', asked: { places: [], under: [], gaps: [] } }, users = []
    const twice = { ...stored, state: [...stored.state, { ...earlier, entity: 'macro' }, { ...earlier, entity: '453010' }],
        question: [...stored.question, { ...Q(), id: 'older', entity: '453010', asked_week: '2026-12-04', status: 'open', event: 'older' }] }
    _setIO({ read: async (record) => twice[record], call: async (a) => { users.push(a.user); return { data: good } }, save: async () => ({}) })
    await askWeek(WEEK, { codes: ['macro', '453010'], redo: true })
    assert.deepEqual([...new Set(users.map(u => `${u.split(':')[0]} ${/ASKED FOR THE FIRST TIME/.test(u)}`))], ['ECONOMY true', 'INDUSTRY false'])
    _setIO({ read: async (record) => stored[record], call: async (a) => { order.push(a.user.split(':')[0]); return { data: good } },
        save: async (record, docs) => { saved.push([record, docs.map(d => d.status ?? d.entity), docs]); return {} } })
    assert.equal(r.asked, 2)
    order.length = 0; saved.length = 0
    await askWeek(WEEK, { codes: ['453010'], redo: true })
    assert.deepEqual(saved[0].slice(0, 2), ['question', ['dropped', 'open']], 'the old dropped and the new saved in one write')
    assert.deepEqual(saved.map(s => s[0]), ['question', 'state'])
    assert.equal(saved[1][2][0].scored, null, 'a State asked again drops its old score: step 8 writes it again')
    // A failed asking drops nothing: the entity keeps what it had.
    saved.length = 0
    _setIO({ read: async (record) => stored[record], series: async () => ({ measured: new Map(), gaps: [] }),
        call: async () => { throw new Error('timeout') }, save: async (record, docs) => { saved.push([record, docs.map(d => d.status ?? d.entity)]); return {} } })
    const failed = await askWeek(WEEK, { codes: ['453010'], redo: true })
    assert.deepEqual([failed.failed.length, saved.length], [1, 0])
})

test('whyNew: after its first week, a new question needs a NOW item that came since, a side none moves, or an empty stretch', () => {
    const own = [{ by: '2027-03-01', as_today: 'same', answers: [{ key: 'up', moves: 'up', size: 'medium', starts: 'now' }, { key: 'same', moves: 'none' }, { key: 'down', moves: 'down', size: 'medium', starts: 'now' }] }]
    const at = { week: WEEK, since: '2026-12-04', happening: [{ as_of: '2026-12-09', text: 'x' }, { as_of: '2026-12-01', text: 'old' }], own }
    assert.equal(whyNew('anything', { ...at, since: null }), null, 'first week: anything')
    assert.equal(whyNew('2026-12-09: the chip rules', at), null)
    assert.match(whyNew('2026-12-01: old news', at), /no item of its NOW that came since/)
    assert.match(whyNew('2026-12-10: not in its NOW', at), /no item/)
    assert.match(whyNew('place: win', at), /already have an answer that makes it win/)
    assert.equal(whyNew('place: win', { ...at, own: [{ ...own[0], answers: own[0].answers.filter(a => a.moves !== 'up') }] }), null, 'nothing of its own wins')
    assert.equal(whyNew('gap: 2027-02-01', { ...at, by: '2027-01-15' }), null, 'nothing of its own before Feb, and this one is')
    assert.match(whyNew('gap: 2027-02-01', { ...at, by: '2027-02-15' }), /decided before 2027-02-01/)
    assert.match(whyNew('gap: 2027-06-01', { ...at, by: '2027-01-15' }), /not empty until 2027-06-01/)
    assert.match(whyNew('more coverage', at), /no reason/)
})


test('a company\'s next results (§6): one question, its own or asked above, is answered on that day; the prompt names it', () => {
    const data = { questions: [Q()], places: [{ side: 'win', answer: 'new', question: 'N1', why: '' }, { side: 'lose', answer: 'new', question: 'N1', why: '' }], under: [] }
    const ctx = { own: [], others: [], under: [], code: 'C_X', results: '2027-01-28' }
    assert.ok(readAsked(data, WEEK, ctx).refused.some(x => /next results day \(2027-01-28\)/.test(x)), 'none on that day: refused')
    assert.ok(!readAsked({ ...data, questions: [Q({ by: '2027-01-28' })] }, WEEK, ctx).refused.some(x => /next results/.test(x)), 'its own new one on that day')
    const above = { ...ctx, others: [{ q: { id: 'i1', entity: '453010', text: 'Industry orders?', by: '2027-01-28', answers: Q().answers, as_today: 'about_the_same' }, from: '453010' }] }
    assert.ok(!readAsked(data, WEEK, above).refused.some(x => /next results/.test(x)), 'one asked above on that day')
    assert.ok(!readAsked(data, WEEK, { ...ctx, results: null }).refused.some(x => /next results/.test(x)), 'no date known: nothing required')
    const p = askPrompt(by.get('453010'), WEEK, { state: STATE, context: { own: [], others: [], reaching: [], under: [] }, results: '2027-01-28' })
    assert.ok(p.includes('ITS NEXT RESULTS: reported on 2027-01-28'))
})

test('offCentre: a range question of its own whose better or worse answer is priced over half; not a timing question, not a follow-up', () => {
    const p = (above, same, below) => ({ p: { above, about_the_same: same, below } })
    const qs = [{ ...Q(), id: 'a' }, { ...Q(), id: 'b' }, { ...Q(), id: 't', timing: true, asks: 'event' }, { ...Q(), id: 'f', after: { question: 't', answer: 'above' } }]
    const odds = new Map([['a', p(0.68, 0.27, 0.05)], ['b', p(0.3, 0.5, 0.2)], ['t', p(0.9, 0.1, 0)], ['f', p(0.94, 0.03, 0.03)]])
    assert.deepEqual(offCentre(qs, odds).map(o => [o.q.id, o.answer.key, o.p]), [['a', 'above', 0.68]])
    assert.deepEqual(offCentre(qs, new Map()), [], 'unpriced: nothing to say')
})

test('askWeek recentre: the off-centre question and its follow-ups dropped, its entity asked again once with why, the rest left', async () => {
    const off = { ...Q(), id: 'off', entity: '453010', asked_week: WEEK, status: 'open', event: 'off' }
    const under = { ...Q({ by: '2027-06-01' }), id: 'fu', entity: '453010', asked_week: WEEK, status: 'open', event: 'off', after: { question: 'off', answer: 'above' } }
    const fine = { ...Q(), id: 'fine', entity: 'S_45', asked_week: WEEK, status: 'open', event: 'fine' }
    const odds = [{ question: 'off', week: WEEK, p: { above: 0.7, about_the_same: 0.2, below: 0.1 } }, { question: 'fine', week: WEEK, p: { above: 0.3, about_the_same: 0.5, below: 0.2 } }]
    const good = { questions: [Q()], places: [{ side: 'win', answer: 'new', question: 'N1', why: '' }, { side: 'lose', answer: 'new', question: 'N1', why: '' }], under: [] }
    const stored = { entity: ENTITIES, state: ['S_45', '453010'].map(entity => ({ ...STATE, entity, asked: { places: [], under: [], gaps: [] } })), question: [off, under, fine], influence: [], odds }
    const users = [], saved = []
    _setIO({ read: async (record) => stored[record], series: async () => ({ measured: new Map(), gaps: [] }), call: async (a) => { users.push(a.user); return { data: good } },
        save: async (record, docs) => { saved.push([record, docs]); return {} } })
    const r = await askWeek(WEEK, { recentre: true })
    assert.equal(r.asked, 1)
    assert.deepEqual([...new Set(users.map(u => u.split(':')[0]))], ['INDUSTRY'], 'only the entity with an off-centre question')
    assert.match(users[0], /"Will AI capex guidance[^"]*" was dropped: its answer "above" is priced 70%/)
    assert.match(users[0], /ASKED FOR THE FIRST TIME/)
    const [, docs] = saved.find(([rec]) => rec === 'question')
    assert.deepEqual(docs.filter(d => d.status === 'dropped').map(d => d.id).sort(), ['fu', 'off'])
})

test('asks (Roy, 2026-12-12: "good as expected should move"): a measure or an event; only a measure is centred', () => {
    assert.match(checkQuestion(Q({ asks: undefined }), WEEK).reason, /measure or an event/)
    assert.equal(checkQuestion(Q({ asks: 'event' }), WEEK).ok, true)
    assert.equal(checkQuestion(Q(), WEEK).value.asks, 'measure')
    const odds = new Map([['m', { p: { above: 0.6, about_the_same: 0.3, below: 0.1 } }], ['e', { p: { above: 0.6, about_the_same: 0.3, below: 0.1 } }]])
    const qs = [{ ...Q(), id: 'm' }, { ...Q({ asks: 'event' }), id: 'e' }]
    assert.deepEqual(offCentre(qs, odds).map(o => o.q.id), ['m'], 'an expected good outcome of an event stays a move')
})

test('the centring check never drops a question a layer below wrote (Prometheus\'s): the network prices it, its writer owns it', async () => {
    const { offCentre } = await import('../../services/network/ask.js')
    const q = (over) => ({ id: 'q1', entity: 'C_ACME', asks: 'measure', timing: false, after: null, as_today: 'same', answers: [{ key: 'same', moves: 'none' }, { key: 'more', moves: 'up' }], ...over })
    const odds = new Map([['q1', { p: { same: 0.3, more: 0.7 } }]])
    assert.equal(offCentre([q()], odds).length, 1)
    assert.equal(offCentre([q({ by_writer: 'prometheus' })], odds).length, 0)
})

test('the sectors\' own view and the economy\'s normal range (Roy, 2026-12-14): a short sector is told and may add "own view"; the economy is set on its normal range', () => {
    const at = { week: WEEK, since: '2026-12-01', own: [{ by: '2027-01-01', answers: [] }] }
    assert.equal(whyNew('own view: its margins', { ...at, minOwn: 8 }), null, 'short of its own view: may add')
    assert.match(whyNew('own view: its margins', { ...at, minOwn: 0 }), /already has the questions of its own/)
    const by = new Map(ENTITIES.map(e => [e.code, e])), ctx = { own: [], others: [], reaching: [], under: [] }
    const sector = askPrompt(by.get('S_45'), WEEK, { state: STATE, context: { ...ctx, minOwn: 8 } })
    assert.match(sector, /keeps at least 8 open questions of its OWN business.*add 8 or more/)
    assert.ok(!askPrompt(by.get('S_45'), WEEK, { state: STATE, context: { ...ctx, minOwn: 0 } }).includes('ITS OWN VIEW'))
    const saved = process.env.NETWORK_ECONOMY_NORMAL
    try {
        delete process.env.NETWORK_ECONOMY_NORMAL
        assert.match(askPrompt(by.get('macro'), WEEK, { state: STATE, context: ctx }), /SET ON THEIR NORMAL RANGE/)
        assert.ok(!askPrompt(by.get('S_45'), WEEK, { state: STATE, context: ctx }).includes('NORMAL RANGE'), 'the economy only')
        process.env.NETWORK_ECONOMY_NORMAL = 'off'
        assert.ok(!askPrompt(by.get('macro'), WEEK, { state: STATE, context: ctx }).includes('NORMAL RANGE'), 'off: today\'s pace')
    } finally { if (saved === undefined) delete process.env.NETWORK_ECONOMY_NORMAL; else process.env.NETWORK_ECONOMY_NORMAL = saved }
    const short = readAsked({ questions: [], places: [], under: [] }, WEEK, { ...ctx, minOwn: 8, own: [] })
    assert.ok(short.refused.some(r => /keeps at least 8 on its OWN business/.test(r)))
})

test('the finder\'s possibilities (Roy, 2026-12-14): the highest entity it moves asks it, the others use that question', async () => {
    const { possibilitiesOf, possibilityLines } = await import('../../services/network/ask.js')
    const by = new Map(ENTITIES.map(e => [e.code, e]))
    const p = { id: 'p_ipo', name: 'OpenAI IPO', what: 'it may list', date: 'assessed', on: null, status: 'open', touches: [{ entity: 'S_45', why: 'AI spending' }, { entity: 'macro', why: 'the market' }] }
    const [atSector] = possibilitiesOf(by.get('S_45'), by, [p]), [atEconomy] = possibilitiesOf(by.get('macro'), by, [p])
    assert.equal(atSector.top, true, 'of the highest layer it moves, the first named (the most moved) asks it')
    assert.deepEqual([atEconomy.top, atEconomy.by, atEconomy.why], [false, ['S_45'], 'the market'])
    assert.equal(possibilitiesOf(by.get('S_45'), by, [{ ...p, status: 'closed' }]).length, 0)
    assert.match(possibilityLines([atSector]).join('\n'), /YOURS TO ASK[\s\S]*TIMING question/)
    assert.match(possibilityLines([atEconomy], (c) => c).join('\n'), /asked by S_45: use its question/)
    assert.equal(whyNew('finder: OpenAI IPO', { week: WEEK, since: '2026-12-01', own: [], finder: [atSector] }), null)
    assert.match(whyNew('finder: OpenAI IPO', { week: WEEK, since: '2026-12-01', own: [], finder: [] }), /no possibility/)
    const ctx = { own: [], others: [], reaching: [], under: [], possibilities: [atSector] }
    const missing = readAsked({ questions: [], places: [], under: [], possibilities: [] }, WEEK, ctx)
    assert.ok(missing.refused.some(r => /P1 \(OpenAI IPO\): it is yours to ask/.test(r)))
    const none = readAsked({ questions: [], places: [], under: [], possibilities: [{ ref: 'P1', answer: 'none', question: null, why: 'too small for the whole sector' }] }, WEEK, ctx)
    assert.deepEqual(none.possibilities, [{ possibility: 'p_ipo', answer: 'none', question: null, why: 'too small for the whole sector', accounted: true }])
})
