import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { TOOLS } from '../../services/agents/portfolio.agent.service.js'

// Atlas builds on INDUSTRIES (docs/design/atlas-industry-sleeves.md, Roy 2026-10-19): a sleeve is one GICS
// sub-industry, the read is the house's industries for the mandate's book, and sector rotation is out — it is noise
// for a book, and industry-level momentum was tested and failed as an edge (2026-10-10). These pin the prompt and the
// tool list to that, so a later edit cannot quietly put the sector buckets back.

const __dirname = dirname(fileURLToPath(import.meta.url))
const PROMPT = fs.readFileSync(join(__dirname, '../../prompts/portfolio_system_prompt.md'), 'utf8').replace(/\r\n/g, '\n')
const section = (from, to) => PROMPT.slice(PROMPT.indexOf(from), PROMPT.indexOf(to))
const PHASE2 = section('## PHASE 2', '## PHASE 3')
const PHASE3 = section('## PHASE 3', '## PHASE 4')
const PHASE4 = section('## PHASE 4', '## PHASE 5')
const tool = (name) => TOOLS.find(t => t.name === name)

// Pythia ASLEEP (forecast-view.md §5; Roy, 2026-11-28 — Atlas's Pythia reads switched off, Atlas rebuilt separately): no
// house list of industries, no verdicts; the sleeves are Atlas's own call with a reason, and only the cap stays.
test('the frame: no Pythia — now (macro), expected (the house\'s forecast, the book view), the long-run returns, the split given', () => {
    assert.doesNotMatch(PROMPT, /get_house_industries|get_industry_views|industry strategist|Pythia/)
    assert.match(PHASE2, /`get_macro_snapshot`/)
    assert.match(PHASE2, /`get_forecast`, view `"book"`, on the split's window/)
    assert.match(PHASE2, /`get_long_run_returns` \(the CORE's input\)/)
    assert.match(PHASE2, /THE BOOK'S SPLIT[\s\S]*never set your own/)
    assert.match(PHASE2, /the EXPECTED leads the tilt — and the disagreement is said/)
    assert.match(PHASE2, /\*\*A CRISIS \(or upside\) FLAG: STATE it, RECOMMEND one action with its cost, the USER CONFIRMS\.\*\*/)
    assert.match(PHASE2, /forecast in TEST/)
})

test('no momentum reads: rotation is ignored, no sector-ETF trend charts', () => {
    assert.match(PHASE2, /sector rotation: \*\*ignore it\*\*/)
    assert.match(PHASE2, /No sector rotation, no sector-ETF trend charts, no seasonality/)
    assert.doesNotMatch(PHASE2, /NOW — what is moving|TREND — where a sector has been going/)
    assert.match(tool('get_macro_snapshot').description, /IGNORE that part/)
})

test('a sleeve is the level the network calls — an industry with its code or a theme; sectors are a check, not the plan', () => {
    assert.match(PHASE3, /\*\*A sleeve is the level the network calls\*\* — mostly a GICS industry \(carry its code/)
    assert.match(PHASE3, /a live THEME \(its code, "T_…"\)/)
    assert.match(PHASE3, /\*\*Sectors are a CHECK, not the plan\.\*\*/)
    assert.doesNotMatch(PHASE3, /Work in sector buckets/)
})

test('the sleeves: core filtered, tactical by the call, lose → underweight; stories and the caps; no AVOID or HYPE verdicts', () => {
    assert.match(PHASE3, /no new money into an industry called to LOSE on BOTH windows — a filter, not a sale/)
    assert.match(PHASE3, /the industries and themes the forecast calls to WIN on the split's window, the\s+strongest call first/)
    assert.match(PHASE3, /\*\*Called to LOSE → underweight against the benchmark\*\* — long only, never a short/)
    assert.match(PHASE3, /\*\*Diversify by STORY, not only by sector\.\*\*[\s\S]*about a THIRD of\s+the tactical part[\s\S]*never force it/)
    assert.match(PHASE3, /no GICS sub-industry above a THIRD of the\s+book/)
    assert.match(PHASE3, /\*\*a theme counts through its members' industries\*\*/)
    assert.doesNotMatch(PHASE3, /HYPE|rates FOR/)
})

test('the preferences: placed with the view once, core or tactical, a missing theme offered to the forecast, an avoid never rebuilt', () => {
    assert.match(PHASE3, /\*\*Place each with the house's view, said ONCE\*\*/)
    assert.match(PHASE3, /a long-run conviction → the core; a timing bet → the tactical part/)
    assert.match(PHASE3, /on their yes, `ask_forecast` with the theme/)
    assert.match(PHASE3, /never rebuild the exposure through a proxy/)
    assert.ok(tool('ask_forecast'), 'Atlas has ask_forecast (P3)')
    assert.match(tool('ask_forecast').description, /ASK THE USER FIRST/)
})

test('names: from coverage by `industry`, gated by the school and the forecast; too few → sourced (industry_code or symbols)', () => {
    assert.match(PHASE4, /THE HARD RULE: every house PICK you place came out of `get_coverage`/)
    // Roy, 2026-12-08: a company only when rated BUY now; mega caps not rated SELL diversify (bookPicks.service checks it).
    assert.match(PHASE4, /A COMPANY ONLY WHEN THE HOUSE RATES IT BUY NOW/)
    assert.match(PHASE4, /MEGA CAP company \(\$200B\+ in market value\) the house does not rate SELL/)
    assert.match(PHASE4, /its `industry` \(the code\) and the mandate's `school`/)
    assert.match(PHASE4, /GROUPED BY GICS SUB-INDUSTRY/)
    assert.match(PHASE4, /\*\*A name the forecast\s+calls to LOSE is skipped even when its industry wins\.\*\*/)
    assert.match(PHASE4, /an industry by its `industry_code`;\s+a THEME by its members as `symbols`/)
    assert.match(PHASE4, /`<screen_request>` with `"symbols": \["XYZ"\]`/)
    assert.match(PROMPT, /\{ "industry_code": "45301020", "lens": "quality-value"/)
    assert.match(PROMPT, /\{ "symbols": \["CCJ", "OKLO", "SMR"\]/)
    assert.ok(tool('get_coverage').input_schema.properties.industry, 'get_coverage takes an industry')
})

test('weights: in order, conviction MEASURED, the 2% floor, two stresses', () => {
    const PHASE5 = section('## PHASE 5', '## LIVE BOOK CONTEXT')
    assert.match(PHASE5, /\*\*In order: asset classes → parts → sleeves → names\.\*\*/)
    assert.match(PHASE5, /\*\*Conviction is MEASURED, never your guess\*\*/)
    assert.match(PHASE5, /\*\*Minimum position about 2% of the book\*\*/)
    assert.match(PHASE5, /\*\*The bear case, against TWO stresses\*\*/)
    assert.match(PROMPT, /`conviction\.score` \(0–1, never shown\)[^\n]*MEASURED, never your guess/)
})

test('Atlas has no Pythia tool (2026-11-28)', () => {
    assert.equal(tool('get_house_industries'), undefined)
    assert.equal(tool('get_industry_views'), undefined)
})
