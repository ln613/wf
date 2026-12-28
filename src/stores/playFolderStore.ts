import { createMemo } from 'solid-js'
import { createStore } from 'solid-js/store'
import {
  getFolderContents,
  getApiHost,
  checkFavorites,
  toggleFavorite,
  openInPlayer as openInPlayerApi,
  type FolderContents,
  type FolderItem,
} from '../utils/api'

const DEFAULT_PATH = 'C:\\T'
// Per-drive media server ports (each serves that drive's root over HTTP)
const SVR_PORTS: Record<string, number> = {
  c: 6911, d: 6912, e: 6913, f: 6914, g: 6915, h: 6916, i: 6917, j: 6918, k: 6919,
}
const MAX_SIDE_VIDEOS = 3
const CAROUSEL_ANIMATION_MS = 300

export interface PlayFolderStoreState {
  contents: FolderContents | null
  loading: boolean
  error: string | null
  currentVideoIndex: number
  isFullscreen: boolean
  previewVideo: string | null
  carouselAnimating: boolean
  favorites: Set<string>
}

const getInitialState = (): PlayFolderStoreState => ({
  contents: null,
  loading: true,
  error: null,
  currentVideoIndex: -1,
  isFullscreen: false,
  previewVideo: null,
  carouselAnimating: false,
  favorites: new Set(),
})

export const [playFolderStore, setPlayFolderStore] =
  createStore<PlayFolderStoreState>(getInitialState())

const videos = createMemo(
  () => playFolderStore.contents?.items.filter((item) => item.type === 'video') || [],
)

const carouselVideos = createMemo(() => {
  const allVideos = videos()
  const currentIndex = playFolderStore.currentVideoIndex
  if (allVideos.length === 0 || currentIndex < 0) return []

  const result: { video: FolderItem; position: number; globalIndex: number }[] = []

  for (
    let i = Math.max(0, currentIndex - MAX_SIDE_VIDEOS);
    i <= Math.min(allVideos.length - 1, currentIndex + MAX_SIDE_VIDEOS);
    i++
  ) {
    result.push({ video: allVideos[i], position: i - currentIndex, globalIndex: i })
  }

  return result
})

const isFavorite = (fileName: string) =>
  playFolderStore.favorites.has(fileName)

export const playFolderDerived = {
  videos,
  carouselVideos,
  isFavorite,
}

const loadFavorites = async (folderPath: string) => {
  try {
    const result = await checkFavorites(folderPath)
    setPlayFolderStore('favorites', new Set(result.favorites))
  } catch {
    setPlayFolderStore('favorites', new Set())
  }
}

const loadFolder = async (path: string) => {
  try {
    setPlayFolderStore({ loading: true, error: null })
    const data = await getFolderContents(path)
    setPlayFolderStore({ contents: data, loading: false })
    if (data.contentType === 'videos') {
      loadFavorites(path)
    }
  } catch (err) {
    setPlayFolderStore({
      error: err instanceof Error ? err.message : 'Failed to load folder',
      loading: false,
    })
  }
}

export const playFolderStoreActions = {
  loadDefaultFolder: () => loadFolder(DEFAULT_PATH),

  navigateToFolder: (folder: FolderItem) => loadFolder(folder.path),

  navigateToParent: () => {
    const parentPath = playFolderStore.contents?.parentPath
    if (parentPath) loadFolder(parentPath)
    return !!parentPath
  },

  openVideoFullscreen: (index: number) => {
    setPlayFolderStore({ currentVideoIndex: index, isFullscreen: true })
  },

  openInPlayer: async (path: string) => {
    try {
      await openInPlayerApi(path)
    } catch (err) {
      console.error('Failed to open in system player:', err)
    }
  },

  closeFullscreen: () => {
    setPlayFolderStore({ isFullscreen: false, currentVideoIndex: -1 })
  },

  setPreviewVideo: (path: string | null) => {
    setPlayFolderStore('previewVideo', path)
  },

  selectCarouselVideo: (index: number) => {
    if (playFolderStore.carouselAnimating || index === playFolderStore.currentVideoIndex)
      return
    setPlayFolderStore({ carouselAnimating: true, currentVideoIndex: index })
    setTimeout(() => setPlayFolderStore('carouselAnimating', false), CAROUSEL_ANIMATION_MS)
  },

  toggleFavorite: async (videoPath: string) => {
    const currentFolder = playFolderStore.contents?.currentPath
    if (!currentFolder) return

    try {
      const result = await toggleFavorite(videoPath, currentFolder)
      const newFavorites = new Set(playFolderStore.favorites)
      if (result.favorited) {
        newFavorites.add(result.fileName)
      } else {
        newFavorites.delete(result.fileName)
      }
      setPlayFolderStore('favorites', newFavorites)
    } catch (err) {
      console.error('Failed to toggle favorite:', err)
    }
  },

  reset: () => {
    setPlayFolderStore(getInitialState())
  },
}

// True when the app is opened on the same machine as the server (localhost)
export const isLocalHost = () => {
  const hostname = window.location.hostname
  return hostname === 'localhost' || hostname === '127.0.0.1'
}

// Build the media-server URL for a video path using the CURRENT host and the drive's port,
// e.g. "C:\T\fg\rc\x.mp4" -> "http://10.0.0.193:6911/T/fg/rc/x.mp4"
export const convertPathToExternalUrl = (path: string) => {
  const drive = path[0]?.toLowerCase()
  const port = SVR_PORTS[drive] ?? SVR_PORTS.c
  const host = `${window.location.protocol}//${window.location.hostname}`
  const pathWithoutDrive = path.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/')
  return `${host}:${port}${pathWithoutDrive}`
}

export const getVideoUrl = (path: string) =>
  `${getApiHost()}/api?type=videoStream&path=${encodeURIComponent(path)}`

export const getThumbnailUrl = (path: string) =>
  `${getApiHost()}/api?type=thumbnailStream&path=${encodeURIComponent(path)}`
