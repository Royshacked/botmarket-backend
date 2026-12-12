// Step 1, read: the news and the measured series (services/network/news.js, series.js, read.js; network-architecture.md §5,
// §9). No network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SERIES, STRETCHES, pointsOf, byMonth, sharesOf, pastKind, pastOf, measure, readSeries, measureLines, measuredText, _setIO as seriesIO } from '../../services/network/series.js'
import { readItems, newsPrompt, newsWindow, readNews, FIRST_DAYS, _setIO as newsIO } from '../../services/network/news.js'
import { readWeek, seriesOf, _setDeps as readDeps } from '../../services/network/read.js'
import { KINDS } from '../../services/network/kinds.js'
import { linkEntities } from '../../services/network/entities.js'

const WEEK = '2026-12-11'
/** `n` monthly points from January 1990, each `f(i)`. */
const monthly = (n, f) => Array.from({ length: n }, (_, i) => ({ date: `${1990 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}-01`, value: f(i) }))
const ENTITIES = linkEntities({ themes: [], covered: [], gics: new Map() }, [{ code: '453010', kind: 'industry', name: 'Semiconductors' }])
const by = new Map(ENTITIES.map(e => [e.code, e]))

test('every series an entity names is in the catalogue', () => {
    for (const e of ENTITIES) for (const id of e.sources.series) assert.ok(SERIES[id], `${e.code}: ${id}`)
    assert.deepEqual(Object.values(SERIES).filter(s => !['level', 'yoy', 'qoq', 'change'].includes(s.read)), [])
})

test('pointsOf: a year-on-year pace, a quarter annualised, a month\'s change, or as is', () => {
    const obs = monthly(13, i => 100 + i)
    assert.deepEqual(pointsOf('yoy', obs).map(p => +p.value.toFixed(2)), [12])
    assert.equal(+pointsOf('qoq', [{ date: 'a', value: 100 }, { date: 'b', value: 101 }])[0].value.toFixed(2), 4.06)
    assert.deepEqual(pointsOf('change', obs.slice(0, 3)).map(p => p.value), [1, 1])
    assert.equal(pointsOf('level', obs), obs)
})

test('byMonth, sharesOf and pastKind', () => {
    assert.deepEqual([...byMonth([{ date: '1990-02-01', value: 4 }, { date: '1990-01-05', value: 1 }, { date: '1990-01-20', value: 3 }]).values()], [2, 4])
    assert.deepEqual(sharesOf(Array.from({ length: 100 }, (_, i) => 99 - i)), [10, 25, 50, 75, 90])
    assert.deepEqual([{ read: 'level', unit: '$' }, { read: 'level', unit: '%' }, { read: 'yoy' }, { read: 'qoq' }, { read: 'change' }].map(pastKind), ['pct', 'points', 'from_like', 'ahead', 'ahead'])
})

test('pastOf: how far it moved over each stretch; a pace from a level like today\'s; a short past says nothing', () => {
    const p = pastOf({ read: 'level', unit: '%' }, monthly(120, i => i * 0.1), 12)
    assert.deepEqual([p.stretches.map(s => s.months), p.usual], [[...STRETCHES], null])
    assert.ok(p.stretches[1].shares.every(v => Math.abs(v - 0.6) < 1e-9))
    assert.ok(Math.abs(pastOf({ read: 'level', unit: '$' }, monthly(60, i => 1.01 ** i), 1.8).stretches[2].shares[2] - 12.68) < 0.01)
    assert.equal(pastOf({ read: 'level', unit: '%' }, monthly(10, () => 1), 1), null)
    const wave = monthly(240, i => (i % 12 < 4 ? 6 : 2)), high = pastOf({ read: 'yoy' }, wave, 6), low = pastOf({ read: 'yoy' }, wave, 2)
    assert.equal(high.like, 'highest')
    assert.ok(high.stretches[1].shares.every(v => v <= 0) && low.stretches[1].shares.every(v => v >= 0), 'a pace comes back')
    assert.ok(Math.abs(pastOf({ read: 'qoq' }, wave, 6).stretches[2].shares[2] - 10 / 3) < 1e-9, 'the average over the months ahead')
})

test('measure: nothing after the day; its past may come from an older series', () => {
    const obs = [...monthly(120, i => 4 + (i % 2)), { date: '2027-01-01', value: 99 }]
    const m = measure('DGS10', obs, obs, WEEK)
    assert.deepEqual([m.date, m.value, m.avg12], ['1999-12-01', 5, 4.5])
    assert.equal(measure('DGS10', obs, obs, '1980-01-01'), null)
    assert.equal(measure('DFEDTARU', monthly(5, () => 4), monthly(120, i => i % 3), WEEK).past.stretches.length, 4)
    assert.match(measureLines(m).join('\n'), /^- 10-year Treasury yield: 5\.00% \(1999-12-01\); its last 12 months averaged 4\.50%\.\n {4}moved, in points: 3 months -1\.00/)
    assert.equal(measuredText([]), '')
})

test('readSeries: each fetched once; a failure or an unknown id is a gap', async () => {
    const asked = []
    seriesIO({ fetch: async (id) => { asked.push(id); if (id === 'DGS2') throw new Error('down'); return monthly(120, i => i) } })
    const r = await readSeries(['DGS10', 'DGS10', 'DGS2', 'NOPE', 'DFEDTARU'], WEEK)
    assert.deepEqual([[...r.measured.keys()].sort(), r.gaps], [['DFEDTARU', 'DGS10'], ['DGS2: down', 'NOPE: not in the catalogue']])
    assert.deepEqual(asked.sort(), ['DFEDTARU', 'DGS10', 'DGS2', 'FEDFUNDS'])
})

test('the news: kept only from a URL the searches returned, inside the window; one message for every kind', async () => {
    const results = [{ url: 'https://www.a.com/x?y=1' }]
    const r = readItems(['Here they are.2026-12-08 | https://a.com/x | Reuters | A | It rose 3%.', '2026-12-09 | https://b.com | X | B | Made up.', '2026-10-01 | https://a.com/x | Y | C | Old.', 'no item'].join('\n'), results, '2026-12-01', WEEK)
    assert.deepEqual([r.articles.map(a => a.title), r.refused], [['A'], { line: 0, date: 1, url: 1 }])
    for (const e of ENTITIES) assert.match(newsPrompt(e, { from: '2026-12-04', until: WEEK }), new RegExp(`^${KINDS[e.kind].word.toUpperCase()}: `), e.code)
    const p = newsPrompt(by.get('S_45'), { from: '2026-12-04', until: WEEK }, ['Semiconductors'])
    for (const want of ['SECTOR: Information Technology.', 'ITS TOPICS: Information Technology; semiconductor', 'WHAT IS UNDER IT: Semiconductors.', 'THE WINDOW: 2026-12-04 to 2026-12-11']) assert.ok(p.includes(want), want)
    assert.deepEqual([newsWindow(WEEK), newsWindow(WEEK, '2026-12-04')], [{ from: new Date(Date.parse(WEEK) - FIRST_DAYS * 864e5).toISOString().slice(0, 10), until: WEEK }, { from: '2026-12-04', until: WEEK }])
    newsIO({ payer: async () => null, system: () => 'S', call: async () => { throw new Error('down') } })
    assert.deepEqual((await readNews(by.get('macro'), { from: '2026-12-04', until: WEEK })).gaps, ['The US economy web search: down'])
})

test('seriesOf: its own series first, then those above it, nearest first, each once', () => {
    const own = { ...by.get('S_45'), sources: { ...by.get('S_45').sources, series: ['XLK_PRICE', 'DGS10'] } }
    const map = new Map([...by, ['S_45', own]])
    assert.deepEqual(seriesOf(by.get('453010'), map).slice(0, 3), ['XLK_PRICE', 'DGS10', 'GDPC1'])
    assert.deepEqual(seriesOf(by.get('world'), map), [])
    assert.equal(seriesOf(by.get('453010'), map).length, 27)
})

test('readWeek: every entity its own news and its own measures; the series read once for all', async () => {
    const seriesCalls = [], newsFor = []
    readDeps({
        series: async (ids) => { seriesCalls.push(ids.length); return { measured: new Map([['DGS10', { id: 'DGS10' }]]), gaps: ['g'] } },
        news: async (e, window, under) => { newsFor.push([e.code, window.from, under.length]); return { articles: e.code === 'world' ? [] : [{ url: 'u' }], gaps: e.code === 'world' ? ['none'] : [], cost_usd: 0.1 } },
    })
    const some = ['macro', 'world', 'S_45', '453010'].map(c => by.get(c))
    const r = await readWeek(some, WEEK, { byCode: by, lastWeeks: new Map([['S_45', '2026-12-04']]) })
    assert.deepEqual([seriesCalls.length, r.gaps, +r.cost_usd.toFixed(2)], [1, ['g'], 0.4])
    assert.deepEqual(r.read.get('macro').measured, [{ id: 'DGS10' }])
    assert.equal(r.read.get('macro').gaps.length, KINDS.economy.sources().series.length - 1, 'each series it names that was not measured is a gap')
    assert.deepEqual([r.read.get('S_45').measured, r.read.get('S_45').window.from, r.read.get('world').gaps], [[{ id: 'DGS10' }], '2026-12-04', ['none']])
    assert.deepEqual(r.read.get('453010').measured, [{ id: 'DGS10' }], 'an industry reads what the economy above it measures')
    assert.deepEqual(newsFor.find(x => x[0] === 'macro')[2], 11, 'the economy is told the sectors under it')
})
