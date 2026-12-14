import express from 'express'
import { log } from '../../middleware/logger.middleware.js'
import { requireAuth } from '../../middleware/auth.middleware.js'
import { getForecast, getCompany, getBook, getToday, postTodaySeen, getHeat, getNetwork, getEntity, getList } from './forecast.controller.js'

// The Forecast view (docs/design/forecast-view.md §2): every signed-in user, read-only; the note's rewrite is the admin's.
const router = express.Router()

router.use(requireAuth)
router.get('/',                    log, getForecast)   // the whole view
router.get('/companies/:symbol',   log, getCompany)    // one company's story
router.get('/book',                log, getBook)       // the whole book: the Covered tab
router.get('/today',               log, getToday)      // the day's list: the companies for today (+ seen by this user)
router.post('/today/seen',         log, postTodaySeen) // this user opened the day's list (on any device)
router.get('/heat',                log, getHeat)
router.get('/network',             log, getNetwork)    // the new network: the heat map's rows (?month=)
router.get('/network/:code',       log, getEntity)     // …one entity: its NOW, timeline, what is decided when
router.get('/list',                log, getList)       // …the one list (the house's live trades)       // Heating up · Cooling down: the latest day's two lists

export const forecastRoutes = router
