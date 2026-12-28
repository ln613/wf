import { createMemo } from 'solid-js'
import { createStore } from 'solid-js/store'
import { isLosslessCut, toRanges, type VideoFrame } from '../../shared/frameRanges.js'
import { getVideoFrames, saveKsCutEdit, type KsCutSource, type KsCutVideo } from '../utils/api'
import { ksCutStore, ksCutStoreActions } from './ksCutStore'

export interface KsCutEditStoreState {
  video: KsCutVideo | null
  source: KsCutSource
  frames: VideoFrame[]
  interval: number
  kept: number[] // indexes of the frames not removed
  history: { kept: number[]; position: number }[] // for undo
  position: number // index in kept
  start: number | null // frame indexes
  end: number | null
  loading: boolean
  saving: boolean
  error: string | null
}

const getInitialState = (): KsCutEditStoreState => ({
  video: null,
  source: 'orig',
  frames: [],
  interval: 0,
  kept: [],
  history: [],
  position: 0,
  start: null,
  end: null,
  loading: false,
  saving: false,
  error: null,
})

export const [ksCutEditStore, setKsCutEditStore] =
  createStore<KsCutEditStoreState>(getInitialState())

const ready = createMemo(
  () => !ksCutEditStore.loading && !ksCutEditStore.saving && ksCutEditStore.kept.length > 0,
)

const currentFrame = createMemo(() => ksCutEditStore.kept[ksCutEditStore.position] ?? 0)

// The middle of the frame, so rounding never shows the previous or next one
const currentTime = createMemo(() => {
  const frame = ksCutEditStore.frames[currentFrame()]
  return frame ? frame.time + ksCutEditStore.interval / 2 : 0
})

const sourcePath = createMemo(() => {
  const { video, source } = ksCutEditStore
  return (source === 'new' ? video?.newPath : video?.path) ?? ''
})

// A key frame at the end is kept, so the rest can be saved without re-encoding. Not if it is the
// only selected frame, or the last frame of the video (nothing follows it).
const isEndKept = (from: number, to: number) =>
  from !== to && to !== ksCutEditStore.kept.at(-1) && ksCutEditStore.frames[to].isKey

// The marked frames which "delete" removes (inclusive), null if nothing is marked
const selection = createMemo(() => {
  const { start, end } = ksCutEditStore
  if (start === null || end === null) return null
  const from = Math.min(start, end)
  const to = Math.max(start, end)
  return { from, to: isEndKept(from, to) ? to - 1 : to }
})

const changed = createMemo(() => ksCutEditStore.kept.length !== ksCutEditStore.frames.length)

const lossless = createMemo(() =>
  isLosslessCut(ksCutEditStore.frames, toRanges(ksCutEditStore.kept)),
)

export const ksCutEditDerived = {
  ready,
  currentFrame,
  currentTime,
  sourcePath,
  selection,
  changed,
  lossless,
}

const getErrorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Request failed')

const confirmDiscard = () => !changed() || window.confirm('Discard the changes to this video?')

// bumped on every load so a late response for an earlier video is ignored
let loadToken = 0

const load = async (video: KsCutVideo, source: KsCutSource) => {
  const token = ++loadToken
  setKsCutEditStore({ ...getInitialState(), video, source, loading: true })
  try {
    const { frames, interval } = await getVideoFrames(sourcePath())
    if (token !== loadToken) return
    setKsCutEditStore({ frames, interval, kept: frames.map((_, i) => i), loading: false })
  } catch (err) {
    if (token === loadToken) setKsCutEditStore({ error: getErrorMessage(err), loading: false })
  }
}

const moveTo = (position: number) =>
  setKsCutEditStore({
    position: Math.max(0, Math.min(position, ksCutEditStore.kept.length - 1)),
  })

const moveBy = (count: number) => moveTo(ksCutEditStore.position + count)

const moveBySecond = (direction: number) =>
  moveBy(direction * Math.max(1, Math.round(1 / ksCutEditStore.interval)))

const moveToKeyFrame = (direction: number) => {
  const { kept, frames, position } = ksCutEditStore
  const isKey = (index: number) => frames[index].isKey
  const target =
    direction < 0
      ? kept.slice(0, position).findLastIndex(isKey)
      : kept.findIndex((index, i) => i > position && isKey(index))
  if (target >= 0) moveTo(target)
}

// A missing end/start defaults to the last/first remaining frame
const markStart = () =>
  setKsCutEditStore({
    start: currentFrame(),
    end: ksCutEditStore.end ?? ksCutEditStore.kept.at(-1)!,
  })

const markEnd = () =>
  setKsCutEditStore({
    start: ksCutEditStore.start ?? ksCutEditStore.kept[0],
    end: currentFrame(),
  })

const removeFrames = () => {
  const { from, to } = selection() ?? { from: currentFrame(), to: currentFrame() }
  const kept = ksCutEditStore.kept.filter((index) => index < from || index > to)
  if (kept.length === 0) {
    setKsCutEditStore({ error: 'At least one frame must be kept' })
    return
  }

  const next = kept.findIndex((index) => index > to)
  setKsCutEditStore({
    history: [
      ...ksCutEditStore.history,
      { kept: ksCutEditStore.kept, position: ksCutEditStore.position },
    ],
    kept,
    position: next >= 0 ? next : kept.length - 1,
    start: null,
    end: null,
    error: null,
  })
}

const undo = () => {
  const history = ksCutEditStore.history
  const previous = history.at(-1)
  if (!previous) return
  setKsCutEditStore({ ...previous, history: history.slice(0, -1), error: null })
}

const shortcuts: Record<string, () => void> = {
  ArrowLeft: () => moveBy(-1),
  ArrowRight: () => moveBy(1),
  ArrowUp: () => moveBySecond(1),
  ArrowDown: () => moveBySecond(-1),
  '.': () => moveToKeyFrame(-1),
  '/': () => moveToKeyFrame(1),
  i: markStart,
  o: markEnd,
  Delete: removeFrames,
  Backspace: removeFrames,
}

const getShortcut = (e: KeyboardEvent) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (e.ctrlKey || e.metaKey) return key === 'z' ? undo : undefined
  return e.altKey ? undefined : shortcuts[key]
}

export const ksCutEditStoreActions = {
  // The new version is the current result, so continue from it if there is one
  open: (video: KsCutVideo) => load({ ...video }, video.newPath ? 'new' : 'orig'),

  changeSource: (source: KsCutSource) => {
    const { video, saving } = ksCutEditStore
    if (video && !saving && source !== ksCutEditStore.source && confirmDiscard()) load(video, source)
  },

  close: () => {
    if (ksCutEditStore.saving || !confirmDiscard()) return
    loadToken++
    setKsCutEditStore(getInitialState())
  },

  handleKey: (e: KeyboardEvent) => {
    const action = getShortcut(e)
    if (!action) return
    e.preventDefault()
    if (ready()) action()
  },

  moveTo,
  undo,

  save: async () => {
    const { video, source, frames, kept } = ksCutEditStore
    if (!video || !ready() || !changed()) return

    setKsCutEditStore({ saving: true, error: null })
    try {
      const { message, outputPath } = await saveKsCutEdit({
        fileName: video.path,
        outputFolder: ksCutStore.outputFolder.trim(),
        source,
        frameCount: frames.length,
        ranges: toRanges([...kept]),
      })
      ksCutStoreActions.setEdited(video.path, outputPath, message)
      setKsCutEditStore(getInitialState())
    } catch (err) {
      setKsCutEditStore({ error: getErrorMessage(err), saving: false })
    }
  },
}
