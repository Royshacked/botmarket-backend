// A company's numbers (services/network/factSheet.js, network-architecture.md §9e). No database, no network call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sheetOf, sheetLines, pathGrowthAt, trendLine, factSheet, sheetLinesOf, _setIO } from '../../services/network/factSheet.js'

const q = (date, filingDate, revenue) => ({ date, filingDate, revenue: revenue * 1e6, grossProfit: revenue * 0.6e6, operatingIncome: revenue * 0.2e6, epsDiluted: 1 })
const QUARTERS = [q('2025-09-30', '2025-10-25', 100), q('2025-12-31', '2026-01-25', 110), q('2026-03-31', '2026-04-25', 120), q('2026-06-30', '2026-07-25', 130),
    q('2026-09-30', '2026-10-25', 150), q('2026-12-31', '2027-01-25', 170)]
const ROWS = [{ date: '2027-01-25', epsActual: null, epsEstimated: 1.3, revenueEstimated: 175e6 }, { date: '2026-10-24', epsActual: 1.2, epsEstimated: 1.1 }, { date: '2026-07-25', epsActual: 1.0, epsEstimated: 1.05 }]
const EST = [{ date: '2025-12-31', revenueAvg: 400e6, epsAvg: 3 }, { date: '2026-12-31', revenueAvg: 500e6, epsAvg: 4 }, { date: '2027-12-31', revenueAvg: 600e6, epsAvg: 5 }]

test('sheetOf: only what was filed by the day; growth on the year and the quarter; EPS against the Street; the next report and the path', () => {
    const s = sheetOf({ quarters: QUARTERS, rows: ROWS, estimates: EST, asOf: '2026-12-16' })
    assert.equal(s.quarters[0].end, '2026-09-30', 'the quarter filed in January is not known yet')
    assert.ok(Math.abs(s.quarters[0].yoy - 0.5) < 1e-12 && Math.abs(s.quarters[0].qoq - (150 / 130 - 1)) < 1e-12)
    assert.deepEqual([s.quarters[0].eps, s.quarters[0].estimate, s.quarters[0].gross], [1.2, 1.1, 0.6])
    assert.equal(s.quarters.at(-1).yoy, null, 'no year-ago quarter: no growth on the year')
    assert.deepEqual({ ...s.next, yoy: +s.next.yoy.toFixed(6) }, { on: '2027-01-25', revenue: 175e6, eps: 1.3, yoy: +(175 / 110 - 1).toFixed(6) }, 'its year-ago quarter by the quarters\' ends')
    assert.deepEqual(s.path.map(p => [p.fy, +p.growth.toFixed(6)]), [['2026-12-31', 0.25], ['2027-12-31', 0.2]])
    assert.equal(sheetOf({ quarters: QUARTERS, asOf: '2025-01-01' }), null, 'nothing filed yet: no sheet')
})

test('pathGrowthAt: a report reads the growth of the fiscal year its quarter falls in; trendLine: newest first', () => {
    const s = sheetOf({ quarters: QUARTERS, rows: ROWS, estimates: EST, asOf: '2026-12-16' })
    assert.equal(pathGrowthAt(s, '2027-01-25'), 0.25, 'the quarter ended in December: that fiscal year')
    assert.ok(Math.abs(pathGrowthAt(s, '2027-04-25') - 0.2) < 1e-12)
    assert.equal(pathGrowthAt(s, '2029-04-25'), null, 'past the path: none')
    assert.equal(trendLine(s), '+50%')
})

test('sheetLines: the quarters, the next report and the path as lines; no sheet: none', () => {
    const lines = sheetLines(sheetOf({ quarters: QUARTERS, rows: ROWS, estimates: EST, asOf: '2026-12-16' }))
    assert.match(lines[0], /^ITS NUMBERS/)
    assert.match(lines[1], /Quarter ended 2026-09-30 \(filed 2026-10-25\): revenue \$150M, \+50% on the year, \+15% on the quarter; gross margin 60\.0%, operating margin 20\.0%; EPS \$1\.2 against the Street's \$1\.1 \(beat\)\./)
    assert.ok(lines.some(l => /Its next report: 2027-01-25\. The Street expects revenue \$175M \(\+59% on the year\) and EPS \$1\.3\./.test(l)))
    assert.ok(lines.some(l => /the year ending 2026-12-31: revenue \$500M \(\+25%\), EPS \$4\.00/.test(l)))
    assert.deepEqual(sheetLines(null), [])
})

test('factSheet: read once a day; a failed read is no sheet; sheetLinesOf: only the kinds that report', async () => {
    let reads = 0
    _setIO({ quarters: async () => { reads++; return QUARTERS }, estimates: async () => EST, rows: async () => ROWS, now: () => 0 })
    await factSheet('acme', '2026-12-16'); await factSheet('ACME', '2026-12-16')
    assert.equal(reads, 1)
    const kinds = { company: { reports: true }, sector: {} }
    const m = await sheetLinesOf([{ code: 'C_ACME', kind: 'company', facts: { symbol: 'ACME' } }, { code: 'S_10', kind: 'sector' }], '2026-12-16', kinds)
    assert.deepEqual([...m.keys()], ['C_ACME'])
    _setIO({ quarters: async () => { throw new Error('down') } })
    assert.equal(await factSheet('ACME', '2026-12-16'), null)
})
