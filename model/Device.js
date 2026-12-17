// ../model/Device.js
import mongoose from 'mongoose'
const subscriptionSchema = new mongoose.Schema({
  endpoint: String,
  keys: { p256dh: String, auth: String }
}, { _id: false })
// One record per phone. A user logged in on 10 phones has 10 records.
const deviceSchema = new mongoose.Schema({
  deviceId: { type: String, trim: true },
  subscription: { type: subscriptionSchema, default: undefined },

  // Push token may be added later.
  token: { type: String, default: undefined, trim: true },

  platform: { type: String, default: '' },
  appVersion: { type: String, default: '' },

  // e.g. "Samsung SM-S918B" (was missing, so it was never saved)
  deviceModel: { type: String, default: '' },

  // The user who most recently used this device. '' means guest.
  userId: { type: String, default: '', index: true },

  // Last time the app was opened on this device
  lastOpenedAt: { type: Date, default: null, index: true },

  // How many separate times the app was opened
  openCount: { type: Number, default: 0 },

  updatedAt: { type: Date, default: Date.now },
})

deviceSchema.index({ deviceId: 1 }, { unique: true, sparse: true })

deviceSchema.index(
  { token: 1 },
  {
    unique: true,
    partialFilterExpression: { token: { $type: 'string', $gt: '' } },
  }
)

export default mongoose.models.Device ||
  mongoose.model('Device', deviceSchema)