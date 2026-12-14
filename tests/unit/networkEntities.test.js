// The kinds, the records, the store and the entities (services/network/; network-architecture.md §2, §3, §13 part 1). No
// network call, no database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KINDS, kindOf, sectorCode } from '../../services/network/kinds.js'
import { RECORDS } from '../../services/network/records.js'
import { save, read, changedFields, COLLECTIONS, _setDeps as storeDeps } from '../../services/network/store.js'
import { linkEntities, entityChanges, refreshEntities, _setDeps as entityDeps } from '../../services/network/entities.js'

const DAY = '2026-12-11'

/** A database in memory, as much of Mongo as the store uses. */
function fakeDb() {
    const data = new Map(), of = (n) => { if (!data.has(n)) data.set(n, []); return data.get(n) }
    const match = (d, q) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && '$in' in v ? v.$in.includes(d[k]) : (v === null ? d[k] == null : d[k] === v)))
    return { data, collection: (n) => ({
        find: (q, o) => ({ toArray: async () => of(n).filter(d => match(d, q)).map(d => (o?.projection?._id === 0 ? (({ _id, ...x }) => x)(d) : { ...d })) }),
        replaceOne: async (q, d) => { const rows = of(n), i = rows.findIndex(x => x._id === q._id); if (i === -1) rows.push(structuredClone(d)); else rows[i] = structuredClone(d) },
        insertMany: async (ds) => { assert.ok(ds.length, 'Mongo refuses an empty insertMany'); of(n).push(...structuredClone(ds)) },
    }) }
}

const FACTS = {
    indexWeights: new Map([['M_SPY', { S_45: 0.6, S_40: 0.4 }]]),
    themes: [{ code: 'T_ai', name: 'AI', description: 'AI makers.', members: [{ symbol: 'NVDA' }, { symbol: 'MSFT' }, { symbol: 'AMD' }] }],
    covered: ['NVDA', 'JPM', 'ZZZ'],
    gics: new Map([['NVDA', { sub: '45301020', sector: '45', name: 'NVIDIA' }], ['MSFT', { sub: '45103020', sector: '45', name: 'Microsoft' }], ['AMD', { sub: '45301020', sector: '45', name: 'AMD' }], ['JPM', { sub: '40101010', sector: '40', name: 'JPMorgan' }]]),
}
const INDUSTRIES = [{ code: '453010', kind: 'industry', name: 'Semiconductors', facts: {} }, { code: '40101010', kind: 'industry', name: 'Diversified Banks', facts: {} }]

test('every code has exactly one kind, and every kind an entry of the same shape', () => {
    assert.deepEqual(['macro', 'world', 'S_45', '4530', '453010', '45301020', 'T_ai', 'C_BRK.B', 'M_SPY', 'nothing'].map(kindOf), ['economy', 'world', 'sector', 'industry', 'industry', 'industry', 'theme', 'company', 'index', null])
    for (const [kind, k] of Object.entries(KINDS)) {
        for (const f of ['layer', 'word', 'sends', 'calls', 'code', 'parents', 'sources']) assert.ok(f in k, `${kind}.${f}`)
        assert.ok(k.find === null || typeof k.find === 'function', kind)
    }
    assert.deepEqual([KINDS.economy.calls, KINDS.world.calls, KINDS.index.sends, sectorCode('45301020')], [false, false, false, 'S_45'])
})

test('linkEntities: each kind found the same way; parents exist; under is the other way round', () => {
    const all = linkEntities(FACTS, INDUSTRIES), by = new Map(all.map(e => [e.code, e]))
    assert.deepEqual(Object.fromEntries(Object.keys(KINDS).map(k => [k, all.filter(e => e.kind === k).length])), { economy: 1, world: 1, sector: 11, industry: 2, theme: 1, company: 3, index: 4 })
    // THE INDICES (Roy, 2026-12-14): their parents are their sectors, by weight; they are under no one and no one's neighbour.
    assert.deepEqual([by.get('M_SPY').parents, by.get('M_SPY').layer, by.get('M_QQQ').parents], [['S_45', 'S_40'], 2, []])
    assert.ok(!by.get('S_45').under.includes('M_SPY'), 'an index is not under its sectors')
    assert.deepEqual(by.get('S_45').parents, ['macro', 'world'])
    assert.deepEqual(by.get('macro').under, by.get('world').under)
    assert.equal(by.get('macro').under.length, 11)
    assert.deepEqual(by.get('S_45').under, ['453010', 'T_ai'], 'a theme sits under the sectors holding a third of its members')
    assert.deepEqual(by.get('C_NVDA').parents, ['453010', 'T_ai'], 'its most specific basket, then its themes')
    assert.deepEqual([by.get('C_JPM').parents, by.get('C_ZZZ').parents, by.get('453010').under], [['40101010'], [], ['C_NVDA']])
    assert.deepEqual(by.get('S_45').sources, { news: ['Information Technology', 'semiconductor', 'artificial intelligence'], series: [], price: { symbol: 'XLK' } })
    assert.ok(by.get('macro').sources.series.includes('PCEPILFE'))
    for (const e of all) assert.equal(RECORDS.entity.check({ ...e, active_since: DAY, active_until: null }), null, e.code)
})

test('entityChanges: a new one starts today; a gone one is ended, never deleted; one back starts again', () => {
    const linked = linkEntities(FACTS, INDUSTRIES).filter(e => e.code !== 'T_ai')
    const recorded = [{ ...linkEntities(FACTS, INDUSTRIES).find(e => e.code === 'T_ai'), id: 'T_ai', active_since: '2026-11-01', active_until: null },
        { ...linked.find(e => e.code === 'C_NVDA'), active_since: '2026-11-01', active_until: '2026-11-20' }]
    const rows = entityChanges(linked, recorded, DAY), by = new Map(rows.map(e => [e.code, e]))
    assert.deepEqual([by.get('T_ai').active_until, by.get('T_ai').active_since, 'id' in by.get('T_ai')], [DAY, '2026-11-01', false])
    assert.deepEqual([by.get('C_NVDA').active_since, by.get('C_NVDA').active_until, by.get('macro').active_since], [DAY, null, DAY])
})

test('records: each refuses what breaks its rules', () => {
    const q = { id: 'q1', entity: 'S_45', text: 'Chip exports?', by: '2027-03-31', asked_week: DAY, as_today: 'same', after: null, event: 'q1', status: 'open',
        answers: [{ key: 'cut', label: 'Cut', moves: 'up', size: 'small', starts: 'now', lasts: 'years' }, { key: 'same', label: 'Same', moves: 'none', size: 'none' }] }
    assert.equal(RECORDS.question.check(q), null)
    assert.match(RECORDS.question.check({ ...q, answers: [{ ...q.answers[0], lasts: null }, q.answers[1]] }), /how long it lasts/)
    assert.equal(RECORDS.question.check({ ...q, status: 'dropped', answers: [{ ...q.answers[0], lasts: null }, q.answers[1]] }), null, 'one asked before can still be dropped')
    assert.match(RECORDS.question.check({ ...q, as_today: 'cut' }), /as today/)
    assert.match(RECORDS.question.check({ ...q, by: DAY }), /date/)
    assert.match(RECORDS.question.check({ ...q, answers: [{ ...q.answers[0], size: 'none' }, q.answers[1]] }), /not whole/)
    const i = { id: 'i1', from: { question: 'q1', answer: 'cut' }, to: { entity: '453010' }, direction: 'up', size: 'small', starts: 'now', lasts: 'quarters', event: 'q1', why: 'w', week: DAY }
    assert.equal(RECORDS.influence.check(i), null)
    assert.match(RECORDS.influence.check({ ...i, to: { entity: 'x', question: 'q2', answer: 'a' } }), /neither/)
    assert.equal(RECORDS.influence.check({ ...i, to: { question: 'q2', answer: 'a' }, direction: undefined, shift: 0.2 }), null)
    assert.match(RECORDS.odds.check({ question: 'q1', week: DAY, p: { a: 0.5, b: 0.6 }, base_rate: 'x' }), /add up/)
    assert.match(RECORDS.state.check({ entity: 'S_45', week: DAY, now: { happening: [{ text: 't', as_of: '2026-12-12', tag: 'fact' }], decides: [], undecided: [] }, measured: [], parent_moves: [] }), /after the week/)
})

test('save: checked, written once, an event for each new or changed record; the same again writes nothing', async () => {
    const db = fakeDb()
    storeDeps({ db: async () => db, now: () => `${DAY}T10:00:00Z` })
    const e = { ...linkEntities(FACTS, INDUSTRIES).find(x => x.code === 'S_45'), active_since: DAY, active_until: null }
    assert.deepEqual(await save('entity', [e], { why: 'first' }), { created: 1, changed: 0, same: 0 })
    assert.deepEqual(await save('entity', [e], { why: 'again' }), { created: 0, changed: 0, same: 1 })
    assert.deepEqual(await save('entity', [{ ...e, name: 'IT' }], { why: 'renamed', run: 'r1' }), { created: 0, changed: 1, same: 0 })
    const events = db.data.get(COLLECTIONS.event)
    assert.deepEqual(events.map(x => [x.change, x.why, x.run]), [['created', 'first', null], ['changed', 'renamed', 'r1']])
    assert.deepEqual(events[1].fields, ['name'])
    assert.deepEqual((await read('entity', { code: 'S_45' })).map(x => [x.id, x.name]), [['S_45', 'IT']])
    await assert.rejects(save('entity', [{ ...e, layer: 2 }], { why: 'x' }), /S_45: its layer/)
    await assert.rejects(save('entity', [e], {}), /says why/)
    await assert.rejects(save('entity', [e, e], { why: 'x' }), /twice in one write/)
    // The records fail after their events: the next write writes the record again, with an event of its own.
    const broken = fakeDb(), real = broken.collection
    broken.collection = (n) => (n === COLLECTIONS.entity ? { ...real(n), replaceOne: async () => { throw new Error('down') } } : real(n))
    storeDeps({ db: async () => broken })
    await assert.rejects(save('entity', [e], { why: 'first try' }), /down/)
    storeDeps({ db: async () => ({ ...broken, collection: real }) })
    assert.deepEqual(await save('entity', [e], { why: 'again' }), { created: 1, changed: 0, same: 0 })
    assert.deepEqual(broken.data.get(COLLECTIONS.event).map(x => x.why), ['first try', 'again'])
    assert.deepEqual(changedFields({ _id: 1, id: 1, a: [1], b: 2 }, { id: 1, a: [1], c: 3 }), ['b', 'c'])
})

test('refreshEntities: the kept-by-hand added; a dry run writes nothing', async () => {
    const db = fakeDb()
    storeDeps({ db: async () => db, now: () => `${DAY}T10:00:00Z` })
    entityDeps({ db: async () => db, themes: async () => FACTS.themes, covered: async () => FACTS.covered,
        engineDb: async () => ({ collection: () => ({ find: () => ({ toArray: async () => [...FACTS.gics].map(([symbol, g]) => ({ symbol, name: g.name, sub_code: g.sub, sector_code: g.sector })) }) }) }),
        fundSectors: async (s) => (s === 'SPY' ? [{ sector: 'Technology', weightPercentage: '60%' }, { sector: 'Financial Services', weightPercentage: 40 }] : null), recorded: async () => [] })
    const dry = await refreshEntities({ day: DAY, add: INDUSTRIES })
    assert.deepEqual([dry.created, dry.by_kind.industry, (db.data.get(COLLECTIONS.entity) ?? []).length, db.data.has(COLLECTIONS.event)], [23, 2, 0, false])
    const r = await refreshEntities({ day: DAY, add: INDUSTRIES, apply: true })
    assert.deepEqual([r.created, r.by_kind.company], [23, 3])
    assert.deepEqual(db.data.get(COLLECTIONS.entity).find(e => e.code === 'M_SPY').facts.weights, { S_45: 0.6, S_40: 0.4 }, 'the fund\'s sector weights')
    entityDeps({ fundSectors: async () => { throw new Error('down') }, recorded: async () => db.data.get(COLLECTIONS.entity).filter(e => e.kind === 'index') })
    assert.equal((await refreshEntities({ day: DAY, apply: true })).same, 23, 'the industries stay as recorded; an index not read keeps its weights')
    await assert.rejects(refreshEntities({ day: DAY, add: [{ code: 'T_x', name: 'x' }] }), /keeps by hand/)
})
