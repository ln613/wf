# KS Cut

Apply the KS Cut tasks (see tasks/media.md) to the videos of a folder.

## Layout

- header
  - back button
  - title "KS Cut"
- input folder (folder picker, default C:\T\xt2\Photos\Kwai)
- output folder (folder picker, default C:\T\xt2\kwai)
- tasks to apply (checkboxes, all selected by default)
  - KS Cut - remove 1st frame
  - KS Cut - remove frame 2,3,4
  - KS Cut - remove ks ending
- toolbar
  - "Select all" checkbox
  - number of selected videos
  - progress summary
  - "Execute" button
  - "Delete all orig" button
- video list
  - all videos directly inside the input folder: checkbox, thumbnail, file name
  - buttons: "Play orig", "Play new" (disabled if there is no new version in the output folder), "Edit", "Del orig"

## Interactions

- on output folder change: check again which videos have a new version
- on input folder change: reload the video list and clear the selection
- on video click: select/unselect the video (multiple selection)
- on "Select all" click: select/unselect all videos
- on "Execute" click: apply the selected tasks to the selected videos sequentially, and show the result on each video
- on "Play orig" / "Play new" click: play the original/new video in a popup
- on "Del orig" click: after confirmation, move the original video to the Recycle Bin
- on "Delete all orig" click: after confirmation, move all original videos which have a new version (selected or not) to the Recycle Bin, and keep the others
- the "Del orig" confirmation warns if the video has no new version
- on "Edit" click: open the editor in a popup

## Editor

Edit the new version if there is one, otherwise the original (can be switched). The original is never changed, the result is always saved as the new version.

- show the current frame, a timeline (with key frames and the selection), frame number, time, start/end marks
- left/right arrow: move 1 frame back/forward
- up/down arrow: move 1 second forward/back
- "." / "/": move to the previous/next key frame
- "i": mark start. If there is no marked end, set the end to the last frame
- "o": mark end. If there is no marked start, set the start to the first frame
- "delete" or "backspace": remove the selected frames (start to end, inclusive), or the current frame if nothing is marked. If the end frame is a key frame, keep it (unless it is the only selected frame or the last frame of the video)
- "ctrl+z": undo
- on save: if all cuts are on key frames, do not re-encode (stream copy), otherwise re-encode. Show beforehand which one it will be
- on close: ask for confirmation if there are unsaved changes
