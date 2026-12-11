// THE REGISTRY, THE TARGETS AND THE RECORDS (docs/design/network-architecture.md step 1): every kind is told apart in one
// place, and a run read as entities, states, questions and influences comes back whole, with the same scores.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KINDS, GICS_LEVELS, kindOf, kindOfCode, isBasket, isOutput, plainName, wordOf, chainOf, companyCode, symbolOf, gicsOf, entityOfLayer } from '../../services/situation/entities.js'
import { allTargets, storedTargets } from '../../services/situation/targets.js'
import { toRecords, fromRecords, ownerOf } from '../../services/situation/records.js'
import { scoreWithCompanies } from '../../services/situation/companyNet.js'
import { effectsFromNodes } from '../../services/situation/build.js'
import { SECTOR_CODES } from '../../services/situation/sectors.js'
import { MARKET, SECTOR_ROWS } from '../../services/situation/market.js'

const asOf = '2026-12-08'

test('kinds: every code has one kind, told by the registry; a row\'s level counts only for a code no kind has', () => {
    const codes = { macro: 'macro', M_SPY: 'market', S_45: 'sector', 45: 'sector', 4530: 'industry_group', 453010: 'industry', 45301020: 'sub_industry', T_quantum: 'theme', 'C_BRK.B': 'company', C_M: 'company' }
    for (const [code, kind] of Object.entries(codes)) {
        assert.equal(kindOfCode(code), kind)
        assert.equal(Object.values(KINDS).filter(k => k.code.test(code)).length, 1, `${code} reads as one kind`)
    }
    assert.deepEqual([kindOfCode('T_'), kindOfCode('HOME'), kindOfCode(null)], [null, null, null])
    assert.equal(kindOf({ level: 'industry', code: 'HOME' }), 'industry')
    assert.equal(kindOf({ code: 'S_10' }), 'sector')
    assert.equal(kindOf({ level: 'sub_industry', code: 'T_quantum' }), 'theme')
    assert.equal(kindOf({ code: 'HOME' }), 'sub_industry')
    for (const m of MARKET) assert.equal(kindOfCode(m.code), 'market')
    for (const s of SECTOR_ROWS) assert.equal(kindOfCode(s.code), 'sector')
})

test('what the registry says of a row: a basket, an output only, its word, its plain name', () => {
    const rows = [{ level: 'market', code: 'M_SPY', name: 'S&P 500 (SPY)' }, { level: 'sector', code: 'S_10', name: 'Energy (sector)' }, { level: 'theme', code: 'T_q', name: 'Quantum (theme)' }, { level: 'industry', code: '453010', name: 'Semiconductors' }]
    assert.deepEqual(rows.map(isBasket), [false, false, false, true])
    assert.deepEqual(rows.map(isOutput), [true, false, false, false], 'only the indices send nothing')
    assert.deepEqual(rows.map(wordOf), ['market', 'sector', 'theme', 'industry'])
    assert.deepEqual(rows.map(plainName), ['S&P 500 (SPY)', 'Energy', 'Quantum', 'Semiconductors'])
    assert.equal(plainName({ code: '453010' }), '453010', 'no name: its code')
    assert.deepEqual(GICS_LEVELS, [['sub_industry', 'sub_code'], ['industry', 'industry_code'], ['industry_group', 'group_code'], ['sector', 'sector_code']], 'nearest first')
    assert.deepEqual([companyCode('brk.b'), symbolOf('C_NVDA'), symbolOf('NVDA'), gicsOf('S_45'), gicsOf('4530')], ['C_BRK.B', 'NVDA', 'NVDA', '45', '4530'])
    assert.deepEqual([entityOfLayer('macro'), entityOfLayer('45'), entityOfLayer(undefined)], ['macro', 'S_45', 'macro'])
    assert.deepEqual(chainOf('45'), ['S_45'], 'a question\'s layer reads as its sector')
})

test('allTargets: the baskets, the live themes, the sectors and the indices, each once; a run\'s stored rows give the same list', () => {
    const themes = [{ code: 'T_q', name: 'Quantum', status: 'live', description: 'd', members: [{ symbol: 'IONQ' }] }, { code: 'T_old', name: 'Old', status: 'dropped', members: [] }]
    const t = allTargets([{ code: '453010', name: 'Semiconductors', level: 'industry' }], { themes, sens: { S_45: { beta: 1.2 } } })
    assert.deepEqual(t.map(x => x.code), ['453010', 'T_q', ...SECTOR_CODES.map(c => `S_${c}`), ...MARKET.map(m => m.code)])
    assert.equal(t.find(x => x.code === 'S_45').sens.beta, 1.2)
    assert.deepEqual(allTargets(storedTargets(t), { themes }).map(x => x.code), t.map(x => x.code))
    assert.equal(allTargets(null).length, SECTOR_CODES.length + MARKET.length)
})

const fx = (code, direction, over = {}) => ({ code, direction, bucket: 'large', why: 'w', starts: 'now', lasts: 'quarters', ...over })
const node = (node_id, options, over = {}) => ({ node_id, tree: node_id, question: `Q ${node_id}?`, status: 'live', kind: 'open', impact: 'high', given: null, anchor: null, layer: 'macro', resolve_by: '2027-02-28',
    options: options.map(([key, p, effects]) => ({ key, label: key, p, signpost: 's', dormant: false, effects })), ...over })
const link = (link_id, from, to, shift) => ({ link_id, from: { node_id: from[0], option: from[1] }, to: { node_id: to[0], option: to[1] }, shift, lag: null, why: 'w', live: true })

function network() {
    const fed = node('fed', [['hike', 0.6, [fx('M_SPY', 'down'), fx('S_45', 'down', { starts: '6-12m' })]], ['hold', 0.4, []]])
    const jobs = node('jobs', [['fall', 0.5, [fx('453010', 'down')]], ['rise', 0.5, [fx('453010', 'up', { bucket: 'small' })]]], { given: { node_id: 'fed', option: 'hike' } })
    const chips = node('chips', [['yes', 0.7, [fx('453010', 'up'), fx('T_q', 'up')]], ['no', 0.3, [fx('453010', 'down')]]], { layer: '45' })
    const head = { run: { as_of: asOf }, nodes: [fed, jobs, chips], links: [link('l1', ['fed', 'hike'], ['chips', 'no'], 1.5)],
        state: { as_of: asOf, sections: { regime: [{ text: 'growth slowing' }] }, articles: [] }, sector_states: [{ sector: '45', as_of: asOf, sections: { news: [] }, articles: [] }] }
    const co = { nodes: [node('nvda', [['beat', 0.6, [fx('C_NVDA', 'up')]], ['miss', 0.4, [fx('C_NVDA', 'down')]]], { layer: '45', part: 'co:NVDA' })], links: [link('l2', ['nvda', 'beat'], ['chips', 'yes'], 1)] }
    const targets = allTargets([{ code: '453010', name: 'Semiconductors', level: 'industry', sens: null, reactions: [] }, { code: '4530', name: 'Semis group', level: 'industry_group', sens: null, reactions: [] }],
        { themes: [{ code: 'T_q', name: 'Quantum', status: 'live', description: 'd', members: [{ symbol: 'IONQ' }] }] })
    return { head, co, targets }
}

test('toRecords: whose question it is, who is above whom, and what each influence began with', () => {
    const { head, co, targets } = network()
    const r = toRecords({ head, co, targets, chains: new Map([['C_NVDA', ['453010', '4530', 'S_45']]]) })
    assert.deepEqual(r.questions.map(q => [q.node_id, q.entity, q.side]), [['fed', 'macro', 'main'], ['jobs', 'macro', 'main'], ['chips', 'S_45', 'main'], ['nvda', 'C_NVDA', 'company']])
    assert.ok(r.questions.every(q => q.today === null && q.as_today === null && q.options.every(o => !('effects' in o))))
    const e = new Map(r.entities.map(x => [x.code, x]))
    assert.equal(e.size, r.entities.length, 'each entity once')
    assert.deepEqual(['macro', 'S_45', '4530', '453010', 'T_q', 'C_NVDA', 'M_SPY'].map(c => [e.get(c).layer, e.get(c).parent]), [[1, null], [1, 'macro'], [2, 'S_45'], [2, '4530'], [2, 'macro'], [3, '453010'], [null, null]])
    assert.equal(e.get('M_SPY').sends, false)
    assert.deepEqual(r.states.map(s => s.entity), ['macro', 'S_45'])
    assert.equal(r.influences.length, 11, 'nine effects and two links')
    assert.equal(r.influences.find(i => i.from.node_id === 'jobs').event, 'fed', 'a follow-up\'s influence began with the first question')
    assert.equal(r.influences.filter(i => i.to.node_id).length, 2, 'the links')
})

test('fromRecords: nothing lost and the same scores, through JSON, as they would be stored', () => {
    const { head, co, targets } = network()
    const before = structuredClone({ head, co, targets })
    const back = fromRecords(JSON.parse(JSON.stringify(toRecords({ head, co, targets }))))
    assert.deepEqual({ head, co, targets }, before, 'the run itself is untouched')
    assert.deepEqual(back.nodes, head.nodes)
    assert.deepEqual(back.links, head.links)
    assert.deepEqual(back.co, co)
    assert.deepEqual(back.targets, JSON.parse(JSON.stringify(targets)))
    const score = (n, l, c, t) => scoreWithCompanies(n, l, c, effectsFromNodes(n), t, { asOf, samples: 1000 })
    const want = score(head.nodes, head.links, co, targets)
    assert.ok(want.some(r => r.p_win > 0), 'the network moves something')
    assert.deepEqual(score(back.nodes, back.links, back.co, back.targets), want)
})

test('ownerOf: a company part\'s question belongs to what the part is about', () => {
    assert.deepEqual(['ind:sub_industry:40204010', 'theme:T_glp_1_pills', 'co:CRWD', 'pro:BRK.B'].map(part => ownerOf({ part, layer: '40' })), ['40204010', 'T_glp_1_pills', 'C_CRWD', 'C_BRK.B'])
    assert.equal(ownerOf({ layer: '60' }), 'S_60')
    assert.equal(ownerOf({}), 'macro')
})
