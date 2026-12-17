import webpush from 'web-push'
import Device from '../model/Device.js'

const log = (...args) => console.log('[webpush]', ...args)

let ready = false
function setup() {
  if (ready) return

  const subject = process.env.NUXT_VAPID_SUBJECT 
  const publicKey = process.env.NUXT_PUBLIC_VAPID_PUBLIC_KEY 
  const privateKey = process.env.NUXT_VAPID_PRIVATE_KEY

  const missing = [
    !subject && 'VAPID_SUBJECT',
    !publicKey && 'VAPID_PUBLIC_KEY',
    !privateKey && 'VAPID_PRIVATE_KEY'
  ].filter(Boolean)

  if (missing.length) {
    throw new Error(`Missing web push configuration: ${missing.join(', ')}`)
  }

  webpush.setVapidDetails(subject, publicKey, privateKey)
  ready = true

  // Compare this with the public key in your Nuxt .env
  log('configured. Subject:', subject, 'Public key starts:', publicKey.slice(0, 12))
}

export async function sendWebPush(device, title, body, data = {}) {
  const id = String(device._id)

  try {
    setup()

    if (!device.subscription?.endpoint) {
      log(id, 'skipped: no subscription')
      return false
    }

    const host = new URL(device.subscription.endpoint).host
    const payload = JSON.stringify({ title, body, ...data })

    log(id, 'sending to', host, payload)

    const res = await webpush.sendNotification(device.subscription, payload, {
      TTL: 86400,
      urgency: 'high'
    })

    log(id, 'accepted:', res.statusCode)
    return true
  } catch (error) {
    console.error('[webpush]', id, 'FAILED:', error.statusCode, error.body || error.message)

    if ([404, 410].includes(error.statusCode)) {
      await Device.updateOne({ _id: device._id }, { $unset: { subscription: 1 } })
      log(id, 'expired subscription removed')
    }

    return false
  }
}

export async function sendWebToAll(title, body, data) {
  log('broadcast started:', title)

  const devices = await Device.find({ 'subscription.endpoint': { $exists: true } })
    .select('subscription')
    .lean()

  log('devices found:', devices.length)

  let sent = 0
  for (let i = 0; i < devices.length; i += 100) {
    const results = await Promise.all(
      devices.slice(i, i + 100).map(d => sendWebPush(d, title, body, data))
    )
    sent += results.filter(Boolean).length
  }

  const result = { total: devices.length, sent, failed: devices.length - sent }
  log('broadcast finished:', result)

  return result
}