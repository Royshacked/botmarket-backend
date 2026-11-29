import { forecastView, forecastLists, industryStory, companyStory, writeNote, keptBook } from '../../services/situation/forecast.js'
import { latestRun } from '../../services/situation/store.js'
import { echoService, EVENT_ID } from '../../services/echo.service.js'
import { makeHandle } from '../_shared/handle.util.js'
import { httpError } from '../../services/httpError.util.js'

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
    res.json(await forecastView())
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
    res.json(out)
})

/** GET /api/forecast/companies/:symbol — one company's story as the network tells it. */
export const getCompany = handle('getCompany', async (req, res) => {
    const symbol = String(req.params.symbol ?? '').toUpperCase()
    if (!SYMBOL.test(symbol)) throw httpError(400, 'not a ticker')
    const out = await companyStory(symbol)
    if (!out) throw httpError(404, 'the network has no read yet')
    res.json(out)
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

// ─── moved from the Hotlist (deleted 2026-11-29; Roy: "all we need from there now is coverages, and event driven") ───

/**
 * GET /api/forecast/book — the house's whole book (services/houseBook.service.js): live coverage split by its target's
 * horizon, each with where it came from and how it is doing — the Forecast view's Covered tab.
 */
export const getBook = handle('getBook', async (req, res) => {
    // The book kept (forecast.keptBook): shared with the lists, so Covered after a list is instant.
    res.json(await keptBook())
})

/** GET /api/forecast/echo — Echo's events (docs/design/echo-pipeline.md), the house's and the user's own: the Event driven tab. */
export const getEcho = handle('getEcho', async (req, res) => {
    res.json(await echoService.listEvents(req.user?._id ?? null))
})

/** GET /api/forecast/echo/:id — one event: every link with its map line, factors, market check, flag and grades. */
export const getEchoEvent = handle('getEchoEvent', async (req, res) => {
    if (!EVENT_ID.test(String(req.params.id))) throw httpError(400, 'not an event id')
    const ev = await echoService.getEvent(req.params.id, req.user?._id ?? null)
    if (!ev) throw httpError(404, 'no such event')
    res.json(ev)
})
