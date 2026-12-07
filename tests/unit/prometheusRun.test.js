import { test } from 'node:test'
import assert from 'node:assert/strict'

import { runTrade, openingText, translateDraft, savedLine, reportRefusal, eventRefusal, _resetBusy, RUN_MODEL } from '../../services/prometheus/run.js'
import { RUN_TOOL_SPECS } from '../../services/prometheus/tools.js'
import { _setParams } from '../../services/situation/calibration.js'

// One run of Prometheus on one company (prometheus-company-layer.md §2–§6; step 5) — the model scripted.

const TODAY = '2026-12-04'
const NODES = [{ node_id: 'n_fed', question: 'Does the Fed cut by June 2027?', status: 'live', resolve_by: '2027-06-30', options: [{ key: 'cut', label: 'cut', p: 0.6, effects: [] }, { key: 'hold', label: 'hold', p: 0.4, effects: [] }] }]
const STATE = { symbol: 'ACME', name: 'Acme', as_of: TODAY, price: 100, sigma: { swing: 0.1 }, illiquid: false, baskets: [], above: [], company: { up: [], down: [], about: [] },
    calendar: [], street: null, facts: null, past: { live: null, calls: [] }, gaps: [], network: null, input: { price: 100, paths: [{ node_id: 'n_fed', option: 'cut', p: 0.6, effect: 1 }], calendar: [] } }
const BASE = { price: 100, fwd: { pe: 5, ev_sales: 1e10, ev_ebitda: null }, fwd_label: 'next 12 months', shares: 1e9, net_debt: 0 }

const QUESTION = { question: 'Does the FDA approve Acme\'s lead drug by 2027-06-30?', decided_by: '2027-06-30', source: 'the FDA', about: ['ACME'], why: 'half the value',
    options: [{ key: 'approved', label: 'approved', p: 0.7, watch: 'a positive panel', ends: 'e' }, { key: 'rejected', label: 'rejected', p: 0.3, watch: 'a delayed inspection', ends: 'e' }] }
const draft = (answersUp = [{ node_id: 'pq1', option: 'approved' }], over = {}) => ({
    horizons: [{ ends_on: '2027-07-15', decided_by: 'the FDA decision', conviction: 'medium', breaks: 'a rejection', scenarios: [
        { key: 'approval', label: 'approved, earnings ramp', direction: 'up', p: 0.6, answers: answersUp, forward_metric: 6.5, multiple: 22 },
        { key: 'rejection', label: 'rejected', direction: 'down', p: 0.3, answers: [{ node_id: 'pq1', option: 'rejected' }], forward_metric: 4, multiple: 15 },
        { key: 'rest', label: 'the rest', direction: 'flat', p: 0.1, answers: [] }] }],
    questions: ['pq1', 'n_fed'], why: 'approval is likelier than the price says', story: 'Acme waits on the FDA.', searched: 'its filings and news', ...over,
})

function deps(script, over = {}) {
    const saved = [], committed = [], usage = []
    return {
        saved, committed, usage,
        state: async () => STATE,
        head: async () => ({ nodes: NODES }),
        cnodes: async () => [],
        base: async () => BASE,
        calibration: async () => null,
        commit: async (pending) => {
            committed.push(...pending)
            const nodes = pending.map((q, i) => ({ node_id: `node_new${i + 1}`, question: q.question, status: 'live', part: 'pro:ACME', resolve_by: q.decided_by, about: q.about, options: q.options.map(o => ({ key: o.key, label: o.label, p: o.p })) }))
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
    _resetBusy(); _setParams('prometheus', null)
    const d = deps([
        ['write_question', QUESTION],
        ['submit_trade', draft([{ node_id: 'pq9', option: 'approved' }])],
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
    assert.deepEqual(t.horizons[0].scenarios[0].answers, [{ node_id: 'node_new1', option: 'approved', p: 0.7 }])
    assert.deepEqual(t.questions, ['node_new1', 'n_fed'])
    assert.equal(t.horizons[0].pt, Math.round((0.6 * 143 + 0.3 * 60 + 0.1 * 100) * 100) / 100)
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
const onNetwork = () => { const d = draft([{ node_id: 'n_fed', option: 'cut' }], { questions: ['n_fed'] }); d.horizons[0].scenarios[1].answers = [{ node_id: 'n_fed', option: 'hold' }]; return d }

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
    assert.equal(t.horizons[0].scenarios[1].answers[0].node_id, 'node_x')
    assert.match(savedLine({ symbol: 'ACME', has_trade: true, horizons: [{ ends_on: '2027-07-15', verdict: 'buy', pt: 120 }, { ends_on: '2028-01-01', verdict: 'hold', pt: null }] }), /2027-07-15 BUY PT \$120 · 2028-01-01 HOLD \(quiet\)/)
})

test('the report (state-chain §11.2): code writes its EPS question, he prices it; no story question → refused', async () => {
    _resetBusy(); _setParams('prometheus', null)
    const STORY = { ...QUESTION, question: 'Does Acme\'s December report show the lead drug\'s launch orders above plan?', decided_by: '2026-12-15', source: 'Acme\'s release', options: [{ key: 'above', label: 'above plan', p: 0.5, watch: 'orders', ends: 'e' }, { key: 'not', label: 'not', p: 0.5, watch: 'orders', ends: 'e' }] }
    const withStory = (d) => ({ ...d, questions: [...d.questions, 'pq2'] })
    // The script is set after (the stream reads it through `d`).
    const d = deps([], { report: async () => ({ date: '2026-12-10', estimate: 1.2 }),
        stream: async ({ toolHandlers, promptOrMessages }) => {
            assert.match(promptOrMessages[0].content, /THE NEXT REPORT: 2026-12-10 \(consensus EPS \$1\.2\)/)
            assert.match(promptOrMessages[0].content, /Price it with price_eps/)
            assert.match(promptOrMessages[0].content, /NO story question/)
            const said = []
            for (const [name, args] of d.script) said.push(await toolHandlers[name](args))
            d.usage.push(said)
            return 'Done.'
        } })
    d.script = [
        ['write_question', QUESTION],
        ['submit_trade', draft()],
        ['price_eps', { beats: 0.6, in_line: 0.3, misses: 0.2, why: 'x' }],
        ['price_eps', { beats: 0.6, in_line: 0.25, misses: 0.15, why: 'beats 6 of 8' }],
        ['submit_trade', draft()],
        ['write_question', STORY],
        ['submit_trade', withStory(draft())],
        // The EPS question's answers at 20%+ need a follow-up or an end (one-source.md §2.6): misses (15%) does not.
        ['end_branch', { ends: [{ question: 'pq_eps', option: 'beats', why: 'the story question carries what follows' }, { question: 'pq_eps', option: 'nope', why: 'x' }] }],
        ['end_branch', { ends: [{ question: 'pq_eps', option: 'in_line', why: 'nothing further before the horizon' }] }],
        ['end_branch', {}],
        ['submit_trade', withStory(draft())],
    ]
    const r = await runTrade('ACME', {}, d)
    assert.equal(r.ok, true, r.reason)
    const said = d.usage[0]
    assert.match(said[6], /^Refused: every answer of your questions at 20% or more .* open: pq_eps .*→ beats \(60%\); pq_eps .*→ in_line \(25%\)$/)
    assert.match(said[7], /^Ended: pq_eps \/ beats.*\nNot ended: pq_eps has no answer nope/)
    assert.match(said[8], /^Ended: pq_eps \/ in_line/)
    assert.match(said[9], /^Not ended: give ends/)
    assert.match(said[10], /^Saved/)
    assert.deepEqual(d.committed.find(q => q.id === 'pq_eps').options.map(o => o.ends ?? null), ['the story question carries what follows', 'nothing further before the horizon', null])
    assert.match(said[1], /^Refused: .*price its EPS question first/)
    assert.match(said[2], /^Not priced: .*sum to 1\.100/)
    assert.match(said[3], /^Priced .*pq_eps/)
    assert.match(said[4], /^Refused: .*no story question/)
    const eps = d.committed.find(q => q.id === 'pq_eps')
    assert.equal(eps.eps.earnings.kind, 'eps')
    assert.equal(eps.eps.earnings.report_on, '2026-12-10')
    assert.deepEqual(eps.options.map(o => o.p), [0.6, 0.25, 0.15])
    assert.equal(eps.decided_by, '2026-12-17', 'due a week after the report')
})

test("the report asked AS WRITTEN: a story question the network wrote past the report's days is refused after the commit", async () => {
    _resetBusy(); _setParams('prometheus', null)
    const STORY = { ...QUESTION, question: "Does Acme's December report show the lead drug's launch orders above plan?", decided_by: '2026-12-15', source: "Acme's release", options: [{ key: 'above', label: 'above plan', p: 0.5, watch: 'orders', ends: 'e' }, { key: 'not', label: 'not', p: 0.5, watch: 'orders', ends: 'e' }] }
    const d = deps([], { report: async () => ({ date: '2026-12-10', estimate: null }),
        // The network decides it on a later day (hung under a question due in March).
        commit: async (pending) => ({ ok: true, idOf: new Map(pending.map((q, i) => [q.id, `node_new${i + 1}`])), nodes: pending.map((q, i) => ({ node_id: `node_new${i + 1}`, question: q.question, status: 'live', part: 'pro:ACME', resolve_by: '2027-03-31', options: q.options.map(o => ({ key: o.key, label: o.label, p: o.p })) })), dropped: [], cost_usd: 0 }),
        stream: async ({ toolHandlers }) => { const said = []; for (const [name, args] of d.script) said.push(await toolHandlers[name](args)); d.usage.push(said); return 'Done.' } })
    d.script = [['write_question', QUESTION], ['write_question', STORY], ['submit_trade', { ...draft(), questions: [...draft().questions, 'pq2'] }]]
    await runTrade('ACME', {}, d)
    assert.match(d.usage[0][2], /^Refused: .*no story question.*decided by 2027-03-31/)
})

test('reportRefusal: a report past every horizon is still asked; no report asks nothing; a live EPS question is not his to price', () => {
    assert.match(reportRefusal({ symbol: 'ACME', report: { date: '2027-09-01', estimate: 1 }, draft: draft() }), /no story question/)
    assert.equal(reportRefusal({ symbol: 'ACME', report: null, draft: draft() }), null)
    const near = { date: '2026-12-10', estimate: 1 }
    assert.equal(reportRefusal({ symbol: 'ACME', report: near, eps: null, draft: draft(), nodes: [{ node_id: 's', part: 'pro:ACME', status: 'live', resolve_by: '2026-12-12' }] }), null)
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
