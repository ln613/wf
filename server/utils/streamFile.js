import { createReadStream } from 'fs'
import { pipeline } from 'stream'

/**
 * Stream a file to a http response. Unlike pipe(), the file is closed as soon as the client
 * disconnects (e.g. the player is closed), otherwise Windows keeps it locked.
 */
export const streamFile = (res, filePath, range) => {
  if (!filePath) throw new Error('File path is required')

  pipeline(createReadStream(filePath, range), res, (error) => {
    if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      console.error('Stream file error:', error.message)
    }
  })
}
