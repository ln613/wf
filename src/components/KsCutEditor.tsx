import { For, Show, createEffect, onCleanup } from 'solid-js'
import {
  ksCutEditDerived,
  ksCutEditStore,
  ksCutEditStoreActions,
} from '../stores/ksCutEditStore'
import { getKsCutVideoUrl } from '../stores/ksCutStore'
import { releaseVideo } from '../utils/video'
import './KsCutEditor.css'

const SHORTCUTS = [
  { keys: '← →', text: '1 frame' },
  { keys: '↑ ↓', text: '1 second forward / back' },
  { keys: '. /', text: 'previous / next key frame' },
  { keys: 'I O', text: 'mark start / end (the other defaults to the last / first frame)' },
  { keys: 'Del / Backspace', text: 'remove start to end (an end key frame is kept), or the current frame' },
  { keys: 'Ctrl+Z', text: 'undo' },
]

const Header = () => (
  <div class="ke-header">
    <span class="ke-name">{ksCutEditStore.video?.name}</span>
    <Show when={ksCutEditStore.video?.newPath}>
      <select
        aria-label="Video to edit"
        value={ksCutEditStore.source}
        disabled={ksCutEditStore.saving}
        onChange={(e) => {
          ksCutEditStoreActions.changeSource(e.currentTarget.value === 'new' ? 'new' : 'orig')
          e.currentTarget.value = ksCutEditStore.source // unchanged if it was cancelled
        }}
      >
        <option value="new">New version</option>
        <option value="orig">Original</option>
      </select>
    </Show>
    <button
      class="ke-close"
      aria-label="Close"
      disabled={ksCutEditStore.saving}
      onClick={ksCutEditStoreActions.close}
    >
      ✕
    </button>
  </div>
)

// Shows the current frame. While a seek is running only the latest position is remembered, so
// holding down an arrow key stays responsive.
const FrameView = (props: { path: string }) => {
  let video!: HTMLVideoElement
  let requestedTime = -1

  const showCurrentFrame = () => {
    const time = ksCutEditDerived.currentTime()
    if (video.readyState === 0 || video.seeking || time === requestedTime) return
    requestedTime = time
    video.currentTime = time
  }

  createEffect(showCurrentFrame)
  onCleanup(() => releaseVideo(video))

  return (
    <video
      ref={video}
      class="ke-video"
      src={getKsCutVideoUrl(props.path)}
      preload="auto"
      muted
      onLoadedMetadata={showCurrentFrame}
      onSeeked={showCurrentFrame}
    />
  )
}

const toPercent = (frame: number) => `${(frame / ksCutEditStore.kept.length) * 100}%`

const KeyFrameMarks = () => (
  <For each={ksCutEditStore.kept}>
    {(frame, position) => (
      <Show when={ksCutEditStore.frames[frame].isKey}>
        <div class="ke-key" style={{ left: toPercent(position()) }} />
      </Show>
    )}
  </For>
)

const SelectionMark = () => {
  const bounds = () => {
    const selected = ksCutEditDerived.selection()
    if (!selected) return null
    const inside = (frame: number) => frame >= selected.from && frame <= selected.to
    const from = ksCutEditStore.kept.findIndex(inside)
    return { from, to: ksCutEditStore.kept.findLastIndex(inside) + 1 }
  }
  return (
    <Show when={bounds()}>
      {(range) => (
        <div
          class="ke-selection"
          style={{ left: toPercent(range().from), width: toPercent(range().to - range().from) }}
        />
      )}
    </Show>
  )
}

const Timeline = () => (
  <div class="ke-timeline">
    <div class="ke-marks">
      <SelectionMark />
      <KeyFrameMarks />
    </div>
    <input
      type="range"
      aria-label="Frame"
      min={0}
      max={Math.max(0, ksCutEditStore.kept.length - 1)}
      value={ksCutEditStore.position}
      disabled={!ksCutEditDerived.ready()}
      onInput={(e) => ksCutEditStoreActions.moveTo(e.currentTarget.valueAsNumber)}
    />
  </div>
)

const formatMark = (frame: number | null) => {
  if (frame === null) return '-'
  const position = ksCutEditStore.kept.indexOf(frame)
  return String(position + 1)
}

const Info = () => (
  <div class="ke-info">
    <span>
      Frame {ksCutEditStore.position + 1} / {ksCutEditStore.kept.length}
    </span>
    <span>{ksCutEditStore.frames[ksCutEditDerived.currentFrame()]?.time.toFixed(3)}s</span>
    <span>
      Start {formatMark(ksCutEditStore.start)}, End {formatMark(ksCutEditStore.end)}
    </span>
    <Show when={ksCutEditStore.frames[ksCutEditDerived.currentFrame()]?.isKey}>
      <span class="ke-key-label">Key frame</span>
    </Show>
  </div>
)

const Help = () => (
  <div class="ke-help">
    <For each={SHORTCUTS}>
      {(shortcut) => (
        <span>
          <kbd>{shortcut.keys}</kbd> {shortcut.text}
        </span>
      )}
    </For>
  </div>
)

const SaveHint = () => (
  <Show when={ksCutEditDerived.changed()} fallback="No changes">
    {ksCutEditStore.frames.length - ksCutEditStore.kept.length} frame(s) removed,{' '}
    {ksCutEditDerived.lossless()
      ? 'saves without re-encoding'
      : 're-encodes (not all cuts are on key frames)'}
  </Show>
)

const Footer = () => (
  <div class="ke-footer">
    <span class="ke-hint">
      <SaveHint />
    </span>
    <button
      disabled={!ksCutEditDerived.ready() || ksCutEditStore.history.length === 0}
      onClick={ksCutEditStoreActions.undo}
    >
      Undo
    </button>
    <button
      class="ke-save"
      disabled={!ksCutEditDerived.ready() || !ksCutEditDerived.changed()}
      onClick={ksCutEditStoreActions.save}
    >
      {ksCutEditStore.saving ? 'Saving...' : 'Save'}
    </button>
  </div>
)

export const KsCutEditor = () => (
  <Show when={ksCutEditStore.video}>
    <dialog
      class="ke"
      ref={(el) => queueMicrotask(() => el.showModal())}
      onKeyDown={ksCutEditStoreActions.handleKey}
      onCancel={(e) => {
        e.preventDefault()
        ksCutEditStoreActions.close()
      }}
    >
      <Header />
      <div class="ke-view">
        <Show when={!ksCutEditStore.loading} fallback="Loading...">
          {/* unloaded while saving, as the file may be replaced */}
          <Show when={!ksCutEditStore.saving && ksCutEditDerived.sourcePath()} fallback="Saving...">
            {(path) => <FrameView path={path()} />}
          </Show>
        </Show>
      </div>
      <Timeline />
      <Info />
      <Show when={ksCutEditStore.error}>
        <div class="ke-error" role="alert">
          {ksCutEditStore.error}
        </div>
      </Show>
      <Help />
      <Footer />
    </dialog>
  </Show>
)
