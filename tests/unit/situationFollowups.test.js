// FOLLOW-UPS — ONE RULE FOR EVERY OWNER (services/situation/followups.js; one-source.md §2.6, build step 5): every live
// answer at 20%+, under the depth limit, has a follow-up or an `ends`; one with neither is its owner's gap — in the event
// register for Prometheus and Proteus, a wake; their hand-ins refused while one is open.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openBranches, depthOf, FOLLOW_UP_MIN_P, MAX_DEPTH } from '../../services/situation/followups.js'
import { FOLLOW_UP_MIN_P as OUTCOMES_MIN_P } from '../../services/situation/outcomes.js'
import { MAX_DEPTH as GROW_DEPTH } from '../../services/situation/grow.js'
import { eventRegister, prometheusWakes, proteusWakes } from '../../services/situation/events.js'
import { checkQuestion, questionBook, writeEnds } from '../../services/prometheus/questions.js'
import { followRefusal, followText } from '../../services/prometheus/run.js'
import { _setParams } from '../../services/situation/calibration.js'

const TODAY = '2026-12-07'
const n = (node_id, options, over = {}) => ({ node_id, status: 'live', question: `${node_id}?`, options: options.map(([key, p, ends]) => ({ key, label: key, p, ...(ends ? { ends } : {}) })), ...over })

test('one constant each: the main network, the review and every owner read the same floor and depth', () => {
    assert.equal(OUTCOMES_MIN_P, FOLLOW_UP_MIN_P)
    assert.equal(GROW_DEPTH, MAX_DEPTH)
})

test('openBranches: an answer at 20%+ with no live follow-up and no ends is open; dormant, low, ended, held or too deep are not', () => {
    const a = n('a', [['yes', 0.5], ['no', 0.3, 'nothing follows'], ['maybe', 0.15], ['odd', 0.05]])
    const b = n('b', [['up', 0.6], ['down', 0.4]], { given: { node_id: 'a', option: 'yes' } })
    const c = n('c', [['x', 0.5], ['y', 0.5]], { given: { node_id: 'b', option: 'up' } })
    const d = n('d', [['p', 0.5], ['q', 0.5]], { given: { node_id: 'c', option: 'x' } })
    const all = [a, b, c, d]
    assert.deepEqual([depthOf(a, new Map(all.map(x => [x.node_id, x]))), depthOf(d, new Map(all.map(x => [x.node_id, x])))], [1, 4])
    const open = openBranches(all).map(o => `${o.node_id}.${o.option}`)
    assert.deepEqual(open, ['b.down', 'c.y'], 'a.yes held by b, a.no ended, a.maybe under 20%, b.up held, d at the depth limit')
    assert.deepEqual(openBranches(all, { ends: new Map([['b|down', 'why']]) }).map(o => o.node_id), ['c'], 'an end being written now counts')
    assert.deepEqual(openBranches([n('z', [['a', 0.5], ['b', 0.5]], { status: 'resolved' })]), [], 'only live questions')
    const dead = { ...b, status: 'dropped' }
    assert.ok(openBranches([a, dead]).some(o => o.node_id === 'a' && o.option === 'yes'), 'a dropped follow-up holds nothing')
    assert.deepEqual(openBranches([n('m', [['a', 0.6], ['b', 0.4]], { by: 'network' })], { by: 'prometheus' }), [], 'an owner\'s only')
    assert.deepEqual(openBranches([{ ...n('w', [['a', 0.6], ['b', 0.4]]), options: [{ key: 'a', p: 0.6, dormant: true }, { key: 'b', p: 0.4, ends: 'e' }] }]), [])
})

test('the register: an owner\'s open branches are his gaps and wake him — Prometheus\'s and Proteus\'s; an event gap goes first', () => {
    const trades = [{ symbol: 'ACME', id: 't', questions: [] }, { symbol: 'BETA', id: 't2', questions: [] }]
    const cnodes = [
        n('p1', [['yes', 0.7], ['no', 0.3, 'the trade ends']], { by: 'prometheus', part: 'pro:ACME' }),
        n('p2', [['yes', 0.5], ['no', 0.5]], { by: 'prometheus', part: 'pro:ACME', given: { node_id: 'p1', option: 'yes' } }),
        n('c1', [['a', 0.9], ['b', 0.1]], { by: 'network', part: 'ind:x' }),
        n('p9', [['yes', 0.5], ['no', 0.5]], { by: 'prometheus', part: 'pro:GONE' }),
    ]
    const mine = [n('h1', [['up', 0.6, 'e'], ['within', 0.3], ['down', 0.1]], { by: 'proteus', part: 'pro:BETA' })]
    const r = eventRegister({ trades, cnodes, mine, today: TODAY })
    assert.deepEqual(r.follow.map(f => `${f.owner}:${f.symbol}:${f.node_id}.${f.option}`), ['prometheus:ACME:p2.yes', 'prometheus:ACME:p2.no', 'proteus:BETA:h1.within'], 'p1 held and ended; c1 not an owner\'s; GONE not covered')
    assert.deepEqual(r.counts.open_branches, { prometheus: 2, proteus: 1 })
    const w = prometheusWakes(r).get('ACME')
    assert.equal(w.kind, 'follow_up_gap')
    assert.equal(w.branch, 'p2|yes')
    assert.match(w.detail, /^no follow-up and no end under: "p2\?" → yes; "p2\?" → no$/)
    assert.equal(proteusWakes(r).get('BETA').kind, 'follow_up_gap')
    // An unasked event of the same name wakes first (outside the caps); the follow-up waits for its own wake.
    const ev = prometheusWakes({ ...r, company: [{ symbol: 'ACME', kind: 'event', what: 'the deal', date: '2027-01-10', dated: true, gaps: [{ owner: 'prometheus' }] }] })
    assert.equal(ev.get('ACME').kind, 'event_unasked')
})

const Q = (over = {}) => checkQuestion({
    question: "Does the FDA approve Acme's lead drug by 2027-06-30?", decided_by: '2027-06-30', source: "the FDA's letter", about: ['ACME'], why: 'w',
    options: [{ key: 'approved', label: 'approved', p: 0.7, watch: 'a vote for' }, { key: 'rejected', label: 'rejected', p: 0.3, watch: 'a delay' }], ...over,
}, { symbol: 'ACME', today: TODAY }).value

test('his book: a follow-up under his own pending question; ends on the answer or by end_branch; the depth limit; the open list', () => {
    _setParams('prometheus', null)
    const live = n('n_his', [['yes', 0.6], ['no', 0.4]], { by: 'prometheus' })
    const book = questionBook([live])
    const mine = new Set(['n_his'])
    assert.equal(book.add(Q()).value.id, 'pq1')
    const f = book.add({ ...Q({ question: 'Does Acme launch the drug in Europe by mid-2027?', options: [{ key: 'yes', label: 'yes', p: 0.5, watch: 'w', ends: 'nothing further before the horizon' }, { key: 'no', label: 'no', p: 0.5, watch: 'w' }] }), under: { node_id: 'pq1', option: 'approved' } })
    assert.equal(f.ok, true, f.reason)
    assert.equal(f.value.options[0].ends, 'nothing further before the horizon', 'an answer\'s own end rides on')
    assert.match(book.add({ ...Q({ question: 'Does Acme raise prices by 2027?' }), under: { node_id: 'pq1', option: 'nope' } }).reason, /nor one of yours this run/)
    assert.deepEqual(book.openBranches(mine).map(o => `${o.node_id}.${o.option}`), ['n_his.yes', 'n_his.no', 'pq1.rejected', 'pq2.no'])
    assert.match(book.endBranch('n_his', 'yes', '').reason, /why/)
    assert.match(book.endBranch('n_other', 'yes', 'x', mine).reason, /not a live question of yours/)
    assert.equal(book.endBranch('n_his', 'yes', 'the trade ends there', mine).ok, true)
    assert.equal(book.endBranch('pq1', 'rejected', 'the thesis is over', mine).ok, true)
    assert.deepEqual([...book.ends], [['n_his|yes', 'the trade ends there']], 'a live one\'s end is written at the save; a pending one\'s on its option')
    assert.equal(book.pending[0].options[1].ends, 'the thesis is over')
    const open = book.openBranches(mine)
    assert.deepEqual(open.map(o => `${o.node_id}.${o.option}`), ['n_his.no', 'pq2.no'])
    assert.match(followRefusal(open, { book }), /open: n_his "n_his\?" → no \(40%\); pq2 "Does Acme launch the drug in Europe by mid-2027\?" → no \(50%\)$/)
    assert.match(followText(open, { book }), /^YOUR QUESTIONS' OPEN ANSWERS/)
    assert.equal(followRefusal([], { book }), null)
    // Four levels at most: pq2 is level 2 — pq3 level 3, pq4 level 4, a fifth refused.
    book.add({ ...Q({ question: 'Does Acme win the EU tender by 2027?' }), under: { node_id: 'pq2', option: 'no' } })
    book.add({ ...Q({ question: 'Does Acme appeal the tender by 2027?' }), under: { node_id: 'pq3', option: 'approved' } })
    assert.match(book.add({ ...Q({ question: 'Does Acme win the appeal by 2027?' }), under: { node_id: 'pq4', option: 'approved' } }).reason, /4 levels down already/)
})

test('writeEnds: his ends onto his live questions\' answers — his own, still live; nothing to write, no write', async () => {
    const writes = []
    const deps = { writeDb: async () => ({ collection: () => ({ updateOne: async (q, u) => { writes.push([q, u]); return { modifiedCount: 1 } } }) }) }
    assert.deepEqual(await writeEnds(new Map(), deps), { ok: true, written: 0 })
    const r = await writeEnds(new Map([['n_his|yes', 'the trade ends there']]), deps)
    assert.deepEqual(r, { ok: true, written: 1 })
    assert.deepEqual(writes[0], [{ node_id: 'n_his', by: 'prometheus', status: 'live', 'options.key': 'yes' }, { $set: { 'options.$.ends': 'the trade ends there' } }])
    const bad = await writeEnds(new Map([['n|a', 'x']]), { writeDb: async () => { throw new Error('down') } })
    assert.deepEqual([bad.ok, bad.written], [false, 0])
})
