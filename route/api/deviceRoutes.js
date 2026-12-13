import express from 'express'
import {  listAdminNotifications, getNotificationClicks, deleteNotification,
  myNotifications, markNotificationRead } from '../../controllers/deviceController.js'

import { authorize, protect  } from "../../middleware/auth.js";
const router = express.Router()


router.get('/admin/push/history' , listAdminNotifications)
router.get('/admin/push/:id/clicks', getNotificationClicks)
router.delete('/admin/push/:id', deleteNotification)
router.get('/notifications', protect, myNotifications)
router.post('/notifications/:id/read', protect, markNotificationRead)
export default router