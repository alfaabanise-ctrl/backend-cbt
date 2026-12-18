import express from "express";
import { authorize, protect } from "../../middleware/auth.js";
import {
  getActiveAds,
  trackAdView,
  trackAdClick,
  listAdminAds,
  createAd,
  updateAd,
  deleteAd,
  getAdInteractions,
} from "../../controllers/adController.js";

const router = express.Router();

/* ================= PUBLIC (app) ================= */

// anyone can load ads; no login needed
router.get("/ads", getActiveAds);

// tracking needs the logged-in user + x-device-id header
router.post("/ads/:id/view", protect, trackAdView);
router.post("/ads/:id/click", protect, trackAdClick);

/* ================= ADMIN ================= */

router.get("/admin/ads", protect, authorize("superadmin"), listAdminAds);
router.post("/admin/ads", protect, authorize("superadmin"), createAd);
router.get("/admin/ads/:id/interactions", protect, authorize("superadmin"), getAdInteractions);
router.patch("/admin/ads/:id", protect, authorize("superadmin"), updateAd);
router.delete("/admin/ads/:id", protect, authorize("superadmin"), deleteAd);

export default router;