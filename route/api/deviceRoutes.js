import express from 'express'
import {
  registerDevice, listAdminNotifications, broadcastPush, pushToUser,
  getNotificationClicks, deleteNotification, myNotifications, markNotificationRead
} from '../../controllers/deviceController.js'
import { authorize, protect } from '../../middleware/auth.js'

const router = express.Router()

// Guests pass through. Anyone sending a login token is checked by protect.
const optionalAuth = (req, res, next) =>{
   console.log('optionalAuth middleware called', req.headers.authorization, req.cookies?.token)
  req.headers.authorization || req.cookies?.token ? protect(req, res, next) : next()
}
// Admin only
router.get('/admin/push/history', protect, authorize('admin'), listAdminNotifications)
router.post('/admin/push/broadcast', protect, authorize('admin'), broadcastPush)
router.post('/admin/push/user', protect, authorize('admin'), pushToUser)
router.get('/admin/push/:id/clicks', protect, authorize('admin'), getNotificationClicks)
router.delete('/admin/push/:id', protect, authorize('admin'), deleteNotification)

// App: guests and logged-in users
router.post('/devices/register',  optionalAuth, registerDevice)
router.get('/notifications', optionalAuth, myNotifications)
router.post('/notifications/:id/read', optionalAuth, markNotificationRead)

export default router