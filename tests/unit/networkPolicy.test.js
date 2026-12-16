// The network's settings (services/network/policy.js) and the company gate in the week (week.js). No network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { policy, companyOpen, gatedCall } from '../../services/network/policy.js'
import { runWeek, _setIO as _setWeek } from '../../services/network/week.js'

const KEYS = ['NETWORK_CALL_AT', 'NETWORK_CALL_LEAD', 'NETWORK_CALL_RULE', 'NETWORK_COMPANY_GATE', 'NETWORK_COMPANY_GATE_WINDOWS', 'PROTEUS_SETUP_VERDICTS', 'NETWORK_NEAR_MONTHS', 'NETWORK_FAR_END_MONTHS', 'NETWORK_STARTS_MONTHS', 'NETWORK_STARTS_NEXT_YEAR', 'NETWORK_LASTS_WEEKS', 'NETWORK_LASTS_QUARTERS']
const withEnv = (vars, fn) => {
    const old = Object.fromEntries(KEYS.map(k => [k, process.env[k]]))
    for (const k of KEYS) delete process.env[k]
    Object.assign(process.env, vars)
    try { return fn() } finally { for (const k of KEYS) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k] } }
}

test('policy: the defaults for dev (Roy, 2026-12-12), each changed from .env', () => {
    const TIMING = { starts: { now: 0, months: 3, next_year: 12 }, lasts: { weeks: 1, quarters: 3, years: Infinity } }
    withEnv({}, () => assert.deepEqual(policy(), { call: { at: 0.6, lead: 0.4, rule: 'or' }, companies: { gate: ['up'], windows: ['near', 'far'] },
        windows: { near: 6, end: 24 }, timing: TIMING, own: { sector: 8 }, warn: { at: 0.5, rise: 0.15, from: 0.35 }, economyNormal: true, market: { annual: 0.07, in_return: false }, setups: { verdicts: ['buy'] } }))
    withEnv({ NETWORK_CALL_AT: '0.7', NETWORK_CALL_LEAD: '0.3', NETWORK_CALL_RULE: 'AND', NETWORK_COMPANY_GATE: 'up,down', NETWORK_COMPANY_GATE_WINDOWS: 'near', PROTEUS_SETUP_VERDICTS: 'buy,sell',
        NETWORK_NEAR_MONTHS: '4', NETWORK_FAR_END_MONTHS: '18', NETWORK_STARTS_MONTHS: '2', NETWORK_STARTS_NEXT_YEAR: '9', NETWORK_LASTS_WEEKS: '2', NETWORK_LASTS_QUARTERS: '4', NETWORK_MARKET_RETURN: '0.05', NETWORK_RETURN_MARKET: 'true' },
        () => assert.deepEqual(policy(), { call: { at: 0.7, lead: 0.3, rule: 'and' }, companies: { gate: ['up', 'down'], windows: ['near'] },
            windows: { near: 4, end: 18 }, timing: { starts: { now: 0, months: 2, next_year: 9 }, lasts: { weeks: 2, quarters: 4, years: Infinity } }, own: { sector: 8 }, warn: { at: 0.5, rise: 0.15, from: 0.35 }, economyNormal: true, market: { annual: 0.05, in_return: true }, setups: { verdicts: ['buy', 'sell'] } }))
    withEnv({ NETWORK_COMPANY_GATE: 'all', NETWORK_CALL_AT: 'x' }, () => {
        assert.equal(policy().companies.gate, null, 'all: every company runs')
        assert.equal(policy().call.at, 0.6, 'a value that is not a number keeps the default')
    })
})

test('companyOpen: under an industry or a theme with a call on a gated side, in a gated window (near / far)', () => {
    const w = (side) => ({ from: '2027-01-01', call: side ? { side, size: 'small' } : null })
    const scored = new Map([['ind', { near: w(null), far: w('up') }], ['theme', { near: w('down'), far: null }]])
    const co = (parents) => ({ code: 'C_X', parents })
    assert.equal(companyOpen(co(['ind']), scored, { gate: ['up'], windows: ['near', 'far'] }), true)
    assert.equal(companyOpen(co(['ind']), scored, { gate: ['up'], windows: ['near'] }), false, 'its up call is far')
    assert.equal(companyOpen(co(['theme']), scored, { gate: ['up'], windows: ['near', 'far'] }), false, 'a down call does not open it')
    assert.equal(companyOpen(co(['theme']), scored, { gate: ['up', 'down'], windows: ['near', 'far'] }), true)
    assert.equal(companyOpen(co(['ind', 'theme']), scored, { gate: ['up'], windows: ['near', 'far'] }), true, 'one parent is enough')
    assert.equal(companyOpen(co(['none']), scored, { gate: ['up'] }), false, 'a parent not scored')
    assert.equal(companyOpen(co([]), scored, { gate: null }), true, 'no gate')
    assert.deepEqual(gatedCall(scored.get('ind'), { gate: ['up'] }), { window: 'far', side: 'up', size: 'small', from: '2027-01-01' })
})

test('runWeek: the layers above are scored before the companies, and a company under no up call is not run', async () => {
    const E = (code, kind, layer, parents = []) => ({ code, kind, layer, name: code, parents, under: [], sources: {}, facts: {}, active_until: null })
    const ents = [E('S_45', 'sector', 1), E('453010', 'industry', 2, ['S_45']), E('451020', 'industry', 2, ['S_45']),
        E('C_A', 'company', 3, ['453010']), E('C_B', 'company', 3, ['451020'])]
    ents[0].under = ['453010', '451020']; ents[1].under = ['C_A']; ents[2].under = ['C_B']
    const order = [], step = (name) => async (week, { codes }) => { order.push(`${name}:${codes.join(',')}`); return { cost_usd: 0 } }
    const states = [{ entity: '453010', week: 'W', scored: { near: { call: { side: 'up', size: 'small' } }, far: null } }, { entity: '451020', week: 'W', scored: { near: { call: null }, far: null } }]
    _setWeek({ runRow: async () => null, find: async () => { order.push('find'); return { areas: {}, cost_usd: 0.25 } }, refresh: async () => { order.push('refresh'); return { created: 0 } }, picks: async () => new Set(), read: async (r) => (r === 'entity' ? ents : r === 'state' ? states : []),
        readWeek: async (es) => { order.push(`read:${es.map(e => e.code).join(',')}`); return { read: new Map(), cost_usd: 0 } },
        answerWeek: step('answered'), stateWeek: step('state'), askWeek: step('ask'), oddsWeek: step('odds'), influenceWeek: step('influences'),
        scoreWeek: async () => { order.push('score'); return {} }, controlWeek: async () => { order.push('control'); return { cost_usd: 0 } }, gradeDue: async () => { order.push('grade'); return {} },
        storyWeek: async () => { order.push('stories'); return { written: 3, cost_usd: 0.5 } }, memory: async () => ({ cost_usd: 0.1 }), ripple: async () => { order.push('ripple'); return { cost_usd: 0 } } })
    const r = await withEnv({}, () => runWeek('W'))
    assert.ok(order.lastIndexOf('score') < order.indexOf('stories') && order.indexOf('stories') < order.indexOf('control'), 'the stories once the week is scored')
    assert.equal(r.stories.written, 3)
    assert.deepEqual(r.closed, ['C_B'])
    assert.ok(order.includes('read:C_A') && !order.some(x => x.includes('C_B')), 'only the company under an up call is read')
    assert.ok(order.indexOf('score') < order.indexOf('read:C_A'), 'scored before the companies are read')
    assert.deepEqual(order.slice(0, 2), ['find', 'refresh'], 'a whole run runs the finder, then brings the entities up to date')
    assert.equal(r.cost_usd, 0.85, 'the finder\'s and the stories\' cost are the run\'s')
    assert.deepEqual(r.refreshed, { created: 0 })
    // A run of some codes (a pick, a theme) never refreshes; a failed refresh is logged and the run goes on.
    order.length = 0
    await withEnv({}, () => runWeek('W', { codes: ['453010'] }))
    assert.ok(!order.includes('refresh') && !order.includes('find'))
    _setWeek({ refresh: async () => { throw new Error('db') }, find: async () => { throw new Error('search') } })
    const failed = await withEnv({}, () => runWeek('W'))
    assert.equal(failed.refreshed, null)
    assert.equal(failed.found, null, 'a failed finder is logged and the run goes on')
    _setWeek({ find: async () => ({ areas: {}, cost_usd: 0 }) })
    _setWeek({ refresh: async () => { order.push('refresh'); return { created: 0 } } })
})

test('runWeek: a company carrying an open question Prometheus wrote stays open at the gate, so the question is priced weekly', async () => {
    const E = (code, kind, layer, parents = []) => ({ code, kind, layer, name: code, parents, under: [], sources: {}, facts: {}, active_until: null })
    const ents = [E('S_45', 'sector', 1), E('451020', 'industry', 2, ['S_45']), E('C_B', 'company', 3, ['451020'])]
    ents[0].under = ['451020']; ents[1].under = ['C_B']
    const order = [], step = (name) => async (week, { codes }) => { order.push(`${name}:${codes.join(',')}`); return { cost_usd: 0 } }
    const rows = { entity: ents, state: [{ entity: '451020', week: 'W', scored: { near: { call: null }, far: null } }], question: [{ id: 'q', entity: 'C_B', status: 'open', by_writer: 'prometheus' }] }
    _setWeek({ picks: async () => new Set(), read: async (r) => rows[r] ?? [],
        readWeek: async (es) => { order.push(`read:${es.map(e => e.code).join(',')}`); return { read: new Map(), cost_usd: 0 } },
        answerWeek: step('answered'), stateWeek: step('state'), askWeek: step('ask'), oddsWeek: step('odds'), influenceWeek: step('influences'),
        scoreWeek: async () => ({}), controlWeek: async () => ({ cost_usd: 0 }), gradeDue: async () => ({}) })
    const r = await withEnv({}, () => runWeek('W'))
    assert.deepEqual(r.closed, [])
    assert.ok(order.includes('read:C_B'))
})

test('runWeek: a company a user picked stays open at the gate (flow B)', async () => {
    const E = (code, kind, layer, parents = []) => ({ code, kind, layer, name: code, parents, under: [], sources: {}, facts: {}, active_until: null })
    const ents = [E('S_45', 'sector', 1), E('451020', 'industry', 2, ['S_45']), E('C_B', 'company', 3, ['451020'])]
    ents[0].under = ['451020']; ents[1].under = ['C_B']
    const order = [], step = () => async () => ({ cost_usd: 0 })
    _setWeek({ picks: async () => new Set(['C_B']), read: async (r) => ({ entity: ents, state: [{ entity: '451020', week: 'W', scored: { near: { call: null }, far: null } }] })[r] ?? [],
        readWeek: async (es) => { order.push(es.map(e => e.code).join(',')); return { read: new Map(), cost_usd: 0 } },
        answerWeek: step(), stateWeek: step(), askWeek: step(), oddsWeek: step(), influenceWeek: step(),
        scoreWeek: async () => ({}), controlWeek: async () => ({ cost_usd: 0 }), gradeDue: async () => ({}) })
    const r = await withEnv({}, () => runWeek('W', { codes: ['C_B'] }))
    assert.deepEqual(r.closed, [])
    assert.deepEqual(order, ['C_B'])
})

test('layersOn: HOUSE_LAYERS decides; unset, the old network\'s two switches both on (so nothing changes until it is written)', async () => {
    const { layersOn } = await import('../../services/network/policy.js')
    assert.equal(layersOn({ HOUSE_LAYERS: 'true' }), true)
    assert.equal(layersOn({ HOUSE_LAYERS: 'false', SITUATION_NETWORK: 'true', SITUATION_COMPANY: 'true' }), false, 'written, it overrides the old switches')
    assert.equal(layersOn({ SITUATION_NETWORK: 'true', SITUATION_COMPANY: 'true' }), true)
    assert.equal(layersOn({ SITUATION_NETWORK: 'true' }), false)
    assert.equal(layersOn({}), false)
})

test('runWeek of SOME entities (code review 2026-12-13): refused while the week runs and on a closed frozen week; never writes the final score, control or grades', async () => {
    const { refusePart, WEEK_RUNNING, WEEK_CLOSED } = await import('../../services/network/week.js')
    const { BOOT } = await import('../../services/network/schedule.js')
    const now = new Date('2026-12-26T02:00:00Z')
    _setWeek({ runRow: async () => ({ week: '2026-12-25', started_at: '2026-12-25T22:30:00Z', tries: 1, error: null, boot: BOOT }) })
    await assert.rejects(refusePart('2026-12-25', now), (e) => e.code === WEEK_RUNNING)
    _setWeek({ runRow: async () => ({ week: '2026-12-25', started_at: '2026-12-25T22:30:00Z', tries: 1, error: null, boot: 'another process' }) })
    await refusePart('2026-12-25', now)   // a run another process started and never finished was cut off: not running
    _setWeek({ runRow: async () => ({ week: '2026-12-25', finished_at: '2026-12-26T01:00:00Z' }) })
    await assert.rejects(refusePart('2026-12-25', now), (e) => e.code === WEEK_CLOSED)
    _setWeek({ runRow: async () => ({ week: '2026-12-11', finished_at: '2026-12-12T01:00:00Z' }) })
    await refusePart('2026-12-11', now)   // a week before the freeze stays open for tests
    const calls = []
    _setWeek({ runRow: async () => null, picks: async () => new Set(), read: async () => [], scoreWeek: async (w, o) => { calls.push(['score', o.final]); return {} },
        controlWeek: async () => { calls.push(['control']); return {} }, gradeDue: async () => { calls.push(['grade']); return {} } })
    await runWeek('W', { codes: ['C_A'] })
    assert.deepEqual(calls, [['score', false]])
})
