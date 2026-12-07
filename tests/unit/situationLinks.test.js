// THE ONE LINK WRITER (services/situation/links.js; one-source.md §2.3, build step 3): checked, once a pair, one way (the
// one exception: Proteus's link back up), stamped, added — never the list re-set.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkLinks, addLinks, pullLinks } from '../../services/situation/links.js'

const opt = (key) => ({ key, label: key, p: 0.5 })
const A = { node_id: 'a', options: [opt('yes'), opt('no')] }, B = { node_id: 'b', options: [opt('up'), opt('down')] }
const byId = new Map([[A.node_id, A], [B.node_id, B]])
const L = (from, fo, to, too, over = {}) => ({ from: { node_id: from, option: fo }, to: { node_id: to, option: too }, shift: 0.4, ...over })

test('checkLinks: the one check, once a pair, one way; stamped with its writer', () => {
    const r = checkLinks([
        L('a', 'yes', 'b', 'up'),
        L('a', 'yes', 'b', 'up', { shift: 0.8 }),         // the same pair again
        L('b', 'up', 'a', 'yes'),                         // its reverse
        L('a', 'no', 'b', 'down', { by: 'proteus' }),     // its own writer
        L('a', 'maybe', 'b', 'up'),                       // no such branch
        L('a', 'yes', 'a', 'no'),                         // one node
        L('a', 'no', 'b', 'up', { shift: 0 }),            // no pull
    ], { nodesById: byId, by: 'network' })
    assert.deepEqual(r.links.map(l => [l.from.option, l.to.option, l.by]), [['yes', 'up', 'network'], ['no', 'down', 'proteus']])
    assert.deepEqual(r.refused.map(x => x.reason.split(':')[0].split(' ').slice(0, 3).join(' ')), ['that branch pair', 'links run one', 'link from a.maybe', 'a link joins', 'shift is a'])
})

test('checkLinks: the one exception — a link back UP stands beside its reverse; the pairs in the store count', () => {
    const r = checkLinks([L('b', 'up', 'a', 'yes', { up: true })], { nodesById: byId, existing: [L('a', 'yes', 'b', 'up')] })
    assert.deepEqual([r.links.length, r.links[0].up], [1, true])
    assert.equal(checkLinks([L('a', 'yes', 'b', 'up')], { existing: [L('a', 'yes', 'b', 'up')] }).links.length, 0, 'already in the store')
    assert.equal(checkLinks([L('a', 'yes', 'zz', 'up')], {}).links.length, 1, 'no nodes given: the branch check is skipped')
})

function fakeDb(part) {
    const writes = []
    const coll = {
        findOne: async () => (part ? structuredClone(part) : null),
        updateOne: async (q, u) => { writes.push(u); if (u.$push) part.links = [...(part.links ?? []), ...u.$push.links.$each] },
    }
    return { db: { collection: () => coll }, writes }
}

test('addLinks / pullLinks: checked against the part as it stands, pushed — never the list re-set; pulled by writer and node', async () => {
    const part = { key: 'pro:A', links: [L('a', 'yes', 'b', 'up')] }
    const { db, writes } = fakeDb(part)
    const r = await addLinks(db, 'pro:A', [L('b', 'up', 'a', 'yes'), L('a', 'no', 'b', 'down')], { nodes: [A, B], by: 'prometheus' })
    assert.deepEqual([r.added.length, r.refused.length], [1, 1])
    assert.deepEqual(Object.keys(writes[0]), ['$push'])
    assert.equal(part.links.length, 2)
    assert.deepEqual(await addLinks(db, 'pro:A', []), { added: [], refused: [] })
    await pullLinks(db, 'pro:A', { by: 'proteus', nodeIds: ['b'] })
    assert.deepEqual(writes.at(-1), { $pull: { links: { by: 'proteus', $or: [{ 'from.node_id': { $in: ['b'] } }, { 'to.node_id': { $in: ['b'] } }] } } })
    const n = writes.length
    await pullLinks(db, 'pro:A', { by: 'proteus', nodeIds: [] })
    assert.equal(writes.length, n, 'nothing to pull: no write')
})
