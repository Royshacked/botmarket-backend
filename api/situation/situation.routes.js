import express from 'express'
import { log } from '../../middleware/logger.middleware.js'
import { requireAuth } from '../../middleware/auth.middleware.js'
import { gate, getAccess, getLatest, getRun, getNodeHistory, getScorecard, getGrades, getPrometheusGrades, getProteusGrades, getEvents, postOverride, postReopen, getRunStatus, postRun, getThemes, postTheme, postThemeConfirm, postThemeDrop, getCompanies, getFlags, postScenario } from './situation.controller.js'

// The situation network's board (docs/design/situation-network.md §11.6): allow-listed users only (gate → 404 off it).
const router = express.Router()

// The client's "may I see it?" — answered for every signed-in user (a 404 here was a console error on every page load
// for everyone off the list); everything else is behind the gate.
router.get('/access',             requireAuth, getAccess)
router.use(requireAuth, gate)
router.get('/',                   log, getLatest)        // the latest run, whole, + the run list
router.get('/runs/:id',           log, getRun)
router.get('/nodes/:id/history',  log, getNodeHistory)
router.get('/scorecard',          log, getScorecard)
router.get('/grades',             log, getGrades)           // every writer's grades, one system (admin only)
router.get('/prometheus/grades',  log, getPrometheusGrades) // his grades (admin only)
router.get('/proteus/grades',     log, getProteusGrades)    // the setup analyst's grades (admin only)
router.get('/events',             log, getEvents)           // the event register: events ahead, their questions, the gaps (admin only)
router.get('/run',                log, getRunStatus)     // what runs now (admin only)
router.post('/run',               log, postRun)          // a build or a weekly, now (admin only)
router.post('/nodes/:id/override', log, postOverride)    // Roy's numbers → a new run (admin only)
router.post('/nodes/:id/reopen',  log, postReopen)      // Roy reopens a wrong answer → a new run (admin only)
router.get('/themes',             log, getThemes)        // every theme (layers §8.4)
router.get('/companies',          log, getCompanies)     // the company parts open or running (layers §8.6)
router.get('/flags',              log, getFlags)         // the network's own flags of the week (layers §8.7)
router.post('/scenario',          log, postScenario)     // a branch taken as happened, scored again (layers §8.7)
router.post('/themes',            log, postTheme)        // a web search proposes one (admin only, paid)
router.post('/themes/:code/confirm', log, postThemeConfirm) // live from the next run (admin only)
router.post('/themes/:code/drop', log, postThemeDrop)    // out from the next run (admin only)

export const situationRoutes = router
