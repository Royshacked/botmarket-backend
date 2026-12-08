import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { groupBlocks, gatherGroups, companyBlock, gatherCompanies, setupOdds, groupText, companyText, READS } from '../../services/heat/gather.js'
import { checkGroups, checkCompanies, againstMove, groupMove, companyMove, lineProblem } from '../../services/heat/model.js'
import { runHeat, _resetBusy, pageOf } from '../../services/heat/run.js'
import { runJudge } from '../../services/houseJudge.js'
import { COLLECTION } from '../../services/heat/store.js'

// HEATING UP · COOLING DOWN (docs/design/heating-cooling.md): the gatherer, the hand-in checked, the run.

const row = (code, level, near, far, extra = {}) => ({ code, level, name: `G${code}`, p_win: near[0], p_lose: near[1], far: { p_win: far[0], p_lose: far[1] }, paths: [], ...extra })
const RUNS = [{ run_id: 'r1', as_of: '2026-12-01', kind: 'weekly' }, { run_id: 'r2', as_of: '2026-12-05', kind: 'event' }, { run_id: 'r3', as_of: '2026-12-07', kind: 'weekly' }]
const ROWS = new Map([
    ['r1', [row('101010', 'sub_industry', [0.3, 0.5], [0.4, 0.4]), row('market', 'market', [0.5, 0.5], [0.5, 0.5])]],
    ['r2', [row('101010', 'sub_industry', [0.4, 0.4], [0.45, 0.4])]],
    ['r3', [row('101010', 'sub_industry', [0.6, 0.3], [0.5, 0.35]), row('T_x', 'theme', [0.2, 0.7], [0.3, 0.6], { name: 'Robots (theme)' }), row('market', 'market', [0.5, 0.5], [0.5, 0.5])]],
])
const groups = () => groupBlocks({ runs: RUNS, rowsByRun: ROWS, latest: { nodes: [] }, flags: { flags: [{ code: 'T_x', line: 'building' }] } })

test('groups: one block per scored group (no market), its odds read by read from the first run it was in', () => {
    const b = groups()
    assert.deepEqual(b.map(x => [x.key, x.kind, x.name]), [['101010', 'industry', 'G101010'], ['T_x', 'theme', 'Robots']])
    assert.deepEqual(b[0].path.map(p => [p.as_of, p.near.p_win]), [['2026-12-01', 0.3], ['2026-12-05', 0.4], ['2026-12-07', 0.6]])
    assert.equal(b[1].path.length, 1)
    assert.deepEqual(b[1].flags, ['building'])
    assert.match(groupText(b[0]), /2026-12-05 event: near 40%\/40%/)
})

test('gatherGroups: the last runs oldest first; a failed flags read is only left out; no run, no blocks', async () => {
    let asked = null
    const g = await gatherGroups({ runs: async () => [...RUNS].reverse(), rows: async (ids) => { asked = ids; return [...ROWS.values()].flatMap((rs, i) => rs.map(r => ({ ...r, run_id: RUNS[i].run_id }))) },
        latest: async () => ({ nodes: [] }), flags: async () => { throw new Error('down') } })
    assert.deepEqual(asked, ['r1', 'r2', 'r3'])
    assert.deepEqual(g.run, { run_id: 'r3', as_of: '2026-12-07' })
    assert.equal(g.blocks.length, 2)
    assert.deepEqual(await gatherGroups({ runs: async () => [], rows: async () => [], latest: async () => null, flags: async () => null }), { run: null, blocks: [] })
})

// ─── the companies ───
const hz = (key, verdict, p) => ({ key, verdict, ends_on: '2027-03-31', pt: 120, conviction: 'medium', scenarios: [{ direction: verdict === 'buy' ? 'up' : 'down', p }] })
const trade = (id, on, horizons, o = {}) => ({ id, symbol: 'ACME', made_at: `${on}T10:00:00Z`, status: 'live', why: 'case', trigger: { kind: 'event', detail: 'the report' }, input: { price: 100 }, horizons, ...o })
const setup = (on, trade_id, fill, tf, o = {}) => ({ symbol: 'ACME', trade_id, made_at: `${on}T12:00:00Z`, status: 'live', close: 101, as_of: on, horizons: [{ key: 'h1', verdict: 'buy', setup: true, why: 'a dip', scenarios: [{ odds: { fill, target_first: tf } }, { odds: { fill: 0.1, target_first: 0.1 } }] }], ...o })
const TRADES = [trade('t3', '2026-12-07', [hz('h1', 'buy', 0.7), hz('h2', 'hold', 0.5)]), trade('t2', '2026-12-05', [hz('h1', 'buy', 0.5)]), trade('t1', '2026-12-01', [hz('h1', 'sell', 0.6)])]
const SETUPS = [setup('2026-12-07', 't3', 0.8, 0.5), setup('2026-12-05', 't2', 0.5, 0.4, { status: 'retired' })]

test('a company: its BUY / SELL horizons, its trade and setup odds version by version, the price from the setup', () => {
    const b = companyBlock({ trades: TRADES, setups: SETUPS })
    assert.deepEqual(b.horizons.map(h => [h.key, h.verdict, h.odds]), [['h1', 'buy', 0.7]])
    assert.deepEqual(b.path.map(p => p.on), ['2026-12-01', '2026-12-05', '2026-12-07'])
    assert.deepEqual([b.price, b.price_on], [101, '2026-12-07'])
    assert.deepEqual(b.setup.now, [{ key: 'h1', verdict: 'buy', ends_on: null, odds: 0.4 }])
    assert.equal(b.setup.on_this_trade, true)
    assert.match(companyText(b), /2026-12-01 \[event\]: h1 SELL 60% → 2026-12-05 \[event\]: h1 BUY 50% → 2026-12-07 \[event\]: h1 BUY 70%/)
    assert.equal(companyBlock({ trades: [trade('t', '2026-12-07', [hz('h1', 'hold', 0.5)])] }), null)
    assert.deepEqual(setupOdds({ horizons: [{ key: 'h1', setup: true, scenarios: [{ odds: {} }] }] }), [{ key: 'h1', verdict: null, ends_on: null, odds: null }])
})

test('a setup drawn on an earlier version is shown and said; none is said', () => {
    const b = companyBlock({ trades: TRADES, setups: [setup('2026-12-05', 't2', 0.5, 0.4)] })
    assert.equal(b.setup.on_this_trade, false)
    assert.match(companyText(b), /drawn on an earlier version/)
    assert.match(companyText(companyBlock({ trades: TRADES })), /THE SETUP: none/)
})

test('gatherCompanies: a name whose history fails is skipped and said; READS asked', async () => {
    const c = await gatherCompanies({ trades: async () => [{ symbol: 'ACME' }, { symbol: 'BAD' }],
        history: async (s) => { if (s === 'BAD') throw new Error('down'); return TRADES }, setups: async () => SETUPS })
    assert.deepEqual([c.blocks.map(b => b.symbol), c.skipped], [['ACME'], [{ symbol: 'BAD', why: 'down' }]])
    assert.equal(READS, 8)
})

// ─── the hand-in ───
const G = groups(), C = [companyBlock({ trades: TRADES, setups: SETUPS })]
const gi = (o = {}) => ({ key: '101010', window: 'near', side: 'win', line: 'Drillers are winning new work.', ...o })
const ci = (o = {}) => ({ symbol: 'ACME', horizon: 'h1', what: 'trade', line: 'The report backed the case.', ...o })

test('groups: a valid hand-in carries the move then → now, filled by code', () => {
    const r = checkGroups({ heating: [gi()], cooling: [] }, { blocks: G })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.value.items[0].move, { now: 0.6, then: 0.3, since: '2026-12-01', prev: 0.4 })
    assert.deepEqual(groupMove(G[1], 'near', 'lose'), { now: 0.7, then: null, since: null, prev: null })
})

test('groups refused: unknown, twice, window / side, the direction against the odds, the line', () => {
    assert.match(checkGroups({ heating: [gi({ key: 'zz' })] }, { blocks: G }).reason, /zz is not one of the groups/)
    assert.match(checkGroups({ heating: [gi()], cooling: [gi()] }, { blocks: G }).reason, /listed twice/)
    assert.match(checkGroups({ heating: [gi({ window: 'mid' })] }, { blocks: G }).reason, /window is "near" or "far"/)
    assert.match(checkGroups({ heating: [gi({ side: 'up' })] }, { blocks: G }).reason, /side is "win" or "lose"/)
    // near odds to LOSE fell 50% → 30%: that case cooled, so it cannot heat.
    assert.match(checkGroups({ heating: [gi({ side: 'lose' })] }, { blocks: G }).reason, /50% → 30%.*cooling, or leave it out/)
    assert.match(checkGroups({ cooling: [gi()] }, { blocks: G }).reason, /30% → 60%.*heating, or leave it out/)
    assert.match(checkGroups({ heating: [gi({ line: 'Up 30% since.' })] }, { blocks: G }).reason, /no prices or percentages/)
})

test('againstMove: a small move against is noise, allowed; nothing measured, allowed', () => {
    assert.equal(againstMove('heating', { now: 0.49, then: 0.5, since: 'd' }, 'x'), null)
    assert.equal(againstMove('heating', { now: 0.5, then: null }, 'x'), null)
    assert.match(againstMove('cooling', { now: 0.6, then: 0.5, since: 'd' }, 'x'), /got stronger/)
})

test('companies: valid, and refused — unknown, twice, horizon, what, no setup, against the trade or the setup', () => {
    const r = checkCompanies({ heating: [ci()] }, { blocks: C })
    assert.equal(r.ok, true, r.reason)
    // The case's side counts: the first BUY version (12-05, 50%) → now 70%; the earlier SELL is another case.
    assert.deepEqual([r.value.items[0].move.then, r.value.items[0].move.now, r.value.items[0].move.since], [0.5, 0.7, '2026-12-05'])
    assert.deepEqual(companyMove(C[0], 'h1').setup, { now: 0.4, then: 0.2, since: '2026-12-05', prev: 0.2 })
    assert.match(checkCompanies({ heating: [ci({ symbol: 'zz' })] }, { blocks: C }).reason, /ZZ is not one of the companies/)
    assert.match(checkCompanies({ heating: [ci()], cooling: [ci()] }, { blocks: C }).reason, /listed twice/)
    assert.match(checkCompanies({ heating: [ci({ horizon: 'h2' })] }, { blocks: C }).reason, /horizon h2 is not one of its \(h1\)/)
    assert.match(checkCompanies({ heating: [ci({ what: 'price' })] }, { blocks: C }).reason, /what is "trade", "setup" or "both"/)
    assert.match(checkCompanies({ cooling: [ci()] }, { blocks: C }).reason, /trade's odds \(BUY\) went 50% → 70%/)
    assert.match(checkCompanies({ cooling: [ci({ what: 'setup' })] }, { blocks: C }).reason, /setup's chance .* 20% → 40%/)
    const noSetup = [companyBlock({ trades: TRADES })]
    assert.match(checkCompanies({ heating: [ci({ what: 'both' })] }, { blocks: noSetup }).reason, /it has no setup/)
})

test('nothing either way: with a reason it is an answer; without, refused', () => {
    assert.deepEqual(checkGroups({ none_why: 'Quiet week.' }, { blocks: G }).value, { items: [], none_why: 'Quiet week.' })
    assert.match(checkCompanies({}, { blocks: C }).reason, /say why nothing is heating or cooling/)
    assert.equal(lineProblem('The network moved.') !== null, true)
})

// ─── the shared judge ───
test('runJudge: refuses, then keeps the first accepted; a broken call after acceptance is only logged; the guard', async () => {
    const spec = { name: 'submit_x' }
    const mk = (hands, throwAfter = false) => async ({ toolHandlers }) => {
        for (const h of hands) { const r = await toolHandlers.submit_x(h); if (/^(Saved|Stopped)/.test(r)) break }
        if (throwAfter) throw new Error('cut')
    }
    const base = { system: 's', spec, opening: 'o', check: (d) => (d.ok ? { ok: true, value: d.v } : { ok: false, reason: 'bad' }), accept: async (v) => ({ kept: v }), maxSubmits: 2, maxRounds: 3, onUsage: () => {}, log: '[t]' }
    assert.deepEqual(await runJudge({ ...base, stream: mk([{}, { ok: true, v: 1 }], true) }), { value: { kept: 1 }, submits: 2, fatal: null, error: null })
    assert.equal((await runJudge({ ...base, stream: mk([{}, {}, {}]) })).fatal, 'too many refused hand-ins')
    assert.equal((await runJudge({ ...base, stream: async () => { throw new Error('cut') } })).error, 'cut')
})

// ─── the run ───
const cost = { input_tokens: 10000, output_tokens: 100 }
function deps({ groupsHand, companiesHand, last = null, saved = [] } = {}) {
    const seen = []
    return {
        seen, saved,
        groups: async () => ({ run: { run_id: 'r3', as_of: '2026-12-07' }, blocks: G }),
        companies: async () => ({ blocks: C, skipped: [] }),
        last: async () => last,
        stream: async ({ tools, toolHandlers, onUsage }) => {
            onUsage(cost); seen.push(tools[0].name)
            const hand = tools[0].name === 'submit_heat_groups' ? groupsHand : companiesHand
            await toolHandlers[tools[0].name](hand)
        },
        system: () => 'sys', save: async (d) => { saved.push(d); return { ok: true, value: d } },
        names: async () => new Map([['ACME', 'Acme Corp']]), payer: async () => null, record: () => {}, now: () => new Date('2026-12-08T15:00:00Z'),
    }
}
beforeEach(() => _resetBusy())

test('the run: groups and companies judged apart, saved as one day; names filled', async () => {
    const d = deps({ groupsHand: { heating: [gi()] }, companiesHand: { heating: [ci()] } })
    const r = await runHeat(d)
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(d.seen, ['submit_heat_groups', 'submit_heat_companies'])
    const doc = d.saved[0]
    assert.equal(doc.date, '2026-12-08')
    assert.deepEqual([doc.groups.run_id, doc.groups.items[0].key, doc.companies.items[0].name], ['r3', '101010', 'Acme Corp'])
    assert.ok(r.cost_usd > 0 && doc.groups.cost_usd > 0)
})

test('the run: the groups are carried when no new network run since the last judgement', async () => {
    const d = deps({ companiesHand: { none_why: 'Quiet.' }, last: { groups: { run_id: 'r3', items: [{ key: 'old' }] } } })
    const r = await runHeat(d)
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(d.seen, ['submit_heat_companies'])
    assert.deepEqual(d.saved[0].groups, { run_id: 'r3', items: [{ key: 'old' }], carried: true })
})

test('the run: a level that never hands in fails the day, nothing saved', async () => {
    const d = deps({ groupsHand: {}, companiesHand: { none_why: 'x' } })
    const r = await runHeat(d)
    assert.equal(r.ok, false)
    assert.match(r.reason, /^groups: every hand-in was refused/)
    assert.equal(d.saved.length, 0)
})

test('the store is a situation_ collection (prod reads the network\'s from dev)', () => {
    assert.match(COLLECTION, /^situation_/)
    assert.match(pageOf('groups', { date: 'd', run: { as_of: 'a' }, blocks: G }), /^GROUPS — d\. 2 sectors/)
})

// ─── what readers get ───
test('heatView: one mixed list per direction (groups then companies), cost for the admin; heatText for Axl', async () => {
    const { heatView, heatText } = await import('../../services/heat/view.js')
    const doc = { date: '2026-12-08', made_at: 'm', cost_usd: 0.03,
        groups: { as_of: '2026-12-07', items: [{ dir: 'heating', rank: 1, kind: 'industry', key: '101010', name: 'Drilling', window: 'far', side: 'win', line: 'Rigs return.', move: { then: 0.45, now: 0.59, since: '2026-11-30' } }] },
        companies: { items: [{ dir: 'heating', rank: 1, kind: 'company', key: 'HVT', symbol: 'HVT', name: 'Haverty', horizon: 'h1', what: 'trade', verdict: 'sell', ends_on: '2027-02-28', line: 'Demand is weak.', move: { then: 0.3, now: 0.8, since: '2026-12-07' } },
            { dir: 'cooling', rank: 1, kind: 'company', key: 'PLTR', symbol: 'PLTR', horizon: 'h2', what: 'setup', verdict: 'buy', ends_on: '2027-09-30', line: 'The entry ran away.', move: { then: null, now: 0.55, setup: { then: 0.55, now: 0.24, since: '2026-12-05' } } }] } }
    const v = heatView(doc)
    assert.deepEqual([v.heating.map(x => x.key), v.cooling.map(x => x.key), v.cost_usd], [['101010', 'HVT'], ['PLTR'], undefined])
    assert.equal(heatView(doc, { admin: true }).cost_usd, 0.03)
    assert.deepEqual(heatView(null), { date: null, heating: [], cooling: [], none_why: null })
    const t = heatText(v)
    assert.match(t, /- Drilling \(industry\) — the far case to win: 45% → 59% since 2026-11-30\. Rigs return\./)
    assert.match(t, /- HVT \(Haverty\) — the SELL to 2027-02-28: odds 30% → 80% since 2026-12-07\. Demand is weak\./)
    assert.match(t, /PLTR — the BUY to 2027-09-30, its setup: odds now 55%; the setup's chance 55% → 24% since 2026-12-05/)
    assert.match(heatText(heatView(null)), /not judged/)
    const none = heatView({ date: 'd', groups: { items: [], none_why: 'Quiet.' }, companies: { items: [], none_why: 'Still.' } })
    assert.equal(none.none_why, 'Quiet. Still.')
})

test('Axl: get_forecast view "heat" reads the latest day', async () => {
    const { makeForecastHandlers } = await import('../../services/tools/forecast.tools.js')
    const h = makeForecastHandlers({ heat: async () => null })
    assert.match(await h.get_forecast({ view: 'heat' }), /not judged/)
})

// Roy 2026-12-08 ("that's why we have judgement"): a case that rose and has now turned is his to call.
test('againstMove: refused only when both the move since then and the latest step go against him', () => {
    assert.equal(againstMove('cooling', { then: 0.3, prev: 0.8, now: 0.6, since: 'd' }, 'x'), null, 'turned down: cooling is his call')
    assert.equal(againstMove('heating', { then: 0.8, prev: 0.3, now: 0.5, since: 'd' }, 'x'), null, 'turned up: heating is his call')
    assert.match(againstMove('cooling', { then: 0.65, prev: 0.8, now: 0.97, since: 'd' }, 'x'), /\(80% the read before\).*heating, or leave it out/)
    assert.match(againstMove('heating', { then: 0.5, prev: null, now: 0.3, since: 'd' }, 'x'), /cooling, or leave it out/)
})
