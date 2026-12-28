/** A range of frames to keep: [from, to), 0-based */

export const toRanges = (indexes) => {
  if (!Array.isArray(indexes)) throw new Error('Frame indexes are required')

  return indexes.reduce((ranges, index) => {
    const last = ranges.at(-1)
    if (last && last.to === index) last.to = index + 1
    else ranges.push({ from: index, to: index + 1 })
    return ranges
  }, [])
}

/**
 * Whether the ranges can be cut without re-encoding: every cut must be at a clean key frame,
 * or at the start/end of the video
 */
export const isLosslessCut = (frames, ranges) => {
  if (!Array.isArray(frames) || !Array.isArray(ranges)) throw new Error('Frames are required')

  const isCutPoint = (index) =>
    index === 0 || index === frames.length || frames[index].isCleanKey
  return ranges.every(({ from, to }) => isCutPoint(from) && isCutPoint(to))
}
