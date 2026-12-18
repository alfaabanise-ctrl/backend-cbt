import mongoose from "mongoose";
import Ad from "../model/Ad.js";
import AdView from "../model/AdView.js";
import Device from "../model/Device.js";
import Usercbt from "../model/Users.js"; // <- same User model your notifications use

/* -------------------------------------------------------
   HELPERS
------------------------------------------------------- */

const isValidUrl = (value) => {
  try {
    const url = new URL(String(value).trim());
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
};

const cleanDeviceId = (value) => {
  const id = String(value || "").trim();
  return /^[A-Za-z0-9_-]{16,64}$/.test(id) ? id : "";
};

const displayName = (user) => {
  if (!user) return null;
  const full =
    user.fullName ||
    user.name ||
    [user.firstName, user.lastName].filter(Boolean).join(" ");
  return (full || user.username || "").trim() || null;
};

const toBool = (v, fallback = true) => {
  if (v === undefined) return fallback;
  return v === true || v === "true";
};

const toDateOrNull = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/* -------------------------------------------------------
   APP: LIST ACTIVE ADS
------------------------------------------------------- */

export async function getActiveAds(_req, res) {
  try {
    const now = new Date();

    const ads = await Ad.find({
      isActive: true,
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
        { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
      ],
    })
      .sort({ order: 1, createdAt: -1 })
      .limit(10)
      .select("title description tag image link")
      .lean();

    return res.json({ success: true, data: ads });
  } catch (error) {
    console.error("Get active ads error:", error);
    return res.status(500).json({ success: false, message: "Could not load ads." });
  }
}

/* -------------------------------------------------------
   APP: TRACK VIEW / CLICK (per device, linked to user)
------------------------------------------------------- */

async function track(req, res, event) {
  try {
    const { id } = req.params;
    const deviceId = cleanDeviceId(req.get("x-device-id") || req.body?.deviceId);
    const userId = String(req.user?.id || "");

    if (!mongoose.isValidObjectId(id) || !deviceId) {
      return res.status(400).json({ success: false, message: "Invalid request." });
    }

    if (!(await Ad.exists({ _id: id }))) {
      return res.status(404).json({ success: false, message: "Ad not found." });
    }

    const now = new Date();
    const filter = { adId: id, deviceId };

    const buildUpdate = (isInsert) => ({
      ...(isInsert ? { $setOnInsert: { viewedAt: now } } : {}),
      ...(mongoose.isValidObjectId(userId) ? { $set: { userId } } : {}),
      ...(event === "click" ? { $inc: { clickCount: 1 } } : {}),
    });

    try {
      await AdView.updateOne(filter, buildUpdate(true), { upsert: true });
    } catch (error) {
      // two requests created the same record at once; it exists now
      if (error?.code !== 11000) throw error;
      const retry = buildUpdate(false);
      if (Object.keys(retry).length) await AdView.updateOne(filter, retry);
    }

    // remember only the FIRST click time
    if (event === "click") {
      await AdView.updateOne({ ...filter, clickedAt: null }, { $set: { clickedAt: now } });
    }

    return res.json({ success: true });
  } catch (error) {
    console.error("Ad track error:", error.message);
    return res.status(500).json({ success: false });
  }
}

export const trackAdView = (req, res) => track(req, res, "view");
export const trackAdClick = (req, res) => track(req, res, "click");

/* -------------------------------------------------------
   ADMIN: LIST ADS (with views + clicks)
------------------------------------------------------- */

export async function listAdminAds(_req, res) {
  try {
    const ads = await Ad.find().sort({ order: 1, createdAt: -1 }).lean();

    const counts = await AdView.aggregate([
      { $match: { adId: { $in: ads.map((a) => a._id) } } },
      {
        $group: {
          _id: "$adId",
          views: { $sum: 1 },
          clicks: { $sum: { $cond: [{ $ifNull: ["$clickedAt", false] }, 1, 0] } },
        },
      },
    ]);

    const byId = new Map(counts.map((c) => [String(c._id), c]));

    return res.json({
      success: true,
      data: ads.map((ad) => ({
        ...ad,
        views: byId.get(String(ad._id))?.views || 0,
        clicks: byId.get(String(ad._id))?.clicks || 0,
      })),
    });
  } catch (error) {
    console.error("List admin ads error:", error);
    return res.status(500).json({ success: false, message: "Could not load ads." });
  }
}

/* -------------------------------------------------------
   ADMIN: CREATE
------------------------------------------------------- */

export async function createAd(req, res) {
  try {
    const { title, description, tag, image, link, order, isActive, startsAt, endsAt } =
      req.body || {};

    if (!String(title || "").trim()) {
      return res.status(400).json({ success: false, message: "Title is required." });
    }
    if (!image || !isValidUrl(image)) {
      return res
        .status(400)
        .json({ success: false, message: "A valid image URL (http/https) is required." });
    }
    if (link && !isValidUrl(link)) {
      return res
        .status(400)
        .json({ success: false, message: "Link must start with http:// or https://" });
    }

    const ad = await Ad.create({
      title: String(title).trim(),
      description: String(description || "").trim(),
      tag: String(tag || "").trim() || undefined,
      image: String(image).trim(),
      link: String(link || "").trim(),
      order: Number(order) || 0,
      isActive: toBool(isActive, true),
      startsAt: toDateOrNull(startsAt),
      endsAt: toDateOrNull(endsAt),
    });

    return res.status(201).json({ success: true, data: ad });
  } catch (error) {
    console.error("Create ad error:", error);
    return res.status(500).json({ success: false, message: "Could not create ad." });
  }
}

/* -------------------------------------------------------
   ADMIN: UPDATE (any field optional)
------------------------------------------------------- */

export async function updateAd(req, res) {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid ad ID." });
    }

    const ad = await Ad.findById(id);
    if (!ad) return res.status(404).json({ success: false, message: "Ad not found." });

    const { title, description, tag, image, link, order, isActive, startsAt, endsAt } =
      req.body || {};

    if (title !== undefined && !String(title).trim()) {
      return res.status(400).json({ success: false, message: "Title cannot be empty." });
    }
    if (image !== undefined && !isValidUrl(image)) {
      return res.status(400).json({ success: false, message: "Invalid image URL." });
    }
    if (link && !isValidUrl(link)) {
      return res.status(400).json({ success: false, message: "Invalid link." });
    }

    if (title !== undefined) ad.title = String(title).trim();
    if (description !== undefined) ad.description = String(description).trim();
    if (tag !== undefined) ad.tag = String(tag).trim() || "SPONSORED";
    if (image !== undefined) ad.image = String(image).trim();
    if (link !== undefined) ad.link = String(link).trim();
    if (order !== undefined) ad.order = Number(order) || 0;
    if (isActive !== undefined) ad.isActive = toBool(isActive);
    if (startsAt !== undefined) ad.startsAt = toDateOrNull(startsAt);
    if (endsAt !== undefined) ad.endsAt = toDateOrNull(endsAt);

    await ad.save();

    return res.json({ success: true, data: ad });
  } catch (error) {
    console.error("Update ad error:", error);
    return res.status(500).json({ success: false, message: "Could not update ad." });
  }
}

/* -------------------------------------------------------
   ADMIN: DELETE (also removes its tracking records)
------------------------------------------------------- */

export async function deleteAd(req, res) {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid ad ID." });
    }

    const ad = await Ad.findByIdAndDelete(id);
    if (!ad) return res.status(404).json({ success: false, message: "Ad not found." });

    await AdView.deleteMany({ adId: id });

    return res.json({ success: true, message: "Ad deleted successfully." });
  } catch (error) {
    console.error("Delete ad error:", error);
    return res.status(500).json({ success: false, message: "Could not delete ad." });
  }
}

/* -------------------------------------------------------
   ADMIN: WHO VIEWED / CLICKED
------------------------------------------------------- */

export async function getAdInteractions(req, res) {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid ad ID." });
    }

    const ad = await Ad.findById(id).lean();
    if (!ad) return res.status(404).json({ success: false, message: "Ad not found." });

    const [views, clicks, rows] = await Promise.all([
      AdView.countDocuments({ adId: id }),
      AdView.countDocuments({ adId: id, clickedAt: { $ne: null } }),
      AdView.find({ adId: id }).sort({ clickedAt: -1, viewedAt: -1 }).limit(500).lean(),
    ]);

    const deviceIds = [...new Set(rows.map((r) => r.deviceId).filter(Boolean))];
    const userIds = [
      ...new Set(
        rows.map((r) => String(r.userId || "")).filter((v) => mongoose.isValidObjectId(v))
      ),
    ];

    const [users, devices] = await Promise.all([
      userIds.length
        ? Usercbt.find({ _id: { $in: userIds } })
            .select("name fullName firstName lastName username email phone")
            .lean()
        : [],
      deviceIds.length
        ? Device.find({ deviceId: { $in: deviceIds } })
            .select("deviceId platform appVersion deviceModel")
            .lean()
        : [],
    ]);

    const userById = new Map(users.map((u) => [String(u._id), u]));
    const deviceById = new Map(devices.map((d) => [d.deviceId, d]));

    return res.json({
      success: true,
      views,
      clicks,
      ad: { _id: ad._id, title: ad.title, image: ad.image, link: ad.link || null },
      interactions: rows.map((row) => {
        const user = userById.get(String(row.userId || ""));
        const device = deviceById.get(row.deviceId);

        return {
          deviceId: row.deviceId,
          userId: row.userId || null,
          name: displayName(user),
          email: user?.email || null,
          phone: user?.phone || null,
          platform: device?.platform || null,
          deviceModel: device?.deviceModel || null,
          appVersion: device?.appVersion || null,
          viewedAt: row.viewedAt || null,
          clickedAt: row.clickedAt || null,
          clickCount: row.clickCount || 0,
          clicked: Boolean(row.clickedAt),
        };
      }),
    });
  } catch (error) {
    console.error("Ad interactions error:", error);
    return res.status(500).json({ success: false, message: "Could not load ad activity." });
  }
}