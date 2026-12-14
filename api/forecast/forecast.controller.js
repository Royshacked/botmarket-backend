import { houseRead, houseBook } from '../../services/network/houseRead.js'
import { companyPage } from '../../services/network/companyPage.js'
import { makeHandle } from '../_shared/handle.util.js'
import { httpError } from '../../services/httpError.util.js'
import { plainLines } from '../../services/plainWords.js'
import { latestList } from '../../services/today/store.js'
import { todayView, withSeen, underReview } from '../../services/today/view.js'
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
const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/

/** GET /api/forecast — the whole view (`{ run: null }` before the first run). */
export const getForecast = handle('getForecast', async (req, res) => {
    // The new network's read (Roy, 2026-12-14: the old network is off): the economy's and the world's stories, the
    // week's calls and warnings (`{ week: null }` before a first week).
    res.json(forReader(req, await houseRead()))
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

/** GET /api/forecast/today — the day's list (today-list.md §5): the latest, yesterday's until today's is out. */
export const getToday = handle('getToday', async (req, res) => {
    const [list, seen] = await Promise.all([latestList(), todaySeenOf(req.user?._id)])
    // The guard: a pick whose trade changed since the list was made shows as under review until the re-make (layer.js).
    const trades = list?.picks?.length ? await (await import('../../services/prometheus/store.js')).liveTrades().catch(() => null) : null
    const review = trades ? underReview(list, trades) : new Set()
    res.json(withSeen(todayView(list, { admin: req.user?.role === 'admin', review }), seen))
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
    // Covered on the new network (houseRead.houseBook): every live trade's horizons on a name it reads.
    res.json(await houseBook())
})

// GET /api/forecast/echo and /echo/:id (Echo's events, the Event driven tab) went with Echo, 2026-11-30.

// ─── THE NEW NETWORK (docs/design/network-ui.md; part 9) — beside the old reads until the frontend moves over ───────────


const ENTITY = /^(macro|world|S_\d{2}|\d{4,8}|T_[a-z0-9_]{1,40}|C_[A-Z][A-Z0-9.-]{0,9})$/

/** GET /api/forecast/network?window=near|far — the heat map's rows, each with its near and far reading. */
export const getNetwork = handle('getNetwork', async (req, res) => {
    res.json(forReader(req, await networkView({ window: req.query?.window })))
})

/** GET /api/forecast/network/:code — one entity (a sector, an industry, a theme or a company C_SYM). */
export const getEntity = handle('getEntity', async (req, res) => {
    const code = String(req.params.code ?? '')
    if (!ENTITY.test(code)) throw httpError(400, 'not an entity code')
    const out = await entityPage(code)
    if (!out) throw httpError(404, 'the network does not hold that')
    res.json(forReader(req, out))
})

/** GET /api/forecast/list — THE ONE LIST (no Swing / Long term): the house's live trades on the gated verdicts. */
export const getList = handle('getList', async (req, res) => {
    res.json({ rows: await houseList() })
})
