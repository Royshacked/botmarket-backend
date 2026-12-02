// A BOOK'S SPLIT (services/bookSplit.service.js; atlas-on-network.md §10 step 3): the core vs the network-led part from the
// mandate's horizon, the tactical part scaled by the network's record (in test × 1.0 — Roy, 2026-12-01; failing × 0.5).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeHorizon, recordOf, bookSplit, splitSection, networkRecord, splitFor, _setDeps, _resetKept, HORIZONS, MIN_GRADED_WEEKS, RECORD_KEEP_MS, RECORD_RETRY_MS } from '../../services/bookSplit.service.js'
import { portfolioQuestions } from '../../services/desks/questions.js'
import { portfolioAgentService } from '../../services/agents/portfolio.agent.service.js'

test('normalizeHorizon: the card\'s labels, the old words, phrases — unknown is null', () => {
    const cases = {
        'Under a year': 'under_1y', '1–3 years': '1_3y', '1-3 years': '1_3y', '3–10 years': '3_10y', '10 years or more': '10y_plus', '10y_plus': '10y_plus',
        tactical: 'under_1y', swing: 'under_1y', strategic: '3_10y', 'a few months': 'under_1y', '2 years': '1_3y', '3 years': '1_3y',
        '5 years': '3_10y', '10 years': '10y_plus', '20+ years': '10y_plus', 'until I retire': '10y_plus', 'long term': '3_10y',
        // The Milestone A review's misreads: a range by its upper end, months as years, number words, "short" as a word.
        '5-10 years': '3_10y', '3 to 10 years': '3_10y', '18 months': '1_3y', '12-24 months': '1_3y', '6 months': 'under_1y',
        'one to three years': '1_3y', 'shortfall-sensitive retirement': '10y_plus', 'short-term': 'under_1y', 'medium term': '1_3y',
    }
    for (const [h, want] of Object.entries(cases)) assert.equal(normalizeHorizon(h), want, h)
    for (const h of [null, '', 'whenever', 42]) assert.equal(normalizeHorizon(h), null, String(h))
})

test('recordOf: passing by the declared rule; failing only on graded evidence; a check failing for want of data is in test', () => {
    assert.equal(recordOf(null), 'in_test')
    assert.equal(recordOf({ verdict: { pass: true } }), 'passing')
    // Today's scorecard (2026-12-01): two questions, nothing graded — every check false, still in test.
    assert.equal(recordOf({ verdict: { pass: false }, nodes: { all: { questions: 2, brier: 0.243, equal_odds: 0.238 } }, industries: { m6: { n: 0 } } }), 'in_test')
    assert.equal(recordOf({ verdict: { pass: false }, nodes: { all: { questions: 150, brier: 0.26, equal_odds: 0.25 } } }), 'failing', 'worse than equal odds on enough questions')
    assert.equal(recordOf({ verdict: { pass: false }, nodes: { all: { questions: 150, brier: 0.2, equal_odds: 0.25 } }, industries: { m6: { n: MIN_GRADED_WEEKS, mean: -0.01 } } }), 'failing')
    assert.equal(recordOf({ verdict: { pass: false }, nodes: { all: { questions: 150, brier: 0.2, equal_odds: 0.25 } }, industries: { m6: { n: MIN_GRADED_WEEKS - 1, mean: -0.01 } } }), 'in_test', 'too few weeks to call it')
    assert.equal(recordOf({ verdict: { pass: false }, industries: { m6: { n: 30, mean: 0.004, t: 1.1 } } }), 'in_test', 'positive but not yet significant')
})

test('bookSplit: the horizon sets the shares; the record scales the tactical part; the core takes the rest', () => {
    assert.deepEqual(bookSplit({ horizon: '10 years or more' }), { horizon: '10y_plus', label: '10 years or more', window: 'far', core: 0.8, tactical: 0.2, factor: 1, record: 'in_test', record_read: true })
    assert.equal(bookSplit({ horizon: 'swing' }).tactical, 0.8)
    assert.equal(bookSplit({ horizon: 'swing' }).window, 'near')
    assert.deepEqual([bookSplit({ horizon: '1–3 years' }).core, bookSplit({ horizon: '3–10 years' }).core], [0.5, 0.65])
    const failing = bookSplit({ horizon: '10 years or more', record: 'failing' })
    assert.deepEqual([failing.core, failing.tactical, failing.factor], [0.9, 0.1, 0.5])
    assert.equal(bookSplit({ horizon: 'swing', record: 'failing' }).tactical, 0.4)
    assert.equal(bookSplit({ horizon: 'whenever' }), null)
    for (const h of Object.values(HORIZONS)) assert.ok(h.core > 0 && h.core < 1)
})

test('splitSection: the numbers, why, which tool feeds each part and on which window; an unread record is said', () => {
    const t = splitSection(bookSplit({ horizon: '10 years or more' }))
    assert.match(t, /use these numbers, never set your own/)
    assert.match(t, /Core 80% · tactical 20% — a 10 years or more book; the network is in its forward test/)
    assert.match(t, /get_long_run_returns/)
    assert.match(t, /window "far"/)
    assert.doesNotMatch(t, /could not be read/)
    assert.match(splitSection(bookSplit({ horizon: 'swing', record: 'failing' })), /Core 60% · tactical 40%[\s\S]*graded and failing — half its share[\s\S]*window "near"/)
    assert.match(splitSection(bookSplit({ horizon: 'swing', recordRead: false })), /could not be read in time/)
    assert.equal(splitSection(null), null)
})

beforeEach(() => _resetKept())

test('networkRecord: read once and kept; a slow read waits only so long, then the last record or "not read"', async () => {
    let now = 0, reads = 0
    _setDeps({ now: () => now, card: async () => { reads++; return { verdict: { pass: true } } } })
    assert.deepEqual(await networkRecord(), { record: 'passing', read: true })
    await networkRecord()
    assert.equal(reads, 1, 'kept')
    now += RECORD_KEEP_MS + 1
    // The next read hangs: the turn does not — it uses the last kept record.
    _setDeps({ card: () => new Promise(() => {}) })
    assert.deepEqual(await networkRecord({ waitMs: 20 }), { record: 'passing', read: true })
    _resetKept()
    assert.deepEqual(await networkRecord({ waitMs: 20 }), { record: 'in_test', read: false }, 'nothing kept yet')
})

test('networkRecord: a failed read keeps the last record, or none; never throws', async () => {
    let now = 0
    _setDeps({ now: () => now, card: async () => ({ verdict: { pass: false }, nodes: { all: { questions: 200, brier: 0.3, equal_odds: 0.25 } } }) })
    assert.equal((await networkRecord()).record, 'failing')
    now += RECORD_KEEP_MS + 1
    _setDeps({ card: async () => { throw new Error('db down') } })
    assert.deepEqual(await networkRecord(), { record: 'failing', read: true })
    _resetKept()
    let reads = 0
    _setDeps({ card: async () => { reads++; throw new Error('db down') } })
    assert.deepEqual(await networkRecord({ waitMs: 50 }), { record: 'in_test', read: false })
    await new Promise(r => setTimeout(r, 5))
    assert.deepEqual(await networkRecord({ waitMs: 50 }), { record: 'in_test', read: false })
    assert.equal(reads, 1, 'a failed read is not retried on the next turn')
    now += RECORD_RETRY_MS + 1
    await networkRecord({ waitMs: 50 })
    assert.equal(reads, 2, '…only after the retry wait')
})

test('splitFor: a mandate\'s split with the kept record; no mandate or no known horizon is none', async () => {
    _setDeps({ now: () => 0, card: async () => ({ verdict: { pass: false } }) })
    assert.equal((await splitFor({ horizon: '3–10 years' })).core, 0.65)
    assert.equal(await splitFor(null), null)
    assert.equal(await splitFor({ objective: 'growth' }), null)
    assert.equal(await splitFor({ horizon: 'whenever' }), null)
})

test('the mandate card asks the four horizons', () => {
    const q = portfolioQuestions().find(x => x.id === 'horizon')
    assert.deepEqual(q.options.map(o => o.label), ['Under a year', '1–3 years', '3–10 years', '10 years or more'])
    for (const o of q.options) assert.ok(normalizeHorizon(o.label), o.label)
})

test('Atlas\'s turn carries THE BOOK\'S SPLIT after the school, from the seam; none without a mandate', async () => {
    const seen = {}
    const _run = async (bag) => { Object.assign(seen, bag); return 'ok' }
    const text = () => (Array.isArray(seen.systemPrompt) ? seen.systemPrompt.map(b => b.text).join('') : seen.systemPrompt)
    await portfolioAgentService.chatStream({ messages: [{ role: 'user', content: 'go' }], mandate: { objective: 'growth', horizon: '10 years or more' }, _run,
        _venueSection: async () => null, _splitFor: async (m) => bookSplit({ horizon: m.horizon }) })
    // The block's own heading ("THE BOOK'S SPLIT" alone also appears in the static prompt's horizon line).
    const HEAD = "THE BOOK'S SPLIT (computed by code"
    assert.match(text(), /THE BOOK'S SPLIT \(computed by code[\s\S]*Core 80% · tactical 20%/)
    assert.ok(text().indexOf(HEAD) > text().indexOf('INVESTMENT MANDATE (already'), 'after the mandate')
    assert.ok(text().indexOf(HEAD) > text().indexOf('INVESTMENT SCHOOL', text().indexOf('INVESTMENT MANDATE (already')), 'after the school')
    await portfolioAgentService.chatStream({ messages: [{ role: 'user', content: 'go' }], _run, _venueSection: async () => null, _splitFor: async () => null })
    assert.ok(!text().includes(HEAD))
})
