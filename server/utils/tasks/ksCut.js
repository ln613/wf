import { copyFile, mkdir } from 'fs/promises'
import path from 'path'
import { probeVideo, run, writeRanges, writeViaTemp } from '../videoFrames.js'

const FIRST_FRAME = 'firstFrame'
const DUPLICATE_FRAMES = 'duplicateFrames'
const ENDING = 'ending'

export const KS_CUT_TASK_NAMES = {
  [FIRST_FRAME]: 'KS Cut - remove 1st frame',
  [DUPLICATE_FRAMES]: 'KS Cut - remove frame 2,3,4',
  [ENDING]: 'KS Cut - remove ks ending',
}

const KS_CUT_OPTIONS = {
  inputFolder: 'C:\\T\\xt2\\Photos\\Kwai',
  outputFolder: 'C:\\T\\xt2\\kwai',
  tasks: Object.entries(KS_CUT_TASK_NAMES).map(([key, name]) => ({ key, name })),
}

// Scene change detection: mean absolute difference (0-255) of small RGB thumbnails. Full size SSIM
// is not used here because moving water/lights lower it as much as a different shot does.
const THUMB_WIDTH = 32
const THUMB_HEIGHT = 56
const THUMB_BYTES = THUMB_WIDTH * THUMB_HEIGHT * 3
const SCENE_SAMPLE_FRAMES = 12
const MIN_SCENE_DIFF = 15
const MIN_SCENE_RATIO = 1.4

const MIN_DUPLICATE_SSIM = 0.995

const HEAD_FRAMES = 4
const MIN_GAP_SECONDS = 0.08
const MAX_GAP_SECONDS = 0.3
const MIN_GAP_RATIO = 2

export const getKsCutOptions = async () => KS_CUT_OPTIONS

/**
 * Apply the selected KS Cut tasks to one video in a single pass.
 * All frame numbers refer to the original video, whatever combination is selected.
 * @param {Object} params - Input parameters
 * @param {string} params.fileName - The input video path (required)
 * @param {string} params.outputFolder - Output folder (default: the input file's folder)
 * @param {string[]} params.tasks - Keys of KS_CUT_TASK_NAMES to apply (default: all)
 * @returns {Promise<Object>} Result with the output path and what was removed
 */
export const ksCut = async ({ fileName, outputFolder, tasks = Object.keys(KS_CUT_TASK_NAMES) }) => {
  validateKsCutInput(fileName, tasks)

  const video = await probeVideo(fileName)
  if (video.frames.length <= HEAD_FRAMES) throw new Error(`Video is too short: ${fileName}`)

  const cut = await planCut(fileName, video, tasks)
  const outputPath = await prepareOutputPath(fileName, outputFolder)
  await writeOutput(fileName, video, cut, outputPath)

  return buildResult(cut, outputPath)
}

export const ksCutFirstFrame = (inputs) => ksCut({ ...inputs, tasks: [FIRST_FRAME] })

export const ksCutDuplicateFrames = (inputs) => ksCut({ ...inputs, tasks: [DUPLICATE_FRAMES] })

export const ksCutEnding = (inputs) => ksCut({ ...inputs, tasks: [ENDING] })

const validateKsCutInput = (fileName, tasks) => {
  if (!fileName) throw new Error('File name is required')
  if (!Array.isArray(tasks) || tasks.length === 0) throw new Error('At least one task is required')

  const unknown = tasks.filter((task) => !KS_CUT_TASK_NAMES[task])
  if (unknown.length > 0) throw new Error(`Unknown KS Cut task: ${unknown.join(', ')}`)
}

/**
 * Keep only the given frames of the original video or of its new version, and save the result as
 * the new version. The original is never changed.
 * @param {Object} params - Input parameters
 * @param {string} params.fileName - The original video path (required)
 * @param {string} params.outputFolder - Output folder (default: the original's folder)
 * @param {string} params.source - 'orig' or 'new': the video the ranges refer to (required)
 * @param {number} params.frameCount - Frame count of the source when it was opened (required)
 * @param {Object[]} params.ranges - Frame ranges to keep: [{ from, to }], to is exclusive (required)
 */
export const ksCutEdit = async ({ fileName, outputFolder, source, frameCount, ranges }) => {
  validateKsCutEditInput(fileName, source)

  const outputPath = await prepareOutputPath(fileName, outputFolder)
  const sourcePath = source === 'new' ? outputPath : fileName
  const video = await probeVideo(sourcePath)
  if (video.frames.length !== frameCount) {
    throw new Error('The video has changed since it was opened, please open it again')
  }

  const lossless = await writeRanges(sourcePath, video, ranges, outputPath)
  return { success: true, message: `Edited (${lossless ? 'lossless' : 're-encoded'})`, outputPath }
}

const validateKsCutEditInput = (fileName, source) => {
  if (!fileName) throw new Error('File name is required')
  if (!['orig', 'new'].includes(source)) throw new Error('Source must be orig or new')
}

// --- Detection ---

const planCut = async (fileName, video, tasks) => {
  const strayCount = tasks.includes(FIRST_FRAME) ? await countStrayFrames(fileName) : 0
  const removeDuplicates =
    tasks.includes(DUPLICATE_FRAMES) && (await areFramesDuplicated(fileName))
  const endingIndex = tasks.includes(ENDING) ? findEndingIndex(video) : -1

  return {
    ranges: getKeptRanges(
      getHeadRange(strayCount, removeDuplicates),
      endingIndex > 0 ? endingIndex : video.frames.length,
    ),
    strayCount,
    removed: [
      strayCount > 0 && FIRST_FRAME,
      removeDuplicates && DUPLICATE_FRAMES,
      endingIndex > 0 && ENDING,
    ].filter(Boolean),
  }
}

// The removed frames at the head are always one block: [from, to), 0-based
const getHeadRange = (strayCount, removeDuplicates) => {
  if (strayCount === 0 && !removeDuplicates) return { from: 0, to: 0 }
  return { from: strayCount > 0 ? 0 : 1, to: removeDuplicates ? HEAD_FRAMES : strayCount }
}

const getKeptRanges = (head, end) => [
  ...(head.from > 0 ? [{ from: 0, to: head.from }] : []),
  { from: head.to, to: end },
]

// Number of frames before the first scene change within the head frames (0 if there is none)
const countStrayFrames = async (fileName) => {
  const thumbnails = await readThumbnails(fileName)
  const diffs = thumbnails.slice(1).map((frame, i) => getMeanDiff(thumbnails[i], frame))
  const isSceneChange = (diff, i) =>
    diff >= MIN_SCENE_DIFF && diff >= getNormalDiff(diffs.slice(i + 1)) * MIN_SCENE_RATIO

  return diffs.slice(0, HEAD_FRAMES - 1).findIndex(isSceneChange) + 1
}

// The 2nd largest difference: fast motion repeats, while one more scene change does not
const getNormalDiff = (diffs) => [...diffs].sort((a, b) => b - a)[1] ?? 0

const readThumbnails = async (fileName) => {
  const scale = `scale=${THUMB_WIDTH}:${THUMB_HEIGHT}:flags=area,format=rgb24`
  const filter = `trim=end_frame=${SCENE_SAMPLE_FRAMES},${scale}`
  const output = ['-an', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-']
  const args = ['-v', 'error', '-i', fileName, '-vf', filter, ...output]
  const { stdout } = await run('ffmpeg', args, { encoding: 'buffer' })

  return Array.from({ length: Math.floor(stdout.length / THUMB_BYTES) }, (_, i) =>
    stdout.subarray(i * THUMB_BYTES, (i + 1) * THUMB_BYTES),
  )
}

const getMeanDiff = (a, b) =>
  a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length

const areFramesDuplicated = async (fileName) => {
  const scores = await Promise.all([getSsim(fileName, 1, 2), getSsim(fileName, 2, 3)])
  return scores.every((score) => score >= MIN_DUPLICATE_SSIM)
}

const getSsim = async (fileName, indexA, indexB) => {
  const pick = (index) => `trim=start_frame=${index}:end_frame=${index + 1},setpts=0`
  const filter = `[0:v]split[a][b];[a]${pick(indexA)}[x];[b]${pick(indexB)}[y];[x][y]ssim`
  const args = ['-hide_banner', '-i', fileName, '-filter_complex', filter, '-an', '-f', 'null', '-']
  const { stderr } = await run('ffmpeg', args)

  const match = stderr.match(/SSIM .*All:([\d.]+)/)
  if (!match) throw new Error(`Failed to compare frames of ${fileName}`)
  return parseFloat(match[1])
}

// The ks ending starts with a key frame, right after a gap much longer than a normal frame
const findEndingIndex = ({ frames, interval }) => {
  const minGap = Math.max(MIN_GAP_SECONDS, interval * MIN_GAP_RATIO)

  return frames.findLastIndex((frame, i) => {
    if (i <= HEAD_FRAMES || !frame.isKey) return false
    const gap = frame.time - frames[i - 1].time
    return gap >= minGap && gap <= MAX_GAP_SECONDS
  })
}

// --- Output ---

const prepareOutputPath = async (fileName, outputFolder) => {
  const outputPath = getKsCutOutputPath(fileName, outputFolder)
  await mkdir(path.dirname(outputPath), { recursive: true })
  return outputPath
}

export const getKsCutOutputPath = (fileName, outputFolder) => {
  if (!fileName) throw new Error('File name is required')

  const outputPath = path.join(outputFolder || path.dirname(fileName), path.basename(fileName))
  return isSamePath(outputPath, fileName) ? addSuffix(outputPath, '_edit') : outputPath
}

const isSamePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

const addSuffix = (filePath, suffix) => {
  const { dir, name, ext } = path.parse(filePath)
  return path.join(dir, `${name}${suffix}${ext}`)
}

const writeOutput = (fileName, video, cut, outputPath) =>
  cut.removed.length > 0
    ? writeRanges(fileName, video, cut.ranges, outputPath)
    : writeViaTemp(outputPath, (tempPath) => copyFile(fileName, tempPath))

const describeRemoved = (key, strayCount) =>
  key === FIRST_FRAME && strayCount > 1
    ? `${KS_CUT_TASK_NAMES[key]} (${strayCount} stray frames)`
    : KS_CUT_TASK_NAMES[key]

const buildResult = ({ removed, strayCount }, outputPath) => ({
  success: true,
  message:
    removed.length > 0
      ? `Applied: ${removed.map((key) => describeRemoved(key, strayCount)).join('; ')}`
      : 'Nothing to remove, copied unchanged',
  outputPath,
  removed,
})
