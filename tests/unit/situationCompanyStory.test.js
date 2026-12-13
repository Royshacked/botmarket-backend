// A COMPANY'S STORY (services/situation/companyStory.js; forecast-view.md §2b; Roy 2026-12-03: "what can develop for the
// good and what can develop for the bad"): the paths that lift or sink a company from its parts' questions and the main
// branches mapped onto it, and the weekly written story built from them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companyPaths, storyPrompt, writeStories, _setDeps } from '../../services/situation/companyStory.js'

const AS_OF = '2026-12-03'
const fx = (code, direction, bucket = 'medium', why = 'w', starts = 'now') => ({ code, direction, bucket, why, starts, lasts: 'quarters' })
const node = (node_id, question, options, over = {}) => ({ node_id, question, status: 'live', resolve_by: '2027-03-05', options, ...over })
const opt = (key, label, p, effects = [], signpost = null) => ({ key, label, p, effects, signpost })

const MAIN = [node('m1', 'Does the US fund a national quantum program above $2B by June 30, 2027?', [opt('yes', 'Yes', 0.4), opt('no', 'No', 0.6)])]
const PARTS = [
    { key: 'theme:T_q', name: 'Quantum computing', why: 'THE OPENING: the THEME', picked: [{ symbol: 'QUBT', exposure: 'theme exposure' }, { symbol: 'IONQ', exposure: 'x' }],
        network: [{ node_id: 'm1', option: 'yes', effects: [fx('C_QUBT', 'up', 'large', 'federal money flows to small quantum firms', 'months')] }] },
    { key: 'co:QUBT', name: 'Quantum Computing Inc', why: 'A USER asked: what can make QUBT go up', picked: [{ symbol: 'QUBT', exposure: 'its own story' }], network: [] },
]
const CNODES = [
    node('c1', 'Does QUBT report quarterly revenue above $1.0M?', [opt('above', 'Above $1.0M', 0.55, [fx('C_QUBT', 'up', 'small', 'shows traction')], 'revenue above $1M'), opt('below', '$1.0M or below', 0.45, [fx('C_QUBT', 'down', 'small', 'little traction')])], { part: 'co:QUBT' }),
    node('c2', 'Does QUBT raise equity above $100M?', [opt('yes', 'Yes', 0.5, [fx('C_QUBT', 'down', 'medium', 'dilution')]), opt('no', 'No', 0.5)], { part: 'co:QUBT', given: { node_id: 'm1', option: 'no' } }),
    node('c3', 'Does IONQ win a DARPA contract?', [opt('yes', 'Yes', 0.3, [fx('C_IONQ', 'up')]), opt('no', 'No', 0.7)], { part: 'theme:T_q' }),
    node('c4', 'Gone question', [opt('a', 'A', 1, [fx('C_QUBT', 'up', 'large')])], { part: 'co:QUBT', status: 'resolved' }),
    node('c5', 'Another part\'s question', [opt('a', 'A', 1, [fx('C_QUBT', 'up', 'large')])], { part: 'ind:other' }),
]

test('companyPaths: the parts\' questions and the main branches mapped on, split up / down, likeliest × largest first; chance through the branch above', () => {
    const s = companyPaths('qubt', { parts: PARTS, cnodes: CNODES, headNodes: MAIN, asOf: AS_OF })
    assert.equal(s.symbol, 'QUBT')
    // Up: the main branch (40% × large = 1.2) before the revenue answer (55% × small = 0.55).
    assert.deepEqual(s.up.map(l => [l.node_id, l.answer, l.source]), [['m1', 'Yes', 'network'], ['c1', 'Above $1.0M', 'company']])
    assert.equal(s.up[0].why, 'federal money flows to small quantum firms')
    assert.equal(s.up[1].watch, 'revenue above $1M')
    // Down: the equity raise hangs under "no program" (60%) → 0.6 × 0.5 = 30%, said with its branch.
    const raise = s.down.find(l => l.node_id === 'c2')
    assert.ok(Math.abs(raise.p - 0.3) < 1e-9)
    assert.match(raise.under, /^if "Does the US fund a national quantum program/)
    assert.deepEqual(s.down.map(l => l.node_id), ['c2', 'c1'], '0.3 × medium before 0.45 × small')
    assert.ok(!s.up.concat(s.down).some(l => ['c3', 'c4', 'c5'].includes(l.node_id)), 'another company\'s, an answered one, a part that did not pick it: left out')
    assert.deepEqual(s.questions.map(q => q.node_id).sort(), ['c1', 'c2', 'm1'])
    assert.deepEqual(s.about.map(a => [a.part, a.exposure]), [['co:QUBT', 'its own story'], ['theme:T_q', 'theme exposure']], 'its own part first')
    assert.deepEqual(companyPaths('NOPE', { parts: PARTS, cnodes: CNODES, headNodes: MAIN }), { symbol: 'NOPE', about: [], up: [], down: [], questions: [] })
})

test('storyPrompt: each company\'s lift and sink lines with chance, size, timing, date and why; an empty side said', () => {
    const s = companyPaths('QUBT', { parts: PARTS, cnodes: CNODES, headNodes: MAIN, asOf: AS_OF })
    const p = storyPrompt(PARTS[1], [s, { symbol: 'IONQ', about: [], up: [], down: [] }], AS_OF)
    assert.match(p, /^AS-OF DATE: 2026-12-03\. THE PART: co:QUBT \(Quantum Computing Inc\)\./)
    assert.match(p, /COMPANY QUBT — exposure: its own story\n {2}WHAT COULD LIFT IT:\n {2}- "Does the US fund[^\n]*→ Yes \(40%; large, [^\n]*decided by 2027-03-05\): federal money/)
    assert.match(p, /\(if "Does the US fund[^)]*→ No\) "Does QUBT raise equity above \$100M\?" → Yes \(30%; medium/)
    assert.match(p, /COMPANY IONQ\n {2}WHAT COULD LIFT IT:\n {2}- \(nothing the network asks\)/)
})

test('writeStories: one call a part for the companies with paths; the answer kept by ticker (a C_ code read as one); no path → no call; a failure said, never thrown', async () => {
    let asked = null
    _setDeps({ system: () => 'S', call: async (a) => { asked = a; return { data: { stories: [{ symbol: 'C_QUBT', text: 'QUBT is a small quantum firm.' }, { symbol: 'ZZZ', text: 'not asked' }] } } } })
    const r = await writeStories(PARTS[1], CNODES.filter(n => n.part === 'co:QUBT'), { nodes: MAIN }, AS_OF)
    assert.deepEqual(r, { ok: true, stories: { QUBT: { text: 'QUBT is a small quantum firm.', on: AS_OF } } })
    assert.match(asked.user, /COMPANY QUBT/)
    let calls = 0
    _setDeps({ call: async () => { calls++; return { data: { stories: [] } } } })
    const none = await writeStories({ key: 'co:X', picked: [{ symbol: 'X' }] }, [], { nodes: [] }, AS_OF)
    assert.deepEqual([none.ok, calls], [true, 0])
    _setDeps({ call: async () => { throw new Error('boom') } })
    const bad = await writeStories(PARTS[1], CNODES, { nodes: MAIN }, AS_OF)
    assert.deepEqual([bad.ok, bad.reason], [false, 'boom'])
})

test('companyStory: the story on the company\'s read — its own part\'s written text first, the lists, the questions; null with no part', async () => {
    const { companyStory } = await import('../../services/situation/forecast.js')
    const view = { symbol: 'QUBT', as_of: AS_OF, run_id: 'r1', company: null, industries: [], themes: [] }
    const d = {
        latest: async () => ({ run_id: 'r1' }), read: async () => ({ run: { as_of: AS_OF }, nodes: MAIN, industries: [] }), view: async () => view, head: async () => ({ companies: new Map() }),
        profile: async () => null, rowLines: async () => null, trade: async () => null,
        companyParts: async () => ({ parts: [{ ...PARTS[0], stories: { QUBT: { text: 'theme text', on: '2026-11-30' } } }, { ...PARTS[1], stories: { QUBT: { text: 'own text', on: AS_OF } } }], cnodes: CNODES }),
    }
    const s = await companyStory('QUBT', d)
    assert.deepEqual([s.story.text, s.story.written_on], ['own text', AS_OF])
    assert.equal(s.story.up[0].node_id, 'm1')
    assert.equal(s.story.questions.length, 3)
    const none = await companyStory('QUBT', { ...d, companyParts: async () => ({ parts: [], cnodes: [] }) })
    assert.equal(none.story, null)
    const failed = await companyStory('QUBT', { ...d, companyParts: async () => { throw new Error('down') } })
    assert.equal(failed.story, null, 'a failed read leaves the rest of the page')
})

test('companyStory: the house\'s setups on the LIVE trade only; none on another trade; a failed read is none', async () => {
    const { companyStory } = await import('../../services/situation/forecast.js')
    const view = { symbol: 'QUBT', as_of: AS_OF, run_id: 'r1', company: null, industries: [], themes: [] }
    const trade = { id: 't1', symbol: 'QUBT', made_at: '2026-12-01T00:00:00Z', has_trade: true, why: 'w', horizons: [{ key: 'h1', ends_on: '2027-03-31', verdict: 'buy', pt: 20 }] }
    const doc = { trade_id: 't1', made_at: '2026-12-06T00:00:00Z', horizons: [{ key: 'h1', ends_on: '2027-03-31', side: 'long', setup: true, why: 'buy the dip', relation: null,
        scenarios: [{ id: 'A', label: 'the dip', entry: { id: 'E1', kind: 'limit', price: 15 }, stop: { id: 'S1', price: 13, chart: 'day' }, targets: [{ id: 'T1', price: 20, rr: 2.5 }], when: { kind: 'now' }, valid_until: '2027-03-31', odds: { fill: 0.5, target_first: 0.5, stop_first: 0.5 }, ev: 0.75 }],
        questions: [{ id: 'q1' }], blind: { id: 'blind' } }] }
    const d = {
        latest: async () => ({ run_id: 'r1' }), read: async () => ({ run: { as_of: AS_OF }, nodes: MAIN, industries: [] }), view: async () => view, head: async () => ({ companies: new Map() }),
        profile: async () => null, rowLines: async () => null, trade: async () => trade, setups: async () => doc, companyParts: async () => ({ parts: [], cnodes: [] }),
    }
    const s = await companyStory('QUBT', d)
    const sc = s.setups.horizons[0].scenarios[0]
    assert.deepEqual([sc.entry.price, sc.stop, sc.targets, sc.rr], [15, 13, [20], 2.5])
    assert.equal('chance' in sc, false)
    assert.ok('odds' in sc, 'odds shown again, win / lose (Roy, 2026-12-13 — network-ui.md 12)')
    assert.equal(JSON.stringify(s.setups).includes('E1') || JSON.stringify(s.setups).includes('q1') || JSON.stringify(s.setups).includes('blind') || JSON.stringify(s.setups).includes('"ev"'), false, 'no machinery')
    assert.equal((await companyStory('QUBT', { ...d, setups: async () => ({ ...doc, trade_id: 'old' }) })).setups, null)
    assert.equal((await companyStory('QUBT', { ...d, setups: async () => { throw new Error('down') } })).setups, null)
    assert.equal((await companyStory('QUBT', { ...d, trade: async () => null })).setups, null)
})
