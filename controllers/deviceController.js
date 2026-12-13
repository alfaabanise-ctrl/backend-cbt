import mongoose from 'mongoose'
import Device from '../model/Device.js'
import Notification, { NotificationRead } from '../model/Notification.js'
import { sendToToken, sendToTopic } from '../service/firebase.js'

// Your website hosts. A full link on these hosts is converted to an in-app path.
const SITE_HOSTS = ['examtips.abanise.com', 'www.examtips.abanise.com']

const TYPES = ['news', 'property']
const cleanType = (t) => (TYPES.includes(t) ? t : 'news')

// Accepts "/post/my-slug", "/news?tab=latest" or "https://examtips.abanise.com/post/my-slug".
// Returns a safe in-app path, or undefined if the input is empty or invalid.
function safePath(input) {
  if (typeof input !== 'string') return undefined
  let p = input.trim()
  if (!p) return undefined

  if (/^https?:\/\//i.test(p)) {
    try {
      const u = new URL(p)
      if (!SITE_HOSTS.includes(u.hostname)) return undefined
      p = u.pathname + u.search + u.hash
    } catch {
      return undefined
    }
  }

  if (!p.startsWith('/') || p.startsWith('//')) return undefined
  if (p.includes('..') || p.includes('\\')) return undefined
  if (!/^\/[a-zA-Z0-9\-._~\/?=&%#]*$/.test(p)) return undefined
  return p
}

// FCM data values must be strings. "nid" lets the app report which notification was tapped.
const pushData = (page, record) => ({
  ...(page ? { url: page } : {}),
  nid: String(record._id)
})

/* ------------------------------------------------------------------ */
/* Device registration                                                 */
/* ------------------------------------------------------------------ */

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

/* ------------------------------------------------------------------ */
/* Sending (every send is saved)                                       */
/* ------------------------------------------------------------------ */

// Admin: send to everyone
export async function broadcastPush(req, res) {
  let record
  try {
    const { title, body, path, type } = req.body
    if (!title || !body) return res.status(400).json({ message: 'title and body required' })

    const page = safePath(path)
    if (path && !page) {
      return res.status(400).json({ message: 'Invalid path. Use /page/slug or a link on your website.' })
    }

    // Save first so the push can carry the notification id
    record = await Notification.create({
      title,
      body,
      path: page,
      type: cleanType(type),
      audience: 'all'
    })

    await sendToTopic('all', title, body, pushData(page, record))
    res.json({ ok: true, id: record._id, opens: page || null })
  } catch (err) {
    // Nothing was delivered, so do not keep it in the history
    if (record) await record.deleteOne().catch(() => {})
    res.status(500).json({ message: err.message })
  }
}

// Admin: send to one user (all their phones)
export async function pushToUser(req, res) {
  let record
  try {
    const { userId, title, body, path, type } = req.body
    if (!userId || !title || !body) {
      return res.status(400).json({ message: 'userId, title and body required' })
    }

    const page = safePath(path)
    if (path && !page) {
      return res.status(400).json({ message: 'Invalid path. Use /page/slug or a link on your website.' })
    }

    const devices = await Device.find({ userId: String(userId) })
    if (!devices.length) return res.status(404).json({ message: 'No device for this user' })

    record = await Notification.create({
      title,
      body,
      path: page,
      type: cleanType(type),
      audience: 'user',
      targetUserId: String(userId)
    })

    let sent = 0
    for (const d of devices) {
      if (await sendToToken(d.token, title, body, pushData(page, record))) sent++
    }

    if (sent === 0) {
      await record.deleteOne()
      return res.status(502).json({ message: 'Push could not be delivered to any device' })
    }

    res.json({ ok: true, id: record._id, sent, opens: page || null })
  } catch (err) {
    if (record) await record.deleteOne().catch(() => {})
    res.status(500).json({ message: err.message })
  }
}

// Automatic push when you publish anything. Also saved to the history.
// Usage: notifyContent(`/post/${post.slug}`, post.title)
//        notifyContent(`/news/${article.slug}`, article.title, 'Tap to read the full story', 'news')
export async function notifyContent(path, title, body = 'Tap to read more', type = 'news') {
  let record
  try {
    const page = safePath(path)
    if (!page) return

    record = await Notification.create({
      title,
      body,
      path: page,
      type: cleanType(type),
      audience: 'all'
    })

    await sendToTopic('all', title, body, pushData(page, record))
  } catch (err) {
    if (record) await record.deleteOne().catch(() => {})
    console.error('Push failed:', err.code || err.message)
  }
}

// Kept so existing calls still work
export function notifyNewArticle(article) {
  return notifyContent(`/news/${article.slug}`, article.title, 'Tap to read the full story', 'news')
}

/* ------------------------------------------------------------------ */
/* Admin: history, who tapped, delete                                  */
/* ------------------------------------------------------------------ */

// Newest first, with the number of users who tapped each one
export async function listAdminNotifications(req, res) {
  try {
    const items = await Notification.find().sort({ createdAt: -1 }).limit(100).lean()
    const ids = items.map((i) => i._id)

    const counts = await NotificationRead.aggregate([
      { $match: { notificationId: { $in: ids } } },
      { $group: { _id: '$notificationId', clicks: { $sum: 1 } } }
    ])
    const clicksById = new Map(counts.map((c) => [String(c._id), c.clicks]))

    res.json(items.map((i) => ({ ...i, clicks: clicksById.get(String(i._id)) || 0 })))
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Which users tapped one notification
export async function getNotificationClicks(req, res) {
  try {
    const { id } = req.params
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid id' })

    const rows = await NotificationRead.find({ notificationId: id })
      .sort({ clickedAt: -1 })
      .limit(500)
      .lean()

    res.json({ total: rows.length, users: rows.map((r) => ({ userId: r.userId, clickedAt: r.clickedAt })) })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Delete a notification and its tap records
export async function deleteNotification(req, res) {
  try {
    const { id } = req.params
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid id' })

    const doc = await Notification.findByIdAndDelete(id)
    if (!doc) return res.status(404).json({ message: 'Notification not found' })

    await NotificationRead.deleteMany({ notificationId: id })
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

/* ------------------------------------------------------------------ */
/* Users: their list and marking one as opened                         */
/* ------------------------------------------------------------------ */

// Newest first: everything sent to everyone, plus what was sent to this user
export async function myNotifications(req, res) {
  try {
    const userId = String(req.user?.id || '')
    if (!userId) return res.status(401).json({ message: 'Login required' })

    const items = await Notification.find({
      $or: [{ audience: 'all' }, { audience: 'user', targetUserId: userId }]
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()

    const reads = await NotificationRead.find({
      userId,
      notificationId: { $in: items.map((i) => i._id) }
    })
      .select('notificationId')
      .lean()
    const readSet = new Set(reads.map((r) => String(r.notificationId)))

    res.json(
      items.map((i) => ({
        id: String(i._id),
        title: i.title,
        body: i.body,
        path: i.path || '',
        type: i.type,
        createdAt: i.createdAt,
        read: readSet.has(String(i._id))
      }))
    )
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Called when the user taps a notification (in the tray or in the app list)
export async function markNotificationRead(req, res) {
  try {
    const userId = String(req.user?.id || '')
    if (!userId) return res.status(401).json({ message: 'Login required' })

    const { id } = req.params
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid id' })

    const exists = await Notification.exists({ _id: id })
    if (!exists) return res.status(404).json({ message: 'Notification not found' })

    await NotificationRead.updateOne(
      { notificationId: id, userId },
      { $setOnInsert: { clickedAt: new Date() } },
      { upsert: true }
    )
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}