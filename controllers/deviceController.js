import mongoose from 'mongoose'
import Device from '../model/Device.js'
import Notification from '../model/Notification.js'
import NotificationView from '../model/NotificationView.js'
import { sendToToken, sendToTopic } from '../service/firebase.js'

// Your website hosts. A full link on these hosts is converted to an in-app path.
const SITE_HOSTS = ['examtips.abanise.com', 'www.examtips.abanise.com']

const TYPES = ['news', 'property']
const cleanType = (t) => (TYPES.includes(t) ? t : 'news')

// Accepts "/post/my-slug", "/news?tab=latest", your own site link, or any external https link.
// Returns an in-app path, a full https URL (external), or undefined if empty or invalid.
function safePath(input) {
  if (typeof input !== 'string') return undefined
  let p = input.trim()
  if (!p) return undefined

  if (/^https?:\/\//i.test(p)) {
    let u
    try {
      u = new URL(p)
    } catch {
      return undefined
    }

    if (SITE_HOSTS.includes(u.hostname)) {
      // Your own website: convert to an in-app path
      p = u.pathname + u.search + u.hash
    } else {
      // External link: kept as a full link and opened in the phone's browser. https only.
      if (u.protocol !== 'https:' || u.username || u.password) return undefined
      return u.href.length <= 2048 ? u.href : undefined
    }
  }

  if (!p.startsWith('/') || p.startsWith('//')) return undefined
  if (p.includes('..') || p.includes('\\')) return undefined
  if (!/^\/[a-zA-Z0-9\-._~\/?=&%#]*$/.test(p)) return undefined
  return p
}

// Optional banner image: must be a full https URL. Returns the clean URL or undefined.
function safeImage(input) {
  if (typeof input !== 'string') return undefined
  const v = input.trim()
  if (!v) return undefined
  try {
    const u = new URL(v)
    if (u.protocol !== 'https:' || u.username || u.password) return undefined
    return u.href.length <= 2048 ? u.href : undefined
  } catch {
    return undefined
  }
}

// FCM data values must be strings. "nid" lets the app report which notification was tapped.
const pushData = (page, record) => ({
  ...(page ? { url: page } : {}),
  ...(record.image ? { image: record.image } : {}),
  nid: String(record._id)
})

const cleanDeviceId = (v) => {
  const id = String(v || '').trim()
  return /^[A-Za-z0-9_-]{16,64}$/.test(id) ? id : ''
}

// The phone calling, and the user on it (if logged in)
function getViewer(req) {
  const deviceId = cleanDeviceId(
    req.get('x-device-id') || req.body?.deviceId || req.query?.deviceId
  )
  const userId = String(req.user?.id || '')
  return { deviceId, userId }
}

// Which notifications this phone is allowed to see
function visibleTo({ deviceId, userId }) {
  const targets = [`device:${deviceId}`, ...(userId ? [userId] : [])]
  return [{ audience: 'all' }, { audience: 'user', targetUserId: { $in: targets } }]
}

// Registers a phone on its first request, then keeps its details current
function ensureDevice(req, { deviceId, userId }) {
  const platform = String(req.get('x-platform') || '').slice(0, 20)
  const appVersion = String(req.get('x-app-version') || '').slice(0, 30)

  return Device.updateOne(
    { deviceId },
    {
      $set: {
        userId,
        updatedAt: new Date(),
        ...(platform ? { platform } : {}),
        ...(appVersion ? { appVersion } : {})
      }
    },
    { upsert: true }
  ).catch((err) => console.error('Device save failed:', err.message))
}

/* ------------------------------------------------------------------ */
/* Device registration                                                 */
/* ------------------------------------------------------------------ */

// The app calls this on start, after login and after logout
export async function registerDevice(req, res) {
  try {
    const { token } = req.body || {}
    const { deviceId, userId } = getViewer(req)
    if (typeof token !== 'string' || !token) {
      return res.status(400).json({ message: 'token is required' })
    }
    if (!deviceId) return res.status(400).json({ message: 'deviceId is required' })

    // The same token must not stay on another record
    await Device.deleteMany({ token, deviceId: { $ne: deviceId } })
    await Device.findOneAndUpdate(
      { deviceId },
      { deviceId, token, userId, updatedAt: new Date() },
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
    const { title, body, path, type, image } = req.body
    if (!title || !body) return res.status(400).json({ message: 'title and body required' })

    const page = safePath(path)
    if (path && !page) {
      return res.status(400).json({ message: 'Invalid path. Use /page/slug or a full https:// link.' })
    }

    const img = safeImage(image)
    if (image && !img) {
      return res.status(400).json({ message: 'Invalid image. Use a full https:// image link.' })
    }

    record = await Notification.create({
      title,
      body,
      path: page,
      image: img,
      type: cleanType(type),
      audience: 'all'
    })

    await sendToTopic('all', title, body, pushData(page, record))
    res.json({ ok: true, id: record._id, opens: page || null })
  } catch (err) {
    if (record) await record.deleteOne().catch(() => {})
    res.status(500).json({ message: err.message })
  }
}

// Admin: send to one phone (deviceId) or to all phones of one user (userId)
export async function pushToUser(req, res) {
  let record
  try {
    const { userId, title, body, path, type, image } = req.body
    const deviceId = cleanDeviceId(req.body.deviceId)
    if ((!userId && !deviceId) || !title || !body) {
      return res.status(400).json({ message: 'deviceId or userId, title and body required' })
    }

    const page = safePath(path)
    if (path && !page) {
      return res.status(400).json({ message: 'Invalid path. Use /page/slug or a full https:// link.' })
    }

    const img = safeImage(image)
    if (image && !img) {
      return res.status(400).json({ message: 'Invalid image. Use a full https:// image link.' })
    }

    // Only phones that have a push token can receive a push
    const devices = await Device.find({
      ...(deviceId ? { deviceId } : { userId: String(userId) }),
      token: { $exists: true }
    })
    if (!devices.length) return res.status(404).json({ message: 'No device found' })

    record = await Notification.create({
      title,
      body,
      path: page,
      image: img,
      type: cleanType(type),
      audience: 'user',
      targetUserId: deviceId ? `device:${deviceId}` : String(userId)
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
export async function notifyContent(path, title, body = 'Tap to read more', type = 'news', image) {
  let record
  try {
    const page = safePath(path)
    if (!page) return
    const img = safeImage(image)

    record = await Notification.create({
      title,
      body,
      path: page,
      image: img,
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
/* Admin: history, who viewed and clicked, delete                      */
/* ------------------------------------------------------------------ */

// Newest first, with the number of phones that viewed and clicked each one
export async function listAdminNotifications(req, res) {
  try {
    const items = await Notification.find().sort({ createdAt: -1 }).limit(100).lean()

    const counts = await NotificationView.aggregate([
      { $match: { notificationId: { $in: items.map((i) => i._id) } } },
      {
        $group: {
          _id: '$notificationId',
          views: { $sum: 1 },
          clicks: { $sum: { $cond: [{ $ifNull: ['$clickedAt', false] }, 1, 0] } }
        }
      }
    ])
    const byId = new Map(counts.map((c) => [String(c._id), c]))

    res.json(
      items.map((i) => ({
        ...i,
        views: byId.get(String(i._id))?.views || 0,
        clicks: byId.get(String(i._id))?.clicks || 0
      }))
    )
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Which phones viewed or clicked one notification
export async function getNotificationClicks(req, res) {
  try {
    const { id } = req.params
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid id' })

    const [views, clicks, rows] = await Promise.all([
      NotificationView.countDocuments({ notificationId: id }),
      NotificationView.countDocuments({ notificationId: id, clickedAt: { $ne: null } }),
      NotificationView.find({ notificationId: id }).sort({ viewedAt: -1 }).limit(500).lean()
    ])

    res.json({
      views,
      total: clicks,
      devices: rows.map((r) => ({
        deviceId: r.deviceId,
        userId: r.userId || null,
        viewedAt: r.viewedAt,
        clickedAt: r.clickedAt || null
      }))
    })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Delete a notification and its view records
export async function deleteNotification(req, res) {
  try {
    const { id } = req.params
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid id' })

    const doc = await Notification.findByIdAndDelete(id)
    if (!doc) return res.status(404).json({ message: 'Notification not found' })

    await NotificationView.deleteMany({ notificationId: id })
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

/* ------------------------------------------------------------------ */
/* App: list (counts a view) and click                                 */
/* ------------------------------------------------------------------ */

// Save that this phone has seen these notifications
function saveViews(ids, { deviceId, userId }) {
  if (!ids.length) return Promise.resolve()
  return NotificationView.bulkWrite(
    ids.map((notificationId) => ({
      updateOne: {
        filter: { notificationId, deviceId },
        update: {
          $setOnInsert: { viewedAt: new Date() },
          ...(userId ? { $set: { userId } } : {})
        },
        upsert: true
      }
    })),
    { ordered: false }
  )
}

export async function myNotifications(req, res) {
  try {
    const viewer = getViewer(req)
    if (!viewer.deviceId) return res.status(400).json({ message: 'deviceId is required' })

    await ensureDevice(req, viewer)

    const items = await Notification.find({ $or: visibleTo(viewer) })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()
    const ids = items.map((i) => i._id)

    const clicked = await NotificationView.find({
      deviceId: viewer.deviceId,
      notificationId: { $in: ids },
      clickedAt: { $ne: null }
    })
      .select('notificationId')
      .lean()
    const readSet = new Set(clicked.map((r) => String(r.notificationId)))

    // A failed view count must not break the list
    await saveViews(ids, viewer).catch((err) => console.error('View save failed:', err.message))

    res.json(
      items.map((i) => ({
        id: String(i._id),
        title: i.title,
        body: i.body,
        path: i.path || '',
        image: i.image || '',
        type: i.type,
        createdAt: i.createdAt,
        read: readSet.has(String(i._id))
      }))
    )
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Called when the phone taps a notification (in the tray or in the app list)
export async function markNotificationRead(req, res) {
  try {
    const viewer = getViewer(req)
    if (!viewer.deviceId) return res.status(400).json({ message: 'deviceId is required' })

    const { id } = req.params
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid id' })

    await ensureDevice(req, viewer)

    const exists = await Notification.exists({ _id: id, $or: visibleTo(viewer) })
    if (!exists) return res.status(404).json({ message: 'Notification not found' })

    await saveViews([id], viewer)
    // Keep the first click time
    await NotificationView.updateOne(
      { notificationId: id, deviceId: viewer.deviceId, clickedAt: null },
      { $set: { clickedAt: new Date() } }
    )
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}