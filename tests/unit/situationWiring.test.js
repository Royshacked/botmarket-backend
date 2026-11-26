// THE TREE BUILD WIRED IN (situation-network-trees.md §8): SITUATION_TREES=true makes the schedule's build a tree build
// (treeBuild.buildTrees) and skips the layered "add the sector layer" run; unset, the layered build as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tick, treesOn, _setIO, WATCH } from '../../services/situation/watch.js'
import { _setIO as setTreeIO } from '../../services/situation/treeBuild.js'
import { COLLECTIONS } from '../../services/situation/store.js'

function fakeDb(runs = []) {
    const store = { [WATCH]: [], [COLLECTIONS.runs]: runs }
    const coll = (name) => ({
        findOne: async (q) => (store[name] ?? []).find(d => d._id === q._id) ?? null,
        updateOne: async (q, u) => { const arr = store[name] ??= []; let d = arr.find(x => x._id === q._id); if (!d) { d = { _id: q._id }; arr.push(d) } Object.assign(d, u.$set) },
        countDocuments: async () => 0,
        find: (q = {}) => { const out = (store[name] ?? []).filter(r => !q.kind || q.kind.$in.includes(r.kind)); const c = { sort: () => c, limit: () => c, next: async () => out[0] ?? null, toArray: async () => out }; return c },
    })
    return { collection: coll, store }
}
const keep = (ks) => Object.fromEntries(ks.map(k => [k, process.env[k]]))
const restore = (was) => { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }

test('treesOn: only a true-ish SITUATION_TREES', () => {
    const was = keep(['SITUATION_TREES'])
    try {
        for (const [v, want] of [['true', true], ['1', true], ['on', true], ['', false], ['false', false], [undefined, false]]) {
            if (v === undefined) delete process.env.SITUATION_TREES; else process.env.SITUATION_TREES = v
            assert.equal(treesOn(), want, String(v))
        }
    } finally { restore(was) }
})

test('tick with SITUATION_TREES: the first build is a TREE build; a head with no sector state is not given a layered sector run', async () => {
    const was = keep(['SITUATION_NETWORK', 'SITUATION_TREES'])
    try {
        process.env.SITUATION_NETWORK = 'true'
        process.env.SITUATION_TREES = 'true'
        let read = 0
        // The tree build's first stage answers; its failure says which builder ran (a layered one would not read this way).
        setTreeIO({ state: async (asOf) => { read++; assert.equal(asOf, '2025-01-07'); return { ok: false, reason: 'the tree build ran', cost_usd: 0 } } })
        _setIO({ sectorsOn: () => true, now: () => new Date('2025-01-07T12:00:00Z'), db: async () => fakeDb(), latest: async () => null, busy: async () => {}, free: async () => {}, card: async () => {}, control: async () => {} })
        const first = await tick()
        assert.deepEqual([first.did, first.ok, first.reason, read], ['build', false, 'the tree build ran', 1])
        // A head that has no sector state: under trees the next due run is NOT the layered sector run.
        let sectors = 0
        _setIO({ latest: async () => ({ run_id: 'r1', as_of: '2025-01-06' }), db: async () => fakeDb([{ kind: 'build', as_of: '2025-01-06', complete: true }]),
            sectors: async () => { sectors++; return { ok: true, run_id: 'r2' } } })
        const next = await tick()
        assert.notEqual(next.did, 'sectors')
        assert.equal(sectors, 0)
    } finally { restore(was) }
})

test('tick with SITUATION_TREES: a rebuild reads macro and every sector fresh WITHOUT questions, then updates the trees as a rebuild', async () => {
    const was = keep(['SITUATION_NETWORK', 'SITUATION_TREES'])
    try {
        process.env.SITUATION_NETWORK = 'true'
        process.env.SITUATION_TREES = 'true'
        const asked = {}
        _setIO({ sectorsOn: () => false, now: () => new Date('2025-02-10T12:00:00Z'), busy: async () => {}, free: async () => {}, card: async () => {}, control: async () => {},
            latest: async () => ({ run_id: 'r1', as_of: '2025-02-03' }), db: async () => fakeDb([{ kind: 'build', as_of: '2025-01-06', complete: true }]),
            state: async (asOf, o) => { asked.state = o; return { ok: true, state: { as_of: asOf, sections: {}, articles: [] }, numbers: { industries: [] }, gaps: [], cost_usd: 1 } },
            sectorStates: async (o) => { asked.sectors = o.questions; return { sectors: [{ sector: { code: '45' }, state: { state: { sector: '45' } } }], cost_usd: 2, gaps: [] } },
            update: async (o) => { asked.update = o; return { ok: true, run_id: 'r2' } } })
        const r = await tick()
        assert.equal(r.did, 'rebuild')
        assert.deepEqual([asked.state, asked.sectors], [{ questions: false }, false])
        assert.equal(asked.update.kind, 'rebuild')
        assert.deepEqual([asked.update.fresh.cost_usd, asked.update.fresh.sectors.map(x => x.sector)], [3, ['45']])
    } finally { restore(was) }
})
