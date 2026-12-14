// /api/photos/:key — a subject's stored photo (services/media/photos.js, 2026-12-14), cached a day in the browser (an admin
// replacement shows within a day), or 404 so the page shows a plain tile. POST /:key (admin): replace it by a search phrase.
import { makeHandle } from '../_shared/handle.util.js'
import { httpError } from '../../services/httpError.util.js'
import { photoBytes, setPhoto, cleanKey } from '../../services/media/photos.js'

const handle = makeHandle('[photos:controller]')
const DAY_S = 24 * 60 * 60

export const getPhoto = handle('getPhoto', async (req, res) => {
    if (!cleanKey(req.params.key)) throw httpError(400, 'a photo key is required')
    const p = await photoBytes(req.params.key)
    if (!p) {
        res.set('Cache-Control', 'private, max-age=3600')
        return res.status(404).send({ error: 'no photo' })
    }
    res.set('Cache-Control', `private, max-age=${DAY_S}`)
    res.type(p.type).send(p.bytes)
})

/** Admin: a new photo for a key. Body `{ name, about?, query? }` — `query` the phrase to search (the model's when none). */
export const postPhoto = handle('postPhoto', async (req, res) => {
    const key = cleanKey(req.params.key)
    const name = String(req.body?.name ?? '').trim()
    if (!key || !name) throw httpError(400, 'a photo key and a name are required')
    const r = await setPhoto({ key, name, about: String(req.body?.about ?? '') }, { query: req.body?.query ?? null })
    if (!r.ok) throw httpError(404, r.reason ?? 'no photo found')
    res.send(r)
})
