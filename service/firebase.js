import fs from 'fs'
import { initializeApp, cert, getApps } from 'firebase-admin/app'
import { getMessaging } from 'firebase-admin/messaging'
import Device from '../model/Device.js'   // adjust if your models folder is elsewhere

const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;

console.log("Firebase variable exists:", Boolean(rawServiceAccount));
console.log("First characters:", JSON.stringify(rawServiceAccount?.slice(0, 30)));

const serviceAccount = JSON.parse(rawServiceAccount);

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