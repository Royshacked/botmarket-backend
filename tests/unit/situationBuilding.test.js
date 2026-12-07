import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalize, shown, seriesText, seriesDirection, checkFinding, buildingFlags, registerReader, readers, _clearReaders, _setDeps, registerDefaults,
    networkSeries, companySeries, tradeSeries, setupSeries, ratingScore, MIN_READINGS, BATCH } from '../../services/situation/building.js'
import { scoreHistoryRows } from '../../services/situation/companyParts.js'

// WHAT IS BUILDING (docs/design/building.md, Roy 2026-12-07): one judged read across every contract, both directions,
// ready for future contracts — code gives the series, a model judges, code checks every number it cites.

const CH = { 'chance to win, 6m': { unit: 'chance', sense: 1 }, 'chance to lose, 6m': { unit: 'chance', sense: -1 } }
const climb = (over = {}) => normalize({ kind: 'industry', id: '45301020', name: 'Semis', labels: CH,
    readings: [['2026-11-16', 0.2, 0.3], ['2026-11-23', 0.3, 0.25], ['2026-11-30', 0.27, 0.25], ['2026-12-07', 0.5, 0.2]].map(([on, w, l]) => ({ on, values: { 'chance to win, 6m': w, 'chance to lose, 6m': l } })),
    why: [{ on: '2026-12-07', text: '"AI capex?" → higher (helps)' }], ...over })

test('the shape: readings sorted and cut to the last five, only declared labels, a number a number', () => {
    const s = normalize({ kind: 'x', id: 'A', labels: { a: { unit: 'chance', sense: 1 }, t: { unit: 'text' }, bad: { unit: 'kg' } },
        readings: [...Array(7)].map((_, i) => ({ on: `2026-01-0${7 - i}`, values: { a: 0.1 * i, t: 'buy', bad: 1, extra: 2 } })).concat([{ on: null, values: {} }]) })
    assert.deepEqual(s.readings.map(r => r.on), ['2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07'])
    assert.deepEqual(Object.keys(s.readings[0].values), ['a', 't'])
    assert.deepEqual(s.labels.t, { unit: 'text', sense: 0 })
    assert.equal(normalize({ kind: 'x' }), null)
    assert.deepEqual([shown(0.304, 'chance'), shown(41.2, '$'), shown(1.234, 'R'), shown('buy', 'text')], ['30%', '$41.20', '1.23', 'buy'])
    assert.match(seriesText(climb(), 1), /^1\. \[industry\] Semis \(45301020\) — chance to win, 6m \(higher is up\); chance to lose, 6m \(lower is up\)\n {3}2026-11-16: chance to win, 6m 20%; chance to lose, 6m 30%[\s\S]*why 2026-12-07: "AI capex\?" → higher \(helps\)/)
})

test('the check: the direction must be the series\' own (its sense), every cite a stored reading as shown — both ways', () => {
    const s = climb()
    assert.equal(seriesDirection(s, 'chance to win, 6m'), 'up')
    assert.equal(seriesDirection(s, 'chance to lose, 6m'), 'up', 'a chance to lose falling is up for it')
    const good = { n: 1, direction: 'up', label: 'chance to win, 6m', what: 'climbing', why: 'AI capex', real: 'real', confirm: 'c', breaks: 'b', cites: [{ on: '2026-11-16', label: 'chance to win, 6m', value: '20%' }, { on: '2026-12-07', label: 'chance to win, 6m', value: '50%' }] }
    const ok = checkFinding(good, s)
    assert.equal(ok.ok, true)
    assert.deepEqual([ok.flag.kind, ok.flag.target, ok.flag.code, ok.flag.direction, ok.flag.from, ok.flag.to, ok.flag.since], ['building', 'industry', '45301020', 'up', 0.2, 0.5, '2026-11-16'])
    assert.equal(ok.flag.line, 'climbing — AI capex')
    assert.match(checkFinding({ ...good, direction: 'down' }, s).why, /said down, its chance to win, 6m went up/)
    assert.match(checkFinding({ ...good, cites: [{ on: '2026-12-07', label: 'chance to win, 6m', value: '60%' }] }, s).why, /was 50%, cited 60%/)
    assert.match(checkFinding({ ...good, cites: [{ on: '2026-12-01', label: 'chance to win, 6m', value: '50%' }] }, s).why, /no reading/)
    assert.match(checkFinding({ ...good, cites: [] }, s).why, /no reading cited/)
    assert.match(checkFinding({ ...good, label: 'made up' }, s).why, /no number with a side/)
    assert.match(checkFinding(good, undefined).why, /no such series/)
    // Down, on a trade: the rating score falling, the text cited as shown.
    const t = tradeSeries([{ symbol: 'X', made_at: '2026-11-01', horizons: [{ ends_on: '2027-06-30', verdict: 'buy', pt: 50 }] }, { symbol: 'X', made_at: '2026-11-15', horizons: [{ ends_on: '2027-06-30', verdict: 'hold', pt: 46 }] }, { symbol: 'X', made_at: '2026-12-01', horizons: [{ ends_on: '2027-06-30', verdict: 'sell', pt: 40 }] }]).map(normalize)[0]
    const down = checkFinding({ n: 1, direction: 'down', label: 'price target, to 2027-06-30', what: 'w', why: 'y', real: 'real', confirm: '', breaks: '', cites: [{ on: '2026-11-01', label: 'rating, to 2027-06-30', value: 'Buy' }, { on: '2026-12-01', label: 'price target, to 2027-06-30', value: '$40.00' }] }, t)
    assert.equal(down.ok, true, down.why)
})

test('the series of the five contracts: the network\'s targets, companies, trades and setups — one shape', () => {
    const row = (level, code, w, l) => ({ level, code, name: code, p_win: w, p_lose: l, far: { p_win: 0.1, p_lose: 0.1, paths: [] }, paths: [{ question: 'Q?', label: 'yes', weight: 0.2 }] })
    const net = networkSeries([{ as_of: '2026-11-30', rows: [row('sector', '45', 0.2, 0.1), row('sub_industry', '45301020', 0.3, 0.1), row('weird', 'Z', 0, 0)] }, { as_of: '2026-12-07', rows: [row('sector', '45', 0.3, 0.1)] }])
    assert.deepEqual(net.map(s => [s.kind, s.id, s.readings.length]), [['sector', '45', 2], ['industry', '45301020', 1]])
    assert.match(net[1].name, /sub industry/)
    assert.match(net[0].why[0].text, /"Q\?" → yes \(helps\)/)
    const hist = [...scoreHistoryRows('ind:45301020', '2026-11-30', [{ code: 'C_NVDA', name: 'Nvidia', p_win: 0.4, p_lose: 0.1, paths: [], far: null }]), ...scoreHistoryRows('ind:45301020', '2026-12-07', [{ code: 'C_NVDA', name: 'Nvidia', p_win: 0.5, p_lose: 0.1 }])]
    assert.equal(hist[0]._id, 'ind:45301020|C_NVDA|2026-11-30')
    const co = companySeries(hist)
    assert.deepEqual(co.map(s => [s.kind, s.id, s.readings.map(r => r.values['chance to win, 6m'])]), [['company', 'NVDA in ind:45301020', [0.4, 0.5]]])
    assert.deepEqual([ratingScore('Strong Buy'), ratingScore('buy'), ratingScore('hold'), ratingScore('sell'), ratingScore('strong sell'), ratingScore(null)], [2, 1, 0, -1, -2, 0])
    const su = setupSeries([{ symbol: 'LEN', made_at: '2026-12-01', trigger: { detail: 'revised' }, horizons: [{ key: 'h1', ends_on: '2027-01-31', side: 'short', verdict: 'sell', why: 'w', scenarios: [{ id: 'A', entry: { price: 77 }, odds: { fill: 0.4, target_first: 0.45, stop_first: 0.3 }, ev: 0.2 }] }] }])
    assert.deepEqual([su[0].kind, su[0].id, su[0].readings[0].values['target-first chance'], su[0].labels['stop-first chance'].sense], ['setup', 'LEN to 2027-01-31', 0.45, -1])
})

test('a horizon is known by its end date: a revision that renumbers them compares each with itself, never with another', () => {
    const s = tradeSeries([
        { symbol: 'AA', made_at: '2026-12-05', horizons: [{ key: 'h1', ends_on: '2027-03-31', verdict: 'hold', pt: 40 }, { key: 'h2', ends_on: '2027-09-30', verdict: 'hold', pt: 42 }] },
        { symbol: 'AA', made_at: '2026-12-07', horizons: [{ key: 'h1', ends_on: '2027-01-21', verdict: 'sell', pt: 30 }, { key: 'h2', ends_on: '2027-06-30', verdict: 'hold', pt: 38 }, { key: 'h3', ends_on: '2027-09-30', verdict: 'buy', pt: 50 }] },
    ]).map(normalize)[0]
    assert.equal(seriesDirection(s, 'price target, to 2027-09-30'), 'up', 'the Sep-30 horizon, h2 then h3: $42 → $50')
    assert.equal(seriesDirection(s, 'price target, to 2027-01-21'), null, 'a new horizon has one reading: nothing to build on')
    assert.equal(s.readings[0].values['price target, to 2027-01-21'], undefined)
})

test('the read: every reader through one judgement and one check; a short series not judged; a failing reader a gap; batched by kind', async () => {
    _clearReaders()
    const calls = []
    registerReader({ kind: 'network', label: 'targets', read: async () => [climb(), { ...climb(), id: 'short', readings: climb().readings.slice(0, MIN_READINGS - 1) }] })
    registerReader({ kind: 'broken', label: 'broken one', read: async () => { throw new Error('down') } })
    // A FUTURE contract: one reader, the shared shape — nothing else changes.
    registerReader({ kind: 'commodity', label: 'commodities', read: async () => [{ kind: 'commodity', id: 'CL', name: 'Crude oil', labels: { 'chance of a rise, 6m': { unit: 'chance', sense: 1 } },
        readings: ['2026-11-23', '2026-11-30', '2026-12-07'].map((on, i) => ({ on, values: { 'chance of a rise, 6m': 0.6 - 0.1 * i } })), why: [] }] })
    _setDeps({ payer: async () => null, system: () => 'S', record: async () => {},
        call: async (a) => {
            calls.push(a.user)
            if (/commodity series/.test(a.user)) return { data: { building: [{ n: 1, direction: 'down', label: 'chance of a rise, 6m', what: 'fading', why: 'supply', real: 'unclear', confirm: '', breaks: '', cites: [{ on: '2026-12-07', label: 'chance of a rise, 6m', value: '40%' }] }] } }
            return { data: { building: [
                { n: 1, direction: 'up', label: 'chance to win, 6m', what: 'climbing', why: 'AI', real: 'real', confirm: '', breaks: '', cites: [{ on: '2026-12-07', label: 'chance to win, 6m', value: '50%' }] },
                { n: 1, direction: 'up', label: 'chance to win, 6m', what: 'invented', why: 'x', real: 'real', confirm: '', breaks: '', cites: [{ on: '2026-12-07', label: 'chance to win, 6m', value: '90%' }] },
            ] } }
        } })
    const r = await buildingFlags({ asOf: '2026-12-07' })
    assert.equal(r.judged, 2, 'the short series is not judged')
    assert.equal(calls.length, 2, 'one call a kind')
    assert.deepEqual(r.flags.map(f => [f.target, f.code, f.direction]), [['industry', '45301020', 'up'], ['commodity', 'CL', 'down']])
    assert.equal(r.dropped.length, 1)
    assert.deepEqual(r.gaps, ['the broken one could not be read for what is building (down)'])
    assert.deepEqual(readers().map(x => x.kind), ['network', 'broken', 'commodity'])
    // A kind with more than BATCH series: split into calls of BATCH.
    _clearReaders(); calls.length = 0
    registerReader({ kind: 'many', read: async () => [...Array(BATCH + 3)].map((_, i) => ({ ...climb(), kind: 'many', id: `m${i}` })) })
    _setDeps({ call: async (a) => { calls.push(a.user); return { data: { building: [] } } } })
    await buildingFlags({})
    assert.equal(calls.length, 2)
    // A failing call is a gap; the rest of the read goes on.
    _setDeps({ call: async () => { throw new Error('api') } })
    assert.match((await buildingFlags({})).gaps[0], /could not be judged \(api\)/)
    _clearReaders(); registerDefaults()
    assert.deepEqual(readers().map(x => x.kind), ['network', 'company', 'trade', 'setup'])
})

test('nothing ready (a new contract, a company in its first weeks): no call, no flags', async () => {
    _clearReaders()
    let called = false
    registerReader({ kind: 'new', read: async () => [{ kind: 'new', id: 'n', labels: CH, readings: [{ on: '2026-12-07', values: { 'chance to win, 6m': 0.3 } }] }] })
    _setDeps({ call: async () => { called = true; return { data: { building: [] } } } })
    assert.deepEqual(await buildingFlags({}), { flags: [], judged: 0, dropped: [], gaps: [], cost_usd: 0 })
    assert.equal(called, false)
    _clearReaders(); registerDefaults()
})

test('a setup that changes side or plan A starts its series again: the old plan\'s odds are never compared with the new one\'s', () => {
    const rev = (made_at, side, kind, tf) => ({ symbol: 'LEN', made_at, horizons: [{ ends_on: '2027-01-31', side, verdict: 'buy', scenarios: [{ id: 'A', label: `plan ${made_at}`, entry: { kind, price: 70 + tf * 10, how: `a ${kind} at ${70 + tf * 10}` }, odds: { fill: 0.5, target_first: tf, stop_first: 0.3 }, ev: 0.1 }] }] })
    const same = setupSeries([rev('2026-12-01', 'long', 'limit', 0.3), rev('2026-12-02', 'long', 'limit', 0.4), rev('2026-12-03', 'long', 'limit', 0.5)])
    assert.equal(same[0].readings.length, 3, 'reworded and repriced each time, the same kind of plan: one series')
    assert.equal(same[0].plan, undefined, 'the plan key stays inside the reader')
    const plan = setupSeries([rev('2026-12-01', 'long', 'limit', 0.3), rev('2026-12-02', 'long', 'limit', 0.4), rev('2026-12-03', 'long', 'break', 0.6)])
    assert.deepEqual([plan.length, plan[0].readings.length, plan[0].readings[0].values['target-first chance']], [1, 1, 0.6], 'a new plan: one reading, nothing to build on yet')
    const side = setupSeries([rev('2026-12-01', 'long', 'limit', 0.3), rev('2026-12-02', 'short', 'limit', 0.6), rev('2026-12-03', 'short', 'limit', 0.7)])
    assert.deepEqual(side[0].readings.map(r => r.values['target-first chance']), [0.6, 0.7], 'a new side: from the flip on')
})
