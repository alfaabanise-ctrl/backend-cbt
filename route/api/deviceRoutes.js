import express from 'express'
import {  listAdminNotifications,broadcastPush, getNotificationClicks, deleteNotification,
  myNotifications, markNotificationRead } from '../../controllers/deviceController.js'

import { authorize, protect  } from "../../middleware/auth.js";
const router = express.Router()


router.get('/admin/push/history' , protect, listAdminNotifications)
router.post('/admin/push/broadcast', protect, broadcastPush)
router.get('/admin/push/:id/clicks', protect,   getNotificationClicks)
router.delete('/admin/push/:id', protect,   deleteNotification)
router.get('/notifications', protect,  myNotifications)
router.post('/notifications/:id/read', protect, markNotificationRead)
export default router