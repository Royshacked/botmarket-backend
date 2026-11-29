// MENTOR PICKS THE NAME (services/mentorPicks.service.js; forecast-view.md §6 1, Roy 2026-11-28 — Argus dropped): the
// house's list read in code, the network's line under each name, one call, and only names on the list survive.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mentorPicks, gatePicks, listWithViews, SYSTEM, MAX_PICKS } from '../../services/mentorPicks.service.js'
import { horizonList } from '../../services/tools/horizonList.tools.js'

const LIST = { horizon: 'swing', names: ['EOG', 'KR', 'XPO'], text: "The house's swing list — 3 Buys, prices at the last close (not live):\n  EOG (EOG Resources) · Oil · the analyst buy\n  KR (Kroger) · Food Retail · the analyst buy\n  XPO (XPO) · Trucking · the analyst buy" }
const VIEW = { symbol: 'EOG', as_of: '2026-11-27', company: null, industries: [{ level: 'sub_industry', code: 'A', name: 'Oil', near: { p_win: 0.72, p_lose: 0.1, call: 'win' }, far: null }], themes: [] }

test('gatePicks: only names on the list, distinct, upper-cased, at most three', () => {
    const raw = { candidates: [{ ticker: 'eog', thesis: ' the cleanest  case ' }, { ticker: 'NVDA', thesis: 'not listed' }, { ticker: 'EOG' }, { ticker: 'KR' }, { ticker: 'XPO' }, { ticker: 'bad ticker' }] }
    assert.deepEqual(gatePicks(raw, LIST.names), [{ ticker: 'EOG', thesis: 'the cleanest case' }, { ticker: 'KR', thesis: '' }, { ticker: 'XPO', thesis: '' }])
    assert.equal(gatePicks({ candidates: [{ ticker: 'A' }, { ticker: 'B' }, { ticker: 'C' }, { ticker: 'D' }] }, ['A', 'B', 'C', 'D']).length, MAX_PICKS)
    assert.deepEqual(gatePicks(null, LIST.names), [])
})

test('listWithViews: the network\'s line under each listed name that has one', () => {
    const text = listWithViews(LIST, { EOG: VIEW })
    assert.match(text, / {2}EOG \(EOG Resources\) · Oil · the analyst buy\n {6}THE NETWORK: The situation network \(2026-11-27\) — near, 0–6 months: the network calls its industry Oil to win \(72%\)/)
    assert.doesNotMatch(text.split('\n').slice(3).join('\n'), /THE NETWORK/, 'KR and XPO: no view, no line')
    assert.match(SYSTEM, /only from it/)
    assert.match(SYSTEM, /never a reason a trade will work/)
})

function deps(over = {}) {
    const calls = { sent: null, booked: 0 }
    return {
        calls,
        d: {
            list: async () => LIST, views: async () => ({ EOG: VIEW }), model: async () => 'm1',
            send: async (args) => { calls.sent = args; args.onUsage({ input_tokens: 10 }); return '{"candidates":[{"ticker":"EOG","thesis":"oil is called"},{"ticker":"TSLA","thesis":"x"}],"note":""}' },
            record: async (u) => { calls.booked++; assert.equal(u, 'u1') },
            ...over,
        },
    }
}

test('mentorPicks: the list in the prompt with the network\'s lines; off-list names dropped; spend booked to the user', async () => {
    const { calls, d } = deps()
    const r = await mentorPicks({ userId: 'u1', deps: d })
    assert.deepEqual(r, { candidates: [{ ticker: 'EOG', thesis: 'oil is called' }], reply: '' })
    assert.match(calls.sent.userText, /^HORIZON: swing\n\nTHE HOUSE'S LIST:\n/)
    assert.match(calls.sent.userText, /THE NETWORK: The situation network/)
    assert.equal(calls.sent.systemText, SYSTEM)
    assert.equal(calls.booked, 1)
})

test('mentorPicks: an empty list says why; no list; a failed read or call is no names, with a reason; never throws', async () => {
    let { d } = deps({ list: async () => ({ horizon: 'swing', names: [], text: "The house's swing list has no Buys on it right now — nothing to pick for swing." }) })
    assert.deepEqual(await mentorPicks({ deps: d }), { candidates: [], reply: "The house's swing list has no Buys on it right now — nothing to pick for swing." })
    ;({ d } = deps({ list: async () => null }))
    assert.match((await mentorPicks({ horizon: 'weekly', deps: d })).reply, /no house list for "weekly"/)
    ;({ d } = deps({ list: async () => { throw new Error('db') } }))
    assert.equal((await mentorPicks({ deps: d })).reply, "the house's list could not be read just now")
    ;({ d } = deps({ send: async () => { throw new Error('api') } }))
    assert.equal((await mentorPicks({ deps: d })).reply, 'the trader could not pick just now')
    ;({ d } = deps({ send: async () => '{"candidates":[{"ticker":"TSLA"}],"note":""}', views: async () => { throw new Error('x') } }))
    assert.deepEqual(await mentorPicks({ deps: d }), { candidates: [], reply: 'no name on the list stood out' }, 'every pick off the list: none; the views failing does not stop it')
})

test('horizonList: one horizon read directly; an unknown horizon is null', async () => {
    const r = await horizonList('Swing', { book: async () => ({ swing: [{ symbol: 'EOG', list: 'on', state: 'live', rating: 'buy', price: 100, target: 120 }] }) })
    assert.deepEqual([r.horizon, r.names], ['swing', ['EOG']])
    assert.equal(await horizonList('weekly'), null)
})

test('horizonList: no intraday or short term swing list since the Hotlist was deleted (2026-11-29) — said, no names', async () => {
    for (const h of ['intraday', 'day', 'short term swing']) {
        const r = await horizonList(h, { book: async () => { throw new Error('the book is not read for ' + h) } })
        assert.deepEqual(r.names, [])
        assert.match(r.text, /keeps no .* list — only Swing and Long term/)
    }
})
