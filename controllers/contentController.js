import Propert from '../model/Property.js'
import {
  newsToProperty, propertyToItem, newsToCard, propertyToCard
} from '../service/content.js'

const NEWS_API = process.env.NEWS_API_URL

const PUBLIC_PROPERTY = {
  status: 'approved',
  'suspended.isSuspended': { $ne: true }
}

// Calls the news backend. Returns null on any failure so properties still work.
async function newsGet(path) {
  try {
    const r = await fetch(`${NEWS_API}${path}`, { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return null
    const body = await r.json()
    return body?.success ? body : null
  } catch (e) {
    console.error('news api failed:', e.message)
    return null
  }
}

/* ============ GET /content/:slug  (?type=news|property) ============ */
export async function getContentBySlug(req, res) {
  try {
    const slug = String(req.params.slug || '').toLowerCase().trim()
    const only = req.query.type
    if (!slug) return res.status(400).json({ success: false, message: 'Slug is required' })

    if (only !== 'property') {
      const body = await newsGet(`/news/${encodeURIComponent(slug)}`)
      if (body?.data) {
        return res.json({
          success: true,
          type: 'news',
          data: newsToProperty(body.data),
          isOwner: false
        })
      }
    }

    if (only !== 'news') {
      const property = await Propert.findOne({ slug })
        .populate('userId', 'firstName lastName avatar whatsapp_no social_media')
        .lean()

      if (property) {
        const uid = String(req.user?.id || '')
        const isOwner = !!uid && String(property.userId?._id) === uid
        const isAdmin = req.user?.roles === 'Admin'
        const isPublic = property.status === 'approved' && !property.suspended?.isSuspended

        if (!isPublic && !isOwner && !isAdmin) {
          return res.status(404).json({ success: false, message: 'Content not found' })
        }

        return res.json({
          success: true,
          type: 'property',
          data: propertyToItem(property),
          isOwner
        })
      }
    }

    return res.status(404).json({ success: false, message: 'Content not found' })
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message })
  }
}

/* ============ GET /content  (?page=&limit=&type=&search=) ============ */
export async function getContentFeed(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20))
    const type = req.query.type
    const search = req.query.search?.trim()
    const take = page * limit

    const propFilter = { ...PUBLIC_PROPERTY }
    if (search) propFilter.$text = { $search: search }

    const wantNews = type !== 'property'
    const wantProps = type !== 'news'

    const qs = new URLSearchParams({ page: '1', limit: String(take) })
    if (search) qs.set('search', search)

    const [newsBody, propList, propTotal] = await Promise.all([
      wantNews ? newsGet(`/news?${qs}`) : null,
      wantProps
        ? Propert.find(propFilter)
            .select('title slug pricing location purpose media createdAt')
            .sort({ createdAt: -1, _id: -1 }).limit(take).lean()
        : [],
      wantProps ? Propert.countDocuments(propFilter) : 0
    ])

    const newsList = newsBody?.data || []
    const newsTotal = newsBody?.pagination?.total || 0

    const merged = [...newsList.map(newsToCard), ...propList.map(propertyToCard)]
      .sort((a, b) => new Date(b.date) - new Date(a.date))

    const total = newsTotal + propTotal
    res.json({
      success: true,
      data: merged.slice((page - 1) * limit, page * limit),
      pagination: {
        total, page, limit,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPrevPage: page > 1
      }
    })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
}