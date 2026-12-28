import { createStore } from 'solid-js/store'
import { getEmails, type ArchivedEmail } from '../utils/api'

const PAGE_SIZE = 50

export interface HotmailStoreState {
  emails: ArchivedEmail[]
  search: string
  loading: boolean
  loadingMore: boolean
  error: string | null
  hasMore: boolean
  selected: ArchivedEmail | null
  bodyHtml: string
  bodyLoading: boolean
  bodyError: string | null
}

const getInitialState = (): HotmailStoreState => ({
  emails: [],
  search: '',
  loading: false,
  loadingMore: false,
  error: null,
  hasMore: true,
  selected: null,
  bodyHtml: '',
  bodyLoading: false,
  bodyError: null,
})

export const [hotmailStore, setHotmailStore] = createStore<HotmailStoreState>(getInitialState())

// bumped on every (re)load so late responses from an earlier search are ignored
let requestToken = 0
let searchTimer: ReturnType<typeof setTimeout> | undefined

const fetchPage = async (reset: boolean) => {
  const token = ++requestToken
  const skip = reset ? 0 : hotmailStore.emails.length

  setHotmailStore(reset ? { loading: true, error: null } : { loadingMore: true })

  try {
    const { emails } = await getEmails(skip, PAGE_SIZE, hotmailStore.search)
    if (token !== requestToken) return // a newer request superseded this one
    setHotmailStore('emails', reset ? emails : [...hotmailStore.emails, ...emails])
    setHotmailStore({ hasMore: emails.length === PAGE_SIZE, loading: false, loadingMore: false })
  } catch (err) {
    if (token !== requestToken) return
    setHotmailStore({
      error: err instanceof Error ? err.message : 'Failed to load emails',
      loading: false,
      loadingMore: false,
    })
  }
}

export const hotmailStoreActions = {
  init: () => fetchPage(true),

  loadMore: () => {
    if (hotmailStore.loading || hotmailStore.loadingMore || !hotmailStore.hasMore) return
    fetchPage(false)
  },

  setSearch: (value: string) => {
    setHotmailStore('search', value)
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => fetchPage(true), 300)
  },

  openEmail: async (email: ArchivedEmail) => {
    setHotmailStore({ selected: email, bodyHtml: '', bodyError: null, bodyLoading: !!email.bodyUrl })
    if (!email.bodyUrl) return
    try {
      // body is fetched directly from Cloudinary
      const res = await fetch(email.bodyUrl)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const html = await res.text()
      if (hotmailStore.selected?.graphId !== email.graphId) return // dialog changed/closed
      setHotmailStore({ bodyHtml: html, bodyLoading: false })
    } catch (err) {
      if (hotmailStore.selected?.graphId !== email.graphId) return
      setHotmailStore({
        bodyError: err instanceof Error ? err.message : 'Failed to load body from Cloudinary',
        bodyLoading: false,
      })
    }
  },

  closeEmail: () => setHotmailStore({ selected: null, bodyHtml: '', bodyError: null, bodyLoading: false }),

  reset: () => setHotmailStore(getInitialState()),
}
