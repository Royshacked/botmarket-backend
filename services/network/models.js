// THE MODEL TABLE (docs/design/network-architecture.md §8; step 2, 2026-12-11) — the ONE place that says which model each
// step runs on, how hard it thinks and how many independent runs are agreed. To change a step's model: its line here.
// A module never names a model: it spreads `callOf('odds')` into its call and asks `runsFor('odds')`.
//
// LUNA FOR ALL since 2026-12-11 (Roy: "until after we will deal with costs, our model is Luna. For all"), web searches too;
// each step's own model is picked by test at the end (§8).
//
// Two settings move the whole table at once, read from process.env at each call (like scorecard.js):
//   SITUATION_MODEL       the network's model on any database. The repeated runs stay as they are: the vote is part of
//                         the method. Unset → each step's own.
//   SITUATION_TEST_MODEL  dev only (DB_NAME axl_dev): every step on that model AND the repeated runs once each, for trying
//                         the build cheaply. Never honoured on another database. It wins over SITUATION_MODEL on dev.

const LUNA = 'gpt-6-luna'

/**
 * step → `{ model, effort?, runs?, follows? }`. `effort`: none → the provider's own. `runs`: independent answers
 * agreed into one (one when absent). `follows`: which of the two settings move it — both when absent, 'test' the test model only, 'none' neither.
 */
export const STEPS = Object.freeze({
    // Find the news.
    find_news:        { model: LUNA },
    propose_theme:    { model: LUNA },
    find_themes:      { model: LUNA },
    find_possibilities: { model: LUNA },
    // The daily look.
    daily_look:       { model: LUNA, effort: 'low' },
    company_look:     { model: LUNA, effort: 'low' },
    company_moves:    { model: LUNA },
    // The states.
    state:            { model: LUNA, effort: 'high' },
    sector_state:     { model: LUNA, effort: 'medium' },
    group_state:      { model: LUNA, effort: 'medium' },
    // Ask. `ask`: the network's one asking step (network/ask.js); the others are the old network's.
    ask:              { model: LUNA, effort: 'high' },
    ask_stories:      { model: LUNA, effort: 'high' },
    ask_follow_ups:   { model: LUNA, effort: 'high' },
    ask_gaps:         { model: LUNA, effort: 'medium' },
    ask_contract:     { model: LUNA, effort: 'medium' },
    ask_company:      { model: LUNA, effort: 'medium' },
    ask_own:          { model: LUNA, effort: 'high' },
    review_outcomes:  { model: LUNA, effort: 'high' },
    frame_question:   { model: LUNA, effort: 'medium', follows: 'test' },
    same_question:    { model: LUNA, effort: 'low', follows: 'test' },
    // Where each question stands: today's level, the answer that means as today, its topic (frame.js).
    where_it_stands:  { model: LUNA, effort: 'high', runs: 2 },
    // The odds: the median of three answers.
    odds:             { model: LUNA, effort: 'high', runs: 3 },
    // The influences: on the rows below (two answers, an effect kept only when both name it: Roy, 2026-11-23; the
    // agreement reads two, a third would be paid for and ignored), and between the questions.
    influences:       { model: LUNA, effort: 'high', runs: 2 },
    // `influence`: the network's one influence step (network/influence.js): three maps, each verdict the middle of the three,
    // a map that did not name it counting as nothing (2026-12-12: two that must both name it made borderline ones flip).
    influence:        { model: LUNA, effort: 'high', runs: 3 },
    links:            { model: LUNA, effort: 'medium' },
    // Did it happen? The week's news against the questions, then each resolution checked again.
    read_news:        { model: LUNA, effort: 'high' },
    check_resolved:   { model: LUNA, effort: 'medium' },
    // `answer`: the network's one "did it happen" step (network/answered.js); checked twice there, by two calls.
    answer:           { model: LUNA, effort: 'high' },
    read_company:     { model: LUNA, effort: 'medium' },
    // Stories, flags and notes.
    story:            { model: LUNA, effort: 'low' },
    // The memory (§9c): what happened to an entity in two years, each event as it was known then.
    history:          { model: LUNA, effort: 'high' },
    // A photo's search phrase (media/photos.js, 2026-12-14): a few words, no judgement.
    photo_query:      { model: LUNA, effort: 'low' },
    scenario:         { model: LUNA, effort: 'low' },
    building:         { model: LUNA, effort: 'medium' },
    risk_flags:       { model: LUNA, effort: 'low' },
    forecast_note:    { model: LUNA, effort: 'medium', follows: 'test' },
    analysis_summary: { model: LUNA, effort: 'low' },
    // The control: the same week asked of a model without the network (situation/control.js; network/control.js).
    control:          { model: LUNA, effort: 'high' },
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
    const { model, follows } = stepOf(step)
    if (follows === 'none') return model
    return testModel() ?? (follows === 'test' ? null : networkModel()) ?? model
}

/** What a step puts in its call → `{ model, effort }` (no `effort` when the table has none). */
export function callOf(step) {
    const { effort } = stepOf(step)
    return { model: modelFor(step), ...(effort ? { effort } : {}) }
}

/** How many independent runs a step makes: one under the test model, unless `NETWORK_FULL_RUNS` keeps them (a stability test). */
export function runsFor(step) {
    const { runs = 1 } = stepOf(step)
    return testModel() && !process.env.NETWORK_FULL_RUNS ? 1 : runs
}

/** How many of those runs must answer: two of three normally, the one under the test model. */
export const neededOf = (runs) => Math.min(2, runs)

/** The network's steps as they run now → `{ step: { model, effort?, runs } }`: what each run saves (store.saveRun). */
export const modelsNow = () => Object.fromEntries(Object.keys(STEPS).filter(s => STEPS[s].follows !== 'none')
    .map(s => [s, { ...callOf(s), runs: runsFor(s) }]))

/**
 * THE MAPPING'S BATCH (2026-12-09): how many branches one mapping call is given. Luna, given the whole sector layer (719
 * branches) in one call, answered 229 and skipped the rest (spread through the list, not cut off); on 170 it answered
 * all. A crutch for a cheap model: ON under the test model and on Luna (MAP_BATCH_CHEAP), OFF otherwise (Sonnet / Opus map the long
 * list whole, and every batch repeats the long target list). `SITUATION_MAP_BATCH` overrides: a number, or `off`.
 */
export const MAP_BATCH_CHEAP = 100
export function mapBatch() {
    const v = String(process.env.SITUATION_MAP_BATCH ?? '').trim().toLowerCase()
    if (v === 'off' || v === '0') return Infinity
    const n = Number(v)
    if (v && Number.isFinite(n) && n > 0) return Math.floor(n)
    return testModel() || modelFor('influences') === LUNA ? MAP_BATCH_CHEAP : Infinity
}
