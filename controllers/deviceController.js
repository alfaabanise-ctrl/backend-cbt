import Device from '../model/Device.js'
import { sendToToken, sendToTopic } from '../service/firebase.js'

// The app calls this after login to save the phone's token
export async function registerDevice(req, res) {
  try {
    const { token } = req.body
    const userId = String(req.user?.id || req.body.userId || '')
    if (!token) return res.status(400).json({ message: 'token is required' })

    await Device.findOneAndUpdate(
      { token },
      { userId, token, updatedAt: new Date() },
      { upsert: true, new: true }
    )
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Admin: send to everyone
export async function broadcastPush(req, res) {
  try {
    const { title, body } = req.body
    if (!title || !body) return res.status(400).json({ message: 'title and body required' })
    await sendToTopic('all', title, body)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Admin: send to one user (all their phones)
export async function pushToUser(req, res) {
  try {
    const { userId, title, body } = req.body
    const devices = await Device.find({ userId: String(userId) })
    if (!devices.length) return res.status(404).json({ message: 'No device for this user' })

    let sent = 0
    for (const d of devices) {
      if (await sendToToken(d.token, title, body)) sent++
    }
    res.json({ ok: true, sent })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}