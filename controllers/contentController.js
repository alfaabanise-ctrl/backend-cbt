
import Propert from '../model/Property.js'

import {
  newsToProperty,
  propertyToItem,
  newsToCard,
  propertyToCard
} from '../service/content.js'

// Replace this with your actual deployed Render news API URL.
const NEWS_API = 'https://www.news.api.abanise.com'

const PUBLIC_PROPERTY = {
  status: 'approved',
  'suspended.isSuspended': { $ne: true }
}

// Calls the news backend.
// Returns null on failure so property content can still work.
async function newsGet(path) {
  try {
    const baseUrl = NEWS_API.replace(/\/+$/, '')
    const url = `${baseUrl}${path}`

    console.log('Fetching news from:', url)

    const r = await fetch(url, {
      signal: AbortSignal.timeout(30000),
      headers: {
        Accept: 'application/json'
      }
    })

    if (!r.ok) {
      console.error(
        'News API error:',
        r.status,
        await r.text()
      )
      return null
    }

    const body = await r.json()

    return body?.success ? body : null

  } catch (e) {
    console.error('News API failed:', e.message)
    return null
  }
}

/* =========================================
   GET /content/:slug (?type=news|property)
========================================= */

export async function getContentBySlug(req, res) {
  try {
    const slug = String(req.params.slug || '')
      .toLowerCase()
      .trim()

    const only = req.query.type

    if (!slug) {
      return res.status(400).json({
        success: false,
        message: 'Slug is required'
      })
    }

    // Get news content first.
    if (only !== 'property') {
      const body = await newsGet(
        `/news/${encodeURIComponent(slug)}`
      )

      if (body?.data) {
        return res.json({
          success: true,
          type: 'news',
          data: newsToProperty(body.data),
          isOwner: false
        })
      }
    }

    // Get property content.
    if (only !== 'news') {
      const property = await Propert.findOne({
        slug,
        ...PUBLIC_PROPERTY
      }).lean()

      if (property) {
        const uid = String(req.user?.id || '')

        return res.json({
          success: true,
          type: 'property',
          data: propertyToItem(property),
          isOwner: uid && String(property.userId) === uid
        })
      }
    }

    return res.status(404).json({
      success: false,
      message: 'Content not found'
    })

  } catch (err) {
    console.error('getContentBySlug error:', err)

    return res.status(500).json({
      success: false,
      message: err.message
    })
  }
}

/* =========================================
   GET /content (?page=&limit=&type=&search=)
========================================= */

export async function getContentFeed(req, res) {
  try {
    const page = Math.max(
      1,
      parseInt(req.query.page, 10) || 1
    )

    const limit = Math.min(
      50,
      Math.max(1, parseInt(req.query.limit, 10) || 20)
    )

    const search = req.query.search?.trim()

    const qs = new URLSearchParams({
      page: String(page),
      limit: String(limit)
    })

    if (search) {
      qs.set('search', search)
    }

    const newsBody = await newsGet(`/news?${qs}`)

    if (!newsBody) {
      return res.status(502).json({
        success: false,
        message: 'News service is unavailable'
      })
    }

    const p = newsBody.pagination || {}

    return res.json({
      success: true,

      data: (newsBody.data || []).map(newsToCard),

      pagination: {
        total: p.total ?? 0,
        page,
        limit,
        totalPages: p.totalPages ?? 1,
        hasNextPage: !!p.hasNextPage,
        hasPrevPage: page > 1
      }
    })

  } catch (err) {
    console.error('getContentFeed error:', err)

    return res.status(500).json({
      success: false,
      message: err.message
    })
  }
}
