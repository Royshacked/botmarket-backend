// THE COMPANY TRIAGE (services/situation/companyTriage.js; situation-network-layers.md §8.5 5): one cheap call over the
// week's surprises, at most 20, with their evidence; every verdict kept on the week's flags.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickItems, filingExcerpt, headlineLines, triagePrompt, readVerdicts, readCauses, triageWeek, _setDeps, TRIAGE_MAX } from '../../services/situation/companyTriage.js'

const item = (symbol, kind, extra = {}) => ({ symbol, name: `${symbol} Inc`, basket: 'sub_industry:15103020', kind, day: '2026-11-24', why: `${kind} why`, ...extra })

test('pickItems keeps the first 20 in the flags\' order and counts the rest', () => {
    const list = Array.from({ length: 28 }, (_, i) => item(`S${i}`, 'move'))
    const p = pickItems(list)
    assert.equal(p.items.length, TRIAGE_MAX)
    assert.equal(p.items[0].symbol, 'S0')
    assert.equal(p.cut, 8)
    assert.deepEqual(pickItems(undefined), { items: [], cut: 0 })
})

test('filingExcerpt starts at the item heading that has text after it; headlineLines newest first, five at most', () => {
    const text = 'FORM 8-K ... Item 1.02 Termination of a Material Definitive Agreement. On November 20, 2026 the Company ended its reinsurance agreement with Citizens. ' + 'x'.repeat(300)
    assert.match(filingExcerpt(text, '1.02'), /^Item 1\.02 Termination/)
    assert.match(filingExcerpt('no headings here', '1.02'), /^no headings/)
    const rows = Array.from({ length: 7 }, (_, i) => ({ title: `T${i}`, publishedDate: `2026-11-2${i} 10:00:00`, publisher: 'Reuters' }))
    const h = headlineLines([...rows, { title: null }])
    assert.equal(h.length, 5)
    assert.equal(h[0], '2026-11-26 · Reuters: T6')
})

test('triagePrompt numbers each item with its industry, evidence and the filing\'s words', () => {
    const p = triagePrompt('2026-11-27', [item('HCI', 'first_item', { item: '1.02', headlines: ['2026-11-24 · PR: HCI ends deal'], excerpt: 'Item 1.02 ...' }), item('CLW', 'insider_first')], new Map([['sub_industry:15103020', 'Paper Packaging']]))
    assert.match(p, /1\. HCI HCI Inc — industry: Paper Packaging — first_item 1\.02 \(agreement ended\) on 2026-11-24/)
    assert.match(p, /the filing says: "Item 1\.02 \.\.\."/)
    assert.match(p, /2\. CLW .*\n {3}headlines this week: none found/)
})

test('readCauses keeps only the symbols asked about, the search\'s own links, dates in the window', () => {
    const text = ['2026-11-21 | https://a.com/1 | Reuters | SNEX | a trading loss was disclosed.',
        '2026-11-22 | https://a.com/1 | Reuters | TROX | a plant was idled.',
        '2026-10-01 | https://a.com/2 | WSJ | BRBR | too early.',
        '2026-11-21 | https://a.com/3 | WSJ | ZZZZ | not asked.'].join('\n')
    const c = readCauses(text, [{ url: 'https://a.com/1' }, { url: 'https://a.com/2' }, { url: 'https://a.com/3' }], ['SNEX', 'TROX', 'BRBR'], '2026-11-13', '2026-11-27')
    assert.deepEqual([...c.keys()], ['SNEX', 'TROX'])
    assert.match(c.get('TROX')[0], /a plant was idled/)
})

test('readVerdicts: one verdict an item; an unanswered item is not passed and says so', () => {
    const items = [item('A', 'move'), item('B', 'eps_far')]
    const v = readVerdicts({ verdicts: [{ n: 1, pass: true, beyond: true, why: 'a supplier to many' }, { n: 7, pass: true, beyond: false, why: 'stray' }] }, items)
    assert.deepEqual(v.map(x => [x.symbol, x.pass, x.beyond, x.unanswered ?? false]), [['A', true, true, false], ['B', false, false, true]])
})

test('triageWeek reads the evidence, makes one call, keeps every verdict on the week; a week triaged is not called again', async () => {
    const flags = { _id: '2026-11-23', as_of: '2026-11-27', surprising: [item('HCI', 'first_item', { item: '1.02' }), item('CLW', 'insider_first'), item('BAD', 'move')] }
    let calls = 0, saved = null, prompt = '', searchedFor = ''
    _setDeps({
        flags: async () => (saved ? { ...flags, triage: saved } : flags),
        news: async (s) => { if (s === 'BAD') throw new Error('FMP 429'); return [{ title: `${s} news`, publishedDate: '2026-11-25' }] },
        filing: async () => ({ url: 'u', text: 'Item 1.02 Termination. The Company ended its agreement. ' + 'y'.repeat(300) }),
        names: async () => new Map(), payer: async () => null, system: () => 'SYSTEM', moversSystem: () => 'MOVERS',
        search: async (a) => { searchedFor = a.user; return { text: '2026-11-21 | https://x.com/bad | Reuters | BAD | a short seller published a report.\n2026-11-21 | https://made.up/ | Blog | BAD | invented', results: [{ url: 'https://x.com/bad' }] } },
        call: async (a) => { calls++; prompt = a.user; a.onUsage({ input_tokens: 1000, output_tokens: 200 }, 'claude-sonnet-5-5'); return { data: { verdicts: [{ n: 1, pass: true, beyond: false, why: 'loses its reinsurer' }, { n: 2, pass: false, beyond: false, why: 'routine' }, { n: 3, pass: false, beyond: false, why: 'no evidence' }] } } },
        db: async () => ({ collection: () => ({ updateOne: async (q, u) => { saved = u.$set.triage } }) }),
    })
    const r = await triageWeek()
    assert.deepEqual([r.ok, r.read, r.passed, calls], [true, 3, 1, 1])
    assert.match(prompt, /the filing says: "Item 1\.02 Termination/)
    assert.deepEqual(r.gaps, ['BAD headlines: FMP 429'])
    assert.ok(r.cost_usd > 0)
    assert.match(searchedFor, /- BAD /, 'the move with no headline was searched')
    assert.doesNotMatch(searchedFor, /HCI|CLW/, 'only moves')
    assert.match(prompt, /the web says:\n {3}- 2026-11-21 · Reuters: a short seller published a report\. \(https:\/\/x\.com\/bad\)/)
    assert.doesNotMatch(prompt, /invented/, 'a link the search never returned is dropped')
    assert.deepEqual([r.searched, r.explained], [1, 1])
    assert.equal(r.verdicts[2].web.length, 1, 'the cause is kept with the verdict')
    const again = await triageWeek()
    assert.deepEqual([again.already, calls], [true, 1])
})

test('triageWeek: a failed call stores nothing; no surprises, no call', async () => {
    let saved = false
    _setDeps({ flags: async () => ({ _id: 'w', as_of: '2026-11-27', surprising: [item('A', 'move')] }), news: async () => [], names: async () => new Map(), payer: async () => null, system: () => 'S',
        search: async () => { throw new Error('search down') },
        call: async () => { throw new Error('overloaded') }, db: async () => ({ collection: () => ({ updateOne: async () => { saved = true } }) }) })
    const r = await triageWeek()
    assert.equal(r.ok, false)
    assert.equal(saved, false)
    let called = false
    _setDeps({ flags: async () => ({ _id: 'w', as_of: '2026-11-27', surprising: [] }), call: async () => { called = true } })
    const e = await triageWeek()
    assert.deepEqual([e.ok, e.read, called, saved], [true, 0, false, true])
})
