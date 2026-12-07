// THE STOCK — the first ASSET DESCRIPTOR (docs/design/one-source.md §4; build step 9). Everything that makes an instrument
// a STOCK, in one place, so the mechanisms (questions, odds, links, spread, answers, grading) never need to know: a second
// class (a commodity, a currency, a crypto — future-projects.md §6) is another descriptor beside this one, read through
// the registry (assets/index.js). Pure data and pure functions — no imports, so any module may read it without a cycle.
//
// What still lives in its own service and is NAMED here (the descriptor says which; moving the code is not needed for a
// second class to plug in): the report's EPS question (situation/companyEarnings.js — epsQuestion, epsDue), the next
// report's date and consensus (situation/events.nextReportOf), the company look and its GICS basket
// (situation/companyLook.js), the Street and the fundamentals (FMP, prometheus/state.js).

/** The class's name — an instrument's key is `<class>:<id>` (a stock's id: its ticker). */
export const CLASS = 'stock'

/** Its id from a ticker as written (any case, spaces). */
export const idOf = (symbol) => String(symbol ?? '').trim().toUpperCase()
/** Its instrument key across classes. */
export const keyOf = (symbol) => `${CLASS}:${idOf(symbol)}`

/** Its part in the network — the covered name's own (Prometheus's questions, Proteus's): `pro:<SYMBOL>` (kept as it was:
 *  no migration; another class's will be `pro:<class>:<id>`). */
export const partKey = (symbol) => `pro:${idOf(symbol)}`
/** The ticker behind a part of this class, or null (another class's part, or not a covered name's). */
export function idOfPart(part) {
    const m = /^pro:([^:]+)$/i.exec(String(part ?? ''))
    return m ? m[1].toUpperCase() : null
}

/** ITS EVENTS. The report is code's (its EPS question written by code, answered on the reported EPS — companyEarnings.js);
 *  the rest are named by the writer who finds them (Prometheus's `events`, prometheus/model.checkEvents). */
export const EVENTS = Object.freeze({
    report: Object.freeze({ answers: Object.freeze(['beats', 'in_line', 'misses']), owner: 'situation/companyEarnings.js' }),
    kinds: Object.freeze(['fda', 'trial', 'deal', 'vote', 'court', 'contract', 'capital', 'index', 'product', 'management', 'other']),
})

/** ITS PLACE in the network: its questions' effects attach to its GICS industry basket (`level:code`, the company look). */
export const PLACE = Object.freeze({ by: 'gics_basket', owner: 'situation/companyLook.js' })

/** ITS BENCHMARK for grading a call: the market (a stock's call is graded against SPY). */
export const BENCHMARK = Object.freeze({ symbol: 'SPY', name: 'SPY' })

/** WHAT RUNS ON IT. */
export const RUNS = Object.freeze({ network: true, prometheus: true, proteus: true, trading: true })

export default Object.freeze({ CLASS, idOf, keyOf, partKey, idOfPart, EVENTS, PLACE, BENCHMARK, RUNS })
