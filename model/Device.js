import mongoose from 'mongoose'

// One record per phone. A user logged in on 10 phones has 10 records.
const deviceSchema = new mongoose.Schema({
  deviceId: { type: String },
  token: { type: String, unique: true, sparse: true }, // push token, may come later
  platform: { type: String, default: '' },
  appVersion: { type: String, default: '' },
  userId: { type: String, default: '', index: true }, // '' means guest
  updatedAt: { type: Date, default: Date.now }
})

// sparse: old records without a deviceId do not clash
deviceSchema.index({ deviceId: 1 }, { unique: true, sparse: true })

export default mongoose.models.Device || mongoose.model('Device', deviceSchema)