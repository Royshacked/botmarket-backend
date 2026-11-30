// THE SITUATION NETWORK'S INTAKE READERS (docs/design/situation-network.md §11.7) — the raw dated sources news.js and the
// event watcher (watch.js) read. Moved here from Echo's intake (echoIntake.service) when Echo was DELETED on 2026-11-30;
// only the readers the network uses came along, unchanged. Each returns rows `{ key, source, date, title, text, url,
// tickers, hint }`.
//
//   policy    the Federal Register's rules and presidential documents on a list of terms (tariffs, export controls,
//             sanctions, subsidies, critical minerals by default; a sector asks its own)
//   defense   the Defense Department's daily contract awards, $500M and up
//   news      FMP's general news — geopolitical and supply shocks

import { fmpGet } from '../../providers/fmp.price.provider.js'
import { getJson } from '../http.util.js'

export const DEFENSE_MIN_USD = 500e6
export const POLICY_TERMS = ['tariff', 'export controls', 'sanctions', 'subsidy', 'critical minerals']
const LOOKBACK_DAYS = 3
const TEXT_MAX = 1500

const day = (d) => new Date(d).toISOString().slice(0, 10)
const daysAgo = (now, n) => day(new Date(now).getTime() - n * 86_400_000)
const clip = (s, n = TEXT_MAX) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const _deps = {
    // A generic client name: only EDGAR asks for a contact, and none of these is EDGAR.
    fmp: fmpGet, http: (url, o = {}) => getJson(url, { headers: { 'User-Agent': 'ar2trade-situation-intake' }, timeoutMs: 20000, ...o }),
    now: () => new Date(),
}
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The Federal Register's rules and presidential documents on `terms`, `days` back (the network's weekly build reads a
 * week, the watcher a day; a sector asks its own terms).
 */
export async function policy(now = _deps.now(), { days = LOOKBACK_DAYS, terms = POLICY_TERMS } = {}) {
    const out = [], seen = new Set()
    for (const term of terms) {
        const p = new URLSearchParams({ 'conditions[publication_date][gte]': daysAgo(now, days), 'conditions[term]': term, per_page: '20', order: 'newest' })
        for (const t of ['RULE', 'PRESDOCU']) p.append('conditions[type][]', t)
        let j
        try { j = await _deps.http(`https://www.federalregister.gov/api/v1/documents.json?${p}`) } catch { continue }
        for (const d of j?.results ?? []) {
            if (seen.has(d.document_number)) continue
            seen.add(d.document_number)
            out.push({ key: `fr|${d.document_number}`, source: 'Federal Register', date: d.publication_date, tickers: [],
                title: d.title, text: clip(`${d.type}. ${(d.agencies ?? []).map(a => a.name).join(', ')}. ${d.abstract ?? ''}`), url: d.html_url, hint: 'policy' })
        }
    }
    return out
}

/**
 * The Defense Department's contract announcements: each award of $500M or more. The page sets each award in its own
 * paragraph (the live 2026-11-19 pass: split by sentences, an award came out as the page's boilerplate). Pure.
 */
export function awardsIn(html, min = DEFENSE_MIN_USD) {
    return String(html ?? '').split(/<\/p>/i)
        .map(p => p.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim())
        .filter(p => /\b(is|was|has been) (awarded|being awarded)|\bawarded\b/i.test(p))
        .map(p => ({ p, usd: Math.max(0, ...[...p.matchAll(/\$([\d,]{7,})/g)].map(m => Number(m[1].replace(/,/g, '')))) }))
        .filter(x => x.usd >= min)
        .map(x => ({ text: clip(x.p, 1200), usd: x.usd }))
}

/** The Defense Department's awards of the last three days, one row per award. */
export async function defense(now = _deps.now()) {
    let rss
    try { rss = await _deps.http('https://www.defense.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=400&Site=945&max=5', { as: 'text' }) } catch { return [] }
    const since = daysAgo(now, LOOKBACK_DAYS)
    const out = []
    for (const m of String(rss).matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<pubDate>([\s\S]*?)<\/pubDate>/g)) {
        const date = day(new Date(m[3]))
        if (date < since) continue
        let page
        try { page = await _deps.http(m[2].trim(), { as: 'text' }) } catch { continue }
        awardsIn(page).forEach((a, i) => out.push({ key: `dod|${m[2].trim()}|${i}`, source: 'Defense contracts', date, tickers: [],
            title: `Defense award of $${(a.usd / 1e9).toFixed(2)}B (${date})`, text: a.text, url: m[2].trim(), hint: 'policy' }))
    }
    return out
}

/**
 * FMP's general news, `days` back over at most `pages` pages (newest first).
 */
export async function news(now = _deps.now(), { days = 1, pages = 1 } = {}) {
    const since = daysAgo(now, days)
    let rows = []
    for (let page = 0; page < pages; page++) {
        let got
        try { got = await _deps.fmp(`/news/general-latest?page=${page}&limit=60`, { label: 'FMP general news' }) } catch { if (page === 0) return []; break }
        if (!Array.isArray(got) || !got.length) break
        rows = rows.concat(got)
        // Newest first: once a page reaches back past `since`, the window is covered (code review 2026-11-23 — eight
        // fixed pages could cover only the last day or two of a week).
        if (got.some(r => String(r.publishedDate).slice(0, 10) < since)) break
    }
    return rows.filter(r => String(r.publishedDate).slice(0, 10) >= since).map(r => ({
        key: `news|${r.url ?? r.title}`, source: 'news', date: String(r.publishedDate).slice(0, 10), tickers: [],
        title: r.title, text: clip(r.text, 600), url: r.url ?? null, hint: null,
    }))
}

export const intakeService = { policy, defense, news, awardsIn }
