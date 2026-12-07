// THE ONE ANSWER PATH (services/situation/answers.js; one-source.md §2.7, build step 2): the answer's one shape, written
// over the node as read, then graded — never twice, never over a node changed meanwhile.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerNode, answerStored, dropStored } from '../../services/situation/answers.js'
import { toNodes } from '../../services/situation/odds.js'
import { toNetwork } from '../../services/proteus/network.js'

const node = (over = {}) => ({ node_id: 'n1', question: 'Up or down?', status: 'live', changed_on: null, by: 'proteus', first_p: { up: 0.6, down: 0.4 }, options: [{ key: 'up', p: 0.6 }, { key: 'down', p: 0.4 }], ...over })

function fake(stored) {
    const writes = [], grades = []
    const coll = {
        findOne: async (q) => (stored && stored.node_id === q.node_id ? structuredClone(stored) : null),
        updateOne: async (q, u) => {
            const hit = stored && Object.entries(q).every(([k, v]) => (stored[k] ?? null) === v)
            if (hit) { Object.assign(stored, u.$set); writes.push(q) }
            return { matchedCount: hit ? 1 : 0 }
        },
    }
    const db = async () => ({ collection: () => coll })
    return { deps: { read: db, write: db, grade: async (nodes, base) => { grades.push({ nodes, base }); return nodes.length * 2 } }, writes, grades }
}

test('answerNode: the one shape — resolved, its odds 1 / 0, who answered and on what', () => {
    const n = answerNode(node(), 'down', { on: '2026-12-07', by: 'code', evidence: 'the closes' })
    assert.equal(n.status, 'resolved')
    assert.deepEqual(n.resolved, { option: 'down', evidence: 'the closes', on: '2026-12-07', by: 'code', unforeseen: false })
    assert.deepEqual(n.options.map(o => o.p), [0, 1])
})

test('answerStored: written over the live node, then graded with the base rate beside; once', async () => {
    const stored = node()
    const { deps, writes, grades } = fake(stored)
    const r = await answerStored('n1', 'up', { on: '2026-12-07', evidence: 'e', base: { up: 0.5, down: 0.5 } }, deps)
    assert.deepEqual([r.ok, r.answered, r.graded], [true, true, 2])
    assert.deepEqual(writes, [{ node_id: 'n1', status: 'live', changed_on: null }])
    assert.equal(stored.status, 'resolved')
    assert.deepEqual(grades[0].base.get('n1'), { up: 0.5, down: 0.5 })
    const again = await answerStored('n1', 'up', { on: '2026-12-08' }, deps)
    assert.deepEqual([again.answered, again.status, grades.length], [false, 'resolved', 1], 'answered once, graded once')
})

test('answerStored: nothing written for a node gone, changed meanwhile, or an answer it lacks', async () => {
    assert.deepEqual(await answerStored('nx', 'up', {}, fake(null).deps), { ok: true, answered: false, status: 'missing' })
    assert.deepEqual(await answerStored('n1', 'up', {}, fake(node({ status: 'dropped' })).deps), { ok: true, answered: false, status: 'dropped' })
    assert.equal((await answerStored('n1', 'sideways', {}, fake(node()).deps)).ok, false)
    // Read live, then changed by another writer before the write: the guard misses, nothing graded.
    const stored = node()
    const f = fake(stored)
    const read = f.deps.read
    f.deps.read = async () => { const db = await read(); return { collection: () => ({ findOne: async (q) => { const n = await db.collection().findOne(q); stored.changed_on = '2026-12-07'; return n } }) } }
    const r = await answerStored('n1', 'up', {}, f.deps)
    assert.deepEqual([r.answered, r.status, f.grades.length], [false, 'changed', 0])
})

test('toNodes: a layer\'s ids and fields ride through the one check — never replacing what it made, but the layer\'s own', () => {
    const q = { id: 'q1', question: 'Does it hold?', tree: 't', layer: 'macro', impact: 'medium', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }] }
    const odds = new Map([['q1', { p: [0.5, 0.5], signposts: {}, resolve_by: '2027-01-01', lag: null, confidence: 'high', reasoning: 'r' }]])
    const b = toNodes([q], odds, '2026-12-07', { ids: new Map([['q1', 'node_kept']]), extra: () => ({ by: 'proteus', set_by: 'proteus', asked_on: '2026-11-01', status: 'resolved', question: 'hijack' }) })
    const n = b.nodes[0]
    assert.deepEqual([n.node_id, n.by, n.set_by, n.asked_on, n.status, n.question], ['node_kept', 'proteus', 'proteus', '2026-11-01', 'live', 'Does it hold?'])
})

test('Proteus through the one write path: a question the check refuses is dropped and said; a settled answer has its signposts', () => {
    const base = { id: 'q1', kind: 'reaction', on: '2026-12-10', by: '2026-12-10', text: 'How does ACME close on the report?', of: [] }
    const good = { ...base, answers: [{ id: 'up', odds: 0.05 }, { id: 'within', odds: 0.9 }, { id: 'down', odds: 0.05 }] }
    const bad = { ...base, id: 'q2', on: '2026-12-11', by: '2026-12-11', answers: [{ id: 'up', odds: 0.5 }, { id: 'within', odds: 0.4 }, { id: 'down', odds: 0.4 }] }
    const t = toNetwork([good, bad], { symbol: 'ACME', today: '2026-12-07', as_of: '2026-12-04' })
    assert.equal(t.nodes.length, 1)
    assert.deepEqual([...t.idOf.keys()], ['q1'])
    assert.match(t.dropped[0].note, /sum to 1.300/)
    const n = t.nodes[0]
    assert.deepEqual([n.kind, n.by, n.set_by, n.part], ['settled', 'proteus', 'proteus', 'pro:ACME'])
    assert.ok(n.options.filter(o => o.dormant).every(o => o.signpost), 'his answers\' own words are the signposts')
})


test('dropStored: a void question dropped over a live node only, never graded', async () => {
    const sets = []
    const coll = { updateOne: async (q, u) => { sets.push([q, u]); return { matchedCount: q.node_id === 'n1' ? 1 : 0 } } }
    const deps = { write: async () => ({ collection: () => coll }) }
    assert.deepEqual(await dropStored('n1', { on: '2027-03-12', why: 'not answered' }, deps), { ok: true, dropped: true })
    assert.deepEqual(sets[0], [{ node_id: 'n1', status: 'live' }, { $set: { status: 'dropped', dropped_on: '2027-03-12', dropped_why: 'not answered' } }])
    assert.deepEqual(await dropStored('n2', {}, deps), { ok: true, dropped: false })
})
