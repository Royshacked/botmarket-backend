// ATLAS'S READ OF THE HOUSE'S FORECAST (docs/design/atlas-on-network.md §10 step 1): one window, shaped for a book — the
// market, the sectors, the calls with what drives them, the shared stories (4d), the names; the sensitivities kept per run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bookRead, storiesOf, STORY_PATHS } from '../../services/situation/forecast.js'
import { formatBook, bookNames, bookRow, bookStories, makeForecastHandlers, FORECAST_TOOL_SPEC, BOOK_NAMES, BOOK_DRIVERS, BOOK_QUESTION_MAX } from '../../services/tools/forecast.tools.js'
import { exposureDoc, readExposures, buildExposures, slimSens, _setIO as setExposureIO } from '../../services/situation/exposure.js'
import { TOOLS as PORTFOLIO_TOOLS } from '../../services/agents/portfolio.agent.service.js'
import { TOOLS as AXL_TOOLS } from '../../services/agents/axl.agent.service.js'

const s = (p_win, p_lose, extra = {}) => ({ p_win, p_lose, open: true, ...extra })
const path = (node_id, question, weight) => ({ node_id, option: 'a', question, label: 'A', weight })
const NODES = [
    { node_id: 'fed', status: 'live', kind: 'open', question: 'Fed cuts by June?', resolve_by: '2027-06-30', options: [{ key: 'a', label: 'A', p: 0.5, effects: [{ code: '45301020', why: 'cheaper capital' }] }] },
    { node_id: 'oil', status: 'live', kind: 'open', question: 'Brent over $100?', options: [{ key: 'a', label: 'A', p: 0.3, effects: [] }] },
]
const RUN = {
    run: { as_of: '2026-11-27' }, nodes: NODES,
    industries: [
        // Semis: near WIN 70%; far no call.
        { level: 'sub_industry', code: '45301020', name: 'Semiconductors', ...s(0.7, 0.1, { paths: [path('fed', 'Fed cuts by June?', 0.5), path('oil', 'Brent over $100?', -0.1)] }), far: s(0.4, 0.3) },
        // Utilities: far WIN 66% on the same Fed question — one story with the theme below.
        { level: 'sub_industry', code: '55101010', name: 'Electric Utilities', ...s(0.3, 0.3), far: s(0.66, 0.1, { paths: [path('fed', 'Fed cuts by June?', 0.4)] }) },
        // Airlines: far LOSE 72% on oil.
        { level: 'sub_industry', code: '20302010', name: 'Airlines', ...s(0.2, 0.3), far: s(0.1, 0.72, { paths: [path('oil', 'Brent over $100?', -0.6)] }) },
        // A theme, far WIN 61% on the Fed too.
        { level: 'theme', code: 'T_nuc', name: 'Nuclear (theme)', ...s(0.4, 0.1), far: s(0.61, 0.1, { paths: [path('fed', 'Fed cuts by June?', 0.2)] }) },
        { level: 'sector', code: 'S_55', name: 'Utilities (sector)', ...s(0.5, 0.2), far: s(0.63, 0.2, { tail: { p_win: 0.3, p_lose: 0.05 } }) },
        { level: 'market', code: 'M_SPY', name: 'S&P 500', ...s(0.3, 0.5), far: s(0.35, 0.55, { tail: { p_win: 0.05, p_lose: 0.28 } }) },
    ],
}
const SENS = { at: '2026-11-27T00:00:00Z', rows: { '55101010': { beta: 0.4, rates: { slope: -3.1, t: -4 }, oil: null, dollar: { slope: 0.1, t: 0.5 } }, S_55: { beta: 0.5, rates: null, oil: null, dollar: null } } }
const FLAGS = { flags: [{ kind: 'crisis', code: 'M_SPY', window: 'far', p: 0.28, line: 'A large fall is 28% likely in 6–24 months.' }, { kind: 'move', code: '20302010', name: 'Airlines', line: 'Airlines: lose 50% → 72%.' }] }

const deps = (over = {}) => ({ latest: async () => ({ run_id: 'r1' }), read: async () => RUN, flags: async () => FLAGS, exposures: async () => SENS, ...over })

test('storiesOf: a question among the strongest branches of two calls is ONE story; one call alone is no story', () => {
    const rows = [
        { code: 'a', name: 'A', call: 'win', paths: [{ node_id: 'q1', question: 'Q1?', helps: true }, { node_id: 'q2', question: 'Q2?', helps: false }] },
        { code: 'b', name: 'B', call: 'lose', paths: [{ node_id: 'q1', question: 'Q1?', helps: false }] },
        { code: 'c', name: 'C', call: 'win', paths: [{ node_id: 'q2', question: 'Q2?', helps: true }, { node_id: 'q1', question: 'Q1?', helps: true }] },
        { code: 'd', name: 'D', call: 'win', paths: [{ node_id: 'x', question: 'X' }, { node_id: 'y', question: 'Y' }, { node_id: 'z', question: 'Z' }, { node_id: 'q3', question: 'Q3' }] },
        { code: 'e', name: 'E', call: 'win', paths: [{ node_id: 'q3', question: 'Q3' }] },
    ]
    const st = storiesOf(rows)
    assert.deepEqual(st.map(x => [x.node_id, x.rows.map(r => r.code)]), [['q1', ['a', 'b', 'c']], ['q2', ['a', 'c']]], `only the ${STORY_PATHS} strongest branches make a story: d's 4th does not tie it to e`)
    assert.deepEqual(st[0].rows[1], { code: 'b', name: 'B', call: 'lose', helps: false })
    assert.deepEqual(storiesOf([]), [])
})

test('bookRead far: the market and sectors, the calls ON THE WINDOW strongest first, branches, flags, sensitivities, stories', async () => {
    const b = await bookRead({ window: 'far' }, deps())
    assert.deepEqual(b.run, { run_id: 'r1', as_of: '2026-11-27' })
    assert.equal(b.window, 'far')
    assert.deepEqual(b.market, [{ code: 'M_SPY', name: 'S&P 500', symbol: 'SPY', up: 0.35, down: 0.55, tail: { up: 0.05, down: 0.28 }, flags: [{ kind: 'crisis', window: 'far', p: 0.28, line: 'A large fall is 28% likely in 6–24 months.' }] }])
    assert.equal(b.sectors[0].symbol, 'XLU')
    assert.equal(b.sectors[0].view.call, 'win')
    assert.deepEqual(b.sectors[0].sens, SENS.rows.S_55)
    assert.deepEqual(b.win.map(r => [r.code, r.p]), [['55101010', 0.66], ['T_nuc', 0.61]], 'Semis called NEAR only — not on the far window')
    assert.deepEqual(b.lose.map(r => r.code), ['20302010'])
    assert.equal(b.win[1].name, 'Nuclear', 'a theme\'s name without its suffix')
    assert.equal(b.win[1].sens, null, 'a theme has no price history of its own')
    assert.equal(b.win[0].sector, '55')
    assert.deepEqual(b.win[0].sens, SENS.rows['55101010'])
    assert.equal(b.win[0].paths[0].question, 'Fed cuts by June?')
    assert.deepEqual(b.lose[0].flags, [], 'a `move` flag is the near scores\' week — not shown on the far window')
    assert.deepEqual(b.stories.map(x => [x.node_id, x.rows.map(r => r.code)]), [['fed', ['55101010', 'T_nuc']]])
    assert.equal(b.exposures_at, SENS.at)
})

test('bookRead near: the near scores; an unknown window reads far; no run, a failed read, no exposures', async () => {
    const n = await bookRead({ window: 'near' }, deps())
    assert.deepEqual(n.win.map(r => r.code), ['45301020'])
    assert.equal(n.win[0].sens, null, 'no kept sensitivity for it')
    const moved = await bookRead({ window: 'near' }, deps({ read: async () => ({ ...RUN, industries: RUN.industries.map(r => (r.code === '20302010' ? { ...r, ...s(0.1, 0.72) } : r)) }),
        flags: async () => ({ flags: [...FLAGS.flags, { kind: 'crisis', code: '20302010', window: 'far', line: 'far crisis' }, { kind: 'beats', code: '20302010', line: 'beats at 3 of 4' }] }) }))
    assert.deepEqual(moved.lose[0].flags.map(f => f.line), ['Airlines: lose 50% → 72%.', 'beats at 3 of 4'], 'near: the move and the windowless flag, not the far crisis')
    assert.deepEqual(moved.market[0].flags, [], "the market's far crisis flag is not the near book's (the Milestone A drive)")
    const nearCrisis = await bookRead({ window: 'far' }, deps({ flags: async () => ({ flags: [...FLAGS.flags, { kind: 'crisis', code: 'M_SPY', window: 'near', line: 'next 6 months' }] }) }))
    assert.deepEqual(nearCrisis.market[0].flags.map(f => f.line), ['A large fall is 28% likely in 6–24 months.'], 'nor the near one the far book\'s')
    assert.equal((await bookRead({ window: 'weekly' }, deps())).window, 'far')
    assert.deepEqual(await bookRead({}, deps({ latest: async () => null })), { run: null })
    assert.equal((await bookRead({}, deps({ read: async () => { throw new Error('down') } }))).run, null, 'never throws')
    const bare = await bookRead({}, deps({ exposures: async () => { throw new Error('x') }, flags: async () => { throw new Error('y') } }))
    assert.equal(bare.exposures_at, null)
    assert.equal(bare.win.length, 2, 'the calls stand without flags or sensitivities')
})

test('formatBook: the window and date, the test caveat, market flags, sectors, both sides, drivers as IF lines, stories, names', async () => {
    const b = await bookRead({ window: 'far' }, deps())
    const t = formatBook(b, [
        { symbol: 'NEE', lead: { on: 'industry', name: 'Electric Utilities', call: 'win', p: 0.66 }, odds: null, list: { book: 'long_term', timing: { verdict: 'now', why: 'a base.' } } },
        { symbol: 'XYZ', lead: null, odds: { on: 'industry', name: 'Airlines', p_win: 0.2, p_lose: 0.5 }, list: null },
        { symbol: 'ZZZ', lead: null, odds: null, list: null },
    ])
    assert.match(t, /FAR window, 6–24 months, as of 2026-11-27/)
    assert.match(t, /A forecast in test, untested; not advice/)
    assert.match(t, /SPY: up 35% \/ down 55%; large fall 28% — CRISIS FLAG: A large fall/)
    assert.match(t, /Utilities \(XLU\): called to WIN 63%; large rise 30% · beta 0\.50/)
    assert.match(t, /- Electric Utilities \[55101010\] \(sub industry, Utilities\) — called to WIN 66%/)
    assert.match(t, /\n {2}if "Fed cuts by June" → A: helps \(by 2027-06-30\)\n/)
    assert.match(t, /sensitivities: beta 0\.40\. after the market: -3\.10% per \+1pt 10y/)
    assert.match(t, /- Nuclear \[T_nuc\] \(theme\) — called to WIN 61%/)
    assert.match(t, /never a short; `view: "industry"` for what drives one\):\n- Airlines \[20302010\] \(sub industry, Industrials\) — called to LOSE 72%\nSHARED/, 'a call to lose is one line')
    assert.doesNotMatch(t, /Brent over/, 'no drivers for a call to lose')
    assert.match(t, /"Fed cuts by June\?" carries Electric Utilities \(win\), Nuclear \(win\)/)
    assert.match(t, /- NEE: called to WIN 66% \(its industry, Electric Utilities\); on the house's Long term list \(timing: now — a base\)/)
    assert.match(t, /- XYZ: no call — win 20%, lose 50% \(its industry, Airlines\)/)
    assert.match(t, /- ZZZ: nothing scored/)
    assert.doesNotMatch(t, /not kept yet/)
    assert.match(formatBook({ ...b, exposures_at: null, stories: [], win: [], lose: [] }), /CALLED TO WIN \(strongest first\):\n- none[\s\S]*SHARED STORIES: none[\s\S]*not kept yet/)
    assert.match(formatBook({ run: null }), /no forecast yet/)
})

test('bookRow: a question once (both its answers are one driver), at most BOOK_DRIVERS, long ones cut; bookStories: only those behind a win', () => {
    const long = 'Q'.repeat(BOOK_QUESTION_MAX + 20)
    const row = { name: 'Banks', code: '1', level: 'sub_industry', sector: '40', call: 'win', p: 0.7, flags: [], paths: [
        { node_id: 'a', question: 'Visa above 6%?', label: 'Above', helps: true }, { node_id: 'a', question: 'Visa above 6%?', label: 'Below', helps: false },
        { node_id: 'b', question: long, label: 'Yes', helps: true }, { node_id: 'c', question: 'Third?', label: 'Yes', helps: true }] }
    const t = bookRow(row)
    assert.equal(t.split('\n').length, 1 + BOOK_DRIVERS)
    assert.equal((t.match(/Visa/g) ?? []).length, 1)
    assert.ok(t.includes(`if "${'Q'.repeat(BOOK_QUESTION_MAX - 1)}…" → Yes`))
    assert.doesNotMatch(t, /Third/)
    assert.deepEqual(bookStories([{ rows: [{ call: 'lose' }, { call: 'lose' }] }, { rows: [{ call: 'lose' }, { call: 'win' }] }]), [{ rows: [{ call: 'lose' }, { call: 'win' }] }])
})

test('bookNames: tickers cleaned and capped, each lead call and odds on the window, its list row; reads that fail are empty', async () => {
    const view = { symbol: 'NEE', as_of: 'x', company: null, themes: [], industries: [{ level: 'sub_industry', code: '55101010', name: 'Electric Utilities', near: { p_win: 0.3, p_lose: 0.3, call: null }, far: { p_win: 0.66, p_lose: 0.1, call: 'win' } }] }
    const d = { views: async (syms) => { assert.deepEqual(syms, ['NEE', 'XYZ']); return { NEE: view } }, lists: async () => ({ swing: [], long_term: [{ symbol: 'NEE', timing: { verdict: 'now' } }] }) }
    const far = await bookNames(['nee', ' NEE', 'xyz', ''], 'far', d)
    assert.deepEqual(far[0], { symbol: 'NEE', lead: { on: 'industry', name: 'Electric Utilities', call: 'win', p: 0.66 }, odds: { window: 'far', on: 'industry', name: 'Electric Utilities', call: 'win', p_win: 0.66, p_lose: 0.1 }, list: { book: 'long_term', timing: { verdict: 'now' } } })
    assert.deepEqual(far[1], { symbol: 'XYZ', lead: null, odds: null, list: null })
    assert.equal((await bookNames('nee, xyz', 'near', d))[0].lead, null, 'no call near')
    assert.deepEqual(await bookNames(null, 'far', d), [])
    const many = Array.from({ length: BOOK_NAMES + 5 }, (_, i) => `S${i}`)
    assert.equal((await bookNames(many, 'far', { views: async () => { throw new Error('x') }, lists: async () => { throw new Error('y') } })).length, BOOK_NAMES)
})

test('the tool: view book reads one window (far by default) with the names; Atlas has it, its own description', async () => {
    const asked = []
    const h = makeForecastHandlers({ book: async (o) => { asked.push(o.window); return bookRead(o, deps()) }, views: async () => ({}), lists: async () => null })
    const t = await h.get_forecast({ view: 'book', symbols: ['NEE'] })
    assert.match(t, /FAR window/)
    assert.match(t, /- NEE: nothing scored/)
    await h.get_forecast({ view: 'book', window: 'near' })
    assert.deepEqual(asked, ['far', 'near'])
    const tool = PORTFOLIO_TOOLS.find(x => x.name === 'get_forecast')
    assert.ok(tool, 'Atlas reads the house\'s forecast')
    assert.equal(tool.description, FORECAST_TOOL_SPEC.get_forecast_book)
    assert.equal(PORTFOLIO_TOOLS.at(-1).name, 'consult', 'the sidecar stays last')
    assert.ok(PORTFOLIO_TOOLS.findIndex(t => t.name === 'get_forecast') > PORTFOLIO_TOOLS.findIndex(t => t.name === 'remember_about_user'), 'appended after the older tools (the cache keys off the prefix)')
    assert.deepEqual(tool.input_schema.properties.window.enum, ['near', 'far'])
    assert.ok(tool.input_schema.properties.view.enum.includes('book'))
    assert.notEqual(AXL_TOOLS.find(x => x.name === 'get_forecast').description, FORECAST_TOOL_SPEC.get_forecast_book, 'Axl keeps his own description')
})

test('exposures kept: slimmed by code (industries and sector rows), too-little-history left out; read back; never throws', async () => {
    const f = (slope, t) => ({ slope, t, n: 50 })
    const doc = exposureDoc({ industries: [{ code: '55101010', sens: { weeks: 90, beta: 0.41234, rates: f(-3.1, -4), oil: null, dollar: f(0.1, 0.5) } }, { code: '1', sens: null }],
        sector_sens: { S_55: { weeks: 90, beta: 0.5, rates: null, oil: null, dollar: null }, S_10: null } }, 'T')
    assert.deepEqual(doc, { _id: 'latest', at: 'T', rows: { '55101010': { beta: 0.412, rates: { slope: -3.1, t: -4 }, oil: null, dollar: { slope: 0.1, t: 0.5 } }, S_55: { beta: 0.5, rates: null, oil: null, dollar: null } } })
    assert.equal(slimSens(null), null)
    setExposureIO({ load: async () => ({ _id: 'latest', at: 'T', rows: { a: 1 } }) })
    assert.deepEqual(await readExposures(), { at: 'T', rows: { a: 1 } })
    setExposureIO({ load: async () => null })
    assert.equal(await readExposures(), null)
    setExposureIO({ load: async () => { throw new Error('down') } })
    assert.equal(await readExposures(), null)
})

test('buildExposures keeps what it measured; nothing measured is not kept; a refused save never fails the build', async () => {
    const weeks = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2025, 0, 6 + 7 * i)).toISOString().slice(0, 10))
    const lv = weeks.map((_, i) => 1 + 0.01 * Math.sin(i) + i * 0.001)
    const db = { collection: (n) => ({
        find: () => ({ toArray: async () => (n === 'industry_index' ? [{ _id: 'sub_industry:55101010', dates: weeks, levels: lv }] : []),
            sort: () => ({ limit: () => ({ toArray: async () => [] }) }), projection: () => ({}) }),
    }) }
    const saved = []
    setExposureIO({ engineDb: async () => db, spx: async () => weeks.map((date, i) => ({ date, close: 100 + Math.cos(i) + i * 0.2 })), series: async () => [],
        sectorLines: async () => ({ lines: [], gaps: [] }), save: async (d) => { saved.push(d) }, now: () => 'NOW' })
    const r = await buildExposures()
    assert.equal(r.industries.length, 1)
    assert.equal(saved.length, 1)
    assert.equal(saved[0].at, 'NOW')
    assert.ok(saved[0].rows['55101010'].beta !== undefined)
    // Too little history: nothing measured, nothing saved — the last good read stands.
    saved.length = 0
    setExposureIO({ engineDb: async () => ({ collection: (n) => ({ find: () => ({ toArray: async () => (n === 'industry_index' ? [{ _id: 'sub_industry:1', dates: weeks.slice(0, 3), levels: lv.slice(0, 3) }] : []), sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }) }) }) })
    await buildExposures()
    assert.equal(saved.length, 0)
    setExposureIO({ engineDb: async () => db, save: async () => { throw new Error('read-only here') } })
    assert.equal((await buildExposures()).industries.length, 1, 'a refused save is a log line')
})
