import { test } from 'node:test'
import assert from 'node:assert/strict'

import { sectorOf, isLayer, layerOf, layerName, SECTORS, SECTOR_CAP, SECTORS_TOTAL_CAP } from '../../services/situation/sectors.js'
import { checkNode, checkSectorState, checkForecast, checkIndustry, checkDropped } from '../../services/situation/model.js'
import { checkBundle } from '../../services/situation/store.js'
import { holdCaps, capOut, capDrop, reachFactor, rankOf, CORE_TREES, CORE_PLACES, PER_TREE, promote, anchorLinks, withMacroScores, buildSectorLayer, _setIO as setLayersIO } from '../../services/situation/layers.js'
import { settle, mapByLayer, buildSectors, buildFull, carryAnswered, _setIO as setBuildIO } from '../../services/situation/build.js'
import { macroBackdrop, sectorPriceItems, sectorSchema, sectorPrompt, buildSectorState, rewriteSectorState, _setIO as setSectorIO } from '../../services/situation/sectorState.js'
import { fetchSectorNews, _setIO as setNewsIO, isNoise, mergeArticles } from '../../services/situation/news.js'
import { runUpdate, applyAnswer, numbered, _setIO as setUpdateIO } from '../../services/situation/update.js'
import { dueKind, eventLayers, triageSchema, tick, _setIO as setWatchIO, WATCH } from '../../services/situation/watch.js'
import { COLLECTIONS } from '../../services/situation/store.js'
import { anchorFor } from '../../services/situation/propagate.js'
import { cardLines } from '../../services/situation/review.js'
import { formatSummary } from '../../services/tools/situation.tools.js'

// The missing-outcomes review never reaches the model from a test.
setUpdateIO({ outcomes: async () => ({ ok: true, data: { changes: [] }, list: [], cost_usd: 0 }), check: async (items) => ({ ok: true, checks: items.map(() => ({ fits: true, unforeseen: null })), cost_usd: 0 }) })

const node = (node_id, opts, over = {}) => ({
    node_id, tree: 't', question: `Q ${node_id}?`, status: 'live', kind: 'open', impact: 'high', given: null, anchor: null, review: null, woken: [],
    resolve_by: '2025-03-31', options: Object.entries(opts).map(([key, p]) => ({ key, label: key, p, signpost: `sign ${key}`, dormant: false, effects: [] })), ...over,
})
const sections = () => ({ backdrop: [], prices: [], news: [], policy: [], calendar: [] })
const sstate = (sector, as_of = '2025-01-07') => ({ sector, as_of, sections: sections(), articles: [] })
const macroState = (as_of = '2025-01-07') => ({ as_of, sections: { regime: [{ text: 'Growth slowing', value: null, as_of, source: 'reading', tag: 'reading' }], policy: [], money: [], stories: [{ text: 'AI unwind', value: null, as_of, source: 'x', tag: 'fact' }], prices: [], calendar: [] }, articles: [] })

// ── sectors and records ──

test('sectors: eleven GICS sectors, each with two terms; codes map to sectors', () => {
    assert.equal(SECTORS.length, 11)
    assert.ok(SECTORS.every(s => s.terms.length === 2))
    assert.equal(sectorOf('35201010'), '35')
    assert.equal(sectorOf('99'), null)
    assert.ok(isLayer('macro') && isLayer('45') && !isLayer('46'))
    assert.equal(layerOf({}), 'macro')
    assert.equal(layerName('35'), 'Health Care')
})

test('records: a node keeps its layer (macro by default, a bad one refused); forecasts, dropped items and industries keep theirs', () => {
    const base = { tree: 't', question: 'Q?', options: [{ key: 'a', label: 'a', p: 0.5 }, { key: 'b', label: 'b', p: 0.5 }] }
    assert.equal(checkNode(base).value.layer, 'macro')
    assert.equal(checkNode({ ...base, layer: '35' }).value.layer, '35')
    assert.match(checkNode({ ...base, layer: 'pharma' }).reason, /layer/)
    assert.equal(checkForecast({ node_id: 'n', option: 'a', p: 0.5, set_by: 'llm', layer: '35' }).value.layer, '35')
    assert.equal(checkDropped({ considered: 1, open: 0, settled: 0, dropped: [{ question: 'Q', reason: 'cap', layer: '35' }] }).value.dropped[0].layer, '35')
    assert.deepEqual(checkIndustry({ code: 'G', name: 'Gold', p_win: 0.5, p_lose: 0.2, macro: { p_win: 0.4, p_lose: 0.1 } }).value.macro, { p_win: 0.4, p_lose: 0.1 })
})

test('checkSectorState: a sector code, every section, nothing after its date; the bundle takes one per sector', () => {
    assert.equal(checkSectorState(sstate('35')).ok, true)
    assert.match(checkSectorState(sstate('macro')).reason, /sector code/)
    assert.match(checkSectorState({ ...sstate('35'), sections: { backdrop: [] } }).reason, /section prices is missing/)
    const late = { ...sstate('35'), sections: { ...sections(), news: [{ text: 'x', as_of: '2025-02-01', source: 's', tag: 'fact' }] } }
    assert.match(checkSectorState(late).reason, /after the state's as_of/)
    const run = { kind: 'sectors', as_of: '2025-01-07' }
    assert.equal(checkBundle({ run, sector_states: [sstate('35'), sstate('45')] }).ok, true)
    assert.match(checkBundle({ run, sector_states: [sstate('35'), sstate('35')] }).reason, /two for sector 35/)
})

// ── the layer rules ──

test('holdCaps: per layer — macro 30, each sector 3, every sector together 30; settled nodes never count', () => {
    const macro = Array.from({ length: 32 }, (_, i) => node(`m${i}`, { a: 0.5 + i * 0.01, b: 0.5 - i * 0.01 }, { tree: `t${i}` }))
    const health = Array.from({ length: 5 }, (_, i) => node(`h${i}`, { a: 0.5 + i * 0.05, b: 0.5 - i * 0.05 }, { layer: '35' }))
    const settledOne = node('s', { a: 0.9, b: 0.1 }, { kind: 'settled', layer: '35' })
    const out = [...holdCaps([...macro, ...health, settledOne]).keys()]
    assert.deepEqual(out.filter(id => id.startsWith('m')).sort(), ['m30', 'm31'], 'the two least uncertain macro nodes')
    assert.deepEqual(out.filter(id => id.startsWith('h')).sort(), ['h3', 'h4'])
    assert.ok(!out.includes('s'))
    // Eleven sectors of three: 33 > 30, so the three lowest across sectors go too.
    const many = SECTORS.flatMap((s, k) => [0, 1, 2].map(i => node(`${s.code}_${i}`, { a: 0.5 + (k * 3 + i) * 0.004, b: 0.5 - (k * 3 + i) * 0.004 }, { layer: s.code })))
    assert.equal(holdCaps(many).size, SECTORS.length * SECTOR_CAP - SECTORS_TOTAL_CAP)
})

test('capOut takes the children of a node moved out with it', () => {
    const ns = [node('p', { a: 0.99, b: 0.01 }, { layer: '35' }), node('c', { x: 0.5, y: 0.5 }, { layer: '35', given: { node_id: 'p', option: 'a' }, kind: 'settled' }),
        ...[1, 2, 3].map(i => node(`k${i}`, { a: 0.5, b: 0.5 }, { layer: '35' }))]
    assert.deepEqual([...capOut(ns).keys()].sort(), ['c', 'p'])
    assert.equal(capOut(ns).get('c'), 'cap')
})

const reaching = (id, k, over = {}) => { const n = node(id, { a: 0.5, b: 0.5 }, over); n.options[0].effects = Array.from({ length: k }, (_, i) => ({ code: `c${i}`, direction: 'up', bucket: 'small' })); return n }

test('reach: 0.5 at none or one industry, 1.5 at ten or more, even between; a failed mapping ranks at 1', () => {
    assert.equal(reachFactor(reaching('x', 0)), 0.5)
    assert.equal(reachFactor(reaching('x', 1)), 0.5)
    assert.ok(Math.abs(reachFactor(reaching('x', 4)) - (0.5 + 3 / 9)) < 1e-9)
    assert.equal(reachFactor(reaching('x', 10)), 1.5)
    assert.equal(reachFactor(reaching('x', 40)), 1.5)
    assert.equal(rankOf(reaching('x', 15)), 3 * rankOf(reaching('y', 1)))
    assert.equal(rankOf(reaching('x', 0), new Set(['x'])), 3)
})

test('holdCaps: a likely core question keeps its place over wider coin-flips; only CORE_PLACES per story are kept for it', () => {
    const others = Array.from({ length: 6 }, (_, i) => reaching(`o${i}`, 15, { tree: `t${i}` }))
    const fed = [0.6, 0.7, 0.75].map((p, i) => node(`fed${i}`, { a: p, b: 1 - p }, { tree: CORE_TREES[0] }))
    const out = holdCaps([...others, ...fed], { macro: 5 })
    assert.equal(out.size, 4)
    assert.ok(!out.has('fed0') && !out.has('fed1') && out.get('fed2') === 'cap')
    assert.equal(CORE_PLACES, 2)
    // A core story with nothing gives its places back.
    assert.equal(holdCaps(others, { macro: 5 }).size, 1)
})

test('holdCaps: one story holds at most PER_TREE macro questions; "other" is no story; sectors are not limited by story', () => {
    const ai = Array.from({ length: PER_TREE + 2 }, (_, i) => node(`ai${i}`, { a: 0.5 + i * 0.01, b: 0.5 - i * 0.01 }, { tree: 'ai_buildout' }))
    const out = holdCaps(ai)
    assert.deepEqual([...out], [[`ai${PER_TREE}`, 'story_full'], [`ai${PER_TREE + 1}`, 'story_full']])
    assert.equal(holdCaps(ai.map(n => ({ ...n, tree: 'other' }))).size, 0)
    const d = capDrop(ai[PER_TREE], 'story_full', '2025-01-07')
    assert.ok(d.note.includes('ai_buildout') && d.flagged)
    assert.equal(checkDropped({ considered: 1, open: 0, settled: 0, dropped: [d] }).ok, true)
})

test('holdCaps is stable: the kept set held again moves nothing out', () => {
    const all = [...CORE_TREES.flatMap(t => [0, 1, 2, 3, 4, 5, 6].map(i => reaching(`${t}${i}`, i, { tree: t }))), ...Array.from({ length: 20 }, (_, i) => reaching(`x${i}`, i, { tree: `x${i}` }))]
    const out = holdCaps(all)
    const kept = all.filter(n => !out.has(n.node_id))
    assert.equal(kept.length, 30)
    assert.equal(holdCaps(kept).size, 0)
})

test('promote: a sector question reaching industries in 3+ sectors moves to the macro layer; fewer stays', () => {
    const wide = node('w', { a: 0.5, b: 0.5 }, { layer: '45' })
    wide.options[0].effects = [{ code: '45301020', direction: 'up', bucket: 'large' }, { code: '55101010', direction: 'up', bucket: 'medium' }]
    wide.options[1].effects = [{ code: '20304010', direction: 'down', bucket: 'small' }]
    const narrow = node('n', { a: 0.5, b: 0.5 }, { layer: '35' })
    narrow.options[0].effects = [{ code: '35201010', direction: 'up', bucket: 'large' }]
    const r = promote([wide, narrow])
    assert.equal(r.nodes.find(n => n.node_id === 'w').layer, 'macro')
    assert.equal(r.nodes.find(n => n.node_id === 'n').layer, '35')
    assert.deepEqual(r.promoted, [{ node_id: 'w', from: '45', sectors: ['20', '45', '55'] }])
})

test('anchorLinks: a new link counts from now; a link the anchor knows is left alone', () => {
    const a = node('a', { x: 0.6, y: 0.4 }), b = node('b', { u: 0.5, v: 0.5 })
    const old = { link_id: 'L0', from: { node_id: 'a', option: 'x' }, to: { node_id: 'b', option: 'u' }, shift: 1 }
    const nodes = [a, { ...b, anchor: anchorFor([a, b], [old], 'b') }]
    const fresh = { link_id: 'L1', from: { node_id: 'a', option: 'y' }, to: { node_id: 'b', option: 'v' }, shift: 1 }
    const out = anchorLinks(nodes, [old, fresh]).find(n => n.node_id === 'b').anchor.src
    assert.equal(out.L0, 0.6)
    assert.equal(out.L1, 0.4)
})

test('withMacroScores: the macro layer alone — a sector branch does not count there', () => {
    const m = node('m', { up: 0.7, down: 0.3 }), s = node('s', { yes: 0.9, no: 0.1 }, { layer: '35' })
    const effects = new Map([['m|up', [{ code: 'G', direction: 'up', bucket: 'large' }]], ['s|yes', [{ code: 'B', direction: 'up', bucket: 'large' }]]])
    const rows = withMacroScores([{ code: 'G', p_win: 0.7, p_lose: 0 }, { code: 'B', p_win: 0.9, p_lose: 0 }], [m, s], [], effects, [{ code: 'G', name: 'G' }, { code: 'B', name: 'B' }])
    assert.ok(Math.abs(rows[0].macro.p_win - 0.7) < 0.03)
    assert.deepEqual(rows[1].macro, { p_win: 0, p_lose: 0 })
})

test('settle: promotion, caps, kept links, forecasts with their final layer, and counts that add up', () => {
    const ns = [...[0, 1, 2, 3].map(i => node(`h${i}`, { a: 0.5 + i * 0.05, b: 0.5 - i * 0.05 }, { layer: '35' })), node('m', { a: 0.5, b: 0.5 })]
    const links = [{ link_id: 'L', from: { node_id: 'm', option: 'a' }, to: { node_id: 'h3', option: 'a' }, shift: 1 }]
    const fc = ns.map(n => ({ node_id: n.node_id, option: 'a', p: 0.5, set_by: 'llm', layer: 'macro' }))
    const r = settle({ nodes: ns, links, forecasts: fc, dropped: [{ question: 'x', reason: 'low_impact', options: [] }], asOf: '2025-01-07' })
    assert.ok(!r.nodes.some(n => n.node_id === 'h3'))
    assert.equal(r.links.length, 0, 'the link to the dropped node goes')
    assert.equal(r.forecasts.find(f => f.node_id === 'h0').layer, '35')
    assert.equal(checkDropped(r.dropped).ok, true)
    assert.equal(r.dropped.dropped.find(d => d.reason === 'cap').layer, '35')
})

test('mapByLayer: one mapping per layer group, effects merged; one failure fails it', async () => {
    const calls = []
    const map = async (ns) => { calls.push(ns.map(n => n.node_id)); return { ok: true, effects: new Map(ns.map(n => [`${n.node_id}|a`, [{ code: 'G' }]])), cost_usd: 0.5 } }
    const r = await mapByLayer([node('m', { a: 1 }), node('s', { a: 1 }, { layer: '35' })], [], map)
    assert.deepEqual(calls, [['m'], ['s']])
    assert.equal(r.effects.size, 2)
    assert.equal(r.cost_usd, 1)
    assert.equal((await mapByLayer([node('m', { a: 1 })], [], async () => ({ ok: false, reason: 'down', cost_usd: 0 }))).ok, false)
})

// ── the sector state and its news ──

test('the sector state: the macro backdrop and the sector prices by code; the schema has the sector sections', () => {
    const b = macroBackdrop(macroState())
    assert.deepEqual(b.map(i => i.text), ['Growth slowing', 'AI unwind'])
    assert.match(b[0].source, /the macro state of 2025-01-07/)
    const rows = [{ code: '35201010', name: 'Biotechnology', date: '2025-01-06', vs_m1: 0.01, vs_m3: -0.05, vs_m12: 0.1, above_50d: false, above_200d: true }, { code: '45301020', name: 'Semis', date: '2025-01-06', vs_m3: 0.2 }]
    const p = sectorPriceItems('35', rows)
    assert.equal(p.length, 1)
    assert.match(p[0].text, /^Biotechnology: against the S&P 1m \+1\.0%, 3m -5\.0%/)
    assert.deepEqual(Object.keys(sectorSchema().properties).sort(), ['calendar', 'news', 'policy', 'questions'])
    assert.match(sectorPrompt(SECTORS[5], '2025-01-07', b, p, []), /SECTOR: Health Care \(GICS 35\)/)
})

test('buildSectorState: one call → a checked sector state and its questions; a failed call is said', async () => {
    const art = { url: 'u1', title: 'FDA slows approvals', source: 'Reuters', published_at: '2025-01-06T10:00:00Z', text: '' }
    setSectorIO({ news: async () => ({ articles: [art], gaps: [] }), payer: async () => null, system: () => 'S',
        call: async (a) => { a.onUsage({ input_tokens: 1000, output_tokens: 100 }, 'claude-opus-5-5'); return { data: {
            news: [{ text: 'The FDA slowed approvals', as_of: '2025-01-06', cites: [1], tag: 'fact' }], policy: [], calendar: [],
            questions: [{ question: 'Does FDA approval pace recover by Q2?', tree: 'fda', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], impact: 'high', uncertainty: 'high', why: 'biotech' }],
        } } } })
    const r = await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [])
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.state.sector, '35')
    assert.equal(r.state.sections.news[0].text, 'The FDA slowed approvals')
    assert.equal(r.state.sections.backdrop.length, 2)
    assert.equal(r.questions.length, 1)
    assert.ok(r.cost_usd > 0)
    setSectorIO({ call: async () => { throw new Error('overloaded') } })
    assert.match((await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [])).reason, /Health Care: the state call failed/)
})

test('fetchSectorNews: its own terms, its names (at most four each), a web search unless told not to; failures are gaps, the cost is told', async () => {
    const asked = []
    setNewsIO({ now: () => new Date('2025-01-07T12:00:00Z'),
        sectorPolicy: async (_now, _days, terms) => { asked.push(`fr ${terms.join('|')}`); return [{ title: 'Drug pricing rule', date: '2025-01-06', url: 'https://fr/1' }] },
        stockNews: async (symbols) => { asked.push(`fmp ${symbols.join(',')}`); return Array.from({ length: 6 }, (_, i) => ({ symbol: 'LLY', title: `LLY ${i}`, publishedDate: '2025-01-06 10:00:00', url: `https://n/${i}`, site: 'x' })) },
        web: async (s, o) => { asked.push(`web ${s.code} ${o.from} ${o.until} ${o.industries.join('|')}`); return { articles: [{ url: 'https://w/1', title: 'CMS cuts rates', source: 'CMS', published_at: '2025-01-05T00:00:00Z', text: 't' }], gaps: ['web gap'], cost_usd: 0.4 } } })
    const r = await fetchSectorNews(SECTORS[5], { asOf: '2025-01-07', names: ['LLY'], industries: ['Pharma', 'Biotech'] })
    assert.equal(r.articles.filter(a => a.title.startsWith('LLY')).length, 4)
    assert.ok(r.articles.some(a => a.title === 'Drug pricing rule') && r.articles.some(a => a.title === 'CMS cuts rates'))
    assert.ok(asked.includes('fr drug pricing|Medicare'))
    assert.ok(asked.includes('web 35 2024-12-31 2025-01-07 Pharma|Biotech'))
    assert.deepEqual([r.gaps, r.cost_usd], [['web gap'], 0.4])
    asked.length = 0
    assert.equal((await fetchSectorNews(SECTORS[5], { asOf: '2025-01-07', names: [], web: false })).cost_usd, 0)
    assert.ok(!asked.some(a => a.startsWith('web')) && !asked.some(a => a.startsWith('fmp')))
})

test('buildSectorState: the search it paid for is in its cost, and it searches over its own industries', async () => {
    let got = null
    setSectorIO({ ...answers(full).io, news: async (s, asOf, names, industries) => { got = industries; return { ...thinNews(12), cost_usd: 0.4 } } })
    const r = await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [{ code: '35202010', name: 'Pharma' }, { code: '45301020', name: 'Semis' }])
    assert.deepEqual(got, ['Pharma'])
    assert.ok(r.cost_usd >= 0.4)
})

// ── the builds ──

test('buildSectorLayer: each sector state then its network; a failed sector is a gap; one links call joins them to the macro layer', async () => {
    const calls = { links: 0 }
    setLayersIO({
        names: async () => new Map([['35', ['LLY']]]),
        state: async (s) => (s.code === '45' ? { ok: false, reason: 'down', cost_usd: 0.1 } : { ok: true, state: sstate(s.code), questions: s.code === '35' ? [{ q: 1 }] : [], gaps: [], cost_usd: 0.1 }),
        network: async (_st, _qs, o) => ({ ok: true, nodes: [node('h1', { a: 0.5, b: 0.5 }, { layer: o.layer })], links: [], dropped: { considered: 1, dropped: [] }, forecasts: [{ node_id: 'h1', option: 'a', p: 0.5, set_by: 'llm', layer: o.layer }], cost_usd: 0.2 }),
        links: async (all, ids) => { calls.links++; assert.deepEqual(ids, ['h1']); assert.ok(all.some(n => n.node_id === 'm')); return { ok: true, links: [{ link_id: 'X', from: { node_id: 'm', option: 'a' }, to: { node_id: 'h1', option: 'a' }, shift: 0.8 }], cost_usd: 0.05 } },
    })
    const r = await buildSectorLayer({ asOf: '2025-01-07', state: macroState(), existing: [node('m', { a: 0.5, b: 0.5 })] })
    assert.equal(r.sector_states.length, 10)
    assert.deepEqual(r.failed.map(f => f.sector), ['45'])
    assert.equal(r.nodes.length, 1)
    assert.equal(r.nodes[0].layer, '35')
    assert.equal(r.links.length, 1)
    assert.equal(calls.links, 1)
    assert.ok(Math.abs(r.cost_usd - (11 * 0.1 + 0.2 + 0.05)) < 1e-9)
})

const bundleSaver = (into) => async (b) => { into.b = b; const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_new' } : c }

test('buildSectors: the layer ADDED to the latest run — macro nodes unchanged, sector states saved, a valid `sectors` run', async () => {
    const m = node('m', { a: 0.5, b: 0.5 })
    const prev = { run: { run_id: 'run_1', stats: {} }, state: macroState(), nodes: [{ ...m, anchor: anchorFor([m], [], 'm') }], links: [], dropped: { considered: 1, open: 1, settled: 0, dropped: [] }, industries: [] }
    const out = {}
    setBuildIO({
        latestRun: async () => ({ run_id: 'run_1', as_of: '2025-01-07' }), readRun: async () => prev, data: async () => ({ numbers: { industries: [] }, gaps: [] }),
        buildSectorLayer: async () => ({ sector_states: [sstate('35')], nodes: [node('h', { a: 0.6, b: 0.4 }, { layer: '35', anchor: { p: { a: 0.6, b: 0.4 }, src: {}, on: '2025-01-08' } })], links: [{ link_id: 'L', from: { node_id: 'm', option: 'a' }, to: { node_id: 'h', option: 'a' }, shift: 0.8, live: true }],
            dropped: [], forecasts: [{ node_id: 'h', option: 'a', p: 0.6, set_by: 'llm', layer: '35' }], cost_usd: 1, gaps: [], failed: [] }),
        buildExposures: async () => ({ industries: [{ code: '35201010', name: 'Biotech', level: 'sub_industry' }], gaps: [] }),
        mapBranches: async (ns) => ({ ok: true, effects: new Map([[`${ns[0].node_id}|a`, [{ code: '35201010', direction: 'up', bucket: 'large', why: 'w' }]]]), cost_usd: 0.3 }),
        saveRun: bundleSaver(out),
    })
    const r = await buildSectors({ asOf: '2025-01-08' })
    assert.equal(r.ok, true, r.reason)
    assert.equal(out.b.run.kind, 'sectors')
    assert.deepEqual(out.b.sector_states.map(s => s.sector), ['35'])
    assert.deepEqual(out.b.nodes.find(n => n.node_id === 'm').options, prev.nodes[0].options)
    assert.equal(out.b.industries[0].code, '35201010')
    assert.deepEqual(out.b.industries[0].macro, { p_win: 0, p_lose: 0 }, 'the macro layer alone does not reach biotech')
    assert.equal(typeof out.b.nodes.find(n => n.node_id === 'h').anchor.src.L, 'number', 'the macro → sector link counts from now')
    assert.equal(r.stats.cost_usd, 1.3)
})

test('buildFull: both layers in one run; the sector layer off builds the macro layer alone', async () => {
    const out = {}
    let sectorCalls = 0
    setBuildIO({
        sectorsOn: () => true,
        buildState: async () => ({ ok: true, state: macroState(), questions: [{}], numbers: { industries: [] }, gaps: [], cost_usd: 0.4 }),
        buildNetwork: async () => ({ ok: true, nodes: [node('m', { a: 0.5, b: 0.5 }, { layer: 'macro' })], links: [], dropped: { considered: 1, open: 1, settled: 0, dropped: [] }, forecasts: [], cost_usd: 1, runs: 3 }),
        buildSectorLayer: async () => { sectorCalls++; return { sector_states: [sstate('35')], nodes: [node('h', { a: 0.5, b: 0.5 }, { layer: '35' })], links: [], dropped: [], forecasts: [], cost_usd: 2, gaps: [], failed: [] } },
        buildExposures: async () => ({ industries: [{ code: 'G', name: 'Gold', level: 'industry' }], gaps: [] }),
        mapBranches: async () => ({ ok: true, effects: new Map(), cost_usd: 0.5 }),
        latestRun: async () => null, readRun: async () => null, saveRun: bundleSaver(out),
    })
    const r = await buildFull({ asOf: '2025-01-07' })
    assert.equal(r.ok, true, r.reason)
    assert.equal(out.b.nodes.length, 2)
    assert.equal(out.b.sector_states.length, 1)
    assert.equal(r.stats.cost_by_stage.sectors, 2)
    assert.equal(r.stats.cost_usd, 0.4 + 1 + 2 + 1)
    setBuildIO({ sectorsOn: () => false })
    await buildFull({ asOf: '2025-01-07' })
    assert.equal(sectorCalls, 1)
    assert.equal(out.b.sector_states.length, 0)
})

// ── the update ──

const ev = (over) => ({ articles: [1], summary: 's', reasoning: 'r', decision: 'none', node: null, probabilities: [], new_option: null, resolution: null, new_question: null, outside: null, ...over })

test('applyAnswer: a new question asked in a sector call carries that sector', () => {
    const q = { question: 'Does the MFN rule take effect?', tree: 'drug_pricing', options: [{ key: 'yes', label: 'Yes', signpost: 's' }, { key: 'no', label: 'No', signpost: 's' }],
        probabilities: [{ option: 'yes', value: 0.4 }, { option: 'no', value: 0.6 }], impact: 'high', uncertainty: 'high', why: 'w', resolve_by: '2025-06-30', lag_days: { min: 0, max: 90 } }
    const r = applyAnswer({ events: [ev({ decision: 'new_question', new_question: q })] }, [], [], '2025-01-07', '35')
    assert.equal(r.nodes[0].layer, '35')
    assert.equal(r.decisions[0].layer, '35')
})

test('runUpdate: an event on one sector runs only that call; macro questions untouched; the sector state carries its news', async () => {
    const m = node('m', { a: 0.5, b: 0.5 }), h = node('h', { yes: 0.5, no: 0.5 }, { layer: '35' }), s = node('s', { x: 0.5, y: 0.5 }, { layer: '45' })
    const nodes = [m, h, s].map(n => ({ ...n, anchor: anchorFor([m, h, s], [], n.node_id) }))
    let saved = null
    const seen = []
    setUpdateIO({
        sectorsOn: () => true, names: async () => new Map(),
        latest: async () => ({ run_id: 'run_1', as_of: '2025-01-07' }),
        read: async () => ({ run: { run_id: 'run_1', stats: { sectors: { built: ['35', '45'], failed: [], promoted: [] } } }, state: { ...macroState(), articles: [] }, sector_states: [sstate('35'), sstate('45')],
            nodes, links: [], dropped: { considered: 3, open: 3, settled: 0, dropped: [] }, industries: [{ code: 'G', name: 'Gold', level: 'industry', p_win: 0.2, p_lose: 0.1 }] }),
        news: async () => { throw new Error('the macro feed must not be read') },
        sectorNews: async (sec) => ({ articles: [{ url: `u${sec.code}`, title: 'FDA news', source: 'AP', published_at: '2025-01-08T10:00:00Z', text: '' }], gaps: [] }),
        payer: async () => null, system: () => 'S',
        call: async (a) => { seen.push(a.user.split('\n')[0]); return { data: { events: [ev({ decision: 'moves_option', node: 1, probabilities: [{ option: 'yes', value: 0.8 }, { option: 'no', value: 0.2 }] })], signposts_fired: [], due: [] } } },
        save: async (b) => { saved = b; const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_2' } : c },
        grade: async () => 0,
    })
    const r = await runUpdate({ kind: 'event', trigger: 'FDA', asOf: '2025-01-08', layers: ['35'] })
    assert.equal(r.ok, true, r.reason)
    assert.equal(seen.length, 1)
    assert.match(seen[0], /^SECTOR: Health Care/)
    assert.equal(saved.nodes.find(n => n.node_id === 'h').options[0].p, 0.8)
    assert.equal(saved.nodes.find(n => n.node_id === 'm').options[0].p, 0.5)
    assert.equal(saved.sector_states.find(x => x.sector === '35').articles.length, 1)
    assert.equal(saved.sector_states.find(x => x.sector === '45').as_of, '2025-01-07', 'a sector that did not run carries over')
    assert.equal(saved.forecasts[0].layer, '35')
    assert.deepEqual(r.stats.layers.map(x => x.layer), ['35'])
})

test('runUpdate: a sector call that fails leaves its questions as they were and says so; the macro call still counts', async () => {
    const m = node('m', { a: 0.5, b: 0.5 }), h = node('h', { yes: 0.5, no: 0.5 }, { layer: '35' })
    const nodes = [m, h].map(n => ({ ...n, anchor: anchorFor([m, h], [], n.node_id) }))
    let saved = null
    setUpdateIO({
        read: async () => ({ run: { run_id: 'run_1', stats: {} }, state: { ...macroState(), articles: [] }, sector_states: [sstate('35')], nodes, links: [], dropped: { considered: 2, open: 2, settled: 0, dropped: [] }, industries: [] }),
        news: async () => ({ articles: [], gaps: [] }),
        call: async (a) => { if (a.user.startsWith('SECTOR')) throw new Error('overloaded'); return { data: { events: [ev({ decision: 'moves_option', node: 1, probabilities: [{ option: 'a', value: 0.7 }, { option: 'b', value: 0.3 }] })], signposts_fired: [], due: [] } } },
        save: async (b) => { saved = b; const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_2' } : c },
    })
    const r = await runUpdate({ kind: 'event', trigger: 'x', asOf: '2025-01-08', layers: ['macro', '35'] })
    assert.equal(r.ok, true, r.reason)
    assert.equal(saved.nodes.find(n => n.node_id === 'm').options[0].p, 0.7)
    assert.equal(saved.nodes.find(n => n.node_id === 'h').options[0].p, 0.5)
    assert.ok(r.stats.gaps.some(g => /Health Care: the update call failed \(overloaded\)/.test(g)))
})

// ── the watcher, the card, Axl ──

test('watch: a network with no sector layer gets one; the triage names layers; unknown ones are dropped', () => {
    assert.equal(dueKind({ as_of: '2025-01-05' }, '2024-12-31', '2025-01-07', '2025-01-05', true), 'sectors')
    assert.equal(dueKind(null, null, '2025-01-07', null, true), 'build')
    assert.deepEqual(eventLayers(['35', 'macro', '35', 'nope']), ['35', 'macro'])
    assert.deepEqual(eventLayers([]), ['macro'])
    assert.ok(triageSchema().properties.layers.items.enum.includes('60'))
})

test('the card and Axl name a sector question\'s sector', () => {
    const run = { run: { kind: 'sectors', as_of: '2025-01-08', stats: {} }, nodes: [node('m', { a: 0.5, b: 0.5 }), node('h', { a: 0.5, b: 0.5 }, { layer: '35' })], industries: [], links: [] }
    const c = cardLines(run)
    assert.match(c.title, /sector layer is built/)
    assert.deepEqual(c.lines, ['• [Health Care] Q h? — a 50% / b 50%'])
    assert.match(formatSummary(run), /- \[Health Care\] Q h\?/)
    assert.equal(numbered(run.nodes).length, 2)
})

test('runUpdate: an event naming only a sector the network lacks updates the macro layer instead', async () => {
    const m = node('m', { a: 0.5, b: 0.5 })
    const seen = []
    setUpdateIO({
        latest: async () => ({ run_id: 'run_1', as_of: '2025-01-07' }),
        read: async () => ({ run: { run_id: 'run_1', stats: {} }, state: { ...macroState(), articles: [] }, sector_states: [], nodes: [{ ...m, anchor: anchorFor([m], [], 'm') }], links: [], dropped: { considered: 1, open: 1, settled: 0, dropped: [] }, industries: [] }),
        news: async () => ({ articles: [], gaps: [] }),
        call: async (a) => { seen.push(a.user.split('\n')[0]); return { data: { events: [], signposts_fired: [], due: [] } } },
        save: async (b) => { const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_2' } : c },
    })
    const r = await runUpdate({ kind: 'event', trigger: 'x', asOf: '2025-01-08', layers: ['60'] })
    assert.equal(r.ok, true, r.reason)
    assert.equal(seen.length, 1)
    assert.match(seen[0], /^AS-OF DATE/)
})

test('tick: a head with no sector state gets the sector run; while a failed one waits its day, the weekly goes on', async () => {
    const keep = process.env.SITUATION_NETWORK
    try {
        process.env.SITUATION_NETWORK = 'true'
        const store = { [WATCH]: [], [COLLECTIONS.runs]: [{ kind: 'build', as_of: '2024-12-31', complete: true }], [COLLECTIONS.sectorStates]: [] }
        const db = { collection: (name) => ({
            findOne: async (q) => (store[name] ?? []).find(d => d._id === q._id) ?? null,
            updateOne: async (q, u) => { const arr = store[name] ??= []; let d = arr.find(x => x._id === q._id); if (!d) { d = { _id: q._id }; arr.push(d) } Object.assign(d, u.$set) },
            countDocuments: async (q) => (store[name] ?? []).filter(d => d.run_id === q.run_id).length,
            find: (q = {}) => { const out = (store[name] ?? []).filter(r => !q.kind || q.kind.$in.includes(r.kind)); const c = { sort: () => c, limit: () => c, next: async () => out[0] ?? null, toArray: async () => out }; return c },
        }) }
        const did = []
        setWatchIO({ sectorsOn: () => true, now: () => new Date('2025-01-08T12:00:00Z'), db: async () => db, latest: async () => ({ run_id: 'r1', as_of: '2024-12-31' }),
            busy: async () => {}, free: async () => {}, card: async () => {}, control: async () => {},
            sectors: async () => { did.push('sectors'); return { ok: false, reason: 'all sectors failed', cost_usd: 1 } },
            update: async (o) => { did.push(o.kind); return { ok: true, run_id: 'r2' } } })
        assert.equal((await tick()).did, 'sectors')
        assert.equal((await tick()).did, 'weekly', 'the failed sector run waits; the weekly does not')
        assert.deepEqual(did, ['sectors', 'weekly'])
    } finally { if (keep === undefined) delete process.env.SITUATION_NETWORK; else process.env.SITUATION_NETWORK = keep }
})

// ── the weekly rewrite and the origin ──

test('promote keeps the ORIGIN; "macro alone" and the grading count a promoted question by where it was born', () => {
    const w = node('w', { a: 0.5, b: 0.5 }, { layer: '45' })
    w.options[0].effects = [{ code: '45301020', direction: 'up', bucket: 'large' }, { code: '55101010', direction: 'up', bucket: 'medium' }, { code: '20304010', direction: 'up', bucket: 'small' }]
    const p = promote([w]).nodes[0]
    assert.equal(p.layer, 'macro')
    assert.equal(p.origin, '45')
    assert.equal(checkNode(p).value.origin, '45')
    assert.equal(checkNode({ tree: 't', question: 'Q?', options: [{ key: 'a', label: 'a', p: 1 }, { key: 'b', label: 'b', p: 0, signpost: 's' }], layer: '35' }).value.origin, '35')
    const rows = withMacroScores([{ code: '45301020', p_win: 0.5, p_lose: 0 }], [p], [], new Map([['w|a', w.options[0].effects]]), [{ code: '45301020', name: 'Semis' }])
    assert.deepEqual(rows[0].macro, { p_win: 0, p_lose: 0 }, 'a promoted question is not the macro layer\'s own work')
    const r = settle({ nodes: [w], links: [], forecasts: [{ node_id: 'w', option: 'a', p: 0.5, set_by: 'llm' }], dropped: [], asOf: '2025-01-07' })
    assert.equal(r.nodes[0].layer, 'macro')
    assert.equal(r.forecasts[0].layer, '45', 'graded by its origin')
})

test('runUpdate weekly: the macro description and each sector\'s are REWRITTEN with the live questions; a failed rewrite carries the readings over', async () => {
    const m = node('m', { a: 0.5, b: 0.5 }, { reasoning: 'Because of X.' }), h = node('h', { yes: 0.5, no: 0.5 }, { layer: '35' }), t = node('t', { u: 0.5, v: 0.5 }, { layer: '45' })
    const nodes = [m, h, t].map(n => ({ ...n, anchor: anchorFor([m, h, t], [], n.node_id) }))
    let saved = null
    const asked = {}
    const newMacro = { ...macroState('2025-01-14'), sections: { ...macroState('2025-01-14').sections, stories: [{ text: 'Rewritten story', value: null, as_of: '2025-01-14', source: 'x', tag: 'reading' }] } }
    setUpdateIO({
        sectorsOn: () => true, names: async () => new Map(),
        latest: async () => ({ run_id: 'run_1', as_of: '2025-01-07' }),
        read: async () => ({ run: { run_id: 'run_1', stats: {} }, state: { ...macroState(), articles: [] }, sector_states: [sstate('35'), sstate('45')], nodes, links: [], dropped: { considered: 3, open: 3, settled: 0, dropped: [] }, industries: [] }),
        news: async () => ({ articles: [{ url: 'm1', title: 'Macro news', source: 'AP', published_at: '2025-01-13T10:00:00Z', text: '' }], gaps: [] }),
        sectorNews: async (sec) => ({ articles: [{ url: `u${sec.code}`, title: 'Sector news', source: 'AP', published_at: '2025-01-13T10:00:00Z', text: '' }], gaps: [] }),
        call: async () => ({ data: { events: [], signposts_fired: [], due: [] } }),
        data: async () => ({ sections: { regime: [], prices: [], money: [], calendar: [] }, numbers: { industries: [] }, gaps: [] }),
        rewrite: async (asOf, o) => { asked.macro = o.questions.map(n => n.node_id); return { ok: true, state: { ...newMacro, articles: o.articles }, cost_usd: 0.4 } },
        rewriteSector: async (sec, asOf, macro, rows, articles, qs) => {
            asked[sec.code] = { qs: qs.map(n => n.node_id), backdrop: macro.sections.stories[0]?.text }
            return sec.code === '45' ? { ok: false, reason: 'overloaded', cost_usd: 0.01 } : { ok: true, state: { ...sstate('35', '2025-01-14'), articles }, cost_usd: 0.05 }
        },
        save: async (b) => { saved = b; const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_2' } : c },
        grade: async () => 0,
    })
    const r = await runUpdate({ kind: 'weekly', asOf: '2025-01-14' })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(asked.macro, ['m'])
    assert.deepEqual(asked['35'], { qs: ['h'], backdrop: 'Rewritten story' }, 'the sector reads the REWRITTEN macro picture')
    assert.equal(saved.state.sections.stories[0].text, 'Rewritten story')
    assert.equal(saved.sector_states.find(x => x.sector === '35').as_of, '2025-01-14')
    const tech = saved.sector_states.find(x => x.sector === '45')
    assert.equal(tech.as_of, '2025-01-14')
    assert.equal(tech.sections.backdrop[1].text, 'Rewritten story', 'failed → its backdrop still refreshed')
    assert.ok(r.stats.gaps.some(g => /Information Technology: the description was not rewritten \(.*overloaded\)/.test(g)))
    assert.ok(Math.abs(r.stats.cost_usd - 0.46) < 1e-9)
})

// ── a fresh build keeps the answered questions still at work ──

const answered = (id, on, effects, over = {}) => {
    const n = node(id, { yes: 1, no: 0 }, { status: 'resolved', resolved: { option: 'yes', evidence: 'e', on, by: 'llm' }, ...over })
    n.options[0].effects = effects
    return n
}
const up = (over = {}) => ({ code: 'G', direction: 'up', bucket: 'small', why: 'w', ...over })

test('carryAnswered: an answered question while its answer has an effect running; under nothing, no anchor; nothing else', () => {
    const lost = answered('lost', '2025-01-02', [])
    lost.options[1].effects = [up()]   // only on the option that did not happen
    const out = carryAnswered([
        answered('fresh', '2025-01-02', [up()], { given: { node_id: 'p', option: 'a' }, anchor: { p: { yes: 1, no: 0 }, src: { l: 0.5 } } }),
        answered('ended', '2024-01-02', [up()]), answered('long', '2024-01-02', [up(), up({ code: 'H', lasts: 'years' })]),
        answered('none', '2025-01-02', []), lost, node('open', { a: 0.5, b: 0.5 }),
    ], '2025-01-07')
    assert.deepEqual(out.map(n => n.node_id), ['fresh', 'long'])
    assert.equal(out[0].given, null)
    assert.equal(out[0].anchor, null)
    assert.deepEqual(carryAnswered(undefined, '2025-01-07'), [])
})

test('buildFull: the answered question is saved and scored, not graded again; an unreadable run before is a gap', async () => {
    const out = {}
    const m = node('m', { a: 0.5, b: 0.5 })
    setBuildIO({
        sectorsOn: () => false, saveRun: bundleSaver(out),
        buildState: async () => ({ ok: true, state: macroState(), questions: [], numbers: { industries: [] }, gaps: [], cost_usd: 0 }),
        buildNetwork: async () => ({ ok: true, nodes: [m], links: [], forecasts: [], dropped: { dropped: [] }, cost_usd: 0 }),
        buildExposures: async () => ({ industries: [{ code: 'G', name: 'Gold', level: 'industry' }], gaps: [] }),
        mapBranches: async () => ({ ok: true, effects: new Map(), cost_usd: 0, dropped: 0, disagreed: 0 }),
        latestRun: async () => ({ run_id: 'r0' }), readRun: async () => ({ nodes: [answered('was', '2025-01-02', [up()], { given: { node_id: 'gone', option: 'a' } })], industries: [] }),
    })
    const r = await buildFull({ asOf: '2025-01-07' })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.stats.carried, 1)
    assert.deepEqual(out.b.nodes.map(n => n.node_id), ['m', 'was'])
    assert.equal(out.b.dropped.resolved, 1)
    assert.equal(out.b.forecasts.length, 0)
    assert.equal(out.b.industries.find(i => i.code === 'G').p_win, 1)
    setBuildIO({ readRun: async () => { throw new Error('down') } })
    const r2 = await buildFull({ asOf: '2025-01-07' })
    assert.equal(r2.ok, true, r2.reason)
    assert.equal(r2.stats.carried, 0)
    assert.match(r2.stats.gaps.join(), /not carried over/)
})

// ── the Read step: a near-empty answer, the noise ──

const thinNews = (n) => ({ articles: Array.from({ length: n }, (_, i) => ({ url: `u${i}`, title: `Story ${i}`, source: 'AP', published_at: '2025-01-06T10:00:00Z', text: '' })), gaps: [] })
const item = (text) => ({ text, as_of: '2025-01-06', cites: [1], tag: 'fact' })
const thin = { news: [item('one')], policy: [], calendar: [], questions: [] }
const full = { news: [item('one'), item('two'), { text: 'no source', as_of: '2025-01-06', cites: [], tag: 'fact' }], policy: [item('p')], calendar: [],
    questions: [{ question: 'Does it?', tree: 't', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }], impact: 'high', uncertainty: 'high', why: 'w' }] }
const answers = (...xs) => { let i = 0; const io = { payer: async () => null, system: () => 'S', call: async () => { const x = xs[i++]; if (x instanceof Error) throw x; return { data: x, model: 'm', stopReason: 'end_turn' } } }; return { io, asked: () => i } }

test('buildSectorState: a near-empty answer is asked again once; what came back and what was discarded is counted', async () => {
    const a = answers(thin, full)
    setSectorIO({ news: async () => thinNews(12), ...a.io })
    const r = await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [])
    assert.equal(r.ok, true, r.reason)
    assert.equal(a.asked(), 2)
    assert.equal(r.questions.length, 1)
    assert.deepEqual(r.gaps, [])
    assert.equal(r.counts.articles, 12)
    assert.deepEqual(r.counts.tries.map(t => t.kept.news), [1, 2])
    assert.equal(r.counts.tries[1].returned.news, 3)
    assert.equal(r.counts.tries[0].stop, 'end_turn')
})

test('buildSectorState: near-empty twice, or the second call failing, keeps the state and says so; a quiet feed or one question is not near-empty', async () => {
    for (const second of [thin, new Error('down')]) {
        setSectorIO({ news: async () => thinNews(12), ...answers(thin, second).io })
        const r = await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [])
        assert.equal(r.ok, true, r.reason)
        assert.equal(r.state.sections.news.length, 1)
        assert.match(r.gaps.join(), /Health Care: the state came back near-empty/)
    }
    for (const [n, data] of [[9, thin], [12, { ...thin, questions: full.questions }], [12, { ...full, questions: [] }]]) {
        const a = answers(data, full)
        setSectorIO({ news: async () => thinNews(n), ...a.io })
        await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [])
        assert.equal(a.asked(), 1)
    }
})

test('isNoise: stock trades by members of Congress, dividend lists, law firms; real news stays', () => {
    for (const t of ['Rep. Harriet M. Hageman Unloads Shares of Amgen Inc. (NASDAQ:AMGN)', 'Apple (NASDAQ:AAPL) Stock Sale Disclosed by Rep. Harriet M. Hageman', 'These 5 Dividend Stocks Are Brands You Use Every Day',
        'Best Dividend Aristocrats For December 2026', 'Harbor Dividend Growth Leaders ETF Q3 2026 Portfolio Update', "UNITEDHEALTH GROUP INC. UNH INVESTORS: Contact Kirby McInerney LLP About the Firm's Securities Investigation",
        'Did UnitedHealth Group Incorporated Insiders Breach their Fiduciary Duties to Shareholders?']) assert.equal(isNoise(t), true, t)
    for (const t of ['Sanofi Makes $41 Billion Bet On US Drugmaker Insmed', 'Dr. Oz Warns Medicare for All Will Create a Two-Tier Healthcare System', 'Exxon raises its dividend after oil windfall', 'Rep. Jordan subpoenas Meta over moderation',
        'Sen. Warren presses banks on crypto risk', 'Supreme Court hears securities class action against Nvidia', 'Stocks slide as report from Fed signals hike', 'FDA cancels licence of drug maker', '']) assert.equal(isNoise(t), false, t)
    const art = (title) => ({ title, url: title, published_at: '2025-01-06T10:00:00Z' })
    assert.deepEqual(mergeArticles([[art('Best Dividend Kings: November 2026'), art('Real news')]], '2025-01-07').map(a => a.title), ['Real news'])
})

test('rewriteSectorState: near-empty is asked again once; twice is a failure, so the old description stays', async () => {
    const run = async (...xs) => { const a = answers(...xs); setSectorIO(a.io); return { r: await rewriteSectorState(SECTORS[5], '2025-01-07', macroState(), [], thinNews(12).articles, []), asked: a.asked() } }
    const good = await run(thin, full)
    assert.equal(good.r.ok, true, good.r.reason)
    assert.equal(good.asked, 2)
    assert.equal(good.r.state.sections.news.length, 2)
    const bad = await run(thin, thin)
    assert.equal(bad.r.ok, false)
    assert.match(bad.r.reason, /near-empty twice/)
    assert.equal((await run(thin, new Error('down'))).r.ok, false)
    assert.equal((await run({ ...thin, policy: [item('p')] }, full)).asked, 1)
})

test('a READ asks no questions: the schema has none, the note is added, and its own near-empty rule holds', async () => {
    const seen = []
    const a = answers({ news: [item('one')], policy: [], calendar: [] }, { news: [item('one'), item('two')], policy: [], calendar: [] })
    setSectorIO({ news: async () => thinNews(12), ...a.io, call: async (x) => { seen.push(x); return a.io.call(x) } })
    const r = await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [], [], { questions: false })
    assert.equal(r.ok, true, r.reason)
    assert.equal(seen.length, 2)
    assert.equal(seen[0].schema.properties.questions, undefined)
    assert.ok(!seen[0].schema.required.includes('questions'))
    assert.match(seen[0].systemPrompt, /THIS IS A READ/)
    assert.ok(!/its questions/.test(seen[0].user.split('\n').at(-1)))
    assert.deepEqual(r.questions, [])
    assert.equal(r.state.sections.news.length, 2)
    const b = answers({ news: [], policy: [item('p')], calendar: [] }, full)
    setSectorIO({ news: async () => thinNews(12), ...b.io })
    await buildSectorState(SECTORS[5], '2025-01-07', macroState(), [], [], { questions: false })
    assert.equal(b.asked(), 1)
})
