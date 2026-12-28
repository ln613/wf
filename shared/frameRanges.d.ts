export interface FrameRange {
  from: number
  to: number
}

export interface VideoFrame {
  time: number
  isKey: boolean
  isCleanKey: boolean
}

export const toRanges: (indexes: number[]) => FrameRange[]
export const isLosslessCut: (frames: VideoFrame[], ranges: FrameRange[]) => boolean
