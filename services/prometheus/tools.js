// HIS TOOLS (docs/design/prometheus-company-layer.md §2; build step 4) — for one run on one company.
//
// KEPT from the coverage desk: web_search, get_fundamentals, get_sec_filings, get_earnings, get_consensus,
// get_analyst_actions (his name only), get_stock_peers, get_options_context, get_short_interest, compute_event_delta.
// CHANGED: compute_valuation — scenarios that carry ODDS, priced by code (pricing.js), the PT and the verdict a horizon
// would get, before he hands it in.
// NEW: read_filing (a filing's or an earnings call's WORDS, by section or search), get_company_news, get_events (the
// dated calendar), read_company_state (the network's state for his company or a neighbour), find_question (does the
// network ask it already), write_question (a new question with his odds, held for the run — questions.js), and
// submit_trade (the run's output: the draft, completed and saved by the run — run.js).
// DROPPED from him: the macro and sector snapshots (the network's), check_broker_symbol and get_market_hours (Mentor's and
// Talos's), remember_about_user (the book's), get_forecast (its content is his input).
//
// makeRunTools(ctx) → `{ tools, handlers }`. ctx: { symbol, today, state, base, book (questions.questionBook), network:
// { run, cnodes }, onSubmit(draft) → string }. Every handler answers in words and never throws (makeToolHandler).

import { toolsFor } from '../agentTools.registry.js'
import { makeToolHandler, COMMON_TOOL_HANDLERS } from '../agentUtils.js'
import { VALUATION_TOOLS, VALUATION_TOOL_HANDLERS } from '../tools/valuation.tools.js'
import { getFundamentals, getEarnings, getStockPeers, getAnalystActions, fetchStockNews, getEarningsRowsRaw, getEarningsCallTranscript } from '../../providers/fmp.provider.js'
import { getSecFilings, latestFiling, filingText, get8kFilings } from '../../providers/sec.provider.js'
import { ITEMS as EIGHT_K_ITEMS } from '../situation/companyLook.js'
import { fetchFedEvents } from '../../providers/fred.provider.js'
import { liveQuestions, rankCandidates } from '../situation/questionCheck.js'
import { isNoise } from '../situation/news.js'
import { companyState, stateText } from './state.js'
import { priceScenario, horizonNumbers, monthsTo, againstDirection, marketWindow } from './pricing.js'
import { checkScenario, EVENT_KINDS } from './model.js'
import { checkQuestion } from './questions.js'

const LOG = '[prometheusTools]'
/** A filing is read in windows of this many characters. */
export const FILING_WINDOW = 9000
/** Passages a search returns, and their size. */
export const PASSAGES = 4, PASSAGE = 1800
export const NEWS_DAYS = 30, NEWS_SHOWN = 30
/** How far back get_events lists the company's 8-Ks — the trail to its known events (one-source.md §3.1). */
export const EVENT_FILING_DAYS = 90
/** 8-K items the look does not name (companyLook.ITEMS), as get_events says them. */
const EIGHT_K_MORE = Object.freeze({ '1.04': 'mine safety', '2.03': 'new debt', '3.02': 'unregistered share sale', '3.03': 'shareholder rights changed',
    '5.01': 'change in control', '5.03': 'charter or bylaws changed', '5.07': 'shareholder vote results', '5.08': 'shareholder meeting date', '8.01': 'other events' })
export const FOUND_SHOWN = 10
const FORMS = { '10-K': ['10-K', '20-F', '40-F'], '10-Q': ['10-Q', '6-K'], '8-K': ['8-K'] }
const pct = (p) => (typeof p === 'number' ? `${Math.round(p * 100)}%` : '?')
const up = (s) => String(s ?? '').toUpperCase().trim()

const DRAFT_SCHEMA = {
    type: 'object',
    properties: {
        horizons: { type: 'array', description: '1–4 horizons, in date order, set for THIS company (1–24 months; usually 1–3)', items: { type: 'object', properties: {
            ends_on: { type: 'string', description: 'YYYY-MM-DD — the date tied to what decides it' },
            decided_by: { type: 'string', description: 'what decides it (the print after next, the readout, the cycle)' },
            quiet: { type: 'string', description: 'ONLY when there is no path up or down on this horizon: why. Then no scenarios, no conviction, no breaks.' },
            conviction: { type: 'string', enum: ['low', 'medium', 'high'] },
            breaks: { type: 'string', description: 'the answer that, if it lands, ends this horizon\'s call' },
            scenarios: { type: 'array', description: '2–8 paths, odds summing to 1, at least one up and one down', items: { type: 'object', properties: {
                key: { type: 'string', description: 'lower_snake' }, label: { type: 'string', description: 'the path in words' },
                direction: { type: 'string', enum: ['up', 'down', 'flat'] }, p: { type: 'number', description: 'your odds for this path, 0–1' },
                answers: { type: 'array', description: 'the answers it rests on: { node_id, option } — node_id is the NAME of the question as the state or find_question gives it (N1, N2, …) or your pq id from write_question; option is one of the answer keys listed for THAT question. An up or down path rests on at least one.', items: { type: 'object', properties: { node_id: { type: 'string' }, option: { type: 'string' } }, required: ['node_id', 'option'] } },
                method: { type: 'string', enum: ['pe', 'ev_sales', 'ev_ebitda'] },
                multiple: { type: 'number', description: 'the multiple on this path; omit for today\'s' },
                forward_metric: { type: 'number', description: 'EPS / revenue / EBITDA on this path (per method); omit for the Street\'s next twelve months' },
            }, required: ['key', 'label', 'direction', 'p', 'answers'] } },
        }, required: ['ends_on', 'decided_by'] } },
        questions: { type: 'array', items: { type: 'string' }, description: 'the names (N1, N2, …, or pq ids) of every question the trade rests on' },
        why: { type: 'string', description: 'one line: the trade, or why there is none' },
        story: { type: 'string', description: 'the company\'s whole story in words: what could lift it, what could sink it, the odds and the dates, what the trade is and what breaks it' },
        events: { type: 'array', description: 'THE COMPANY\'S KNOWN EVENTS within your horizons — every one you found (an FDA decision, a trial readout, a deal closing or its vote, a court date, a contract, a raise or buyback, an index change, a launch, a leadership change), each with the question that asks it. The report is code\'s — never list it.', items: { type: 'object', properties: {
            what: { type: 'string', description: 'the event in a few words' }, kind: { type: 'string', enum: [...EVENT_KINDS] },
            on: { type: 'string', description: 'YYYY-MM-DD — its scheduled day, when one is set (a PDUFA date, a vote, a hearing, an announced readout)' },
            by: { type: 'string', description: 'YYYY-MM-DD — the deadline, when no day is set (a deal "expected to close by", a contract award)' },
            question: { type: 'string', description: 'the question that asks it: N… or your pq id' },
        }, required: ['what', 'kind', 'question'] } },
        searched: { type: 'string', description: 'when you found no event: where you looked (its filings, its news, the web)' },
    },
    required: ['horizons', 'why', 'story'],
}

export const RUN_TOOL_SPECS = [
    ...toolsFor({
        web_search: '',
        get_fundamentals: 'Company fundamentals for a single ticker: sector/industry, market cap, valuation, margins, ROE, growth, the latest quarters and the balance sheet.',
        get_sec_filings: 'The company\'s recent SEC filings (8-K, 10-Q, 10-K) with dates, items and links — the list; read_filing reads one.',
        get_earnings: 'The next earnings date + EPS estimate, and the last quarters\' EPS actuals vs estimates (surprise %).',
        get_stock_peers: 'The fundamental peer cohort for a ticker — the comp set for a multiple, and the sides (peers) a question may go out to.',
        get_short_interest: 'Short % of float + days-to-cover (FINRA, ~2-week lag).',
        get_options_context: 'Options positioning: put/call ratio + ATM implied vol (nearest expiry) — how big a move is priced around an event.',
        get_analyst_actions: 'Recent analyst rating changes and price-target moves on the name — upgrades, downgrades, initiations, with the firm and the date. Pass `symbols` with the ticker.',
    }),
    ...VALUATION_TOOLS.filter(t => t.name !== 'compute_valuation'),
    {
        name: 'compute_valuation',
        description: 'Price your SCENARIOS for one horizon before you hand them in — code\'s arithmetic, the same as the trade\'s: each scenario\'s price (its multiple × its forward metric; what it leaves out is TODAY\'S — the Street\'s next-twelve-months metric, the multiple paid today; a flat scenario with neither is today\'s price), the PT (Σ odds × price), its σ band, and the verdict the house\'s rule gives it (your odds on the company, the network\'s S&P, the 60% floor). Fix what it refuses before submit_trade.',
        input_schema: { type: 'object', properties: {
            ends_on: { type: 'string', description: 'YYYY-MM-DD — the horizon\'s end' },
            conviction: { type: 'string', enum: ['low', 'medium', 'high'] },
            scenarios: DRAFT_SCHEMA.properties.horizons.items.properties.scenarios,
        }, required: ['ends_on', 'scenarios'] },
    },
    {
        name: 'read_filing',
        description: 'The WORDS of a filing or an earnings call (get_sec_filings only lists them). `form`: 10-K, 10-Q, 8-K (the latest of each) or call (the latest earnings call); or `url` (an EDGAR document from get_sec_filings). With `find` (words or a phrase): the passages that hold them. Without: the text from `offset` in a window, with the Item headings and where they start, so you can page to a section.',
        input_schema: { type: 'object', properties: {
            ticker: { type: 'string' }, form: { type: 'string', enum: ['10-K', '10-Q', '8-K', 'call'] }, url: { type: 'string' },
            find: { type: 'string', description: 'words to find (e.g. "backlog", "going concern", "guidance")' },
            offset: { type: 'number', description: 'where to start reading, in characters (from the headings list)' },
        }, required: ['ticker'] },
    },
    {
        name: 'get_company_news',
        description: `The name's headlines over the last \`days\` (default ${NEWS_DAYS}, at most 120), newest first, noise out.`,
        input_schema: { type: 'object', properties: { ticker: { type: 'string' }, days: { type: 'number' } }, required: ['ticker'] },
    },
    {
        name: 'get_events',
        description: 'The company\'s DATED calendar from the data the house holds: the next earnings date, the dates its network questions are decided by, the Fed\'s meetings ahead, and its company filings (8-K) of the last 90 days by what they announce (an agreement, a deal done, a vote, a leadership change) — the trail to its known events. A date the data does not hold (a PDUFA, a court date, a vote, an investor day, a lock-up, an index change) — find it with web_search; each event goes in the hand-in\'s events with its question.',
        input_schema: { type: 'object', properties: { ticker: { type: 'string' } }, required: ['ticker'] },
    },
    {
        name: 'read_company_state',
        description: 'The network\'s STATE for a company: its call, every answer from above that moves its baskets and every company question on it (named N1, N2, … with every answer key), its calendar, the Street, its facts. Your own company\'s is in your first message; use this for a NEIGHBOUR — a peer, a supplier, a customer — whose questions may reach yours.',
        input_schema: { type: 'object', properties: { ticker: { type: 'string' } }, required: ['ticker'] },
    },
    {
        name: 'find_question',
        description: 'Does the network ALREADY ask it? Your question in words → the network\'s nearest live questions (its own and the company parts\'), each with its name (N…), answers (option keys) and odds. A question it asks is LINKED (rest a scenario on its name / option key), never written again.',
        input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
    },
    {
        name: 'write_question',
        description: 'Write a NEW question into the network — only after find_question found nothing like it. An EVENT, never a price: dated (decided_by), who will say how it ended (source), 2–4 answers that cover what can happen, each with YOUR odds and what to watch. About your company, or going out sideways to a peer, a supplier or a customer (about). It may hang under a network answer (under: { node_id: its name N…, option }) when it only matters on that branch. Returns its id (pq1, pq2, …) — rest a scenario on it with that id.',
        input_schema: { type: 'object', properties: {
            question: { type: 'string', description: 'one event, decided by a date ("Does the FDA approve X for Y by 2027-06-30?")' },
            decided_by: { type: 'string', description: 'YYYY-MM-DD' },
            source: { type: 'string', description: 'who will say how it ended — the company\'s release, an agency, a court, an index provider' },
            about: { type: 'array', items: { type: 'string' }, description: 'tickers — your company first when it is about it' },
            options: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, label: { type: 'string' }, p: { type: 'number' }, watch: { type: 'string' },
                ends: { type: 'string', description: 'why this answer has no follow-up — or leave it and write one under it (every answer at 20%+ needs one or the other)' } }, required: ['key', 'label', 'p', 'watch'] } },
            why: { type: 'string', description: 'one line: why it moves the company' },
            impact: { type: 'string', enum: ['medium', 'high'] },
            under: { type: 'object', description: 'a FOLLOW-UP: the answer it hangs under — a network answer (N…) or one of your own this run (pq…) — its odds then given that answer', properties: { node_id: { type: 'string' }, option: { type: 'string' } } },
        }, required: ['question', 'decided_by', 'source', 'options', 'why'] },
    },
    {
        name: 'end_branch',
        description: 'END ANSWERS of YOUR questions on this company — all you end in one call: why each has no follow-up. Every answer of yours at 20% or more needs a follow-up under it (write_question with under) or an end — your trade is refused while one is open. For a question you write now, you may give `ends` on the answer instead.',
        input_schema: { type: 'object', properties: {
            ends: { type: 'array', items: { type: 'object', properties: {
                question: { type: 'string', description: 'its name (N…) or your pq id' }, option: { type: 'string', description: 'the answer key' },
                why: { type: 'string', description: 'one line: why nothing follows from it worth asking (e.g. "the trade ends there", "nothing further is decided before the horizon")' },
            }, required: ['question', 'option', 'why'] } },
        }, required: ['ends'] },
    },
    {
        name: 'price_eps',
        description: "Price the report's EPS question — CODE writes it (the consensus, a band of 5% around it) and answers it from the reported EPS; your first message names it when this run carries one. Your odds on each answer, summing to 1, and one line why (the company's own record against the consensus is in its facts). Rest scenarios on it as pq_eps. Priced again, it is replaced.",
        input_schema: { type: 'object', properties: {
            beats: { type: 'number', description: 'the odds the EPS comes in above the band' },
            in_line: { type: 'number', description: 'the odds it lands inside the band' },
            misses: { type: 'number', description: 'the odds it comes in below the band' },
            why: { type: 'string', description: 'one line: why these odds' },
        }, required: ['beats', 'in_line', 'misses', 'why'] },
    },
    {
        name: 'submit_trade',
        description: 'Hand in THE TRADE — once, at the end. Code completes it (prices the scenarios, the PT, the band and the verdict per horizon), writes your new questions into the network, and saves it. A refusal says what to fix: fix it and submit again.',
        input_schema: DRAFT_SCHEMA,
    },
]

/**
 * A filing's Item headings → `[{ item, at, title }]` (where each section starts), in order. A table of contents lists
 * them all first: the sections start where an item is named the SECOND time, so each item's first mention at or after
 * that point is its section (its only one when there is no contents). Pure.
 */
export function itemHeadings(text) {
    const all = []
    const re = /\bitem\s+(\d{1,2}[a-c]?)\s*[.:—-]\s*([A-Z][A-Za-z ,'’&()-]{3,70})/gi
    let m
    while ((m = re.exec(text)) && all.length < 400) all.push({ item: m[1].toUpperCase(), at: m.index, title: `Item ${m[1].toUpperCase()}. ${m[2].trim()}` })
    const seen = new Set()
    const body = all.find(o => (seen.has(o.item) ? true : (seen.add(o.item), false)))?.at ?? 0
    const out = new Map()
    for (const o of all) if (o.at >= body && !out.has(o.item)) out.set(o.item, o)
    for (const o of all) if (!out.has(o.item)) out.set(o.item, o)
    return [...out.values()].sort((a, b) => a.at - b.at).slice(0, 40)
}

/** The passages of `text` around `find`'s words (all of them near, else the rarest one) → up to PASSAGES strings. Pure. */
export function passages(text, find) {
    const words = String(find ?? '').toLowerCase().split(/\s+/).filter(w => w.length > 2)
    if (!words.length) return []
    const low = text.toLowerCase()
    const phrase = String(find).toLowerCase().trim()
    const hits = []
    let i = low.indexOf(phrase)
    while (i >= 0 && hits.length < PASSAGES) { hits.push(i); i = low.indexOf(phrase, i + PASSAGE) }
    if (!hits.length) {
        const counts = words.map(w => ({ w, n: low.split(w).length - 1 })).filter(x => x.n > 0).sort((a, b) => a.n - b.n)
        const w = counts[0]?.w
        if (w) { let j = low.indexOf(w); while (j >= 0 && hits.length < PASSAGES) { hits.push(j); j = low.indexOf(w, j + PASSAGE) } }
    }
    return hits.map(h => text.slice(Math.max(0, h - PASSAGE / 3), h + (2 * PASSAGE) / 3).trim())
}

/** A text read as the tool answers it: a search's passages, or a window with the headings. Pure. */
export function readText(label, text, { find = null, offset = 0 } = {}) {
    if (!text) return `${label}: no text could be read.`
    if (find) {
        const ps = passages(text, find)
        return ps.length ? [`${label} — "${find}" (${ps.length} passage${ps.length > 1 ? 's' : ''}):`, ...ps.map((p, k) => `[${k + 1}] …${p}…`)].join('\n\n')
            : `${label}: "${find}" is not in it (${text.length} characters).`
    }
    const from = Math.max(0, Math.min(Number(offset) || 0, text.length))
    const heads = itemHeadings(text)
    return [`${label} — characters ${from}–${Math.min(text.length, from + FILING_WINDOW)} of ${text.length}.`,
        heads.length ? `Sections (offset → heading): ${heads.map(h => `${h.at} ${h.title}`).join(' · ')}` : null, '',
        text.slice(from, from + FILING_WINDOW)].filter(x => x !== null).join('\n')
}

/**
 * The network's nearest live questions to `question` → words. `network`: { run, cnodes }; `name`: the run's name for a
 * question (handles.makeHandles().of — N1, N2, …; without one, the node id). Pure.
 */
export function foundText(question, network, oddsOf, name = (id) => id) {
    const list = liveQuestions(network?.run, network?.cnodes ?? [])
    const found = rankCandidates(question, list, FOUND_SHOWN)
    if (!found.length) return 'The network has no live question near it — write_question it.'
    return [`The network's nearest live questions (${found.length}) — link one by its name (N…) and an answer key from its list, or write yours if none is the same:`,
        ...found.map(q => {
            const id = q.ref.slice(2)
            return `- ${name(id)}${q.part ? ` [company part ${q.part}]` : ''}: ${q.question}${q.resolve_by ? ` (decided by ${q.resolve_by})` : ''}${q.given ? ` [only if "${q.given.question}" → ${q.given.answer}]` : ''}\n    ${(network.run?.nodes ?? []).concat(network.cnodes ?? []).find(n => n.node_id === id)?.options?.filter(o => !o.dormant).map(o => `${o.key} "${o.label}" ${pct(oddsOf(id, o.key))}`).join(' · ') ?? ''}`
        })].join('\n')
}

/** compute_valuation's answer for one horizon. Pure. */
export function valuationText({ ends_on, conviction = 'medium', scenarios = [] }, { base, today, sigma, market = null }) {
    const out = [], priced = []
    for (const raw of scenarios) {
        const c = checkScenario({ ...raw, answers: raw.answers ?? [] }, 'scenario')
        if (!c.ok) return `Not priced: ${c.reason}`
        const p = priceScenario(c.value, base)
        if (!p.ok) return `Not priced: ${p.reason}`
        priced.push({ ...c.value, price: p.value.price })
        out.push(`- ${c.value.key} (${c.value.direction}, ${pct(c.value.p)}): ${p.value.valued ? `${p.value.valued.multiple}× on ${p.value.valued.forward_metric} (${c.value.method})` : 'today\'s price'} → $${p.value.price}`)
        const against = againstDirection(c.value.direction, p.value.price, base.price)
        if (against) out.push(`  REFUSED at submit: ${against}`)
    }
    const sum = priced.reduce((t, s) => t + s.p, 0)
    if (!priced.length) return 'No scenarios to price.'
    const months = monthsTo(today, ends_on)
    if (!(months > 0)) return 'Not priced: ends_on must be after today.'
    const n = horizonNumbers(priced, { price: base.price, months, sigma, conviction, market })
    const mw = marketWindow(market, months)
    return [`Horizon to ${ends_on} (${months.toFixed(1)} months), price today $${base.price}${base.fwd_label ? `, the Street's ${base.fwd_label}: EPS ${base.fwd.pe ?? 'n/a'}` : ''}:`, ...out,
        Math.abs(sum - 1) > 0.011 ? `NOTE: the odds sum to ${sum.toFixed(3)} — they must sum to 1 (add a flat "rest of the world" scenario).` : null,
        `PT (Σ odds × price): $${n.pt} — ${n.implied_pct >= 0 ? '+' : ''}${n.implied_pct}% · σ band $${n.pt_low}–$${n.pt_high}${n.sigma_pct ? ` (σ over the horizon ${n.sigma_pct}%)` : ''}`,
        `Your odds: up ${Math.round(n.rise * 100)}%, down ${Math.round(n.fall * 100)}% · the network's S&P over this window: ${Number.isFinite(mw?.exp) ? `rise ${Math.round(mw.p_win * 100)}%, fall ${Math.round(mw.p_lose * 100)}%, expected move ${mw.exp >= 0 ? '+' : ''}${(mw.exp * 100).toFixed(1)}% — a BUY needs up at 60%+, above down, and an expected return (PT over today's price) above ${(mw.exp * 100).toFixed(1)}%; a SELL the mirror` : 'not read — no BUY or SELL can be given'}.`,
        `Verdict by the house's rule: ${n.verdict.toUpperCase()} (${n.band.replace('_', ' ')}${conviction === 'low' ? ', low conviction: never strong' : ''}).`].filter(Boolean).join('\n')
}

const _io = {
    fundamentals: getFundamentals, filings: getSecFilings, earnings: getEarnings, peers: getStockPeers, actions: getAnalystActions,
    news: fetchStockNews, earningsRows: getEarningsRowsRaw, transcript: getEarningsCallTranscript,
    latest: latestFiling, text: filingText, fed: () => fetchFedEvents({ days: 120 }), state: (s) => companyState(s),
    filings8k: (s, since) => get8kFilings(s, { since }),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

/** The handlers for one run (the top of this file). */
export function makeRunHandlers(ctx, io = _io) {
    const sym = up(ctx.symbol)
    const h = (name, fn, what) => makeToolHandler(name, fn, (e, a) => `Could not ${what}${a?.ticker ? ` for ${a.ticker}` : ''}: ${e.message}`, LOG)
    return {
        ...VALUATION_TOOL_HANDLERS,
        ...COMMON_TOOL_HANDLERS,
        get_fundamentals: h('get_fundamentals', ({ ticker }) => io.fundamentals(ticker), 'fetch fundamentals'),
        get_sec_filings: h('get_sec_filings', ({ ticker }) => io.filings(ticker), 'fetch SEC filings'),
        get_earnings: h('get_earnings', ({ ticker }) => io.earnings(ticker), 'fetch earnings'),
        get_stock_peers: h('get_stock_peers', ({ ticker }) => io.peers(ticker), 'fetch peers'),
        get_analyst_actions: h('get_analyst_actions', ({ symbols }) => io.actions((Array.isArray(symbols) && symbols.length ? symbols : [sym]).slice(0, 4)), 'fetch analyst actions'),
        compute_valuation: h('compute_valuation', (a) => valuationText(a, { base: ctx.base, today: ctx.today, sigma: ctx.state?.sigma, market: ctx.state?.network?.market ?? null }), 'price the scenarios'),
        read_filing: h('read_filing', async ({ ticker, form = '10-Q', url = null, find = null, offset = 0 }) => {
            const t = up(ticker)
            if (form === 'call' && !url) {
                const c = await io.transcript(t).catch(err => { throw new Error(`the earnings call could not be read (${err.message}) — read the 8-K's release instead`) })
                return c ? readText(`${t} earnings call ${c.year} Q${c.quarter} (${c.date ?? '?'})`, c.text, { find, offset }) : `${t}: no earnings call transcript is held — read the 8-K's release instead.`
            }
            let doc = url ? { url, form: 'document', date: null } : await io.latest(t, FORMS[form] ?? FORMS['10-Q'])
            if (!doc) return `${t}: no ${form} found at the SEC (foreign and OTC filers often are not there).`
            if (!/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//.test(doc.url)) return 'Only EDGAR documents (https://www.sec.gov/Archives/edgar/data/…) can be read.'
            return readText(`${t} ${doc.form}${doc.date ? ` filed ${doc.date}` : ''}${doc.items ? ` [items ${doc.items}]` : ''}`, await io.text(doc.url), { find, offset })
        }, 'read the filing'),
        get_company_news: h('get_company_news', async ({ ticker, days = NEWS_DAYS }) => {
            const t = up(ticker), d = Math.min(120, Math.max(1, Number(days) || NEWS_DAYS))
            const rows = (await io.news({ symbols: [t], from: Date.now() - d * 86_400_000, to: Date.now(), limit: 60 })).filter(r => r?.title && !isNoise(r.title))
            if (!rows.length) return `${t}: no headlines in the last ${d} days.`
            return [`${t} — headlines, the last ${d} days (${Math.min(rows.length, NEWS_SHOWN)} of ${rows.length}):`,
                ...rows.slice(0, NEWS_SHOWN).map(r => `- ${String(r.publishedDate ?? r.date ?? '').slice(0, 10)} ${r.site ?? r.publisher ?? ''}: ${r.title}${r.text ? ` — ${String(r.text).slice(0, 220)}` : ''}`)].join('\n')
        }, 'fetch the news'),
        get_events: h('get_events', async ({ ticker }) => {
            const t = up(ticker)
            const since = new Date(Date.parse(`${ctx.today}T00:00:00Z`) - EVENT_FILING_DAYS * 864e5).toISOString().slice(0, 10)
            const [rows, fed, st, k8] = await Promise.all([
                Promise.resolve(io.earningsRows(t, 8)).catch(() => []),
                Promise.resolve(io.fed()).catch(() => []),
                t === sym ? ctx.state : Promise.resolve(io.state(t)).catch(() => null),
                Promise.resolve().then(() => io.filings8k?.(t, since) ?? null).catch(() => null),
            ])
            // Its 8-Ks by item, the results (2.02) and the plain exhibits (9.01) left out: what each announced.
            const filed = (k8?.filings ?? []).filter(f => f.day >= since).reverse().map(f => {
                const items = String(f.items ?? '').split(',').map(x => x.trim()).filter(x => x && !['2.02', '9.01', '7.01'].includes(x))
                return items.length ? `- ${f.day}: ${items.map(x => `${x} ${EIGHT_K_ITEMS[x] ?? EIGHT_K_MORE[x] ?? 'other'}`).join(', ')}` : null
            }).filter(Boolean).slice(0, 12)
            const next = (rows ?? []).filter(r => r?.date >= ctx.today && r.epsActual == null).map(r => `- ${r.date} earnings${r.epsEstimated != null ? ` (EPS est. ${r.epsEstimated})` : ''}`)
            const net = (st?.calendar ?? []).filter(e => e.kind !== 'earnings').map(e => `- ${e.date} ${e.kind}: ${e.what}`)
            const f = (fed ?? []).slice(0, 6).map(e => `- ${String(e.date ?? e.day ?? '').slice(0, 10)} Fed: ${e.title ?? e.name ?? e.event ?? 'meeting'}`)
            return [`${t} — the dated calendar (from today, ${ctx.today}):`, ...(next.length ? next : ['- no earnings date held']),
                ...(net.length ? ['The network\'s questions on it are decided:', ...net] : []), ...(f.length ? ['The Fed:', ...f] : []),
                ...(filed.length ? [`Its company filings (8-K) of the last ${EVENT_FILING_DAYS} days — read one with read_filing for the date it sets:`, ...filed] : k8 ? [`Its company filings (8-K): nothing announced in the last ${EVENT_FILING_DAYS} days.`] : []),
                'Not in the data: a PDUFA, a court date, a vote, an investor day, a lock-up, an index change — web_search them. Every known event within your horizons goes in the hand-in\'s events, with its question (its scheduled day as `on`, or its deadline as `by`).'].join('\n')
        }, 'read the calendar'),
        read_company_state: h('read_company_state', async ({ ticker }) => {
            const t = up(ticker)
            const named = ctx.handles ? { handle: (id) => ctx.handles.of(id) } : {}
            if (t === sym) return stateText(ctx.state, named)
            const st = await io.state(t)
            return st ? stateText(st, named) : `${t}: the house cannot read it (no price).`
        }, 'read the state'),
        find_question: h('find_question', ({ question }) => foundText(question, ctx.network, (id, k) => ctx.book.oddsOf(id, k), ctx.handles ? (id) => ctx.handles.of(id) : undefined), 'search the network'),
        write_question: h('write_question', (raw) => {
            // `under` names a network answer by his name for it (N3): the network's id behind it.
            const say = (text) => (ctx.handles ? ctx.handles.speak(text) : text)
            const q = raw?.under?.node_id && ctx.handles?.id(raw.under.node_id) ? { ...raw, under: { ...raw.under, node_id: ctx.handles.id(raw.under.node_id) } } : raw
            const c = checkQuestion(q, { symbol: sym, today: ctx.today })
            if (!c.ok) return `Not written: ${say(c.reason)}`
            const added = ctx.book.add(c.value)
            if (!added.ok) return `Not written: ${say(added.reason)}`
            const v = added.value
            return `Written (held for the run; it goes into the network with your trade): ${v.id} — "${v.question}" decided by ${v.decided_by} (${v.source}). Answers: ${v.options.map(o => `${o.key} ${pct(o.p)}${ctx.book.oddsOf(v.id, o.key) !== o.p ? ` → ${pct(ctx.book.oddsOf(v.id, o.key))} calibrated` : ''}`).join(' · ')}. Rest a scenario on it as { node_id: "${v.id}", option: "<key>" }.`
        }, 'write the question'),
        end_branch: h('end_branch', ({ ends = [] }) => {
            const say = (text) => (ctx.handles ? ctx.handles.speak(text) : text)
            const lines = (Array.isArray(ends) ? ends : []).map(({ question, option, why } = {}) => {
                const r = ctx.book.endBranch(ctx.handles?.id(question) ?? question, option, why, ctx.mine ?? new Set())
                return r.ok ? `Ended: ${question} / ${option} — ${String(why).trim()}.` : `Not ended: ${say(r.reason)}`
            })
            return lines.length ? lines.join('\n') : 'Not ended: give ends — [{ question, option, why }]'
        }, 'end the answers'),
        price_eps: h('price_eps', ({ beats, in_line, misses, why }) => {
            const r = ctx.book.priceEps({ beats, in_line, misses }, why)
            if (!r.ok) return `Not priced: ${r.reason}`
            return `Priced (it goes into the network with your trade): ${r.value.id} — ${r.value.options.map(o => `${o.key} ${pct(o.p)}${ctx.book.oddsOf(r.value.id, o.key) !== o.p ? ` → ${pct(ctx.book.oddsOf(r.value.id, o.key))} calibrated` : ''}`).join(' · ')}. Rest a scenario on it as { node_id: "${r.value.id}", option: "<key>" }.`
        }, 'price the EPS question'),
        submit_trade: h('submit_trade', (draft) => ctx.onSubmit(draft), 'save the trade'),
    }
}
