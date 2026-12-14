// PIXABAY — free photos (https://pixabay.com/api/docs/). The one pipe for a photo search and its download (media/photos.js,
// 2026-12-14). Pixabay asks that its images are not hot-linked for long: a photo is DOWNLOADED once and kept, with its
// page and author as the credit. PIXABAY_API_KEY in the environment; without it, a search finds nothing (logged once).

import { logger } from '../services/logger.service.js'
import { getJson } from '../services/http.util.js'

const LOG = '[pixabay]'
const API = 'https://pixabay.com/api/'
/** How many hits a search reads (the caller picks among them). */
export const PER_PAGE = 10

let _warned = false

/**
 * A photo search → `[{ id, page, author, url, width, height, tags, likes }]` (landscape photos, safe search), best first as
 * Pixabay ranks them, or [] (no key, nothing found). `url` the 640px copy, valid for a day: download it now. Throws on an
 * HTTP failure (the caller logs it).
 */
export async function searchPhotos(query, { perPage = PER_PAGE } = {}) {
    const key = process.env.PIXABAY_API_KEY
    if (!key) {
        if (!_warned) { logger.warn(LOG, 'no PIXABAY_API_KEY: photos are not searched'); _warned = true }
        return []
    }
    const q = String(query ?? '').trim().slice(0, 100)
    if (!q) return []
    const url = `${API}?key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&image_type=photo&orientation=horizontal&safesearch=true&per_page=${perPage}`
    const data = await getJson(url, { label: 'pixabay /api', timeoutMs: 15000 })
    return (data?.hits ?? []).map(h => ({ id: h.id, page: h.pageURL, author: h.user ?? null, url: h.webformatURL, width: h.webformatWidth ?? null,
        height: h.webformatHeight ?? null, tags: h.tags ?? '', likes: h.likes ?? 0 })).filter(h => h.url)
}

/** A photo's bytes → `{ bytes, type }`. Throws on an HTTP failure. */
export async function downloadPhoto(url) {
    return getJson(url, { label: 'pixabay /image', as: 'buffer', timeoutMs: 20000 })
}
