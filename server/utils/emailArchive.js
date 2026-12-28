import { MongoClient } from 'mongodb'

// The exported emails live in a separate Mongo cluster (the email-export project's
// email_archive db), so this keeps its own cached connection.
let cachedDb = null

const getEmailArchiveDb = async () => {
  if (cachedDb) return cachedDb
  const uri = process.env.EMAIL_MONGODB_URI
  if (!uri) throw new Error('EMAIL_MONGODB_URI is not set')
  const client = new MongoClient(uri)
  await client.connect()
  cachedDb = client.db(process.env.EMAIL_MONGODB_DB || 'email_archive')
  return cachedDb
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const buildSearchQuery = (search) => {
  const term = (search || '').trim()
  if (!term) return {}
  const rx = { $regex: escapeRegex(term), $options: 'i' }
  return {
    $or: [
      { subject: rx },
      { bodyPreview: rx },
      { 'from.address': rx },
      { 'from.name': rx },
      { 'to.address': rx },
    ],
  }
}

const clampLimit = (limit) => {
  const n = parseInt(limit, 10)
  if (!Number.isFinite(n) || n <= 0) return 50
  return Math.min(n, 200)
}

/**
 * List archived emails, newest first, paginated and searchable.
 * @param {Object} params - { skip, limit, search }
 * @returns {Object} { emails }
 */
export const getEmails = async (params) => {
  const skip = Math.max(0, parseInt(params?.skip, 10) || 0)
  const limit = clampLimit(params?.limit)
  const query = buildSearchQuery(params?.search)

  const db = await getEmailArchiveDb()
  const emails = await db
    .collection('emails')
    .find(query, {
      projection: {
        graphId: 1,
        subject: 1,
        from: 1,
        to: 1,
        cc: 1,
        date: 1,
        bodyPreview: 1,
        bodyContentType: 1,
        bodyUrl: 1,
        hasAttachments: 1,
        attachments: 1,
      },
    })
    .sort({ date: -1 })
    .skip(skip)
    .limit(limit)
    .toArray()

  return { emails }
}
