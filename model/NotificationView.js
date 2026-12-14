import mongoose from 'mongoose'

const viewSchema = new mongoose.Schema({
  notificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Notification', required: true },
  deviceId: { type: String, required: true },
  userId: { type: String, default: '' },
  viewedAt: { type: Date },
  clickedAt: { type: Date }
})

viewSchema.index({ notificationId: 1, deviceId: 1 }, { unique: true })

export default mongoose.models.NotificationView || mongoose.model('NotificationView', viewSchema)