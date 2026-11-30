// A THEME MADE LIVE, SCORED NOW (services/situation/themeNow.js; Roy 2026-11-30) and what every run carries
// (model.carriedStats): the network's questions mapped onto the theme, its four places asked, the network scored again and
// saved as a new run that keeps the tree marker, the targets and the coverage record.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreThemeNow, _setIO } from '../../services/situation/themeNow.js'
import { carriedStats } from '../../services/situation/model.js'
import { checkBundle } from '../../services/situation/store.js'

const asOf = '2026-11-30'
const node = (node_id, over = {}) => ({ node_id, tree: node_id, question: `${node_id}?`, status: 'live', kind: 'open', impact: 'high', layer: 'macro', given: null, anchor: null, review: null, woken: [],
    resolve_by: '2027-02-01', options: [{ key: 'yes', label: 'Yes', p: 0.6, signpost: 's', effects: [], ends: null }, { key: 'no', label: 'No', p: 0.4, signpost: 's', effects: [], ends: null }], ...over })
const theme = { code: 'T_nuclear_power', name: 'Nuclear power', status: 'live', description: 'd', evidence: [], members: [{ symbol: 'CEG' }, { symbol: 'VST' }, { symbol: 'CCJ' }] }
const coverage = { smaller_list: [{ code: '55105010', side: 'win', window: 'far', node_id: 'n1', sig: 'none' }] }
const prev = { run: { run_id: 'r1', as_of: asOf, stats: { trees: { built_as: 'trees' }, sectors: { built: ['55'] }, mapped_targets: ['55105010'], coverage, cost_usd: 9 } },
    state: { as_of: asOf, sections: { regime: [], policy: [], money: [], stories: [], prices: [], calendar: [] }, articles: [] }, sector_states: [],
    nodes: [node('n1', { options: [{ key: 'yes', label: 'Yes', p: 0.6, signpost: 's', effects: [{ code: '55105010', direction: 'up', bucket: 'medium', starts: 'now', lasts: 'quarters' }], ends: null }, { key: 'no', label: 'No', p: 0.4, signpost: 's', effects: [], ends: null }] })], links: [], dropped: { considered: 1, open: 1, settled: 0, resolved: 0, dropped: [] }, industries: [{ level: 'sub_industry', code: '55105010', name: 'IPPs', p_win: 0.5, p_lose: 0.1 }] }

function wire(over = {}) {
    const seen = { saved: null, maps: [], contract: null, grow: null, links: [], locks: [] }
    let head = 'r1'
    _setIO({
        busy: async () => null, lock: async () => { seen.locks.push('lock') }, unlock: async () => { seen.locks.push('unlock') }, latest: async () => ({ run_id: head }), read: async () => prev, themes: async () => [theme],
        exposures: async () => ({ industries: [{ basket: 'sub_industry:55105010', level: 'sub_industry', code: '55105010', name: 'IPPs', sens: null, reactions: [] }], sector_sens: {}, gaps: [] }),
        // The theme's OWN story: one start written for it, mapped onto every target.
        grow: async (o) => { seen.grow = o; const own = node('o1', { themes: ['T_nuclear_power'], question: 'Does the NRC approve a new reactor design by June 2027?',
            options: [{ key: 'yes', label: 'Approves', p: 0.4, signpost: 's', ends: null, effects: [{ code: 'T_nuclear_power', direction: 'up', bucket: 'large', starts: 'now', lasts: 'years' }, { code: '55105010', direction: 'up', bucket: 'small', starts: 'now', lasts: 'quarters' }] },
                { key: 'no', label: 'Delays', p: 0.6, signpost: 's', ends: null, effects: [{ code: 'T_nuclear_power', direction: 'down', bucket: 'medium', starts: 'now', lasts: 'quarters' }] }] })
            return { ok: true, nodes: [...o.nodes, own], grown: ['o1'], dropped: [], stats: {}, gaps: [], cost_usd: 0.7 } },
        links: async (nodes, ids) => { seen.links.push(ids); return { ok: true, links: [{ link_id: 'L1', from: { node_id: 'n1', option: 'yes' }, to: { node_id: 'o1', option: 'yes' }, shift: 0.5, lag: null, why: 'w', live: true }], cost_usd: 0.1 } },
        map: async (nodes, targets) => { seen.maps.push(targets.map(t => t.code)); return { ok: true, effects: new Map([['n1|yes', [{ code: 'T_nuclear_power', direction: 'up', bucket: 'large', starts: 'now', lasts: 'quarters' }]]]), cost_usd: 1 } },
        contract: async (o) => { seen.contract = o; const c = node('c1', { options: [{ key: 'up', label: 'Up', p: 0.3, signpost: 's', ends: null, effects: [{ code: 'T_nuclear_power', direction: 'down', bucket: 'medium', starts: 'next_year', lasts: 'years' }] }, { key: 'down', label: 'Down', p: 0.7, signpost: 's', ends: null, effects: [] }] })
            return { ok: true, nodes: [...o.nodes, c], added: ['c1'], links: [], forecasts: [{ node_id: 'c1', option: 'up', p: 0.3, set_by: 'llm', resolve_by: '2027-02-01', layer: 'macro', follow_up: false }], dropped: [], quiet: [], gaps: [], cost_usd: 2 } },
        save: async (b) => { seen.saved = b; const k = checkBundle(b); return k.ok ? { ok: true, run_id: 'r2' } : k },
        ...over,
    })
    return { seen, move: () => { head = 'other' } }
}

test('scoreThemeNow: mapped onto the theme alone, its places asked, every target scored again; a new run that carries the marker, targets and coverage', async () => {
    const { seen } = wire()
    const r = await scoreThemeNow('T_nuclear_power')
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(seen.maps, [['T_nuclear_power']])
    assert.deepEqual(seen.contract.targets.map(t => t.code), ['T_nuclear_power'])
    assert.deepEqual([seen.grow.themesOnly, seen.grow.exposures.map(t => t.code).includes('S_55'), seen.grow.exposures.map(t => t.code).includes('T_nuclear_power')], [true, true, true])
    assert.ok(seen.contract.nodes.some(n => n.node_id === 'o1'))                          // the contract sees its own story first
    assert.deepEqual(seen.links, [['o1', 'c1']])
    assert.deepEqual(seen.saved.links.map(l => l.link_id), ['L1'])
    assert.equal(r.row.code, 'T_nuclear_power')
    assert.ok(r.row.p_win > 0)
    assert.deepEqual([r.added, r.own], [['o1', 'c1'], 1])
    assert.ok(Math.abs(r.cost_usd - 3.8) < 1e-9)
    const s = seen.saved
    assert.deepEqual([s.run.kind, s.run.trigger, s.run.parent_run_id], ['event', 'a theme made live: Nuclear power (theme)', 'r1'])
    assert.deepEqual([s.run.as_of, s.stats.trees, s.stats.coverage, s.stats.mapped_targets], [asOf, prev.run.stats.trees, coverage, ['55105010', 'T_nuclear_power']])
    assert.ok(s.industries.some(x => x.code === '55105010') && s.industries.some(x => x.code === 'T_nuclear_power'))
    assert.ok(s.forecasts.some(f => f.node_id === 'c1') && s.forecasts.some(f => f.node_id === 'o1'))
    assert.ok(s.nodes.find(n => n.node_id === 'c1').anchor)                             // the new question anchored
    assert.deepEqual(s.stats.review, [{ node_id: 'o1', why: 'new' }, { node_id: 'c1', why: 'contract' }])
    assert.deepEqual(s.stats.theme_added, { code: 'T_nuclear_power', own: 1, contract: 1, quiet: 0 })
})

test('scoreThemeNow: a run going on, a theme not live, a failed mapping, the network moving meanwhile — nothing saved, said why', async () => {
    let w = wire({ busy: async () => ({ kind: 'weekly', since: 'x' }) })
    assert.match((await scoreThemeNow('T_nuclear_power')).reason, /a weekly run is going on/)
    assert.equal(w.seen.saved, null)
    w = wire({ themes: async () => [] })
    assert.match((await scoreThemeNow('T_nuclear_power')).reason, /not live/)
    w = wire({ map: async () => ({ ok: false, reason: 'down', cost_usd: 0.5 }) })
    const m = await scoreThemeNow('T_nuclear_power')
    assert.deepEqual([m.ok, m.cost_usd], [false, 0.5])
    w = wire()
    const real = w.seen
    _setIO({ latest: (() => { let k = 0; return async () => ({ run_id: k++ === 0 ? 'r1' : 'moved' }) })() })
    const moved = await scoreThemeNow('T_nuclear_power')
    assert.match(moved.reason, /moved meanwhile/)
    assert.equal(real.saved, null)
})

test('carriedStats: the tree marker, the sector layer, the targets and the coverage record — only those there', () => {
    assert.deepEqual(carriedStats({ trees: 1, sectors: 2, mapped_targets: [3], coverage: { smaller_list: [] }, cost_usd: 9, review: [] }), { trees: 1, sectors: 2, mapped_targets: [3], coverage: { smaller_list: [] } })
    assert.deepEqual(carriedStats({}), {})
    assert.deepEqual(carriedStats(null), {})
})

test('scoreThemeNow holds the busy flag the scheduler respects for its whole run, and frees it on failure; a run going on is never locked over', async () => {
    let w = wire()
    await scoreThemeNow('T_nuclear_power')
    assert.deepEqual(w.seen.locks, ['lock', 'unlock'])
    w = wire({ map: async () => { throw new Error('boom') } })
    await scoreThemeNow('T_nuclear_power')
    assert.deepEqual(w.seen.locks, ['lock', 'unlock'])
    w = wire({ busy: async () => ({ kind: 'weekly', since: 'x' }) })
    await scoreThemeNow('T_nuclear_power')
    assert.deepEqual(w.seen.locks, [])
})
