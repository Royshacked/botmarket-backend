import express from 'express'
import { log } from '../../middleware/logger.middleware.js'
import { requireAuth } from '../../middleware/auth.middleware.js'
import { getForecast, getLists, getIndustry, getCompany, postNote, getBook, getEcho, getEchoEvent } from './forecast.controller.js'

// The Forecast view (docs/design/forecast-view.md §2): every signed-in user, read-only; the note's rewrite is the admin's.
const router = express.Router()

router.use(requireAuth)
router.get('/',                    log, getForecast)   // the whole view
router.get('/lists',               log, getLists)      // the Swing / Long term lists (its own, slower read)
router.get('/industries/:code',    log, getIndustry)   // one industry or theme
router.get('/companies/:symbol',   log, getCompany)    // one company's story
router.get('/book',                log, getBook)       // the whole book: the Covered tab
router.get('/echo',                log, getEcho)       // Echo's events: the Event driven tab
router.get('/echo/:id',            log, getEchoEvent)  // one event
router.post('/note',               log, postNote)      // the week's note, written now (admin only)

export const forecastRoutes = router
