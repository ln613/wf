// In-memory progress for the currently running workflow.
// This is a single-user local tool, so one global slot is sufficient.

let currentProgress = null

export const setProgress = (progress) => {
  currentProgress = progress
}

export const getProgress = () => currentProgress

export const clearProgress = () => {
  currentProgress = null
}
