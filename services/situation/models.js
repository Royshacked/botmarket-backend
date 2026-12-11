// THE MODEL TABLE (docs/design/network-architecture.md §8; step 2, 2026-12-11) — the ONE place that says which model each
// step runs on, how hard it thinks and how many independent runs are agreed. To change a step's model: its line here.
// A module never names a model: it spreads `callOf('odds')` into its call and asks `runsFor('odds')`.
//
// Two settings move the whole table at once, read from process.env at each call (like scorecard.js):
//   SITUATION_MODEL       the network's model on any database: claude-sonnet-5-5 once Roy sets it on Render. The repeated
//                         runs stay as they are: the vote is part of the method. Unset → each step's own.
//   SITUATION_TEST_MODEL  dev only (DB_NAME axl_dev): every step on that model AND the repeated runs once each, for trying
//                         the build cheaply. Never honoured on another database. It wins over SITUATION_MODEL on dev.
import { searchModel } from '../llmStructured.js'

const OPUS = 'claude-opus-5-5', SONNET = 'claude-sonnet-5-5', LUNA = 'gpt-6-luna'

/**
 * step → `{ model, effort?, runs?, web?, follows? }`. `effort`: none → the provider's own. `runs`: independent answers
 * agreed into one (one when absent). `web`: a web search (searchModel: it stays on a model that can search). `follows`:
 * which of the two settings move it — both when absent, 'test' the test model only, 'none' neither.
 */
export const STEPS = Object.freeze({
    // Find the news.
    find_news:        { model: OPUS, web: true },
    propose_theme:    { model: OPUS, web: true },
    find_themes:      { model: OPUS, web: true },
    // The daily look.
    daily_look:       { model: SONNET, effort: 'low' },
    company_look:     { model: SONNET, effort: 'low' },
    company_moves:    { model: SONNET, web: true },
    // The states.
    state:            { model: OPUS, effort: 'high' },
    sector_state:     { model: OPUS, effort: 'medium' },
    // Ask.
    ask_stories:      { model: OPUS, effort: 'high' },
    ask_follow_ups:   { model: OPUS, effort: 'high' },
    ask_gaps:         { model: OPUS, effort: 'medium' },
    ask_contract:     { model: OPUS, effort: 'medium' },
    ask_company:      { model: SONNET, effort: 'medium' },
    review_outcomes:  { model: OPUS, effort: 'high' },
    frame_question:   { model: SONNET, effort: 'medium', follows: 'test' },
    same_question:    { model: SONNET, effort: 'low', follows: 'test' },
    // The odds: the median of three answers.
    odds:             { model: OPUS, effort: 'high', runs: 3 },
    // The influences: on the rows below (two answers, an effect kept only when both name it: Roy, 2026-11-23; the
    // agreement reads two, a third would be paid for and ignored), and between the questions.
    influences:       { model: OPUS, effort: 'high', runs: 2 },
    links:            { model: OPUS, effort: 'medium' },
    // Did it happen? The week's news against the questions, then each resolution checked again.
    read_news:        { model: OPUS, effort: 'high' },
    check_resolved:   { model: OPUS, effort: 'medium' },
    read_company:     { model: SONNET, effort: 'medium' },
    // Stories, flags and notes. The week's note keeps Opus when SITUATION_MODEL moves the rest (Roy, 2026-11-29: "amazing").
    story:            { model: SONNET, effort: 'low' },
    scenario:         { model: SONNET, effort: 'low' },
    building:         { model: SONNET, effort: 'medium' },
    risk_flags:       { model: SONNET, effort: 'low' },
    forecast_note:    { model: OPUS, effort: 'medium', follows: 'test' },
    analysis_summary: { model: SONNET, effort: 'low' },
    // The control: the same week asked of a model without the network.
    control:          { model: OPUS, effort: 'high' },
    // The layers below the network, each run saving its own model.
    trade:            { model: LUNA, follows: 'none' },
    setup:            { model: LUNA, follows: 'none' },
    heating:          { model: LUNA, follows: 'none' },
    today:            { model: LUNA, follows: 'none' },
})

/** The database the test switch is allowed on. */
export const TEST_DB = 'axl_dev'

/** The test model in force, or null: set, and on the dev database. */
export function testModel() {
    const m = String(process.env.SITUATION_TEST_MODEL ?? '').trim()
    return m && process.env.DB_NAME === TEST_DB ? m : null
}

/** The network's model setting, or null (each step's own model). */
const networkModel = () => String(process.env.SITUATION_MODEL ?? '').trim() || null

/** A step's line; a step the table does not have is a bug, said at once. */
function stepOf(step) {
    const s = Object.hasOwn(STEPS, step) ? STEPS[step] : null
    if (!s) throw new Error(`models: no step "${step}"`)
    return s
}

/** The model a step runs on now: the test model (dev), else the network's setting, else its own — as far as it follows them. */
export function modelFor(step) {
    const { model, web, follows } = stepOf(step)
    const set = follows === 'none' ? null : testModel() ?? (follows === 'test' ? null : networkModel())
    return web ? searchModel(set ?? model) : set ?? model
}

/** What a step puts in its call → `{ model, effort }` (no `effort` when the table has none). */
export function callOf(step) {
    const { effort } = stepOf(step)
    return { model: modelFor(step), ...(effort ? { effort } : {}) }
}

/** How many independent runs a step makes: one under the test model. */
export function runsFor(step) {
    const { runs = 1 } = stepOf(step)
    return testModel() ? 1 : runs
}

/** How many of those runs must answer: two of three normally, the one under the test model. */
export const neededOf = (runs) => Math.min(2, runs)

/** The network's steps as they run now → `{ step: { model, effort?, runs } }`: what each run saves (store.saveRun). */
export const modelsNow = () => Object.fromEntries(Object.keys(STEPS).filter(s => STEPS[s].follows !== 'none')
    .map(s => [s, { ...callOf(s), runs: runsFor(s) }]))

/**
 * THE MAPPING'S BATCH (2026-12-09): how many branches one mapping call is given. Luna, given the whole sector layer (719
 * branches) in one call, answered 229 and skipped the rest (spread through the list, not cut off); on 170 it answered
 * all. A crutch for a cheap model: ON under the test model (MAP_BATCH_TEST), OFF otherwise (Sonnet / Opus map the long
 * list whole, and every batch repeats the long target list). `SITUATION_MAP_BATCH` overrides: a number, or `off`.
 */
export const MAP_BATCH_TEST = 100
export function mapBatch() {
    const v = String(process.env.SITUATION_MAP_BATCH ?? '').trim().toLowerCase()
    if (v === 'off' || v === '0') return Infinity
    const n = Number(v)
    if (v && Number.isFinite(n) && n > 0) return Math.floor(n)
    return testModel() ? MAP_BATCH_TEST : Infinity
}
