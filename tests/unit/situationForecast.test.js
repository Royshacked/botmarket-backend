// THE FORECAST VIEW (services/situation/forecast.js; forecast-view.md §2, Roy 2026-11-28): the network's results for every
// user, read-only — the view, an industry's story, a company's, and the week's note.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { windowView, sectorOf, pathsOf, tableQuestions, flagLines, forecastView, forecastLists, industryStory, companyStory, oddsSeries, oddsPath, groupOddsPath, notePrompt, writeNote, noteSchema, shapeNote, askedByUsers, keptBook, NOTES, QUESTIONS_SHOWN, SECTOR_NAMES, _resetKept } from '../../services/situation/forecast.js'

const s = (p_win, p_lose, extra = {}) => ({ p_win, p_lose, open: true, ...extra })
const NODES = [
    { node_id: 'n1', status: 'live', kind: 'open', question: 'Fed hikes?', resolve_by: '2027-01-31', options: [
        { key: 'hike', label: 'Hikes', p: 0.4, effects: [{ code: '40101010', direction: 'up', why: 'wider margins' }, { code: '60101010', direction: 'down', why: 'dearer money' }, { code: 'M_SPY' }] },
        { key: 'hold', label: 'Holds', p: 0.6, effects: [] }, { key: 'cut', label: 'Cuts', p: 0.0, dormant: true, effects: [{ code: 'X' }] }] },
    { node_id: 'n2', status: 'live', kind: 'open', question: 'Oil spike?', options: [{ key: 'y', label: 'Yes', p: 0.3, effects: [{ code: '10102020' }] }, { key: 'n', label: 'No', p: 0.7, effects: [] }] },
    { node_id: 'n3', status: 'resolved', kind: 'open', question: 'Old', options: [{ key: 'a', label: 'A', p: 1, effects: [{ code: 'a' }, { code: 'b' }, { code: 'c' }] }] },
]
const RUN = {
    run: { as_of: '2026-11-27' }, nodes: NODES,
    industries: [
        { level: 'sub_industry', code: '40101010', name: 'Banks', ...s(0.7, 0.1, { held: { p_win: 0.65, p_lose: 0.1 }, paths: [{ node_id: 'n1', option: 'hike', question: 'Fed hikes?', label: 'Hikes', weight: 0.4 }] }), far: s(0.3, 0.3) },
        { level: 'sub_industry', code: '60101010', name: 'REITs', ...s(0.1, 0.62, { held: { p_win: 0.1, p_lose: 0.62 } }), far: null },
        { level: 'industry', code: '201010', name: 'Machinery', ...s(1, 0, { held: { p_win: 0, p_lose: 0 } }), far: null },
        { level: 'theme', code: 'T_q', name: 'Quantum (theme)', ...s(0.4, 0.1), far: s(0.62, 0.1) },
        { level: 'market', code: 'M_SPY', name: 'S&P 500', ...s(0.2, 0.6), far: null },
    ],
}

test('windowView: the colour is win − lose over the open questions alone (as a call is made); the answered part said apart', () => {
    assert.deepEqual(windowView(RUN.industries[2]), { p_win: 1, p_lose: 0, call: null, heat: 0, settled: 1, lean: { p_win: 0, p_lose: 0 } }, 'moved only by an answered event: no lean')
    assert.deepEqual(windowView(RUN.industries[0]), { p_win: 0.7, p_lose: 0.1, call: 'win', heat: 0.55, settled: 0.05, lean: { p_win: 0.65, p_lose: 0.1 } }, 'the tile shows the numbers its colour is made of')
    assert.deepEqual(windowView(s(0.2, 0.5)), { p_win: 0.2, p_lose: 0.5, call: null, heat: -0.3, settled: 0, lean: { p_win: 0.2, p_lose: 0.5 } }, 'a score from before `held`: its own')
    assert.equal(windowView(null), null)
    assert.deepEqual([sectorOf('40101010'), sectorOf('201010'), sectorOf('T_q'), sectorOf('M_SPY')], ['40', '20', null, null])
})

test('pathsOf: strongest first, the effect\'s why for THIS code, the resolve-by; tableQuestions: the widest open ones, dormant options left out', () => {
    assert.deepEqual(pathsOf(RUN.industries[0].paths, NODES, '40101010'), [{ node_id: 'n1', option: 'hike', question: 'Fed hikes?', label: 'Hikes', helps: true, why: 'wider margins', resolve_by: '2027-01-31' }])
    const q = tableQuestions(NODES)
    assert.deepEqual(q.map(x => [x.node_id, x.reach]), [['n1', 4], ['n2', 1]], 'resolved ones out; reach counts every option\'s targets')
    assert.deepEqual(q[0].options.map(o => o.key), ['hike', 'hold'])
    assert.equal(tableQuestions(Array.from({ length: 20 }, (_, i) => ({ ...NODES[1], node_id: `x${i}` }))).length, QUESTIONS_SHOWN)
    assert.deepEqual(flagLines({ flags: [{ kind: 'move', code: '40101010', name: 'Banks', line: 'Banks up', toward: 'win' }, { kind: 'below', basket: 'sub_industry:1', name: 'X' }] }),
        [{ kind: 'move', code: '40101010', name: 'Banks', line: 'Banks up', toward: 'win' }, { kind: 'below', code: 'sub_industry:1', name: 'X', line: null, toward: null }])
})

function deps(over = {}) {
    const store = new Map()
    return {
        store,
        d: {
            latest: async () => ({ run_id: 'r1' }), read: async () => RUN,
            companyParts: async () => ({ parts: [], cnodes: [] }),
            names: async () => new Map([['sector:40', 'Financials'], ['sector:60', 'Real Estate']]),
            flags: async () => ({ flags: [{ kind: 'move', code: '40101010', name: 'Banks', line: 'Banks: win 40% → 70%.' }] }),
            db: async () => ({ collection: (n) => ({
                findOne: async (q) => store.get(`${n}|${q._id}`) ?? null, replaceOne: async (q, doc) => { store.set(`${n}|${q._id}`, doc) },
                // The latest of a collection (readNote with no run): the last one stored.
                find: () => ({ sort: () => ({ limit: () => ({ next: async () => [...store.entries()].filter(([k]) => k.startsWith(`${n}|`)).at(-1)?.[1] ?? null }) }) }),
            }) }),
            book: async () => ({ swing: [{ symbol: 'JPM', name: 'JPMorgan', list: 'on', state: 'live', rating: 'buy', price: 200, target: 240, timing: { verdict: 'now' }, origin: { source: 'network', subject: 'Banks', kind: 'industry' } },
                { symbol: 'OFF', list: 'left', state: 'live' }], long_term: [], record: { timing: { counted: 3 } } }),
            themes: async () => [{ code: 'T_q', members: [{ symbol: 'QBTS' }, { symbol: 'IONQ' }] }],
            head: async () => ({ companies: new Map([['JPM', { ...s(0.7, 0.1), far: null, part: 'ind:x', paths: [{ node_id: 'n1', option: 'hike', question: 'Fed hikes?', label: 'Hikes', weight: 0.3 }] }]]) }),
            covered: async () => ['JPM'],
            engineDb: async () => ({ collection: () => ({ find: (q) => ({ sort: () => ({ limit: () => ({ toArray: async () => (q.sub_code === '40101010' ? [{ symbol: 'BAC', name: 'BofA', market_cap: 3e11 }, { symbol: 'JPM', name: 'JPMorgan', market_cap: 6e11 }] : []) }) }) }) }) }),
            view: async (sym) => ({ symbol: sym, as_of: '2026-11-27', company: null, industries: [{ level: 'sub_industry', code: '40101010', name: 'Banks', near: { p_win: 0.7, p_lose: 0.1, call: 'win' }, far: null }], themes: [] }),
            profile: async () => ({ scales: {} }), rowLines: async () => (e, sc) => ({ bottom: { text: `${sc} bottom` } }),
            call: async (args) => { args.onUsage?.({ input_tokens: 1 }, 'claude-sonnet-5-5'); return { data: { market: ' Down lean. ', industries: 'Banks win.', themes: 'None.', can_happen: ['If the Fed hikes: banks gain.', '', 'x'] } } },
            system: () => 'SYS', payer: async () => 'house', record: async () => {},
            ...over,
        },
    }
}

test('forecastView: the run, the note, the flags, the market apart, industries by sector, themes, the table', async () => {
    const { d, store } = deps()
    store.set(`${NOTES}|r1`, { market: 'm' })
    const v = await forecastView(d)
    assert.deepEqual(v.run, { run_id: 'r1', as_of: '2026-11-27' })
    assert.deepEqual(v.note, { market: 'm' })
    assert.deepEqual(v.market, [{ code: 'M_SPY', name: 'S&P 500', symbol: 'SPY', near: { up: 0.2, down: 0.6 }, far: null, tail: { near: null, far: null }, flags: [] }])
    assert.deepEqual(v.industries.map(i => [i.code, i.sector]), [['40101010', '40'], ['60101010', '60'], ['201010', '20']])
    assert.deepEqual(v.sectors, { 40: 'Financials', 60: 'Real Estate', 20: '20' })
    assert.deepEqual(v.themes.map(t => [t.code, t.name, t.far.call]), [['T_q', 'Quantum', 'win']])
    assert.equal('questions' in v, false, 'users do not see the questions')
    assert.equal(v.flags[0].line, 'Banks: win 40% → 70%.')
    assert.equal('lists' in v, false, 'the lists are their own read')
    assert.equal(SECTOR_NAMES.get('sector:45'), 'Information Technology')
})

test('forecastView: a run with no note or flags yet (a "Run now") shows the latest ones, with their own date', async () => {
    const { d, store } = deps({ flags: async (id) => (id ? null : { flags: [{ kind: 'move', name: 'Old', line: 'Last week.' }] }) })
    store.set(`${NOTES}|r0`, { market: 'last week', as_of: '2026-11-20' })
    const v = await forecastView(d)
    assert.deepEqual([v.note.as_of, v.flags[0].line], ['2026-11-20', 'Last week.'])
})

test('forecastView + industryStory: a sector scored AS A WHOLE is its own list, never an industry tile; its story lists the sector\'s companies', async () => {
    const run = { ...RUN, industries: [...RUN.industries, { level: 'sector', code: 'S_40', name: 'Financials (sector)', ...s(0.1, 0.65), far: null }] }
    const asked = []
    const { d } = deps({ read: async () => run, engineDb: async () => ({ collection: () => ({ find: (q) => { asked.push(q); return { sort: () => ({ limit: () => ({ toArray: async () => [{ symbol: 'JPM', name: 'JPMorgan', market_cap: 6e11 }] }) }) } } }) }) })
    const v = await forecastView(d)
    assert.deepEqual(v.sector_rows.map(x => [x.code, x.name, x.symbol, x.gics, x.near.call]), [['S_40', 'Financials', 'XLF', '40', 'lose']])
    assert.ok(!v.industries.some(i => i.code === 'S_40'))
    const st = await industryStory('S_40', d)
    assert.equal(asked[0].sector_code, '40')
    assert.deepEqual([st.row.level, st.companies.map(c => c.symbol)], ['sector', ['JPM']])
})

test('forecastView: no run yet; a failing read is `{ run: null }`', async () => {
    assert.deepEqual(await forecastView(deps({ latest: async () => null }).d), { run: null })
    assert.equal((await forecastView(deps({ read: async () => { throw new Error('x') } }).d)).run, null)
})

test('forecastLists: the names ON a list, live, with the timing read and the record; kept; a failed read is null and not kept', async () => {
    _resetKept()
    let reads = 0
    const { d } = deps()
    const book = d.book
    d.book = async () => { reads++; return book() }
    const l = await forecastLists(d)
    assert.deepEqual(l.swing.map(r => [r.symbol, r.timing.verdict, r.origin.source]), [['JPM', 'now', 'network']], 'only the names on the list')
    assert.deepEqual([l.long_term, l.timing_record], [[], { counted: 3 }])
    await forecastLists(d)
    assert.equal(reads, 1, 'kept')
    _resetKept()
    assert.equal(await forecastLists(deps({ book: async () => { throw new Error('db') } }).d), null)
    assert.equal((await forecastLists(d)).swing.length, 1, 'the failure was not kept')
    _resetKept()
})

test('industryStory: its calls, the branches with why, its flags, the companies (called first), a theme\'s members; unknown → null', async () => {
    const { d } = deps()
    const st = await industryStory('40101010', d)
    assert.deepEqual(st.row, { code: '40101010', level: 'sub_industry', name: 'Banks', near: windowView(RUN.industries[0]), far: windowView(RUN.industries[0].far) })
    assert.equal(st.paths.near[0].why, 'wider margins')
    assert.deepEqual(st.flags.map(f => f.name), ['Banks'])
    assert.deepEqual(st.companies.map(c => [c.symbol, c.covered, !!c.call]), [['JPM', true, true], ['BAC', false, false]])
    const th = await industryStory('T_q', d)
    assert.deepEqual([th.row.name, th.companies.map(c => c.symbol)], ['Quantum', ['QBTS', 'IONQ']])
    assert.equal(await industryStory('M_SPY', d), null, 'the market is not an industry')
    assert.equal(await industryStory('99999999', d), null)
    assert.equal(await industryStory('40101010', deps({ read: async () => { throw new Error('x') } }).d), null)
})

// Its story, the same as a company's (Roy, 2026-12-08): the last weekly paragraph + what could lift / sink it from the run.
test('industryStory: its story — the written paragraph and the lift / sink lines; none of either → null', async () => {
    const { d } = deps()
    const st = await industryStory('40101010', { ...d, groupStory: async (c) => (c === '40101010' ? { text: 'Banks lean to win.', on: '2026-11-27' } : null) })
    assert.deepEqual([st.story.text, st.story.written_on], ['Banks lean to win.', '2026-11-27'])
    assert.ok(Array.isArray(st.story.up) && Array.isArray(st.story.down))
    const none = await industryStory('40101010', { ...d, groupStory: async () => { throw new Error('down') } })
    assert.equal(none.story === null || none.story.text === null, true, 'a failed read is no paragraph, never a failed page')
})

test('companyStory: the network\'s line and leads, the branches behind its own call (else its industry\'s), the measured read', async () => {
    const { d } = deps()
    const co = await companyStory('jpm', d)
    assert.equal(co.symbol, 'JPM')
    assert.match(co.line, /calls its industry Banks to win \(70%\)/)
    assert.deepEqual(co.lead.near, { on: 'industry', name: 'Banks', call: 'win', p: 0.7 })
    // The odds ride beside the lead, called or not (Roy, 2026-11-29): here the lead's own.
    assert.deepEqual([co.odds.near.on, co.odds.near.name, co.odds.near.call, co.odds.near.p_win], ['industry', 'Banks', 'win', 0.7])
    assert.deepEqual([co.paths.on, co.paths.near[0].question], ['company', 'Fed hikes?'])
    assert.deepEqual(co.measured, { swing: 'swing bottom', long: 'long bottom' })
    assert.equal(co.coverage, undefined, 'the old coverage is not read (it ended, prometheus-company-layer.md §11)')
    const bac = await companyStory('BAC', d)
    assert.deepEqual([bac.paths.on, bac.paths.name], ['industry', 'Banks'])
    assert.equal(await companyStory('X', deps({ view: async () => null }).d), null)
    // His trade: none is `trade: null`; a FAILED read says so (trade_unread) — never "he has not looked"
    // (CR 2026-12-04).
    const none = await companyStory('JPM', deps({ trade: async () => null }).d)
    assert.equal(none.trade, null)
    assert.equal(none.trade_unread, undefined)
    const down = await companyStory('JPM', deps({ trade: async () => { throw new Error('db down') } }).d)
    assert.deepEqual([down.trade, down.trade_unread], [null, true])
})

// THE NOTE AS STORYLINES (Roy, 2026-11-29): the world's readings, the questions, the calls, the company layer with the
// branches AHEAD behind each called company; out: a headline, storylines, companies in focus — held to what was given.
const STATE = { as_of: '2026-11-27', sections: { regime: [{ text: 'CPI 3.7%', tag: 'fact' }, { text: 'An economy running hot.', tag: 'reading' }] } }
const PARTS_ = [{ key: 'ind:x', kind: 'ind', name: 'Banks', picked: [{ symbol: 'JPM', name: 'JPMorgan', exposure: 'A money-centre bank; beat by 9% last quarter' }, { symbol: 'BAC', exposure: 'Retail deposits' }],
    scores: { rows: [{ symbol: 'JPM', ...s(0.72, 0.1), paths: [{ node_id: 'c1', option: 'up', question: 'Does JPM grow NII in Q4?', label: 'Grows', weight: 0.5 }] }, { symbol: 'BAC', ...s(0.3, 0.2) }] } }]
const CNODES_ = [{ node_id: 'c1', part: 'ind:x', resolve_by: '2027-01-15', options: [{ key: 'up', p: 0.66 }, { key: 'down', p: 0.34 }] }]

test('notePrompt: the readings (not the facts), the questions with odds and who moves, the calls, and each called company\'s branches ahead', () => {
    const text = notePrompt({ ...RUN, state: STATE, sector_states: [] }, { flags: [{ kind: 'heat', name: 'Quantum', line: 'Quantum heating up.' }] }, { parts: PARTS_, cnodes: CNODES_ })
    assert.match(text, /- An economy running hot\./)
    assert.doesNotMatch(text, /CPI 3\.7%/, 'the facts stay out; the readings carry them')
    assert.match(text, /- Fed hikes\? \(decided by 2027-01-31\)\n {4}• Hikes — 40% → Banks ↑, REITs ↓/)
    assert.match(text, /FAVOURED, next 6 months: Banks 70%/)
    assert.match(text, /JPM \(JPMorgan\) — CALLED TO WIN \(72%\) · the business: A money-centre bank/)
    assert.doesNotMatch(text, /beat by 9%/, 'the business line, not the last print')
    assert.match(text, /↳ if "Does JPM grow NII in Q4" → Grows \(66%\): helps, decided by 2027-01-15/)
    assert.match(text, /BAC — no call \(win 30%, lose 20%\)/)
    assert.match(text, /WHAT CHANGED THIS WEEK: Quantum heating up\./)
    assert.match(text, /THE MARKET \(how likely/)
    assert.deepEqual(noteSchema().required, ['headline', 'storylines', 'companies', 'market'])
})

test('shapeNote: touches linked to scored industries, names only from the company layer, empties dropped', () => {
    const d = { headline: ' The week. ', market: '', storylines: [
        { title: 'Rates', story: 'A story.', could_go: ['If…', ''], watch: 'Dec 9', touches: ['Banks', 'Banks', 'Nowhere', 'Quantum'], names: [{ symbol: 'jpm', line: 'its Q4 NII decides it' }, { symbol: 'ZZZ', line: 'x' }] },
        { title: '', story: 'no title' }],
    companies: [{ symbol: 'JPM', line: 'Called to win: Q4 NII ahead.' }, { symbol: 'JPM', line: 'dup' }] }
    const n = shapeNote(d, RUN, new Set(['JPM', 'BAC']))
    assert.equal(n.headline, 'The week.')
    assert.equal(n.storylines.length, 1)
    assert.deepEqual(n.storylines[0].touches, [{ code: '40101010', name: 'Banks' }, { code: 'T_q', name: 'Quantum' }])
    assert.deepEqual(n.storylines[0].names, [{ symbol: 'JPM', line: 'its Q4 NII decides it' }])
    assert.deepEqual(n.storylines[0].could_go, ['If…'])
    assert.deepEqual(n.companies, [{ symbol: 'JPM', line: 'Called to win: Q4 NII ahead.' }])
})

test('writeNote: storylines stored per run on Opus; a reply with no storyline is no note; never throws', async () => {
    let model = null
    const reply = { headline: 'H.', market: '', companies: [], storylines: [{ title: 'Rates', story: 'S.', could_go: [], watch: 'w', touches: ['Banks'], names: [] }] }
    const { d, store } = deps({ call: async (args) => { model = args.model; return { data: reply } }, parts: async () => PARTS_, cnodes: async () => CNODES_ })
    const r = await writeNote('r1', d)
    assert.equal(r.ok, true)
    assert.equal(model, 'claude-opus-5-5')
    assert.deepEqual([store.get(`${NOTES}|r1`).headline, store.get(`${NOTES}|r1`).storylines[0].touches[0].code], ['H.', '40101010'])
    assert.equal((await writeNote('r1', deps({ call: async () => ({ data: { ...reply, storylines: [] } }) }).d)).reason, 'the note came back without a storyline')
    assert.equal((await writeNote('r1', deps({ call: async () => { throw new Error('api') } }).d)).ok, false)
    assert.equal((await writeNote('r1', deps({ read: async () => null }).d)).reason, 'no such run')
})

test('askedByUsers: the users\' questions in the forecast — an event\'s likeliest answers and date, a company\'s call — newest first, never who asked', () => {
    const run = { nodes: [
        { node_id: 'u1', status: 'live', asked_by: { user: 'secret', on: '2026-11-28' }, question: 'Does the US enter a recession in 2027?', resolve_by: '2027-12-31',
            options: [{ label: 'No', p: 0.83 }, { label: 'Yes', p: 0.17 }] },
        { node_id: 'u2', status: 'dropped', asked_by: { user: 'x', on: '2026-11-29' }, question: 'gone', options: [] },
        { node_id: 'h', status: 'live', question: 'a house question', options: [] },
    ] }
    const parts = [{ key: 'co:RKLB', symbol: 'RKLB', name: 'Rocket Lab', asked_by: { on: '2026-11-29' }, scores: { rows: [{ symbol: 'RKLB', ...s(0.7, 0.1, { held: { p_win: 0.7, p_lose: 0.1 } }) }] } }]
    const a = askedByUsers(run, parts)
    assert.deepEqual(a.map(x => [x.kind, x.question ?? x.symbol]), [['company', 'RKLB'], ['event', 'Does the US enter a recession in 2027?']])
    assert.deepEqual(a[1].answers, [{ label: 'No', p: 0.83 }, { label: 'Yes', p: 0.17 }])
    assert.equal(a[0].near.call, 'win')
    assert.ok(!JSON.stringify(a).includes('secret'), 'who asked is never sent')
    assert.deepEqual(askedByUsers({}, []), [])
})

test('keptBook: one read of the house\'s book, shared by the lists and Covered; one in flight; a failed read is not kept', async () => {
    _resetKept()
    let reads = 0
    const book = { swing: [{ symbol: 'JPM', list: 'on', state: 'live' }], long_term: [], record: {} }
    const deps = { book: async () => { reads++; return book } }
    const [a, b] = await Promise.all([keptBook(deps), keptBook(deps)])
    assert.equal(a, book); assert.equal(b, book)
    assert.equal((await forecastLists(deps)).swing.length, 1)
    assert.equal(reads, 1, 'the lists read the same kept book')
    _resetKept()
    let n = 0
    const flaky = { book: async () => { if (n++ === 0) throw new Error('down'); return book } }
    await assert.rejects(keptBook(flaky), /down/)
    assert.equal(await keptBook(flaky), book, 'the failure was not kept')
    _resetKept()
})

test('forecastView: the market and the sectors carry their chance of a LARGE move, near and far, and their crisis / upside flags with the lines — no questions', async () => {
    const run = { ...RUN, industries: [
        { level: 'market', code: 'M_IWM', name: 'Russell 2000 (IWM)', ...s(0.01, 0.99), tail: { p_win: 0, p_lose: 0.69 }, far: { ...s(0.12, 0.64), tail: { p_win: 0.02, p_lose: 0.32 } } },
        { level: 'sector', code: 'S_60', name: 'Real Estate (sector)', ...s(0.27, 0.73), tail: { p_win: 0, p_lose: 0.12 }, far: { ...s(0.25, 0.7), tail: { p_win: 0.16, p_lose: 0.53 } } },
    ] }
    const flags = { flags: [{ kind: 'crisis', code: 'M_IWM', name: 'Russell 2000', window: 'near', p: 0.6912, line: 'A 69% chance of a large fall, carried by a Fed hike.' },
        { kind: 'move', code: 'M_IWM', name: 'Russell 2000', line: 'moved' }, { kind: 'crisis', code: 'S_60', window: 'far', p: 0.53, line: 'Real Estate: 53%.' }] }
    const { d } = deps({ read: async () => run, flags: async () => flags })
    const v = await forecastView(d)
    const iwm = v.market.find(m => m.code === 'M_IWM')
    assert.deepEqual(iwm.tail, { near: { up: 0, down: 0.69 }, far: { up: 0.02, down: 0.32 } })
    assert.deepEqual(iwm.flags, [{ kind: 'crisis', window: 'near', p: 0.691, line: 'A 69% chance of a large fall, carried by a Fed hike.' }])
    const re = v.sector_rows.find(x => x.code === 'S_60')
    assert.deepEqual([re.tail.far.down, re.flags.map(f => f.window)], [0.53, ['far']])
    assert.equal(v.flags.find(f => f.kind === 'crisis').window, 'near')
})

test('the odds day by day (the company page chart): one point a day, the later run and the speaking part win, empty days out', () => {
    const rows = [
        { as_of: '2026-12-05', at: '2026-12-05T10:00Z', p_win: 0.5, p_lose: 0.3, far: { p_win: 0.4, p_lose: 0.2 } },
        { as_of: '2026-12-05', at: '2026-12-05T18:00Z', p_win: 0.6, p_lose: 0.2, far: null },
        { as_of: '2026-12-01', at: '2026-12-01T10:00Z', p_win: 0, p_lose: 0, far: { p_win: 0.3, p_lose: 0.3 } },
        { as_of: '2026-11-30', p_win: 0.55, p_lose: 0.25 },
    ]
    assert.deepEqual(oddsSeries(rows, 'near'), [{ on: '2026-11-30', p_win: 0.55, p_lose: 0.25 }, { on: '2026-12-05', p_win: 0.6, p_lose: 0.2 }])
    assert.deepEqual(oddsSeries(rows, 'far'), [{ on: '2026-12-01', p_win: 0.3, p_lose: 0.3 }, { on: '2026-12-05', p_win: 0.4, p_lose: 0.2 }])
    const parts = [{ part: 'a', as_of: '2026-12-07', p_win: 0.2, p_lose: 0.7 }, { part: 'b', as_of: '2026-12-07', p_win: 0.6, p_lose: 0.1 }]
    assert.equal(oddsSeries(parts, 'near', { part: 'a' })[0].p_win, 0.2)
    assert.deepEqual(oddsSeries(null, 'near'), [])
})

test('the odds path reads where each line reads: the company\'s own scores, else the group that speaks for it', async () => {
    const view = { symbol: 'ACME', company: { part: 'p1', near: { p_win: 0.6, p_lose: 0.2, call: 'win' }, far: null },
        industries: [{ level: 'sub_industry', code: '45103010', name: 'Systems Software', near: { p_win: 0.5, p_lose: 0.3, call: null }, far: { p_win: 0.4, p_lose: 0.3, call: null } }], themes: [] }
    const asked = []
    const d = { companyScores: async (s) => { asked.push(`co:${s}`); return [{ part: 'p1', as_of: '2026-12-07', p_win: 0.6, p_lose: 0.2 }] },
        groupScores: async (c) => { asked.push(`g:${c}`); return [{ as_of: '2026-12-07', p_win: 0.5, p_lose: 0.3, far: { p_win: 0.4, p_lose: 0.3 } }] } }
    const p = await oddsPath(view, d)
    assert.deepEqual(p.near, [{ on: '2026-12-07', p_win: 0.6, p_lose: 0.2 }])
    assert.deepEqual(p.far, [{ on: '2026-12-07', p_win: 0.4, p_lose: 0.3 }])
    assert.deepEqual(asked.sort(), ['co:ACME', 'g:45103010'])
    const failed = await oddsPath(view, { companyScores: async () => { throw new Error('down') }, groupScores: d.groupScores })
    assert.deepEqual(failed.near, [])
})

test("a group's odds day by day (the industry / theme page's charts): its rows in every run, both windows; a failed read is empty", async () => {
    const d = { groupScores: async (c) => (c === 'T_x' ? [{ as_of: '2026-12-01', p_win: 0.5, p_lose: 0.2, far: { p_win: 0.3, p_lose: 0.4 } }, { as_of: '2026-12-07', p_win: 0.6, p_lose: 0.1, far: null }] : []) }
    const p = await groupOddsPath('T_x', d)
    assert.deepEqual(p.near.map(x => x.on), ['2026-12-01', '2026-12-07'])
    assert.deepEqual(p.far, [{ on: '2026-12-01', p_win: 0.3, p_lose: 0.4 }])
    assert.deepEqual(await groupOddsPath('T_x', { groupScores: async () => { throw new Error('down') } }), { near: [], far: [] })
})

test('oddsSeries: two parts the same day, neither speaking — the same part every day, whatever order the rows come in (CR 2026-12-08)', () => {
    const rows = [{ part: 'ind:b', as_of: '2026-12-09', p_win: 0.6, p_lose: 0.2 }, { part: 'ind:a', as_of: '2026-12-09', p_win: 0.3, p_lose: 0.4 }]
    const one = oddsSeries(rows, 'near'), other = oddsSeries([...rows].reverse(), 'near')
    assert.deepEqual(one, other)
    assert.deepEqual(one, [{ on: '2026-12-09', p_win: 0.3, p_lose: 0.4 }])
    assert.deepEqual(oddsSeries(rows, 'near', { part: 'ind:b' }), [{ on: '2026-12-09', p_win: 0.6, p_lose: 0.2 }], 'the speaking part first')
})
