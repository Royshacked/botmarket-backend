import { test } from 'node:test'
import assert from 'node:assert/strict'

import { runTrade, openingText, translateDraft, savedLine, eventRefusal, _resetBusy, RUN_MODEL } from '../../services/prometheus/run.js'
import { RUN_TOOL_SPECS } from '../../services/prometheus/tools.js'

// One run of Prometheus on one company (prometheus-company-layer.md §2–§6; step 5) — the model scripted.

const TODAY = '2026-12-04'
const NODES = [{ node_id: 'n_fed', question: 'Does the Fed cut by June 2027?', status: 'live', resolve_by: '2027-06-30', given: null, options: [{ key: 'cut', label: 'cut', p: 0.6, moves: 'up', size: 'small' }, { key: 'hold', label: 'hold', p: 0.4, moves: 'none', size: 'none' }] }]
const STATE = { symbol: 'ACME', name: 'Acme', as_of: TODAY, price: 100, sigma: { swing: 0.1 }, illiquid: false, baskets: [], above: [], company: { up: [], down: [], about: [] },
    calendar: [], street: null, facts: null, past: { live: null, calls: [] }, gaps: [], network: null, nodes: NODES, input: { price: 100, paths: [{ node_id: 'n_fed', option: 'cut', p: 0.6, effect: 1 }], calendar: [] } }
const BASE = { price: 100, fwd: { pe: 5, ev_sales: 1e10, ev_ebitda: null }, fwd_label: 'next 12 months', shares: 1e9, net_debt: 0 }

const QUESTION = { question: 'Does the FDA approve Acme\'s lead drug by 2027-06-30?', decided_by: '2027-06-30', source: 'the FDA', asks: 'event', as_today: 'rejected', why: 'half the value',
    options: [{ key: 'approved', label: 'approved', p: 0.7, moves: 'up', size: 'large', starts: 'now', lasts: 'years', watch: 'a positive panel' }, { key: 'rejected', label: 'rejected', p: 0.3, moves: 'none', watch: 'a delayed inspection' }] }
const fx = (node_id, option, on, by) => ({ node_id, option, on, mode: 'adds', by, why: 'what it does to earnings' })
const draft = (up = { node_id: 'pq1', option: 'approved' }, over = {}, down = { node_id: 'pq1', option: 'rejected' }) => ({
    horizons: [{ ends_on: '2027-07-15', decided_by: 'the FDA decision', conviction: 'medium', breaks: 'a rejection', effects: [
        fx(up.node_id, up.option, 'eps', 30), fx(down.node_id, down.option, 'eps', -10)] }],
    questions: ['pq1', 'n_fed'], why: 'approval is likelier than the price says', story: 'Acme waits on the FDA.', searched: 'its filings and news', ...over,
})

/** The network's worlds now: its question, and his once committed (as the commit names them). */
const worldsOf = (committed) => () => ({
    week: TODAY,
    questions: [{ id: 'n_fed', by: '2027-06-30', after: null, answers: [{ key: 'cut', label: 'cut' }, { key: 'hold', label: 'hold' }] },
        ...committed.map((q, i) => ({ id: `node_new${i + 1}`, by: q.decided_by, after: null, answers: q.options.map(o => ({ key: o.key, label: o.label })) }))],
    odds: new Map([['n_fed', { p: { cut: 0.6, hold: 0.4 } }], ...committed.map((q, i) => [`node_new${i + 1}`, { p: Object.fromEntries(q.options.map(o => [o.key, o.p])) }])]),
    influences: [],
})

function deps(script, over = {}) {
    const saved = [], committed = [], usage = []
    return {
        saved, committed, usage,
        worlds: async () => worldsOf(committed)(),
        state: async () => STATE,
        base: async () => BASE,
        commit: async (pending) => {
            committed.push(...pending)
            const nodes = pending.map((q, i) => ({ node_id: `node_new${i + 1}`, question: q.question, status: 'live', resolve_by: q.decided_by, given: null, options: q.options.map(o => ({ key: o.key, label: o.label, p: o.p, moves: o.moves, size: o.size })) }))
            return { ok: true, idOf: new Map(pending.map((q, i) => [q.id, `node_new${i + 1}`])), nodes, dropped: [], cost_usd: 0.02 }
        },
        save: async (t) => { saved.push(t); return { ok: true, value: t } },
        stream: async ({ toolHandlers, tools, promptOrMessages, onUsage }) => {
            assert.deepEqual(tools, RUN_TOOL_SPECS)
            assert.match(promptOrMessages[0].content, /COMPANY: ACME/)
            onUsage({ input_tokens: 1000, output_tokens: 100 }, RUN_MODEL)
            const said = []
            for (const [name, args] of script) said.push(await toolHandlers[name](args))
            usage.push(said)
            return 'Done.'
        },
        system: () => 'system',
        payer: async () => null,
        record: async () => {},
        now: () => new Date(`${TODAY}T10:00:00Z`),
        ...over,
    }
}

test('a run: he writes a question, a refused hand-in is fixed, the trade saved on the network\'s ids', async () => {
    _resetBusy()
    const d = deps([
        ['write_question', QUESTION],
        ['submit_trade', draft({ node_id: 'pq9', option: 'approved' })],
        ['submit_trade', draft()],
        ['submit_trade', draft()],
    ])
    const r = await runTrade('acme', { trigger: { kind: 'named' } }, d)
    assert.equal(r.ok, true, r.reason)
    const said = d.usage[0]
    assert.match(said[0], /Written .* pq1/)
    assert.match(said[1], /^Refused: .*pq9/)
    assert.match(said[2], /^Saved: ACME/)
    assert.match(said[3], /Already saved/)
    assert.equal(d.committed.length, 1, 'his question committed once')
    const t = d.saved[0]
    assert.equal(t.symbol, 'ACME')
    assert.equal(t.trigger.kind, 'named')
    assert.equal(t.prev, null)
    assert.equal(t.model, RUN_MODEL)
    assert.deepEqual(t.horizons[0].effects.map(e => e.node_id), ['node_new1', 'node_new1'])
    assert.ok(t.horizons[0].worlds, 'priced on the worlds')
    assert.deepEqual(t.questions, ['node_new1', 'n_fed'])
    assert.ok(t.horizons[0].pt / 118 > 0.95 && t.horizons[0].pt / 118 < 1.08, `pt ${t.horizons[0].pt}`)   // 0.7 × 130 + 0.3 × 90 on the market's path
    assert.deepEqual(r.questions, ['node_new1'])
    assert.ok(r.cost_usd > 0)
})

test('a run that hands in nothing fails, saying so; one already running on the name is refused', async () => {
    _resetBusy()
    const none = await runTrade('ACME', {}, deps([]))
    assert.equal(none.ok, false)
    assert.match(none.reason, /handed in no trade/)
    let release
    const slow = deps([], { stream: () => new Promise(r => { release = r }) })
    const first = runTrade('ACME', {}, slow)
    await new Promise(r => setTimeout(r, 5))
    assert.equal((await runTrade('ACME', {}, deps([]))).reason, 'busy')
    release('')
    await first
    assert.equal((await runTrade('ACME', {}, deps([]))).reason, 'he handed in no trade', 'free again')
})

/** A draft resting on the network's question only. */
const onNetwork = () => draft({ node_id: 'n_fed', option: 'cut' }, { questions: ['n_fed'] }, { node_id: 'n_fed', option: 'hold' })

test('a revision needs a live trade; it revises it (prev); a stale save ends the run', async () => {
    _resetBusy()
    assert.match((await runTrade('ACME', { trigger: { kind: 'max_age' } }, deps([]))).reason, /needs a live trade/)
    const live = { id: 'trd_00000000-0000-0000-0000-000000000001', made_at: '2026-11-01T00:00:00Z', why: 'x', horizons: [] }
    const withLive = { state: async () => ({ ...STATE, past: { live, calls: [] } }) }
    const d = deps([['submit_trade', onNetwork()]], withLive)
    const r = await runTrade('ACME', { trigger: { kind: 'max_age', detail: '30 days' } }, d)
    assert.equal(r.ok, true, r.reason)
    assert.equal(d.saved[0].prev, live.id)
    assert.equal(d.committed.length, 0, 'no question of his this time')
    const stale = deps([['submit_trade', onNetwork()]],
        { ...withLive, save: async () => ({ ok: false, reason: 'stale: the live trade on ACME is trd_x' }) })
    const s = await runTrade('ACME', { trigger: { kind: 'max_age' } }, stale)
    assert.equal(s.ok, false)
    assert.match(s.reason, /stale/)
})

test('a name the house cannot read, or a model that breaks off, fails without throwing', async () => {
    _resetBusy()
    assert.match((await runTrade('ACME', {}, deps([], { state: async () => null }))).reason, /cannot read/)
    assert.match((await runTrade('ACME', {}, deps([], { stream: async () => { throw new Error('502') } }))).reason, /broke off: 502/)
    assert.match((await runTrade('ACME', { trigger: { kind: 'nope' } }, deps([]))).reason, /unknown trigger/)
})

test('the opening: why, what the caller says, what changed, the base, the state', () => {
    const t = openingText({ state: STATE, trigger: { kind: 'asked' }, context: 'is ACME good for investment?', changes: '- a print was dated', base: BASE, today: TODAY })
    assert.match(t, /A user asked the forecast/)
    assert.match(t, /WHAT THE CALLER SAYS: is ACME good/)
    assert.match(t, /WHAT CHANGED SINCE YOUR LAST TRADE:\n- a print was dated/)
    assert.match(t, /EPS 5/)
    assert.match(t, /# ACME — Acme/)
    assert.match(openingText({ state: STATE, trigger: { kind: 'adverse_move', detail: '2σ against' }, base: BASE, today: TODAY }), /A revision of your live trade: adverse move. 2σ against/)
})

test('the draft\'s pq ids become the network\'s; the saved line', () => {
    const t = translateDraft(draft(), new Map([['pq1', 'node_x']]))
    assert.deepEqual(t.questions, ['node_x', 'n_fed'])
    assert.equal(t.horizons[0].effects[1].node_id, 'node_x')
    assert.match(savedLine({ symbol: 'ACME', has_trade: true, horizons: [{ ends_on: '2027-07-15', verdict: 'buy', pt: 120 }, { ends_on: '2028-01-01', verdict: 'hold', pt: null }] }), /2027-07-15 BUY PT \$120 · 2028-01-01 HOLD \(quiet\)/)
})

test('the opening carries no report or follow-up block: the next results are the network\'s own question (2026-12-13)', () => {
    const t = openingText({ state: STATE, trigger: { kind: 'named' }, base: BASE, today: TODAY })
    assert.doesNotMatch(t, /THE NEXT REPORT|OPEN ANSWERS|price_eps|end_branch/)
})

test('eventRefusal: every event names a live question or one he wrote; translateDraft carries the events into the network ids', () => {
    const draft = { events: [{ what: 'the FDA decision', kind: 'fda', on: '2027-01-15', question: 'N1' }, { what: 'the deal', kind: 'deal', by: '2027-06-30', question: 'pq1' }] }
    const handles = { id: (h) => (h === 'N1' ? 'n_fda' : null) }
    const t = translateDraft(draft, new Map(), handles)
    assert.deepEqual(t.events.map(e => e.question), ['n_fda', 'pq1'])
    assert.equal(eventRefusal({ draft: t, nodes: [{ node_id: 'n_fda', status: 'live' }], pending: [{ id: 'pq1' }] }), null)
    assert.match(eventRefusal({ draft: t, nodes: [{ node_id: 'n_fda', status: 'live' }] }), /the event "the deal" names pq1, which is not a live question/)
    assert.match(eventRefusal({ draft: t, nodes: [{ node_id: 'n_fda', status: 'resolved' }], pending: [{ id: 'pq1' }] }), /names n_fda/)
    assert.equal(translateDraft({ questions: [] }, new Map()).events, undefined, 'no events: none added')
})
