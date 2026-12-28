import { For, Match, Show, Switch, onCleanup, onMount } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import { FilePicker } from './FilePicker'
import { KsCutEditor } from './KsCutEditor'
import {
  getKsCutVideoUrl,
  ksCutDerived,
  ksCutStore,
  ksCutStoreActions,
} from '../stores/ksCutStore'
import { ksCutEditStoreActions } from '../stores/ksCutEditStore'
import { releaseVideo } from '../utils/video'
import { getThumbnailUrl } from '../stores/playFolderStore'
import type { KsCutTask, KsCutVideo } from '../utils/api'
import './KsCut.css'

const Header = () => {
  const navigate = useNavigate()
  return (
    <div class="kc-header">
      <button class="kc-back" onClick={() => navigate('/')} aria-label="Back">
        ‹
      </button>
      <h1 class="kc-title">KS Cut</h1>
    </div>
  )
}

const Folders = () => (
  <fieldset class="kc-folders" disabled={ksCutDerived.busy()}>
    <FilePicker
      label="Input folder"
      value={ksCutStore.inputFolder}
      defaultFolder={ksCutStore.inputFolder}
      onChange={ksCutStoreActions.setInputFolder}
      folderOnly
    />
    <FilePicker
      label="Output folder"
      value={ksCutStore.outputFolder}
      defaultFolder={ksCutStore.outputFolder}
      onChange={ksCutStoreActions.setOutputFolder}
      folderOnly
    />
  </fieldset>
)

const TaskOption = (props: { task: KsCutTask }) => (
  <label class="kc-check">
    <input
      type="checkbox"
      checked={ksCutStore.selectedTasks.includes(props.task.key)}
      onChange={() => ksCutStoreActions.toggleTask(props.task.key)}
    />
    {props.task.name}
  </label>
)

const Tasks = () => (
  <fieldset class="kc-tasks" disabled={ksCutDerived.busy()}>
    <For each={ksCutStore.tasks}>{(task) => <TaskOption task={task} />}</For>
  </fieldset>
)

const Toolbar = () => (
  <div class="kc-toolbar">
    <label class="kc-check">
      <input
        type="checkbox"
        checked={ksCutDerived.allSelected()}
        disabled={ksCutDerived.busy() || ksCutStore.videos.length === 0}
        onChange={ksCutStoreActions.toggleAllVideos}
      />
      Select all
    </label>
    <span class="kc-count">
      {ksCutStore.selectedVideos.length} of {ksCutStore.videos.length} selected
    </span>
    <span class="kc-summary" role="status">
      {ksCutDerived.summary()}
    </span>
    <button
      class="kc-execute"
      disabled={!ksCutDerived.canExecute()}
      onClick={ksCutStoreActions.execute}
    >
      {ksCutStore.executing ? 'Executing...' : 'Execute'}
    </button>
    <button
      class="kc-delete"
      disabled={!ksCutDerived.canDeleteAll()}
      title="Delete the original videos which have a new version"
      onClick={ksCutStoreActions.deleteAllOriginals}
    >
      {ksCutStore.deleting ? 'Deleting...' : 'Delete all orig'}
    </button>
  </div>
)

const VideoResult = (props: { path: string }) => (
  <Show when={ksCutStore.results[props.path]}>
    {(result) => <div class={`kc-result ${result().status}`}>{result().message}</div>}
  </Show>
)

const VideoActions = (props: { video: KsCutVideo }) => (
  <div class="kc-actions">
    <button onClick={() => ksCutStoreActions.play(props.video.path)}>Play orig</button>
    <button
      disabled={!props.video.newPath}
      title={props.video.newPath ? undefined : 'No new version yet'}
      onClick={() => ksCutStoreActions.play(props.video.newPath!)}
    >
      Play new
    </button>
    <button
      disabled={ksCutDerived.busy()}
      onClick={() => ksCutEditStoreActions.open(props.video)}
    >
      Edit
    </button>
    <button
      class="kc-delete"
      disabled={ksCutDerived.busy()}
      onClick={() => ksCutStoreActions.deleteOriginal(props.video)}
    >
      Del orig
    </button>
  </div>
)

const VideoCard = (props: { video: KsCutVideo }) => (
  <div
    class="kc-video"
    classList={{ selected: ksCutStore.selectedVideos.includes(props.video.path) }}
  >
    <label class="kc-video-select">
      <input
        type="checkbox"
        class="kc-video-check"
        checked={ksCutStore.selectedVideos.includes(props.video.path)}
        disabled={ksCutDerived.busy()}
        onChange={() => ksCutStoreActions.toggleVideo(props.video.path)}
      />
      <img class="kc-thumb" src={getThumbnailUrl(props.video.path)} alt="" loading="lazy" />
      <div class="kc-video-name" title={props.video.name}>
        {props.video.name}
      </div>
    </label>
    <VideoResult path={props.video.path} />
    <VideoActions video={props.video} />
  </div>
)

const Player = () => (
  <Show when={ksCutStore.playingVideo} keyed>
    {(path) => (
      <dialog
        class="kc-player"
        ref={(el) => queueMicrotask(() => el.showModal())}
        onClose={ksCutStoreActions.closePlayer}
        onClick={(e) => e.target === e.currentTarget && ksCutStoreActions.closePlayer()}
      >
        <div class="kc-player-header">
          <span class="kc-player-path">{path}</span>
          <button class="kc-back" onClick={ksCutStoreActions.closePlayer} aria-label="Close">
            ✕
          </button>
        </div>
        <video
          ref={(el) => onCleanup(() => releaseVideo(el))}
          src={getKsCutVideoUrl(path)}
          controls
          autoplay
          loop
        />
      </dialog>
    )}
  </Show>
)

const VideoList = () => (
  <Switch>
    <Match when={ksCutStore.error}>
      <div class="kc-status kc-error">{ksCutStore.error}</div>
    </Match>
    <Match when={ksCutStore.loading}>
      <div class="kc-status">Loading...</div>
    </Match>
    <Match when={ksCutStore.videos.length === 0}>
      <div class="kc-status">No videos in this folder.</div>
    </Match>
    <Match when={true}>
      <div class="list-items">
        <For each={ksCutStore.videos}>{(video) => <VideoCard video={video} />}</For>
      </div>
    </Match>
  </Switch>
)

export const KsCut = () => {
  onMount(ksCutStoreActions.init)

  return (
    <div class="kc">
      <Header />
      <div class="kc-content">
        <Folders />
        <Tasks />
        <Toolbar />
        <VideoList />
      </div>
      <Player />
      <KsCutEditor />
    </div>
  )
}
