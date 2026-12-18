
import express from "express";

import {
  registerDevice,
  listAdminNotifications,
  appOpened,
  broadcastPush,
  pushToUser,
  getNotificationClicks,
  deleteNotification,
  listDevices,
  myNotifications,
  markNotificationRead,
} from "../../controllers/deviceController.js";

import {
  authorize,
  optionalAuth,
  protect,
} from "../../middleware/auth.js";

import adsRoutes from "./ads.js";

const router = express.Router();

// Ads routes
router.use("/", adsRoutes);

// ========================================
// ADMIN NOTIFICATION ROUTES
// ========================================

// Get notification history
router.get(
  "/admin/push/history",
  protect,
  authorize("superadmin"),
  listAdminNotifications
);

// Broadcast notification
router.post(
  "/admin/push/broadcast",
  protect,
  authorize("superadmin"),
  broadcastPush
);

// Send notification to a specific user
router.post(
  "/admin/push/user",
  protect,
  authorize("superadmin"),
  pushToUser
);

// Get notification clicks
router.get(
  "/admin/push/:id/clicks",
  protect,
  authorize("superadmin"),
  getNotificationClicks
);

// Delete notification
router.delete(
  "/admin/push/:id",
  protect,
  authorize("superadmin"),
  deleteNotification
);

// List registered devices
router.get(
  "/admin/devices",
  protect,
  authorize("superadmin"),
  listDevices
);

// ========================================
// APP NOTIFICATION ROUTES
// ========================================

// Register device (guest or authenticated)
router.post(
  "/devices/register",
  optionalAuth,
  registerDevice
);

// Get user's notifications
router.get(
  "/notifications",
  optionalAuth,
  myNotifications
);

// Mark notification as read
router.post(
  "/notifications/:id/read",
  optionalAuth,
  markNotificationRead
);

// Record when app is opened
router.post(
  "/devices/opened",
  optionalAuth,
  appOpened
);

export default router;
