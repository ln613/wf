import type { FrameRange, VideoFrame } from '../../shared/frameRanges.js'

export const getApiHost = () => {
  return `${window.location.protocol}//${window.location.hostname}:3001`
}

const buildUrl = (type: string, params?: Record<string, string>) => {
  const host = getApiHost()
  const queryParams = new URLSearchParams({ type, ...params })
  return `${host}/api?${queryParams}`
}

const handleResponse = async (response: Response) => {
  const data = await response.json()
  if (!response.ok) {
    throw new Error(data.error || 'Request failed')
  }
  return data
}

export const apiGet = async (type: string, params?: Record<string, string>) => {
  const url = buildUrl(type, params)
  const response = await fetch(url)
  return handleResponse(response)
}

export const apiPost = async (type: string, body: unknown) => {
  const url = buildUrl(type)
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return handleResponse(response)
}

export const getWorkflows = () => apiGet('workflows')

export const getTasks = () => apiGet('tasks')

export const getUIPages = () => apiGet('uiPages')

export const runWorkflow = (workflow: string, inputs: Record<string, unknown>) =>
  apiPost('workflow', { workflow, inputs })

export const runTask = (task: string, inputs: Record<string, unknown> = {}) =>
  apiPost('task', { task, inputs })

export interface FilePickerResult {
  path?: string
  cancelled: boolean
}

export const openFilePicker = (mode: 'file' | 'folder' = 'folder', initialDir?: string): Promise<FilePickerResult> =>
  apiPost('openFilePicker', { mode, initialDir })

export interface FolderItem {
  name: string
  path: string
  type: 'folder' | 'video'
  thumbnail?: string
}

export interface FolderContents {
  currentPath: string
  parentPath?: string
  items: FolderItem[]
  contentType: 'folders' | 'videos'
}

export const getFolderContents = (path: string): Promise<FolderContents> =>
  apiGet('folderContents', { path })

export const getVideoThumbnail = (path: string): Promise<{ thumbnail: string }> =>
  apiGet('videoThumbnail', { path })

export const checkFavorites = (
  path: string,
): Promise<{ favorites: string[] }> => apiGet('checkFavorites', { path })

export const toggleFavorite = (
  videoPath: string,
  currentFolder: string,
): Promise<{ favorited: boolean; fileName: string }> =>
  apiPost('toggleFavorite', { videoPath, currentFolder })

export const openInPlayer = (path: string): Promise<{ success: boolean; path: string }> =>
  apiPost('openInPlayer', { path })

export interface EmailAddress {
  name?: string
  address?: string
}

export interface EmailAttachment {
  name: string
  size: number
  contentType: string
  cloudinaryUrl: string | null
}

export interface ArchivedEmail {
  _id: string
  graphId: string
  subject: string
  from: EmailAddress
  to: EmailAddress[]
  cc: EmailAddress[]
  date: string
  bodyPreview: string
  bodyContentType: string | null
  bodyUrl: string | null
  hasAttachments: boolean
  attachments: EmailAttachment[]
}

export const getEmails = (
  skip: number,
  limit: number,
  search: string,
): Promise<{ emails: ArchivedEmail[] }> =>
  apiGet('emails', { skip: String(skip), limit: String(limit), search })

export interface WorkflowProgress {
  file: string
  faceCount: string
  prompt: string | null
  current: number
  total: number
}

export const getWorkflowProgress = (): Promise<{ progress: WorkflowProgress | null }> =>
  apiGet('workflowProgress')

export interface KsCutTask {
  key: string
  name: string
}

export interface KsCutOptions {
  inputFolder: string
  outputFolder: string
  tasks: KsCutTask[]
}

export const getKsCutOptions = (): Promise<KsCutOptions> => apiGet('ksCutOptions')

export interface KsCutVideo extends FolderItem {
  newPath: string | null
}

export const getKsCutVideos = (
  path: string,
  outputFolder: string,
): Promise<{ videos: KsCutVideo[] }> => apiGet('ksCutVideos', { path, outputFolder })

export type KsCutSource = 'orig' | 'new'

export interface KsCutEdit {
  fileName: string
  outputFolder: string
  source: KsCutSource
  frameCount: number
  ranges: FrameRange[]
}

export const getVideoFrames = (
  path: string,
): Promise<{ frames: VideoFrame[]; interval: number }> => apiGet('videoFrames', { path })

export const saveKsCutEdit = (
  edit: KsCutEdit,
): Promise<{ message: string; outputPath: string }> => apiPost('ksCutEdit', edit)

export const deleteVideos = (
  paths: string[],
): Promise<{ deleted: string[]; failed: string[] }> => apiPost('deleteVideos', { paths })

export const runKsCut = (
  fileName: string,
  outputFolder: string,
  tasks: string[],
): Promise<{ message: string; outputPath: string }> =>
  apiPost('ksCut', { fileName, outputFolder, tasks })
