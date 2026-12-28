/** Stop the download, so the server can close the file (an open file can't be replaced or deleted) */
export const releaseVideo = (video: HTMLVideoElement) => {
  video.removeAttribute('src')
  video.load()
}
