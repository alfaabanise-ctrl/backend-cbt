import Device from '../model/Device.js'
import { sendToToken, sendToTopic } from '../service/firebase.js'

// Your website hosts. A full link on these hosts is converted to an in-app path.
const SITE_HOSTS = ['examtips.abanise.com', 'www.examtips.abanise.com']

// Accepts "/post/my-slug", "/news?tab=latest" or "https://examtips.abanise.com/post/my-slug".
// Returns a safe in-app path, or undefined if the input is empty or invalid.
function safePath(input) {
  if (typeof input !== 'string') return undefined
  let p = input.trim()
  if (!p) return undefined

  // Full link: only accept your own website, then keep just the path
  if (/^https?:\/\//i.test(p)) {
    try {
      const u = new URL(p)
      if (!SITE_HOSTS.includes(u.hostname)) return undefined
      p = u.pathname + u.search + u.hash
    } catch {
      return undefined
    }
  }

  if (!p.startsWith('/') || p.startsWith('//')) return undefined   // single leading slash
  if (p.includes('..') || p.includes('\\')) return undefined       // no path tricks
  if (!/^\/[a-zA-Z0-9\-._~\/?=&%#]*$/.test(p)) return undefined    // safe characters only
  return p
}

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
    console.log(req.body)
    const { title, body, path } = req.body
    if (!title || !body) return res.status(400).json({ message: 'title and body required' })

    const page = safePath(path)
    if (path && !page) {
      return res.status(400).json({ message: 'Invalid path. Use /page/slug or a link on your website.' })
    }

    await sendToTopic('all', title, body, page ? { url: page } : {})
    res.json({ ok: true, opens: page || null })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Admin: send to one user (all their phones)
export async function pushToUser(req, res) {
  try {
    const { userId, title, body, path } = req.body
    if (!userId || !title || !body) {
      return res.status(400).json({ message: 'userId, title and body required' })
    }

    const page = safePath(path)
    if (path && !page) {
      return res.status(400).json({ message: 'Invalid path. Use /page/slug or a link on your website.' })
    }

    const devices = await Device.find({ userId: String(userId) })
    if (!devices.length) return res.status(404).json({ message: 'No device for this user' })

    let sent = 0
    for (const d of devices) {
      if (await sendToToken(d.token, title, body, page ? { url: page } : {})) sent++
    }
    res.json({ ok: true, sent, opens: page || null })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

// Automatic push when you publish anything.
// Usage: notifyContent(`/post/${post.slug}`, post.title)
//        notifyContent(`/news/${article.slug}`, article.title, 'Tap to read the full story')
export async function notifyContent(path, title, body = 'Tap to read more') {
  try {
    const page = safePath(path)
    if (!page) return
    await sendToTopic('all', title, body, { url: page })
  } catch (err) {
    console.error('Push failed:', err.code || err.message)
  }
}

// Kept so existing calls still work
export function notifyNewArticle(article) {
  return notifyContent(`/news/${article.slug}`, article.title, 'Tap to read the full story')
}