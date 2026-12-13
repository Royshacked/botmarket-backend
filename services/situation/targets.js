// WHAT A RUN IS MAPPED ONTO AND SCORED FOR — the industry baskets, then the live themes, the sectors as wholes and the
// indices. One builder for the build, the update, a theme added now and the repair scripts: a new kind of target is
// added HERE, once (network-architecture.md §7), and its entry in entities.js says what it is.

import { withMarket, withSectors } from './market.js'
import { withThemes } from '../house/themes.js'
import { THEME_LEVEL, isBasket } from './entities.js'

/**
 * Every target → rows `{ basket, level, code, name, sens, reactions, … }`. `industries` may be a run's stored rows: its
 * other kinds are made fresh. `themes` the live ones; `sens` the sector ETFs' sensitivities (exposure.buildExposures'
 * `sector_sens`). Pure.
 */
export function allTargets(industries = [], { themes = [], sens = {} } = {}) {
    return withMarket(withSectors(withThemes((industries ?? []).filter(isBasket), themes), sens))
}

/** A run's stored rows as targets, when the fresh evidence could not be read. Pure. */
export const storedTargets = (rows) => (rows ?? []).map(r => ({ code: r.code, name: r.name, level: r.level, ...(r.level === THEME_LEVEL ? { theme: r.theme } : {}) }))
