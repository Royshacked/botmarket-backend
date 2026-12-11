// THE REGISTRY OF KINDS (docs/design/network-architecture.md §7; step 1, 2026-12-11) — the ONE place that says what the
// network's entities are: macro, the sectors, the GICS baskets, the themes, the companies, the indices. Everything else
// asks it ("is this an output?", "whose effects stand for this one?") and never reads a code's first letters itself.
//
// TO ADD A KIND (a currency, a commodity): one entry in KINDS, its rows among the targets (targets.js), and its price line
// (moves.MEASURED) when it has a price. A step that
// has to ask "is this a currency?" is the design breaking.
//
// An entry:
//   layer     1 macro and the sectors · 2 industries and themes · 3 companies · null an output only
//   sends     false: it receives influences and sends none (the indices are an output, never an input)
//   basket    true: a GICS industry basket (graded against the average industry; mapped by every build)
//   code      what its codes look like
//   word      what a reader is told it is
//   suffix    what its row's name ends with ("Energy (sector)"), or none
//   chain     (code, chains) → the codes whose effects stand for its own move, most specific first; null: its own only
//   field     the company field holding its code in `gics_companies`, when companies belong to it by GICS
//   movesWith (entity) → the codes its price is measured against (moves.js, which says what an entity holds); none: not measured
//   line      (target, sens) → its evidence line for the mapping; none: the industry's own (exposure.exposureLine)

/** A sector's code as a row (`S_45`) and as a question's layer (`45`) → the row's. */
export const sectorCode = (code) => `S_${String(code).replace(/^S_/, '').slice(0, 2)}`

export const MACRO_KIND = 'macro', MARKET_LEVEL = 'market', SECTOR_LEVEL = 'sector', THEME_LEVEL = 'theme', COMPANY_LEVEL = 'company'

/** The index every sector and company is measured against. */
const BROAD_MARKET = 'M_SPY'

export const KINDS = Object.freeze({
    [MACRO_KIND]: { layer: 1, sends: true, code: /^macro$/, word: 'macro', chain: (c) => [c] },
    [MARKET_LEVEL]: { layer: null, sends: false, code: /^M_[A-Z]+$/, word: 'market', chain: () => null,
        line: (t) => `${t.code} ${t.name}: the MARKET, an index as a whole — ${t.market?.what ?? ''}` },
    // Only what moves the sector broadly, not one of its industries.
    [SECTOR_LEVEL]: { layer: 1, sends: true, code: /^(?:S_)?\d{2}$/, word: 'sector', suffix: ' (sector)', field: 'sector_code', chain: (c) => [sectorCode(c)],
        movesWith: () => [BROAD_MARKET],
        line: (t, sens) => `${t.code} ${t.name}: a whole SECTOR, as its ETF ${t.sector?.symbol ?? ''} — ${t.sector?.what ?? ''} ${sens}.` },
    industry_group: { layer: 2, sends: true, basket: true, code: /^\d{4}$/, word: 'industry', field: 'group_code', chain: (c) => [c, sectorCode(c)], movesWith: (e) => [sectorCode(e.code)] },
    industry: { layer: 2, sends: true, basket: true, code: /^\d{6}$/, word: 'industry', field: 'industry_code', chain: (c) => [c, c.slice(0, 4), sectorCode(c)], movesWith: (e) => [sectorCode(e.code)] },
    sub_industry: { layer: 2, sends: true, basket: true, code: /^\d{8}$/, word: 'industry', field: 'sub_code', chain: (c) => [c, c.slice(0, 6), c.slice(0, 4), sectorCode(c)], movesWith: (e) => [sectorCode(e.code)] },
    // No price history of its own yet: what it is and who is in it is its evidence.
    [THEME_LEVEL]: { layer: 2, sends: true, code: /^T_[a-z0-9_]+$/, word: 'theme', suffix: ' (theme)', chain: (c) => [c], movesWith: (e) => e.sectors,
        line: (t) => `${t.code} ${t.name}: a THEME, a group of listed companies across industries — ${t.theme?.description ?? ''} Members: ${(t.theme?.members ?? []).join(', ')}.` },
    // Its GICS codes and its themes come with `chains` (networkView.companyChains); without one, its own effects alone.
    [COMPANY_LEVEL]: { layer: 3, sends: true, code: /^C_[A-Z0-9.-]+$/, word: 'company', chain: (c, chains) => chains?.get(c) ?? [],
        // The S&P 500 is a FACT about it (how hard a broad fall hits), never an influence: an index is an output (isOutput).
        movesWith: (e) => [e.basket, ...e.themes, BROAD_MARKET] },
})

/** The GICS levels a company belongs to, nearest first → `[level, field]` (the engine's gics/nodes.py FIELD). */
export const GICS_LEVELS = Object.freeze(Object.entries(KINDS).filter(([, k]) => k.field).map(([level, k]) => [level, k.field]).reverse())

/** A code's kind, or null when no kind has such codes. Pure. */
export const kindOfCode = (code) => Object.keys(KINDS).find(k => KINDS[k].code.test(String(code ?? ''))) ?? null

/** A row's or a target's kind: its code says it; a code no kind has, the level it carries, else a basket. Pure. */
export const kindOf = (row) => kindOfCode(row?.code) ?? (KINDS[row?.level] ? row.level : 'sub_industry')

/** Is it an industry basket (not an index, a sector as a whole, a theme or a company)? Pure. */
export const isBasket = (row) => KINDS[kindOf(row)].basket === true
/** Is it a GROUP, an industry or a theme: the layer whose states and questions groupWeek.js writes? Pure. */
export const isGroup = (row) => KINDS[kindOf(row)].layer === 2
/** Is it an output only (the indices)? Pure. */
export const isOutput = (row) => !KINDS[kindOf(row)].sends

/** What a reader is told a row is: theme | sector | industry | company | market. Pure. */
export const wordOf = (row) => KINDS[kindOf(row)].word

/** A row's name without its kind's suffix ("Energy (sector)" → "Energy"). Pure. */
export function plainName(row) {
    const name = String(row?.name ?? row?.code), { suffix } = KINDS[kindOf(row)]
    return suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name
}

/**
 * A contract's chain, most specific first → [codes]: a GICS code's own levels up to its sector (`S_xx`), a sector or a
 * theme itself; a company the `chains` entry (its GICS codes, then its themes), or [] without one; an index null (it is
 * already its own move). Pure.
 */
export function chainOf(code, chains = null) {
    const c = String(code), kind = kindOfCode(c)
    return kind ? KINDS[kind].chain(c, chains) : [c]
}

/** A company's code from its symbol, and back. Pure. */
export const companyCode = (symbol) => `C_${String(symbol).toUpperCase()}`
export const symbolOf = (code) => String(code ?? '').replace(/^C_/i, '')
/** The GICS code behind a basket's or a sector's row (`S_45` → `45`): what `gics_companies` holds. Pure. */
export const gicsOf = (code) => String(code).replace(/^S_/, '')

/** The entity a question's LAYER names (`macro`, or a sector's two digits) → its code. Pure. */
export const entityOfLayer = (layer) => (kindOfCode(layer) === SECTOR_LEVEL ? sectorCode(layer) : MACRO_KIND)
