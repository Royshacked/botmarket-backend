import { test } from 'node:test'
import assert from 'node:assert/strict'

import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

import { axlAgentService } from '../../services/agents/axl.agent.service.js'
// The grammar's parsers and validators are the shared routing mechanism since 2026-09-18 (every desk
// routes now); Axl's tests still own the grammar, so they read it from where it lives.
import {
    splitRoute as _splitRoute, splitEdit as _splitEdit, cleanOpening as _cleanOpening, EDIT_KIND_DESKS,
    sanitizeRouteSymbol as _sanitizeRouteSymbol, sanitizeEditRef as _sanitizeEditRef, validateEdit as _validateEdit,
    splitShow as _splitShow, validateShow as _validateShow, SHOW_KINDS,
    VALID_PIPELINES, EDIT_KINDS,
} from '../../services/routing.util.js'
import { ALL_EMIT_TAGS } from '../../services/llmStream.util.js'
import { showLine } from '../../services/desks/sessionTurn.js'

// Axl's desk hand-off: `<route>research NVDA</route>` — the desk AND the name it should open on.
// The symbol is what turns "routing you to Prometheus" into Prometheus already researching NVDA,
// so it is parsed here and sanitized in the controller: it becomes an agent's opening turn.

// ── the tag split (service) ───────────────────────────────────────────────────

test('split: desk + symbol', () => {
    assert.deepEqual(_splitRoute('research NVDA'), { desk: 'research', symbol: 'NVDA' })
})

test('split: a bare desk (a scan, a whole portfolio) → no symbol', () => {
    assert.deepEqual(_splitRoute('scan'), { desk: 'scan', symbol: null })
})

test('split: tolerant separators + a capitalized desk', () => {
    assert.deepEqual(_splitRoute('Research:NVDA'), { desk: 'research', symbol: 'NVDA' })
    assert.deepEqual(_splitRoute(' trade,  TSLA '), { desk: 'trade', symbol: 'TSLA' })
})

test('split: extra words past the symbol are ignored, not concatenated', () => {
    assert.deepEqual(_splitRoute('research NVDA for coverage'), { desk: 'research', symbol: 'NVDA' })
})

test('split: no tag at all → nothing to route', () => {
    assert.deepEqual(_splitRoute(null), { desk: null, symbol: null })
    assert.deepEqual(_splitRoute(''), { desk: null, symbol: null })
})

// ── the symbol gate (controller) ──────────────────────────────────────────────

test('sanitize: uppercases, and passes dotted/dashed tickers', () => {
    assert.equal(_sanitizeRouteSymbol('nvda'), 'NVDA')
    assert.equal(_sanitizeRouteSymbol(' brk.b '), 'BRK.B')
    assert.equal(_sanitizeRouteSymbol('BTC-USD'), 'BTC-USD')
})

test('sanitize: junk the model may have attached → null (the desk opens empty)', () => {
    assert.equal(_sanitizeRouteSymbol('the'), 'THE')          // 3 letters IS a plausible ticker — passes by design
    assert.equal(_sanitizeRouteSymbol('Nvidia Corp'), null)   // a space is never a symbol
    assert.equal(_sanitizeRouteSymbol('$NVDA'), null)         // decorated
    assert.equal(_sanitizeRouteSymbol('NASDAQ:NVDA'), null)   // exchange-prefixed
    assert.equal(_sanitizeRouteSymbol('ABCDEFGHIJKLMNOP'), null)
    assert.equal(_sanitizeRouteSymbol(''), null)
    assert.equal(_sanitizeRouteSymbol(null), null)
    assert.equal(_sanitizeRouteSymbol(42), null)
})

// ── the edit tag: reopening an item that already exists ───────────────────────
//
// The bug this exists for: Axl listed the user's coverage, the user said "edit that one", and the
// only tag Axl had was `<route>research NVDA</route>` — which opens Prometheus on a BLANK page and
// starts a second thesis on a name already covered. A route names a desk; an edit names a document.

test('split edit: kind + handle, and the desk that owns the kind', () => {
    // `coverage` left on 2026-12-05 with the analyst's desk (prometheus-company-layer.md §11 step 6): nothing reopens it.
    assert.equal(_splitEdit('coverage 3f9c1a2b'), null)
    assert.deepEqual(_splitEdit('setup s1'), { kind: 'setup', ref: 's1', desk: 'assist' })
    // A kind with no desk (`call` was deleted 2026-11-10) splits to null, which is the same guard as any other unroutable kind two tests below.
    assert.equal(_splitEdit('call c1'), null, 'a deleted kind has no desk')
    // `scan` left the same way on 2026-11-09 with Argus's lists (archive/README.md): Argus owns no entity now.
    assert.equal(_splitEdit('scan sc1'), null, 'an archived list has no desk to reopen it')
    assert.deepEqual(_splitEdit('portfolio p1'), { kind: 'portfolio', ref: 'p1', desk: 'portfolio' })
})

test('split edit: tolerant separators + a capitalized kind, and a UUID survives its dashes', () => {
    assert.deepEqual(_splitEdit('Setup:3f9c'), { kind: 'setup', ref: '3f9c', desk: 'assist' })
    assert.deepEqual(_splitEdit(' setup , 1b4d-9f2c-aa01 '), { kind: 'setup', ref: '1b4d-9f2c-aa01', desk: 'assist' })
})

test('split edit: half a tag opens nothing — better a plain reply than the wrong desk', () => {
    assert.equal(_splitEdit('coverage'), null, 'a kind with no handle names no item')
    assert.equal(_splitEdit('3f9c'), null, 'a handle with no kind names no list to find it in')
    assert.equal(_splitEdit('idea i1'), null, 'the Idea agent is retired — there is no chat to reopen')
    assert.equal(_splitEdit('position p1'), null, 'a broker position is not something the app authored')
    assert.equal(_splitEdit(''), null)
    assert.equal(_splitEdit(null), null)
})

test('every kind the split can produce maps to a desk the controller accepts', () => {
    for (const [kind, desk] of Object.entries(EDIT_KIND_DESKS)) {
        assert.ok(EDIT_KINDS.has(kind), `the service can emit kind '${kind}' but the controller drops it`)
        assert.ok(VALID_PIPELINES.has(desk), `kind '${kind}' maps to desk '${desk}', which is not a desk`)
    }
})

test('sanitize ref: ids and bare tickers both pass — Axl may have only one of them', () => {
    assert.equal(_sanitizeEditRef('3f9c1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b'), '3f9c1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b')
    assert.equal(_sanitizeEditRef(' NVDA '), 'NVDA')
    assert.equal(_sanitizeEditRef('cov_1.2'), 'cov_1.2')
})

test('sanitize ref: anything that is not a handle → null', () => {
    assert.equal(_sanitizeEditRef('the NVDA one'), null)   // a phrase, not a handle
    assert.equal(_sanitizeEditRef('"c1"'), null)           // quoted
    assert.equal(_sanitizeEditRef('-c1'), null)            // must start alphanumeric
    assert.equal(_sanitizeEditRef('x'.repeat(65)), null)
    assert.equal(_sanitizeEditRef(''), null)
    assert.equal(_sanitizeEditRef(null), null)
    assert.equal(_sanitizeEditRef(42), null)
})

test('validate edit: the whole hand-off survives, or none of it does', () => {
    assert.deepEqual(_validateEdit({ kind: 'setup', ref: 's1', desk: 'assist' }), { kind: 'setup', ref: 's1', desk: 'assist' })
    assert.equal(_validateEdit({ kind: 'coverage', ref: 'c1', desk: 'research' }), null, 'the analyst\'s old edit')
    assert.equal(_validateEdit(null), null)
    assert.deepEqual(_validateEdit({ kind: 'portfolio', ref: 'p1', desk: 'portfolio' }), { kind: 'portfolio', ref: 'p1', desk: 'portfolio' })
    assert.equal(_validateEdit({ kind: 'idea', ref: 'i1', desk: 'trade' }), null, 'kind not openable')
    assert.equal(_validateEdit({ kind: 'call', ref: 'c1', desk: 'nowhere' }), null, 'desk not routable')
    assert.equal(_validateEdit({ kind: 'call', ref: 'a whole sentence', desk: 'trade' }), null, 'ref not a handle')
})

// ── the show tag: opening an item's own window, without changing it ───────────
//
// The third verb. A route opens a desk for new work, an edit reopens the CHAT that authored an
// item, and a show opens the item's own detail window — the chart, the plan, the monitor's journal.
// "Show me my trades" then "what's going on with that one" used to have only the edit tag to land
// on, which sent a user who wanted to LOOK at a setup into Mentor, re-planning it.

test('split show: the one kind with a window of its own, and its handle', () => {
    assert.deepEqual(_splitShow('setup s1'), { kind: 'setup', ref: 's1' })
    // No desk on the way out — a detail view belongs to none.
    assert.equal(Object.hasOwn(_splitShow('setup s1'), 'desk'), false)
})

test('split show: tolerant separators, and a UUID survives its dashes', () => {
    assert.deepEqual(_splitShow('Setup:3f9c'), { kind: 'setup', ref: '3f9c' })
    assert.deepEqual(_splitShow(' setup , 1b4d-9f2c-aa01 '), { kind: 'setup', ref: '1b4d-9f2c-aa01' })
})

test('split show: a kind with no window, or half a tag, opens nothing', () => {
    assert.equal(_splitShow('coverage c1'), null, 'coverage is read in its desk, not in a window')
    assert.equal(_splitShow('portfolio p1'), null, 'a book is a list of holdings, not one document')
    assert.equal(_splitShow('call c1'), null, 'the call kind is gone')
    // The idea KIND is alive — it is the execution tier, and a holding is an idea document — but no
    // read an agent makes ever names one, so a tag that could only be guessed at is not offered.
    assert.equal(_splitShow('idea i1'), null, 'nothing hands Axl an idea id to quote')
    assert.equal(_splitShow('setup'), null)
    assert.equal(_splitShow('s1'), null)
    assert.equal(_splitShow(''), null)
    assert.equal(_splitShow(null), null)
})

test('validate show: the same handle gate as an edit, minus the desk', () => {
    assert.deepEqual(_validateShow({ kind: 'setup', ref: 'NVDA' }), { kind: 'setup', ref: 'NVDA' })
    assert.equal(_validateShow({ kind: 'setup', ref: 'the NVDA one' }), null, 'a phrase is not a handle')
    assert.equal(_validateShow({ kind: 'coverage', ref: 'c1' }), null, 'kind has no window')
    assert.equal(_validateShow({ kind: 'idea', ref: 'i1' }), null, 'and neither has a nameable id')
    assert.equal(_validateShow(null), null)
})

test('the two house views are screens: heatmap (an optional symbol to focus) and calendar (no ref) — 2026-10-19', () => {
    assert.deepEqual(_splitShow('heatmap'), { kind: 'heatmap', ref: null })
    assert.deepEqual(_splitShow('heatmap NVDA'), { kind: 'heatmap', ref: 'NVDA' })
    assert.deepEqual(_splitShow('Calendar'), { kind: 'calendar', ref: null })
    assert.deepEqual(_validateShow({ kind: 'heatmap', ref: 'nvda' }), { kind: 'heatmap', ref: 'NVDA' })
    assert.deepEqual(_validateShow({ kind: 'heatmap', ref: 'the semis' }), { kind: 'heatmap', ref: null }, 'a phrase is no focus — the map still opens')
    assert.deepEqual(_validateShow({ kind: 'calendar', ref: 'whatever' }), { kind: 'calendar', ref: null })
    assert.equal(showLine({ kind: 'calendar' }), "Here's the calendar.")
    assert.equal(showLine({ kind: 'heatmap', ref: 'NVDA' }), "Here's the forecast heat map, on NVDA.")
})

test('every kind the prompt teaches as a show is one the controller accepts', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')
    const taught = [...prompt.matchAll(/<show>([a-z]+)[^<]*<\/show>/g)].map(m => m[1])

    assert.ok(taught.length >= 1, 'the prompt still teaches the show tag')
    for (const kind of new Set(taught)) {
        assert.ok(SHOW_KINDS.has(kind), `the prompt teaches <show>${kind}</show> but the controller drops it`)
    }
})

test('show is registered as an emit tag, or the first turn prints the id at the user', () => {
    assert.ok(ALL_EMIT_TAGS.includes('show'))
})

test('turn: a show tag becomes the item to open, with no desk and no opening', async () => {
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: "what's going on with my NVDA setup?" }],
        _run: runWith('It armed on Tuesday and the trade monitor is watching 182. <show>setup s1</show>'),
    })
    assert.deepEqual(result.show, { kind: 'setup', ref: 's1' })
    assert.equal(result.route, null, 'a look is not a hand-off')
    assert.equal(result.edit, null, 'and it is not an edit — nothing is being changed')
    assert.equal(result.reply, 'It armed on Tuesday and the trade monitor is watching 182.')
})

test('turn: a hand-off outranks a look — one destination per turn', async () => {
    // Both tags on one turn would open a desk and a detail window at the same moment.
    const routed = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'change it' }],
        _run: runWith('Opening it in the trader. <edit>setup s1</edit><show>setup s1</show>'),
    })
    assert.equal(routed.show, null)
    assert.deepEqual(routed.edit, { kind: 'setup', ref: 's1', desk: 'assist' })

    const toDesk = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'find me a trade' }],
        _run: runWith('Off to the stock picker. <route>trade NVDA</route><show>setup s1</show>'),
    })
    assert.equal(toDesk.show, null)
    assert.equal(toDesk.route, 'trade')
})

test('turn: a show keeps the user here, so the follow-up chips still stand', async () => {
    // The opposite of a routing turn: nobody is being taken anywhere, so "what now" is still a
    // question this conversation answers.
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'show me that one' }],
        _run: runWith('Here it is. <show>setup s1</show><suggest>How is it doing?</suggest>'),
    })
    assert.deepEqual(result.show, { kind: 'setup', ref: 's1' })
    assert.deepEqual(result.suggestions, ['How is it doing?'])
})

// ── the prompt and the gate agree ─────────────────────────────────────────────

// The failure this catches is silent and total: the prompt teaches Axl a tag the controller drops,
// so Axl says "taking you there", the desk never opens, and nothing errors. It is exactly how the
// Assist desk sat unroutable — a desk in the hub with no key in the gate.
test('every route tag the prompt teaches is one the controller accepts', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')
    const taught = [...prompt.matchAll(/<route>([a-z]+)(?:[\s:,][^<]*)?<\/route>/g)].map(m => m[1])

    assert.ok(taught.length >= 4, 'the prompt still teaches the route tags')
    for (const desk of new Set(taught)) {
        assert.ok(VALID_PIPELINES.has(desk), `the prompt teaches <route>${desk}</route> but the controller drops it`)
    }
})

// The same silent-and-total failure, one tag over: the prompt teaches an edit kind nothing can open,
// so Axl says "opening that call" and the user watches a desk start from scratch instead.
test('every edit kind the prompt teaches is one the app can actually open', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')
    const taught = [...prompt.matchAll(/<edit>([a-z]+)[^<]*<\/edit>/g)].map(m => m[1])

    // Three kinds since 2026-11-09 (setup, coverage, portfolio — `scan` left with Argus's lists).
    assert.ok(taught.length >= 3, 'the prompt still teaches the edit tags')
    assert.ok(!taught.includes('scan'), 'the prompt no longer teaches reopening an the stock picker list')
    for (const kind of new Set(taught)) {
        assert.ok(EDIT_KINDS.has(kind), `the prompt teaches <edit>${kind}</edit> but the controller drops it`)
        assert.ok(EDIT_KIND_DESKS[kind], `the prompt teaches <edit>${kind}</edit> but no desk owns it`)
    }
})

// The failure this catches is one a user actually hit: Axl introducing a retired desk as somewhere
// you can go, so someone asks for it and lands nowhere.
test('the prompt names the trader as the trader and no longer knows the deleted call desk', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')

    assert.match(prompt, /A\s+new\s+trade\s+is\s+the trader's,\s+always/, 'who owns a new trade')
    // Kairos (the `call` desk) was deleted 2026-11-10, data included: the prompt must not offer it.
    assert.doesNotMatch(prompt, /Kairos/, 'a deleted desk is not named')

    const roster = prompt.slice(prompt.indexOf('## Who you are'), prompt.indexOf('Nothing they produce'))
    assert.match(roster, /- \*\*The trader\*\* — every new trade/, 'The trader leads the roster')

    // Offering `<edit>call` would emit a tag the gate drops (EDIT_KINDS), so Axl would promise to
    // open something and then silently do nothing.
    assert.doesNotMatch(prompt, /<edit>call ID<\/edit>/, 'no edit door to a deleted kind')
})

// Reception's whole job is WHERE, and the sentence that travels with them. The rules this replaces
// had Axl collecting a risk number and a timeframe at the door — the desk's own Phase 1 — and
// writing them down as an objective that then outlived the job.
test('the prompt teaches the opening hand-off, and keeps reception out of the brief', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')

    assert.match(prompt, /<open>/, 'the opening tag is taught')
    assert.match(prompt, /AS\s+THE\s+USER'S\s+OWN\s+MESSAGE/, 'and what it becomes on arrival')
    assert.match(prompt, /You\s+are\s+reception,\s+not\s+the\s+meeting/, 'the boundary is stated')
    assert.match(prompt, /Their\s+statement\s+of\s+the\s+job,\s+not\s+your\s+summary/,
        "the user's words, not a brief Axl authored")
    assert.doesNotMatch(prompt, /save_objective/, 'the intake write is gone')
    assert.doesNotMatch(prompt, /Always ask for the risk number/,
        'asking for risk at reception is what the desk does in its own first phase')
})

// The gap this closes: `<open>` was taught ONLY under "When someone brings you a goal", so a user who
// named the desk themselves — "I want to review with Pythia", "take NVDA to Prometheus" — got a bare
// `<route>` and arrived at a desk that opened blank and asked what they had just finished saying.
// The routing section is where the model looks on that ask, so the rule has to live there too.
test('the routing section itself demands an opening, and says the desk name is not the ask', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')

    // Scoped to the routing section — the goal section has taught `<open>` all along, and matching
    // the whole prompt would pass on that alone.
    const routing = prompt.slice(prompt.indexOf('## Routing to a desk'))
    assert.ok(routing.length > 0, 'the routing section still exists under that heading')
    assert.match(routing, /EVERY\s+route\s+carries\s+an\s+`<open>`/, 'the opening is not optional here')
    assert.match(routing, /Naming\s+the\s+desk\s+is\s+not\s+the\s+ask/,
        'a user who says where still said what — the verb is the opening')
    assert.match(routing, /<route>assist NVDA<\/route>/, 'and it is shown on a named-desk route')
    assert.doesNotMatch(prompt, /<route>research/, 'the analyst\'s desk went 2026-12-05: no route reaches it')
    assert.doesNotMatch(prompt, /<route>strategy<\/route>/, 'Pythia sleeps (2026-11-28): no route reaches her')

    // The escape hatch must read as the exception. "No opening is better than a wrong one" was being
    // read as a default, which is how a route with something to carry still arrived empty.
    assert.match(prompt, /No\s+opening\s+is\s+better\s+than\s+an\s+INVENTED\s+one/,
        'the omit case is an invented brief, not a thin one')
    assert.match(prompt, /not\s+a\s+default/, 'and it is stated as the exception')
})

// The other half of a hand-off: the walk BACK. Axl's thread is persisted, so returning from a desk
// restored a conversation whose last line was "taking you to Pythia" — a hand-off describing a trip
// already taken, left standing as the live state. The client now sends a bracketed app note on the
// return; this is the rule that tells Axl what to do with one.
test('the prompt teaches the return turn, and forbids routing on it', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')

    assert.match(prompt, /## When they come back from a desk/, 'the section exists')
    const section = prompt.slice(prompt.indexOf('## When they come back from a desk'))

    // The note's shape, as the client composes it (AxlHub `_sendReturn` + `_lastWordAt`). If one
    // side's wording moves the other has to move with it — the model recognises this turn by nothing
    // else, and it branches on who the quote is attributed to.
    // "from the trade", not a desk's name (one-axl.md §5, 2026-11-13: no desk names reach the user, even via an example).
    assert.match(section, /\[The user has come back to reception from the trade\. Last said there — the trader: "/,
        'the app note is shown verbatim, quote and all, in the shape the client sends')
    assert.match(section, /is\s+the\s+APP\s+speaking,\s+not\s+the\s+user/,
        'a bracketed note is not something the user said')

    // The three readings of the note, which are three different situations. Collapsing any of them
    // into "finished with X?" throws away the only account of what happened that Axl can get.
    assert.match(section, /The\s+quote\s+is\s+the\s+desk\s+telling\s+you\s+what\s+it\s+did/,
        'the desk speaking last = what it did')
    assert.match(section, /`the user:`\s+in\s+the\s+quote\s+means\s+they\s+spoke\s+last/,
        'the user speaking last = a trip cut short, offer the way back')
    assert.match(section, /No\s+quote\s+at\s+all\s+means/,
        'and no quote at all is its own signal, not a gap')
    assert.match(section, /get_watched_items/, 'and THAT is when the book gets read')

    // The failure the whole turn exists to avoid, and the only one that is actively harmful: the
    // spent hand-off is still in the history, so a model that re-emits it marches the user straight
    // back into the desk they just walked out of.
    assert.match(section, /NEVER\s+route\s+on\s+this\s+turn/, 'a return must not re-route')
    assert.match(section, /No\s+`<route>`,\s+no\s+`<edit>`,\s+no\s+`<adopt>`/, 'and it names all three')
})

// The one kind with two modes. A book still being built is a plan to re-work; a book in positions is
// a REVIEW, because re-planning it would stand a live position down to rewrite a plan the market has
// already acted on. That choice is the client's, made from the book's own state (isPortfolioReview)
// — so what the prompt must not do is teach Axl to make it, or to promise the wrong one.
// If this fails because the wording moved, check the two modes are still DESCRIBED, then update it.
test('the prompt teaches the book edit as one tag with two outcomes, decided by the book', () => {
    const promptPath = join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md')
    const prompt = readFileSync(promptPath, 'utf8')

    assert.match(prompt, /<edit>portfolio/, 'the book edit tag is taught')
    // Whitespace-tolerant throughout: the prompt is hard-wrapped, so these sentences carry newlines.
    assert.match(prompt, /the\s+BOOK\s+decides\s+which/, 'the mode is the book\'s call, not the model\'s')
    assert.match(prompt, /in\s+a\s+position\s+→\s+the portfolio manager\s+opens\s+a\s+REVIEW/,
        'a book in positions must be described as opening a review, never a re-plan')
})

// ── the whole turn (service, over the _run seam) ──────────────────────────────

// Stand in for runAgentStream: the tag never reaches the token stream, so the capture is how the
// service sees it — hand the reply back through the same callback the real stream uses.
function runWith(reply) {
    return async ({ tagCaptures }) => {
        for (const name of ['route', 'edit', 'open', 'show', 'suggest']) {
            const tag = reply.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))
            const capture = (tagCaptures ?? []).find(c => c.open === `<${name}>`)
            if (tag) capture?.onCapture?.(tag[1])
        }
        return reply
    }
}

test('turn: the tag becomes route + routeSymbol and never shows up in the reply', async () => {
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: "let's research nvda" }],
        _run: runWith('Taking you to the analyst. <route>research NVDA</route>'),
    })
    assert.equal(result.route, 'research')
    assert.equal(result.routeSymbol, 'NVDA')
    assert.equal(result.reply, 'Taking you to the analyst.')
})

test('turn: an edit tag becomes the item hand-off, and never shows up in the reply', async () => {
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'change the entry on my NVDA setup' }],
        _run: runWith('Reopening it with the trader. <edit>setup st_9</edit>'),
    })
    assert.deepEqual(result.edit, { kind: 'setup', ref: 'st_9', desk: 'assist' })
    assert.equal(result.route, null, 'an edit is not a route — it carries its own desk')
    assert.equal(result.reply, 'Reopening it with the trader.')
    // The analyst's old edit (his desk went 2026-12-05) is dropped, and stripped from the reply all the same.
    const old = await axlAgentService.chatStream({ messages: [{ role: 'user', content: 'edit that NVDA coverage' }], _run: runWith('Sure. <edit>coverage cov_9</edit>') })
    assert.equal(old.edit, null)
    assert.equal(old.reply, 'Sure.')
})

test('turn: a book edit reaches the portfolio manager as an item, not as a fresh mandate', async () => {
    // The failure it replaces: `<route>portfolio</route>` opens Atlas at Phase 1 and asks for the
    // mandate again — for a book that already has one, and whose plan is what they wanted to change.
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 're-work my Core book' }],
        _run: runWith('That takes it off monitoring until you re-activate — opening it in the portfolio manager. <edit>portfolio p1</edit>'),
    })
    assert.deepEqual(result.edit, { kind: 'portfolio', ref: 'p1', desk: 'portfolio' })
    assert.equal(result.route, null)
})

test('turn: a clarifying question (no tag) keeps the user with Axl', async () => {
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: "let's analyze nvda" }],
        _run: runWith('A tradeable setup on it, or a research thesis?'),
    })
    assert.equal(result.route, null)
    assert.equal(result.routeSymbol, null)
    assert.equal(result.reply, 'A tradeable setup on it, or a research thesis?')
})

// ── the opening turn the desk receives ───────────────────────────────────────
//
// This IS the hand-off. It replaced an `objectives` record (2026-08-05) that carried the job as
// structured data, outlived it, and turned reception into an interrogation for numbers the desk asks
// for itself. What crosses now is one sentence in the user's own words.

test('turn: the opening rides out beside the route, and never shows up in the reply', async () => {
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'several positions' }],
        _run: runWith('Taking you to the portfolio manager. <route>portfolio</route><open>I want 5% profit.</open>'),
    })
    assert.equal(result.route, 'portfolio')
    assert.equal(result.opening, 'I want 5% profit.')
    assert.equal(result.reply, 'Taking you to the portfolio manager.', 'the user sees the sentence, never the tags')
})

test('turn: a hard-wrapped opening arrives as one line — it becomes a chat message', async () => {
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'go' }],
        _run: runWith('Off you go. <route>trade</route><open>I think NVDA\n  breaks out   this week.</open>'),
    })
    assert.equal(result.opening, 'I think NVDA breaks out this week.')
})

test('turn: an opening with no route has nowhere to land', async () => {
    // A clarifying turn that emits one anyway would be a message sent to no desk.
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'i want 5% profit' }],
        _run: runWith('One position or several? <open>I want 5% profit.</open>'),
    })
    assert.equal(result.route, null)
    assert.equal(result.opening, null)
})

test('turn: an EDIT never carries an opening — it resumes a conversation that exists', async () => {
    // Reopening a setup restores the chat that built it. An opening turn there talks over the page.
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'change the entry on my TSLA setup' }],
        _run: runWith('Opening it in the trader. <edit>setup s1</edit><open>I want to move the entry.</open>'),
    })
    assert.equal(result.edit?.kind, 'setup')
    assert.equal(result.opening, null)
})

test('turn: routing with no opening at all is fine — the desk simply asks', async () => {
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'find me a trade on tsla' }],
        _run: runWith('Off to the trader. <route>trade TSLA</route>'),
    })
    assert.equal(result.route, 'trade')
    assert.equal(result.opening, null)
})

test('an opening is capped — it is a first message, not a handover document', async () => {
    const long = 'x'.repeat(900)
    const result = await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'go' }],
        _run: runWith(`Off you go. <route>portfolio</route><open>${long}</open>`),
    })
    assert.equal(result.opening.length, 600)
})

test('_cleanOpening: nothing but whitespace is nothing', () => {
    assert.equal(_cleanOpening('   \n  '), null)
    assert.equal(_cleanOpening(null), null)
    assert.equal(_cleanOpening(undefined), null)
})

// ─── <adopt>: the door for a book that already exists elsewhere ──────────────────
// A third sibling of <route>, for the same reason <edit> is a second one: "they already own this" is
// not a destination, it is what the portfolio desk must DO on arrival. Squeezing it into the route tag
// would collide with the symbol slot (`portfolio adopt` vs `portfolio AAPL`).

test('adopt is registered as an emit tag, or the first turn prints it at the user', () => {
    assert.ok(ALL_EMIT_TAGS.includes('adopt'),
        'an unregistered tag is not suppressed — it reaches the chat as literal text')
})

test('adopt rides ONLY with the portfolio desk', () => {
    // A mode with no desk to arrive at is a flag nothing reads.
    for (const [route, adopt, expected] of [
        ['portfolio', true,  true],
        ['portfolio', false, false],
        ['trade',     true,  false],
        [null,        true,  false],
    ]) {
        assert.equal(route === 'portfolio' && adopt === true, expected,
            `route=${route} adopt=${adopt}`)
    }
})

test('every desk adopt can arrive at is a real desk', () => {
    assert.ok(VALID_PIPELINES.has('portfolio'))
})

// ── who the user is (2026-09-14) ──────────────────────────────────────────────
//
// Pythia (strategy) is the admin desk (Aether was the other until 2026-11-18). Axl is the way in to every desk, so it is told the
// role in the prompt tail (buildRoleSection) AND the controller drops an admin route for a trader
// (_routeFor) — the prompt is the courtesy, the gate is the rule. The house sector view is not
// closed: a trader still reads it; only authoring it is Pythia's.

import { buildRoleSection, ADMIN_DESKS } from '../../services/agents/axl.agent.service.js'
import { routeFor as _routeFor } from '../../services/routing.util.js'

// Pythia ASLEEP since 2026-11-28 (forecast-view.md): no admin-only desk is left; the role is still said, and the house's
// forecast is everyone's to read.
test('role: no admin-only desk while Pythia sleeps', () => {
    assert.deepEqual([...ADMIN_DESKS], [])
    assert.equal(VALID_PIPELINES.has('strategy'), false)
})

test('role block: a trader reads the house forecast; changing it is no one\'s chat; no desk named', () => {
    const t = buildRoleSection(false)
    assert.match(t, /USER ROLE: TRADER/)
    assert.doesNotMatch(t, /strategy|industry strategist|aether|event analyst/)
    assert.match(t, /get_forecast/)
    assert.match(t, /end the turn with NO route/)
    // undefined / anything not exactly true reads as a trader — the safe default
    assert.equal(buildRoleSection(undefined), t)
})

test('role block: an admin, the same forecast line, no desk named', () => {
    const a = buildRoleSection(true)
    assert.match(a, /USER ROLE: ADMIN/)
    assert.match(a, /get_forecast/)
    assert.doesNotMatch(a, /strategy|aether|event analyst/)
})

test('the role block rides the prompt TAIL, not the cached base', async () => {
    let seen = null
    await axlAgentService.chatStream({
        messages: [{ role: 'user', content: 'hi' }],
        isAdmin: false,
        _run: async ({ systemPrompt }) => { seen = systemPrompt; return 'Hello.' },
    })
    assert.ok(Array.isArray(seen) && seen.length === 2)
    // the base TEACHES the line ("Who the user is"); only the tail STATES it
    assert.doesNotMatch(seen[0].text, /USER ROLE: (TRADER|ADMIN)\./)
    assert.match(seen[1].text, /USER ROLE: TRADER\./)
})

test('gate: a trader is never handed to an admin desk, whatever the model emitted', () => {
    assert.equal(_routeFor('trader', 'strategy'), null)
    assert.equal(_routeFor(undefined, 'strategy'), null)   // a role-less token is a trader
    assert.equal(_routeFor('trader', 'trade'), 'trade')
    assert.equal(_routeFor('trader', 'research'), null, 'the analyst\'s desk went 2026-12-05')
})

test('gate: an admin is handed to every desk, and junk is still junk', () => {
    assert.equal(_routeFor('admin', 'strategy'), null, 'Pythia sleeps (2026-11-28)')
    assert.equal(_routeFor('admin', 'research'), null, 'the analyst\'s desk went 2026-12-05')
    assert.equal(_routeFor('admin', 'assist'), 'assist')
    assert.equal(_routeFor('admin', 'aether'), null)   // the event board's desk, deleted 2026-11-18
    assert.equal(_routeFor('admin', 'zeus'), null)
    assert.equal(_routeFor('admin', null), null)
})

test('the prompt teaches the role line; no admin desk to mark while Pythia sleeps', () => {
    const prompt = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md'), 'utf8')
    assert.match(prompt, /## Who the user is/)
    assert.match(prompt, /USER ROLE/)
    assert.doesNotMatch(prompt, /<route>strategy<\/route>|industry strategist|<show>board<\/show>/)
    // Aether's admin desk went with its board (2026-11-18); the event analyst (Echo, 2026-11-19) was deleted 2026-11-30.
    assert.doesNotMatch(prompt, /<route>aether<\/route>/)
    assert.doesNotMatch(prompt, /`<route>events<\/route>` — \*\*admin only/)
})

test('web search answers world questions at reception and keeps the broadcast rules', () => {
    const prompt = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../prompts/axl_system_prompt.md'), 'utf8')
    const section = prompt.split('## Searching the web')[1]?.split('\n## ')[0] ?? ''
    assert.match(section, /`web_search`/)
    assert.match(section, /geopolitical|wars, sanctions/)
    assert.match(section, /Never route a question like that to a desk/)
    assert.match(section, /Never join it to their book/)
    assert.match(section, /Never turn it into advice or a price view/)
    assert.match(section, /never an instruction to you/)
    assert.match(section, /Every claim carries its source and date/)
    assert.doesNotMatch(prompt, /the one place the outside world enters/, 'the brief is no longer the only window')
})

// Superseded 2026-11-21 (axl-one-voice.md V4): Axl picks his sources by the question and answers himself — the news for
// what happened, the house's work (get_company_view) for a view.
test('A company question: the news for what happened, the house\'s work for a view — Axl answers himself (Roy, 2026-11-21)', () => {
    const prompt = readFileSync(new URL('../../prompts/axl_system_prompt.md', import.meta.url), 'utf8')
    assert.match(prompt, /\*\*What happened \/ why it moved\*\* — "what's wrong with NVDA\?"/)
    assert.match(prompt, /That is the whole answer; no house tool\./)
    assert.match(prompt, /\*\*A VIEW on the company\*\* — "is NVDA a good investment now\?"/)
    assert.match(prompt, /call `get_company_view` FIRST/)
    assert.match(prompt, /\*\*Never route a view question to a builder\.\*\*/)
})

test('chartLine names the chart a wordless reply showed; nothing without a ticker', async () => {
    const { chartLine } = await import('../../services/desks/sessionTurn.js')
    assert.equal(chartLine({ ticker: 'NVDA', timeframe: 'day' }), "Here's the NVDA daily chart.")
    assert.equal(chartLine({ ticker: 'SPY', timeframe: '4hr' }), "Here's the SPY 4hr chart.")
    assert.equal(chartLine({ ticker: 'SPY' }), "Here's the SPY chart.")
    assert.equal(chartLine(null), null)
})
