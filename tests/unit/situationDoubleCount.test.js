// THE SAME NEWS COUNTED ONCE (situation-network-trees.md §6.1, checked before step 6). One article moves a macro question
// M and a sector question S in the same update, and a link joins them. The model set both numbers knowing the article,
// so the link must not push either again. A link pushes by its source's move since the target's anchor; every layer's
// answer is applied BEFORE any anchor is taken, so M's anchor already holds S's new value and the push is 0.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runUpdate, _setIO } from '../../services/situation/update.js'
import { anchorFor } from '../../services/situation/propagate.js'
import { checkBundle } from '../../services/situation/store.js'

const asOf = '2025-01-07', on = '2025-01-08'
const node = (node_id, keys, over = {}) => ({
    node_id, tree: node_id, question: `Q ${node_id}?`, status: 'live', kind: 'open', impact: 'high', given: null, anchor: null, review: null, woken: [], layer: 'macro', origin: 'macro',
    resolve_by: '2025-03-31', options: keys.map(key => ({ key, label: key, p: 0.5, signpost: `sign ${key}`, dormant: false, effects: [] })), ...over,
})
const sections = { regime: [{ text: 'Growth slowing', value: null, as_of: asOf, source: 'reading', tag: 'reading' }], policy: [], money: [], stories: [], prices: [], calendar: [] }
const sstate = (sector) => ({ sector, as_of: asOf, sections: { backdrop: [], prices: [], news: [], policy: [], calendar: [] }, articles: [] })
const article = { url: 'u1', title: 'Chip export curbs widened', source: 'AP', published_at: '2025-01-08T10:00:00Z', text: '' }
const link = (id, from, fo, to, tOpt, shift = 2) => ({ link_id: id, from: { node_id: from, option: fo }, to: { node_id: to, option: tOpt }, shift, lag: null, why: 'w', live: true })
const moves = (a, b, va) => ({ articles: [1], summary: 's', reasoning: 'r', decision: 'moves_option', node: 1, probabilities: [{ option: a, value: va }, { option: b, value: 1 - va }], new_option: null, resolution: null, new_question: null, outside: null })

/** One event update over M (macro) and S (sector 45). `macro` / `sector`: the event each call returns, or null for none. */
async function update({ links, macro, sector }) {
    const m = node('m', ['yes', 'no']), s = node('s', ['up', 'down'], { layer: '45', origin: '45' })
    const nodes = [m, s].map(n => ({ ...n, anchor: anchorFor([m, s], links, n.node_id, asOf) }))
    let saved = null
    _setIO({
        sectorsOn: () => true, names: async () => new Map(), payer: async () => null, system: () => 'S', grade: async () => 0,
        outcomes: async () => ({ ok: true, data: { changes: [] }, list: [], cost_usd: 0 }), check: async (items) => ({ ok: true, checks: items.map(() => ({ fits: true, unforeseen: null })), cost_usd: 0 }),
        latest: async () => ({ run_id: 'run_1', as_of: asOf }),
        read: async () => ({ run: { run_id: 'run_1', stats: { sectors: { built: ['45'], failed: [], promoted: [] } } }, state: { as_of: asOf, sections, articles: [] }, sector_states: [sstate('45')],
            nodes, links, dropped: { considered: 2, open: 2, settled: 0, dropped: [] }, industries: [] }),
        news: async () => ({ articles: [article], gaps: [] }),
        sectorNews: async () => ({ articles: [article], gaps: [] }),
        call: async (a) => { const e = a.user.startsWith('SECTOR') ? sector : macro; return { data: { events: e ? [e] : [], signposts_fired: [], due: [] } } },
        save: async (b) => { saved = b; const c = checkBundle(b); return c.ok ? { ok: true, run_id: 'run_2' } : c },
    })
    const r = await runUpdate({ kind: 'event', trigger: 'chip curbs', asOf: on, layers: ['macro', '45'] })
    assert.equal(r.ok, true, r.reason)
    const p = (id, k) => saved.nodes.find(n => n.node_id === id).options.find(o => o.key === k).p
    return { m: p('m', 'yes'), s: p('s', 'up') }
}
const near = (a, b) => Math.abs(a - b) < 1e-9

test('the same article moves both: the link from the sector does not push macro again (and the other way round)', async () => {
    const up = await update({ links: [link('L', 's', 'up', 'm', 'yes')], macro: moves('yes', 'no', 0.7), sector: moves('up', 'down', 0.8) })
    assert.ok(near(up.m, 0.7), `macro stays where the model set it: ${up.m}`)
    assert.ok(near(up.s, 0.8))
    const down = await update({ links: [link('L', 'm', 'yes', 's', 'up')], macro: moves('yes', 'no', 0.7), sector: moves('up', 'down', 0.8) })
    assert.ok(near(down.s, 0.8), `the sector stays where the model set it: ${down.s}`)
    // Both directions at once, a loop: still each where the model set it.
    const loop = await update({ links: [link('L1', 's', 'up', 'm', 'yes'), link('L2', 'm', 'yes', 's', 'up')], macro: moves('yes', 'no', 0.7), sector: moves('up', 'down', 0.8) })
    assert.ok(near(loop.m, 0.7) && near(loop.s, 0.8), JSON.stringify(loop))
})

test('only the sector moves: its link DOES push macro, once, by its move (the macro call left macro alone)', async () => {
    const r = await update({ links: [link('L', 's', 'up', 'm', 'yes')], macro: null, sector: moves('up', 'down', 0.8) })
    const want = 0.5 * Math.exp(2 * 0.3) / (0.5 * Math.exp(2 * 0.3) + 0.5)
    assert.ok(near(r.m, want), `${r.m} vs ${want}`)
    assert.ok(near(r.s, 0.8))
})
