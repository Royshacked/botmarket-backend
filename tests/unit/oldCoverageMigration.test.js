// §11 step 7 (prometheus-company-layer.md): the retired analyst cleared out of a session — exactly his traces, nothing else.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionPatch, SESSION_FILTER, DROP, CONTEXTS } from '../../services/migrations/oldCoverage.migration.js'

test('a session with the analyst\'s state, seals, summary, rev, floor and a coverage link → all of it, and the backup holds it', () => {
    const doc = {
        floor: 'analyst',
        agentState: { analyst: { editing: { kind: 'coverage' } }, mentor: { coverage: ['markets'] } },
        seals: { analyst: { at: 1 }, mentor: { at: 2 } },
        summaries: { analyst: 's' }, agentRev: { analyst: 3, mentor: 4 },
        links: [{ kind: 'setup', agent: 'mentor', id: 'a' }, { kind: 'coverage', agent: 'analyst', id: 'b' }],
    }
    const p = sessionPatch(doc)
    assert.deepEqual(p.update.$unset, { 'agentState.analyst': '', 'seals.analyst': '', 'summaries.analyst': '', 'agentRev.analyst': '' })
    assert.deepEqual(p.update.$set, { floor: 'axl', links: [{ kind: 'setup', agent: 'mentor', id: 'a' }] })
    assert.deepEqual(p.backup.floor, 'analyst')
    assert.deepEqual(p.backup.links, [{ kind: 'coverage', agent: 'analyst', id: 'b' }])
    assert.deepEqual(p.backup['agentState.analyst'], { editing: { kind: 'coverage' } })
    assert.deepEqual(doc.agentState.mentor, { coverage: ['markets'] }, 'Mentor\'s own coverage field is his, untouched')
})

test('a session without him → null; only a floor → only the floor', () => {
    assert.equal(sessionPatch({ floor: 'axl', agentState: { mentor: {} }, links: [{ kind: 'setup' }] }), null)
    assert.equal(sessionPatch(null), null)
    assert.deepEqual(sessionPatch({ floor: 'analyst' }).update, { $set: { floor: 'axl' } })
})

test('the filter finds every trace the patch clears; the plan drops the old collections and contexts only', () => {
    const keys = SESSION_FILTER.$or.map(o => Object.keys(o)[0])
    for (const k of ['agentState.analyst', 'seals.analyst', 'summaries.analyst', 'agentRev.analyst', 'floor', 'links.kind', 'links.agent']) assert.ok(keys.includes(k), k)
    assert.deepEqual([...DROP], ['coverage', 'coverage_tombstones', 'coverage_sync', 'coverage_sync_log', 'research_queue'])
    assert.ok(!DROP.includes('prometheus_calls') && !DROP.includes('house_book_marks'), 'step 8 and the Book keep theirs')
    assert.deepEqual(CONTEXTS, { kind: 'coverage' })
})
