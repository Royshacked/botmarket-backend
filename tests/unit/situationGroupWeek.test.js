// An industry's and a theme's own state and questions (groupState.js, ownQuestions.js, groupWeek.js, groupStore.js;
// network-architecture.md §9 step 3). No model call, no database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priceFacts, shapeGroupState, groupPrompt, buildGroupState, FIRST_DAYS, NEXT_DAYS, _setIO as stateIO } from '../../services/situation/groupState.js'
import { checkOwn, readPlaces, readAsked, askOwn, PLACES, _setIO as askIO } from '../../services/situation/ownQuestions.js'
import { groupsOf, reaching, runGroupWeek, dueGroups, _setDeps as weekDeps } from '../../services/situation/groupWeek.js'
import { saveState, saveAsked, lastStates, openQuestions, GROUP_STATES, OWN_QUESTIONS, EVENT_LOG, _setDeps as storeDeps, _resetIndexes } from '../../services/situation/groupStore.js'

const ON = '2026-12-11'
const article = (n, day = '2026-12-08') => ({ url: `https://x.com/${n}`, title: `Title ${n}`, source: 'Reuters', published_at: `${day}T00:00:00Z`, text: 'text' })
const STATE = { as_of: ON, now: [{ text: 'Fuel is $2.96.', as_of: '2026-12-08', tag: 'fact', sources: [] }], decides: [{ driver: 'Fuel', today: '$2.96.', up_if: 'It falls.', down_if: 'It rises.', sources: [] }], undecided: [], with_sector: '' }
const G = { code: '20302010', kind: 'sub_industry', word: 'industry', name: 'Passenger Airlines', about: null, companies: ['DAL Delta'], prices: ['1 month: -1%.'], sector: null, others: [] }
const option = (key, moves = 'none', size = moves === 'none' ? 'none' : 'medium') => ({ key, label: `It is ${key}`, moves, size })
const question = (over = {}) => ({ question: 'What does jet fuel cost on March 31, 2027?', driver: 'Fuel', today: '$2.96', options: [option('lower', 'up'), option('same'), option('higher', 'down')], as_today: 'same', by: '2027-03-31', why: 'It is a third of costs.', ...over })
const far = (over = {}) => question({ question: 'What does jet fuel cost on December 31, 2027?', by: '2027-12-31', ...over })
const place = (side, window, n, answer = 'new') => ({ side, window, answer, question: n, why: 'because' })
const ALL = [place('win', 'near', 1), place('lose', 'near', 1), place('win', 'far', 2), place('lose', 'far', 2)]

// ─── the price facts: the sector's move as one input ───

const days = Array.from({ length: 260 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10))
/** Flat at 100 until the last day, which ends at `end`. */
const flat = (end, dates = days) => ({ dates, levels: dates.map((_, i) => (i === dates.length - 1 ? end : 100)) })

test('priceFacts: the move is split into the sector\'s share by the ratio, and its own', () => {
    const f = priceFacts(flat(95), { name: 'Industrials', line: flat(110), ratio: 1.5, fit: 0.43 }, flat(104))
    assert.equal(f.length, 4)
    assert.match(f[0], /about 1\.50% for each 1% Industrials moves, which explains 43%/)
    assert.match(f[1], /^1 month to .*: -5\.0%; Industrials \+10\.0%, so about \+15\.0% from it and -20\.0% its own \(the S&P 500 \+4\.0%\)\.$/)
})

test('priceFacts: no sector, no split; a short history leaves its long windows out; an unmeasured ratio is not told as one', () => {
    assert.deepEqual(priceFacts(flat(95)).map(x => x.slice(0, 8)), ['1 month ', '3 months', '12 month'])
    assert.ok(!priceFacts(flat(95))[0].includes('its own'))
    assert.equal(priceFacts(flat(95, days.slice(-30))).length, 1)
    assert.deepEqual([priceFacts(null), priceFacts({ dates: [], levels: [] })], [[], []])
    assert.ok(!priceFacts(flat(95), { name: 'X', line: flat(100), ratio: 1, fit: null })[0].includes('for each 1%'))
    // The sector listed later than the window starts: no split rather than a wrong one.
    assert.ok(!priceFacts(flat(95), { name: 'X', line: flat(110, days.slice(-5)), ratio: 1, fit: 0.2 }).some(x => x.includes('its own')))
})

// ─── the state ───

test('shapeGroupState: a cite is a real article, a date is real and never after the as-of date, no text is dropped', () => {
    const s = shapeGroupState({
        now: [{ text: ' A ', as_of: '2027-01-01', cites: [1, 9, 1], tag: 'fact' }, { text: 'B', as_of: 'soon', cites: [2], tag: 'odd' }, { text: '  ', as_of: ON, cites: [], tag: 'fact' }],
        decides: [{ driver: 'Fuel', today: '$3', up_if: 'a', down_if: 'b', cites: [] }], undecided: [{ text: 'C', when: '', cites: [] }], with_sector: 'On its own.',
    }, ON, [article(1), article(2, '2026-12-05')])
    assert.deepEqual(s.now.map(i => [i.text, i.as_of, i.tag, i.sources.map(x => x.url)]), [['A', ON, 'fact', ['https://x.com/1']], ['B', '2026-12-05', 'reading', ['https://x.com/2']]])
    assert.deepEqual([s.undecided[0].when, s.dropped], ['no date', 1])
    assert.deepEqual(shapeGroupState(null, ON, []).now, [])
})

test('groupPrompt: the sector\'s own news and the last state are read; its backdrop and prices are not', () => {
    const item = (text) => ({ text, as_of: ON, tag: 'fact' })
    const p = groupPrompt({ ...G, about: 'Flying people.', last: STATE, sector: { name: 'Industrials', as_of: ON, sections: { backdrop: [item('BACKDROP')], prices: [item('PRICES')], news: [item('Strike at Boeing')], policy: [], calendar: [] } } }, ON, [article(1)], ['no web'])
    for (const want of ['INDUSTRY: Passenger Airlines', 'WHAT IT IS: Flying people.', 'Strike at Boeing', 'ITS LAST STATE (2026-12-11)', 'Fuel is $2.96.', '[1] 2026-12-08', 'no web']) assert.ok(p.includes(want), want)
    assert.ok(!p.includes('BACKDROP') && !p.includes('PRICES\n'))
})

test('buildGroupState: the first state looks further back; no news is still a state; an empty answer is none; it never throws', async () => {
    const windows = []
    let answer = { now: [{ text: 'A', as_of: ON, cites: [], tag: 'fact' }], decides: [{ driver: 'Fuel', today: 'x', up_if: 'a', down_if: 'b', cites: [] }], undecided: [], with_sector: '' }
    stateIO({ payer: async () => null, system: () => 'S', news: async (_, w) => { windows.push(w.from); return { articles: [], gaps: ['no item'], cost_usd: 0.1 } }, call: async () => ({ data: answer }) })
    const r = await buildGroupState(G, ON)
    assert.deepEqual([r.ok, r.state.as_of, r.state.articles, r.gaps, r.cost_usd], [true, ON, 0, ['no item'], 0.1])
    await buildGroupState({ ...G, last: STATE }, ON)
    const ago = (n) => new Date(Date.parse(ON) - n * 864e5).toISOString().slice(0, 10)
    assert.deepEqual(windows, [ago(FIRST_DAYS), ago(NEXT_DAYS)])
    answer = { now: [], decides: [], undecided: [], with_sector: '' }
    assert.equal((await buildGroupState(G, ON)).ok, false)
    answer = null
    assert.match((await buildGroupState(G, ON)).reason, /no answer/)
    stateIO({ news: async () => { throw new Error('down') } })
    assert.deepEqual([(await buildGroupState(G, ON)).ok, (await buildGroupState(G, ON)).reason], [false, 'down'])
})

// ─── the questions' rules ───

test('checkOwn: "as today" must be one of the answers and push nothing (Roy, 2026-12-11)', () => {
    assert.equal(checkOwn(question(), ON).ok, true)
    assert.match(checkOwn(question({ as_today: 'none' }), ON).reason, /not the key/)
    assert.match(checkOwn(question({ as_today: 'lower' }), ON).reason, /pushes up; as today pushes nothing/)
})

test('checkOwn: the other rules', () => {
    const bad = (over, re) => assert.match(checkOwn(question(over), ON).reason, re)
    bad({ question: ' ' }, /no text/)
    bad({ question: 'Do airlines beat the S&P 500 by June 2027?' }, /forecast answers/)
    bad({ options: [option('same')] }, /2 to 4/)
    bad({ options: [option('same'), option('same', 'up')] }, /same key/)
    bad({ options: [option('same'), option('other')] }, /none of its answers moves/)
    bad({ by: ON }, /not a day after/)
    bad({ by: 'June 2027' }, /not a day after/)
    bad({ by: '2029-06-30' }, /more than 24 months/)
    // "up" with no size is no move: it cannot count as the answer that pushes.
    bad({ options: [option('same'), option('lower', 'up', 'none')] }, /none of its answers moves/)
    const v = checkOwn(question({ options: [option('same'), option('lower', 'up'), option('flat', 'none', 'small')] }), ON).value
    assert.deepEqual([v.options[2].size, v.resolve_by, v.months], ['none', '2027-03-31', 3.6])
})

test('readPlaces: always four; a place is filled only by a question that can fill it', () => {
    const near = { question_id: 'n', ...checkOwn(question(), ON).value }, upOnly = { question_id: 'u', ...checkOwn(far({ options: [option('same'), option('lower', 'up')] }), ON).value }
    const named = (a, n) => (a === 'new' ? { 1: near, 2: upOnly }[n] : { 1: { question_id: 'old', options: [] } }[n])
    const got = readPlaces([place('win', 'near', 1), place('lose', 'near', 2), place('win', 'far', 1)], named)
    assert.deepEqual(got.map(p => [p.side, p.window, p.filled, p.question_id]), [['win', 'near', true, 'n'], ['lose', 'near', false, null], ['win', 'far', false, null], ['lose', 'far', false, null]])
    assert.match(got[1].reason, /moves the group down/)
    assert.match(got[2].reason, /near window/)
    assert.match(got[3].reason, /not answered/)
    const rest = readPlaces([place('win', 'near', 1, 'existing'), place('lose', 'near', 7, 'existing'), { ...place('win', 'far', null, 'quiet') }, { ...place('lose', 'far', null, 'quiet'), why: ' ' }], named)
    assert.deepEqual(rest.map(p => p.filled), [true, false, true, false])
    assert.equal(rest[0].question_id, 'old')
    assert.deepEqual(readPlaces(null, named).map(p => [p.side, p.window]), PLACES.map(p => [...p]))
})

test('readAsked: a refused question leaves its number empty, and one already asked is refused', () => {
    const own = [{ question_id: 'old', question: question().question, resolve_by: '2027-03-31', options: [] }]
    const r = readAsked({ questions: [question(), far()], places: [place('win', 'near', 1, 'existing'), place('lose', 'near', 1), place('win', 'far', 2), place('lose', 'far', 2)] }, ON, { own })
    assert.equal(r.questions.length, 1)
    assert.deepEqual(r.places.map(p => p.filled), [true, false, true, true])
    assert.equal(r.places[0].question_id, 'old')
    assert.equal(r.refused.length, 2, r.refused.join('\n'))
})

test('askOwn: a clean answer is asked once; a broken one twice, told what it broke, and the better is kept', async () => {
    const answers = [], users = []
    askIO({ payer: async () => null, system: () => 'S', call: async (a) => { users.push(a.user); const x = answers.shift(); if (x instanceof Error) throw x; return { data: x, stopReason: 'max_tokens' } } })
    const good = { questions: [question(), far()], places: ALL }, broken = { questions: [question({ as_today: 'lower' }), far()], places: ALL }
    answers.push(good)
    let r = await askOwn(G, ON, STATE)
    assert.deepEqual([r.ok, r.questions.length, r.gaps, users.length], [true, 2, [], 1])
    answers.push(broken, good)
    r = await askOwn(G, ON, STATE)
    assert.deepEqual([r.questions.length, r.gaps.length, users.length], [2, 0, 3])
    assert.match(users[2], /YOUR LAST ANSWER BROKE THESE RULES[\s\S]*as today pushes nothing/)
    // The second is worse, or fails: the first stands, and what is wrong with it is a gap.
    for (const second of [{ questions: [], places: [] }, new Error('down')]) {
        answers.push(broken, second)
        r = await askOwn(G, ON, STATE)
        assert.deepEqual([r.ok, r.questions.length, r.gaps.length > 0], [true, 1, true])
    }
    answers.push(null, good)
    assert.equal((await askOwn(G, ON, STATE)).ok, true, 'no answer, then one')
    answers.push(null, null)
    assert.match((await askOwn(G, ON, STATE)).reason, /max_tokens/)
})

// ─── the week ───

const line = { dates: days, levels: days.map((_, i) => 100 + (i % 7)) }
const RUN = {
    run: { as_of: ON }, industries: [{ code: '20302010', level: 'sub_industry', name: 'Passenger Airlines' }, { code: 'T_new', level: 'theme', name: 'New (theme)' }, { code: 'S_20', level: 'sector', name: 'Industrials (sector)' }, { code: 'M_SPY', level: 'market', name: 'S&P 500' }],
    sector_states: [{ sector: '20', as_of: ON, sections: { news: [] } }],
    nodes: [{ node_id: 'a', status: 'live', layer: 'macro', question: 'Fed?', resolve_by: '2027-01-01', options: [{ key: 'y', label: 'Yes', effects: [{ code: '20302010' }] }] }, { node_id: 'b', status: 'resolved', layer: '20', question: 'Old?', options: [{ key: 'y', label: 'Yes', effects: [{ code: '20302010' }] }] }, { node_id: 'c', status: 'live', layer: '20', question: 'Other?', options: [{ key: 'y', label: 'Yes', effects: [{ code: 'T_new' }] }] }],
}
const ENTITIES = new Map([['M_SPY', { code: 'M_SPY', line }], ['S_20', { code: 'S_20', line }], ['20302010', { code: '20302010', line }], ['T_new', { code: 'T_new', line, sectors: [] }],
    ['C_DAL', { code: 'C_DAL', symbol: 'DAL', name: 'Delta', cap: 2, basket: '20302010', themes: [], line }], ['C_UAL', { code: 'C_UAL', symbol: 'UAL', name: 'United', cap: 3, basket: '20302010', themes: [], line }]])
const THEMES = [{ code: 'T_new', description: 'A new thing.', members: [{ symbol: 'ZZ', name: 'Zed' }] }]

test('groupsOf: the industries and the themes only, each with its sector, companies, prices and what reaches it', () => {
    const [air, theme, ...rest] = groupsOf(RUN, ENTITIES, THEMES)
    assert.equal(rest.length, 0, 'a sector and an index are no groups')
    assert.deepEqual([air.name, air.word, air.companies, air.sector.name, air.others.map(o => [o.question_id, o.from])], ['Passenger Airlines', 'industry', ['UAL United', 'DAL Delta'], 'Industrials', [['a', 'the economy']]])
    assert.deepEqual([theme.name, theme.word, theme.about, theme.companies, theme.sector], ['New', 'theme', 'A new thing.', ['ZZ Zed'], null])
    assert.equal(theme.prices.length, 3)
    assert.deepEqual(reaching(RUN.nodes, 'T_new').map(q => q.from), ['Industrials'])
})

function week({ states = [], open = new Map(), state = async () => ({ ok: true, state: STATE, gaps: [], cost_usd: 0.2 }), ask = async () => ({ ok: true, questions: [{ question_id: 'q1' }], places: [{ filled: true }, { filled: false }], gaps: [], cost_usd: 0.1 }) } = {}) {
    const log = []
    weekDeps({ latest: async () => ({ run_id: 'run_1' }), read: async () => RUN, entities: async () => ENTITIES, themes: async () => THEMES, today: () => ON,
        last: async () => new Map(states.map(s => [s.code, s])), open: async () => open,
        state: async (g, d) => { log.push(['state', g.code, g.last ? 'again' : 'first']); return state(g, d) }, ask: async (g, d, s, o) => { log.push(['ask', g.code, o.own.length]); return ask(g, d, s, o) },
        saveState: async (d) => { log.push(['saveState', d.code, d.as_of]) }, saveAsked: async (d) => { log.push(['saveAsked', d.code, d.as_of]) } })
    return log
}

test('runGroupWeek: each group\'s state is kept BEFORE it is asked; the counts and the cost add up', async () => {
    const log = week()
    const r = await runGroupWeek({ concurrency: 1 })
    assert.deepEqual(log.slice(0, 4).map(x => x[0]), ['state', 'saveState', 'ask', 'saveAsked'])
    assert.deepEqual([r.ok, r.written, r.asked, r.questions, r.unfilled, r.failed.length, Math.round(r.cost_usd * 10) / 10], [true, 2, 2, 2, 2, 0, 0.6])
})

test('runGroupWeek: one written this week is left; one written and not asked is only asked; an old one is written again with its last state', async () => {
    let log = week({ states: [{ code: '20302010', as_of: '2026-12-08', asked: true, state: STATE }, { code: 'T_new', as_of: '2026-12-10', asked: false, state: STATE }] })
    let r = await runGroupWeek({ concurrency: 1 })
    assert.deepEqual([r.fresh, log], [1, [['ask', 'T_new', 0], ['saveAsked', 'T_new', '2026-12-10']]], 'its questions go on the state they were asked from')
    log = week({ states: [{ code: '20302010', as_of: '2026-12-05', asked: true, state: STATE }], open: new Map([['20302010', [{ question_id: 'x' }]]]) })
    r = await runGroupWeek({ concurrency: 1, only: ['20302010'] })
    assert.deepEqual(log.filter(x => x[0] !== 'saveState'), [['state', '20302010', 'again'], ['ask', '20302010', 1], ['saveAsked', '20302010', ON]])
})

test('runGroupWeek: one failure never stops the others; a dry run keeps nothing; an unknown code is said', async () => {
    let log = week({ state: async (g) => (g.code === 'T_new' ? { ok: true, state: STATE, gaps: [], cost_usd: 0 } : { ok: false, reason: 'no answer', cost_usd: 0.2 }) })
    let r = await runGroupWeek({ concurrency: 2 })
    assert.deepEqual([r.ok, r.asked, r.failed], [true, 1, [{ code: '20302010', name: 'Passenger Airlines', reason: 'no answer' }]])
    assert.ok(r.cost_usd >= 0.2, 'a failed call is still paid for')
    log = week()
    r = await runGroupWeek({ save: false, only: ['T_new'] })
    assert.deepEqual([log.some(x => x[0].startsWith('save')), r.results.map(x => x.name)], [false, ['New']])
    assert.match((await runGroupWeek({ only: ['S_20'] })).reason, /no such industry or theme.*S_20/)
    week(); weekDeps({ entities: async () => { throw new Error('no bars') } })
    assert.deepEqual([(await runGroupWeek()).ok, (await runGroupWeek()).reason], [false, 'no bars'])
})

test('dueGroups: forced, every one is due', async () => {
    week({ states: [{ code: '20302010', as_of: ON, asked: true, state: STATE }] })
    assert.equal((await dueGroups()).todo.groups.length, 1)
    assert.equal((await dueGroups({ force: true })).todo.groups.length, 2)
})

// ─── the store and the log ───

function fakeDb() {
    const data = new Map(), of = (n) => { if (!data.has(n)) data.set(n, []); return data.get(n) }
    const match = (d, q) => Object.entries(q).every(([k, v]) => d[k] === v)
    return { data, collection: (n) => ({
        createIndex: async () => {}, insertOne: async (d) => { of(n).push(structuredClone(d)) }, insertMany: async (ds) => { assert.ok(ds.length, 'Mongo refuses an empty insertMany'); of(n).push(...structuredClone(ds)) },
        replaceOne: async (q, d) => { const rows = of(n), i = rows.findIndex(x => match(x, q)); if (i === -1) rows.push({ ...q, ...structuredClone(d) }); else rows[i] = { ...q, ...structuredClone(d) } },
        updateOne: async (q, u) => { const d = of(n).find(x => match(x, q)); Object.assign(d, u.$set); for (const [k, v] of Object.entries(u.$push)) d[k].push(...v.$each); for (const [k, v] of Object.entries(u.$inc)) d[k] += v },
        find: (q) => ({ sort: (s) => ({ toArray: async () => { const [k] = Object.keys(s); return of(n).filter(x => match(x, q)).sort((a, b) => String(a[k]).localeCompare(String(b[k]))) } }) }),
    }) }
}

test('groupStore: the state, then its questions; the same day again replaces the state; each change is logged with its models', async () => {
    const db = fakeDb()
    _resetIndexes(); storeDeps({ db: async () => db, now: () => `${ON}T10:00:00Z` })
    const doc = { code: 'T_new', name: 'New', kind: 'theme', as_of: ON, state: STATE, gaps: ['g1'], from_run: 'run_1', models: { ask_own: { model: 'm' } }, cost_usd: 0.2 }
    await saveState({ ...doc, as_of: '2026-12-04' })
    await saveState(doc); await saveState(doc)
    assert.deepEqual(db.data.get(GROUP_STATES).map(d => [d._id, d.asked]), [['T_new|2026-12-04', false], [`T_new|${ON}`, false]])
    await saveAsked({ code: 'T_new', as_of: ON, questions: [{ question_id: 'q1', question: 'A?', why: 'w' }], places: [{ side: 'win' }], gaps: ['g2'], cost_usd: 0.1, models: doc.models })
    await saveAsked({ code: 'T_new', as_of: ON, questions: [], places: [], models: doc.models })
    const last = (await lastStates()).get('T_new')
    assert.deepEqual([last.as_of, last.asked, last.gaps, Math.round(last.cost_usd * 10) / 10], [ON, true, ['g1', 'g2'], 0.3])
    assert.deepEqual((await openQuestions()).get('T_new').map(q => [q.question_id, q.entity, q.status, q.asked_on]), [['q1', 'T_new', 'open', ON]])
    assert.deepEqual(db.data.get(EVENT_LOG).map(e => [e.what, e.ref]), [['state', 'T_new|2026-12-04'], ['state', `T_new|${ON}`], ['state', `T_new|${ON}`], ['question', 'q1']])
    assert.ok(db.data.get(EVENT_LOG).every(e => e.at && e.why && e.models) && db.data.get(OWN_QUESTIONS).length === 1)
})
