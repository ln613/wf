import { execFile } from 'child_process'
import { rename, rm } from 'fs/promises'
import { promisify } from 'util'
import path from 'path'
import { isLosslessCut } from '../../shared/frameRanges.js'

const execFileAsync = promisify(execFile)

const MAX_BUFFER = 64 * 1024 * 1024
const RENAME_ATTEMPTS = 10
const RENAME_DELAY_MS = 200

export const run = async (command, args, options = {}) => {
  try {
    return await execFileAsync(command, args, { maxBuffer: MAX_BUFFER, ...options })
  } catch (error) {
    throw new Error(`${command} failed: ${String(error.stderr || error.message).trim()}`)
  }
}

// --- Probe ---

/**
 * Read all video frames in display order
 * @returns {Promise<Object>} { frames: [{ time, isKey, isCleanKey }], interval, hasAudio }
 */
export const probeVideo = async (fileName) => {
  if (!fileName) throw new Error('File name is required')

  const [frames, hasAudio] = await Promise.all([probeFrames(fileName), probeHasAudio(fileName)])
  if (frames.length < 2) throw new Error(`Not a video: ${fileName}`)
  return { frames, interval: getMedianInterval(frames), hasAudio }
}

const probeFrames = async (fileName) => {
  const args = ['-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags']
  const { packets = [] } = await ffprobeJson(fileName, args)

  return packets
    .map((packet, decodeIndex) => ({
      time: parseFloat(packet.pts_time),
      isKey: packet.flags.includes('K'),
      decodeIndex,
    }))
    .filter((frame) => !isNaN(frame.time))
    .sort((a, b) => a.time - b.time)
    .map(toFrame)
}

// A key frame is clean if no frame shown before it is stored after it, so the video can be
// split there without re-encoding
const toFrame = ({ time, isKey, decodeIndex }, index) => ({
  time,
  isKey,
  isCleanKey: isKey && decodeIndex === index,
})

const probeHasAudio = async (fileName) => {
  const args = ['-select_streams', 'a:0', '-show_entries', 'stream=index']
  const { streams = [] } = await ffprobeJson(fileName, args)
  return streams.length > 0
}

const ffprobeJson = async (fileName, args) => {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...args, '-of', 'json', fileName])
  return JSON.parse(stdout)
}

const getMedianInterval = (frames) => {
  const intervals = frames.slice(1).map((frame, i) => frame.time - frames[i].time)
  return intervals.sort((a, b) => a - b)[Math.floor(intervals.length / 2)]
}

// --- Write ---

/**
 * Write only the given frame ranges ([from, to), in order) to the output file.
 * Streams are copied if every cut is at a key frame, otherwise the video is re-encoded.
 * @returns {Promise<boolean>} Whether it was lossless
 */
export const writeRanges = async (fileName, video, ranges, outputPath) => {
  validateRanges(video, ranges)

  const lossless = isLosslessCut(video.frames, ranges)
  const segments = toSegments(video, ranges)
  const args = lossless ? buildCopyArgs(video, segments) : buildEncodeArgs(video, segments)
  await writeViaTemp(outputPath, (tempPath) =>
    run('ffmpeg', ['-v', 'error', '-y', '-i', fileName, ...args, '-movflags', '+faststart', tempPath]),
  )
  return lossless
}

const validateRanges = ({ frames }, ranges) => {
  if (!Array.isArray(ranges) || ranges.length === 0) throw new Error('No frames to keep')

  const isValid = ({ from, to }, i) =>
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= (i === 0 ? 0 : ranges[i - 1].to) &&
    from < to &&
    to <= frames.length
  if (!ranges.every(isValid)) throw new Error('Invalid frame ranges')
}

// shift: how much earlier the segment starts in the output
const toSegments = ({ frames, interval }, ranges) => {
  let outputTime = 0
  return ranges.map(({ from, to }) => {
    const start = frames[from].time
    const end = frames[to - 1].time + interval
    const segment = { from, to, start, end, shift: start - outputTime }
    outputTime += end - start
    return segment
  })
}

/**
 * Write to a temp file first, so a failure never leaves a broken output video
 */
export const writeViaTemp = async (outputPath, write) => {
  const { dir, name, ext } = path.parse(outputPath)
  const tempPath = path.join(dir, `${name}.partial${ext}`)
  try {
    await write(tempPath)
    await renameWithRetry(tempPath, outputPath)
  } catch (error) {
    await rm(tempPath, { force: true })
    throw error
  }
}

// The old output may still be open for a moment after a player was closed
const renameWithRetry = async (from, to, attempts = RENAME_ATTEMPTS) => {
  try {
    await rename(from, to)
  } catch (error) {
    if (attempts <= 1 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
    await new Promise((resolve) => setTimeout(resolve, RENAME_DELAY_MS))
    await renameWithRetry(from, to, attempts - 1)
  }
}

const sec = (value) => value.toFixed(6)

// Sum of the shift changes at each segment start. Start times are moved half a frame earlier,
// so rounding can't push a frame into the wrong segment.
const buildShift = (time, segments, tolerance) =>
  segments
    .map(({ start, shift }, i) => {
      const change = shift - (i === 0 ? 0 : segments[i - 1].shift)
      return i === 0 ? sec(change) : `if(gte(${time},${sec(start - tolerance)}),${sec(change)},0)`
    })
    .join('+')

const buildFrameFilter = (segments) =>
  segments.map(({ from, to }) => `between(n,${from},${to - 1})`).join('+')

// Packets are dropped/shifted by bitstream filters. All cuts are at clean key frames, so the
// packet number is the same as the frame number there.
const buildCopyArgs = ({ interval, hasAudio }, segments) => {
  const inSegment = ({ start, end }) => `gte(pts*tb,${sec(start)})*lt(pts*tb,${sec(end)})`
  const buildFilter = (keep, tolerance) => {
    const shift = `(${buildShift('PTS*TB', segments, tolerance)})/TB`
    return `noise=drop='not(${keep})',setts=pts='PTS-${shift}':dts='DTS-${shift}'`
  }
  const audioKeep = [
    ...segments.map(inSegment),
    // keep the encoder delay packet, which is before time 0
    ...(segments[0].from === 0 ? ['lt(pts,0)'] : []),
  ].join('+')

  return [
    ...['-map', '0:v:0', '-c', 'copy', '-bsf:v', buildFilter(buildFrameFilter(segments), interval / 2)],
    ...(hasAudio ? ['-map', '0:a:0', '-bsf:a', buildFilter(audioKeep, 0)] : []),
  ]
}

const buildEncodeArgs = ({ interval, hasAudio }, segments) => {
  const video = `[0:v:0]select='${buildFrameFilter(segments)}',setpts='PTS-(${buildShift('T', segments, interval / 2)})/TB'[v]`
  const filters = hasAudio ? [video, buildAudioFilter(segments)] : [video]
  const audioArgs = hasAudio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '192k'] : []

  return [
    ...['-filter_complex', filters.join(';'), '-map', '[v]'],
    ...['-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p'],
    ...['-fps_mode', 'passthrough', '-enc_time_base', '1:90000', '-video_track_timescale', '90000'],
    ...audioArgs,
  ]
}

const buildAudioFilter = (segments) => {
  const trim = ({ start, end }) => `atrim=start=${sec(start)}:end=${sec(end)},asetpts=PTS-STARTPTS`
  if (segments.length === 1) return `[0:a:0]${trim(segments[0])}[a]`

  const labels = (prefix) => segments.map((_, i) => `[${prefix}${i}]`).join('')
  const parts = segments.map((segment, i) => `[s${i}]${trim(segment)}[t${i}]`)
  return [
    `[0:a:0]asplit=${segments.length}${labels('s')}`,
    ...parts,
    `${labels('t')}concat=n=${segments.length}:v=0:a=1[a]`,
  ].join(';')
}
