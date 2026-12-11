// THE MAPPING IN BATCHES + THE COVERAGE CHECK (industries.askInBatches, models.mapBatch; 2026-12-09): Luna given 719
// branches in one call answered 229. Batches on a cheap model (a switch); a branch left out is asked again once.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { askInBatches, mapBranches, mapPrompt, targetSets, setGaps, setsWhole, setNote, oneWay, countOneWay, _setIO } from '../../services/situation/industries.js'
import { SET_OF } from '../../services/situation/sets.js'
import { targetsOf } from '../../services/situation/userQuestion.js'
import { mapPart, _setDeps as setPartDeps } from '../../services/situation/companyParts.js'
import { mapBatch, MAP_BATCH_CHEAP, TEST_DB } from '../../services/situation/models.js'

const was = { m: process.env.SITUATION_TEST_MODEL, db: process.env.DB_NAME, b: process.env.SITUATION_MAP_BATCH, net: process.env.SITUATION_MODEL }
const put = (k, v) => { if (v == null) delete process.env[k]; else process.env[k] = v }
afterEach(() => { put('SITUATION_TEST_MODEL', was.m); put('DB_NAME', was.db); put('SITUATION_MAP_BATCH', was.b); put('SITUATION_MODEL', was.net) })

const fx = (code) => [{ code, direction: 'up', bucket: 'small', why: 'w' }]
const br = (n) => Array.from({ length: n }, (_, i) => ({ node_id: `n${i}`, option: 'yes' }))
// An answer that maps every branch of its chunk except those `skip` names (by node id).
const answer = (chunk, skip = new Set()) => ({ effects: new Map(chunk.filter(b => !skip.has(b.node_id)).map(b => [`${b.node_id}|${b.option}`, fx('X')])), dropped: 1 })

test('mapBatch: on under the test model and on Luna; off on a model that maps the long list whole; the override wins both ways', () => {
    put('SITUATION_MAP_BATCH', null)
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB)
    assert.equal(mapBatch(), MAP_BATCH_CHEAP)
    put('SITUATION_TEST_MODEL', null); put('SITUATION_MODEL', null)
    assert.equal(mapBatch(), MAP_BATCH_CHEAP, 'the table is Luna')
    put('SITUATION_MODEL', 'claude-opus-5-5')
    assert.equal(mapBatch(), Infinity)
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', 'test')   // never the test model off dev
    assert.equal(mapBatch(), Infinity)
    put('SITUATION_MAP_BATCH', '40')
    assert.equal(mapBatch(), 40)
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB)
    for (const off of ['off', 'OFF', '0']) { put('SITUATION_MAP_BATCH', off); assert.equal(mapBatch(), Infinity) }
    put('SITUATION_MAP_BATCH', 'junk')
    assert.equal(mapBatch(), MAP_BATCH_CHEAP)
})

test('askInBatches: split into batches, every answer merged; off = one call with every branch', async () => {
    const seen = []
    const r = await askInBatches(br(250), async (c) => { seen.push(c.length); return answer(c) }, { batch: 100 })
    assert.deepEqual(seen, [100, 100, 50])
    assert.deepEqual([r.effects.size, r.dropped, r.asked_again, r.missing], [250, 3, 0, 0])
    seen.length = 0
    await askInBatches(br(250), async (c) => { seen.push(c.length); return answer(c) }, { batch: Infinity })
    assert.deepEqual(seen, [250])
})

test('askInBatches: a branch left out is asked again once; one still missing is counted, never invented', async () => {
    const asked = []
    const r = await askInBatches(br(5), async (c) => {
        asked.push(c.map(b => b.node_id))
        return answer(c, asked.length === 1 ? new Set(['n1', 'n3']) : new Set(['n3']))
    }, { batch: 100 })
    assert.deepEqual(asked, [['n0', 'n1', 'n2', 'n3', 'n4'], ['n1', 'n3']])
    assert.deepEqual([r.asked_again, r.missing, r.effects.has('n1|yes'), r.effects.has('n3|yes')], [2, 1, true, false])
})

test('askInBatches: an answered-EMPTY branch is an answer, not a gap — nothing asked again', async () => {
    let calls = 0
    const r = await askInBatches(br(3), async (c) => { calls++; return { effects: new Map(c.map(b => [`${b.node_id}|yes`, []])), dropped: 0 } }, { batch: 100 })
    assert.deepEqual([calls, r.asked_again, r.missing], [1, 0, 0])
})

test('askInBatches: a batch that fails fails the run — half a mapping would read as "moves nothing"', async () => {
    let n = 0
    const r = await askInBatches(br(250), async (c) => (++n === 2 ? null : answer(c)), { batch: 100 })
    assert.equal(r, null)
})

test('askInBatches: the re-ask failing keeps the first answers, the rest counted missing', async () => {
    let n = 0
    const r = await askInBatches(br(4), async (c) => (++n === 1 ? answer(c, new Set(['n2'])) : null), { batch: 100 })
    assert.deepEqual([r.effects.size, r.missing], [3, 1])
})

test('mapBranches under the test model: batches numbered from 1 each, effects keyed back to their branches', async () => {
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB); put('SITUATION_MAP_BATCH', '2')
    const nodes = [{ node_id: 'a', status: 'live', question: 'A?', options: [{ key: 'y', label: 'Y', p: 0.5 }, { key: 'n', label: 'N', p: 0.5 }] },
        { node_id: 'b', status: 'live', question: 'B?', options: [{ key: 'y', label: 'Y', p: 0.4 }, { key: 'n', label: 'N', p: 0.6 }] }]
    const users = []
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => {
        users.push(a.user)
        const count = Number(/THE BRANCHES \((\d+)\)/.exec(a.user)[1])
        return { data: { branches: Array.from({ length: count }, (_, i) => ({ branch: i + 1, effects: [{ code: users.length === 1 ? 'I1' : 'I2', direction: i % 2 ? 'down' : 'up', bucket: 'small', starts: 'now', lasts: 'weeks', why: 'w' }] })) } }
    } })
    const r = await mapBranches(nodes, [{ code: 'I1', name: 'One' }, { code: 'I2', name: 'Two' }])
    assert.equal(r.ok, true, r.reason)
    assert.equal(users.length, 2)
    assert.match(users[0], /from 1 to 2 once/)
    assert.equal(r.effects.get('a|y')[0].code, 'I1')
    assert.equal(r.effects.get('b|n')[0].code, 'I2')
    assert.equal(r.missing, 0)
})

// ─── ONE SET (sets.js, 2026-12-09: the S&P mapped growth and jobs, the Nasdaq rates — 79% up against 83% down; 179 of
// 806 dev branches moved PART of the market). Nothing in the check names a code: the sets come from the registry. ───
const M = ['M_SPY', 'M_QQQ', 'M_IWM']
const e = (code, direction = 'down', bucket = 'small') => ({ code, direction, bucket, why: 'w' })
const OIL = new Map([['O_WTI', 'oil'], ['O_BRENT', 'oil'], ['M_SPY', 'market'], ['M_QQQ', 'market']])

test('the registry: the three indexes are one set, by code — a target rebuilt from a stored row keeps it', () => {
    assert.deepEqual(M.map(c => SET_OF.get(c)), ['market', 'market', 'market'])
    const sets = targetSets(targetsOf({ industries: [{ code: 'M_SPY', name: 'S&P', level: 'market' }, { code: 'M_QQQ', name: 'NDX', level: 'market' }, { code: 'M_IWM', name: 'R2K', level: 'market' }, { code: '451030', name: 'Software', level: 'sub_industry' }] }))
    assert.deepEqual([...sets], [['market', M]])
})

test('targetSets: any registered group, only the codes among the targets, a set of one ignored', () => {
    const sets = targetSets([{ code: 'O_WTI' }, { code: 'O_BRENT' }, { code: 'M_SPY' }, { code: '451030' }], OIL)
    assert.deepEqual([...sets], [['oil', ['O_WTI', 'O_BRENT']]], 'one market code among the targets: no set to check')
    assert.equal(targetSets([{ code: '451030' }]).size, 0)
})

test('setGaps / setsWhole / setNote: all of a set or none; a part is cut, the rest of the branch kept', () => {
    const sets = new Map([['market', M], ['oil', ['O_WTI', 'O_BRENT']]])
    assert.deepEqual(setGaps([e('M_QQQ'), e('M_IWM'), e('O_WTI'), e('451030')], sets), [{ set: 'market', moved: ['M_QQQ', 'M_IWM'], missing: ['M_SPY'] }, { set: 'oil', moved: ['O_WTI'], missing: ['O_BRENT'] }])
    assert.deepEqual(setGaps([...M.map(c => e(c)), e('451030')], sets), [])
    assert.deepEqual(setGaps([], sets), [])
    const w = setsWhole(new Map([['a|y', [e('M_QQQ'), e('O_WTI'), e('O_BRENT'), e('451030')]], ['b|y', M.map(c => e(c))]]), sets)
    assert.deepEqual([w.cut, w.keys, w.effects.get('a|y').map(x => x.code), w.effects.get('b|y').length], [1, ['a|y'], ['O_WTI', 'O_BRENT', '451030'], 3])
    assert.match(setNote([{ set: 'market', moved: ['M_QQQ', 'M_IWM'], missing: ['M_SPY'] }]), /you moved M_QQQ and M_IWM but not M_SPY: they are ONE SET \(market\)\. A branch that moves one code of a set moves EVERY code/)
})

test('askInBatches: an answer failing the check is asked again in the second pass, with its note; the new answer replaces it', async () => {
    const sets = new Map([['market', M]])
    const asked = []
    const r = await askInBatches(br(3), async (c, notes) => {
        asked.push({ ids: c.map(b => b.node_id), notes })
        return { effects: new Map(c.map(b => [`${b.node_id}|yes`, b.node_id === 'n1' && asked.length === 1 ? [e('M_QQQ')] : M.map(x => e(x))])), dropped: 0 }
    }, { batch: 100, check: (b, list) => { const g = setGaps(list, sets); return g.length ? setNote(g) : null } })
    assert.deepEqual(asked.map(a => a.ids), [['n0', 'n1', 'n2'], ['n1']])
    assert.equal(asked[0].notes, null)
    assert.match(asked[1].notes[0], /not M_SPY or M_IWM/)
    assert.deepEqual([r.asked_again, r.effects.get('n1|yes').length], [1, 3])
})

test('mapPrompt: a set member is marked; a branch asked again carries its note under it', () => {
    const p = mapPrompt([{ node_id: 'a', option: 'y', question: 'Hike?', label: 'Yes', p: 0.9 }, { node_id: 'b', option: 'y', question: 'Cut?', label: 'Yes', p: 0.1 }],
        [{ code: 'M_SPY', name: 'S&P', level: 'market', market: { what: 'w' } }, { code: '451030', name: 'Software' }], [null, 'you moved M_QQQ'])
    assert.match(p, /M_SPY S&P: the MARKET.*\[ONE SET: market\]/)
    assert.doesNotMatch(p.split('\n').find(l => l.startsWith('451030')), /ONE SET/)
    assert.match(p, /2\. "Cut\?" → Yes \(10%\)\n {3}ASKED AGAIN — you moved M_QQQ/)
    assert.doesNotMatch(p.split('\n').find(l => l.startsWith('1.')), /ASKED AGAIN/)
})

const MARKET_TARGETS = [...M.map(code => ({ code, name: code, level: 'market' })), { code: 'I1', name: 'One' }]
const HIKE = [{ node_id: 'h', status: 'live', question: 'Hike?', options: [{ key: 'y', label: 'Y', p: 0.9 }, { key: 'n', label: 'N', p: 0.1 }] }]

test('mapBranches: a branch that moves part of a set is asked again; whole after that, kept', async () => {
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB); put('SITUATION_MAP_BATCH', null)
    const users = []
    _setIO({ payer: async () => null, system: () => 'S', call: async (a) => {
        users.push(a.user)
        const fx1 = users.length === 1 ? [e('M_QQQ'), e('M_IWM', 'down', 'medium')] : [e('M_SPY'), e('M_QQQ', 'down', 'medium'), e('M_IWM', 'down', 'medium')]
        return { data: { branches: [{ branch: 1, effects: fx1 }, { branch: 2, effects: [e('I1', 'up')] }] } }
    } })
    const r = await mapBranches(HIKE, MARKET_TARGETS)
    assert.equal(r.ok, true, r.reason)
    assert.equal(users.length, 2)
    assert.match(users[1], /ASKED AGAIN — you moved M_QQQ and M_IWM but not M_SPY/)
    assert.deepEqual([r.effects.get('h|y').map(x => x.code).sort(), r.set_cut], [[...M].sort(), 0])
    assert.deepEqual(r.effects.get('h|n').map(x => x.code), ['I1'])
})

test('mapBranches: still part of a set after asking again — its effects on the set cut (logged), never filled in', async () => {
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB); put('SITUATION_MAP_BATCH', null)
    _setIO({ payer: async () => null, system: () => 'S', call: async () => ({ data: { branches: [{ branch: 1, effects: [e('M_QQQ'), e('I1')] }, { branch: 2, effects: [] }] } }) })
    const r = await mapBranches(HIKE, MARKET_TARGETS)
    assert.deepEqual([r.effects.get('h|y').map(x => x.code), r.set_cut], [['I1'], 1])
})

test('mapBranches, two runs both partial on one branch: set_cut counts the BRANCH once, not once per run', async () => {
    put('SITUATION_TEST_MODEL', null); put('SITUATION_MAP_BATCH', null)
    _setIO({ payer: async () => null, system: () => 'S', call: async () => ({ data: { branches: [{ branch: 1, effects: [e('M_QQQ'), e('I1')] }, { branch: 2, effects: [] }] } }) })
    const r = await mapBranches(HIKE, MARKET_TARGETS)
    assert.equal(r.runs, 2)
    assert.deepEqual([r.effects.get('h|y').map(x => x.code), r.set_cut], [['I1'], 1])
})

test('mapBranches, two runs: a code the runs disagree on splits the set — its effects cut after the agreement', async () => {
    put('SITUATION_TEST_MODEL', null); put('SITUATION_MAP_BATCH', null)
    let n = 0
    _setIO({ payer: async () => null, system: () => 'S', call: async () => {
        const run = n++ % 2
        return { data: { branches: [{ branch: 1, effects: [e('M_SPY'), e('M_QQQ'), e('M_IWM', run ? 'up' : 'down'), e('I1')] }, { branch: 2, effects: [] }] } }
    } })
    const r = await mapBranches(HIKE, MARKET_TARGETS)
    assert.equal(r.runs, 2)
    assert.deepEqual([r.effects.get('h|y').map(x => x.code), r.set_cut], [['I1'], 1])
})

test('mapBranches: no set among the targets — no check, nothing asked again', async () => {
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB); put('SITUATION_MAP_BATCH', null)
    let calls = 0
    _setIO({ payer: async () => null, system: () => 'S', call: async () => { calls++; return { data: { branches: [{ branch: 1, effects: [e('I1')] }, { branch: 2, effects: [] }] } } } })
    const r = await mapBranches(HIKE, [{ code: 'I1', name: 'One' }, { code: 'M_SPY', name: 'S&P', level: 'market', market: { what: 'w' } }])
    assert.deepEqual([calls, r.set_cut], [1, 0], 'one market code alone is no set')
})

test('mapPart: a registered company set (share classes) is checked the same way — asked again, then whole', async () => {
    SET_OF.set('C_GOOG', 'alphabet'); SET_OF.set('C_GOOGL', 'alphabet')
    try {
        put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB); put('SITUATION_MAP_BATCH', null)
        const users = []
        setPartDeps({ mapSystem: () => 'S', call: async (a) => {
            users.push(a.user)
            const fx1 = users.length === 1 ? [e('C_GOOG', 'up')] : [e('C_GOOG', 'up'), e('C_GOOGL', 'up')]
            return { data: { branches: [{ branch: 1, effects: fx1 }, { branch: 2, effects: [] }] } }
        } })
        const own = [{ node_id: 'q', part: 'co:g', status: 'live', question: 'Search share up?', options: [{ key: 'y', label: 'Y', p: 0.6 }, { key: 'n', label: 'N', p: 0.4 }] }]
        const targets = ['GOOG', 'GOOGL'].map(symbol => ({ symbol, name: symbol, basket: 'b', exposure: 'x', fact: 'f' }))
        const m = await mapPart(own, targets, { head: { nodes: [], links: [] } })
        assert.equal(m.ok, true, m.reason)
        assert.match(users[0], /C_GOOG GOOG .*\[ONE SET: alphabet/)
        assert.match(users[1], /ASKED AGAIN — you moved C_GOOG but not C_GOOGL/)
        assert.deepEqual(m.nodes[0].options[0].effects.map(x => x.code), ['C_GOOG', 'C_GOOGL'])
    } finally { SET_OF.delete('C_GOOG'); SET_OF.delete('C_GOOGL') }
})

// ─── ONE WAY (2026-12-10: fiber additions moved Satellite broadband down on all three answers) ───
const FIBER = [{ node_id: 'f', status: 'live', question: 'Fiber additions?', options: ['more', 'same', 'less'].map(key => ({ key, label: key, p: 0.33 })) }]
const FB = ['more', 'same', 'less'].map(option => ({ node_id: 'f', option, of: 3 }))
const onF = (...dirs) => new Map(FB.map((b, i) => [`f|${b.option}`, dirs[i] ? [e('T_sat', dirs[i])] : []]))

test('oneWay: only a code EVERY answer moves the same way — an empty answer, the other side or an unseen answer is not one', () => {
    assert.deepEqual(oneWay(FB[0], FB, onF('down', 'down', 'down')), [{ code: 'T_sat', direction: 'down' }])
    assert.deepEqual(oneWay(FB[0], FB, onF('down', 'down', null)), [])
    assert.deepEqual(oneWay(FB[0], FB, onF('down', 'down', 'up')), [])
    assert.deepEqual(oneWay(FB[0], FB.slice(0, 2), onF('down', 'down', 'down')), [], 'an answer not among the branches: not judged')
    const gap = onF('down', 'down', 'down'); gap.delete('f|less')
    assert.deepEqual(oneWay(FB[0], FB, gap), [], 'an answer left out: not judged')
    assert.equal(countOneWay(FB, onF('down', 'down', 'down')), 1)
})

test('mapBranches: a question that moves a code one way on every answer is asked again whole, with the reason; still so after that, kept and counted', async () => {
    put('SITUATION_TEST_MODEL', 'gpt-6-luna'); put('DB_NAME', TEST_DB); put('SITUATION_MAP_BATCH', null)
    const run = async (second) => {
        const users = []
        _setIO({ payer: async () => null, system: () => 'S', call: async (a) => {
            users.push(a.user)
            return { data: { branches: (users.length === 1 ? ['down', 'down', 'down'] : second).map((d, i) => ({ branch: i + 1, effects: d ? [{ ...e('T_sat', d), starts: 'now', lasts: 'quarters' }] : [] })) } }
        } })
        return { users, r: await mapBranches(FIBER, [{ code: 'T_sat', name: 'Satellite' }]) }
    }
    const fixed = await run(['down', null, 'up'])
    assert.equal(fixed.users.length, 2)
    assert.equal(fixed.users[1].match(/ASKED AGAIN — every answer of this question moved T_sat down/g).length, 3)
    assert.deepEqual(['more', 'same', 'less'].map(k => fixed.r.effects.get(`f|${k}`).map(x => x.direction)), [['down'], [], ['up']])
    assert.equal(fixed.r.one_way, 0)
    const kept = await run(['down', 'down', 'down'])
    assert.deepEqual([kept.users.length, kept.r.effects.get('f|less').length, kept.r.one_way], [2, 1, 1])
})
