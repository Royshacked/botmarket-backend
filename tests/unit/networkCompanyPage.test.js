// THE COMPANY PAGE ON THE NEW NETWORK (services/network/companyPage.js; Roy 2026-12-13): its near / far and their path, its
// story from its own questions, the house's trade; a company the gate kept closed shows its first read parent's.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companyPage, storyPaths, _setIO } from '../../services/network/companyPage.js'

const near = { from: '2026-12-11', to: '2027-06-11', p_win: 0.6, p_lose: 0.1, heat: 0.5, call: { side: 'up', size: 'small' } }
const path = [{ week: '2026-12-11', near, far: null }]
const decided = [
    { text: 'Q4 results beat?', date: '2027-02-10', dated: 'set', answers: [{ label: 'beat', p: 0.6, moves: 'up', size: 'medium' }, { label: 'miss', p: 0.3, moves: 'down', size: 'small' }, { label: 'as expected', p: 0.1, moves: 'none' }] },
    { text: 'A deal?', date: '2027-06-30', dated: 'assessed', answers: [{ label: 'yes', p: 0.2, moves: 'up', size: 'large' }] },
]
const base = { entities: async () => [], trade: async () => null, setups: async () => null, profile: async () => null, rowLines: async () => null }

test('storyPaths: each answer on its side, likeliest first; "none" on neither', () => {
    const { up, down } = storyPaths(decided)
    assert.deepEqual(up.map(l => l.answer), ['beat', 'yes'])
    assert.deepEqual(down.map(l => l.answer), ['miss'])
    assert.equal(up[0].question, 'Q4 results beat?')
    assert.deepEqual(storyPaths(), { up: [], down: [] })
})

test('companyPage: a read company — its own near / far, path and story', async () => {
    _setIO({ ...base, page: async (c) => c === 'C_SNDK' ? { code: c, name: 'SanDisk', week: '2026-12-11', near, far: null, path, decided, now: [{ text: 'Margins are recovering.' }], parents: [] } : null })
    const p = await companyPage('sndk')
    assert.equal(p.symbol, 'SNDK'); assert.equal(p.read, true); assert.equal(p.from, null)
    assert.deepEqual([p.near, p.far, p.path], [near, null, path])
    assert.equal(p.story.text, 'Margins are recovering.'); assert.equal(p.story.by, 'network')
    assert.equal(p.story.up.length, 2); assert.equal(p.trade, null)
})

test('companyPage: not read (the gate kept it closed) — its first read parent\'s near / far and path, no story lines', async () => {
    const pages = {
        C_SNDK: { code: 'C_SNDK', name: 'SanDisk', week: null, near: null, far: null, path: [], decided, now: [], parents: [{ code: '45202030' }, { code: 'T_ai' }] },
        45202030: { code: '45202030', name: 'Storage', kind: 'industry', week: null, near: null, far: null, path: [] },
        T_ai: { code: 'T_ai', name: 'AI', kind: 'theme', week: '2026-12-11', near, far: null, path },
    }
    _setIO({ ...base, page: async (c) => pages[c] ?? null })
    const p = await companyPage('SNDK')
    assert.equal(p.read, false)
    assert.deepEqual(p.from, { code: 'T_ai', name: 'AI', kind: 'theme' })
    assert.deepEqual([p.near, p.path], [near, path]); assert.equal(p.week, '2026-12-11')
    assert.deepEqual(p.story.up, []); assert.deepEqual(p.story.down, [])
})

test('companyPage: his story when the house trades it; a failed trade read is said as one; not in the network → null', async () => {
    const page = async () => ({ code: 'C_X', name: 'X', week: '2026-12-11', near, far: null, path, decided, now: [], parents: [] })
    _setIO({ ...base, page, trade: async () => ({ symbol: 'X', story: 'His view.', modeled_at: '2026-12-10T00:00:00Z', horizons: [] }) })
    const p = await companyPage('X')
    assert.equal(p.story.text, 'His view.'); assert.equal(p.story.by, 'prometheus'); assert.equal(p.story.written_on, '2026-12-10')
    _setIO({ ...base, page, trade: async () => { throw new Error('down') } })
    const f = await companyPage('X')
    assert.equal(f.trade, null); assert.equal(f.trade_unread, true)
    _setIO({ ...base, page: async () => null })
    assert.equal(await companyPage('NOPE'), null)
})
