import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    mergeCoverage, _mergeSetupDraft, _parseMentorResponse, _parseCandidates, emptyMentorState,
    _buildProblemsSection, mentorAgentService,
} from '../../services/agents/mentor.agent.service.js'
import { normalizeSetup } from '../../services/setup.schema.js'
import { MENTOR_TOOLS } from '../../services/agents/mentor.agent.service.js'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

// Mentor's pure seams: the cumulative coverage tag, draft carry-forward, and emit-block
// extraction. All model-output handling — so every test here is really "what happens when the
// model emits something slightly wrong", which is the normal case, not the exception.

const ZONES = {
    entry_legs: [{ price: 238.6, quantity: 100 }],
    stop_legs:  [{ price: 234.8, quantity: 100 }],
    target_legs:    [{ price: 246.0, quantity: 100 }],
}
const SETUP = { asset: 'NVDA', direction: 'long', type: 'swing', trade_mode: 'smc', timeframe: '1hr', ...ZONES }

// ─── Coverage ─────────────────────────────────────────────────────────────────

test('coverage unions with the prior set — a forgetful turn cannot un-read a dimension', () => {
    assert.deepEqual(mergeCoverage(['markets'], 'technicals'), ['markets', 'technicals'])
    assert.deepEqual(mergeCoverage(['markets', 'company'], 'markets'), ['markets', 'company'])
})

test('coverage parses the comma-separated tag body, trimmed and case-insensitive', () => {
    assert.deepEqual(mergeCoverage([], ' Markets , TECHNICALS '), ['markets', 'technicals'])
})

test('coverage accepts an array as well as the raw tag body', () => {
    assert.deepEqual(mergeCoverage([], ['company', 'markets']), ['company', 'markets'])
})

test('unknown dimensions are dropped rather than shown as progress', () => {
    assert.deepEqual(mergeCoverage([], 'markets,astrology,vibes'), ['markets'])
})

test('an empty or junk emit leaves prior coverage intact', () => {
    for (const bad of ['', null, undefined, '   ', ',,,']) {
        assert.deepEqual(mergeCoverage(['markets'], bad), ['markets'], String(bad))
    }
})

test('a fresh state starts with no coverage and no draft', () => {
    assert.deepEqual(emptyMentorState(), { active_asset: '', draft: null, coverage: [] })
})

// ─── Draft carry-forward ──────────────────────────────────────────────────────

test('an omitted field carries forward from the prior draft', () => {
    // The "make it $1k" turn: the model narrates "everything else stands" and emits one field.
    const merged = _mergeSetupDraft({ ...SETUP, thesis: 'sweep and reclaim' }, { timeframe: '15min' })
    assert.equal(merged.timeframe, '15min')
    assert.equal(merged.thesis, 'sweep and reclaim', 'the settled thesis survives a thin emit')
    assert.deepEqual(merged.entry_legs, SETUP.entry_legs)
})

test('a re-emitted array replaces wholesale, so the model can still DROP a leg', () => {
    const merged = _mergeSetupDraft(SETUP, { entry_legs: [{ price: 231, quantity: 50 }] })
    assert.equal(merged.entry_legs.length, 1)
    assert.equal(merged.entry_legs[0].price, 231)
})

test('an explicit null clears a field — only omission is protected', () => {
    assert.equal(_mergeSetupDraft({ ...SETUP, valid_until: '2026-08-08T20:00:00Z' }, { valid_until: null }).valid_until, null)
})

test('no setup this turn → null, so the client keeps its existing draft untouched', () => {
    assert.equal(_mergeSetupDraft(SETUP, null), null)
    assert.equal(_mergeSetupDraft(null, null), null)
})

test('a first setup with no prior draft passes straight through', () => {
    assert.deepEqual(_mergeSetupDraft(null, SETUP), SETUP)
    assert.deepEqual(_mergeSetupDraft([], SETUP), SETUP, 'a malformed prior draft is discarded, not merged')
})

// ─── Emit-block extraction ────────────────────────────────────────────────────

test('the setup block is parsed and stripped from the visible reply', () => {
    const raw = `Zones are placed.\n<setup>${JSON.stringify(SETUP)}</setup>`
    const { reply, setup } = _parseMentorResponse(raw)
    assert.equal(reply, 'Zones are placed.')
    assert.equal(setup.asset, 'NVDA')
    assert.ok(!reply.includes('entry_legs'), 'raw JSON must never reach the user')
})

test('<setups> is NOT matched as a <setup> despite the shared prefix', () => {
    // The tags differ by one trailing char; a sloppy regex would parse the candidate offer as a
    // worksheet and hand the client a bogus single setup.
    const raw = `<setups>${JSON.stringify({ candidates: [{ label: 'A', setup: SETUP }] })}</setups>`
    const { setup, setups } = _parseMentorResponse(raw)
    assert.equal(setup, null, 'the offer block must not be read as a worksheet')
    assert.equal(setups.candidates.length, 1)
})

test('both blocks are stripped from the reply even when only one parses', () => {
    const raw = `Here are two options.\n<setups>{ not json </setups>`
    const { reply, setups } = _parseMentorResponse(raw)
    assert.equal(reply, 'Here are two options.')
    assert.equal(setups, null)
})

test('malformed JSON degrades to null rather than throwing mid-stream', () => {
    const { reply, setup } = _parseMentorResponse('Thinking.\n<setup>{ "asset": "NVDA" </setup>')
    assert.equal(setup, null)
    assert.equal(reply, 'Thinking.')
})

test('a turn with no blocks returns the reply unchanged', () => {
    const { reply, setup, setups } = _parseMentorResponse('What horizon are you thinking?')
    assert.equal(reply, 'What horizon are you thinking?')
    assert.equal(setup, null)
    assert.equal(setups, null)
})

// ─── Candidates ───────────────────────────────────────────────────────────────

test('candidates are normalised so the cards are comparable, with rr computed per option', () => {
    const raw = `<setups>${JSON.stringify({ candidates: [
        { label: 'Sweep and reclaim', pitch: 'Best risk.', setup: SETUP },
        { label: 'Break of the shelf', pitch: 'Momentum.', setup: { ...SETUP, trade_mode: 'discretionary', entry_legs: [{ price: 242, quantity: 100 }] } },
    ] })}</setups>`
    const { candidates } = _parseCandidates(raw)
    assert.equal(candidates.length, 2)
    assert.ok(candidates.every(c => Number.isFinite(c.setup.rr)), 'every card shows an rr')
    assert.deepEqual(candidates.map(c => c.setup.trade_mode), ['smc', 'discretionary'])
    // The worse fill must produce the worse rr — that's the whole point of showing them together.
    assert.ok(candidates[0].setup.rr > candidates[1].setup.rr)
})

test('a candidate whose setup will not normalise is dropped, not rendered blank', () => {
    const raw = `<setups>${JSON.stringify({ candidates: [{ label: 'Broken', setup: null }, { label: 'Good', setup: SETUP }] })}</setups>`
    assert.deepEqual(_parseCandidates(raw).candidates.map(c => c.label), ['Good'])
})

test('a label falls back to the lens rather than rendering an unlabelled card', () => {
    const raw = `<setups>${JSON.stringify({ candidates: [{ setup: SETUP }] })}</setups>`
    assert.equal(_parseCandidates(raw).candidates[0].label, 'smc')
})

test('an offer with no usable candidates is null, not an empty picker', () => {
    assert.equal(_parseCandidates(`<setups>${JSON.stringify({ candidates: [] })}</setups>`), null)
    assert.equal(_parseCandidates(`<setups>${JSON.stringify({ candidates: 'two' })}</setups>`), null)
    assert.equal(_parseCandidates('no block here'), null)
})

// ─── The gate speaks to the AGENT, not only to the user ───────────────────────
// Live runs: with two scenarios the model got the validity ordering right on one and wrong on the
// other about every other build. The panel showed the refusal; the model never saw it, so the next
// turn re-emitted the same contradiction. It is fed back into the prompt now.

const INCOHERENT = normalizeSetup({
    asset: 'NVDA', direction: 'long', type: 'swing', timeframe: '1hr',
    conditions: [{ id: 'c1', text: 'CHoCH up on the 15m' }],
    scenarios: [
        { id: 's1', name: 'pullback', entry_legs: [{ price: 201, quantity: 60 }],
          stop_legs: [{ price: 194 }], validity: { lower: 196, upper: 210 } },
        { id: 's2', name: 'breakout', entry_legs: [{ price: 209, quantity: 100 }],
          stop_legs: [{ price: 204 }], validity: { lower: 200, upper: 220 } },  // below ITS stop
    ],
})

test('a contradiction in the emitted plan is handed back to the agent, naming the scenario', () => {
    const block = _buildProblemsSection(INCOHERENT)
    assert.match(block, /DOES NOT ADD UP/)
    assert.match(block, /breakout: validity floor sits below the stop/)
    assert.doesNotMatch(block, /pullback:/, 'the coherent premise is not nagged about')
    assert.match(block, /Generate refuses/, 'it must say what the consequence is, or the model can ignore it')
})

test('a coherent plan adds nothing — no standing nag in the prompt', () => {
    const fine = normalizeSetup({ ...INCOHERENT, scenarios: [INCOHERENT.scenarios[0]] })
    assert.equal(_buildProblemsSection(fine), '')
    assert.equal(_buildProblemsSection(null), '')
})

test('MISSING fields are never fed back — an unfinished setup is the normal state of a chat', () => {
    // Reciting the gaps every turn pushes the agent to fill them by guessing instead of asking.
    const bare = normalizeSetup({ asset: 'NVDA', direction: 'long' })
    assert.equal(_buildProblemsSection(bare), '')
})

// ─── The Argus hand-off ───────────────────────────────────────────────────────
// Mentor is the destination for a scanned name now. Two things have to be true: it opens ON that
// name, and the LENS Argus recommends reaches the user as a recommendation rather than as a
// decision Mentor quietly made for them.

const seedOf = async (seed) => {
    let blocks = null
    await mentorAgentService.chatStream({
        messages: [{ role: 'user', content: 'hi' }], seed,
        _run: async ({ systemPrompt }) => { blocks = systemPrompt; return '' },
    })
    return blocks.map(b => b.text).join('\n')
}

test('a handed-over name reaches the prompt with the stock picker\'s read', async () => {
    const text = await seedOf({ ticker: 'NVDA', direction: 'long', thesis: 'AI leader', analysis: 'clean base' })
    assert.match(text, /NVDA/)
    assert.match(text, /AI leader/)
    assert.match(text, /clean base/)
})

test("a hand-off is built the one way, and never names a lens or a mode (2026-11-12)", async () => {
    const text = await seedOf({ ticker: 'NVDA', thesis: 'momentum' })
    assert.match(text, /built the one way, like every trade \(§ How a trade goes\): never name a lens or a mode/)
    assert.doesNotMatch(text, /RISK-BASED/)
})

test('a lens still arriving on a hand-off from an old client is ignored — the stock picker recommends none (mentor-modes.md)', async () => {
    const text = await seedOf({ ticker: 'NVDA', recommended_mode: 'institutional' })
    assert.doesNotMatch(text, /recommends the|the institutional lens/i)
})

test("the house's label on a handed-over name is the network's line, said as its forecast (forecast-view.md §5)", async () => {
    const line = 'The situation network (2026-11-27) — near, 0–6 months: the network calls its industry Communications Equipment to win (68%). A forward test, untested.'
    const text = await seedOf({ ticker: 'LITE', house: line })
    assert.match(text, /The house: The situation network \(2026-11-27\) — near, 0–6 months: the network calls its industry Communications Equipment to win \(68%\)\. A forward test, untested\. Say it in one line/)
    assert.match(text, /on the stock itself only when the line says so, else on its industry or theme; it settles nothing/)
    assert.doesNotMatch(await seedOf({ ticker: 'LITE' }), /The house:/, 'no label, no line')
})

test('no seed leaves the prompt exactly as it was', async () => {
    // The ordinary path — a user who opened Mentor themselves must not be told a name was handed over.
    const text = await seedOf(null)
    assert.doesNotMatch(text, /ARGUS HANDED YOU/)
})

// ─── The build, as the prompt states it ───────────────────────────────────────
// The FLOW is server state now (services/mentorBuild.util.js), so what the prompt still has to
// carry is the part a model must hold: the stages in order, the claim/settle distinction, which
// stops belong to the user, and the grounding rules. The prose assertions are deliberately few and
// anchored on the bold rule names, which is the level a rewrite would have to preserve on purpose.

const PROMPT = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../prompts/mentor_system_prompt.md'), 'utf8')

test('the five stages are named in the order they settle', () => {
    assert.match(PROMPT, /\*\*opening\*\*[^\n]*→ \*\*spans\*\*[^\n]*→ \*\*entries\*\*[\s\S]{0,60}→ \*\*sizing\*\* → \*\*summary\*\*/)
})

test('the ledger rules are stated: a claim is not a settlement, settled is settled, talk is free', () => {
    for (const rule of ['A CLAIM is not a SETTLEMENT.', 'Settled is settled.', 'Talking never moves it.', 'Always soft.']) {
        assert.ok(PROMPT.includes(`**${rule}**`), `missing rule: ${rule}`)
    }
    // Reopening is the only way a settled value changes, and it cascades.
    assert.match(PROMPT, /unsettle[\s\S]{0,120}reopens every stage below it/)
})

test('three stops belong to the user and two gates can be waived', () => {
    assert.match(PROMPT, /Three stages are the user's and are never skipped: the opening, sizing, and the summary/)
    assert.match(PROMPT, /spans and entries — are theirs too, unless they waived them/)
    // A waived gate is still REPORTED, or the user agreed to something they never heard.
    assert.match(PROMPT, /A call the user never heard is one they\s+never made/)
})

test('the opening turn: the experts\' verdict, cheapest tools first, then the ONE question (2026-11-12)', () => {
    const section = PROMPT.slice(PROMPT.indexOf('## The opening turn'), PROMPT.indexOf('## The stages after the opening'))
    assert.ok(section.length > 0, 'the opening turn sits before the later stages')
    assert.match(section, /Whatever arrived is\s+a CLAIM/)
    assert.match(section, /\*\*2\. The verdict\*\* \(§ How a trade goes, 1\): worth a LONG now, or not — and on which horizon/)
    assert.match(section, /Read it, cheapest first/)
    assert.match(section, /Only on a real conflict[\s\S]{0,120}`consult`/)
    assert.match(section, /Never fetch twice in one build/)
    assert.match(section, /\*\*3\. The ONE question\*\* \(§ How a trade goes, 2\) — position size, risk in dollars, R:R — and nothing else/)
    assert.match(section, /Want me to take it all the way, or go through it\s+step by step\?/)
    // The worksheet is what carries the ledger between turns (mentor.agent.service.js).
    assert.match(section, /Emit the worksheet on this turn/)
})

test('the later stages keep the decisions that are theirs and not the model\'s', () => {
    const section = PROMPT.slice(PROMPT.indexOf('## The stages after the opening'))
    assert.match(section, /Up to\s+\*\*four\*\* candidates/, 'spans are capped')
    // The rejects travel with the candidates — they are what makes the gate a choice.
    assert.match(section, /What you DISCARDED travels with them, one clause each/)
    // The spans stage is about WHERE, and says so; the mechanics are the next stage's.
    assert.match(section, /a stage about WHERE, not how/)
    assert.match(section, /<spans>/, 'the candidates have an emit contract')
    // The pane draws no table any more (CR 2026-11-12): the tag is the ledger's, the user hears it in words.
    assert.match(section, /Record the trade in the tag — the ledger reads it, the user never sees it — and say it in words/)
    // The field that changes what the broker does, and the default that cannot add risk.
    assert.match(section, /`alternatives` \(the default\) means the first trigger to fire takes the WHOLE\s+position/)
    assert.match(section, /Never let a list of entries imply scaling/)
    assert.match(section, /the shares\s+must add to 100/)
    // Tested on THIS ticker, and the evidence is counted rather than felt.
    assert.match(section, /does it work on THIS ticker/)
    assert.match(section, /it is a measurement, not a feeling/)
    assert.match(section, /The stop is a \*\*price\*\*/)
    assert.match(section, /Management — break-even, trailing — is NOT\s+authored/)
    assert.match(section, /Never choose it for them/, 'sizing stays the user\'s')
    // The money is computed and read out, never derived by the model on a live account.
    assert.match(section, /the gain and the loss both in dollars and as a\s+percent of the account\*\*/)
    assert.match(section, /computed for you and handed to you in the turn\s+context/)
    assert.match(section, /never recompute them/)
    assert.match(section, /marked ESTIMATED/)

    // And the five sizing units live where sizing does.
    const sizing = PROMPT.slice(PROMPT.indexOf('## Size comes from the user'))
    assert.match(sizing, /goes in as `size_cash`\*\*[\s\S]{0,80}Never\s+ask which unit/)
    assert.match(sizing, /record it and let the server size it/)
    assert.match(sizing, /size_position\(\{"unit":"risk_pct","value":1\}\)/, 'the call has a shape the model can copy')
    // The figures come back in the SAME turn, and the fit check is the server's, not the model's.
    assert.match(sizing, /The tool answers IN THE SAME TURN/)
    assert.match(sizing, /DOES NOT FIT/)
    assert.match(sizing, /Never shrink the size yourself/)
    assert.match(sizing, /Do not do any of this\s+arithmetic yourself — not the share count, not the position value, not whether it fits/)
    assert.match(sizing, /Size the TRADE, not the leg/)
    assert.match(sizing, /the user picks it in the account menu/)
})

test('the <build> tag contract is stated, including that settle is never the model\'s own', () => {
    const section = PROMPT.slice(PROMPT.indexOf('`<build>` moves the LEDGER'))
    assert.match(section, /never shown to them/)
    // Unconditional, like <asset>: a tag emitted only "when something happened" is skipped on the
    // turn something happened, and the user is then asked the same question twice (live run,
    // 2026-09-29).
    assert.match(section, /END EVERY RESPONSE WITH ONE/)
    assert.match(section, /<build>\{\}<\/build>/)
    assert.match(section, /`settle` is the user's confirmation — \*\*never your own\*\*/)
    assert.match(section, /A settlement out of order is REFUSED/)
})

test('the grounding rules survived the flow moving into the server', () => {
    for (const rule of ['Tools, not memory.', 'Live before levels.']) {
        assert.ok(PROMPT.includes(`**${rule}**`), `missing rule: ${rule}`)
    }
})

test('their own LEVELS are talked through with the trader; their own METHOD is the method builder\'s, coming (Roy, 2026-11-12)', () => {
    const section = PROMPT.slice(PROMPT.indexOf('### When they bring their own levels'), PROMPT.indexOf('## How a build runs'))
    assert.match(section, /talk them through with the user/)
    assert.match(section, /\*\*the method builder's\*\* job — a desk that is coming soon/)
    assert.match(section, /Do not build their method/)
})

test('candidates are an explicit ask now — a walked build ends in one setup', () => {
    assert.match(PROMPT, /## When they ask for options/)
    assert.match(PROMPT, /say the options in words, ranked honestly, and build the one they pick: ONE `<setup>`/)
    assert.doesNotMatch(PROMPT, /When the user has no setup, offer a few/, 'the old default-to-candidates invariant is gone')
})

test('the scenario count is stated ONCE, at the gate that decides it', () => {
    // It lived in two places in two wordings — "up to four" at the spans stage and "as many as the
    // chart offers" in scenarios[]. The gate owns the rule; the schema section points at it.
    assert.match(PROMPT, /if they are all pullbacks, they are all\s+pullbacks/)
    assert.doesNotMatch(PROMPT, /Most setups have exactly one\./)
    assert.match(PROMPT, /Never a pullback AND a breakout because the pair reads balanced/)
    assert.match(PROMPT, /The count was settled at the SPANS stage/)
    assert.doesNotMatch(PROMPT, /As many as the chart offers ways in, and not one more/)
})

test('nothing in the prompt still points at the deleted ladder', () => {
    assert.doesNotMatch(PROMPT, /guided build/i)
    assert.doesNotMatch(PROMPT, /rung [0-9]/i)
    assert.doesNotMatch(PROMPT, /the ladder/i)
})

test('The trader’s own additions are declared after the kit, with the sidecar last', () => {
    const names = MENTOR_TOOLS.map(t => t.name)
    const kitEnd = names.indexOf('get_market_hours')   // the shared kit's last tool (the SMC four are off since 2026-11-21)
    assert.ok(kitEnd > 0)
    // `flip_test` sits between the ladder's two tools and the sidecar: `consult` is contractually
    // last at every desk (agentToolsRegistry.test.js), and everything here is past the tools cache
    // breakpoint inside TRADING_TOOLS, so the cached prefix is untouched either way.
    // `size_position` joins it there for the same reason (the sizing answer as a call, 2026-10-01).
    // The thesis lens's two (2026-10-30) join after the sizing call, before the sidecar.
    // Closing the setup being edited (2026-11-05) goes there too, and ABOUT THE USER's write (2026-11-13) just before the sidecar.
    // The house's list (2026-11-28, Argus dropped) goes after the levels tool, before closing the setup.
    assert.deepEqual(names.slice(kitEnd + 1), ['get_news', 'get_analyst_actions', 'flip_test', 'size_position', 'get_price_structure', 'get_entry_level', 'get_levels_for', 'get_horizon_list', 'close_setup', 'remember_about_user', 'consult'])
})

test('the two tools are WIRED — a declared tool with no handler is a call that silently fails', async () => {
    let handlers = null, offered = null
    const seen = []
    await mentorAgentService.chatStream({
        messages: [{ role: 'user', content: 'hi' }],
        _run: async ({ toolHandlers, tools }) => { handlers = toolHandlers; offered = tools; return '' },
        _newsHandlers: () => ({ get_news: async (args) => { seen.push(['news', args]); return 'headlines' } }),
        _analystActions: async (symbols, limit) => { seen.push(['analyst', symbols, limit]); return [{ symbol: 'NVDA' }] },
    })
    // Every tool OFFERED this turn (the one way's kit since 2026-11-12 — argus-rework.md §2.3) has its handler.
    assert.ok(offered.length > 0 && offered.length <= MENTOR_TOOLS.length)
    for (const t of offered) {
        if (t.name === 'consult' || t.name === 'remember_about_user' || t.name === 'web_search') continue   // built by runAgentStream / server-side
        assert.equal(typeof handlers[t.name], 'function', `${t.name} is declared but has no handler`)
    }
    assert.equal(await handlers.get_news({ category: 'companies', subject: 'NVDA' }), 'headlines')
    assert.deepEqual(await handlers.get_analyst_actions({ symbols: ['NVDA'], limit: 5 }), [{ symbol: 'NVDA' }])
    // A missing `symbols` reaches the provider as an empty list, never as undefined.
    await handlers.get_analyst_actions({})
    assert.deepEqual(seen[2], ['analyst', [], undefined])
})

test('a provider failure on the new tools comes back as a tool error, not a thrown stream', async () => {
    let handlers = null
    await mentorAgentService.chatStream({
        messages: [{ role: 'user', content: 'hi' }],
        _run: async ({ toolHandlers }) => { handlers = toolHandlers; return '' },
        _analystActions: async () => { throw new Error('FMP down') },
    })
    const out = await handlers.get_analyst_actions({ symbols: ['NVDA'] })
    assert.match(JSON.stringify(out), /Could not fetch analyst actions: FMP down/)
})


// ─── The challenge record is the SERVER's ─────────────────────────────────────
//
// Phase 3 of docs/design/mentor-challenge.md. Provenance authored by the party it vouches for is
// worth less than none: a desk that can write `stands` onto its own plan has produced a confirm-time
// reassurance with nothing behind it. So the flip handler reports the verdict to the server and the
// server is the only writer.

const A_WORKSHEET = (extra = '') => `<setup>{
    "asset": "NVDA", "direction": "long", "type": "swing",
    "conditions": [{ "id": "c1", "text": "holds above the 4hr VWAP" }],
    "scenarios": [{ "id": "s1", "entry_legs": [{ "price": 238.6, "quantity": 100 }],
                    "stop_legs": [{ "price": 234.8 }], "target_legs": [{ "price": 246 }] }]${extra}
}</setup>`

const runWithFlip = ({ verdict = null, emit = '', chatState } = {}) => mentorAgentService.chatStream({
    messages: [{ role: 'user', content: 'attack it' }],
    ...(chatState ? { chatState } : {}),
    _flipHandler: ({ onVerdict }) => async () => { if (verdict) onVerdict(verdict); return 'VERDICT: neither …' },
    _run: async ({ toolHandlers }) => {
        await toolHandlers.flip_test({ symbol: 'NVDA', direction: 'long' })
        return A_WORKSHEET(emit)
    },
})

test('a flip verdict is stamped onto the worksheet by the server', async () => {
    const out = await runWithFlip({ verdict: 'two_sided' })
    assert.equal(out.setup.challenges.length, 1)
    assert.equal(out.setup.challenges[0].pass, 'flip')
    assert.equal(out.setup.challenges[0].verdict, 'two_sided')
    assert.match(out.setup.challenges[0].at, /^\d{4}-\d{2}-\d{2}T/, 'stamped here, because this is the layer that knows the turn happened')
})

test('a verdict the model made up is discarded', async () => {
    // No flip ran, and the emit claims one came back clean. The field is server-owned, so the claim
    // simply does not survive normalisation.
    const out = await mentorAgentService.chatStream({
        messages: [{ role: 'user', content: 'hi' }],
        _run: async () => A_WORKSHEET(', "challenges": [{ "pass": "flip", "verdict": "stands", "at": "2026-09-26T10:00:00Z" }]'),
    })
    assert.deepEqual(out.setup.challenges, [])
})

test('a real verdict is not overwritten by the model\u2019s version of it', async () => {
    const out = await runWithFlip({ verdict: 'reversed', emit: ', "challenges": [{ "pass": "flip", "verdict": "stands" }]' })
    assert.deepEqual(out.setup.challenges.map(c => c.verdict), ['reversed'])
})

test('the record carries forward across turns, and does not double-count', async () => {
    const prior = { draft: { challenges: [{ pass: 'flip', verdict: 'stands', at: '2026-09-26T09:00:00Z' }] } }

    // A turn with no flip test keeps what the server already recorded.
    const quiet = await mentorAgentService.chatStream({
        messages: [{ role: 'user', content: 'hi' }], chatState: prior,
        _run: async () => A_WORKSHEET(),
    })
    assert.deepEqual(quiet.setup.challenges.map(c => c.verdict), ['stands'])

    // A turn WITH one appends, so a plan attacked twice on two different maps reads as a history.
    const again = await runWithFlip({ verdict: 'two_sided', chatState: prior })
    assert.deepEqual(again.setup.challenges.map(c => c.verdict), ['stands', 'two_sided'])
})

// ─── What the live builds taught the prompt (2026-09-29) ─────────────────────

test('a shut market is spoken as a CLOSE, not as a live price', () => {
    // Observed: "the market is closed" in one sentence and "NVDA is at 228.86" in the next.
    assert.match(PROMPT, /\*\*And SAY which price it is\.\*\*/)
    assert.match(PROMPT, /never \*"NVDA is at 228\.86"\*/)
    assert.match(PROMPT, /A number in the present tense is a\s+number somebody may act on/)
})

test('an earnings date inside the horizon is DECIDED, and the plan says the same thing', () => {
    assert.match(PROMPT, /exactly two honest\s+answers: be out before it, or hold through it/)
    assert.match(PROMPT, /`valid_until` ahead of the date/)
    assert.match(PROMPT, /deciding nothing is how a\s+plan ends up straddling/)
})

test('the earnings DATE comes from get_earnings, not from a window that may exclude it', () => {
    // The live flip-flop: the calendar was asked about a window ending before the date, and the
    // empty answer was read as evidence the date was wrong.
    assert.match(PROMPT, /\*\*`get_earnings` for the date\*\*/)
    assert.match(PROMPT, /It is not evidence the date is wrong/)
})

test('the model is told that some answers arrive already settled, by a press', () => {
    assert.match(PROMPT, /Every answer arrives as WORDS/)
    assert.match(PROMPT, /no press settles a stage/)
})

test('the document has one H1, and the beats are subsections of the opening turn', () => {
    const h1s = [...PROMPT.matchAll(/^# (?!#)(.+)$/gm)].map(m => m[1])
    assert.deepEqual(h1s, ['The trader — Trade Assistant'], 'a stray H1 reads as a second document')
    assert.match(PROMPT, /### Beat one/)
    assert.match(PROMPT, /### Beat two/)
})

// ─── The deeper read (2026-09-29): contradictions between old and new sections ──
// Eight edits in one day left sections that each read correctly and disagreed with each other.

test('a user with no name is asked first, then the trader offers names from the house\'s list (forecast-view.md §6)', () => {
    // Roy corrected this in the first minute of the design conversation; the prompt still said Axl.
    assert.match(PROMPT, /your first question is whether they have a name in mind \(no direction or horizon asked: the experts decide those/)
    // Argus is dropped (Roy, 2026-11-28): the trader reads the house's list himself and offers names FROM IT.
    assert.match(PROMPT, /offer to find one: read the house's list \(`get_horizon_list`/)
    assert.match(PROMPT, /three names FROM IT, one line each on why, and let them pick\. Only names on that list/)
    assert.doesNotMatch(PROMPT, /`<route>scan<\/route>`/)
    assert.doesNotMatch(PROMPT, /send them\s+to the stock picker/)
    assert.doesNotMatch(PROMPT, /point them back to Axl/)
    const tools = MENTOR_TOOLS.map(t => t.name)
    assert.ok(tools.includes('get_horizon_list'), 'the list is his tool')
})

test('"levels, not bands" no longer contradicts the trigger entry', () => {
    const section = PROMPT.slice(PROMPT.indexOf('## Levels, not bands'), PROMPT.indexOf('### Name the way in'))
    assert.match(section, /The one entry that is\s+not a level is the TRIGGER entry/)
    assert.match(section, /an entry that is a trigger as/)
})

test('scale-in is legs inside one scenario; rival scenarios are alternatives', () => {
    // The old line said both at once: "multiple entry levels = scale-in ... whichever price
    // reaches first acts", which describes alternatives while calling it scaling in.
    const section = PROMPT.slice(PROMPT.indexOf('## Levels, not bands'), PROMPT.indexOf('### Name the way in'))
    assert.match(section, /Two entry legs inside ONE scenario are a scale-in/)
    assert.match(section, /BOTH are meant to fill/)
    assert.match(section, /two\s+scenarios, which are RIVALS/)
    assert.doesNotMatch(section, /Multiple entry levels = scale-in/)
})

test('the Generate gate knows about trigger entries and server-side sizing', () => {
    const gate = PROMPT.slice(PROMPT.indexOf('## Ready to Generate'))
    assert.match(gate, /an\s+entry \(a price, or a trigger in words\)/)
    assert.match(gate, /a size THE USER CHOSE/)
    assert.match(gate, /they give the unit and the number, it gives the quantity/)
    assert.doesNotMatch(gate, /a quantity THE USER GAVE\s+YOU/)
})

test('"the tag is the move" is scoped to answers that arrive as words', () => {
    assert.match(PROMPT, /When the answer comes in WORDS, the tag is the move/)
    assert.match(PROMPT, /Every answer arrives as WORDS/)
})

test('the ledger section counts its own rules correctly', () => {
    const intro = PROMPT.slice(PROMPT.indexOf('things about the ledger'), PROMPT.indexOf('Three stages are the user'))
    const bullets = (intro.match(/^- \*\*/gm) ?? []).length
    assert.match(PROMPT, new RegExp(`${['', 'One', 'Two', 'Three', 'Four', 'Five'][bullets]} things about the ledger`))
})

test('a blocker at sizing is stated, never answered by reopening a settled gate', () => {
    // Seen live: the marked account was empty and the desk put the entries table back up, which
    // reads as "choose again" about a choice the user had already made.
    const sizing = PROMPT.slice(PROMPT.indexOf('## Size comes from the user'))
    assert.match(sizing, /A blocker at sizing is a blocker, not a reason to go back/)
    assert.match(sizing, /do not re-offer\s+the ways in/)
    assert.match(sizing, /balance is \*\*zero\*\*/)
    assert.match(sizing, /do not dress it up as not being\s+able to see it/)
})

test('the chosen entries land as scenarios or as legs, and the prompt says which', () => {
    // Live: two alternatives were authored as two legs of one premise, which the server reads as
    // a scale-in and then cannot finish — the user was asked for entries they had already chosen.
    const section = PROMPT.slice(PROMPT.indexOf('**entries — how to get in'), PROMPT.indexOf('**sizing —'))
    assert.match(section, /`alternatives` → ONE SCENARIO PER ENTRY/)
    assert.match(section, /`scale_in` → ONE SCENARIO, several entry LEGS/)
    assert.match(section, /Never put two alternatives in one scenario as two legs/)
    // And the thing Roy actually wanted: different sizes per way in is correct, not a problem.
    assert.match(section, /that is\s+correct, not a problem to flag/)
})

test('Mentor asks for his own output budget (MENTOR_MAX_TOKENS — the reasoning counts against it); runAgentStream passes it on', async () => {
    const { MENTOR_MAX_TOKENS } = await import('../../services/agents/mentor.agent.service.js')
    const { runAgentStream } = await import('../../services/agentIO.js')
    let asked = null
    await mentorAgentService.chatStream({ messages: [{ role: 'user', content: 'hi' }], _run: async (a) => { asked = a.maxTokens; return '' } })
    assert.equal(asked, MENTOR_MAX_TOKENS)
    assert.ok(MENTOR_MAX_TOKENS > 16_000)
    let got = null
    await runAgentStream({ log: '[mentorAgent]', messages: [], systemPrompt: 'S', tools: [], toolHandlers: {}, maxTokens: 32_000,
        _resolve: () => ({ model: 'm', streamFn: async (a) => { got = a; return 'raw' }, provider: 'p' }) })
    assert.equal(got.maxTokens, 32_000)
    let other = null
    await runAgentStream({ log: '[x]', messages: [], systemPrompt: 'S', tools: [], toolHandlers: {},
        _resolve: () => ({ model: 'm', streamFn: async (a) => { other = a; return 'raw' }, provider: 'p' }) })
    assert.equal('maxTokens' in other, false, 'another desk sends none — the provider keeps its default')
})
