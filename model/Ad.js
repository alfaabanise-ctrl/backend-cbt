import mongoose from "mongoose";

const adSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 300, default: "" },
    tag: { type: String, trim: true, maxlength: 40, default: "SPONSORED" },
    image: { type: String, required: true }, // public path e.g. /uploads/ads/abc.webp
    link: { type: String, trim: true, default: "" }, // optional URL opened on tap
    isActive: { type: Boolean, default: true },
    order: { type: Number, default: 0 }, // lower = first
    startsAt: { type: Date, default: null }, // optional schedule
    endsAt: { type: Date, default: null },
    views: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export default mongoose.model("Ad", adSchema);