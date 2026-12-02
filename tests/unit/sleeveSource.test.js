import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import {
    sourceSleeve, buildSleeveSourced, screenFiltersFor, pendingSleeves, _resetSleeves, SCHOOL_SCREEN, SLEEVE_HITS,
    onSleeveSettled, sleeveOutcome, industryPick, STALE_CLAIM_MS,
} from '../../services/sleeveSource.service.js'
import { researchOpening } from '../../services/researchRun.service.js'

// The autonomous Atlas → Argus → Prometheus → Atlas hop. Everything here is injected: the screener,
// the coverage book, the queue, the run and the card transport are all seams, so what is asserted
// is the JUDGMENT — which pond a school screens, when a sleeve counts as sourced, what the card says.

function harness({ screened = ['AAA', 'BBB', 'CCC'], covered = [], startRun = null, queueRows = [] } = {}) {
    const h = { enqueued: [], posted: [], starts: [], settled: null }
    h.deps = {
        screen:         async () => screened,
        coveredSymbols: async () => new Set(covered),
        enqueue:        async (a) => { h.enqueued.push(a); return { ok: true, id: `rq_${a.symbol}` } },
        listQueue:      async () => queueRows,
        startRun:       async (a) => { h.starts.push(a); return startRun ? startRun(a) : { ok: true, run: { id: 'run_1' } } },
        onRunSettled:   (fn) => { h.settled = fn },
        post:           async (card) => { h.posted.push(card); return { id: 'm1' } },
    }
    return h
}

const req = (over = {}) => ({ userId: 'u1', threadId: 't1', sector: 'Technology', school: 'quality-value', ...over })
const run = (results, status = 'done') => ({ id: 'run_1', status, results })

beforeEach(() => _resetSleeves())

// ── the school as a screen ───────────────────────────────────────────────────

test('each school screens its own pond; no school → the default; passive has no pond at all', () => {
    assert.equal(screenFiltersFor('Energy', 'income').dividendMoreThan, 0.5)
    assert.equal(screenFiltersFor('Energy', 'quality-value').marketCapMoreThan, SCHOOL_SCREEN['quality-value'].marketCapMoreThan)
    assert.equal(screenFiltersFor('Energy', null).marketCapMoreThan, SCHOOL_SCREEN.default.marketCapMoreThan)
    assert.equal(screenFiltersFor('Energy', 'nonsense').marketCapMoreThan, SCHOOL_SCREEN.default.marketCapMoreThan)
    assert.equal(SCHOOL_SCREEN.passive, undefined)
    const f = screenFiltersFor('Technology', 'growth-durability', { industry: 'Semiconductors' })
    assert.equal(f.sector, 'Technology')
    assert.equal(f.industry, 'Semiconductors')
    assert.equal(f.isEtf, 'false')
    assert.equal(f.limit, SLEEVE_HITS)
})

// ── the request ───────────────────────────────────────────────────────────────

test('a passive sleeve, a sleeve with no sector, or no user → refused before anything is screened', async () => {
    const h = harness()
    assert.equal((await sourceSleeve(req({ school: 'passive' }), h.deps)).reason, 'passive')
    assert.equal((await sourceSleeve(req({ sector: null }), h.deps)).reason, 'sector_required')
    assert.equal((await sourceSleeve(req({ userId: null }), h.deps)).reason, 'user_required')
    assert.equal(h.enqueued.length, 0)
    assert.equal(h.starts.length, 0)
})

test('an empty screen sources nothing and starts nothing', async () => {
    const h = harness({ screened: [] })
    assert.equal((await sourceSleeve(req(), h.deps)).reason, 'nothing_screened')
    assert.equal(h.starts.length, 0)
    assert.equal(pendingSleeves().length, 0)
})

test('the fresh hits are queued as sleeve rows (Argus’s until his deletion, 2026-11-28) carrying the sleeve, and the run is started AS THE HOUSE', async () => {
    const h = harness({ screened: ['AAA', 'BBB', 'CCC'], covered: ['BBB'] })
    const r = await sourceSleeve(req({ note: '3-year hold' }), h.deps)
    assert.equal(r.ok, true)
    assert.deepEqual(r.sleeve.symbols, ['AAA', 'CCC'])
    assert.equal(r.sleeve.alreadyCovered, 1)

    assert.deepEqual(h.enqueued.map(e => e.symbol), ['AAA', 'CCC'])
    const row = h.enqueued[0]
    assert.equal(row.source, 'sleeve')
    assert.equal(row.requestedBy, 'u1')
    assert.equal(row.context.sector, 'Technology')
    assert.equal(row.context.school, 'quality-value')
    assert.equal(row.context.sleeve.threadId, 't1')

    // No user on the run: house coverage is researched on the house's model and the house's spend,
    // never degraded by the requester's ceiling (agentUtils) or billed to them.
    assert.equal(h.starts.length, 1)
    // …and on THIS sleeve's names only: the house queue beside it is not researched on a user's request (2026-10-11).
    assert.deepEqual(h.starts[0], { userId: null, audience: null, model: null, symbols: ['AAA', 'CCC'] })
    assert.equal(pendingSleeves().length, 1)
})

test('every hit already covered → no queue, no run, the card goes out at once', async () => {
    const h = harness({ screened: ['AAA', 'BBB'], covered: ['AAA', 'BBB'] })
    const r = await sourceSleeve(req(), h.deps)
    assert.equal(r.reason, 'all_covered')
    assert.equal(h.enqueued.length, 0)
    assert.equal(h.starts.length, 0)
    assert.equal(h.posted.length, 1)
    assert.match(h.posted[0].content, /every name the screen found is already in coverage \(2\)/)
    assert.equal(pendingSleeves().length, 0)
})

test('a run already going is not a failure — the sleeve waits for it', async () => {
    const h = harness({ startRun: () => ({ ok: false, reason: 'already_running' }) })
    const r = await sourceSleeve(req(), h.deps)
    assert.equal(r.ok, true)
    assert.equal(pendingSleeves().length, 1)
})

test('the queue opening names the sleeve and the school, not the house view', () => {
    const item = { symbol: 'AAA', context: { sector: 'Technology', school: 'quality-value', note: '3-year hold', sleeve: { id: 'slv_1' } } }
    assert.equal(researchOpening(item), 'Research AAA for coverage — a candidate for the Technology sleeve of a portfolio build under a quality-value selection (3-year hold).')
    // the deleted tilt house scan's rows read as a plain coverage request now
    assert.equal(researchOpening({ symbol: 'XOM', context: { sector: 'Energy', active_bp: 150 } }), 'Research XOM for coverage.')
})

// ── the run settles ───────────────────────────────────────────────────────────

test('when the run has decided every name, the user gets one the portfolio manager card and the sleeve is gone', async () => {
    const h = harness({ screened: ['AAA', 'BBB', 'CCC'] })
    await sourceSleeve(req(), h.deps)
    await h.settled(run([
        { symbol: 'AAA', outcome: 'covered', coverageId: 'cov_a' },
        { symbol: 'BBB', outcome: 'passed', reason: 'no_edge' },
        { symbol: 'CCC', outcome: 'covered', coverageId: 'cov_c' },
        { symbol: 'ZZZ', outcome: 'covered' },   // somebody else's name in the same run
    ]))
    assert.equal(h.posted.length, 1)
    const card = h.posted[0]
    assert.equal(card.userId, 'u1')
    assert.equal(card.botId, 'portfolio')
    assert.equal(card.type, 'sleeve_sourced')
    assert.equal(card.visibility, 'own')
    assert.equal(card.forUserId, 'u1')
    assert.equal(card.actions.primary.label, 'Resume build')
    assert.equal(card.content, 'Technology sleeve sourced (quality-value): 2 of 3 screened names now in coverage — AAA, CCC; 1 passed on (no edge). Resume the build and the portfolio manager allocates from coverage.')
    assert.deepEqual(card.payload.covered, ['AAA', 'CCC'])
    assert.deepEqual(card.payload.passed, ['BBB'])
    assert.equal(card.payload.threadId, 't1')
    assert.equal(pendingSleeves().length, 0)
    assert.equal(h.starts.length, 1)   // nothing restarted
})

test('a run that ended before reaching the sleeve (it listed the queue first) → the next run is started', async () => {
    const h = harness({ screened: ['AAA', 'BBB'] })
    await sourceSleeve(req(), h.deps)
    await h.settled(run([{ symbol: 'ZZZ', outcome: 'covered' }], 'done'))
    assert.equal(h.posted.length, 0)
    assert.equal(h.starts.length, 2)
    assert.equal(pendingSleeves().length, 1)
})

test('a run the admin STOPPED is not restarted from here — the sleeve waits for the next Start', async () => {
    const h = harness({ screened: ['AAA', 'BBB'] })
    await sourceSleeve(req(), h.deps)
    await h.settled(run([{ symbol: 'AAA', outcome: 'covered' }, { symbol: 'BBB', outcome: 'stopped' }], 'stopped'))
    assert.equal(h.starts.length, 1)
    assert.equal(h.posted.length, 0)
    assert.deepEqual(pendingSleeves()[0].outcomes, { AAA: 'covered' })   // a stopped name has no outcome yet
})

test('two runs can finish one sleeve — outcomes accumulate', async () => {
    const h = harness({ screened: ['AAA', 'BBB'] })
    await sourceSleeve(req(), h.deps)
    await h.settled(run([{ symbol: 'AAA', outcome: 'covered' }], 'stopped'))
    await h.settled(run([{ symbol: 'BBB', outcome: 'failed', reason: 'save_failed' }], 'done'))
    assert.equal(h.posted.length, 1)
    assert.match(h.posted[0].content, /1 of 2 screened names now in coverage — AAA; 1 failed to save/)
})

test('names that left the queue outside any run are closed as unresolved rather than waited on forever', async () => {
    // The run reports nothing queued (the rows were rejected by hand); the queue confirms BBB is gone.
    const h = harness({ screened: ['AAA', 'BBB'], startRun: () => ({ ok: false, reason: 'nothing_queued' }), queueRows: [] })
    await sourceSleeve(req(), h.deps)
    assert.equal(h.posted.length, 1)
    assert.deepEqual(h.posted[0].payload.unresolved, ['AAA', 'BBB'])
    assert.match(h.posted[0].content, /put none into coverage/)
    assert.equal(pendingSleeves().length, 0)
})

test('before its run starts, a sleeve frees its names\' dead claims (a run that died with its process left them in_research)', async () => {
    const h = harness({ screened: ['AAA', 'BBB'] })
    const freed = []
    h.deps.requeueStale = async (o) => { freed.push(o); return { ok: true, requeued: 1 } }
    await sourceSleeve(req(), h.deps)
    assert.equal(freed.length, 1)
    assert.deepEqual(freed[0].symbols, ['AAA', 'BBB'])
    assert.equal(freed[0].olderThanMs, STALE_CLAIM_MS)
    assert.equal(h.starts.length, 1)
})

test('a claim too young to call dead: the sleeve waits, and looks again once — freed then, its run starts', async () => {
    // LEU stranded in_research by a restart six minutes ago: nothing queued, no run, no reason on the claim.
    let rows = [{ symbol: 'AAA', status: 'in_research', reason: null }]
    let starts = 0
    const h = harness({ screened: ['AAA'], startRun: () => (++starts === 1 ? { ok: false, reason: 'nothing_queued' } : { ok: true, run: { id: 'run_2' } }) })
    h.deps.listQueue = async () => rows
    const timers = []
    h.deps.later = (fn, ms) => { timers.push({ fn, ms }) }
    await sourceSleeve(req(), h.deps)
    assert.equal(pendingSleeves().length, 1, 'held, not settled as unresolved')
    assert.equal(h.posted.length, 0)
    assert.equal(timers.length, 1)
    assert.ok(timers[0].ms > STALE_CLAIM_MS)
    rows = [{ symbol: 'AAA', status: 'queued', reason: null }]   // requeueStale freed it in the meantime
    await timers[0].fn()
    await new Promise(r => setImmediate(r))
    assert.equal(starts, 2, 'the recheck started the run')
})

test('a claim with a reason (a failed save, a stopped run) is the admin\'s — the sleeve closes it as unresolved', async () => {
    const h = harness({ screened: ['AAA'], startRun: () => ({ ok: false, reason: 'nothing_queued' }), queueRows: [{ symbol: 'AAA', status: 'in_research', reason: 'failed' }] })
    h.deps.later = () => assert.fail('no recheck for a decided claim')
    await sourceSleeve(req(), h.deps)
    assert.equal(h.posted.length, 1)
    assert.deepEqual(h.posted[0].payload.unresolved, ['AAA'])
    assert.equal(pendingSleeves().length, 0)
})

test('a name the analyst passed on lately is answered: counted as passed, not queued or researched again (2026-12-02)', async () => {
    const h = harness({ screened: ['AAA', 'PLUG'] })
    h.deps.recentPasses = async ({ symbols }) => new Set(symbols.filter(s => s === 'PLUG'))
    await sourceSleeve(req(), h.deps)
    assert.deepEqual(h.enqueued.map(e => e.symbol), ['AAA'])
    assert.deepEqual(h.starts[0].symbols, ['AAA'])
    assert.equal(pendingSleeves()[0].outcomes.PLUG, 'passed')
    await h.settled(run([{ symbol: 'AAA', outcome: 'covered' }]))
    assert.equal(h.posted.length, 1)
})

test('every new name passed on lately: nothing queued, no run, the sleeve settles at once with them as passed', async () => {
    const h = harness({ screened: ['PLUG'] })
    h.deps.recentPasses = async () => new Set(['PLUG'])
    const r = await sourceSleeve(req(), h.deps)
    assert.equal(r.reason, 'recently_passed')
    assert.equal(h.enqueued.length, 0)
    assert.equal(h.starts.length, 0)
    assert.equal(h.posted.length, 1)
    assert.equal(pendingSleeves().length, 0)
})

test('the passes unreadable: every name is queued as before', async () => {
    const h = harness({ screened: ['AAA', 'PLUG'] })
    h.deps.recentPasses = async () => null
    await sourceSleeve(req(), h.deps)
    assert.deepEqual(h.enqueued.map(e => e.symbol), ['AAA', 'PLUG'])
})

test('a name covered by hand between the screen and the turn (the run skipped it) counts as covered', () => {
    const card = buildSleeveSourced({ userId: 'u1', sector: 'Energy', school: null, symbols: ['XOM', 'CVX'], outcomes: { XOM: 'skipped', CVX: 'covered' }, alreadyCovered: 0 })
    assert.match(card.content, /2 of 2 screened names now in coverage — CVX, XOM/)
    assert.deepEqual(card.payload.covered, ['CVX'])
    assert.deepEqual(card.payload.skipped, ['XOM'])
    assert.equal(card.payload.inBook, 2)
})

test('the card needs a user and a sector', () => {
    assert.equal(buildSleeveSourced({ sector: 'Energy', symbols: [] }), null)
    assert.equal(buildSleeveSourced({ userId: 'u1', symbols: [] }), null)
})

// ── the house's long-term industries first (argus-on-pythia.md §3.5, Roy 2026-10-13: up to half) ──────────

import { houseFirst, HOUSE_POOL } from '../../services/sleeveSource.service.js'

const POOL = Array.from({ length: 30 }, (_, i) => `S${String(i).padStart(2, '0')}`)
// Every fifth symbol of the pool is in the house's industry 'H1'; the rest in 'X'.
const IND_OF = Object.fromEntries(POOL.map((s, i) => [s, i % 5 === 0 ? 'H1' : 'X']))

test('houseFirst: the house names lead, up to the cap; the screen fills the rest in its order', () => {
    const r = houseFirst(POOL, IND_OF, new Set(['H1']), { hits: 12, max: 6 })
    assert.deepEqual(r.house, ['S00', 'S05', 'S10', 'S15', 'S20', 'S25'])
    assert.equal(r.symbols.length, 12)
    assert.deepEqual(r.symbols.slice(0, 6), r.house)
    assert.deepEqual(r.symbols.slice(6), ['S01', 'S02', 'S03', 'S04', 'S06', 'S07'])
    const capped = houseFirst(POOL, IND_OF, new Set(['H1']), { hits: 12, max: 3 })
    assert.deepEqual(capped.house, ['S00', 'S05', 'S10'], 'the cap is a ceiling')
    const short = houseFirst(POOL.slice(0, 8), IND_OF, new Set(['H1']), { hits: 12, max: 6 })
    assert.deepEqual(short.house, ['S00', 'S05'], 'a short house list takes what it has')
    assert.equal(short.symbols.length, 8)
    assert.deepEqual(houseFirst(POOL, IND_OF, new Set(), { hits: 12, max: 6 }).symbols, POOL.slice(0, 12), 'no house: the screen as it was')
    assert.deepEqual(houseFirst(POOL, IND_OF, new Set(['H1']), { hits: 12, max: 0 }).house, [])
})

test('a sector the industry strategist rates long term: the screen widens, the house names lead, the card counts them', async () => {
    const h = harness({ screened: POOL, covered: ['S05'] })
    const filters = []
    h.deps.screen = async (f) => { filters.push(f); return POOL }
    h.deps.houseIndustries = async (sector) => { assert.equal(sector, 'Technology'); return [{ code: 'H1' }, { code: 'X', avoid: true }] }
    h.deps.industryOf = async () => IND_OF
    h.deps.houseMax = () => 6
    const res = await sourceSleeve(req(), h.deps)
    assert.equal(res.ok, true)
    assert.equal(filters[0].limit, HOUSE_POOL)
    assert.deepEqual(res.sleeve.house, ['S00', 'S10', 'S15', 'S20', 'S25'], 'a covered house name is in the book, not in the sleeve')
    assert.equal(res.sleeve.symbols.length + 1, SLEEVE_HITS, 'twelve screened, one already covered')
    assert.deepEqual(h.enqueued.slice(0, 5).map(e => e.symbol), ['S00', 'S10', 'S15', 'S20', 'S25'])
    await h.settled(run(res.sleeve.symbols.map(symbol => ({ symbol, outcome: 'covered' }))))
    const card = h.posted.at(-1)
    assert.match(card.content, /5 of the 11 came from the house's long-term industries/)
    assert.deepEqual(card.payload.house, ['S00', 'S10', 'S15', 'S20', 'S25'])
})

test('no house industries, or an unreadable list, or unreadable industries: the sleeve screens as before', async () => {
    for (const houseIndustries of [async () => [], async () => { throw new Error('db down') }]) {
        _resetSleeves()
        const h = harness({ screened: POOL })
        const filters = []
        h.deps.screen = async (f) => { filters.push(f); return POOL.slice(0, SLEEVE_HITS) }
        h.deps.houseIndustries = houseIndustries
        const res = await sourceSleeve(req(), h.deps)
        assert.equal(filters[0].limit, SLEEVE_HITS)
        assert.deepEqual(res.sleeve.house, [])
        assert.doesNotMatch(buildSleeveSourced({ ...res.sleeve, userId: 'u1', outcomes: {} })?.content ?? '', /house/)
    }
    _resetSleeves()
    const h = harness()
    h.deps.screen = async () => POOL
    h.deps.houseIndustries = async () => [{ code: 'H1' }]
    h.deps.industryOf = async () => { throw new Error('db down') }
    const res = await sourceSleeve(req(), h.deps)
    assert.deepEqual(res.sleeve.symbols, POOL.slice(0, SLEEVE_HITS), 'the wide screen is still cut to the sleeve, in its order')
    assert.deepEqual(res.sleeve.house, [])
})

test('an industry the house rates AVOID never leads a sleeve, even through a long-term theme (code review 2026-10-13)', async () => {
    const h = harness()
    const filters = []
    h.deps.screen = async (f) => { filters.push(f); return POOL.slice(0, f.limit) }
    h.deps.houseIndustries = async () => [{ code: 'H1', avoid: true }]
    h.deps.industryOf = async () => IND_OF
    const res = await sourceSleeve(req(), h.deps)
    assert.equal(filters[0].limit, SLEEVE_HITS, 'only an Avoid industry: no house list, the plain screen')
    assert.deepEqual(res.sleeve.house, [])
    assert.deepEqual(res.sleeve.symbols, POOL.slice(0, SLEEVE_HITS), 'its names still come through the screen in its order')
})

// ── settling into a session (unified-chat plan phase 5d) ─────────────────────

test('a sleeve sourced from a session settles into its chain — no card — when the hook takes it', async () => {
    const seen = []
    onSleeveSettled(async (sleeve, outcome) => { seen.push({ sleeve, outcome }); return true })
    try {
        const h = harness({ screened: ['AAA', 'BBB'], covered: ['AAA', 'BBB'] })   // all covered → settles at once
        await sourceSleeve(req({ sessionId: 'ses1' }), h.deps)
        assert.equal(h.posted.length, 0, 'no card — the session carries it')
        assert.equal(seen[0].sleeve.sessionId, 'ses1')
        assert.equal(seen[0].outcome.screened, 2)
    } finally { onSleeveSettled(null) }
})

test('the card is posted as today when the sleeve has no session, or the hook declines (the session is gone)', async () => {
    onSleeveSettled(async () => false)
    try {
        const declined = harness({ screened: ['AAA'], covered: ['AAA'] })
        await sourceSleeve(req({ sessionId: 'gone' }), declined.deps)
        assert.equal(declined.posted.length, 1)
        const plain = harness({ screened: ['AAA'], covered: ['AAA'] })
        await sourceSleeve(req(), plain.deps)
        assert.equal(plain.posted.length, 1)
    } finally { onSleeveSettled(null) }
})

test('sleeveOutcome is the one reading of a settled sleeve — skipped names count as covered', () => {
    const o = sleeveOutcome({ symbols: ['A', 'B', 'C', 'D'], outcomes: { A: 'covered', B: 'skipped', C: 'passed', D: 'unresolved' }, alreadyCovered: 1 })
    assert.deepEqual(o.covered, ['A', 'B'])
    assert.deepEqual(o.passed, ['C'])
    assert.deepEqual(o.unresolved, ['D'])
    assert.equal(o.screened, 5)
})

// ── an INDUSTRY sleeve (docs/design/atlas-industry-sleeves.md, Roy 2026-10-19) ──────────────────────────────────
// A sleeve is one GICS sub-industry, and its names come from the house's own GICS table — the screener does not know
// GICS names. The house's named companies first, the school's floor, at most twelve; a thin table is filled from the
// sector screen with ONLY this sub-industry's names.

const SEMIS = { code: '45301020', name: 'Semiconductors', sector: 'Information Technology' }
const row = (symbol, cap) => ({ symbol, market_cap: cap })
function industryHarness({ rows = [], named = [], screened = [], industryOf = {}, covered = [] } = {}) {
    const h = harness({ screened, covered })
    h.screens = []
    Object.assign(h.deps, {
        screen:            async (f) => { h.screens.push(f); return screened },
        subIndustry:       async (code) => (code === SEMIS.code ? SEMIS : null),
        industryCompanies: async () => rows,
        industryNamed:     async () => new Set(named),
        industryOf:        async () => industryOf,
    })
    return h
}

test('industryPick: the house-named first, then by size; under the school floor out; unknown size kept; twelve at most', () => {
    const rows = [row('NVDA', 4e12), row('AVGO', 1.5e12), row('TINY', 5e8), row('NOCAP'), row('MCHP', 4e10)]
    const out = industryPick(rows, new Set(['MCHP']), 'quality-value')
    assert.deepEqual(out.symbols, ['MCHP', 'NVDA', 'AVGO', 'NOCAP'])
    assert.deepEqual(out.house, ['MCHP'])
    const many = Array.from({ length: 30 }, (_, i) => row(`S${i}`, 1e11 - i))
    assert.equal(industryPick(many, new Set(), null).symbols.length, SLEEVE_HITS)
})

test('an industry sleeve sources from the GICS table — no screen — and carries the industry and its sector', async () => {
    const rows = ['NVDA', 'AVGO', 'MCHP', 'ADI', 'TXN'].map((s, i) => row(s, 1e12 - i))
    const h = industryHarness({ rows, named: ['ADI'], covered: ['NVDA'] })
    const out = await sourceSleeve({ userId: 'u1', industryCode: SEMIS.code, school: 'quality-value' }, h.deps)
    assert.equal(out.ok, true)
    assert.equal(h.screens.length, 0, 'enough names in the table — the screener is not asked')
    assert.deepEqual(out.sleeve.symbols, ['ADI', 'AVGO', 'MCHP', 'TXN'], 'named first, the covered one left out')
    assert.deepEqual([out.sleeve.industry, out.sleeve.industryCode, out.sleeve.sector], ['Semiconductors', SEMIS.code, 'Information Technology'])
    assert.equal(h.enqueued[0].context.industry, 'Semiconductors')
})

test('a thin table is filled from the sector screen — only names the table puts in THIS sub-industry', async () => {
    const h = industryHarness({
        rows: [row('NVDA', 4e12)],
        screened: ['AVGO', 'MSFT', 'ADI'],
        industryOf: { AVGO: SEMIS.code, MSFT: '45103020', ADI: SEMIS.code },
    })
    const out = await sourceSleeve({ userId: 'u1', industryCode: SEMIS.code }, h.deps)
    assert.equal(h.screens[0].sector, 'Technology', 'the screener\'s own sector name')
    assert.deepEqual(out.sleeve.symbols, ['NVDA', 'AVGO', 'ADI'])
})

test('an unknown industry code is refused before anything is screened or queued', async () => {
    const h = industryHarness()
    assert.equal((await sourceSleeve({ userId: 'u1', industryCode: '99999999' }, h.deps)).reason, 'industry_unknown')
    assert.equal(h.enqueued.length, 0)
})

test('the card names the industry, and counts the companies the house\'s assessment names', () => {
    const card = buildSleeveSourced({ id: 's1', userId: 'u1', sector: 'Information Technology', industry: 'Semiconductors', industryCode: SEMIS.code,
        school: 'quality-value', symbols: ['ADI', 'AVGO'], house: ['ADI'], outcomes: { ADI: 'covered', AVGO: 'covered' }, alreadyCovered: 0 })
    assert.match(card.content, /^Semiconductors sleeve sourced \(quality-value\)/)
    assert.match(card.content, /1 of the 2 are named in the house's assessment of the industry/)
    assert.equal(card.payload.industryCode, SEMIS.code)
})

test('an industry sleeve takes only names that trade: notes, preferreds, funds and thin lines out — the next one takes the slot', async () => {
    // BSQKZ was Block's notes in the GICS table (2026-10-19). The pool is read in order until twelve trade.
    const rows = ['BSQKZ', 'V', 'MA', 'FITB-PM', 'PYPL', 'THIN', 'FUND', 'GPN'].map((s, i) => row(s, 1e12 - i))
    const facts = {
        BSQKZ: { averageVolume: 1200, activelyTrading: true, fund: false },
        'FITB-PM': { averageVolume: 30_000, activelyTrading: true, fund: false },
        THIN: { averageVolume: 90_000, activelyTrading: true, fund: false },
        FUND: { averageVolume: 9e6, activelyTrading: true, fund: true },
    }
    const h = industryHarness({ rows, named: ['BSQKZ'] })
    h.deps.listingFacts = async (s) => facts[s] ?? { averageVolume: 5e6, activelyTrading: true, fund: false }
    const out = await sourceSleeve({ userId: 'u1', industryCode: SEMIS.code }, h.deps)
    assert.deepEqual(out.sleeve.symbols, ['V', 'MA', 'PYPL', 'GPN'])
    assert.deepEqual(out.sleeve.house, [], 'a named junk line is not a house name either')
})

test('a profile that cannot be read is not taken — unless NONE can be (the provider is down): then unchecked', async () => {
    const rows = ['AAA', 'BBB', 'CCC', 'DDD'].map((s, i) => row(s, 1e11 - i))
    const h = industryHarness({ rows })
    h.deps.listingFacts = async (s) => (s === 'BBB' ? null : { averageVolume: 2e6, activelyTrading: true, fund: false })
    assert.deepEqual((await sourceSleeve({ userId: 'u1', industryCode: SEMIS.code }, h.deps)).sleeve.symbols, ['AAA', 'CCC', 'DDD'])
    _resetSleeves()
    const down = industryHarness({ rows })
    down.deps.listingFacts = async () => { throw new Error('fmp down') }
    assert.deepEqual((await sourceSleeve({ userId: 'u1', industryCode: SEMIS.code }, down.deps)).sleeve.symbols, ['AAA', 'BBB', 'CCC', 'DDD'])
})

// ── NAMED names (atlas-on-network.md §4 P2, §6 5f): a name the user asked for, a theme's members ──

test('named names: researched as they are — no screen, the covered ones left out, even under passive', async () => {
    const { namedSymbols, NAMED_MAX } = await import('../../services/sleeveSource.service.js')
    let screened = 0
    const h = harness({ covered: ['CCJ'] })
    h.deps.screen = async () => { screened++; return ['ZZZ'] }
    const r = await sourceSleeve({ userId: 'u1', symbols: ['oklo', 'CCJ', 'smr', 'OKLO'], note: 'nuclear power theme', school: 'passive' }, h.deps)
    assert.equal(r.ok, true)
    assert.equal(screened, 0, 'never screened')
    assert.deepEqual(h.enqueued.map(e => e.symbol), ['OKLO', 'SMR'])
    assert.equal(r.sleeve.alreadyCovered, 1)
    assert.equal(r.sleeve.industry, 'nuclear power theme', 'the note names it on the card')
    assert.equal(h.starts.at(-1)?.userId, 'u1', "named names are the USER's run — booked to them (Roy, 2026-12-02), never the house's")
    assert.deepEqual(namedSymbols(['brk.b', 'BF-B', '1bad', '', 'x'.repeat(12), null]), ['BRK.B', 'BF-B'])
    assert.equal(namedSymbols(Array.from({ length: NAMED_MAX + 5 }, (_, i) => `S${i}`)).length, NAMED_MAX)
    assert.deepEqual(namedSymbols('NVDA'), [], 'a list only')
})

test('named names already covered: nothing queued, the card at once', async () => {
    const h = harness({ covered: ['NVDA'] })
    const r = await sourceSleeve({ userId: 'u1', symbols: ['NVDA'] }, h.deps)
    assert.equal(r.reason, 'all_covered')
    assert.equal(h.enqueued.length, 0)
})

test('a named request gets its card too — no sector needed, named by its note, "named" not "screened"', () => {
    const base = { userId: 'u1', named: true, sector: null, industry: 'nuclear power theme', symbols: ['OKLO', 'SMR'], alreadyCovered: 0, outcomes: { OKLO: 'covered', SMR: 'passed' } }
    const card = buildSleeveSourced(base)
    assert.ok(card, 'the card goes out')
    assert.match(card.content, /^nuclear power theme sleeve sourced: 1 of 2 named names now in coverage — OKLO; 1 passed on/)
    assert.match(buildSleeveSourced({ ...base, industry: null }).content, /^The names you asked for sleeve/)
    assert.equal(buildSleeveSourced({ ...base, named: false }), null, 'an unnamed sleeve still needs its sector')
})

test('isFreshPass: a pass for a reason that means "researched, and passed", within the window — the one rule', async () => {
    const { isFreshPass, PASS_FRESH_DAYS } = await import('../../services/researchQueue.service.js')
    const now = Date.parse('2026-12-02T12:00:00Z')
    const day = 86_400_000
    const row = (over) => ({ status: 'rejected', reason: 'no_edge', updated_at: new Date(now - day).toISOString(), ...over })
    assert.equal(isFreshPass(row(), now), true)
    assert.equal(isFreshPass(row({ reason: 'failed' }), now), false, 'a failure is not an answer')
    assert.equal(isFreshPass(row({ status: 'done' }), now), false)
    assert.equal(isFreshPass(row({ updated_at: new Date(now - (PASS_FRESH_DAYS + 1) * day).toISOString() }), now), false, 'stale')
})

test('sleevesOut: a session\'s sleeve counts from the first line of sourcing until it settles — a build waits on it (2026-12-02)', async () => {
    const { sleevesOut } = await import('../../services/sleeveSource.service.js')
    let gate
    const h = harness({ screened: ['AAA'] })
    h.deps.screen = () => new Promise(r => { gate = () => r(['AAA']) })
    const p = sourceSleeve(req({ sessionId: 'ses1' }), h.deps)
    assert.equal(sleevesOut('ses1'), 1, 'out while it is still being screened')
    assert.equal(sleevesOut('other'), 0)
    while (!gate) await new Promise(r => setImmediate(r))
    assert.equal(sleevesOut('ses1'), 1, 'still out while the screen runs')
    gate(); await p
    assert.equal(sleevesOut('ses1'), 1, 'pending on its run')
    await h.settled(run([{ symbol: 'AAA', outcome: 'covered' }]))
    assert.equal(sleevesOut('ses1'), 0, 'settled')
    const h2 = harness({ screened: ['AAA'], covered: ['AAA'] })
    await sourceSleeve(req({ sessionId: 'ses2' }), h2.deps)
    assert.equal(sleevesOut('ses2'), 0, 'all covered: settled at once')
    await sourceSleeve(req({ sessionId: 'ses3', sector: null }), h2.deps)
    assert.equal(sleevesOut('ses3'), 0, 'refused: released')
})
