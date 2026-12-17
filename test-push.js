import { createRequire } from 'node:module'
import mongoose from 'mongoose'
import Device from './model/Device.js'
import dns from "node:dns";
const webpush = createRequire(import.meta.url)('web-push')

webpush.setVapidDetails(
  process.env.NUXT_VAPID_SUBJECT,
  process.env.NUXT_PUBLIC_VAPID_PUBLIC_KEY,
  process.env.NUXT_VAPID_PRIVATE_KEY
)
dns.setServers(["8.8.8.8", "8.8.4.4"]);

// Use the same variable name your server uses for MongoDB
await mongoose.connect(process.env.DATA_BASE)

const devices = await Device.find({ 'subscription.endpoint': { $exists: true } }).lean()
console.log('Subscriptions saved:', devices.length)

for (const d of devices) {
  try {
    const res = await webpush.sendNotification(
      d.subscription,
      JSON.stringify({ title: 'Backend test', body: 'Hello' })
    )
    console.log('Accepted:', res.statusCode)
  } catch (e) {
    console.log('Failed:', e.statusCode, e.body || e.message)
  }
}

await mongoose.disconnect()