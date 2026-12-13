import mongoose from 'mongoose'

// One document per notification you post
const notificationSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true },
    path: { type: String },                                   // page to open on tap
    image: { type: String },                                  // optional banner image (https URL)
    type: { type: String, enum: ['news', 'property'], default: 'news' },
    audience: { type: String, enum: ['all', 'user'], default: 'all' },
    targetUserId: { type: String, index: true }               // only for audience "user"
  },
  { timestamps: true }                                        // createdAt, updatedAt
)

notificationSchema.index({ createdAt: -1 })

// One document per (notification, user) who tapped / opened it.
// Kept in its own collection so a broadcast to thousands of users stays fast.
const readSchema = new mongoose.Schema({
  notificationId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  userId: { type: String, required: true },
  clickedAt: { type: Date, default: Date.now }
})

readSchema.index({ notificationId: 1, userId: 1 }, { unique: true })
readSchema.index({ userId: 1 })

export const NotificationRead =
  mongoose.models.NotificationRead || mongoose.model('NotificationRead', readSchema)

export default mongoose.models.Notification || mongoose.model('Notification', notificationSchema)