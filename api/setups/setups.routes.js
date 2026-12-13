import express from 'express'

import { log }         from '../../middleware/logger.middleware.js'
import { requireAuth } from '../../middleware/auth.middleware.js'
import { hydrateBlueprint, validateDraft, previewFromHouse, confirmFromHouse, askFromHouse, pickFromHouse, answerHouseChange, listSetups, getSetup, getSetupJournal, patchSetup, deleteSetup, actOnSetup, disarmSetupEntry, shareSetup } from './setups.controller.js'

const router = express.Router()

router.use(requireAuth)

// Read-only despite the verb: a blueprint is a body, not an id, so it cannot be a GET. Nothing is
// written — it turns a portable plan into a draft the form can render. Above `/:id` so the literal
// segment is never swallowed by the id route.
router.post('/blueprint', log, hydrateBlueprint)
// The same gate the Generate button reads, asked on demand. Also read-only, also a body not an id.
router.post('/validate',  log, validateDraft)
router.post('/from-house', log, previewFromHouse)           // the house's plan as the user's setups (reads only)
router.post('/from-house/confirm', log, confirmFromHouse)   // …saved, sized to the user's risk
router.post('/from-house/ask', log, askFromHouse)           // a HOLD / SELL horizon the user trades against the house
router.post('/from-house/pick', log, pickFromHouse)         // a name the house does not trade yet: into the company layer
router.get('/',          log, listSetups)
router.get('/:id',       log, getSetup)
router.get('/:id/journal', log, getSetupJournal)   // Talos's journal, newest first, paged by `before`
router.post('/:id/action', log, actOnSetup)   // accept / dismiss Talos's in-position card
router.post('/:id/disarm', log, disarmSetupEntry)   // cancel a pending limit order
router.post('/:id/share',  log, shareSetup)
router.post('/:id/house',  log, answerHouseChange)   // the card when the house's plan behind it changed: confirm / dismiss   // post it as a `setup_shared` card into a DM
router.patch('/:id',     log, patchSetup)
router.delete('/:id',    log, deleteSetup)

export const setupsRoutes = router
