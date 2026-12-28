# Media tasks

## ffmpeg cut

### Input

- file name *
- duration (not required if end is provided)
- start = 0
- end = duration
- isCopy = false

### Action

- run the command "ffmpeg -ss {start} -to {end} -i {input file name} {'-c copy' if isCopy = true} {input file name (without the extension)}_edit.{input file extension}"

### Output

- wait for the command to finish and then return success info

## ffprobe duration

### Input

- file name *

### Action

- run the command "ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 {input file name}"

### Output

- wait for the command to finish and then return the duration

## KS Cut - remove 1st frame / remove frame 2,3,4 / remove ks ending

Three separate tasks which can also be combined in one pass (see UI/KS Cut.md). When combined, frame numbers always refer to the original video.

### Input

- file name *
- output folder (default to the folder of the input file)

### Action

- KS Cut - remove 1st frame: find the first scene change within the first 4 frames, and remove all frames before it (1 - 3 stray frames). Compare downscaled frames, and ignore fast motion (big differences which repeat in the following frames)
- KS Cut - remove frame 2,3,4: remove frame 2, 3 and 4 if they look the same (SSIM >= 0.995)
- KS Cut - remove ks ending: find the last gap of 0.08s - 0.3s between 2 frames (at least twice the normal frame interval) which is followed by a key frame, and remove everything starting from that key frame
- cut the audio by the same amount, so it stays in sync
- if only the ending is removed, use stream copy, otherwise re-encode (h264, crf 18)
- if there is nothing to remove, copy the file unchanged
- the output has the same file name as the input ("_edit" is added if it is in the same folder), and overwrites the existing file

### Output

- success info, output path, what was removed
