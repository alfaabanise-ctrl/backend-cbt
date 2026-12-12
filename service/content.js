// Turns a news article into the shape the property page already reads
export function newsToProperty(n) {
  return {
    _id: n._id,
    slug: n.slug,
    type: 'news',                       // the page uses this to hide property-only parts
    title: n.title,
    description: n.content || '',       // the page renders this with v-html
    category: Array.isArray(n.category) ? n.category[0] : (n.category || 'news'),
    purpose: '',
    status: 'approved',
    createdAt: n.datePublished || n.createdAt,
    media: {
      files: n.image ? [{ url: n.image, type: 'image' }] : []
    },
    pricing: {},
    location: {},
    features: [],
    houseDetails: {},
    hostelDetails: {},
    landDetails: {},
    suspended: { isSuspended: false, reason: null },
    userId: null
  }
}

// Property already has the right shape, so only add a clear `type`.
// `kind` keeps the original land/house/hostel value.
export function propertyToItem(p) {
  const obj = p.toObject ? p.toObject() : p
  return { ...obj, kind: obj.type, type: 'property' }
}

// ---- Cards for the feed ----

export function newsToCard(n) {
  return {
    type: 'news',
    slug: n.slug,
    title: n.title,
    image: n.image || null,
    summary: n.excerpt || '',
    badge: Array.isArray(n.category) ? n.category[0] : n.category || 'News',
    highlight: null,
    date: n.datePublished || n.createdAt,
    path: `/c/${n.slug}`
  }
}

export function propertyToCard(p) {
  const price = p.pricing?.price
  return {
    type: 'property',
    slug: p.slug,
    title: p.title,
    image: p.media?.files?.find(f => f.type === 'image')?.url || null,
    summary: [p.location?.city, p.location?.state].filter(Boolean).join(', '),
    badge: p.purpose ? `For ${p.purpose}` : 'Property',
    highlight: price ? `₦${Number(price).toLocaleString()}` : null,
    date: p.createdAt,
    path: `/c/${p.slug}?type=property`
  }
}