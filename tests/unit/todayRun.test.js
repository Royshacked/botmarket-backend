import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { checkPicks, MACHINERY, NUMBERS } from '../../services/today/model.js'
import { runToday, openingText, _resetBusy, MAX_SUBMITS } from '../../services/today/run.js'

// Today's judge (docs/design/today-list.md §4): the hand-in checked, the run, the day's list saved.

const plan = { id: 'A', label: 'a dip', way: 'limit', entry: 95, stop: 85, target: 130, from_price_pct: -6.9, fill: 0.6, target_first: 0.5, worth: 0.87, state: 'waiting', state_since: null, changed_last_session: false }
const H = (key, verdict = 'buy') => ({ key, verdict, ends_on: '2027-02-10', pt: 130, gain_pct: 27.5, odds: 0.7, odds_was: null, conviction: 'medium', decided_by: 'x', breaks: 'y', setup: { why: 'w', redrawn: false, plans: [plan] } })
const B = (symbol, horizons = [H('h1')]) => ({ symbol, price: 102, as_of: '2026-12-07', trade_changed: null, why: 'case', call: null, horizons, events: [], questions: [] })
const BLOCKS = [B('ACME', [H('h1'), H('h2', 'sell')]), B('BETA')]
const pick = (o = {}) => ({ symbol: 'ACME', horizon: 'h1', line: 'The report next week decides it, and the shares are close to where we want to buy.', ...o })
const check = (picks, o = {}) => checkPicks({ picks, ...o }, { blocks: BLOCKS })

test('a valid hand-in: ranked in his order, each with the numbers the row shows, from the block', () => {
    const r = check([pick({ symbol: 'beta' }), pick()])
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.value.picks.map(p => [p.rank, p.symbol, p.horizon]), [[1, 'BETA', 'h1'], [2, 'ACME', 'h1']])
    const p = r.value.picks[1]
    assert.deepEqual([p.price, p.verdict, p.pt, p.odds, p.gain_pct], [102, 'buy', 130, 0.7, 27.5])
    assert.deepEqual(p.plans, [{ id: 'A', label: 'a dip', way: 'limit', entry: 95, stop: 85, target: 130, fill: 0.6, target_first: 0.5, state: 'waiting' }])
})

test('refused: a company not gathered, twice, a horizon not its, no line', () => {
    assert.match(check([pick({ symbol: 'ZZZ' })]).reason, /ZZZ is not one of today's companies/)
    assert.match(check([pick(), pick({ horizon: 'h2' })]).reason, /ACME is picked twice/)
    assert.match(check([pick({ horizon: 'h3' })]).reason, /horizon h3 is not one of its \(h1, h2\)/)
    assert.match(check([pick({ line: ' ' })]).reason, /the line users read is missing/)
})

test('the line: no prices, no percentages, no house machinery; ordinary words pass', () => {
    assert.match(check([pick({ line: 'It is near $95 now.' })]).reason, /no prices or percentages/)
    assert.match(check([pick({ line: 'A 30% gain is in reach.' })]).reason, /no prices or percentages/)
    assert.match(check([pick({ line: 'The network sees a rate shock.' })]).reason, /"The network" is not for users/)
    for (const ok of ['EV demand is turning, and the report is near.', 'Its network equipment orders lead the AI build-out.', 'Worth watching into the Fed decision.', 'The odds of a beat are high.', 'Armed drone orders are rising.']) {
        assert.equal(MACHINERY.test(ok), false, ok)
    }
})

test('an empty day: no picks with its reason; without a reason, refused', () => {
    assert.deepEqual(check([], { none_why: 'Nothing is near its moment.' }).value, { picks: [], none_why: 'Nothing is near its moment.' })
    assert.match(check([]).reason, /say why nothing is for today/)
})

// ─── the run ───
const VIEW = { run: { as_of: '2026-12-07' }, note: { headline: 'Rates bite.' }, market: [] }
function deps({ hands = [], blocks = BLOCKS, saved = [] } = {}) {
    return {
        gather: async () => ({ today: '2026-12-08', view: VIEW, blocks, skipped: [{ symbol: 'GAMMA', why: 'no bars' }] }),
        stream: async ({ toolHandlers, onUsage, promptOrMessages }) => {
            onUsage({ input_tokens: 20000, output_tokens: 500 })
            for (const h of hands) { const r = await toolHandlers.submit_today(typeof h === 'function' ? h(promptOrMessages[0].content) : h); if (/^(Saved|Stopped)/.test(r)) break }
            return 'done'
        },
        system: () => 'sys', save: async (d) => { saved.push(d); return { ok: true, value: d } },
        payer: async () => null, record: () => {}, now: () => new Date('2026-12-08T10:00:00Z'),
    }
}
beforeEach(() => _resetBusy())

test('runToday: a refusal fixed, the day saved with its picks, what was gathered and skipped, the cost', async () => {
    const saved = []
    const r = await runToday(deps({ saved, hands: [{ picks: [pick({ symbol: 'ZZZ' })] }, { picks: [pick()] }] }))
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.list.date, '2026-12-08')
    assert.deepEqual(r.list.picks.map(p => p.symbol), ['ACME'])
    assert.deepEqual(r.list.gathered, ['ACME', 'BETA'])
    assert.deepEqual(r.list.skipped, [{ symbol: 'GAMMA', why: 'no bars' }])
    assert.ok(r.cost_usd > 0)
    assert.equal(saved.at(-1).cost_usd, r.cost_usd, 'the final cost stamped on the stored list')
})

test('runToday: nothing gathered is an empty day by code, no model call', async () => {
    let called = false
    const d = { ...deps({ blocks: [] }), gather: async () => ({ today: '2026-12-08', view: VIEW, blocks: [], skipped: [] }), stream: async () => { called = true } }
    const r = await runToday(d)
    assert.equal(r.ok, true)
    assert.equal(called, false)
    assert.match(r.list.none_why, /no covered company has a live setup/)
})

test('runToday: too many refusals end the run, nothing saved; a broken call is a failed run, never a throw', async () => {
    const saved = []
    const r = await runToday(deps({ saved, hands: Array(MAX_SUBMITS + 1).fill({ picks: [pick({ symbol: 'ZZZ' })] }) }))
    assert.deepEqual([r.ok, r.reason, saved.length], [false, 'too many refused hand-ins', 0])
    const broken = await runToday({ ...deps(), stream: async () => { throw new Error('timeout') } })
    assert.deepEqual([broken.ok, broken.reason], [false, 'the run broke off: timeout'])
})

test('the judge\'s page: the day, the market, every block', () => {
    const t = openingText({ today: '2026-12-08', view: VIEW, blocks: BLOCKS })
    assert.match(t, /^TODAY: 2026-12-08\. 2 covered companies with a live setup\./)
    assert.match(t, /THE MARKET \(the house view of 2026-12-07\):\nRates bite\./)
    assert.match(t, /## ACME[\s\S]*## BETA/)
})

test('the reader\'s view: the row\'s numbers and line, never how; the admin reads the whole doc', async () => {
    const { todayView } = await import('../../services/today/view.js')
    const list = { id: 'x', date: '2026-12-08', made_at: 'm', model: 'gpt-6-luna', cost_usd: 0.004, gathered: ['ACME'], skipped: [], none_why: null,
        picks: [{ rank: 1, symbol: 'ACME', name: 'Acme Corp', horizon: 'h1', line: 'l', price: 102, as_of: 'd', verdict: 'buy', ends_on: 'e', pt: 130, gain_pct: 27.5, odds: 0.7,
            plans: [{ id: 'A', label: 'a dip', way: 'limit', entry: 95, stop: 85, target: 130, fill: 0.6, target_first: 0.5, state: 'waiting' }] }] }
    const v = todayView(list)
    assert.deepEqual(Object.keys(v), ['date', 'made_at', 'none_why', 'picks'])
    assert.deepEqual(v.picks[0], { rank: 1, symbol: 'ACME', name: 'Acme Corp', line: 'l', verdict: 'buy', ends_on: 'e', price: 102, pt: 130, gain_pct: 27.5, odds: 0.7,
        plans: [{ id: 'A', label: 'a dip', way: 'limit', entry: 95, stop: 85, target: 130, fill: 0.6, target_first: 0.5, state: 'waiting' }] })
    assert.equal(todayView(list, { admin: true }), list)
    assert.deepEqual(todayView(null), { date: null, made_at: null, none_why: null, picks: [] })
})

test('runToday: the picks carry the companies\' names; a failed name read leaves them null', async () => {
    const r = await runToday({ ...deps({ hands: [{ picks: [pick()] }] }), names: async () => new Map([['ACME', 'Acme Corp']]) })
    assert.equal(r.list.picks[0].name, 'Acme Corp')
    _resetBusy()
    const r2 = await runToday({ ...deps({ hands: [{ picks: [pick()] }] }), names: async () => { throw new Error('engine down') } })
    assert.equal(r2.list.picks[0].name, null)
})

// Review 2026-12-08: FMP down at 10:00 saved the day empty, for good.
test('runToday: nothing gathered because prices went unread is a failed run (retried), not an empty day', async () => {
    let saved = false
    const d = { ...deps({ blocks: [] }), gather: async () => ({ today: '2026-12-08', blocks: [], skipped: [{ symbol: 'ACME', why: 'no bars' }] }), save: async () => { saved = true } }
    const r = await runToday(d)
    assert.equal(r.ok, false)
    assert.match(r.reason, /prices unread for 1 name/)
    assert.equal(saved, false)
})

test('the line\'s numbers: percent in words, dollars and cents, decimals refused; a filing\'s item and plain counts pass', () => {
    for (const s of ['up 20 percent', 'twenty per cent', 'a 2.5 ratio', 'near 40 dollars', '30 cents a share']) assert.ok(NUMBERS.test(s), s)
    for (const s of ['the 8-K item 2.02 came out', 'Q3 results next week', '1,200 jobs cut', 'the 2027 guidance', 'a percentage of sales']) assert.ok(!NUMBERS.test(s), s)
})

// Roy, 2026-12-08: the header button stops pulsing on every device once the day's list is opened on one.
test('withSeen: seen when the account\'s last opened date is this list\'s; never for no list', async () => {
    const { withSeen, todayView } = await import('../../services/today/view.js')
    assert.equal(withSeen({ date: '2026-12-08', picks: [] }, '2026-12-08').seen, true)
    assert.equal(withSeen({ date: '2026-12-08', picks: [] }, '2026-12-07').seen, false)
    assert.equal(withSeen({ date: '2026-12-08', picks: [] }, null).seen, false)
    assert.equal(withSeen(todayView(null), null).seen, false)
})

// 2026-12-08: as `today_lists` prod read its own, empty — only `situation_*` collections are read from dev.
test('the lists live in a network collection, so prod reads dev\'s', async () => {
    const { COLLECTION } = await import('../../services/today/store.js')
    const { PREFIX } = await import('../../services/situation/sourceDb.js')
    assert.ok(COLLECTION.startsWith(PREFIX), COLLECTION)
})
