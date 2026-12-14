import express from 'express'
import { requireAuth, requireAdmin } from '../../middleware/auth.middleware.js'
import { getPhoto, postPhoto } from './photos.controller.js'

// Photos (services/media/photos.js): signed-in users read; the admin replaces one. No request log on GET — a page of tiles
// asks for dozens at once.
const router = express.Router()

router.use(requireAuth)
router.get('/:key', getPhoto)
router.post('/:key', requireAdmin, postPhoto)

export const photosRoutes = router
