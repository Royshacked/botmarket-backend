// THE NETWORK'S MODEL (Roy, 2026-11-26: Sonnet on prod as well — but nothing on prod yet). Two settings, read from
// process.env at each call (like scorecard.js):
//   SITUATION_MODEL       the network's model on any database: claude-sonnet-5-5 once Roy sets it on Render. Repeated runs
//                         stay as they are (odds 3, mapping 2): the vote is part of the method. Unset → each call's own (Opus).
//   SITUATION_TEST_MODEL  dev only (DB_NAME axl_dev): every call on that model AND the repeated runs once each, for trying
//                         the build cheaply. Never honoured on another database. It wins over SITUATION_MODEL on dev.
// Measured 2026-11-26 on the dry build's reads: Sonnet 5.5 $8.45 against Opus' ~$29, close in structure.

/** The database the test switch is allowed on. */
export const TEST_DB = 'axl_dev'

/** The test model in force, or null: set, and on the dev database. */
export function testModel() {
    const m = String(process.env.SITUATION_TEST_MODEL ?? '').trim()
    return m && process.env.DB_NAME === TEST_DB ? m : null
}

/** The network's model setting, or null (each call's own model). */
export function networkModel() {
    return String(process.env.SITUATION_MODEL ?? '').trim() || null
}

/** The model a call uses: the test model (dev), else the network's setting, else its own. */
export const modelFor = (own) => testModel() ?? networkModel() ?? own

/** How many independent runs a repeated call makes: one under the test model only. */
export const runsFor = (own) => (testModel() ? 1 : own)

/** How many of those runs must answer: two of three normally, the one under the test model. */
export const neededOf = (runs) => Math.min(2, runs)
