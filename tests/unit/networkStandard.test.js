import { test } from 'node:test'
import assert from 'node:assert/strict'
import { surpriseRecord, reportDates, earningsQuestions, ensureStandard, pathBand, MATCH_BAND } from '../../services/network/standard.js'
import { RECORDS } from '../../services/network/records.js'

const ROWS = [
    { date: '2027-02-20', epsActual: null, epsEstimated: 1.5 },
    { date: '2026-11-15', epsActual: 1.6, epsEstimated: 1.4 },
    { date: '2026-08-15', epsActual: 1.4, epsEstimated: 1.39 },
    { date: '2026-05-15', epsActual: 1.0, epsEstimated: 1.2 },
    { date: '2026-02-15', epsActual: 1.3, epsEstimated: 1.1 },
]

test('the record against the Street: beat / match / miss within the band (or a cent)', () => {
    assert.equal(MATCH_BAND, 0.02)
    assert.deepEqual(surpriseRecord(ROWS), { beat: 2, match: 1, miss: 1, n: 4 })
    assert.deepEqual(surpriseRecord([]), { beat: 0, match: 0, miss: 0, n: 0 })
})

test('the reports in the span: the known date set, then one a quarter apart, assessed', () => {
    const d = reportDates(ROWS, { today: '2026-12-14', until: '2027-12-14' })
    assert.deepEqual(d[0], { on: '2027-02-20', set: true, estimate: 1.5 })
    assert.ok(d.slice(1).every(r => !r.set && r.estimate === null))
    assert.equal(d.length, 4, 'Feb, then May, Aug, Nov')
    assert.ok(d.every(r => r.on > '2026-12-14' && r.on <= '2027-12-14'))
})

const SHEET = { quarters: [{ yoy: 0.3 }, { yoy: 0.25 }], next: { on: '2027-02-20', yoy: 0.2 }, path: [{ fy: '2027-03-31', growth: 0.2 }, { fy: '2028-03-31', growth: 0.1 }] }

test('every report gets a growth question against the Street\'s path; only the next one its EPS and guidance', () => {
    const all = earningsQuestions('acme', ROWS, { today: '2026-12-14', span: 6, sheet: SHEET })
    assert.deepEqual(all.map(q => q.driver.split(':')[2]), ['growth', 'eps', 'guidance', 'growth'], 'February (set): all three; May (assessed): its growth only')
    const [growth, eps, guide, later] = all
    assert.match(growth.text, /^In the results ACME reports on 2027-02-20, will its revenue grow on the year faster than \+23%, between \+17% and \+23% \(about the Street's estimate for this report, \+20%\), or slower than \+17%\?$/)
    assert.match(growth.today, /grew \+30%, \+25% on the year in its last reports/)
    assert.equal(growth.as_today, 'on_path')
    assert.deepEqual(growth.answers.map(a => [a.key, a.moves, a.size]), [['faster', 'up', 'medium'], ['on_path', 'none', 'none'], ['slower', 'down', 'medium']])
    assert.match(later.text, /around 2027-05-22 \(a quarter after/); assert.match(later.text, /about the Street's path for its fiscal year, \+10%/)
    assert.equal(later.date, 'assessed')
    assert.match(eps.text, /^In the results ACME reports on 2027-02-20, will its EPS beat, match or miss the Street's estimate \(the Street expects \$1\.5\)\?$/)
    assert.equal(eps.date, 'set'); assert.equal(eps.by, '2027-02-21'); assert.equal(eps.as_today, 'match')
    assert.match(eps.today, /beat the Street's EPS 2 times, matched it 1 and missed it 1/)
    assert.deepEqual(guide.answers.map(a => [a.key, a.moves, a.size]), [['raise', 'up', 'medium'], ['keep', 'none', 'none'], ['cut', 'down', 'medium']])
    for (const q of all) {
        const { report, ...rest } = q
        assert.ok(report)
        const rec = { ...rest, id: 'q_x', entity: 'C_ACME', asked_week: '2026-12-12', status: 'open', answered: null, event: 'q_x' }
        assert.equal(RECORDS.question.check(rec), null, 'a valid network question')
    }
    assert.deepEqual(earningsQuestions('acme', ROWS, { today: '2026-12-14', span: 6 }).map(q => q.driver.split(':')[2]), ['eps', 'guidance'], 'no numbers: no growth questions')
})

test('the band around the Street\'s growth: 3 points, or 15% of it when wider', () => {
    assert.deepEqual(pathBand(0.1).map(x => +x.toFixed(3)), [0.07, 0.13])
    assert.deepEqual(pathBand(0.8).map(x => +x.toFixed(3)), [0.68, 0.92])
    assert.deepEqual(pathBand(-0.2).map(x => +x.toFixed(3)), [-0.23, -0.17])
})

test('ensureStandard: writes what is missing, priced by the odds step; a report already asked is not asked again', async () => {
    const saved = []
    const existing = { id: 'q_old', entity: 'C_ACME', status: 'open', driver: 'standard:earnings:eps:2027-02-18', by: '2027-02-19' }
    const deps = {
        now: () => new Date('2026-12-14T12:00:00Z'),
        rows: async () => ROWS, sheet: async () => SHEET,
        read: async (record, f) => record === 'entity' ? [{ code: 'C_ACME', kind: 'company', name: 'Acme' }]
            : record === 'state' ? [{ entity: 'C_ACME', week: '2026-12-12' }]
            : record === 'question' ? [existing] : [],
        oddsEntity: async (e, week, { questions }) => ({ ok: true, cost_usd: 0.01, odds: questions.map(q => ({ question: q.id, week, p: Object.fromEntries(q.answers.map((a, i) => [a.key, i === 0 ? 0.5 : 0.25])), base_rate: 'record', runs: 1, model: 'm', run: null })) }),
        save: async (record, docs) => { saved.push([record, docs]) },
    }
    const r = await ensureStandard('ACME', {}, deps)
    assert.ok(r.ok, r.reason)
    const qs = saved.find(([k]) => k === 'question')[1]
    assert.ok(!qs.some(q => q.driver === 'standard:earnings:eps:2027-02-20'), 'February\'s EPS question is already open')
    assert.ok(qs.some(q => q.driver === 'standard:earnings:guidance:2027-02-20'), 'its guidance question is not: written')
    assert.ok(qs.every(q => q.entity === 'C_ACME' && q.asked_week === '2026-12-12' && q.by_writer === 'standard'))
    assert.equal(saved.find(([k]) => k === 'odds')[1].length, qs.length)
    assert.equal(r.written, qs.length); assert.equal(r.cost_usd, 0.01)
    // Nothing missing: nothing written, no model.
    const again = await ensureStandard('ACME', {}, { ...deps, read: async (record) => record === 'question' ? [existing, ...qs] : deps.read(record) })
    assert.equal(again.written, 0)
})

test('ensureStandard: a standard question the set no longer writes is dropped, unless its day has come', async () => {
    const saved = []
    const old = (id, driver, by) => ({ id, entity: 'C_ACME', status: 'open', driver, by, answers: [] })
    const open = [old('q_eps_may', 'standard:earnings:eps:2027-05-22', '2027-06-05'), old('q_eps_feb', 'standard:earnings:eps:2027-02-20', '2027-02-21'),
        old('q_due', 'standard:earnings:guidance:2026-12-01', '2026-12-02'), old('q_growth', 'standard:earnings:growth:2027-05-22', '2027-06-05'), { id: 'q_mine', entity: 'C_ACME', status: 'open', driver: 'demand', by: '2027-06-01' }]
    const deps = {
        now: () => new Date('2026-12-14T12:00:00Z'), rows: async () => ROWS, sheet: async () => null,
        read: async (record) => record === 'entity' ? [{ code: 'C_ACME', kind: 'company', name: 'Acme' }] : record === 'state' ? [{ entity: 'C_ACME', week: '2026-12-12' }] : record === 'question' ? open : [],
        oddsEntity: async (e, week, { questions }) => ({ ok: true, cost_usd: 0, odds: questions.map(q => ({ question: q.id, week, p: Object.fromEntries(q.answers.map((a, i) => [a.key, i === 0 ? 0.5 : 0.25])), base_rate: 'r', runs: 1, model: 'm', run: null })) }),
        save: async (record, docs, meta) => { saved.push([record, docs, meta]) },
    }
    const r = await ensureStandard('ACME', {}, deps)
    assert.equal(r.retired, 1)
    const dropped = saved.find(([k, , m]) => k === 'question' && /no longer written/.test(m.why))[1]
    assert.deepEqual(dropped.map(q => [q.id, q.status]), [['q_eps_may', 'dropped']], 'May\'s EPS is no longer asked; February\'s is; a due one, a growth one (its numbers not read now) and a question of its own stay')
    const dry = await ensureStandard('ACME', { apply: false }, { ...deps, save: async () => { throw new Error('a dry run writes') } })
    assert.equal(dry.retired, 1)
})
