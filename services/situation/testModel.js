// THE TEST MODEL (Roy, 2026-11-26): on dev, `SITUATION_TEST_MODEL` (e.g. claude-sonnet-5-5) runs EVERY call of the
// situation network on that model, and the repeated runs (odds 3, mapping 2) once each. It is for trying the build
// cheaply; it is never honoured on the production database, where the house models stay.
// Measured 2026-11-26 on the dry build's reads: Sonnet 5.5 $8.45 against Opus' ~$29, close in structure.
//
// Read from process.env at each call (like scorecard.js), so a test or a script can set it and clear it.

/** The database the switch is allowed on. */
export const TEST_DB = 'axl_dev'

/** The test model in force, or null: set, and on the dev database. */
export function testModel() {
    const m = String(process.env.SITUATION_TEST_MODEL ?? '').trim()
    return m && process.env.DB_NAME === TEST_DB ? m : null
}

/** The model a call uses: the test model when one is in force, else its own. */
export const modelFor = (own) => testModel() ?? own

/** How many independent runs a repeated call makes: one under the test model. */
export const runsFor = (own) => (testModel() ? 1 : own)

/** How many of those runs must answer: two of three normally, the one under the test model. */
export const neededOf = (runs) => Math.min(2, runs)
