// §11 step 7 (prometheus-company-layer.md): the retired analyst cleared out of a session — exactly his traces, nothing else.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionPatch, SESSION_FILTER, DROP, CONTEXTS, ENTITY_FILTER, entityPatch, CHAT_CARDS, SESSION_CARDS, OLD_DESK_BEFORE } from '../../services/migrations/oldCoverage.migration.js'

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
    assert.deepEqual([...DROP], ['coverage', 'coverage_tombstones', 'coverage_sync', 'coverage_sync_log', 'research_queue', 'prometheus_calls'])
    assert.ok(!DROP.includes('house_book_marks'), 'the Book keeps its marks (on his trades)')
    assert.deepEqual(CONTEXTS, { kind: 'coverage' })
})

// Roy, 2026-12-06: "only the new prometheus coverages exist" — the old stamps go off the positions; his stay.
test('an entity: the old stamp kept beside his and a stamp that is not his are cleared, backed up; his own is never touched', () => {
    const his = { source: 'prometheus', tradeId: 't1', coveragePt: 120 }
    const old = { coverageId: 'cov_X_1', coveragePt: 98 }
    assert.deepEqual(entityPatch({ research_basis: his, research_basis_prev: old }), { update: { $unset: { research_basis_prev: '' } }, backup: { research_basis_prev: old } })
    assert.deepEqual(entityPatch({ status: 'closed', research_basis: old }), { update: { $unset: { research_basis: '' } }, backup: { research_basis: old } })
    assert.equal(entityPatch({ research_basis: his }), null)
    assert.equal(entityPatch({ research_basis: null }), null, 'never stamped: nothing to clear')
    assert.equal(entityPatch(null), null)
    assert.deepEqual(ENTITY_FILTER.$or.map(o => Object.keys(o)), [['research_basis_prev'], ['research_basis', 'research_basis.source']])
})

// Roy, 2026-12-06: "old chat cards should go to", then "delete both" — every card he sent and every line with him.
// The new Prometheus still speaks in a session as `analyst` (his reads, chain/runner.js): only the old desk's rows go.
test('his cards and lines: the old desk’s only — every row before the company layer’s first day, never the new Prometheus’s', () => {
    assert.equal(new Date(OLD_DESK_BEFORE).toISOString(), '2026-12-04T00:00:00.000Z')
    assert.deepEqual(CHAT_CARDS, { senderId: 'analyst', createdAt: { $lt: OLD_DESK_BEFORE } })
    assert.deepEqual(SESSION_CARDS, { at: { $lt: OLD_DESK_BEFORE }, $or: [{ agent: 'analyst' }, { 'ref.kind': 'coverage' }] })
})
