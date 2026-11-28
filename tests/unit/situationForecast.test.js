// THE FORECAST VIEW (services/situation/forecast.js; forecast-view.md §2, Roy 2026-11-28): the network's results for every
// user, read-only — the view, an industry's story, a company's, and the week's note.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { windowView, sectorOf, pathsOf, tableQuestions, flagLines, forecastView, forecastLists, industryStory, companyStory, notePrompt, writeNote, noteSchema, NOTES, QUESTIONS_SHOWN, SECTOR_NAMES, _resetKept } from '../../services/situation/forecast.js'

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
    assert.deepEqual(v.market, [{ code: 'M_SPY', name: 'S&P 500', symbol: 'SPY', near: { up: 0.2, down: 0.6 }, far: null }])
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

test('companyStory: the network\'s line and leads, the branches behind its own call (else its industry\'s), the measured read', async () => {
    const { d } = deps()
    const co = await companyStory('jpm', d)
    assert.equal(co.symbol, 'JPM')
    assert.match(co.line, /calls its industry Banks to win \(70%\)/)
    assert.deepEqual(co.lead.near, { on: 'industry', name: 'Banks', call: 'win', p: 0.7 })
    assert.deepEqual([co.paths.on, co.paths.near[0].question], ['company', 'Fed hikes?'])
    assert.deepEqual(co.measured, { swing: 'swing bottom', long: 'long bottom' })
    assert.equal(co.coverage, null, 'no coverage read in this harness')
    const withCov = await companyStory('JPM', deps({ coverage: async () => ({ symbol: 'JPM', status: 'active', thesis: 't' }) }).d)
    assert.equal(withCov.coverage.thesis, 't')
    assert.equal((await companyStory('JPM', deps({ coverage: async () => ({ symbol: 'JPM', status: 'retired' }) }).d)).coverage, null, 'a retired thesis is not shown')
    const bac = await companyStory('BAC', d)
    assert.deepEqual([bac.paths.on, bac.paths.name], ['industry', 'Banks'])
    assert.equal(await companyStory('X', deps({ view: async () => null }).d), null)
})

test('the note: the summary, themes and flags in; four parts out, trimmed and capped; stored per run; never throws', async () => {
    const text = notePrompt(RUN, { flags: [{ kind: 'heat', name: 'Quantum', line: 'Quantum heating up.' }] })
    assert.match(text, /SITUATION NETWORK — /)
    assert.match(text, /THEMES \(near; far\): Quantum \(theme\) win 40% \/ lose 10%; win 62% \/ lose 10%/)
    assert.match(text, /THIS WEEK'S FLAGS: \[heat\] Quantum heating up\./)
    assert.deepEqual(noteSchema().required, ['market', 'industries', 'themes', 'can_happen'])
    const { d, store } = deps()
    const r = await writeNote('r1', d)
    assert.equal(r.ok, true)
    assert.deepEqual([r.note.market, r.note.can_happen], ['Down lean.', ['If the Fed hikes: banks gain.', 'x']])
    assert.equal(store.get(`${NOTES}|r1`).run_id, 'r1')
    assert.equal((await writeNote('r1', deps({ call: async () => { throw new Error('api') } }).d)).ok, false)
    assert.equal((await writeNote('r1', deps({ read: async () => null }).d)).reason, 'no such run')
})
