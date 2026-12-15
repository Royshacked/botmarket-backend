// THE KINDS (docs/design/network-architecture.md §2): the ONE list of what the network's entities are. Every step asks a kind's
// entry and never a code's letters; a step that has to ask "is this the economy?" is the design breaking.
//
// TO ADD A KIND (a currency, a commodity, one conflict of the world): one entry here, its sources and its about. Nothing else.
//
// An entry:
//   layer      1 the economy, the world and the sectors · 2 industries and themes · 3 companies · null an output only
//   word       what a reader is told it is
//   sends      false: it receives influences and sends none (the indices are an output, never an input)
//   calls      false: it has no value of its own, so no call (the economy, the world)
//   code       what its codes look like
//   find       (facts) → its entities now: `[{ code, name, about, facts }]`; null: the ones recorded are kept (they change by hand)
//   parents    (entity, byCode) → the codes above it; what is UNDER an entity is the other way round (entities.js)
//   sources    (entity) → `{ news, series, price }`: its news topics, its measured series' ids, how its value is priced:
//              `{ symbol }` its own price, `{ group: true }` the equal-weight move of its members, null none
//   members    (entity, { companies, byCode }) → the symbols of the companies in it, for a kind priced as a group
//   hasState    whether it has a NOW (§4): every kind but the index, all from one prompt (prompts/network_state.md)
//   sizedByMove its sizes read in percent of its own usual move (services/sizes.js, §9b): the kinds with a price line the
//               house measures (companies, the indices — Roy, 2026-12-15); the rest read sizes as words. A kind switches here.

/** The economy's measured series (§5): FRED ids; how each is read is series.js's. */
export const ECONOMY_SERIES = Object.freeze(['GDPC1', 'UNRATE', 'PAYEMS', 'CPIAUCSL', 'PCEPILFE', 'DFEDTARU', 'DGS10', 'DGS2', 'DTWEXBGS', 'DCOILBRENTEU',
    'ICSA', 'MORTGAGE30US', 'MICH', 'UMCSENT', 'RSAFS', 'RSFSDP', 'PCEC96', 'CES0500000003', 'NEWORDER', 'USPBS', 'HOUST', 'EXHOSLUSM495S', 'TOTALSA',
    'DRCCLACBS', 'DHHNGSP', 'PCOPPUSDM'])

/** The GICS sectors: code, name, their fund, what moves them, the words their news is read by. */
export const SECTORS = Object.freeze([
    { gics: '10', name: 'Energy', symbol: 'XLE', terms: ['crude oil', 'natural gas'], about: 'oil and gas producers, refiners, pipelines and services: crude and gas prices, OPEC+, drilling budgets.' },
    { gics: '15', name: 'Materials', symbol: 'XLB', terms: ['steel', 'chemical'], about: 'chemicals, metals and mining, construction materials, packaging: global industrial demand, China, the dollar, input costs.' },
    { gics: '20', name: 'Industrials', symbol: 'XLI', terms: ['aircraft', 'infrastructure'], about: 'aerospace and defense, machinery, transport, building products, services: capex, defense budgets, freight, the cycle.' },
    { gics: '25', name: 'Consumer Discretionary', symbol: 'XLY', terms: ['motor vehicle', 'consumer product'], about: 'retail, autos, homebuilders, hotels and leisure; heavy in Amazon and Tesla: consumer spending, jobs, rates, tariffs.' },
    { gics: '30', name: 'Consumer Staples', symbol: 'XLP', terms: ['food', 'tobacco'], about: 'food, beverages, household goods, tobacco, grocers: defensive, input costs and pricing power, GLP-1 demand.' },
    { gics: '35', name: 'Health Care', symbol: 'XLV', terms: ['drug pricing', 'Medicare'], about: 'pharma, biotech, devices, insurers, providers: drug pricing, Medicare and Medicaid policy, approvals.' },
    { gics: '40', name: 'Financials', symbol: 'XLF', terms: ['capital requirements', 'deposit insurance'], about: 'banks, insurers, asset managers, exchanges, payments: the yield curve, credit losses, capital rules, deal flow.' },
    { gics: '45', name: 'Information Technology', symbol: 'XLK', terms: ['semiconductor', 'artificial intelligence'], about: 'semiconductors, software, hardware; heavy in a few mega-caps: AI spending, chip export rules, rates.' },
    { gics: '50', name: 'Communication Services', symbol: 'XLC', terms: ['spectrum', 'broadband'], about: 'Alphabet and Meta, telecoms, media and games: advertising, AI spending, regulation and antitrust.' },
    { gics: '55', name: 'Utilities', symbol: 'XLU', terms: ['electric transmission', 'nuclear'], about: 'electric, gas and water utilities, power producers: rates, power demand from data centres, regulation.' },
    { gics: '60', name: 'Real Estate', symbol: 'XLRE', terms: ['housing', 'mortgage'], about: 'REITs and real-estate services: long rates, occupancy and rents, credit for property.' },
])

/** The indices: an output, scored and never sending. */
// `members`: how its member list is APPROXIMATED from our own data (Roy, 2026-12-14: "approximate from our own data and note
// for the future — when we make money we will have the full FMP plan"; the member lists and fund holdings are not on our
// plan) — the US common stocks of FMP's screener by market cap (`top`: the largest n, on `exchange` if named, without
// `without` sectors; `rank`: from…to), or a fixed list weighted by price (the Dow). Read by indexEarnings.js.
export const INDICES = Object.freeze([
    { code: 'M_SPY', symbol: 'SPY', name: 'S&P 500', about: 'the 500 largest US companies, weighted by size: the US stock market as a whole; about a third in a handful of mega-cap tech names.',
        members: { rule: 'top', n: 500 } },
    { code: 'M_QQQ', symbol: 'QQQ', name: 'Nasdaq-100', about: 'the 100 largest Nasdaq companies outside finance: large tech and growth, AI spending and chips, long-duration and so rate-sensitive.',
        members: { rule: 'top', n: 100, exchange: 'NASDAQ', without: ['Financial Services'] } },
    { code: 'M_IWM', symbol: 'IWM', name: 'Russell 2000', about: 'about 2,000 small US companies: domestic sales, more floating-rate and high-yield debt, sensitive to rates, credit and US growth.',
        members: { rule: 'rank', from: 1000, to: 3000 } },
    // The Dow's 30 as known on 2026-12-14 (changes are rare; check them when the full FMP plan gives the list).
    { code: 'M_DIA', symbol: 'DIA', name: 'Dow Jones Industrial Average', about: '30 large US blue chips, weighted by share price, not size: heavier in financials, industrials and health care than the S&P, lighter in tech.',
        members: { rule: 'list', weight: 'price', symbols: ['AAPL', 'AMGN', 'AMZN', 'AXP', 'BA', 'CAT', 'CRM', 'CSCO', 'CVX', 'DIS', 'GS', 'HD', 'HON', 'IBM', 'JNJ',
            'JPM', 'KO', 'MCD', 'MMM', 'MRK', 'MSFT', 'NKE', 'NVDA', 'PG', 'SHW', 'TRV', 'UNH', 'V', 'VZ', 'WMT'] } },
])

/**
 * THE INDICES' SECTORS (Roy, 2026-12-14): an index's move is its sectors', weighted by its fund's sector weights (FMP's
 * look-through, refreshed with the entities) — so it is an OUTPUT of the sectors, the economy and the world, never an input.
 * FMP names its sectors its own way; this is the GICS sector each is read as.
 */
export const FUND_SECTORS = Object.freeze({
    'Technology': 'S_45', 'Information Technology': 'S_45', 'Financial Services': 'S_40', 'Financials': 'S_40', 'Healthcare': 'S_35', 'Health Care': 'S_35',
    'Consumer Cyclical': 'S_25', 'Consumer Discretionary': 'S_25', 'Communication Services': 'S_50', 'Industrials': 'S_20', 'Consumer Defensive': 'S_30',
    'Consumer Staples': 'S_30', 'Energy': 'S_10', 'Utilities': 'S_55', 'Real Estate': 'S_60', 'Basic Materials': 'S_15', 'Materials': 'S_15',
})

/** A fund's sector weights (FMP rows `[{ sector, weightPercentage }]`) → `{ S_xx: share }` summing to 1, or null without any. Pure. */
export function fundWeights(rows) {
    const w = {}
    for (const r of Array.isArray(rows) ? rows : []) {
        const code = FUND_SECTORS[r?.sector], pct = Number(String(r?.weightPercentage ?? '').replace('%', ''))
        if (code && Number.isFinite(pct) && pct > 0) w[code] = (w[code] ?? 0) + pct
    }
    const sum = Object.values(w).reduce((a, b) => a + b, 0)
    return sum > 0 ? Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Math.round((v / sum) * 10000) / 10000])) : null
}

/** An index by its fund's symbol (SPY → its entry), or null. Pure. */
export const indexOfSymbol = (symbol) => INDICES.find(i => i.symbol === String(symbol ?? '').trim().toUpperCase()) ?? null

/** A theme sits under every sector holding at least this share of its members (§2). */
export const THEME_SECTOR_SHARE = 1 / 3

export const ECONOMY = 'macro', WORLD = 'world'
/** A sector's code from its GICS digits, and any GICS code's sector. Pure. */
export const sectorCode = (gics) => `S_${String(gics).replace(/^S_/, '').slice(0, 2)}`
/** The industry a GICS sub-industry code falls in: the most specific of its 8, 6 and 4 digits the network has. Pure. */
export const basketOf = (gics, byCode) => [8, 6, 4].map(n => String(gics ?? '').slice(0, n)).find(c => c.length >= 4 && byCode.get(c)?.kind === 'industry') ?? null

// `photo: true` — the kind's entities get a photo (media/photos.js, 2026-12-14): the map's tiles, and whatever shows one
// next. A new kind sets it and its entities are given one on the next weekly refresh — nothing else to change.
export const KINDS = Object.freeze({
    economy: {
        layer: 1, word: 'economy', sends: true, calls: false, code: /^macro$/,
        photo: true,
        find: () => [{ code: ECONOMY, name: 'The US economy', facts: {},
            about: "US companies as a whole and what moves them all: growth and jobs, inflation, the Fed and long-term yields, consumer spending, the whole market's earnings and margins, AI spending, credit, oil, the government's budget, the dollar." }],
        parents: () => [],
        sources: () => ({ news: ['US economy', 'Federal Reserve', 'inflation', 'jobs report', 'consumer spending', 'Treasury yields', 'credit markets'], series: [...ECONOMY_SERIES], price: null }),
        hasState: true,
    },
    world: {
        layer: 1, word: 'world', sends: true, calls: false, code: /^world$/,
        photo: true,
        find: () => [{ code: WORLD, name: 'The world', facts: {},
            about: 'what happens between countries that can move US companies: wars and ceasefires, sanctions and export controls, trade disputes and tariffs abroad, shipping lanes, elections and governments abroad, China and Taiwan.' }],
        parents: () => [],
        sources: () => ({ news: ['war', 'ceasefire', 'sanctions', 'export controls', 'trade dispute', 'shipping', 'China Taiwan', 'election'], series: [], price: null }),
        hasState: true,
    },
    sector: {
        layer: 1, word: 'sector', sends: true, calls: true, code: /^S_\d{2}$/,
        photo: true,
        find: () => SECTORS.map(s => ({ code: sectorCode(s.gics), name: s.name, about: s.about, facts: { gics: s.gics, symbol: s.symbol, terms: [...s.terms] } })),
        parents: () => [ECONOMY, WORLD],
        sources: (e) => ({ news: [e.name, ...(e.facts.terms ?? [])], series: [], price: { symbol: e.facts.symbol } }),
        hasState: true,
    },
    industry: {
        layer: 2, word: 'industry', sends: true, calls: true, code: /^\d{4}(?:\d{2}){0,2}$/,
        photo: true,
        // The baskets the network covers are kept as recorded: one is added or ended by hand.
        find: null,
        parents: (e) => [sectorCode(e.code)],
        sources: (e) => ({ news: [e.name], series: [], price: { group: true } }),
        members: (e, { companies, byCode }) => companies.filter(c => basketOf(c.gics, byCode) === e.code).map(c => c.symbol),
        hasState: true,
    },
    theme: {
        layer: 2, word: 'theme', sends: true, calls: true, code: /^T_[a-z0-9_]+$/,
        photo: true,
        find: (facts) => (facts.themes ?? []).map(t => ({ code: t.code, name: t.name, about: t.description ?? '', facts: { members: t.members.map(m => ({ symbol: m.symbol, sector: facts.gics?.get(m.symbol)?.sector ?? null })) } })),
        parents: (e) => {
            const members = e.facts.members ?? [], count = new Map()
            for (const m of members) if (m.sector) count.set(m.sector, (count.get(m.sector) ?? 0) + 1)
            return [...count].filter(([, n]) => n / members.length >= THEME_SECTOR_SHARE).map(([gics]) => sectorCode(gics)).sort()
        },
        sources: (e) => ({ news: [e.name, ...(e.facts.members ?? []).map(m => m.symbol)], series: [], price: { group: true } }),
        members: (e) => (e.facts.members ?? []).map(m => m.symbol),
        hasState: true,
    },
    company: {
        layer: 3, word: 'company', sends: true, calls: true, code: /^C_[A-Z0-9.-]+$/,
        find: (facts) => (facts.covered ?? []).map(symbol => ({ code: `C_${symbol}`, name: facts.gics?.get(symbol)?.name ?? symbol, about: '', facts: { symbol, gics: facts.gics?.get(symbol)?.sub ?? null } })),
        // Its industry is the most specific basket its GICS code falls in; its themes, those listing it.
        parents: (e, byCode) => {
            const basket = basketOf(e.facts.gics, byCode)
            const themes = [...byCode.values()].filter(t => t.kind === 'theme' && (t.facts.members ?? []).some(m => m.symbol === e.facts.symbol)).map(t => t.code).sort()
            return [...(basket ? [basket] : []), ...themes]
        },
        sources: (e) => ({ news: [e.facts.symbol], series: [], price: { symbol: e.facts.symbol } }),
        hasState: true,
        // It reports results on a calendar day, which one of its questions is answered on (ask.nextResults).
        reports: true,
        // It is run in a week only under a parent with a call the settings name (policy.companyOpen).
        gated: true,
        sizedByMove: true,
    },
    // THE INDICES (Roy, 2026-12-14): their move is their sectors', weighted (FUND_SECTORS); they have a NOW and questions of
    // their own (only what the sectors cannot see), are read with the industries, after the sectors, and send nothing.
    index: {
        layer: 2, word: 'index', sends: false, calls: true, code: /^M_[A-Z]+$/,
        photo: true,
        find: (facts) => INDICES.map(i => ({ code: i.code, name: i.name, about: i.about, facts: { symbol: i.symbol, weights: facts.indexWeights?.get(i.code) ?? null } })),
        parents: (e) => Object.keys(e.facts.weights ?? {}),
        sources: (e) => ({ news: [e.name, e.facts.symbol], series: [], price: { symbol: e.facts.symbol } }),
        hasState: true,
        sizedByMove: true,
    },
})

/** A code's kind, or null when no kind has such codes. Pure. */
export const kindOf = (code) => Object.keys(KINDS).find(k => KINDS[k].code.test(String(code ?? ''))) ?? null
