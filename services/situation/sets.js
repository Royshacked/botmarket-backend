// THE SETS (2026-12-09) — the ONE place a group of targets that are overlapping slices of one pool is declared, so the
// mapping moves all of a set or none of it (industries.targetSets / setGaps / setsWhole, the check in askInBatches; the
// main mapping and the company mapping both read it). Keyed by CODE, not carried on a target, so a target rebuilt from a
// stored row (userQuestion.targetsOf) keeps its set.
//
// Why: on dev the S&P was mapped growth and jobs, the Nasdaq-100 and the Russell 2000 rates and inflation (179 of 806
// mapped branches moved PART of the market), and the two read 79% up against 83% down.
//
// To add a group (oil benchmarks, Treasury maturities, a company's share classes — e.g. C_GOOG / C_GOOGL): add its codes
// under one set name below. Nothing else changes.
import { MARKET } from './market.js'
import { MARKET_LEVEL } from './entities.js'

/** code → its set. */
export const SET_OF = new Map([
    ...MARKET.map(m => [m.code, MARKET_LEVEL]),
])
