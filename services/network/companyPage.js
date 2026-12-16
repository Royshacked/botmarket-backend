// THE COMPANY PAGE ON THE NEW NETWORK (Roy, 2026-12-13): one company's read — its NEAR and FAR (swing / long term, score.js)
// and their path week by week (the two charts), its story from its own questions (what could lift it, what could sink it),
// the house's trade and setups on it, and how it moves. A company the network did not read (the gate kept it closed) shows
// the first of its industries / themes that was read, said plainly. The old read (situation/forecast.companyStory) goes at
// the switch.

import { entityPage, returnsOn } from './view.js'
import { entityCode } from './company.js'
import { read } from './store.js'
import { tradeView } from '../prometheus/view.js'
import { setupsView } from '../proteus/view.js'
import { logger } from '../logger.service.js'

const LOG = '[network.companyPage]'
/** The lines shown on each side of the story. */
export const STORY_LINES = 6

const _io = {
    entities: () => read('entity', { active_until: null }),
    page: (code, opts) => entityPage(code, opts),
    trade: async (s) => (await import('../prometheus/store.js')).liveTrade(s),
    setups: async (s) => (await import('../proteus/store.js')).liveSetups(s),
    profile: async (s) => (await import('../stockProfile.service.js')).storedProfile(s),
    rowLines: async () => (await import('../stockProfile.format.js')).rowLines,
    returns: (wants) => returnsOn(wants),
}
/** Test seam. */
export function _setIO(io) { Object.assign(_io, io) }

/**
 * What could lift it and what could sink it, from its own questions → `{ up, down }`: each answer that moves it that way,
 * likeliest first — `{ question, answer, p, size, decided_by }`. Pure.
 */
export function storyPaths(decided = []) {
    const side = (dir) => decided.flatMap(q => (q.answers ?? []).filter(a => a.moves === dir).map(a => ({ question: q.text, answer: a.label, p: a.p, size: a.size, decided_by: q.date })))
        .sort((a, b) => (b.p ?? 0) - (a.p ?? 0)).slice(0, STORY_LINES)
    return { up: side('up'), down: side('down') }
}

/**
 * One company → `{ symbol, name, read, week, near, far, path, from, story, trade, trade_unread, setups, measured }`, or null
 * when the network does not hold it. `read` false: the gate kept it closed this week — `near` / `far` / `path` are then
 * `from`'s (its first industry / theme with a read), and the story's lines are empty. Never throws.
 */
export async function companyPage(symbol) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    try {
        // The live entities read once for every page this reads (its own, then its parents').
        const entities = await _io.entities()
        // An index fund's page is its index's (Roy, 2026-12-14: SPY → M_SPY), with the fund's trade and setups.
        const own = await _io.page(entityCode(sym), { entities })
        if (!own) return null
        const read = Boolean(own.week)
        let from = null
        if (!read) {
            for (const p of own.parents ?? []) {
                const pp = await _io.page(p.code, { entities })
                if (pp?.week) { from = pp; break }
            }
        }
        const [trade, setupsDoc, profile, rowLines] = await Promise.all([
            Promise.resolve().then(() => _io.trade(sym)).catch(err => { logger.warn(LOG, 'his trade could not be read', { symbol: sym, error: err.message }); return undefined }),
            Promise.resolve().then(() => _io.setups(sym)).catch(() => null),
            Promise.resolve().then(() => _io.profile(sym)).catch(() => null),
            Promise.resolve().then(() => _io.rowLines()).catch(() => null),
        ])
        const paths = read ? storyPaths(own.decided) : { up: [], down: [] }
        // THE EXPECTED RETURN to each of his horizons' ends (view.expectedReturn; Roy, 2026-12-15: the size of return shown).
        const tv = trade ? tradeView(trade) : null
        if (tv?.horizons?.length && read) {
            const rets = await _io.returns(new Map([[sym, tv.horizons.map(h => h.ends_on).filter(Boolean)]])).catch(() => new Map())
            tv.horizons = tv.horizons.map(h => ({ ...h, expected: rets.get(`${sym}|${h.ends_on}`) ?? null }))
        }
        const nowText = (own.now ?? []).slice(0, 3).map(n => n.text).join(' ') || null
        return {
            symbol: sym, name: own.name, read, week: own.week ?? from?.week ?? null,
            ...(() => { const x = read ? own : from; return { near: x?.near ?? null, far: x?.far ?? null, path: x?.path ?? [], warnings: x?.warnings ?? [] } })(),
            from: from ? { code: from.code, name: from.name, kind: from.kind } : null,
            // The story: his, when the house trades it (one name, one story); else the network's weekly story of it
            // (stories.js), else its NOW.
            story: trade?.story
                ? { text: trade.story, written_on: String(trade.modeled_at ?? trade.made_at ?? '').slice(0, 10) || null, by: 'prometheus', ...paths }
                : read && own.story ? { text: own.story.text, written_on: own.story.week, by: 'network', ...paths }
                    : { text: nowText, written_on: own.week ?? null, by: 'network', ...paths },
            ...(trade === undefined ? { trade: null, trade_unread: true } : { trade: tv }),
            setups: trade && setupsDoc ? setupsView(setupsDoc, trade) : null,
            measured: profile && rowLines ? Object.fromEntries(['swing', 'long'].map(s => [s, rowLines(profile, s)?.bottom?.text ?? null])) : null,
        }
    } catch (err) {
        logger.warn(LOG, 'the company was not read', { symbol: sym, error: err.message })
        return null
    }
}
