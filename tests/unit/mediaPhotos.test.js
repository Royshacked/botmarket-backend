import test from 'node:test'
import assert from 'node:assert/strict'
import { ensurePhotos, photoUrl, photoBytes, setPhoto, cleanKey, _setIO } from '../../services/media/photos.js'
import { KINDS } from '../../services/network/kinds.js'

function memDb() {
    const docs = new Map()
    const coll = {
        createIndex: async () => {},
        find: () => ({ toArray: async () => [...docs.values()].map(d => ({ key: d.key, credit: d.credit })) }),
        findOne: async ({ key }) => docs.get(key) ?? null,
        replaceOne: async ({ key }, doc) => { docs.set(key, doc) },
    }
    return { docs, db: { collection: () => coll } }
}

function setup({ hits = { default: [{ id: 7, page: 'https://pixabay.com/p/7', author: 'ann', url: 'https://img/7.jpg', tags: 'missile, rocket' }] }, staticKeys = [], pick = () => 0 } = {}) {
    const m = memDb(), searched = [], asked = []
    _setIO({
        db: async () => m.db, writeDb: async () => m.db,
        search: async (q) => { searched.push(q); return hits[q] ?? hits.default ?? [] },
        download: async () => ({ bytes: Buffer.from('jpegbytes'), type: 'image/jpeg' }),
        ask: async (o) => { asked.push(o.user); return /Photos:/.test(o.user) ? { data: { pick: pick(o.user) }, cost_usd: 0.0001 } : { data: { query: 'missile launch!' }, cost_usd: 0.0001 } },
        staticFile: (k) => staticKeys.includes(k),
        now: () => '2026-12-14T12:00:00Z',
        pause: async () => {},
    })
    return { ...m, searched, asked }
}

test('a subject with no photo gets one: the model\'s phrase (cleaned), Pixabay\'s first hit, kept with its credit', async () => {
    const io = setup({ staticKeys: ['S_45'] })
    const r = await ensurePhotos([{ key: 'T_missile_production', name: 'Missile production', about: 'defence makers' }, { key: 'S_45', name: 'IT' }])
    assert.equal(r.asked, 1, 'a hand-picked file is never replaced')
    assert.deepEqual(io.searched, ['missile launch'])
    const d = io.docs.get('T_missile_production')
    assert.deepEqual(d.credit, { source: 'pixabay', id: 7, page: 'https://pixabay.com/p/7', author: 'ann' })
    assert.equal(d.by, 'week')
    // Asked again: it has one now, nothing is fetched.
    assert.equal((await ensurePhotos([{ key: 'T_missile_production', name: 'Missile production' }])).asked, 0)
    assert.deepEqual(await photoBytes('T_missile_production'), { bytes: Buffer.from('jpegbytes'), type: 'image/jpeg' })
})

test('the URL a page shows: the hand-picked file first, else the stored photo, else none; a bad key is refused', () => {
    setup({ staticKeys: ['S_45'] })
    assert.equal(photoUrl('S_45', new Set(['S_45'])), '/heatmap/S_45.webp')
    assert.equal(photoUrl('M_SPY', new Set(['M_SPY'])), '/api/photos/M_SPY')
    assert.equal(photoUrl('M_QQQ', new Set()), null)
    assert.equal(cleanKey('../etc/passwd'), null)
    assert.equal(photoUrl('a/b', new Set(['a/b'])), null)
})

test('nothing for the phrase: its plain name once; nothing at all: left plain and said, never thrown', async () => {
    const io = setup({ hits: { 'Edge AI hardware': [{ id: 9, page: 'p', author: 'x', url: 'u', tags: 'chip' }] } })
    const r = await ensurePhotos([{ key: 'T_edge_ai_hardware', name: 'Edge AI hardware' }])
    assert.deepEqual(io.searched, ['missile launch', 'Edge AI hardware'])
    assert.equal(r.kept.length, 1)
    setup({ hits: {} })
    const none = await ensurePhotos([{ key: 'T_x', name: 'X' }])
    assert.deepEqual(none.failed, [{ key: 'T_x', reason: 'no fitting photo found' }])
})

test('the admin\'s replacement uses their own phrase, and a dry run keeps nothing', async () => {
    const io = setup()
    const r = await setPhoto({ key: 'M_SPY', name: 'S&P 500' }, { query: 'wall street' })
    assert.equal(r.ok, true)
    assert.deepEqual(io.searched, ['wall street'])
    assert.equal(io.docs.get('M_SPY').by, 'admin')
    const io2 = setup()
    await ensurePhotos([{ key: 'M_QQQ', name: 'Nasdaq-100' }], { apply: false })
    assert.equal(io2.docs.size, 0)
})

test('plug-in: which kinds get a photo is the kinds table\'s `photo` flag', () => {
    assert.deepEqual(Object.keys(KINDS).filter(k => KINDS[k].photo).sort(), ['economy', 'index', 'industry', 'sector', 'theme', 'world'])
})

test('the model chooses among the hits by their tags, rejects a wrong one, and no two subjects share a photo', async () => {
    const fries = { id: 1, page: 'p1', author: 'a', url: 'u1', tags: 'french fries, potato, chips' }
    const chip = { id: 2, page: 'p2', author: 'b', url: 'u2', tags: 'integrated circuit, chip, electronics' }
    const io = setup({ hits: { default: [fries, chip] }, pick: (u) => (/integrated circuit/.test(u) ? (u.indexOf('0. integrated') > -1 ? 0 : 1) : -1) })
    await ensurePhotos([{ key: 'T_edge_ai_hardware', name: 'Edge AI hardware' }])
    assert.equal(io.docs.get('T_edge_ai_hardware').credit.id, 2, 'the chip, not the fries')
    // A second subject searching the same photos never gets the one already kept: only the fries are left, and rejected.
    const r = await ensurePhotos([{ key: 'M_QQQ', name: 'Nasdaq-100' }])
    assert.deepEqual(r.failed, [{ key: 'M_QQQ', reason: 'no fitting photo found' }])
    // `redo` chooses a stored one again.
    const again = await ensurePhotos([{ key: 'T_edge_ai_hardware', name: 'Edge AI hardware' }], { redo: ['T_edge_ai_hardware'] })
    assert.equal(again.asked, 1)
})
