import { test } from 'node:test'
import assert from 'node:assert/strict'
import { awardsIn, policy, news, defense, _setDeps, POLICY_TERMS } from '../../services/situation/intake.js'

// The situation network's intake readers (services/situation/intake.js) — Echo's until he was deleted, 2026-11-30.

test('defense awards of $500M and up, one paragraph each', () => {
    const t = '<div><p>CONTRACTS FOR NOV. 18, 2026. The Department announced $9,000,000,000 in awards today.</p>'
        + '<p>Lockheed Martin Corp., Fort Worth, Texas, is awarded $1,234,567,890 for F-35 sustainment.</p><p>Small Co., Dayton, Ohio, is awarded $4,500,000 for parts.</p>'
        + '<p>General Dynamics Electric Boat, Groton, Connecticut, has been awarded a $750,000,000 modification.</p></div>'
    const a = awardsIn(t)
    assert.deepEqual(a.map(x => x.usd), [1234567890, 750000000])
    assert.match(a[0].text, /^Lockheed Martin/)
})

test('policy: the Federal Register by term, each document once, a failing term skipped', async () => {
    const asked = []
    _setDeps({
        http: async (url) => {
            asked.push(url)
            if (url.includes('sanctions')) throw new Error('down')
            return { results: [{ document_number: 'a1', publication_date: '2026-11-19', title: 'Remote Access to Advanced Semiconductors', type: 'Rule', agencies: [{ name: 'BIS' }], abstract: 'x', html_url: 'u' }] }
        },
    })
    const r = await policy(new Date('2026-11-19T12:00:00Z'), { days: 7, terms: ['tariff', 'sanctions', 'subsidy'] })
    assert.equal(asked.length, 3)
    assert.match(decodeURIComponent(asked[0]), /publication_date\]\[gte\]=2026-11-12/)
    assert.deepEqual(r.map(x => x.key), ['fr|a1'], 'the same document under two terms is one row')
    assert.equal(r[0].source, 'Federal Register')
    assert.match(r[0].text, /^Rule\. BIS\. x/)
    assert.deepEqual(POLICY_TERMS, ['tariff', 'export controls', 'sanctions', 'subsidy', 'critical minerals'])
})

test('news: pages until the window is covered, nothing older kept', async () => {
    const pages = [[{ publishedDate: '2026-11-19 10:00', title: 'A', text: 't', url: 'ua' }, { publishedDate: '2026-11-18 09:00', title: 'B', text: 't' }],
        [{ publishedDate: '2026-11-17 09:00', title: 'C', text: 't', url: 'uc' }, { publishedDate: '2026-11-10 09:00', title: 'old', text: 't' }],
        [{ publishedDate: '2026-11-09', title: 'never read' }]]
    const read = []
    _setDeps({ fmp: async (path) => { const p = Number(/page=(\d+)/.exec(path)[1]); read.push(p); return pages[p] ?? [] } })
    const r = await news(new Date('2026-11-19T12:00:00Z'), { days: 3, pages: 10 })
    assert.deepEqual(read, [0, 1], 'page 1 reached back past the window — no third page')
    assert.deepEqual(r.map(x => x.title), ['A', 'B', 'C'])
    assert.equal(r[1].key, 'news|B', 'no URL: keyed by the title')
    _setDeps({ fmp: async () => { throw new Error('down') } })
    assert.deepEqual(await news(new Date('2026-11-19T12:00:00Z')), [])
})

test('defense: the RSS items inside three days, each page\'s awards', async () => {
    _setDeps({
        http: async (url) => (url.includes('RSS')
            ? '<item><title>Contracts</title><link> https://d/1 </link><pubDate>Wed, 18 Nov 2026 22:00:00 GMT</pubDate></item><item><title>Old</title><link>https://d/0</link><pubDate>Mon, 02 Nov 2026 22:00:00 GMT</pubDate></item>'
            : '<p>Lockheed Martin Corp. is awarded $1,234,567,890 for F-35 sustainment.</p>'),
    })
    const r = await defense(new Date('2026-11-19T12:00:00Z'))
    assert.deepEqual(r.map(x => [x.key, x.date, x.title]), [['dod|https://d/1|0', '2026-11-18', 'Defense award of $1.23B (2026-11-18)']])
})
