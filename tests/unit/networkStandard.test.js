import { test } from 'node:test'
import assert from 'node:assert/strict'
import { surpriseRecord, reportDates, earningsQuestions, ensureStandard, MATCH_BAND } from '../../services/network/standard.js'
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

test('each report gets an EPS question and a guidance question, in the network\'s shape', () => {
    const all = earningsQuestions('acme', ROWS, { today: '2026-12-14', span: 6 })
    assert.equal(all.length, 4, 'February (set) and May (assessed), two each')
    assert.equal(all[2].date, 'assessed'); assert.match(all[2].text, /around 2027-05-22 \(a quarter after/)
    const qs = all.slice(0, 2), [eps, guide] = qs
    assert.match(eps.text, /^In the results ACME reports on 2027-02-20, will its EPS beat, match or miss the Street's estimate \(the Street expects \$1\.5\)\?$/)
    assert.equal(eps.date, 'set'); assert.equal(eps.by, '2027-02-21'); assert.equal(eps.as_today, 'match')
    assert.match(eps.today, /beat the Street's EPS 2 times, matched it 1 and missed it 1/)
    assert.deepEqual(guide.answers.map(a => [a.key, a.moves, a.size]), [['raise', 'up', 'medium'], ['keep', 'none', 'none'], ['cut', 'down', 'medium']])
    for (const q of qs) {
        const { report, ...rest } = q
        assert.equal(report, '2027-02-20')
        const rec = { ...rest, id: 'q_x', entity: 'C_ACME', asked_week: '2026-12-12', status: 'open', answered: null, event: 'q_x' }
        assert.equal(RECORDS.question.check(rec), null, 'a valid network question')
    }
})

test('ensureStandard: writes what is missing, priced by the odds step; a report already asked is not asked again', async () => {
    const saved = []
    const existing = { id: 'q_old', entity: 'C_ACME', status: 'open', driver: 'standard:earnings:eps:2027-02-18', by: '2027-02-19' }
    const deps = {
        now: () => new Date('2026-12-14T12:00:00Z'),
        rows: async () => ROWS,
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
