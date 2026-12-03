import express from 'express'
import { requireAuth } from '../../middleware/auth.middleware.js'
import { getCompanyLogo } from './logo.controller.js'

// Company logos (forecast-view.md §8e): signed-in users; no request log — a page of lists asks for dozens at once.
const router = express.Router()

router.use(requireAuth)
router.get('/:symbol', getCompanyLogo)

export const logoRoutes = router
