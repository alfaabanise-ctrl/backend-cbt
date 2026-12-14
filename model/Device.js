
import mongoose from 'mongoose'

// One record per phone. A user logged in on 10 phones has 10 records.
const deviceSchema = new mongoose.Schema({
  deviceId: {
    type: String,
    trim: true,
  },

  // Push token may be added later.
  // Undefined means no FCM token has been registered yet.
  token: {
    type: String,
    default: undefined,
    trim: true,
  },

  platform: {
    type: String,
    default: '',
  },

  appVersion: {
    type: String,
    default: '',
  },

  userId: {
    type: String,
    default: '', // '' means guest
    index: true,
  },

  updatedAt: {
    type: Date,
    default: Date.now,
  },
})

// One device record per deviceId.
// Sparse allows old records without a deviceId.
deviceSchema.index(
  { deviceId: 1 },
  {
    unique: true,
    sparse: true,
  }
)

// Only actual, non-empty FCM tokens must be unique.
// Multiple devices can exist without an FCM token.
deviceSchema.index(
  { token: 1 },
  {
    unique: true,
    partialFilterExpression: {
      token: {
        $type: 'string',
        $gt: '',
      },
    },
  }
)

export default mongoose.models.Device ||
  mongoose.model('Device', deviceSchema)
