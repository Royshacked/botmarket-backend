import { forecastView, forecastLists, industryStory, writeNote, keptBook } from '../../services/situation/forecast.js'
import { companyPage } from '../../services/network/companyPage.js'
import { latestRun } from '../../services/situation/store.js'
import { makeHandle } from '../_shared/handle.util.js'
import { httpError } from '../../services/httpError.util.js'
import { plainLines } from '../../services/plainWords.js'
import { latestList } from '../../services/today/store.js'
import { todayView, withSeen } from '../../services/today/view.js'
import { todaySeenOf, markTodaySeen } from '../user/user.model.js'
import { latestHeat } from '../../services/heat/store.js'
import { heatView } from '../../services/heat/view.js'
import { networkView, entityPage, houseList } from '../../services/network/view.js'

/** A trader reads the view's written lines in plain words (axl-analysis-offer.md — never how); the admin, as they are. */
const forReader = (req, out) => (req.user?.role === 'admin' ? out : plainLines(out))

const LOG    = '[forecast:controller]'
const handle = makeHandle(LOG)

// THE FORECAST VIEW (docs/design/forecast-view.md §2; Roy, 2026-11-28): the situation network's results, READ-ONLY, for
// EVERY signed-in user (the network's own board stays allow-listed — /api/situation). Writing the week's note is the
// admin's (it runs after each scheduled run by itself).

/** A GICS basket's code (2–8 digits) or a theme's (T_…). */
const BASKET = /^(\d{2,8}|T_[a-z0-9_]{1,40})$/
const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/

/** GET /api/forecast — the whole view (`{ run: null }` before the first run). */
export const getForecast = handle('getForecast', async (req, res) => {
    res.json(forReader(req, await forecastView()))
})

/** GET /api/forecast/lists — the house's Swing / Long term lists with the timing read (its own read: the slow one). */
export const getLists = handle('getLists', async (req, res) => {
    const out = await forecastLists()
    if (!out) throw httpError(503, 'the lists could not be read just now')
    res.json(out)
})

/** GET /api/forecast/industries/:code — one industry or theme: its calls, the branches behind them, its companies. */
export const getIndustry = handle('getIndustry', async (req, res) => {
    const code = String(req.params.code ?? '')
    if (!BASKET.test(code)) throw httpError(400, 'not an industry or theme code')
    const out = await industryStory(code)
    if (!out) throw httpError(404, 'the network does not score that industry')
    res.json(forReader(req, out))
})

/** GET /api/forecast/companies/:symbol — one company's story as the network tells it. */
export const getCompany = handle('getCompany', async (req, res) => {
    const symbol = String(req.params.symbol ?? '').toUpperCase()
    if (!SYMBOL.test(symbol)) throw httpError(400, 'not a ticker')
    // The new network's company page (Roy, 2026-12-13): its timeline, its story from its questions, the house's trade.
    const out = await companyPage(symbol)
    if (!out) throw httpError(404, 'the network does not hold that company')
    res.json(forReader(req, out))
})

/** POST /api/forecast/note — write the latest run's note now (admin only; one paid call). */
export const postNote = handle('postNote', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'writing the note is the admin\'s')
    const head = await latestRun()
    if (!head) throw httpError(409, 'no run yet')
    const r = await writeNote(head.run_id)
    if (!r.ok) throw httpError(502, r.reason)
    res.json({ ok: true, note: r.note })
})

/** GET /api/forecast/today — the day's list (today-list.md §5): the latest, yesterday's until today's is out. */
export const getToday = handle('getToday', async (req, res) => {
    const [list, seen] = await Promise.all([latestList(), todaySeenOf(req.user?._id)])
    res.json(withSeen(todayView(list, { admin: req.user?.role === 'admin' }), seen))
})

/** GET /api/forecast/heat — Heating up · Cooling down (heating-cooling.md §5): the latest day's two lists. */
export const getHeat = handle('getHeat', async (req, res) => {
    res.json(heatView(await latestHeat(), { admin: req.user?.role === 'admin' }))
})

/** POST /api/forecast/today/seen { date } — the user opened the day's list: the header button stops pulsing everywhere. */
export const postTodaySeen = handle('postTodaySeen', async (req, res) => {
    const date = String(req.body?.date ?? '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw httpError(400, 'date must be YYYY-MM-DD')
    await markTodaySeen(req.user._id, date)
    res.json({ ok: true, date })
})

// ─── moved from the Hotlist (deleted 2026-11-29; Roy: "all we need from there now is coverages, and event driven") ───

/**
 * GET /api/forecast/book — the house's whole book (services/houseBook.service.js): live coverage split by its target's
 * horizon, each with where it came from and how it is doing — the Forecast view's Covered tab.
 */
export const getBook = handle('getBook', async (req, res) => {
    // The book kept (forecast.keptBook): shared with the lists, so Covered after a list is instant.
    res.json(await keptBook())
})

// GET /api/forecast/echo and /echo/:id (Echo's events, the Event driven tab) went with Echo, 2026-11-30.

// ─── THE NEW NETWORK (docs/design/network-ui.md; part 9) — beside the old reads until the frontend moves over ───────────

/** A reading month the map may ask for (1–24). */
const monthOf = (q) => { const m = Number(q); return Number.isInteger(m) && m >= 1 && m <= 24 ? m : undefined }
const ENTITY = /^(macro|world|S_\d{2}|\d{4,8}|T_[a-z0-9_]{1,40}|C_[A-Z][A-Z0-9.-]{0,9})$/

/** GET /api/forecast/network?month= — the heat map's rows, each read on its timeline. */
export const getNetwork = handle('getNetwork', async (req, res) => {
    res.json(forReader(req, await networkView({ month: monthOf(req.query?.month) })))
})

/** GET /api/forecast/network/:code — one entity (a sector, an industry, a theme or a company C_SYM). */
export const getEntity = handle('getEntity', async (req, res) => {
    const code = String(req.params.code ?? '')
    if (!ENTITY.test(code)) throw httpError(400, 'not an entity code')
    const out = await entityPage(code, { month: monthOf(req.query?.month) })
    if (!out) throw httpError(404, 'the network does not hold that')
    res.json(forReader(req, out))
})

/** GET /api/forecast/list — THE ONE LIST (no Swing / Long term): the house's live trades on the gated verdicts. */
export const getList = handle('getList', async (req, res) => {
    res.json({ rows: await houseList() })
})
