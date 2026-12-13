// `get_forecast` (services/tools/forecast.tools.js; forecast-view.md §5, Roy 2026-11-28): the house's forecast as text for
// Axl (every user) and Prometheus, in place of Pythia's industry views and case — the page's own reads.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatForecast, formatIndustry, findGroup, formatCompany, timingWords, makeForecastHandlers, FORECAST_TOOL_SPEC } from '../../services/tools/forecast.tools.js'
import { TOOLS as AXL_TOOLS } from '../../services/agents/axl.agent.service.js'
import { TOOLS as PORTFOLIO_TOOLS } from '../../services/agents/portfolio.agent.service.js'

const w = (p_win, p_lose, call = null) => ({ p_win, p_lose, call })
const VIEW = {
    run: { as_of: '2026-11-27' },
    note: { market: 'Leans down.', industries: 'Banks win.', themes: 'None.', can_happen: ['If the Fed hikes: banks gain.'], as_of: '2026-11-27' },
    flags: [{ line: 'Banks: win 40% → 70%.' }],
    market: [{ code: 'M_SPY', symbol: 'SPY', near: { up: 0.2, down: 0.6 } }],
    industries: [{ code: '40101010', name: 'Diversified Banks', near: w(0.7, 0.1, 'win'), far: w(0.3, 0.3) }, { code: '60101010', name: 'Mortgage REITs', near: w(0.05, 0.95, 'lose'), far: null }],
    themes: [{ code: 'T_q', name: 'Quantum', near: w(0.4, 0.1), far: w(0.62, 0.1, 'win') }],
}
const IND = {
    run: { as_of: '2026-11-27' }, row: { name: 'Diversified Banks', level: 'sub_industry', near: w(0.7, 0.1, 'win'), far: w(0.3, 0.3) },
    paths: { near: [{ question: 'Does the Fed hike in January?', label: 'Hikes', helps: true, why: 'wider margins', resolve_by: '2027-01-31' }], far: [] },
    flags: [], companies: [{ symbol: 'JPM', call: { near: w(0.72, 0.1, 'win'), far: null } }, { symbol: 'BAC', call: null }],
}
const CO = { symbol: 'JPM', run: { as_of: '2026-11-27' }, lead: { near: { on: 'industry', name: 'Diversified Banks', call: 'win', p: 0.7 }, far: null },
    paths: { on: 'industry', name: 'Diversified Banks', near: IND.paths.near, far: [] } }

test('the tool is Axl\'s, Prometheus\'s and (since atlas-on-network.md §10 step 1) Atlas\'s; Pythia\'s tools are gone from all three', () => {
    for (const tools of [AXL_TOOLS, PORTFOLIO_TOOLS]) assert.ok(tools.some(t => t.name === 'get_forecast'))
    for (const tools of [AXL_TOOLS, PORTFOLIO_TOOLS]) {
        for (const gone of ['get_industry_views', 'get_industry_case', 'get_house_industries', 'list_themes', 'get_theme']) assert.ok(!tools.some(t => t.name === gone), gone)
    }
    assert.match(FORECAST_TOOL_SPEC.get_forecast, /forecast in TEST, untested/)
    assert.match(FORECAST_TOOL_SPEC.get_forecast, /never turn a call into advice/)
})

test('formatForecast: the note, the market as pushes, the calls near and far, what is moving', () => {
    const t = formatForecast(VIEW)
    assert.match(t, /^THE HOUSE'S FORECAST — as of 2026-11-27\. A forecast in test, untested; not advice\./)
    assert.match(t, /WHAT CAN HAPPEN — If the Fed hikes: banks gain\./)
    assert.match(t, /NOT a price forecast/)
    assert.match(t, /SPY up 20% \/ down 60%/)
    assert.match(t, /CALLED TO WIN, near \(0–6 months\): Diversified Banks 70%/)
    assert.match(t, /CALLED TO LOSE, near: Mortgage REITs 95%/)
    assert.match(t, /CALLED TO WIN, far \(6–24 months\): Quantum \(theme\) 62%/)
    assert.match(t, /MOVING THIS WEEK: Banks: win 40% → 70%\./)
    assert.equal(formatForecast({ run: null }), 'The house has no forecast yet.')
})

test('formatIndustry / formatCompany: the calls, what drives them as plain IFs, the companies; the list and its timing', () => {
    const i = formatIndustry(IND)
    assert.match(i, /NEAR \(0–6 months\): called to WIN \(70%\)\. FAR \(6–24 months\): no call \(win 30%, lose 30%\)\./)
    assert.match(i, /- If "Does the Fed hike in January" → Hikes: helps \(wider margins\) — decided by 2027-01-31/)
    assert.match(i, /ITS COMPANIES WITH A CALL OF THEIR OWN: JPM near called to WIN \(72%\)/)
    const c = formatCompany(CO, { book: 'swing', timing: { verdict: 'wait_odds', wait_for: 'the forecast to call it' } })
    assert.match(c, /NEAR \(0–6 months\): called to WIN \(70%\) — on its industry, Diversified Banks\. FAR \(6–24 months\): no call/)
    assert.match(c, /WHAT DRIVES IT \(its industry, Diversified Banks\)/)
    assert.match(c, /ON THE HOUSE'S SWING LIST — timing: wait for the forecast to call it\./)
    assert.match(formatCompany(CO), /Not on the house's Swing or Long term list\./)
    assert.deepEqual([timingWords({ verdict: 'now' }), timingWords({ verdict: 'against' }), timingWords(null)], ['now', 'against — the forecast calls it to lose', null])
})

test('the handler: summary by default, an industry by name, a company by ticker; unknowns said; never throws', async () => {
    // On the new network since 2026-12-13 (network/story.js networkReads).
    const net = async () => ({ networkReads: {
        summary: async () => 'THE HOUSE\'S FORECAST (the network of 2026-12-11)',
        rows: async () => [{ code: '40101010', name: 'Diversified Banks' }, { code: 'T_q', name: 'Quantum', theme: true }],
        entity: async (code) => (code === '40101010' ? 'Diversified Banks (industry)' : code === 'C_JPM' ? 'JPMorgan (company)' : null),
    } })
    const h = makeForecastHandlers({ net }).get_forecast
    assert.match(await h({}), /^THE HOUSE'S FORECAST/)
    assert.match(await h({ view: 'industry', name: 'banks' }), /^Diversified Banks \(industry\)/)
    assert.match(await h({ view: 'industry', name: 'airlines' }), /covers no sector, industry or theme matching "airlines"\. Its themes: Quantum/)
    assert.match(await h({ view: 'industry' }), /Pass `name`/)
    assert.match(await h({ view: 'company', symbol: 'jpm' }), /JPMorgan \(company\)/)
    assert.match(await h({ view: 'company', symbol: 'ZZZ' }), /says nothing on ZZZ yet/)
    assert.match(await h({ view: 'company' }), /Pass `symbol`/)
    const broken = makeForecastHandlers({ net: async () => { throw new Error('db') } }).get_forecast
    assert.match((await broken({})).message, /Could not read the house's forecast: db/)
})

test('formatCompany with no call: its odds all the same — the company\'s own, else its industry\'s (Roy, 2026-11-29)', async () => {
    const { formatCompany } = await import('../../services/tools/forecast.tools.js')
    const st = { symbol: 'QUBT', run: { as_of: '2026-11-28' }, lead: { near: null, far: null }, paths: { near: [], far: [] },
        odds: { near: { window: 'near', on: 'company', name: 'QUBT', call: null, p_win: 0, p_lose: 0.4 }, far: { window: 'far', on: 'industry', name: 'Systems Software', call: null, p_win: 0.43, p_lose: 0.33 } } }
    const t = formatCompany(st)
    assert.match(t, /NEAR \(0–6 months\): no call — win 0%, lose 40% \(on the company itself\)\. FAR \(6–24 months\): no call — win 43%, lose 33% \(on its industry, Systems Software\)\./)
    assert.match(formatCompany({ ...st, odds: null }), /NEAR \(0–6 months\): no call on it, its industry or a theme of it/)
})

test('houseForecastText: a name\'s forecast as text, with its place on the lists; nothing for no symbol; never throws', async () => {
    const { houseForecastText } = await import('../../services/tools/forecast.tools.js')
    const deps = { company: async (s) => ({ symbol: s, run: { as_of: '2026-11-28' }, lead: { near: { on: 'company', name: s, call: 'win', p: 0.72 }, far: null }, paths: { near: [], far: [] } }),
        lists: async () => ({ swing: [{ symbol: 'JPM', timing: { verdict: 'now' } }], long_term: [] }) }
    assert.match(await houseForecastText('jpm', deps), /^JPM — the house's forecast as of 2026-11-28[\s\S]*called to WIN \(72%\)[\s\S]*ON THE HOUSE'S SWING LIST — timing: now/)
    assert.equal(await houseForecastText('', deps), null)
    assert.equal(await houseForecastText('JPM', { ...deps, company: async () => { throw new Error('down') } }), null)
})

// Review 2026-12-08: asked about cyber security, Axl told the user the house had no view — the theme had no call, so the
// summary never named it, and "cybersecurity" found nothing by name.
test('the summary names every theme the house follows, with a call or not; industries are said to have a read', () => {
    const t = formatForecast({ ...VIEW, themes: [...VIEW.themes, { code: 'T_c', name: 'Cyber security', near: w(0.53, 0.33), far: w(0.51, 0.29) }] })
    assert.match(t, /THEMES THE HOUSE FOLLOWS[^\n]*Quantum \(near no call, far WIN\); Cyber security \(near no call, far no call\)/)
    assert.match(t, /INDUSTRIES: every GICS industry \(2\) has a read too/)
})

test('findGroup: case, spaces and punctuation ignored; a part either way; several → named; nothing → empty', () => {
    const rows = [{ code: 'T_c', name: 'Cyber security' }, { code: '45103010', name: 'Application Software' }, { code: '45103020', name: 'Systems Software' }, { code: '30202030', name: 'Packaged Foods & Meats' }]
    assert.equal(findGroup(rows, 'cybersecurity').hit.code, 'T_c')
    assert.equal(findGroup(rows, 'Cyber-Security').hit.code, 'T_c')
    assert.equal(findGroup(rows, 'cyber').hit.code, 'T_c')
    assert.equal(findGroup(rows, 'cyber security stocks').hit.code, 'T_c')
    assert.equal(findGroup(rows, 'packaged foods and meats').hit.code, '30202030')
    assert.equal(findGroup(rows, '45103020').hit.name, 'Systems Software')
    assert.deepEqual(findGroup(rows, 'software').many.map(r => r.code), ['45103010', '45103020'])
    assert.deepEqual(findGroup(rows, 'shipping'), {})
    assert.deepEqual(findGroup(rows, '  '), {})
})

test('get_forecast industry: several matches are named; one that cannot be read says so', async () => {
    const net = async () => ({ networkReads: { rows: async () => [{ code: 'a', name: 'Mortgage REITs' }, { code: 'b', name: 'Mortgage Banks' }, { code: 'T_q', name: 'Quantum', theme: true }], entity: async () => null } })
    const h = makeForecastHandlers({ net }).get_forecast
    assert.match(await h({ view: 'industry', name: 'mortgage' }), /Several match "mortgage": Mortgage REITs; Mortgage Banks/)
    assert.match(await h({ view: 'industry', name: 'quantum' }), /Could not read Quantum/)
})
