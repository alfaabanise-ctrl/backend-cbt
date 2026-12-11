import fs from 'fs'
import { initializeApp, cert, getApps } from 'firebase-admin/app'
import { getMessaging } from 'firebase-admin/messaging'
import Device from '../model/Device.js'   // adjust if your models folder is elsewhere

let serviceAccount
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  // Render environment variable with the whole JSON
  serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
  serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n')
} else {
  // Local file or Render Secret File
  const keyPath = process.env.FIREBASE_KEY_PATH || './config/firebase-service-account.json'
  serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'))
}

if (!getApps().length) {
  initializeApp({ credential: cert(serviceAccount) })
}

const CHANNEL_ID = 'examtips-reminders'

export async function sendToToken(token, title, body, data = {}) {
  try {
    await getMessaging().send({
      token,
      notification: { title, body },
      data,
      android: { priority: 'high', notification: { channelId: CHANNEL_ID } }
    })
    return true
  } catch (err) {
    if (err.code === 'messaging/registration-token-not-registered') {
      await Device.deleteOne({ token }) // app uninstalled
    }
    console.error('Push failed:', err.code || err.message)
    return false
  }
}

export async function sendToTopic(topic, title, body, data = {}) {
  return getMessaging().send({
    topic,
    notification: { title, body },
    data,
    android: { notification: { channelId: CHANNEL_ID } }
  })
}