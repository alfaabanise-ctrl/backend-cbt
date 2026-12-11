import mongoose from 'mongoose'

const deviceSchema = new mongoose.Schema({
  userId: { type: String, index: true },
  token: { type: String, required: true, unique: true },
  updatedAt: { type: Date, default: Date.now }
})

export default mongoose.model('Device', deviceSchema)