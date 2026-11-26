// TWO WEEKLY CEILINGS (Roy, 2026-11-26; situation-network-trees.md §6.1): the $10 is the events' own; builds, rebuilds,
// weeklies and sector runs have their own (SITUATION_BUILD_WEEKLY_USD, unset → none), checked before a run starts and
// before each paid step inside it. A run that would pass it stops and saves nothing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tick, spentThisWeek, SCHEDULED_KINDS, _setIO, WATCH } from '../../services/situation/watch.js'
import { runUpdate, _setIO as setUpdateIO } from '../../services/situation/update.js'
import { buildTrees, _setIO as setTreeIO } from '../../services/situation/treeBuild.js'
import { COLLECTIONS } from '../../services/situation/store.js'

const now = new Date('2025-01-07T12:00:00Z'), recent = '2025-01-05T10:00:00Z'
function fakeDb(runs = [], costs = []) {
    const store = { [WATCH]: [{ _id: 'watch', costs }], [COLLECTIONS.runs]: runs }
    const coll = (name) => ({
        findOne: async (q) => (store[name] ?? []).find(d => d._id === q._id) ?? null,
        updateOne: async (q, u) => { const arr = store[name] ??= []; let d = arr.find(x => x._id === q._id); if (!d) { d = { _id: q._id }; arr.push(d) } Object.assign(d, u.$set) },
        countDocuments: async () => 0,
        find: (q = {}) => { const out = (store[name] ?? []).filter(r => !q.kind || q.kind.$in.includes(r.kind)); const c = { sort: () => c, limit: () => c, next: async () => out[0] ?? null, toArray: async () => out }; return c },
    })
    return { collection: coll, store }
}
const run = (kind, usd) => ({ kind, complete: true, finished_at: recent, as_of: '2025-01-05', stats: { cost_usd: usd } })

test('spentThisWeek: events and builds counted apart — runs by kind, failures by what failed, the triage with the events', async () => {
    const db = fakeDb([run('event', 2), run('weekly', 7), run('build', 20), run('sectors', 3)],
        [{ at: recent, usd: 0.5 }, { at: recent, usd: 1, failed: 'event' }, { at: recent, usd: 4, failed: 'weekly' }, { at: '2024-12-01T00:00:00Z', usd: 99, failed: 'build' }])
    assert.equal(await spentThisWeek(db, now), 3.5)                  // the event 2, the triage 0.5, the failed event 1
    assert.equal(await spentThisWeek(db, now, 'builds'), 34)         // 7 + 20 + 3 and the failed weekly 4; the old failure is out
    assert.deepEqual([...SCHEDULED_KINDS], ['build', 'rebuild', 'weekly', 'sectors'])
})

test('tick: a weekly waits while the builds ceiling is spent; otherwise it gets what is left; unset is no ceiling', async () => {
    const keep = { net: process.env.SITUATION_NETWORK, cap: process.env.SITUATION_BUILD_WEEKLY_USD }
    try {
        process.env.SITUATION_NETWORK = 'true'
        const asked = []
        const base = { sectorsOn: () => false, now: () => now, latest: async () => ({ run_id: 'r1', as_of: '2024-12-31' }), busy: async () => {}, free: async () => {}, card: async () => {}, control: async () => {},
            update: async (o) => { asked.push(o.ceiling); return { ok: true, run_id: 'r2' } } }
        const db = () => fakeDb([{ ...run('build', 30), as_of: '2024-12-31' }])
        process.env.SITUATION_BUILD_WEEKLY_USD = '30'
        _setIO({ ...base, db: async () => db() })
        const r = await tick()
        assert.deepEqual([r.did, r.waiting], ['weekly', 'the weekly ceiling for builds ($30) is spent'])
        process.env.SITUATION_BUILD_WEEKLY_USD = '45'
        assert.equal((await tick()).did, 'weekly')
        delete process.env.SITUATION_BUILD_WEEKLY_USD
        assert.equal((await tick()).did, 'weekly')
        assert.deepEqual(asked, [15, Infinity])
    } finally {
        for (const [k, v] of [['SITUATION_NETWORK', keep.net], ['SITUATION_BUILD_WEEKLY_USD', keep.cap]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    }
})

test('runUpdate: past the ceiling it stops before the next paid step and saves nothing', async () => {
    let saved = false
    const node = { node_id: 'm', tree: 'm', question: 'Q?', status: 'live', kind: 'open', impact: 'high', given: null, anchor: null, review: null, woken: [], layer: 'macro', origin: 'macro', resolve_by: '2025-03-31',
        options: ['yes', 'no'].map(key => ({ key, label: key, p: 0.5, signpost: 's', dormant: false, effects: [] })) }
    setUpdateIO({ sectorsOn: () => false, payer: async () => null, system: () => 'S', latest: async () => ({ run_id: 'r1', as_of: '2025-01-01' }),
        read: async () => ({ run: { run_id: 'r1', stats: {} }, state: { as_of: '2025-01-01', sections: { regime: [], policy: [], money: [], stories: [], prices: [], calendar: [] }, articles: [] }, sector_states: [], nodes: [node], links: [], dropped: { considered: 1, open: 1, settled: 0, dropped: [] }, industries: [] }),
        news: async () => ({ articles: [], gaps: [], cost_usd: 0.4 }),
        call: async (a) => { a.onUsage({ input_tokens: 100000, output_tokens: 10000 }, 'claude-opus-5-5'); return { data: { events: [], signposts_fired: [], due: [] } } },
        outcomes: async () => { throw new Error('the review must not run') },
        save: async () => { saved = true; return { ok: true, run_id: 'r2' } } })
    const r = await runUpdate({ kind: 'weekly', asOf: '2025-01-08', ceiling: 0.5 })
    assert.equal(r.ok, false)
    assert.equal(r.ceiling, true)
    assert.match(r.reason, /the weekly ceiling for builds would be passed before the missing-outcomes review/)
    assert.equal(saved, false)
})

test('buildTrees: past the ceiling no paid stage starts; it says where it stopped and saves nothing', async () => {
    let saved = false
    setTreeIO({ state: async () => ({ ok: true, state: { as_of: '2025-01-07', sections: {}, articles: [] }, numbers: { industries: [] }, gaps: [], cost_usd: 6 }),
        sectors: async () => { throw new Error('the sectors must not be read') }, save: async () => { saved = true; return { ok: true } } })
    const r = await buildTrees({ asOf: '2025-01-07', ceiling: 5 })
    assert.deepEqual([r.ok, r.stage, r.ceiling], [false, 'sectors', true])
    assert.match(r.reason, /before sectors \(\$6\.00 spent\)/)
    assert.equal(saved, false)
})
