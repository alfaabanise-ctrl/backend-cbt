import mongoose from 'mongoose'
import Device from '../model/Device.js'
import Notification from '../model/Notification.js'
import NotificationView from '../model/NotificationView.js'
import Usercbt from '../model/Users.js' // <-- adjust path/name to your User model
import { sendToToken, sendToTopic } from '../service/firebase.js'
import { sendWebPush, sendWebToAll } from '../service/webpush.js'
// Your website hosts
const SITE_HOSTS = [
  'examtips.abanise.com',
  'www.examtips.abanise.com'
]

const TYPES = ['news', 'property']

const cleanType = (type) =>
  TYPES.includes(type) ? type : 'news'

// Validate device ID
const cleanDeviceId = (value) => {
  const id = String(value || '').trim()
  return /^[A-Za-z0-9_-]{16,64}$/.test(id) ? id : ''
}

// Build a readable name from whatever fields the User model has
const displayName = (user) => {
  if (!user) return null

  const full =
    user.fullName ||
    user.name ||
    [user.firstName, user.lastName].filter(Boolean).join(' ')

  return (full || user.username || '').trim() || null
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Validate notification path
function safePath(input) {
  if (typeof input !== 'string') return undefined

  let path = input.trim()
  if (!path) return undefined

  if (/^https?:\/\//i.test(path)) {
    let url

    try {
      url = new URL(path)
    } catch {
      return undefined
    }

    if (SITE_HOSTS.includes(url.hostname)) {
      path = url.pathname + url.search + url.hash
    } else {
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password
      ) return undefined

      return url.href.length <= 2048 ? url.href : undefined
    }
  }

  if (!path.startsWith('/') || path.startsWith('//')) {
    return undefined
  }

  if (path.includes('..') || path.includes('\\')) {
    return undefined
  }

  if (!/^\/[a-zA-Z0-9\-._~\/?=&%#]*$/.test(path)) {
    return undefined
  }

  return path
}

// Validate image URL
function safeImage(input) {
  if (typeof input !== 'string') return undefined

  const value = input.trim()
  if (!value) return undefined

  try {
    const url = new URL(value)

    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password
    ) return undefined

    return url.href.length <= 2048 ? url.href : undefined
  } catch {
    return undefined
  }
}

// FCM notification data
const pushData = (page, record) => ({
  ...(page ? { url: page } : {}),
  ...(record.image ? { image: record.image } : {}),
  nid: String(record._id)
})

/* -------------------------------------------------------
   VIEWER
------------------------------------------------------- */

// User ID comes from your requireUserId middleware.
// Device ID comes from the frontend header.
function getViewer(req) {
  const deviceId = cleanDeviceId(
    req.get('x-device-id') ||
    req.body?.deviceId ||
    req.query?.deviceId
  )

  const userId = String(req.user?.id || '')

  return { deviceId, userId }
}

// Validate that login middleware has populated req.user
function validateViewer(viewer) {
  if (!viewer.userId || !mongoose.isValidObjectId(viewer.userId)) {
    return false
  }

  return Boolean(viewer.deviceId)
}

// Notifications visible to this device and account
function visibleTo({ deviceId, userId }) {
  const targets = [
    `device:${deviceId}`,
    userId
  ]

  return [
    { audience: 'all' },
    {
      audience: 'user',
      targetUserId: { $in: targets }
    }
  ]
}

/* -------------------------------------------------------
   DEVICE REGISTRATION / UPDATE
------------------------------------------------------- */

// Save or update a device.
// FCM token is optional because it may not be available yet.
async function ensureDevice(req, { deviceId, userId }, token, subscription) {
  const platform = String(
    req.get('x-platform') || ''
  ).slice(0, 20)

  const appVersion = String(
    req.get('x-app-version') || ''
  ).slice(0, 30)

  // Exact phone model, e.g. "Samsung SM-S918B" or "iPhone 14 Pro".
  // The app must send this in an `x-device-model` header.
  const deviceModel = String(
    req.get('x-device-model') || ''
  ).slice(0, 60)

  // Move an FCM token if it belongs to another device.
  if (token) {
    await Device.deleteMany({
      token,
      deviceId: { $ne: deviceId }
    })
  }

  const updateData = {
    userId,
    updatedAt: new Date(),
    ...(platform ? { platform } : {}),
    ...(appVersion ? { appVersion } : {}),
    ...(deviceModel ? { deviceModel } : {}),
    ...(token ? { token } : {})
  }

  if (subscription) {
    await Device.updateMany(
      { 'subscription.endpoint': subscription.endpoint, deviceId: { $ne: deviceId } },
      { $unset: { subscription: 1 } }
    )
    updateData.subscription = subscription
  }

  const save = () =>
    Device.findOneAndUpdate(
      { deviceId },
      {
        $set: updateData,
        $setOnInsert: { deviceId },
        ...(token ? { $unset: { subscription: 1 } } : {}),
        ...(subscription ? { $unset: { token: 1 } } : {})
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    )

  

  try {
    return await save()
  } catch (error) {
    // Two requests created the same new device at once.
    // The record exists now, so the retry updates it.
    if (error?.code === 11000) return save()
    throw error
  }
}

// Called when the app starts, when the user logs in,
// and when an FCM token becomes available.
export async function registerDevice(req, res) {
  try {
    const viewer = getViewer(req)

    if (!viewer.deviceId) {
      return res.status(400).json({
        success: false,
        message: 'Valid deviceId is required.'
      })
    }

    if (!validateViewer(viewer)) {
      return res.status(401).json({
        success: false,
        message: 'Please log in again.'
      })
    }

    const { token, subscription } = req.body || {}

    if (subscription !== undefined && !(
      subscription?.endpoint?.startsWith('https://') &&
      subscription?.keys?.p256dh &&
      subscription?.keys?.auth
    )) {
      return res.status(400).json({ success: false, message: 'Invalid subscription.' })
    }

       const device = await ensureDevice(req, viewer, token?.trim(), subscription)

    return res.status(200).json({
      success: true,
      message: token
        ? 'Device and push token registered successfully.'
        : 'Device registered successfully.',
      data: {
        deviceId: device.deviceId,
        userId: device.userId,
        platform: device.platform,
        deviceModel: device.deviceModel,
        appVersion: device.appVersion,
        pushEnabled: Boolean(device.token || device.subscription?.endpoint)
      }
    })

  } catch (error) {
    console.error('Register device error:', error)

    return res.status(500).json({
      success: false,
      message: 'Could not register device.'
    })
  }
}

/* -------------------------------------------------------
   APP: RECORD THAT THE APP WAS OPENED
------------------------------------------------------- */

// Called when the app starts and when it returns from the background.
// Opens within 60 seconds of each other count as one open.
export async function appOpened(req, res) {
  try {
    const viewer = getViewer(req)

    if (!validateViewer(viewer)) {
      return res.status(401).json({
        success: false,
        message: 'Please log in and provide a valid device ID.'
      })
    }

    // Make sure the device exists and is linked to this user
    await ensureDevice(req, viewer)

    const cutoff = new Date(Date.now() - 60 * 1000)

    const result = await Device.updateOne(
      {
        deviceId: viewer.deviceId,
        $or: [
          { lastOpenedAt: null },
          { lastOpenedAt: { $lt: cutoff } }
        ]
      },
      {
        $set: { lastOpenedAt: new Date() },
        $inc: { openCount: 1 }
      }
    )

    return res.json({
      success: true,
      counted: result.modifiedCount > 0
    })

  } catch (error) {
    console.error('App opened error:', error)

    return res.status(500).json({
      success: false,
      message: 'Could not record app open.'
    })
  }
}

/* -------------------------------------------------------
   ADMIN: LIST DEVICES, USERS AND LAST OPEN
------------------------------------------------------- */

export async function listDevices(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20))
    const search = String(req.query.search || '').trim().slice(0, 80)
    const platform = String(req.query.platform || '').trim().slice(0, 20)
    const inactiveDays = parseInt(req.query.inactiveDays, 10) || 0

    const filter = {}

    if (platform) filter.platform = platform

    if (inactiveDays > 0) {
      const cutoff = new Date(Date.now() - inactiveDays * 86400000)
      filter.$and = [
        { $or: [{ lastOpenedAt: null }, { lastOpenedAt: { $lt: cutoff } }] }
      ]
    }

    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i')

      const matchedUsers = await Usercbt.find({
        $or: [
          { name: rx }, { fullName: rx }, { firstName: rx },
          { lastName: rx }, { username: rx }, { email: rx }, { phone: rx }
        ]
      })
        .setOptions({ strictQuery: false })
        .select('_id')
        .limit(200)
        .lean()

      filter.$or = [
        { deviceId: rx },
        { deviceModel: rx },
        { userId: { $in: matchedUsers.map(u => String(u._id)) } }
      ]
    }

    const day = new Date(Date.now() - 86400000)
    const week = new Date(Date.now() - 7 * 86400000)

    const [total, devices, totalDevices, active24h, active7d, withPush] =
      await Promise.all([
        Device.countDocuments(filter),

        Device.find(filter)
          .sort({ lastOpenedAt: -1, updatedAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select('deviceId userId platform appVersion deviceModel lastOpenedAt openCount updatedAt token subscription')
          .lean(),

        Device.estimatedDocumentCount(),
        Device.countDocuments({ lastOpenedAt: { $gte: day } }),
        Device.countDocuments({ lastOpenedAt: { $gte: week } }),
        Device.countDocuments({
          $or: [
            { token: { $exists: true, $nin: ['', null] } },
            { 'subscription.endpoint': { $exists: true } }
          ]
        })
      ])

    const userIds = [
      ...new Set(devices.map(d => d.userId).filter(id => mongoose.isValidObjectId(id)))
    ]

    const users = userIds.length
      ? await Usercbt.find({ _id: { $in: userIds } })
          .select('name fullName firstName lastName username email phone')
          .lean()
      : []

    const userById = new Map(users.map(u => [String(u._id), u]))

    return res.json({
      success: true,
      data: devices.map(d => {
        const user = userById.get(d.userId)

        return {
          deviceId: d.deviceId,
          userId: d.userId || null,
          name: displayName(user),
          email: user?.email || null,
          phone: user?.phone || null,
          platform: d.platform || null,
          deviceModel: d.deviceModel || null,
          appVersion: d.appVersion || null,
          lastOpenedAt: d.lastOpenedAt || null,
          lastSeenAt: d.updatedAt || null,
          openCount: d.openCount || 0,
          pushEnabled: Boolean(d.token || d.subscription?.endpoint)
        }
      }),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      },
      stats: { totalDevices, active24h, active7d, withPush }
    })
  } catch (error) {
    console.error('List devices error:', error)

    return res.status(500).json({ success: false, message: 'Could not load devices.' })
  }
}

/* -------------------------------------------------------
   SEND NOTIFICATION TO EVERYONE
------------------------------------------------------- */

export async function broadcastPush(req, res) {
  let record

  try {
    const { title, body, path, type, image } = req.body

    if (!title || !body) {
      return res.status(400).json({ success: false, message: 'Title and body are required.' })
    }

    const page = safePath(path)
    if (path && !page) {
      return res.status(400).json({ success: false, message: 'Invalid notification path.' })
    }

    const img = safeImage(image)
    if (image && !img) {
      return res.status(400).json({ success: false, message: 'Invalid image URL.' })
    }

    record = await Notification.create({
      title,
      body,
      path: page,
      image: img,
      type: cleanType(type),
      audience: 'all'
    })

    const data = pushData(page, record)

    // Android (Firebase) and website (web push). One failing does not stop the other.
    const [app, web] = await Promise.allSettled([
      sendToTopic('all', title, body, data),
      sendWebToAll(title, body, data)
    ])

    if (app.status === 'rejected') console.error('Firebase failed:', app.reason?.message)
    if (web.status === 'rejected') console.error('Web push failed:', web.reason?.message)
    else console.log('Web push result:', web.value)

    if (app.status === 'rejected' && web.status === 'rejected') {
      throw new Error('Both push services failed.')
    }

    return res.json({
      success: true,
      message: web.status === 'fulfilled'
        ? `Sent. Web: ${web.value.sent} of ${web.value.total} device(s).`
        : 'Sent to the app only. Web push failed.',
      id: record._id,
      opens: page || null
    })
  } catch (error) {
    console.error('Broadcast error:', error)

    if (record) {
      await record.deleteOne().catch(() => {})
    }

    return res.status(500).json({ success: false, message: 'Could not send the notification.' })
  }
}

/* -------------------------------------------------------
   SEND NOTIFICATION TO A USER OR DEVICE
------------------------------------------------------- */

export async function pushToUser(req, res) {
  let record

  try {
    const {
      userId,
      title,
      body,
      path,
      type,
      image
    } = req.body

    const deviceId = cleanDeviceId(req.body.deviceId)

    if ((!userId && !deviceId) || !title || !body) {
      return res.status(400).json({
        success: false,
        message: 'Device ID or user ID, title and body are required.'
      })
    }

    if (userId && !mongoose.isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user ID.'
      })
    }

    if (req.body.deviceId && !deviceId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid device ID.'
      })
    }

    const page = safePath(path)

    if (path && !page) {
      return res.status(400).json({
        success: false,
        message: 'Invalid notification path.'
      })
    }

    const img = safeImage(image)

    if (image && !img) {
      return res.status(400).json({
        success: false,
        message: 'Invalid image URL.'
      })
    }

    // Find devices that have registered an FCM token.
       const devices = await Device.find({
      ...(deviceId ? { deviceId } : { userId: String(userId) }),
      $or: [
        { token: { $exists: true, $nin: ['', null] } },
        { 'subscription.endpoint': { $exists: true } }
      ]
    })

    if (!devices.length) {
      return res.status(404).json({
        success: false,
        message: 'No registered push devices found.'
      })
    }

    const target = deviceId
      ? `device:${deviceId}`
      : String(userId)

    record = await Notification.create({
      title,
      body,
      path: page,
      image: img,
      type: cleanType(type),
      audience: 'user',
      targetUserId: target
    })

    let sent = 0
    let failed = 0

       for (const device of devices) {
      try {
        const ok = device.token
          ? await sendToToken(device.token, title, body, pushData(page, record))
          : await sendWebPush(device, title, body, pushData(page, record))

        if (ok) sent++
        else failed++
      } catch (error) {
        failed++
        console.error('Push delivery failed:', error.message)
      }
    }

    // Keep the notification record even if a push fails.
    // The user can still receive it when loading notifications.
    return res.json({
      success: true,
      message: `Notification sent to ${sent} of ${devices.length} device(s).`,
      id: record._id,
      sent,
      failed,
      totalDevices: devices.length,
      opens: page || null
    })

  } catch (error) {
    console.error('Push to user error:', error)

    if (record) {
      await record.deleteOne().catch(() => {})
    }

    return res.status(500).json({
      success: false,
      message: 'Could not send the notification.'
    })
  }
}

/* -------------------------------------------------------
   AUTOMATIC CONTENT NOTIFICATIONS
------------------------------------------------------- */
export async function notifyContent(
  path,
  title,
  body = 'Tap to read more',
  type = 'news',
  image
) {
  let record

  try {
    const page = safePath(path)
    if (!page || !title) return

    const img = safeImage(image)

    record = await Notification.create({
      title,
      body,
      path: page,
      image: img,
      type: cleanType(type),
      audience: 'all'
    })

    const data = pushData(page, record)

    const [app, web] = await Promise.allSettled([
      sendToTopic('all', title, body, data),
      sendWebToAll(title, body, data)
    ])

    if (app.status === 'rejected') console.error('Firebase failed:', app.reason?.message)
    if (web.status === 'rejected') console.error('Web push failed:', web.reason?.message)

    if (app.status === 'rejected' && web.status === 'rejected') {
      await record.deleteOne()
    }
  } catch (error) {
    if (record) {
      await record.deleteOne().catch(() => {})
    }

    console.error('Automatic push failed:', error.code || error.message)
  }
}

export function notifyNewArticle(article) {
  return notifyContent(
    `/news/${article.slug}`,
    article.title,
    'Tap to read the full story',
    'news'
  )
}

/* -------------------------------------------------------
   ADMIN: NOTIFICATION HISTORY
------------------------------------------------------- */

export async function listAdminNotifications(req, res) {
  try {
    const items = await Notification.find()
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()

    const counts = await NotificationView.aggregate([
      {
        $match: {
          notificationId: {
            $in: items.map(item => item._id)
          }
        }
      },
      {
        $group: {
          _id: '$notificationId',
          views: { $sum: 1 },
          clicks: {
            $sum: {
              $cond: [
                { $ifNull: ['$clickedAt', false] },
                1,
                0
              ]
            }
          }
        }
      }
    ])

    const byId = new Map(
      counts.map(count => [
        String(count._id),
        count
      ])
    )

    return res.json({
      success: true,
      data: items.map(item => ({
        ...item,
        views: byId.get(String(item._id))?.views || 0,
        clicks: byId.get(String(item._id))?.clicks || 0
      }))
    })

  } catch (error) {
    console.error('Notification history error:', error)

    return res.status(500).json({
      success: false,
      message: 'Could not load notification history.'
    })
  }
}

/* -------------------------------------------------------
   ADMIN: NOTIFICATION VIEWS AND CLICKS (WITH USER + DEVICE)
------------------------------------------------------- */

export async function getNotificationClicks(req, res) {
  try {
    const { id } = req.params

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid notification ID.'
      })
    }

    const notification = await Notification.findById(id).lean()

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      })
    }

    const [views, clicks, rows] = await Promise.all([
      NotificationView.countDocuments({ notificationId: id }),

      NotificationView.countDocuments({
        notificationId: id,
        clickedAt: { $ne: null }
      }),

      NotificationView.find({ notificationId: id })
        .sort({ clickedAt: -1, viewedAt: -1 })
        .limit(500)
        .lean()
    ])

    // Collect the ids we need to look up.
    const deviceIds = [
      ...new Set(rows.map(row => row.deviceId).filter(Boolean))
    ]

    const userIds = [
      ...new Set(
        rows
          .map(row => (row.userId ? String(row.userId) : ''))
          .filter(value => mongoose.isValidObjectId(value))
      )
    ]

    // Look up accounts and devices in parallel.
    const [users, devices] = await Promise.all([
      userIds.length
        ? Usercbt.find({ _id: { $in: userIds } })
            .select(
              'name fullName firstName lastName username email phone'
            )
            .lean()
        : [],

      deviceIds.length
        ? Device.find({ deviceId: { $in: deviceIds } })
            .select('deviceId platform appVersion deviceModel updatedAt')
            .lean()
        : []
    ])

    const userById = new Map(users.map(u => [String(u._id), u]))
    const deviceById = new Map(devices.map(d => [d.deviceId, d]))

    const interactions = rows.map(row => {
      const user = userById.get(String(row.userId || ''))
      const device = deviceById.get(row.deviceId)

      return {
        deviceId: row.deviceId,
        userId: row.userId ? String(row.userId) : null,
        name: displayName(user),
        email: user?.email || null,
        phone: user?.phone || null,
        platform: device?.platform || null,
        deviceModel: device?.deviceModel || null,
        appVersion: device?.appVersion || null,
        viewedAt: row.viewedAt || null,
        clickedAt: row.clickedAt || null,
        clicked: Boolean(row.clickedAt)
      }
    })

    return res.json({
      success: true,
      views,
      total: clicks,
      notification: {
        _id: notification._id,
        title: notification.title,
        body: notification.body,
        type: notification.type,
        audience: notification.audience,
        path: notification.path || null,
        createdAt: notification.createdAt
      },
      interactions
    })

  } catch (error) {
    console.error('Notification clicks error:', error)

    return res.status(500).json({
      success: false,
      message: 'Could not load notification activity.'
    })
  }
}

/* -------------------------------------------------------
   ADMIN: DELETE NOTIFICATION
------------------------------------------------------- */

export async function deleteNotification(req, res) {
  try {
    const { id } = req.params

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid notification ID.'
      })
    }

    const notification = await Notification.findByIdAndDelete(id)

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      })
    }

    await NotificationView.deleteMany({
      notificationId: id
    })

    return res.json({
      success: true,
      message: 'Notification deleted successfully.'
    })

  } catch (error) {
    console.error('Delete notification error:', error)

    return res.status(500).json({
      success: false,
      message: 'Could not delete the notification.'
    })
  }
}

/* -------------------------------------------------------
   SAVE NOTIFICATION VIEWS
------------------------------------------------------- */

async function saveViews(ids, { deviceId, userId }) {
  if (!ids.length) return

  return NotificationView.bulkWrite(
    ids.map(notificationId => ({
      updateOne: {
        filter: {
          notificationId,
          deviceId
        },
        update: {
          $setOnInsert: {
            viewedAt: new Date()
          },
          $set: {
            userId
          }
        },
        upsert: true
      }
    })),
    { ordered: false }
  )
}

/* -------------------------------------------------------
   APP: LOAD NOTIFICATIONS
------------------------------------------------------- */

export async function myNotifications(req, res) {
  try {
    const viewer = getViewer(req)

    if (!validateViewer(viewer)) {
      return res.status(401).json({
        success: false,
        message: 'Please log in and provide a valid device ID.'
      })
    }

    // Register or update the device automatically.
    // FCM token is not required here.
    await ensureDevice(req, viewer)

    // Find notifications for this device and its account.
    const items = await Notification.find({
      $or: visibleTo(viewer)
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()

    const ids = items.map(item => item._id)

    // Get notifications already clicked by this device.
    const clicked = await NotificationView.find({
      deviceId: viewer.deviceId,
      notificationId: { $in: ids },
      clickedAt: { $ne: null }
    })
      .select('notificationId')
      .lean()

    const readSet = new Set(
      clicked.map(row => String(row.notificationId))
    )

    // Record views without breaking notification loading.
    await saveViews(ids, viewer).catch(error => {
      console.error('Save notification views failed:', error.message)
    })

    return res.json({
      success: true,
      data: items.map(item => ({
        id: String(item._id),
        title: item.title,
        body: item.body,
        path: item.path || '',
        image: item.image || '',
        type: item.type,
        createdAt: item.createdAt,
        read: readSet.has(String(item._id))
      }))
    })

  } catch (error) {
    console.error('Load notifications error:', error)

    return res.status(500).json({
      success: false,
      message: 'Could not load notifications.'
    })
  }
}

/* -------------------------------------------------------
   APP: MARK NOTIFICATION AS READ
------------------------------------------------------- */

export async function markNotificationRead(req, res) {
  try {
    const viewer = getViewer(req)

    if (!validateViewer(viewer)) {
      return res.status(401).json({
        success: false,
        message: 'Please log in and provide a valid device ID.'
      })
    }

    const { id } = req.params

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid notification ID.'
      })
    }

    // Keep the device linked to the current account.
    await ensureDevice(req, viewer)

    // Check whether this notification is visible to the user.
    const exists = await Notification.exists({
      _id: id,
      $or: visibleTo(viewer)
    })

    if (!exists) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      })
    }

    await saveViews([id], viewer)

    // Record the first click time.
    await NotificationView.updateOne(
      {
        notificationId: id,
        deviceId: viewer.deviceId,
        clickedAt: null
      },
      {
        $set: {
          clickedAt: new Date(),
          userId: viewer.userId
        }
      }
    )

    return res.json({
      success: true,
      message: 'Notification marked as read.'
    })

  } catch (error) {
    console.error('Mark notification read error:', error)

    return res.status(500).json({
      success: false,
      message: 'Could not mark notification as read.'
    })
  }
}