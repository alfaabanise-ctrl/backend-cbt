import mongoose from "mongoose";

const adViewSchema = new mongoose.Schema({
  adId: { type: mongoose.Schema.Types.ObjectId, ref: "Ad", required: true, index: true },
  deviceId: { type: String, required: true },
  userId: { type: String, default: null },
  viewedAt: { type: Date, default: Date.now },
  clickedAt: { type: Date, default: null }, // first click
  clickCount: { type: Number, default: 0 },
});

// one record per device per ad
adViewSchema.index({ adId: 1, deviceId: 1 }, { unique: true });

export default mongoose.model("AdView", adViewSchema);