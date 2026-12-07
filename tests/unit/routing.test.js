import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildRouteRule, makeRouteCapture, mayRoute, routeFields, ROUTABLE_DESKS, ROUTE_TAGS } from '../../services/routing.util.js'
import { mentorAgentService }    from '../../services/agents/mentor.agent.service.js'
import { portfolioAgentService } from '../../services/agents/portfolio.agent.service.js'
import { strategyAgentService }  from '../../services/agents/strategy.agent.service.js'

// Desk-to-desk routing — ONE mechanism for every agent. A user at any desk says "send NVDA to
// Prometheus" and the desk emits the grammar Axl has always spoken (`<route>` + `<open>`); the
// controller validates it with the same tier Axl's does; the client lands it on the same doorway.
// What this file guards: that each desk carries the rule, captures the tags, strips them from the
// reply and returns the fields — and that no desk lists its own door or an admin desk.

// ── the rule ─────────────────────────────────────────────────────────────────
test('the rule lists every routable desk but the sender\'s own', () => {
    const atlas = buildRouteRule('portfolio')
    assert.match(atlas, /Sending the user to another role/)
    // The analyst's desk went on 2026-12-05 (prometheus-company-layer.md §11 step 6): no rule offers `research`.
    assert.doesNotMatch(atlas, /`research`/)
    assert.match(atlas, /\*\*the trader\*\* \(`assist`\)/)
    assert.doesNotMatch(atlas, /\*\*the portfolio manager\*\* \(`portfolio`\)/, 'The portfolio manager offers its own door')

    // Argus (the stock picker) was deleted on 2026-11-28 (forecast-view.md §7) — no rule offers `scan`.
    for (const agent of ['mentor', 'portfolio']) assert.doesNotMatch(buildRouteRule(agent), /`scan`|`research`/, agent)
})

test('the rule never offers an admin desk, and teaches the grammar and the ask-gate', () => {
    for (const agent of ['mentor', 'portfolio', 'strategy']) {
        const rule = buildRouteRule(agent)
        assert.doesNotMatch(rule, /`strategy`|`aether`|the industry strategist/, `${agent}'s rule offers an admin desk`)
        assert.match(rule, /<route>\w+ NVDA<\/route>/)
        assert.match(rule, /<open>/)
        // The opening is not optional. A bare route lands the user at a desk that cannot see this
        // chat, so it opens blank and asks for what they just said — see Axl's own routing section.
        assert.match(rule, /\*\*Always emit it\.\*\*/, `${agent}'s rule leaves the opening optional`)
        assert.match(rule, /Only when the user asked/)
        assert.match(rule, /never your own desk/)
    }
    // `scan` went with Argus (2026-11-28), `events` with Echo (2026-11-30), `research` with the analyst's desk (2026-12-05).
    assert.deepEqual(Object.keys(ROUTABLE_DESKS).sort(), ['assist', 'portfolio'])
})

test('the rule is constant per agent — the cached spine stays byte-identical across turns', () => {
    assert.equal(buildRouteRule('mentor'), buildRouteRule('mentor'))
})

// ── the capture ──────────────────────────────────────────────────────────────
function drive(route, { open = null, edit = null, show = null } = {}) {
    const cap = makeRouteCapture()
    if (route != null) cap.captures.route(route)
    if (open  != null) cap.captures.open(open)
    if (edit  != null) cap.captures.edit(edit)
    if (show  != null) cap.captures.show(show)
    return cap.result()
}

test('capture: route + opening travel together; the opening is collapsed', () => {
    assert.deepEqual(drive(' assist NVDA ', { open: 'Look at NVDA.\n  It is basing.' }),
        { route: 'assist', routeSymbol: 'NVDA', opening: 'Look at NVDA. It is basing.', edit: null, show: null })
})

test('capture: a desk routing to ITSELF is dropped, opening and all', () => {
    const cap = makeRouteCapture('portfolio')
    cap.captures.route('portfolio NVDA'); cap.captures.open('back to where you are')
    assert.deepEqual(cap.result(), { route: null, routeSymbol: null, opening: null, edit: null, show: null })
    // …and Axl, which stands at no desk, may route anywhere a desk is open to him.
    assert.equal(drive('assist NVDA').route, 'assist')
})

// Echo (the event analyst, 2026-11-19) was deleted on 2026-11-30 — nobody routes or asks there any more.

test("no route reaches the deleted event analyst (`events` is no desk: Axl's route is dropped), and no prompt asks him", async () => {
    assert.equal(ROUTABLE_DESKS.events, undefined)
    const { routeFor } = await import('../../services/routing.util.js')
    assert.equal(routeFor('trader', 'events'), null, 'the controller tier drops a pipeline that does not exist')
    const { readFileSync } = await import('node:fs')
    const prompt = readFileSync(new URL('../../prompts/axl_system_prompt.md', import.meta.url), 'utf8')
    assert.doesNotMatch(prompt, /event_analyst|the event analyst|<route>events/)
})

// The analyst's desk was deleted on 2026-12-05 (prometheus-company-layer.md §11 step 6): his trades are made in the
// background and read by Axl (get_company_view) — no route, no edit, no ask reaches him.
test("no route, edit or ask reaches the deleted analyst desk (`research` is no desk: an old route is dropped)", async () => {
    assert.equal(ROUTABLE_DESKS.research, undefined)
    const { routeFor, splitEdit } = await import('../../services/routing.util.js')
    assert.equal(routeFor('trader', 'research'), null)
    assert.equal(routeFor('admin', 'research'), null)
    assert.equal(splitEdit('coverage c1'), null, 'a coverage is no item an <edit> reopens')
    const { readFileSync } = await import('node:fs')
    const prompt = readFileSync(new URL('../../prompts/axl_system_prompt.md', import.meta.url), 'utf8')
    assert.doesNotMatch(prompt, /<route>research|<edit>coverage|ask_specialist|research_analyst/)
    // Since 2026-12-07 (axl-analysis-offer.md): the mode is the admin's; a name the house does not cover is OFFERED.
    assert.doesNotMatch(prompt, /the Forecast mode \(the picker in the prompt box\)/)
    assert.match(prompt, /on a yes, `start_analysis`/, 'a name the house does not cover is offered to our analysis department')
})

// Argus (the stock picker) was deleted on 2026-11-28 (forecast-view.md §7) — his tests went with him.

test('mayRoute: every open desk stays open to everyone', () => {
    for (const desk of ['assist', 'portfolio']) {
        assert.equal(mayRoute(null, desk), true, `Axl → ${desk}`)
        assert.equal(mayRoute('mentor', desk), true, `The trader → ${desk}`)
    }
    // A desk that does not exist is not this gate's business — routeFor drops it.
    assert.equal(mayRoute(null, 'nowhere'), true)
    // The old `scan` route lands nowhere: no desk stands there.
    assert.equal(drive('scan NVDA', { open: 'find me a swing long in semis' }).route, 'scan')
    assert.equal(routeFields({ route: 'scan', opening: 'find one' }, 'trader').route, null)
})

// ── Proteus is no desk (2026-11-21, docs/design/proteus-v2.md P1) ─────────────
// His measured profile is the house's technical read: Axl's get_company_view, Mentor's context. No route reaches him.

test('mayRoute: nobody routes to `technicals` any more — the desk is gone; Axl\'s old route is dropped', async () => {
    assert.equal(ROUTABLE_DESKS.technicals, undefined)
    // A desk still emitting the old tag goes nowhere: the controller tier (routeFor) drops a pipeline that does not exist.
    const { routeFor } = await import('../../services/routing.util.js')
    assert.equal(routeFor('trader', 'technicals'), null)
    assert.equal(routeFor('admin', 'technicals'), null)
    for (const desk of ['assist', 'portfolio']) {
        const c = makeRouteCapture('axl'); c.captures.route(`${desk} NVDA`)
        assert.equal(c.result().route, desk)
    }
    // The old `scan` route (Argus, deleted 2026-11-28) is dropped at the controller tier like `technicals`.
    const c = makeRouteCapture('axl'); c.captures.route('scan')
    assert.equal(routeFields(c.result(), 'trader').route, null)
})

test('no desk\'s rule offers the technical analyst', () => {
    for (const agent of ['mentor', 'portfolio', 'strategy']) {
        assert.doesNotMatch(buildRouteRule(agent), /`technicals`|the technical analyst/, `${agent}'s rule offers the technical analyst`)
    }
})

test("Axl's prompt: how a stock trades is the measured profile in get_company_view — nobody to ask, no route", async () => {
    const { readFileSync } = await import('node:fs')
    const axl = readFileSync(new URL('../../prompts/axl_system_prompt.md', import.meta.url), 'utf8')
    assert.doesNotMatch(axl, /<route>technicals|technical_analyst/)
    assert.match(axl, /\*\*How a stock trades\*\* — the measured profile in `get_company_view`/)
})

// Argus (the stock picker) was deleted on 2026-11-28 (forecast-view.md §7) — his tests went with him.

test("Axl's prompt teaches no route to the stock picker and no the stock picker list", async () => {
    const { readFileSync } = await import('node:fs')
    const axl = readFileSync(new URL('../../prompts/axl_system_prompt.md', import.meta.url), 'utf8')
    assert.doesNotMatch(axl, /<route>scan/)
    assert.doesNotMatch(axl, /<edit>scan/)
    assert.doesNotMatch(axl, /<show>watchlists/)
})

test('capture: no route → no opening; an edit → no opening either', () => {
    assert.deepEqual(drive(null, { open: 'orphan' }), { route: null, routeSymbol: null, opening: null, edit: null, show: null })
    const r = drive('assist NVDA', { open: 'talks over the page', edit: 'setup s1' })
    assert.equal(r.opening, null)
    assert.deepEqual(r.edit, { kind: 'setup', ref: 's1', desk: 'assist' })
})

// ── the controller tier ──────────────────────────────────────────────────────
test('routeFields: validates the desk for the role, sanitizes the symbol, gates the opening on a desk', () => {
    const ok = routeFields({ route: 'assist', routeSymbol: 'nvda', opening: 'Look at it.', edit: null }, 'trader')
    assert.deepEqual(ok, { route: 'assist', routeSymbol: 'NVDA', edit: null, show: null, opening: 'Look at it.' })

    const junk = routeFields({ route: 'zeus', routeSymbol: 'NVDA', opening: 'Look at it.' }, 'admin')
    assert.deepEqual(junk, { route: null, routeSymbol: null, edit: null, show: null, opening: null })

    // Pythia sleeps (2026-11-28): her key routes nowhere, for anyone — and the opening goes with the route.
    // Aether, the other admin desk, went with the event board (2026-11-18).
    for (const role of ['trader', 'admin']) {
        const r = routeFields({ route: 'strategy', opening: 'Change the Technology stance.' }, role)
        assert.deepEqual([r.route, r.opening], [null, null])
    }
    assert.equal(routeFields({ route: 'aether' }, 'admin').route, null)
    assert.equal(routeFields({ route: 'assist', routeSymbol: 'Nvidia Corp' }, 'trader').routeSymbol, null)
    assert.equal(routeFields({ route: 'research', routeSymbol: 'NVDA', opening: 'Cover it.' }, 'trader').route, null, 'the analyst\'s old door')
    assert.equal(routeFields(null, 'trader').route, null)
})

// ── every desk ───────────────────────────────────────────────────────────────
// Each agent supplies its minimal valid input; the assertions are shared. A new agent joins by
// adding one row.
const DESKS = [
    { key: 'mentor',    own: 'assist',    chatStream: mentorAgentService.chatStream,    args: { messages: [{ role: 'user', content: 'send nvda to prometheus' }] } },
    { key: 'portfolio', own: 'portfolio', chatStream: portfolioAgentService.chatStream, args: { messages: [{ role: 'user', content: 'send nvda to prometheus' }] } },
    { key: 'strategy',  own: null,        chatStream: strategyAgentService.chatStream,  args: { messages: [{ role: 'user', content: 'send nvda to prometheus' }] } },
]

// Prometheus is the destination for everyone but Prometheus, who sends to Mentor — a desk's own
// door is dropped by the capture (tested above), so its row has to route somewhere else.
const reply = (to) => `Sending NVDA to the ${to} desk — it reads as a long-term hold, not a trade.\n<route>${to} NVDA</route>\n<open>Look at NVDA — the user wants to know if it is worth owning. Basing under 250.</open>`

// Stand in for runAgentStream: play the captured tags the way the provider would, hand back the raw.
function seam(reply) {
    const seen = {}
    return {
        seen,
        _run: async (bag) => {
            Object.assign(seen, bag)
            for (const name of ROUTE_TAGS) {
                const m = reply.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))
                const cap = bag.tagCaptures?.find(t => t.open === `<${name}>`)
                if (m && cap?.onCapture) cap.onCapture(m[1])
            }
            return reply
        },
    }
}

for (const { key, own, chatStream, args } of DESKS) {
    test(`${key}: carries the rule in its cached spine, with its own door left off`, async () => {
        const { seen, _run } = seam('ok')
        await chatStream({ ...args, _run })
        const spine = seen.systemPrompt[0]
        assert.equal(spine.cache_control?.type, 'ephemeral', 'the rule must ride the cached block, not a new breakpoint')
        assert.match(spine.text, /Sending the user to another role/)
        if (own) assert.doesNotMatch(spine.text, new RegExp(`\\(\`${own}\`\\)`), `${key} lists its own desk`)
    })

    test(`${key}: a routing turn returns the fields and strips the tags from the reply`, async () => {
        const to = own === 'assist' ? 'portfolio' : 'assist'
        const { _run } = seam(reply(to))
        const result = await chatStream({ ...args, _run })
        assert.equal(result.route, to)
        assert.equal(result.routeSymbol, 'NVDA')
        assert.match(result.opening, /^Look at NVDA/)
        assert.equal(result.edit, null)
        assert.doesNotMatch(result.reply, /<route>|<open>|Look at NVDA/)
        assert.match(result.reply, /^Sending NVDA to the \w+ desk/)
    })

    test(`${key}: a plain turn routes nowhere`, async () => {
        const { _run } = seam('Here is the read.')
        const result = await chatStream({ ...args, _run })
        assert.equal(result.route, null)
        assert.equal(result.opening, null)
    })
}

test('back to reception: every main-chat desk may hand a question to Axl; Axl, the admin desks and no sender may not (Roy, 2026-11-13)', async () => {
    const { RECEPTION_RULE } = await import('../../services/routing.util.js')
    const { entryOf } = await import('../../services/desks/registry.js')
    assert.deepEqual(entryOf('reception'), { agent: 'axl', state: null })
    for (const from of ['analyst', 'mentor', 'portfolio']) {
        assert.equal(mayRoute(from, 'reception'), true, from)
        assert.ok(buildRouteRule(from).endsWith(RECEPTION_RULE), `${from}'s prompt carries the hand-back`)
    }
    for (const from of ['axl', 'strategy', null, 'nobody']) assert.equal(mayRoute(from, 'reception'), false, String(from))
    for (const from of ['strategy']) assert.ok(!buildRouteRule(from).includes(RECEPTION_RULE), `${from} talks where Axl does not`)
    // The capture holds it: Axl naming reception routes nowhere; the analyst naming it routes.
    const axl = makeRouteCapture('axl'); axl.captures.route('reception'); assert.equal(axl.result().route, null)
    const pr = makeRouteCapture('analyst'); pr.captures.route('reception'); pr.captures.open('is it a good business?')
    assert.deepEqual({ route: pr.result().route, opening: pr.result().opening }, { route: 'reception', opening: 'is it a good business?' })
    assert.equal(routeFields({ route: 'reception', opening: 'q' }, 'trader').route, 'reception', 'a trader may be handed back')
})

test('an opening reads as plain words: a desk\'s <ticker> markup is unwrapped, the name kept (2026-11-13)', async () => {
    const { cleanOpening } = await import('../../services/routing.util.js')
    assert.equal(cleanOpening('is <ticker>NVDA</ticker> a good business vs <TICKER> amd </TICKER>?'), 'is NVDA a good business vs amd?')
})

test('the opening stands alone: a ticker carries its company (Roy 2026-11-19: a bare "ANT" read as Ant Group)', () => {
    for (const key of ['axl', 'mentor']) {
        const rule = buildRouteRule(key)
        if (!rule) continue
        assert.match(rule, /Write it so it stands alone/, key)
        assert.match(rule, /the ANT \(Anthropic\) IPO/, key)
    }
})
