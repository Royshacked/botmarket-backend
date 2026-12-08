import { test } from 'node:test'
import assert from 'node:assert/strict'

import { housePicture, houseText, toNetwork, writeNetwork, withdrawNetwork, judgeOf, ofNote, sameKey, partKey } from '../../services/proteus/network.js'
import { answerNode } from '../../services/situation/answers.js'
import { STRENGTH_SHIFT } from '../../services/situation/network.js'
import { propagate } from '../../services/situation/propagate.js'

// Proteus's questions in the network (docs/design/state-chain.md §11.3, step 3).

const TODAY = '2026-12-07'
const opt = (key, p) => ({ key, label: key, p })
const EPS = { node_id: 'n_eps', status: 'live', part: 'pro:ACME', question: 'What EPS does ACME report?', resolve_by: '2027-01-27', earnings: { kind: 'eps', symbol: 'ACME', report_on: '2027-01-20' }, options: [opt('beats', 0.7), opt('in_line', 0.2), opt('misses', 0.1)] }
const STORY = { node_id: 'n_story', status: 'live', part: 'pro:ACME', about: ['ACME'], question: 'Do Q4 orders grow?', resolve_by: '2027-01-22', options: [opt('yes', 0.6), opt('no', 0.4)] }
const AI = { node_id: 'n_ai', status: 'live', question: 'Does AI capex hold in 2027?', resolve_by: '2027-12-31', options: [opt('holds', 0.7), opt('cut', 0.3)] }
const HIS = { node_id: 'n_his', status: 'live', by: 'proteus', part: 'pro:ACME', question: 'old', resolve_by: '2027-01-21', proteus: { kind: 'reaction', on: '2027-01-21', by: '2027-01-29' }, options: [opt('up', 0.4), opt('within', 0.4), opt('down', 0.2)], asked_on: '2026-12-01', first_p: { up: 0.4, within: 0.4, down: 0.2 } }
const TRADE = { symbol: 'ACME', questions: ['n_ai', 'n_story', 'n_gone'] }
const REPORT = { date: '2027-01-20', hour: 'amc' }
const Q = { id: 'q1', kind: 'reaction', text: 'how the report lands', by: '2027-01-29', on: '2027-01-21', report: true,
    answers: [{ id: 'up', odds: 0.6 }, { id: 'within', odds: 0.3 }, { id: 'down', odds: 0.1 }],
    of: [{ node_id: 'n_eps', handle: 'H1', option: 'beats', answer: 'up', direction: 'raises', strength: 'medium', why: 'a beat lifts it' }] }

test('toNetwork: his odds through HIS correction (one-source.md §2.2) — published corrected, his raw beside; none: as written', () => {
    const plain = toNetwork([Q], { symbol: 'ACME', today: TODAY, house: [EPS], cal: null }).nodes[0]
    assert.deepEqual(plain.options.map(o => o.p), [0.6, 0.3, 0.1])
    const n = toNetwork([Q], { symbol: 'ACME', today: TODAY, house: [EPS], cal: { a: 0.5, b: 0 } }).nodes[0]
    assert.ok(n.options[0].p < 0.6 && n.options[2].p > 0.1, 'his overconfidence pulled toward even')
    assert.ok(Math.abs(n.options.reduce((t, o) => t + o.p, 0) - 1) < 1e-3)
    assert.deepEqual(n.p_raw, { up: 0.6, within: 0.3, down: 0.1 })
    assert.deepEqual(n.first_p, Object.fromEntries(n.options.map(o => [o.key, o.p])), 'the first odds graded are the ones published')
})

test('toNetwork: a follow-up of his hangs under his own answer (`given`); each answer\'s `ends` rides on', () => {
    const calm = { id: 'q2', kind: 'calm', text: 'calm after?', by: '2027-01-29', under: { q: 'q1', option: 'up' }, of: [],
        answers: [{ id: 'yes', odds: 0.6, ends: 'the setup runs on' }, { id: 'no', odds: 0.4, ends: 'stopped out' }] }
    const t = toNetwork([{ ...Q, answers: Q.answers.map(a => ({ ...a, ends: a.id === 'up' ? undefined : 'nothing follows' })) }, calm], { symbol: 'ACME', today: TODAY, house: [EPS] })
    const [p, c] = t.nodes
    assert.deepEqual(c.given, { node_id: p.node_id, option: 'up' })
    assert.deepEqual(c.proteus.under, { q: 'q1', option: 'up' }, 'grading reads it')
    assert.deepEqual(p.options.map(o => o.ends ?? null), [null, 'nothing follows', 'nothing follows'])
    assert.deepEqual(c.options.map(o => o.ends), ['the setup runs on', 'stopped out'])
})

test('the house\'s picture: the report\'s EPS and story first, then the trade\'s; live only, once, never his own', () => {
    const p = housePicture(TRADE, [EPS, STORY, AI, HIS], { symbol: 'acme', report: REPORT })
    assert.deepEqual(p.map(h => `${h.handle}:${h.node_id}`), ['EV1:n_eps', 'H1:n_story', 'H2:n_ai'], 'the report an EVENT (EV1); questions H…')
    assert.deepEqual(p[0].options.map(o => o.p), [0.7, 0.2, 0.1])
    assert.match(p[0].what, /EPS/)
    assert.equal(housePicture(TRADE, [AI], { symbol: 'ACME' }).length, 1, 'no report: the trade\'s only')
    const t = houseText(p, [HIS])
    assert.match(t, /EV… are the EVENTS .* H… are questions, never an event/)
    assert.match(t, /- EV1 \(the report's EPS \(2027-01-20\); decided by 2027-01-27\): "What EPS does ACME report\?" — beats 70%/)
    assert.match(t, /YOUR QUESTIONS LIVE IN THE NETWORK/)
    assert.match(houseText([], []), /none live: your questions stand alone/)
})

test('toNetwork: his node in the company\'s tree, by proteus; the link both ways at the same shift; anchored now', () => {
    const t = toNetwork([Q], { symbol: 'ACME', today: TODAY, as_of: '2026-12-04', house: [EPS, AI], layer: '45' })
    const n = t.nodes[0]
    assert.equal(n.part, partKey('ACME'))
    assert.equal(n.by, 'proteus')
    assert.equal(n.resolve_by, '2027-01-21', 'a reaction is decided on its day')
    assert.deepEqual(n.options.map(o => [o.key, o.p, o.effects.length]), [['up', 0.6, 0], ['within', 0.3, 0], ['down', 0.1, 0]])
    assert.match(n.options[0].label, /closes up more than a normal day/)
    assert.deepEqual(n.proteus, { kind: 'reaction', by: '2027-01-29', on: '2027-01-21', report: true, as_of: '2026-12-04', answers: [{ id: 'up' }, { id: 'within' }, { id: 'down' }] })
    assert.equal(n.layer, '45')
    assert.equal(t.links.length, 2)
    const [down, up] = t.links
    assert.deepEqual([down.from, down.to], [{ node_id: 'n_eps', option: 'beats' }, { node_id: n.node_id, option: 'up' }])
    assert.deepEqual([up.from, up.to], [{ node_id: n.node_id, option: 'up' }, { node_id: 'n_eps', option: 'beats' }])
    assert.equal(down.shift, STRENGTH_SHIFT.medium)
    assert.equal(up.shift, down.shift, 'equal weight from day one')
    assert.equal(n.anchor.on, TODAY)
    assert.equal(n.anchor.src[down.link_id], 0.7)
    assert.equal(t.idOf.get('q1'), n.node_id)
    assert.equal(toNetwork([{ ...Q, of: [{ ...Q.of[0], direction: 'lowers', strength: 'large' }] }], { symbol: 'ACME', today: TODAY, house: [EPS] }).links[0].shift, -STRENGTH_SHIFT.large)
})

test('the spread: the house moving moves his (from above); his moving moves the house\'s (to above)', () => {
    const t = toNetwork([Q], { symbol: 'ACME', today: TODAY, house: [EPS], layer: '45' })
    const eps = { ...EPS, anchor: { p: { beats: 0.7, in_line: 0.2, misses: 0.1 }, src: {}, on: TODAY } }
    // The house now 90% on a beat (the source moved since his anchor).
    const moved = { ...eps, options: [opt('beats', 0.9), opt('in_line', 0.06), opt('misses', 0.04)], anchor: { p: { beats: 0.9, in_line: 0.06, misses: 0.04 }, src: {}, on: TODAY } }
    const r = propagate([moved, ...t.nodes], t.links.filter(l => l.to.node_id !== 'n_eps'))
    const up = r.nodes.find(n => n.by === 'proteus').options.find(o => o.key === 'up').p
    assert.ok(up > 0.6, `his "up" rose with the house's beat (${up})`)
    // His odds re-set higher on up: the house's beat moves with them.
    const his = { ...t.nodes[0], options: [opt('up', 0.8), opt('within', 0.15), opt('down', 0.05)] }
    const r2 = propagate([{ ...eps, anchor: { ...eps.anchor, src: { [t.links[1].link_id]: 0.6 } } }, his], t.links.filter(l => l.to.node_id === 'n_eps'))
    assert.ok(r2.nodes.find(n => n.node_id === 'n_eps').options[0].p > 0.7, 'the house\'s beat rose with his up')
})

test('once a name: the same question re-sets his live node — his new odds, a fresh anchor, kept first odds', () => {
    assert.equal(sameKey(Q), sameKey({ ...HIS.proteus }))
    assert.notEqual(sameKey({ kind: 'calm', by: '2027-02-01' }), sameKey({ kind: 'calm', by: '2027-03-01' }))
    assert.equal(sameKey({ kind: 'first', by: 'x', answers: [{ chart: 'day', dir: 'over', level: 10 }, { none: true }] }), sameKey({ kind: 'first', by: 'x', answers: [{ none: true }, { chart: 'day', dir: 'over', level: 10 }] }))
    const t = toNetwork([Q], { symbol: 'ACME', today: TODAY, mine: [HIS], house: [EPS] })
    assert.deepEqual(t.reused, ['n_his'])
    assert.equal(t.nodes[0].node_id, 'n_his')
    assert.equal(t.nodes[0].options[0].p, 0.6)
    assert.deepEqual(t.nodes[0].first_p, HIS.first_p)
    assert.equal(t.nodes[0].asked_on, '2026-12-01')
    assert.equal(t.nodes[0].changed_on, TODAY)
})

function fakeDb(seed = {}) {
    const store = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]))
    const rows = (n) => { if (!store.has(n)) store.set(n, []); return store.get(n) }
    // Plain values and $in (the question store's one query names a part list).
    const match = (r, q) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && Array.isArray(v.$in) ? v.$in.includes(r[k]) : r[k] === v))
    return {
        store,
        collection: (name) => ({
            findOne: async (q) => structuredClone(rows(name).find(r => match(r, q)) ?? null),
            find: (q) => ({ toArray: async () => structuredClone(rows(name).filter(r => match(r, q))) }),
            replaceOne: async (q, d, o = {}) => { const i = rows(name).findIndex(r => match(r, q)); if (i >= 0) rows(name)[i] = structuredClone(d); else if (o.upsert) rows(name).push(structuredClone(d)) },
            updateOne: async (q, u, o = {}) => {
                let r = rows(name).find(x => match(x, q))
                if (!r && o.upsert) { r = { ...q, ...(u.$setOnInsert ?? {}) }; rows(name).push(r) }
                if (!r) return
                Object.assign(r, u.$set)
                for (const [k, v] of Object.entries(u.$push ?? {})) r[k] = [...(r[k] ?? []), ...v.$each]
                // $pull { by, $or: [from.node_id $in, to.node_id $in] } — the shape writeNetwork sends.
                for (const [k, c] of Object.entries(u.$pull ?? {})) {
                    const ids = new Set(c.$or.flatMap(x => Object.values(x)[0].$in))
                    r[k] = (r[k] ?? []).filter(l => !(l.by === c.by && (ids.has(l.from?.node_id) || ids.has(l.to?.node_id))))
                }
            },
            updateMany: async (q, u) => { for (const r of rows(name).filter(x => (q.node_id?.$in ?? []).includes(x.node_id) && x.by === q.by)) Object.assign(r, u.$set) },
        }),
    }
}

test('writeNetwork: nodes in, his old links on a re-set node replaced, others kept; a name with no part gets a bare one', async () => {
    const other = { link_id: 'l_x', from: { node_id: 'n_ai', option: 'holds' }, to: { node_id: 'n_story', option: 'yes' }, shift: 0.4, live: true }
    const stale = { link_id: 'l_old', by: 'proteus', from: { node_id: 'n_eps', option: 'beats' }, to: { node_id: 'n_his', option: 'up' }, shift: 0.4, live: true }
    const db = fakeDb({ situation_company_parts: [{ key: 'pro:ACME', status: 'open', links: [other, stale] }], situation_company_nodes: [HIS] })
    const r = await writeNetwork([Q], { symbol: 'ACME', today: TODAY, as_of: '2026-12-04', house: [EPS] }, { read: async () => db, write: async () => db })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.idOf.get('q1'), 'n_his')
    const part = db.store.get('situation_company_parts')[0]
    assert.deepEqual(part.links.map(l => l.link_id).filter(x => x.startsWith('l_')), ['l_x'], 'his stale link gone, the house\'s kept')
    assert.equal(part.links.length, 3)
    assert.equal(part.status, 'open', 'an open part stays as it is')
    assert.equal(db.store.get('situation_company_nodes')[0].options[0].p, 0.6)
    const bare = fakeDb()
    const w = await writeNetwork([Q], { symbol: 'NEW', today: TODAY, house: [EPS] }, { read: async () => bare, write: async () => bare })
    const p = bare.store.get('situation_company_parts')[0]
    assert.equal(p.key, 'pro:NEW')
    assert.equal(p.status, 'closed', 'his questions alone: a closed part (the spread reads it, never scored)')
    assert.equal(p.links.length, 2)
    assert.equal(w.written.length, 1)
    const gone = fakeDb({ situation_company_parts: [{ key: 'pro:OLD', status: 'gone', name: 'Old Co', links: [other] }] })
    await writeNetwork([Q], { symbol: 'OLD', today: TODAY, house: [EPS] }, { read: async () => gone, write: async () => gone })
    const g = gone.store.get('situation_company_parts')[0]
    assert.equal(g.status, 'closed', 'a gone part is never reopened')
    assert.equal(g.links.length, 3, 'its links kept, his added')
    assert.deepEqual(p.picked, [{ symbol: 'NEW', exposure: 'the company the house covers' }])
    const failed = await writeNetwork([Q], { symbol: 'ACME', today: TODAY }, { read: async () => { throw new Error('down') }, write: async () => db })
    assert.equal(failed.ok, false)
    assert.equal(failed.reason, 'down')
    assert.equal((await writeNetwork([], { symbol: 'ACME' })).ok, true, 'nothing to write')
})

test("withdrawNetwork: his unsaved questions dropped, his links on them out, the house's kept", async () => {
    const db = fakeDb()
    await writeNetwork([Q], { symbol: 'ACME', today: TODAY, house: [EPS] }, { read: async () => db, write: async () => db })
    const id = db.store.get('situation_company_nodes')[0].node_id
    db.store.get('situation_company_parts')[0].links.push({ link_id: 'l_house', from: { node_id: 'n_eps', option: 'beats' }, to: { node_id: 'n_ai', option: 'holds' } })
    assert.equal((await withdrawNetwork([id], { symbol: 'ACME' }, { write: async () => db })).ok, true)
    assert.equal(db.store.get('situation_company_nodes')[0].status, 'dropped')
    assert.deepEqual(db.store.get('situation_company_parts')[0].links.map(l => l.link_id), ['l_house'])
})

test("the house's picture: last quarter's EPS question, still open, is not this report's", () => {
    const old = { ...EPS, node_id: 'n_old', earnings: { ...EPS.earnings, report_on: '2026-10-20' } }
    assert.deepEqual(housePicture({ questions: [] }, [old], { symbol: 'ACME', report: REPORT }).map(h => h.node_id), [])
})

test('answerNode (the one answer path): by code, his answer at 1', () => {
    const n = answerNode(HIS, 'up', { on: TODAY, evidence: 'the closes' })
    assert.equal(n.status, 'resolved')
    assert.deepEqual(n.resolved, { option: 'up', evidence: 'the closes', on: TODAY, by: 'code', unforeseen: false })
    assert.deepEqual(n.options.map(o => o.p), [1, 0, 0])
})

// ─── one-source step 3: his `of` judged by the links model; the rule's link kept; one way + the way up ───
test("judgeOf: the model's links on his, turned to run from the house's down; the rule's required link kept when it gave none", () => {
    const req = { link_id: 'p1', from: { node_id: 'n_eps', option: 'beats' }, to: { node_id: 'n_his', option: 'up' }, shift: 0.8, by: 'proteus', required: true }
    const opt = { link_id: 'p2', from: { node_id: 'n_ai', option: 'holds' }, to: { node_id: 'n_his', option: 'up' }, shift: 0.4, by: 'proteus' }
    const model = [
        { link_id: 'm1', from: { node_id: 'n_his', option: 'down' }, to: { node_id: 'n_story', option: 'yes' }, shift: -0.4 },   // sent up: turned down
        { link_id: 'm2', from: { node_id: 'n_ai', option: 'holds' }, to: { node_id: 'n_story', option: 'yes' }, shift: 0.4 },     // not his: not his to write
    ]
    const out = judgeOf([req, opt], model, ['n_his'])
    assert.deepEqual(out.map(l => [l.from.node_id, l.to.node_id, l.by]), [['n_story', 'n_his', 'proteus'], ['n_eps', 'n_his', 'proteus']], 'the optional one left out by the model; the required kept')
    assert.equal(out[1].required, undefined)
    const kept = judgeOf([req], [{ link_id: 'm3', from: { node_id: 'n_eps', option: 'misses' }, to: { node_id: 'n_his', option: 'down' }, shift: 1.4 }], ['n_his'])
    assert.deepEqual(kept.map(l => l.link_id), ['m3'], 'the model linked that pair: its judgment stands')
})

test('writeNetwork: his `of` judged by the links model, written one way down and once up; a failed call writes his as proposed', async () => {
    const db = fakeDb()
    let asked = null
    const links = async (nodes, ids, note) => {
        asked = { nodes: nodes.map(n => n.node_id), ids, note }
        return { ok: true, cost_usd: 0.07, links: [{ link_id: 'm1', from: { node_id: 'n_eps', option: 'beats' }, to: { node_id: ids[0], option: 'up' }, shift: STRENGTH_SHIFT.large, lag: null, live: true }] }
    }
    const r = await writeNetwork([Q], { symbol: 'ACME', today: TODAY, as_of: '2026-12-04', house: [EPS, AI] }, { read: async () => db, write: async () => db, links })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.cost_usd, 0.07)
    assert.deepEqual(r.links, { proposed: 1, written: 2, judged: true })
    assert.ok(asked.nodes.includes('n_eps') && asked.ids.length === 1)
    assert.match(asked.note, /He proposes these/)
    const ls = db.store.get('situation_company_parts')[0].links
    assert.deepEqual(ls.map(l => [l.from.node_id === 'n_eps' ? 'down' : 'up', l.shift, l.up ?? false]), [['down', STRENGTH_SHIFT.large, false], ['up', STRENGTH_SHIFT.large, true]])
    const db2 = fakeDb()
    const f = await writeNetwork([Q], { symbol: 'ACME', today: TODAY, as_of: '2026-12-04', house: [EPS] }, { read: async () => db2, write: async () => db2, links: async () => ({ ok: false, cost_usd: 0.01 }) })
    assert.deepEqual([f.ok, f.links.judged, f.links.written], [true, false, 2])
    assert.equal(db2.store.get('situation_company_parts')[0].links[0].shift, STRENGTH_SHIFT.medium, 'as he proposed')
})

test('ofNote: his proposals in words for the model', () => {
    const t = toNetwork([Q], { symbol: 'ACME', today: TODAY, house: [EPS] })
    const note = ofNote(t.proposed, new Map([[EPS.node_id, EPS], [t.nodes[0].node_id, t.nodes[0]]]), 'ACME')
    assert.match(note, /setup analyst's on ACME/)
    assert.match(note, /"What EPS does ACME report\?" → beats raises .* \(medium\)/)
})

// ─── one-source step 4: the company's events in his picture; a reaction keeps its event ───
test("housePicture: the company's events, each by its question, marked as an event; the report's EPS as the report", () => {
    const FDA = { node_id: 'n_fda', status: 'live', part: 'pro:ACME', question: 'Does the FDA approve it?', resolve_by: '2027-01-15', options: [opt('approved', 0.7), opt('rejected', 0.3)] }
    const trade = { ...TRADE, events: [{ what: 'the FDA decision', kind: 'fda', on: '2027-01-15', by: null, question: 'n_fda' }, { what: 'gone', kind: 'deal', by: '2027-05-01', question: 'n_nope' }] }
    const p = housePicture(trade, [EPS, STORY, AI, FDA], { symbol: 'ACME', report: REPORT })
    assert.deepEqual(p.map(h => [h.handle, h.node_id, h.event?.kind ?? null]), [['EV1', 'n_eps', 'report'], ['H1', 'n_story', null], ['EV2', 'n_fda', 'fda'], ['H2', 'n_ai', null]])
    assert.match(p[2].what, /the event: the FDA decision — on 2027-01-15/)
    assert.match(houseText(p), /EV2 \(the event: the FDA decision/)
})

test('a reaction to an event: its event and day kept on the node; one with no day is the same question by its event', () => {
    const q = { id: 'q1', kind: 'reaction', text: 'how the deal lands', by: '2027-03-01', upon: 'n_eps', event: 'n_eps', answers: [{ id: 'up', odds: 0.5 }, { id: 'within', odds: 0.3 }, { id: 'down', odds: 0.2 }], of: [] }
    const t = toNetwork([q], { symbol: 'ACME', today: TODAY, house: [EPS] })
    assert.deepEqual([t.nodes[0].proteus.upon, t.nodes[0].proteus.event, t.nodes[0].proteus.on], ['n_eps', 'n_eps', undefined])
    assert.equal(t.nodes[0].resolve_by, '2027-03-01', 'decided by its deadline')
    assert.equal(sameKey(q), 'reaction|upon:n_eps')
    const again = toNetwork([{ ...q, answers: [{ id: 'up', odds: 0.6 }, { id: 'within', odds: 0.2 }, { id: 'down', odds: 0.2 }] }], { symbol: 'ACME', today: TODAY, house: [EPS], mine: t.nodes })
    assert.deepEqual(again.reused, [t.nodes[0].node_id], 'asked again: the same node')
})
