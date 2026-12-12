// STEP 1, READ (docs/design/network-architecture.md §9): for every entity of the week, its news (news.js) and its measured series
// with their past (series.js). The same for every kind: what an entity reads is its `sources` (kinds.js), and the series of
// every entity above it (§5): what the economy measures reaches every sector and industry, and a series given to a sector
// reaches its industries. Every series is fetched once however many entities read it. Nothing is stored here: the state step (3)
// writes what it reads into the State record.

import { readNews, newsWindow } from './news.js'
import { readSeries } from './series.js'
import { logger } from '../logger.service.js'

const LOG = '[network.read]'
/** Entities searched at the same time. */
export const CONCURRENCY = 6

const _deps = { news: (e, window, under) => readNews(e, window, under), series: (ids, asOf) => readSeries(ids, asOf) }
export function _setDeps(d) { Object.assign(_deps, d) }

/** The series an entity reads: its own, then those of every entity above it, nearest first, each once. Pure. */
export function seriesOf(entity, byCode) {
    const ids = [], seen = new Set()
    const walk = (e) => {
        if (!e || seen.has(e.code)) return
        seen.add(e.code)
        for (const id of e.sources.series) if (!ids.includes(id)) ids.push(id)
        for (const p of e.parents) walk(byCode.get(p))
    }
    walk(entity)
    return ids
}

/**
 * The week read → `{ read: Map(code → { window, articles, measured, gaps }), gaps, cost_usd }`. `entities`: the Entity records to
 * read; `byCode`: every active entity, to find what is above them and the names of what is under them; `lastWeeks`: Map(code →
 * the week of its last state), for the window its news is read over. One that fails never stops the others.
 */
export async function readWeek(entities, week, { byCode = new Map(entities.map(e => [e.code, e])), lastWeeks = new Map() } = {}) {
    const ids = new Map(entities.map(e => [e.code, seriesOf(e, byCode)]))
    const { measured, gaps } = await _deps.series([...ids.values()].flat(), week)
    const read = new Map(), queue = [...entities]
    let cost = 0
    const worker = async () => {
        for (let e = queue.shift(); e; e = queue.shift()) {
            const window = newsWindow(week, lastWeeks.get(e.code) ?? null)
            const n = await _deps.news(e, window, e.under.map(c => byCode.get(c)?.name ?? c))
            cost += n.cost_usd ?? 0
            const mine = ids.get(e.code)
            read.set(e.code, { window, articles: n.articles, measured: mine.filter(id => measured.has(id)).map(id => measured.get(id)),
                gaps: [...n.gaps, ...mine.filter(id => !measured.has(id)).map(id => `${id}: not measured`)] })
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    logger.info(LOG, 'the week read', { entities: entities.length, articles: [...read.values()].reduce((s, r) => s + r.articles.length, 0), cost_usd: cost.toFixed(2) })
    return { read, gaps, cost_usd: cost }
}
