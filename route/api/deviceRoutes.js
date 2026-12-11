import express from 'express'
import { registerDevice, broadcastPush, pushToUser } from '../../controllers/deviceController.js'
// import your existing middleware, e.g.:
// import { requireAuth, requireAdmin } from '../middleware/auth.js'

const router = express.Router()

router.post('/devices', /* requireAuth, */ registerDevice)
router.post('/broadcast', /* requireAuth, requireAdmin, */ broadcastPush)
router.post('/user', /* requireAuth, requireAdmin, */ pushToUser)

export default router