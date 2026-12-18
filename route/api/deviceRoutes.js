import express from 'express'
import {
  registerDevice, listAdminNotifications, appOpened, broadcastPush, pushToUser,
  getNotificationClicks, deleteNotification, listDevices, myNotifications, markNotificationRead
} from '../../controllers/deviceController.js'
import { authorize,  optionalAuth, protect } from '../../middleware/auth.js'
 import adsRoutes from "./ads.js"
const router = express.Router()
const app = express();
// Guests pass through. Anyone sending a login token is checked by protect.

// Admin only
app.use("/", adsRoutes);
router.get('/admin/push/history', protect, authorize( "superadmin"), listAdminNotifications)
router.post('/admin/push/broadcast', protect, authorize('superadmin'), broadcastPush)
router.post('/admin/push/user', protect, authorize('superadmin'), pushToUser)
router.get('/admin/push/:id/clicks', protect, authorize('superadmin'), getNotificationClicks)
router.delete('/admin/push/:id', protect, authorize('superadmin'), deleteNotification)
router.get('/admin/devices', protect, authorize('superadmin'), listDevices) 

// App: guests and logged-in users
router.post('/devices/register',  optionalAuth, registerDevice)
router.get('/notifications', optionalAuth, myNotifications)
router.post('/notifications/:id/read', optionalAuth, markNotificationRead)
router.post('/devices/opened', optionalAuth, appOpened)

  // use your real admin middleware names
export default router