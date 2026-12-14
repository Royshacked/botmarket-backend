// PHOTOS — the one place a picture for a SUBJECT comes from (Roy, 2026-12-14: "when there's a new card it will come with a
// suitable img … plug and play"). A subject is any key (a network entity's code today; whatever needs one next). Kept in
// `situation_photos` (the prefix: prod reads dev's — house/sourceDb.js), one doc a key: { key, bytes, type, query, credit:
// { source, id, page, author }, made_at, by }. A hand-picked file in public/heatmap/<key>.webp wins and is never replaced.
//
//   photoUrl(key)            the URL a page shows, or null (the hand-picked file, else the stored one)
//   photoBytes(key)          the stored bytes for GET /api/photos/:key
//   ensurePhotos(subjects)   each subject `{ key, name, about }` with no photo gets one: a short search phrase (the model's,
//                            `photo_query`), Pixabay's top hits, the model's choice among them by their tags (or none — a
//                            wrong photo is worse than none), never one another subject has, downloaded and kept
//   setPhoto(key, …)         the admin's: replace one by a phrase of their own (or the model's again)
//   entityPhotos()           the network's entities whose kind has `photo: true` (network/kinds.js) — the weekly hook

import { existsSync } from 'fs'
import path from 'path'
import { situationDb, situationWriteDb } from '../house/sourceDb.js'
import { searchPhotos, downloadPhoto } from '../../providers/pixabay.provider.js'
import { stepCall } from '../network/call.js'
import { logger } from '../logger.service.js'

const LOG = '[photos]'
export const COLLECTION = 'situation_photos'
/** A photo larger than this is refused (a 640px web copy is ~50–150 KB; Mongo's document cap is 16 MB). */
export const MAX_BYTES = 1_500_000
/** At most this many photos fetched in one call (a runaway guard, logged). */
export const MAX_ONE_CALL = 200
/** The pause between two photos fetched in one call. */
export const PAUSE_MS = 6000

const SYSTEM = `You pick a stock-photo search for a card in a financial app. Given a subject (an industry, a theme, a sector, an index, the economy…) and what it is about, answer with a SHORT search phrase (2–4 plain words) that finds a clear, real-world, recognisable PHOTO of it on a free photo site: the physical thing, place or activity (e.g. "oil rig ocean", "semiconductor wafer", "stock exchange floor", "missile launch"). No brand names, no logos, no abstract words ("growth", "risk"), no text. Answer only with JSON.`
const SCHEMA = { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string' } } }

const _io = {
    db: () => situationDb(),
    writeDb: () => situationWriteDb(),
    search: (q) => searchPhotos(q),
    download: (url) => downloadPhoto(url),
    ask: (o) => stepCall('photo_query', o),
    staticFile: (key) => existsSync(path.resolve('public', 'heatmap', `${key}.webp`)),
    // Pixabay's image server answers 429 to downloads in a burst (2026-12-14: 7 of 13): a pause between photos.
    pause: () => new Promise(r => setTimeout(r, PAUSE_MS)),
    now: () => new Date().toISOString(),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

let _indexed = false
const SAFE_KEY = /^[A-Za-z0-9_.-]{1,80}$/

/** A key safe in a URL and a file name, or null. Pure. */
export const cleanKey = (key) => (SAFE_KEY.test(String(key ?? '')) ? String(key) : null)

/** The keys that have a stored photo (one read) → Set. Never throws (a failed read: empty). */
export async function storedKeys() {
    try {
        const rows = await (await _io.db()).collection(COLLECTION).find({}, { projection: { _id: 0, key: 1 } }).toArray()
        return new Set(rows.map(r => r.key))
    } catch (err) {
        logger.warn(LOG, 'the stored photos were not read', err.message)
        return new Set()
    }
}

/** The URL a page shows for a key: the hand-picked file, else the stored photo (`stored` the stored keys), else null. Pure but the file check. */
export function photoUrl(key, stored = new Set()) {
    const k = cleanKey(key)
    if (!k) return null
    if (_io.staticFile(k)) return `/heatmap/${k}.webp`
    return stored.has(k) ? `/api/photos/${encodeURIComponent(k)}` : null
}

/** The stored photo of a key → `{ bytes: Buffer, type }`, or null. */
export async function photoBytes(key) {
    const k = cleanKey(key)
    if (!k) return null
    const d = await (await _io.db()).collection(COLLECTION).findOne({ key: k }, { projection: { _id: 0, bytes: 1, type: 1 } })
    if (!d?.bytes) return null
    // Mongo gives a Binary (its `.buffer` the bytes); a Buffer as is — never a Buffer's `.buffer` (its whole shared pool).
    return { bytes: Buffer.isBuffer(d.bytes) ? d.bytes : Buffer.from(d.bytes.buffer), type: d.type ?? 'image/jpeg' }
}

/** A subject's search phrase, the model's → `{ query, cost_usd }`; its name when the model fails. */
export async function queryFor(subject) {
    try {
        const r = await _io.ask({ system: SYSTEM, user: `Subject: ${subject.name}\nAbout: ${subject.about || '—'}`, schema: SCHEMA })
        const q = String(r?.data?.query ?? '').replace(/[^\p{L}\p{N} -]/gu, ' ').replace(/\s+/g, ' ').trim()
        return { query: q || subject.name, cost_usd: r?.cost_usd ?? 0 }
    } catch (err) {
        logger.warn(LOG, 'no search phrase from the model; its name is searched', { key: subject.key, error: err.message })
        return { query: subject.name, cost_usd: err.cost_usd ?? 0 }
    }
}

const PICK_SYSTEM = `You choose the photo for a card in a financial app. Given the subject and a numbered list of stock photos described by their tags, answer with the number of the photo that best and most literally shows the subject (the real thing, place or activity), or -1 when none of them does — a wrong photo is worse than none (e.g. potato "chips" for computer chips). Answer only with JSON.`
const PICK_SCHEMA = { type: 'object', additionalProperties: false, required: ['pick'], properties: { pick: { type: 'integer' } } }

/** The model's choice among the hits by their tags → the hit, or null (none fits). One hit is still checked. */
async function pickHit(subject, hits) {
    const list = hits.map((h, i) => `${i}. ${h.tags || '(no tags)'}`).join('\n')
    const r = await _io.ask({ system: PICK_SYSTEM, user: `Subject: ${subject.name}\nAbout: ${subject.about || '—'}\nPhotos:\n${list}`, schema: PICK_SCHEMA })
    const i = Number(r?.data?.pick)
    return { hit: Number.isInteger(i) && i >= 0 && i < hits.length ? hits[i] : null, cost_usd: r?.cost_usd ?? 0 }
}

/**
 * Search, choose, download and keep one photo → `{ ok, key, query, credit?, reason?, cost_usd }`. A photo another subject
 * already has (`used`: Pixabay ids) is skipped, so two tiles never share one. `by`: who asked (the week, the admin).
 */
async function fetchOne(subject, query, { by, apply, used = new Set() }) {
    let cost = 0
    const fresh = (hits) => hits.filter(h => !used.has(h.id))
    let hits = fresh(await _io.search(query)), picked = null
    if (hits.length) { const p = await pickHit(subject, hits); cost += p.cost_usd; picked = p.hit }
    // Nothing fits the phrase: its plain name once.
    if (!picked && query !== subject.name) {
        hits = fresh(await _io.search(subject.name))
        if (hits.length) { const p = await pickHit(subject, hits); cost += p.cost_usd; picked = p.hit }
    }
    if (!picked) return { ok: false, key: subject.key, query, reason: 'no fitting photo found', cost_usd: cost }
    const credit = { source: 'pixabay', id: picked.id, page: picked.page, author: picked.author }
    if (!apply) return { ok: true, key: subject.key, query, credit, dry: true, cost_usd: cost }
    const got = await _io.download(picked.url)
    if (!got?.bytes?.length || got.bytes.length > MAX_BYTES) return { ok: false, key: subject.key, query, reason: `a photo of ${got?.bytes?.length ?? 0} bytes`, cost_usd: cost }
    const coll = (await _io.writeDb()).collection(COLLECTION)
    if (!_indexed) { await coll.createIndex({ key: 1 }, { unique: true }); _indexed = true }
    await coll.replaceOne({ key: subject.key }, { key: subject.key, bytes: got.bytes, type: got.type || 'image/jpeg', query, credit, tags: picked.tags ?? '', made_at: _io.now(), by }, { upsert: true })
    used.add(picked.id)
    logger.info(LOG, 'photo kept', { key: subject.key, query, pixabay: picked.id })
    return { ok: true, key: subject.key, query, credit, cost_usd: cost }
}

/** The Pixabay ids already kept (so no two subjects share a photo). Never throws. */
async function usedIds() {
    try {
        const rows = await (await _io.db()).collection(COLLECTION).find({}, { projection: { _id: 0, key: 1, 'credit.id': 1 } }).toArray()
        return new Set(rows.map(r => r.credit?.id).filter(x => x != null))
    } catch { return new Set() }
}

/**
 * Each subject `{ key, name, about }` with NO photo (neither a hand-picked file nor a stored one) gets one →
 * `{ asked, kept, failed: [{ key, reason }], cost_usd }`. `apply: false` searches but keeps nothing. Never throws: a subject
 * that fails is logged and left plain, tried again next time.
 */
export async function ensurePhotos(subjects, { apply = true, by = 'week', redo = [] } = {}) {
    const stored = await storedKeys(), used = await usedIds()
    // `redo`: keys whose stored photo is chosen again (a hand-picked file is still never replaced).
    const again = new Set(redo)
    const want = (subjects ?? []).filter(s => cleanKey(s?.key) && s.name && (again.has(s.key) ? !_io.staticFile(s.key) : !photoUrl(s.key, stored)))
    if (want.length > MAX_ONE_CALL) logger.warn(LOG, `runaway guard: ${want.length} photos wanted, ${MAX_ONE_CALL} fetched now`)
    const out = { asked: 0, kept: [], failed: [], cost_usd: 0 }
    for (const s of want.slice(0, MAX_ONE_CALL)) {
        if (out.asked++) await _io.pause()
        try {
            const q = await queryFor(s)
            out.cost_usd += q.cost_usd
            const r = await fetchOne(s, q.query, { by, apply, used })
            out.cost_usd += r.cost_usd ?? 0
            if (r.ok) out.kept.push({ key: s.key, query: r.query, credit: r.credit })
            else out.failed.push({ key: s.key, reason: r.reason })
        } catch (err) {
            logger.warn(LOG, 'a photo was not fetched', { key: s.key, error: err.message })
            out.failed.push({ key: s.key, reason: err.message })
        }
    }
    return out
}

/**
 * THE ADMIN'S REPLACEMENT: a new photo for `subject` by `query` (the model's phrase when none is given) → fetchOne's result.
 * A hand-picked file still wins on the page; this replaces only the stored one.
 */
export async function setPhoto(subject, { query = null } = {}) {
    if (!cleanKey(subject?.key) || !subject?.name) return { ok: false, reason: 'a subject needs a key and a name' }
    const q = String(query ?? '').trim() || (await queryFor(subject)).query
    return fetchOne(subject, q, { by: 'admin', apply: true, used: await usedIds() })
}

/** The network's live entities whose kind gets a photo (network/kinds.js `photo: true`) → subjects. */
export async function entityPhotos() {
    const { read } = await import('../network/store.js')
    const { KINDS } = await import('../network/kinds.js')
    const all = await read('entity', { active_until: null }, { projection: { code: 1, kind: 1, name: 1, about: 1 } })
    return all.filter(e => KINDS[e.kind]?.photo).map(e => ({ key: e.code, name: e.name, about: e.about ?? '' }))
}
