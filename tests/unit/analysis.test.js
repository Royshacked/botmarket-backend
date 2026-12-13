import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startAnalysis, runAnalysis, subjectOf, fallbackCompany, WAIT_KEY, pulseText } from '../../services/analysis.service.js'
import { howWord, stripHandles, likelihood, plainTrade, departmentWords, plainForecast } from '../../services/plainWords.js'
import { plainHandlers } from '../../services/agents/axl.agent.service.js'
import { makeAnalysisHandlers } from '../../services/tools/analysis.tools.js'
import { formatCompanyViewForUser, plainOutlook } from '../../services/companyView.service.js'
import { stillWorking } from '../../services/desks/builds.js'

// OUR ANALYSIS DEPARTMENT (docs/design/axl-analysis-offer.md §3, Roy 2026-12-07): Axl offers it on a name the house does not
// cover; the user's yes starts it in the background, pulsing under the prompt box; one summary lands as Axl's message —
// what the department SEES, never how.

// ─── The shared words (plainWords.js) ───────────────────────────────────────────────────────────────────────────────────

test('never how: the machinery is caught; a price target, a range and a price move in percent are not', () => {
    for (const s of ['the network says', 'our forecasts', 'two scenarios', 'the odds are good', 'a 55% chance', 'what N12 decides', 'Prometheus rates it', 'the questions ahead'])
        assert.ok(howWord(s), s)
    for (const s of ['BUY, target $210 (range $180–$240), +12% from here', 'likely to beat; a long shot on the contract', 'our analysis department rates it HOLD'])
        assert.equal(howWord(s), null, s)
})

test('handles are cut; a chance is said in words; the machinery\'s nouns become the department\'s', () => {
    assert.equal(stripHandles('If comparable sales are flat (N1 / flat_or_down), the case breaks.'), 'If comparable sales are flat, the case breaks.')
    assert.equal(stripHandles('if mortgage rates fall (N3: below_6_75) and cuts begin'), 'if mortgage rates fall and cuts begin')
    assert.deepEqual([0.8, 0.6, 0.4, 0.2, 0.05, null].map(likelihood), ['very likely', 'likely', 'possible', 'less likely', 'a long shot', 'unclear'])
    assert.equal(departmentWords('We would hold: our forecasts do not clear the bar; two scenarios'), 'We would hold: our analysis do not clear the bar; two paths')
    const t = plainTrade("THE HOUSE'S TRADE ON X: A TRADE — why\n- to 2027-06-30: BUY · price target $50\n  · Orders recover — 40%, $55\n  · Orders slip — 25%, $38\n  what breaks it: rates up (N4 / hike)")
    assert.match(t, /· Orders recover — possible, \$55/)
    assert.match(t, /· Orders slip — less likely, \$38/)
    assert.ok(!/N4|hike\)/.test(t))
})

// ─── The subject, and the start ─────────────────────────────────────────────────────────────────────────────────────────

test('the subject: a ticker, or a theme by name; nothing else', () => {
    assert.deepEqual(subjectOf({ company: '$cvx' }), { kind: 'company', symbol: 'CVX' })
    assert.deepEqual(subjectOf({ theme: '  Cyber   security ' }), { kind: 'theme', name: 'Cyber security' })
    assert.ok(subjectOf({ company: 'not a ticker!' }).reason)
    assert.ok(subjectOf({}).reason)
})

function rig({ look = { symbol: 'CVX' }, waiting = {}, ask, addTheme, written = ['**CVX** — our analysis department rates it BUY, target $180.'] } = {}) {
    const sess = { sessionId: 's1', waiting: { ...waiting } }
    const posted = [], waits = [], calls = []
    const deps = {
        sessions: {
            get: async () => sess,
            setWaiting: async ({ key, entry }) => { waits.push(entry); if (entry) sess.waiting[key] = entry; else delete sess.waiting[key]; return { ok: true } },
            append: async ({ message }) => { posted.push(message); return { ok: true } },
        },
        look: async () => look,
        ask: ask ?? (async () => ({ ok: true, trade: { symbol: 'CVX', horizons: [{ ends_on: '2027-06-30', verdict: 'buy', pt: 180, pt_low: 160, pt_high: 200 }] } })),
        tradeText: async () => 'THE HOUSE\'S TRADE ON CVX: A TRADE — our forecasts favour it\n- to 2027-06-30: BUY · price target $180\n  · Oil holds — 60%, $190',
        addTheme: addTheme ?? (async () => ({ ok: true, live: true, theme: { name: 'Cyber security', code: 'T_cyber_security', members: [{ symbol: 'CRWD' }, { symbol: 'PANW' }] } })),
        themeRead: async () => ({ text: 'THE HOUSE\'S READ — next 6 months WIN 62%' }),
        call: async (args) => { calls.push(args); return { data: { text: written[Math.min(calls.length - 1, written.length - 1)] } } },
        record: async () => {},
        now: () => 1_000_000,
    }
    return { deps, sess, posted, waits, calls }
}
const settle = () => new Promise(r => setTimeout(r, 20))

test('a yes on a company: the pulse goes up, the department runs, ONE summary lands as Axl\'s, the pulse comes down', async () => {
    const r = rig()
    const out = await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX', question: 'how is CVX?' }, r.deps)
    assert.deepEqual(out, { ok: true, started: true, title: 'CVX' })
    assert.equal(r.waits[0].kind, 'analysis')
    assert.equal(r.waits[0].text, pulseText('CVX'))
    await settle()
    assert.equal(r.posted.length, 1)
    assert.equal(r.posted[0].agent, 'axl')
    assert.match(r.posted[0].content, /our analysis department rates it BUY/)
    assert.equal(r.sess.waiting[WAIT_KEY], undefined, 'the pulse is down')
    // The writer read the trade with the machinery's words and chances already turned into the department's.
    assert.match(r.calls[0].user, /our analysis favour it/)
    assert.match(r.calls[0].user, /Oil holds — likely, \$190/)
})

test('a summary that slips (says how) is written again; twice → code\'s own, from the ratings alone', async () => {
    const once = rig({ written: ['The network gives it 60% odds.', '**CVX** — rated BUY, target $180.'] })
    await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX' }, once.deps); await settle()
    assert.equal(once.calls.length, 2)
    assert.match(once.calls[1].user, /YOUR LAST TRY SAID "odds"/)
    assert.equal(once.posted[0].content, '**CVX** — rated BUY, target $180.')
    const twice = rig({ written: ['Our forecast says buy.'] })
    await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX' }, twice.deps); await settle()
    assert.match(twice.posted[0].content, /^\*\*CVX — our analysis department's first read\*\*\n- to 2027-06-30: \*\*BUY\*\* — target \$180 \(range \$160–\$200\)/)
    assert.equal(howWord(twice.posted[0].content), null)
})

test('refused at once: one already running, a name the department cannot read, a name too small', async () => {
    const busy = rig({ waiting: { [WAIT_KEY]: { kind: 'analysis', title: 'NVDA', since: 1_000_000 - 60_000 } } })
    assert.match((await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX' }, busy.deps)).reason, /already working on NVDA/)
    // A line a restart cut off (over an hour old) no longer blocks.
    const stale = rig({ waiting: { [WAIT_KEY]: { kind: 'analysis', title: 'NVDA', since: 1_000_000 - 2 * 3_600_000 } } })
    assert.equal((await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX' }, stale.deps)).ok, true)
    assert.match((await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'ZZZZ' }, rig({ look: null }).deps)).reason, /not on our analysis department's list of companies yet — a new listing joins it within a week/)
    assert.match((await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'TINY' }, rig({ look: { symbol: 'TINY', illiquid: true } }).deps)).reason, /too small/)
})

test('the department refuses in the user\'s words (no codes), and a failure still brings a line and takes the pulse down', async () => {
    const ceiling = rig({ ask: async () => ({ ok: false, reason: 'ceiling' }) })
    await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX' }, ceiling.deps); await settle()
    assert.match(ceiling.posted[0].content, /done today's analyses — ask me again tomorrow/)
    // A name the network has nowhere to put (no industry or theme of ours) is said in plain words.
    const homeless = rig({ ask: async () => ({ ok: false, reason: 'not_in_network' }) })
    await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX' }, homeless.deps); await settle()
    assert.match(homeless.posted[0].content, /no industry or theme of ours to follow it under yet/)
    const boom = rig({ ask: async () => { throw new Error('db down') } })
    await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX' }, boom.deps); await settle()
    assert.match(boom.posted[0].content, /couldn't finish its look at CVX/)
    assert.equal(boom.sess.waiting[WAIT_KEY], undefined)
})

test('a theme: made live at once (uncapped, forced), its read written up; one it does not take on says why in plain words', async () => {
    let asked = null
    const r = rig({ written: ['**Cyber security** — our analysis department sees demand holding.'], addTheme: async (name, q) => { asked = { name, q }; return { ok: true, live: true, theme: { name: 'Cyber security', code: 'T_cyber_security', members: [{ symbol: 'CRWD' }] } } } })
    await startAnalysis({ userId: 'u1', sessionId: 's1', theme: 'Cyber security' }, r.deps); await settle()
    assert.equal(asked.name, 'Cyber security')
    assert.match(r.calls[0].user, /THE THEME: Cyber security/)
    assert.match(r.posted[0].content, /demand holding/)
    const no = rig({ addTheme: async () => ({ ok: true, live: false, reasons: ['fewer than 3 companies fit', 'the network already has it'] }) })
    await startAnalysis({ userId: 'u1', sessionId: 's1', theme: 'Tiny niche' }, no.deps); await settle()
    assert.match(no.posted[0].content, /didn't take it on as a theme of its own: fewer than 3 companies fit\./)
    assert.ok(!/network/.test(no.posted[0].content), 'a reason naming the machinery is left out')
})

test('a newer analysis\'s pulse is left up when an older one finishes', async () => {
    const r = rig()
    r.sess.waiting[WAIT_KEY] = { kind: 'analysis', id: 'newer', title: 'NVDA', since: 1 }
    await runAnalysis({ userId: 'u1', sessionId: 's1', subject: { kind: 'company', symbol: 'CVX' }, id: 'older' }, r.deps)
    assert.equal(r.sess.waiting[WAIT_KEY].id, 'newer')
})

test('code\'s fallback summary names no machinery', () => {
    const t = fallbackCompany({ symbol: 'X', horizons: [{ ends_on: '2027-01-01', verdict: 'hold', conviction: 'low' }] })
    assert.match(t, /\*\*HOLD\*\*, low conviction/)
    assert.equal(howWord(t), null)
})

test('the pulse holds back no build (an analysis is no builder\'s work)', () => {
    assert.equal(stillWorking({ waiting: { [WAIT_KEY]: { kind: 'analysis', text: 'x' } } }, 'mentor'), false)
    assert.equal(stillWorking({ waiting: { r: { symbol: 'NVDA' } } }, 'mentor'), true)
})

// ─── Axl's tool ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('start_analysis: bound to the user and the session; a refusal is said in Axl\'s words; no session, no start', async () => {
    let got = null
    const h = makeAnalysisHandlers({ userId: 'u1', sessionId: 's1' }, { start: async (a) => { got = a; return { ok: true, title: 'CVX' } } })
    assert.match(await h.start_analysis({ company: 'CVX', question: 'how is CVX?' }), /^STARTED: our analysis department is now working on CVX/)
    assert.deepEqual(got, { userId: 'u1', sessionId: 's1', company: 'CVX', theme: null, question: 'how is CVX?' })
    const no = makeAnalysisHandlers({ userId: 'u1', sessionId: 's1' }, { start: async () => ({ ok: false, reason: 'too small' }) })
    assert.match(await no.start_analysis({ company: 'X' }), /^NOT STARTED: too small/)
    assert.match(await makeAnalysisHandlers({ userId: 'u1', sessionId: null }).start_analysis({ company: 'CVX' }), /only be started from the chat/)
})

// ─── What Axl reads for a user (companyView) ────────────────────────────────────────────────────────────────────────────

const VIEW = {
    symbol: 'QUBT',
    prometheus: { trade: { symbol: 'QUBT', made_at: '2026-12-03', why: 'our forecasts see little upside', has_trade: false, horizons: [{ ends_on: '2027-06-30', verdict: 'hold', scenarios: [{ label: 'Contracts land', p: 0.3, price: 20 }], breaks: 'a big contract (N7 / yes)' }] }, error: null },
    technicals: { profile: null, error: null },
    forecast: { symbol: 'QUBT', run: { as_of: '2026-12-01' }, odds: { near: { on: 'industry', name: 'Tech Hardware', call: 'lose', p_win: 0.2, p_lose: 0.65 }, far: { on: 'company', call: null, p_win: 0.3, p_lose: 0.35 } },
        story: { text: 'The network sees a cash burn.', up: [{ answer: 'Above $1M', question: 'Does QUBT report revenue above $1M?', p: 0.55, size: 'small', window: 'near', decided_by: '2027-03-05' }], down: [] } },
}

test('a user\'s company view: the outlook, rating and paths in words — no odds, no handles; the forecast\'s nouns are the department\'s', () => {
    const t = formatCompanyViewForUser(VIEW)
    assert.match(t, /^OUR ANALYSIS DEPARTMENT ON QUBT — material for you, never quoted/)
    assert.match(t, /next 6 months: expected to do poorly \(its industry, Tech Hardware\); 6–24 months: no clear lean\./)
    assert.match(t, /Above \$1M \(likely, a small move, within 6 months, known by 2027-03-05\)/)
    assert.match(t, /What it sees \(this week\): our analysis sees a cash burn\./)
    assert.match(t, /· Contracts land — less likely, \$20/)
    assert.ok(!/\d+%/.test(t.split('\n').filter(l => !l.startsWith('OUR ANALYSIS')).join('\n')), 'no percent chances')
    assert.ok(!/N7/.test(t))
    assert.match(t, /our analysis see little upside/)
})

test('a user\'s company view, not covered: the offer, saying what coverage means, and start_analysis on a yes', () => {
    const t = formatCompanyViewForUser({ ...VIEW, prometheus: { trade: null, error: null }, forecast: null })
    assert.match(t, /NOT COVERED: the department has no rating on QUBT/)
    assert.match(t, /keep following it — their view updates as news comes in/)
    assert.match(t, /On a yes, call start_analysis\./)
    assert.match(formatCompanyViewForUser({ ...VIEW, prometheus: { trade: null, error: 'db down' } }), /could not be read just now — say so; do not call the name uncovered/)
})

test('the outlook leans when nothing is called', () => {
    assert.match(plainOutlook({ odds: { near: { on: 'company', p_win: 0.5, p_lose: 0.2 }, far: null } }), /next 6 months: leaning up; 6–24 months: no view\./)
})

// ─── The bug-hunt fixes (2026-12-07) ────────────────────────────────────────────────────────────────────────────────────

test('a summary whose chat was filed meanwhile lands in the user\'s chat now — never lost', async () => {
    const r = rig()
    const to = []
    r.deps.sessions.append = async ({ sessionId, message }) => { to.push(sessionId); return sessionId === 's1' ? { reason: 'not_found' } : { ok: true, message } }
    r.deps.sessions.getActive = async () => ({ sessionId: 's2' })
    await runAnalysis({ userId: 'u1', sessionId: 's1', subject: { kind: 'company', symbol: 'CVX' }, id: 'a' }, r.deps)
    assert.deepEqual(to, ['s1', 's2'])
})

test('a restart: the line carries the subject and question; the sweep runs each again; a line without one is cleared', async () => {
    const { sweep } = await import('../../services/analysis.service.js')
    const r = rig()
    await startAnalysis({ userId: 'u1', sessionId: 's1', company: 'CVX', question: 'how is CVX?' }, r.deps)
    assert.deepEqual([r.waits[0].subject, r.waits[0].question], [{ kind: 'company', symbol: 'CVX' }, 'how is CVX?'])
    await settle()
    const again = rig()
    const cleared = []
    again.deps.sessions.findWaiting = async () => [
        { sessionId: 's1', userId: 'u1', waiting: { [WAIT_KEY]: { id: 'x', subject: { kind: 'company', symbol: 'CVX' }, question: 'q' } } },
        { sessionId: 's9', userId: 'u9', waiting: { [WAIT_KEY]: { id: 'old', text: 'no subject' } } },
    ]
    const setW = again.deps.sessions.setWaiting
    again.deps.sessions.setWaiting = async (a) => { if (a.sessionId === 's9') cleared.push(a.entry); return setW(a) }
    assert.equal(await sweep(again.deps), 1)
    await settle()
    assert.equal(again.posted.length, 1)
    assert.deepEqual(cleared, [null])
})

test('the word check: the machinery is caught, the everyday senses are not', () => {
    assert.equal(howWord('the network gives it'), 'the network')
    assert.equal(howWord('a nationwide telecom network and 900 bank branches'), null)
    assert.equal(howWord('lymph nodes'), null)
})

test("a trader's forecast reads: a chance said in words, a price move kept; the handlers wrapped keep their non-text answers", async () => {
    assert.equal(plainForecast('called to WIN (70%) — a large rise 54%; price +12% and 3.5% yield'), 'called to WIN (likely) — a large rise possible; price +12% and 3.5% yield')
    assert.equal(plainForecast('• Hikes: 40% → moves banks (N3: hike)'), '• Hikes: possible → moves banks')
    const h = plainHandlers({ a: async () => 'WIN 80%', b: async () => ({ x: 1 }) }, plainForecast)
    assert.equal(await h.a(), 'WIN very likely')
    assert.deepEqual(await h.b(), { x: 1 })
})

test('the view\'s written lines, for a trader: every `line` at any depth in plain words; numbers and the input untouched', async () => {
    const { plainLines } = await import('../../services/plainWords.js')
    const view = { flags: [{ kind: 'building', line: 'chance to win, 6m rose 40% to 65% — the network sees it (N3: yes)', p: 0.65 }], rows: [{ tail: { line: 'large fall 30%' } }], n: 3 }
    const out = plainLines(view)
    assert.equal(out.flags[0].line, 'chance to win, 6m rose possible to likely — our analysis sees it')
    assert.equal(out.flags[0].p, 0.65)
    assert.equal(out.rows[0].tail.line, 'large fall less likely')
    assert.equal(view.flags[0].line, 'chance to win, 6m rose 40% to 65% — the network sees it (N3: yes)', 'the input is not changed')
})

test('the summary\'s bold heading stands on its own line; one already apart, or none, is left as it is', async () => {
    const { headingOwnLine } = await import('../../services/analysis.service.js')
    assert.equal(headingOwnLine('**Costco (COST): Hold** The department’s view is Hold.'), '**Costco (COST): Hold**\n\nThe department’s view is Hold.')
    assert.equal(headingOwnLine('**Costco (COST): Hold**\nThe view.'), '**Costco (COST): Hold**\nThe view.')
    assert.equal(headingOwnLine('No heading, **bold** inside.'), 'No heading, **bold** inside.')
    assert.equal(headingOwnLine('**CVX** — rated BUY, target $180.'), '**CVX** — rated BUY, target $180.')
    assert.equal(headingOwnLine('**CVX**: rated BUY.'), '**CVX**: rated BUY.')
    assert.equal(headingOwnLine(''), '')
})
