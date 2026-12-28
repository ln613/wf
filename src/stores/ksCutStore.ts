import { createMemo } from 'solid-js'
import { createStore, reconcile } from 'solid-js/store'
import {
  deleteVideos,
  getKsCutOptions,
  getKsCutVideos,
  runKsCut,
  type KsCutTask,
  type KsCutVideo,
} from '../utils/api'
import { getVideoUrl } from './playFolderStore'

const FOLDER_INPUT_DELAY_MS = 400

export type KsCutStatus = 'waiting' | 'running' | 'done' | 'failed'

export interface KsCutResult {
  status: KsCutStatus
  message: string
}

export interface KsCutStoreState {
  inputFolder: string
  outputFolder: string
  tasks: KsCutTask[]
  selectedTasks: string[]
  videos: KsCutVideo[]
  selectedVideos: string[]
  results: Record<string, KsCutResult>
  loading: boolean
  executing: boolean
  deleting: boolean
  playingVideo: string | null
  videoVersion: number // changes when an output file was replaced, so the browser reloads it
  error: string | null
}

const getInitialState = (): KsCutStoreState => ({
  inputFolder: '',
  outputFolder: '',
  tasks: [],
  selectedTasks: [],
  videos: [],
  selectedVideos: [],
  results: {},
  loading: true,
  executing: false,
  deleting: false,
  playingVideo: null,
  videoVersion: Date.now(),
  error: null,
})

export const [ksCutStore, setKsCutStore] = createStore<KsCutStoreState>(getInitialState())

const allSelected = createMemo(
  () =>
    ksCutStore.videos.length > 0 && ksCutStore.selectedVideos.length === ksCutStore.videos.length,
)

const busy = createMemo(() => ksCutStore.executing || ksCutStore.deleting)

const canExecute = createMemo(
  () =>
    !busy() &&
    !ksCutStore.loading &&
    ksCutStore.selectedVideos.length > 0 &&
    ksCutStore.selectedTasks.length > 0 &&
    ksCutStore.outputFolder.trim() !== '',
)

const countByStatus = (status: KsCutStatus) =>
  Object.values(ksCutStore.results).filter((result) => result.status === status).length

const summary = createMemo(() => {
  const total = Object.keys(ksCutStore.results).length
  if (total === 0) return ''
  const failed = countByStatus('failed')
  return `${countByStatus('done')} of ${total} done${failed > 0 ? `, ${failed} failed` : ''}`
})

const canDeleteAll = createMemo(
  () => !busy() && !ksCutStore.loading && ksCutStore.videos.some((video) => video.newPath),
)

export const ksCutDerived = { allSelected, busy, canDeleteAll, canExecute, summary }

export const getKsCutVideoUrl = (path: string) =>
  `${getVideoUrl(path)}&v=${ksCutStore.videoVersion}`

const getErrorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Request failed')

const toggle = (list: string[], value: string) =>
  list.includes(value) ? list.filter((item) => item !== value) : [...list, value]

// bumped on every load so a late response from an earlier folder is ignored
let loadToken = 0
let folderTimer: ReturnType<typeof setTimeout> | undefined

const loadVideos = async (keepSelection = false) => {
  const token = ++loadToken
  const previous = keepSelection ? [...ksCutStore.selectedVideos] : []
  setKsCutStore({ loading: true, error: null, videos: [], selectedVideos: [] })
  setKsCutStore('results', reconcile({}))

  try {
    const { inputFolder, outputFolder } = ksCutStore
    const { videos } = await getKsCutVideos(inputFolder.trim(), outputFolder.trim())
    if (token !== loadToken) return
    const paths = new Set(videos.map((video) => video.path))
    const selectedVideos = previous.filter((path) => paths.has(path))
    setKsCutStore({ videos, selectedVideos, loading: false })
  } catch (err) {
    if (token === loadToken) setKsCutStore({ error: getErrorMessage(err), loading: false })
  }
}

const setNewVersion = (path: string, outputPath: string, message: string) => {
  setKsCutStore('videos', (video) => video.path === path, 'newPath', outputPath)
  setKsCutStore('results', path, { status: 'done', message })
  setKsCutStore({ videoVersion: Date.now() })
}

const cutVideo = async (path: string, outputFolder: string, tasks: string[]) => {
  setKsCutStore('results', path, { status: 'running', message: 'Processing...' })
  try {
    const { message, outputPath } = await runKsCut(path, outputFolder, tasks)
    setNewVersion(path, outputPath, message)
  } catch (err) {
    setKsCutStore('results', path, { status: 'failed', message: getErrorMessage(err) })
  }
}

const getWaitingResults = (paths: string[]): Record<string, KsCutResult> =>
  Object.fromEntries(paths.map((path) => [path, { status: 'waiting', message: 'Waiting' }]))

const scheduleLoad = (keepSelection: boolean) => {
  setKsCutStore({ loading: true })
  // an input folder change clears the selection, even if the output folder changes right after
  if (!keepSelection) setKsCutStore({ selectedVideos: [] })
  clearTimeout(folderTimer)
  folderTimer = setTimeout(() => loadVideos(true), FOLDER_INPUT_DELAY_MS)
}

const removeFromList = (deleted: string[]) => {
  setKsCutStore('videos', (list) => list.filter((video) => !deleted.includes(video.path)))
  setKsCutStore('selectedVideos', (list) => list.filter((path) => !deleted.includes(path)))
}

const getDeleteOneMessage = (video: KsCutVideo) => {
  const question = `Move original video ${video.name} to the Recycle Bin?`
  return video.newPath ? question : `${question}\n\nWARNING: it has no new version.`
}

const getDeleteAllMessage = (count: number, keptCount: number) => {
  const question = `Move ${count} original video(s) with a new version to the Recycle Bin?`
  return keptCount > 0 ? `${question}\n\n${keptCount} without a new version will be kept.` : question
}

// Check the output folder again, as new versions may have been removed since the list was loaded
const refreshNewPaths = async () => {
  const { inputFolder, outputFolder } = ksCutStore
  const { videos } = await getKsCutVideos(inputFolder.trim(), outputFolder.trim())
  const newPaths = new Map(videos.map((video) => [video.path, video.newPath]))
  setKsCutStore('videos', {}, (video) => ({ newPath: newPaths.get(video.path) ?? null }))
}

const deleteAllOriginals = async () => {
  if (!canDeleteAll()) return
  try {
    await refreshNewPaths()
  } catch (err) {
    window.alert(`Delete failed: ${getErrorMessage(err)}`)
    return
  }
  const videos = ksCutStore.videos.filter((video) => video.newPath)
  const keptCount = ksCutStore.videos.length - videos.length
  await deleteOriginals(videos, getDeleteAllMessage(videos.length, keptCount))
}

const deleteOriginals = async (videos: KsCutVideo[], message: string) => {
  if (busy() || videos.length === 0 || !window.confirm(message)) return

  setKsCutStore({ deleting: true })
  try {
    const { deleted, failed } = await deleteVideos(videos.map((video) => video.path))
    removeFromList(deleted)
    failed.forEach((path) =>
      setKsCutStore('results', path, { status: 'failed', message: 'Could not delete original' }),
    )
  } catch (err) {
    window.alert(`Delete failed: ${getErrorMessage(err)}`)
  } finally {
    setKsCutStore({ deleting: false })
  }
}

export const ksCutStoreActions = {
  init: async () => {
    if (busy()) return // still running from an earlier visit to the page
    try {
      const { inputFolder, outputFolder, tasks } = await getKsCutOptions()
      const selectedTasks = tasks.map((task) => task.key)
      setKsCutStore({ inputFolder, outputFolder, tasks, selectedTasks })
      await loadVideos()
    } catch (err) {
      setKsCutStore({ error: getErrorMessage(err), loading: false })
    }
  },

  setInputFolder: (inputFolder: string) => {
    setKsCutStore({ inputFolder })
    scheduleLoad(false)
  },

  setOutputFolder: (outputFolder: string) => {
    setKsCutStore({ outputFolder })
    scheduleLoad(true)
  },

  play: (path: string) => setKsCutStore({ playingVideo: path }),

  setEdited: setNewVersion,

  closePlayer: () => setKsCutStore({ playingVideo: null }),

  deleteOriginal: (video: KsCutVideo) => deleteOriginals([video], getDeleteOneMessage(video)),

  deleteAllOriginals,

  toggleTask: (key: string) => setKsCutStore('selectedTasks', (list) => toggle(list, key)),

  toggleVideo: (path: string) => {
    if (!busy()) setKsCutStore('selectedVideos', (list) => toggle(list, path))
  },

  toggleAllVideos: () =>
    setKsCutStore('selectedVideos', allSelected() ? [] : ksCutStore.videos.map((v) => v.path)),

  // Videos are processed one at a time, so each one reports its own result
  execute: async () => {
    if (!canExecute()) return
    const paths = [...ksCutStore.selectedVideos]
    const tasks = [...ksCutStore.selectedTasks]
    const outputFolder = ksCutStore.outputFolder.trim()

    // reconcile replaces the results of the previous run instead of merging into them
    setKsCutStore('results', reconcile(getWaitingResults(paths)))
    setKsCutStore({ executing: true })
    for (const path of paths) {
      await cutVideo(path, outputFolder, tasks)
    }
    setKsCutStore({ executing: false })
  },
}
