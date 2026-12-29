import { JSDOM } from 'jsdom'
import fs from 'fs/promises'
import fsSync from 'fs'
import path from 'path'
import XLSX from 'xlsx'
import os from 'os'
import {
  openBrowserWindow,
  enterText,
  clickElement,
  wait,
  navigate,
  waitForDownload,
  closeBrowserWindow,
  selectFromDropdown,
  findElements,
  waitForElement,
} from './browser.js'

/**
 * Parse QC HTML content and extract analytes and metadata
 * @param {Object} inputs
 * @param {string} inputs.html - HTML content to parse
 * @returns {Object} Result with analytes list and metadata
 */
export const parseQcHtml = async ({ html }) => {
  validateHtmlInput(html)

  const pElements = extractPElements(html)
  const sortedElements = sortByPosition(pElements)
  const groups = groupByTop(sortedElements)
  const result = processGroups(groups)

  return result
}

/**
 * Validate HTML input
 * @param {string} html - HTML content
 */
const validateHtmlInput = (html) => {
  if (!html) {
    throw new Error('HTML content is required')
  }
}

/**
 * Extract all <p> elements with their position and text
 * @param {string} html - HTML content
 * @returns {Array} Array of objects with top, left, and text
 */
const extractPElements = (html) => {
  const dom = new JSDOM(html)
  const document = dom.window.document
  const pElements = document.querySelectorAll('p')

  return Array.from(pElements).map((p) => {
    const style = p.getAttribute('style') || ''
    const top = extractStyleValue(style, 'top')
    const left = extractStyleValue(style, 'left')
    const text = normalizeText(p.textContent || '')

    return { top, left, text }
  })
}

/**
 * Normalize text by replacing non-breaking spaces with regular spaces and trimming
 * @param {string} text - Text to normalize
 * @returns {string} Normalized text
 */
const normalizeText = (text) => {
  return text.replace(/\u00A0/g, ' ').trim()
}

/**
 * Remove ", Continued" suffix from text
 * @param {string} text - Text to process
 * @returns {string} Text without ", Continued" suffix
 */
const removeContinuedSuffix = (text) => {
  return text.replace(/, Continued$/i, '').trim()
}

/**
 * Extract numeric value from style attribute
 * @param {string} style - Style attribute string
 * @param {string} property - CSS property name (top or left)
 * @returns {number} Numeric value in pixels
 */
const extractStyleValue = (style, property) => {
  const regex = new RegExp(`${property}:\\s*([\\d.]+)(?:px)?`, 'i')
  const match = style.match(regex)
  return match ? parseFloat(match[1]) : 0
}

/**
 * Check if two top values are within tolerance (+1/-1)
 * @param {number} top1 - First top value
 * @param {number} top2 - Second top value
 * @returns {boolean} True if within tolerance
 */
const isWithinTolerance = (top1, top2) => {
  return Math.abs(top1 - top2) <= 1
}

/**
 * Sort elements by top then left position (with +1/-1 tolerance for top)
 * @param {Array} elements - Array of elements with top and left
 * @returns {Array} Sorted array
 */
const sortByPosition = (elements) => {
  return [...elements].sort((a, b) => {
    if (!isWithinTolerance(a.top, b.top)) {
      return a.top - b.top
    }
    return a.left - b.left
  })
}

/**
 * Group elements by their top position (with +1/-1 tolerance)
 * @param {Array} elements - Sorted array of elements
 * @returns {Map} Map of top position to array of elements
 */
const groupByTop = (elements) => {
  const groups = new Map()

  for (const element of elements) {
    const existingKey = findExistingGroupKey(groups, element.top)
    if (existingKey !== null) {
      groups.get(existingKey).push(element)
    } else {
      groups.set(element.top, [element])
    }
  }

  return groups
}

/**
 * Find existing group key within tolerance
 * @param {Map} groups - Existing groups
 * @param {number} top - Top value to match
 * @returns {number|null} Existing key or null
 */
const findExistingGroupKey = (groups, top) => {
  for (const key of groups.keys()) {
    if (isWithinTolerance(key, top)) {
      return key
    }
  }
  return null
}

/**
 * Check if a group should be ignored
 * @param {Array} texts - Array of text values in the group
 * @returns {boolean} True if the group should be ignored
 */
const shouldIgnoreGroup = (texts) => {
  if (texts.length === 0) return true

  const firstItem = texts[0]
  if (firstItem === 'TEST RESULTS' || firstItem === 'Analyte') return true
  if (firstItem.startsWith('Page ') || firstItem.startsWith('Rev ')) return true

  return false
}

/**
 * Check if a group contains metadata and extract it
 * Key mapping: "REPORTED TO" -> clientName, "WORK ORDER" -> labReportId
 * @param {Array} texts - Array of text values in the group
 * @returns {Object|null} Metadata object or null if not metadata
 */
const extractMetadata = (texts) => {
  if (texts.length !== 4) return null

  // Check for "REPORTED TO", "...", "WORK ORDER", "..." pattern
  if (texts[0] === 'REPORTED TO' && texts[2] === 'WORK ORDER') {
    return {
      clientName: texts[1],
      labReportId: texts[3],
    }
  }

  // Check for "PROJECT", "...", "REPORTED", "..." pattern
  if (texts[0] === 'PROJECT' && texts[2] === 'REPORTED') {
    return {
      project: texts[1],
      reported: texts[3],
    }
  }

  return null
}

/**
 * Check if text matches sample info format and extract it
 * Format: "{clientSampleId} ({labSampleId}) | Matrix: {matrix} | Sampled: {collectionDate} {collectionTime (optional)}"
 * Date can be in formats: YYYY-MM-DD, MM/DD/YYYY, or similar
 * ", Continued" may appear at the end and should be ignored
 * @param {string} text - Text to check
 * @returns {Object|null} Sample info object or null
 */
const extractSampleInfo = (text) => {
  // Normalize whitespace (including newlines) to single spaces and remove ", Continued" suffix
  const normalizedText = removeContinuedSuffix(text.replace(/\s+/g, ' ').trim())
  // Match format: "ClientId (LabId) | Matrix: MatrixType | Sampled: Date [Time]"
  // collectionTime is optional
  const sampleInfoRegex = /^(.+?)\s*\(([^)]+)\)\s*\|\s*Matrix:\s*(.+?)\s*\|\s*Sampled:\s*([\d\-\/]+)(?:\s+(\d{1,2}:\d{2}))?$/
  const match = normalizedText.match(sampleInfoRegex)

  if (match) {
    return {
      clientSampleId: match[1].trim(),
      labSampleId: match[2].trim(),
      matrix: match[3].trim(),
      collectionDate: match[4].trim(),
      collectionTime: match[5] ? match[5].trim() : null,
    }
  }
  return null
}

/**
 * Check if a group represents a category (single item that is not sample info)
 * Removes ", Continued" suffix from category names
 * @param {Array} texts - Array of text values in the group
 * @returns {string|null} Category name or null
 */
const extractCategory = (texts) => {
  if (texts.length === 1 && texts[0]) {
    // Remove ", Continued" suffix first
    const cleanedText = removeContinuedSuffix(texts[0])
    // Check if it's sample info
    if (extractSampleInfo(texts[0])) {
      return null
    }
    return cleanedText
  }
  return null
}

/**
 * Check if a group represents sample info (single item)
 * @param {Array} texts - Array of text values in the group
 * @returns {Object|null} Sample info object or null
 */
const extractSampleInfoFromGroup = (texts) => {
  if (texts.length === 1 && texts[0]) {
    return extractSampleInfo(texts[0])
  }
  return null
}

/**
 * Check if a group represents an analyte row and extract it
 * Expected format: Analyte, Result, RL, Units, Analyzed, Qualifier (optional)
 * @param {Array} texts - Array of text values in the group
 * @param {string} currentCategory - Current category
 * @param {Object|null} currentSampleInfo - Current sample info
 * @returns {Object|null} Analyte object or null
 */
const extractAnalyte = (texts, currentCategory, currentSampleInfo) => {
  if (texts.length !== 5 && texts.length !== 6) return null

  return {
    analyte: texts[0],
    result: texts[1],
    rl: texts[2],
    unit: texts[3],
    analyzed: texts[4],
    qualifier: texts[5] || '',
    category: currentCategory,
    sampleInfo: currentSampleInfo,
  }
}

/**
 * Sort analytes by sampleInfo.labSampleId, then category, then analyte name
 * @param {Array} analytes - Array of analyte objects
 * @returns {Array} Sorted array
 */
const sortAnalytes = (analytes) => {
  return [...analytes].sort((a, b) => {
    const labSampleIdA = a.sampleInfo?.labSampleId || ''
    const labSampleIdB = b.sampleInfo?.labSampleId || ''
    const labSampleIdCompare = labSampleIdA.localeCompare(labSampleIdB)
    if (labSampleIdCompare !== 0) return labSampleIdCompare
    const categoryCompare = (a.category || '').localeCompare(b.category || '')
    if (categoryCompare !== 0) return categoryCompare
    return (a.analyte || '').localeCompare(b.analyte || '')
  })
}

/**
 * Process groups and extract analytes and metadata
 * @param {Map} groups - Map of top position to elements
 * @param {Object} initialState - Initial state with currentCategory and currentSampleInfo
 * @returns {Object} Object with analytes array, metadata object, and final state
 */
const processGroups = (groups, initialState = {}) => {
  const analytes = []
  const metadata = {}
  let currentCategory = initialState.currentCategory || ''
  let currentSampleInfo = initialState.currentSampleInfo || null

  for (const [, elements] of groups) {
    const texts = elements.map((el) => el.text)

    if (shouldIgnoreGroup(texts)) {
      continue
    }

    const metadataResult = extractMetadata(texts)
    if (metadataResult) {
      Object.assign(metadata, metadataResult)
      continue
    }

    const sampleInfo = extractSampleInfoFromGroup(texts)
    if (sampleInfo) {
      currentSampleInfo = sampleInfo
      continue
    }

    const category = extractCategory(texts)
    if (category) {
      currentCategory = category
      continue
    }

    const analyte = extractAnalyte(texts, currentCategory, currentSampleInfo)
    if (analyte) {
      analytes.push(analyte)
    }
  }

  const sortedAnalytes = sortAnalytes(analytes)

  return {
    analytes: sortedAnalytes,
    metadata,
    state: { currentCategory, currentSampleInfo },
  }
}

/**
 * Parse all QC HTML files in a folder
 * @param {Object} inputs
 * @param {string} inputs.folder - Folder path containing HTML files
 * @param {Function} inputs.filterFn - Optional filter function to filter files
 * @returns {Object} Combined result with analytes list and merged metadata
 */
export const parseAllQcHtmls = async ({ folder, filterFn }) => {
  validateFolderInput(folder)

  const htmlFiles = await getHtmlFiles(folder)
  const filteredFiles = await filterHtmlFiles(htmlFiles, folder, filterFn)
  const results = await parseAllFiles(filteredFiles, folder)
  const combinedResult = combineResults(results)

  return combinedResult
}

/**
 * Validate folder input
 * @param {string} folder - Folder path
 */
const validateFolderInput = (folder) => {
  if (!folder) {
    throw new Error('Folder path is required')
  }
}

/**
 * Get all HTML files in a folder
 * @param {string} folder - Folder path
 * @returns {Array} Array of HTML file names
 */
const getHtmlFiles = async (folder) => {
  const files = await fs.readdir(folder)
  return files.filter((file) => file.toLowerCase().endsWith('.html'))
}

/**
 * Filter HTML files using the filter function
 * @param {Array} files - Array of file names
 * @param {string} folder - Folder path
 * @param {Function} filterFn - Filter function
 * @returns {Array} Filtered array of file names
 */
const filterHtmlFiles = async (files, folder, filterFn) => {
  if (!filterFn) return files

  const filteredFiles = []
  for (const file of files) {
    const filePath = path.join(folder, file)
    const content = await fs.readFile(filePath, 'utf-8')
    if (filterFn(content)) {
      filteredFiles.push(file)
    }
  }
  return filteredFiles
}

/**
 * Parse all HTML files and collect results, carrying over state between files
 * @param {Array} files - Array of file names
 * @param {string} folder - Folder path
 * @returns {Array} Array of parse results
 */
const parseAllFiles = async (files, folder) => {
  const results = []
  let state = {}

  for (const file of files) {
    const filePath = path.join(folder, file)
    const content = await fs.readFile(filePath, 'utf-8')
    const result = await parseQcHtmlWithState({ html: content, initialState: state })
    results.push({ analytes: result.analytes, metadata: result.metadata })
    state = result.state
  }
  return results
}

/**
 * Parse QC HTML content with initial state (for multi-file parsing)
 * @param {Object} inputs
 * @param {string} inputs.html - HTML content to parse
 * @param {Object} inputs.initialState - Initial state with currentCategory and currentSampleInfo
 * @returns {Object} Result with analytes list, metadata, and final state
 */
const parseQcHtmlWithState = async ({ html, initialState = {} }) => {
  validateHtmlInput(html)

  const pElements = extractPElements(html)
  const sortedElements = sortByPosition(pElements)
  const groups = groupByTop(sortedElements)
  const result = processGroups(groups, initialState)

  return result
}

/**
 * Combine results from multiple files
 * @param {Array} results - Array of parse results
 * @returns {Object} Combined result with sorted analytes and merged metadata
 */
const combineResults = (results) => {
  const allAnalytes = []
  const mergedMetadata = {}

  for (const result of results) {
    allAnalytes.push(...result.analytes)
    Object.assign(mergedMetadata, result.metadata)
  }

  const sortedAnalytes = sortAnalytes(allAnalytes)

  return { analytes: sortedAnalytes, metadata: mergedMetadata }
}

/**
 * Parse QC Excel file from the download folder
 * Waits for the file to appear (polls every 2 seconds for up to 60 seconds)
 * @param {Object} inputs
 * @param {string} inputs.labReportId - Lab report ID (required)
 * @param {number} inputs.maxWaitSeconds - Maximum seconds to wait for file (default: 60)
 * @param {number} inputs.pollIntervalSeconds - Seconds between polls (default: 2)
 * @returns {Object|null} Result with analytes list and metadata, or null if file not found after waiting
 */
export const parseQcExcel = async ({ labReportId, maxWaitSeconds = 60, pollIntervalSeconds = 2 }) => {
  validateLabReportIdInput(labReportId)

  const downloadFolder = getDownloadFolder()
  const excelFile = await waitForExcelFile(downloadFolder, labReportId, maxWaitSeconds, pollIntervalSeconds)

  if (!excelFile) {
    return null
  }

  const workbook = readExcelFile(excelFile)
  const worksheet = getFirstWorksheet(workbook)
  const firstEmptyRow = findFirstEmptyRow(worksheet)
  const metadata = extractExcelMetadataFromRows(worksheet, firstEmptyRow)
  const analytes = extractExcelAnalytesAllBlocks(worksheet)
  const sortedAnalytes = sortAnalytes(analytes)

  return { analytes: sortedAnalytes, metadata }
}

/**
 * Wait for Excel file to appear in the download folder
 * @param {string} folder - Folder path
 * @param {string} labReportId - Lab report ID
 * @param {number} maxWaitSeconds - Maximum seconds to wait
 * @param {number} pollIntervalSeconds - Seconds between polls
 * @returns {string|null} Full path to the Excel file or null if not found
 */
const waitForExcelFile = async (folder, labReportId, maxWaitSeconds, pollIntervalSeconds) => {
  console.log(`[Parse QC Excel] Waiting for Excel file (max ${maxWaitSeconds}s, polling every ${pollIntervalSeconds}s)`)
  
  const startTime = Date.now()
  const maxWaitMs = maxWaitSeconds * 1000
  const pollIntervalMs = pollIntervalSeconds * 1000
  
  while (Date.now() - startTime < maxWaitMs) {
    const excelFile = await findExcelFileByLabReportId(folder, labReportId)
    if (excelFile) {
      return excelFile
    }
    
    const elapsedSeconds = Math.round((Date.now() - startTime) / 1000)
    console.log(`[Parse QC Excel] File not found yet, waited ${elapsedSeconds}s...`)
    
    await sleep(pollIntervalMs)
  }
  
  console.log(`[Parse QC Excel] Timed out waiting for Excel file after ${maxWaitSeconds}s`)
  return null
}

/**
 * Sleep for specified milliseconds
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise} Promise that resolves after the delay
 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Validate lab report ID input
 * @param {string} labReportId - Lab report ID
 */
const validateLabReportIdInput = (labReportId) => {
  if (!labReportId) {
    throw new Error('Lab report ID is required')
  }
}

/**
 * Get the download folder path based on OS
 * @returns {string} Download folder path
 */
const getDownloadFolder = () => {
  return path.join(os.homedir(), 'Downloads')
}

/**
 * Find Excel file by lab report ID with freshness check
 * File name format: "{lab report id} summary archive{...}.xlsx" (the ... part can be empty or anything)
 * Returns null if file not found or older than 1 minute
 * @param {string} folder - Folder path
 * @param {string} labReportId - Lab report ID
 * @returns {string|null} Full path to the Excel file or null
 */
const findExcelFileByLabReportId = async (folder, labReportId) => {
  console.log(`[Parse QC Excel] Searching for Excel file in folder: ${folder}`)
  console.log(`[Parse QC Excel] Lab Report ID: ${labReportId}`)
  
  const matchingFile = await findMatchingExcelFile(folder, labReportId)
  if (!matchingFile) {
    console.log(`[Parse QC Excel] No matching Excel file found`)
    return null
  }

  console.log(`[Parse QC Excel] Found matching file: ${matchingFile}`)
  const filePath = path.join(folder, matchingFile)
  const isFileFresh = await checkFileFreshness(filePath, 60)
  if (!isFileFresh) {
    console.log(`[Parse QC Excel] File is older than 1 minute, skipping`)
    return null
  }

  console.log(`[Parse QC Excel] File is fresh, using: ${filePath}`)
  return filePath
}

/**
 * Find Excel file matching the pattern "{lab report id} summary archive{...}.xlsx"
 * @param {string} folder - Folder path
 * @param {string} labReportId - Lab report ID
 * @returns {string|null} Matching file name or null
 */
const findMatchingExcelFile = async (folder, labReportId) => {
  const files = await fs.readdir(folder)
  const pattern = new RegExp(`^${escapeRegExp(labReportId)} summary archive.*\\.xlsx$`, 'i')

  const matchingFiles = files.filter((file) => pattern.test(file))
  if (matchingFiles.length === 0) {
    return null
  }

  // If multiple matches, return the most recently modified one
  if (matchingFiles.length === 1) {
    return matchingFiles[0]
  }

  const fileStats = await Promise.all(
    matchingFiles.map(async (file) => {
      const filePath = path.join(folder, file)
      const stats = await fs.stat(filePath)
      return { file, mtime: stats.mtime }
    }),
  )

  fileStats.sort((a, b) => b.mtime - a.mtime)
  return fileStats[0].file
}

/**
 * Escape special regex characters in a string
 * @param {string} str - String to escape
 * @returns {string} Escaped string
 */
const escapeRegExp = (str) => {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Check if a file exists
 * @param {string} filePath - Path to file
 * @returns {boolean} True if file exists
 */
const checkFileExists = async (filePath) => {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

/**
 * Check if a file is fresh (modified within the specified seconds)
 * @param {string} filePath - Path to file
 * @param {number} maxAgeSeconds - Maximum age in seconds
 * @returns {boolean} True if file is fresh
 */
const checkFileFreshness = async (filePath, maxAgeSeconds) => {
  const stats = await fs.stat(filePath)
  const now = Date.now()
  const fileAge = (now - stats.mtime.getTime()) / 1000
  return fileAge <= maxAgeSeconds
}

/**
 * Check if a file is an Excel file
 * @param {string} filename - File name
 * @returns {boolean} True if Excel file
 */
const isExcelFile = (filename) => {
  const ext = filename.toLowerCase()
  return ext.endsWith('.xlsx') || ext.endsWith('.xls')
}

/**
 * Read an Excel file
 * @param {string} filePath - Path to Excel file
 * @returns {Object} XLSX workbook object
 */
const readExcelFile = (filePath) => {
  const buffer = fsSync.readFileSync(filePath)
  return XLSX.read(buffer, { type: 'buffer' })
}

/**
 * Get the first worksheet from a workbook
 * @param {Object} workbook - XLSX workbook object
 * @returns {Object} First worksheet
 */
const getFirstWorksheet = (workbook) => {
  const sheetName = workbook.SheetNames[0]
  return workbook.Sheets[sheetName]
}

/**
 * Get cell value from worksheet
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} row - Row number (1-based)
 * @param {number} col - Column number (1-based)
 * @returns {string|number|null} Cell value or null
 */
const getCellValue = (worksheet, row, col) => {
  const cellAddress = XLSX.utils.encode_cell({ r: row - 1, c: col - 1 })
  const cell = worksheet[cellAddress]
  return cell ? cell.v : null
}

/**
 * Check if a row is empty
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} row - Row number (1-based)
 * @param {number} maxCol - Maximum column to check
 * @returns {boolean} True if row is empty
 */
const isRowEmpty = (worksheet, row, maxCol) => {
  for (let col = 1; col <= maxCol; col++) {
    const value = getCellValue(worksheet, row, col)
    if (value !== null && value !== '') {
      return false
    }
  }
  return true
}

/**
 * Find the first empty row in the worksheet
 * @param {Object} worksheet - XLSX worksheet
 * @returns {number} Row number of first empty row
 */
const findFirstEmptyRow = (worksheet) => {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1')
  const maxCol = range.e.c + 1

  for (let row = 1; row <= range.e.r + 1; row++) {
    if (isRowEmpty(worksheet, row, maxCol)) {
      return row
    }
  }
  return range.e.r + 2
}

/**
 * Find all analyte header rows (Analyte, Unit, Analytical Method) - one per report block
 * @param {Object} worksheet - XLSX worksheet
 * @returns {number[]} Row numbers of all analyte header rows (in order)
 */
const findAllAnalyteHeaderRows = (worksheet) => {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1')
  const headerRows = []

  for (let row = 1; row <= range.e.r + 1; row++) {
    const colA = getCellValue(worksheet, row, 1)
    const colB = getCellValue(worksheet, row, 2)
    const colC = getCellValue(worksheet, row, 3)

    if (colA === 'Analyte' && colB === 'Unit' && colC === 'Analytical Method') {
      headerRows.push(row)
    }
  }

  if (headerRows.length === 0) {
    throw new Error('Analyte header row not found')
  }
  return headerRows
}

/**
 * Check if a row is a sample info header row: it has a key in col A (a single merged A:C cell)
 * and no value in col B (values are in col D onward). This distinguishes sample info rows from
 * metadata rows (which have a value in col B) and from the analyte header / analyte rows.
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} row - Row number
 * @returns {boolean} True if the row is a sample info header row
 */
const isSampleHeaderRow = (worksheet, row) => {
  const colA = getCellValue(worksheet, row, 1)
  const colB = getCellValue(worksheet, row, 2)
  return colA !== null && colA !== '' && (colB === null || colB === '')
}

/**
 * Find the first row of a block's sample info header (the contiguous run of sample info
 * rows immediately above the analyte header row). Tolerates unlisted keys (e.g. "Client
 * Sample Comment") by matching the row structure rather than a fixed key list.
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} analyteHeaderRow - The block's analyte header row
 * @returns {number} Row number where the block's sample info header starts
 */
const findSampleHeaderStart = (worksheet, analyteHeaderRow) => {
  let row = analyteHeaderRow - 1
  while (row >= 1 && isSampleHeaderRow(worksheet, row)) {
    row--
  }
  return row + 1
}

/**
 * Key mapping for Excel metadata
 * "Client Name: " -> clientName, "Lab Name: " -> labName, "Lab Report ID: " -> labReportId, "Lab Report Name: " -> labReportName
 */
const EXCEL_METADATA_KEY_MAP = {
  'Client Name: ': 'clientName',
  'Lab Name: ': 'labName',
  'Lab Report ID: ': 'labReportId',
  'Lab Report Name: ': 'labReportName',
}

/**
 * Key mapping for Excel sample info
 * "Client Sample ID" -> clientSampleId, "Lab Sample ID" -> labSampleId, Matrix -> matrix, "Sampling Location Code" -> samplingLocationCode, "Sampling Location Name" -> samplingLocationName, "Lab Sample Comment" -> labSampleComment, "Sample Code" -> sampleCode, "Date Sampled" -> collectionDate, "Time Sampled (24h)" -> collectionTime
 */
const EXCEL_SAMPLE_INFO_KEY_MAP = {
  'Client Sample ID': 'clientSampleId',
  'Lab Sample ID': 'labSampleId',
  Matrix: 'matrix',
  'Sampling Location Code': 'samplingLocationCode',
  'Sampling Location Name': 'samplingLocationName',
  'Lab Sample Comment': 'labSampleComment',
  'Client Sample Comment': 'labSampleComment',
  'Sample Code': 'sampleCode',
  'Date Sampled': 'collectionDate',
  'Time Sampled (24h)': 'collectionTime',
}

/**
 * Map a key using the provided key map
 * @param {string} key - Original key
 * @param {Object} keyMap - Key mapping object
 * @returns {string} Mapped key or original key if not in map
 */
const mapKey = (key, keyMap) => {
  return keyMap[key] || key
}

/**
 * Extract metadata from rows before the first empty row
 * Key mapping: "Client Name: " -> clientName, "Lab Name: " -> labName, "Lab Report ID: " -> labReportId, "Lab Report Name: " -> labReportName
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} firstEmptyRow - First empty row number
 * @returns {Object} Metadata object
 */
const extractExcelMetadataFromRows = (worksheet, firstEmptyRow) => {
  const metadata = {}

  for (let row = 1; row < firstEmptyRow; row++) {
    const key = getCellValue(worksheet, row, 1)
    const value = getCellValue(worksheet, row, 2)

    if (key && value !== null) {
      const mappedKey = mapKey(key, EXCEL_METADATA_KEY_MAP)
      metadata[mappedKey] = value
    }
  }

  return metadata
}

/**
 * Extract sample info from columns starting from D for a single report block
 * (reads the block's sample info rows, from sampleHeaderStart up to the analyte header row)
 * Key mapping: "Client Sample ID" -> clientSampleId, "Lab Sample ID" -> labSampleId, Matrix -> matrix, "Sampling Location Code" -> samplingLocationCode, "Sampling Location Name" -> samplingLocationName, "Lab Sample Comment" -> labSampleComment, "Sample Code" -> sampleCode, "Date Sampled" -> collectionDate, "Time Sampled (24h)" -> collectionTime
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} sampleHeaderStart - First row of the block's sample info header
 * @param {number} analyteHeaderRow - Analyte header row number (exclusive upper bound)
 * @returns {Array} Array of sample info objects with column index
 */
const extractExcelSampleInfoFromCols = (worksheet, sampleHeaderStart, analyteHeaderRow) => {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1')
  const sampleInfos = []

  for (let col = 4; col <= range.e.c + 1; col++) {
    const sampleInfo = {}
    let hasData = false

    for (let row = sampleHeaderStart; row < analyteHeaderRow; row++) {
      const key = getCellValue(worksheet, row, 1)
      const value = getCellValue(worksheet, row, col)

      if (key && value !== null && value !== '') {
        const mappedKey = mapKey(key, EXCEL_SAMPLE_INFO_KEY_MAP)
        sampleInfo[mappedKey] = value
        hasData = true
      }
    }

    if (hasData) {
      sampleInfos.push({ col, sampleInfo })
    }
  }

  return sampleInfos
}

/**
 * Extract analytes from all report blocks in the worksheet
 * Each block has its own sample info header and its own set of samples (in the same columns)
 * @param {Object} worksheet - XLSX worksheet
 * @returns {Array} Array of analyte objects from every block
 */
const extractExcelAnalytesAllBlocks = (worksheet) => {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1')
  const lastRow = range.e.r + 1
  const headerRows = findAllAnalyteHeaderRows(worksheet)
  const analytes = []

  for (let i = 0; i < headerRows.length; i++) {
    const headerRow = headerRows[i]
    const sampleHeaderStart = findSampleHeaderStart(worksheet, headerRow)
    const sampleInfos = extractExcelSampleInfoFromCols(worksheet, sampleHeaderStart, headerRow)

    // Block's analyte rows run until the next block's sample info header (or end of sheet)
    const blockEnd =
      i + 1 < headerRows.length
        ? findSampleHeaderStart(worksheet, headerRows[i + 1]) - 1
        : lastRow

    analytes.push(...extractBlockAnalytes(worksheet, headerRow + 1, blockEnd, sampleInfos))
  }

  return analytes
}

/**
 * Extract analytes from a single report block's rows
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} startRow - First analyte row (after the analyte header)
 * @param {number} endRow - Last row of the block (inclusive)
 * @param {Array} sampleInfos - Array of sample info objects with column index for this block
 * @returns {Array} Array of analyte objects
 */
const extractBlockAnalytes = (worksheet, startRow, endRow, sampleInfos) => {
  const analytes = []
  let currentCategory = ''

  for (let row = startRow; row <= endRow; row++) {
    const rowData = extractExcelRowData(worksheet, row, sampleInfos)

    if (rowData.isEmpty) {
      continue
    }

    if (rowData.isLabResults) {
      continue
    }

    if (rowData.isCategoryRow) {
      currentCategory = rowData.category
      continue
    }

    const rowAnalytes = createAnalytesFromRow(rowData, currentCategory, sampleInfos)
    analytes.push(...rowAnalytes)
  }

  return analytes
}

/**
 * Extract row data from Excel worksheet
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} row - Row number
 * @param {Array} sampleInfos - Array of sample info objects with column index
 * @returns {Object} Row data object
 */
const extractExcelRowData = (worksheet, row, sampleInfos) => {
  const colA = getCellValue(worksheet, row, 1)
  const colB = getCellValue(worksheet, row, 2)

  const isEmpty = colA === null || colA === ''
  const isLabResults = colA === 'Lab Results'

  const hasOnlyFirstCell =
    colA !== null &&
    colA !== '' &&
    (colB === null || colB === '') &&
    !hasResultValues(worksheet, row, sampleInfos)

  const results = {}
  for (const { col, sampleInfo } of sampleInfos) {
    const value = getCellValue(worksheet, row, col)
    results[col] = value
  }

  return {
    isEmpty,
    isLabResults,
    isCategoryRow: hasOnlyFirstCell,
    category: hasOnlyFirstCell ? colA : null,
    analyte: colA,
    unit: colB,
    results,
  }
}

/**
 * Check if row has result values in sample columns
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} row - Row number
 * @param {Array} sampleInfos - Array of sample info objects with column index
 * @returns {boolean} True if has result values
 */
const hasResultValues = (worksheet, row, sampleInfos) => {
  for (const { col } of sampleInfos) {
    const value = getCellValue(worksheet, row, col)
    if (value !== null && value !== '') {
      return true
    }
  }
  return false
}

/**
 * Create analyte objects from row data
 * @param {Object} rowData - Row data object
 * @param {string} currentCategory - Current category
 * @param {Array} sampleInfos - Array of sample info objects with column index
 * @returns {Array} Array of analyte objects
 */
const createAnalytesFromRow = (rowData, currentCategory, sampleInfos) => {
  const analytes = []

  for (const { col, sampleInfo } of sampleInfos) {
    const result = rowData.results[col]

    if (result !== null && result !== '') {
      analytes.push({
        analyte: rowData.analyte,
        unit: rowData.unit,
        result,
        category: currentCategory,
        sampleInfo,
      })
    }
  }

  return analytes
}

/**
 * Parse an ALS COA (Certificate of Analysis) Excel file
 * Reads the "Results Summary" worksheet, extracting metadata and one analyte
 * per (sample column, analyte row) pair.
 * @param {Object} inputs
 * @param {string} inputs.filePath - Path to the ALS COA Excel file (required)
 * @returns {Object} Result with analytes list and metadata
 */
export const parseAlsCoa = async ({ filePath }) => {
  validateFilePathInput(filePath)

  const workbook = readExcelFile(filePath)
  const worksheet = getWorksheetByName(workbook, 'Results Summary')

  const metadata = extractAlsCoaMetadata(worksheet)
  const analytes = extractAlsCoaAnalytes(worksheet)
  const sortedAnalytes = sortAnalytes(analytes)

  return { analytes: sortedAnalytes, metadata }
}

/**
 * Validate file path input
 * @param {string} filePath - File path
 */
const validateFilePathInput = (filePath) => {
  if (!filePath) {
    throw new Error('ALS COA excel file path is required')
  }
}

/**
 * Get a worksheet by name from a workbook
 * @param {Object} workbook - XLSX workbook object
 * @param {string} name - Worksheet name
 * @returns {Object} Worksheet
 */
const getWorksheetByName = (workbook, name) => {
  const worksheet = workbook.Sheets[name]
  if (!worksheet) {
    throw new Error(`Worksheet "${name}" not found`)
  }
  return worksheet
}

/**
 * Extract metadata from the ALS COA worksheet
 * labReportId from A1 "Results Summary {labReportId}", clientName from B4 "..., {clientName}"
 * @param {Object} worksheet - XLSX worksheet
 * @returns {Object} Metadata object with labReportId and clientName
 */
const extractAlsCoaMetadata = (worksheet) => {
  const labReportId = extractAlsLabReportId(getCellValue(worksheet, 1, 1))
  const clientName = extractAlsClientName(getCellValue(worksheet, 4, 2))
  return { labReportId, clientName }
}

/**
 * Extract lab report ID from A1 "Results Summary {labReportId}"
 * @param {*} value - Cell A1 value
 * @returns {string} Lab report ID
 */
const extractAlsLabReportId = (value) => {
  if (typeof value !== 'string') return ''
  return value.replace(/^Results Summary\s*/i, '').trim()
}

/**
 * Extract client name from B4 "..., {clientName}" (text after the last comma)
 * @param {*} value - Cell B4 value
 * @returns {string} Client name
 */
const extractAlsClientName = (value) => {
  if (typeof value !== 'string') return ''
  const idx = value.lastIndexOf(',')
  return idx >= 0 ? value.slice(idx + 1).trim() : value.trim()
}

/**
 * Extract matrix from "Sub-Matrix: {matrix}"
 * @param {*} value - Cell value
 * @returns {*} Matrix value (prefix removed) or original value if not a string
 */
const extractAlsMatrix = (value) => {
  if (typeof value !== 'string') return value
  return value.replace(/^Sub-Matrix:\s*/i, '').trim()
}

/**
 * Extract category from a row where A is in the format "{category} (Matrix: {matrix})"
 * @param {*} value - Cell A value
 * @returns {string|null} Category name or null if not a category row
 */
const extractAlsCategory = (value) => {
  if (typeof value !== 'string') return null
  const match = value.match(/^(.+?)\s*\(Matrix:\s*.+?\)\s*$/i)
  return match ? match[1].trim() : null
}

/**
 * Build the sampleInfo object for a sample column
 * clientSampleId={c}9, collectionDate={c}10, collectionTime={c}11, labSampleId={c}12, matrix from {c}13
 * @param {Object} worksheet - XLSX worksheet
 * @param {number} col - Column number (1-based)
 * @returns {Object} Sample info object
 */
const buildAlsSampleInfo = (worksheet, col) => ({
  clientSampleId: getCellValue(worksheet, 9, col),
  collectionDate: getCellValue(worksheet, 10, col),
  collectionTime: getCellValue(worksheet, 11, col),
  labSampleId: getCellValue(worksheet, 12, col),
  matrix: extractAlsMatrix(getCellValue(worksheet, 13, col)),
})

/**
 * Check if a sample column has identifying data (client or lab sample id)
 * @param {Object} sampleInfo - Sample info object
 * @returns {boolean} True if the column holds a sample
 */
const hasAlsSampleData = (sampleInfo) => {
  const hasClientId = sampleInfo.clientSampleId !== null && sampleInfo.clientSampleId !== ''
  const hasLabId = sampleInfo.labSampleId !== null && sampleInfo.labSampleId !== ''
  return hasClientId || hasLabId
}

/**
 * Marker for the footer section that follows the analyte table
 */
const ALS_FOOTER_MARKER = 'Qualifier Legend'

/**
 * Category name substrings whose analytes should be ignored entirely
 */
const ALS_IGNORED_CATEGORY_MARKERS = ['extraction standards', 'cleanup standards']

/**
 * Check if a category should be ignored (contains a known ignored marker)
 * @param {string} category - Category name
 * @returns {boolean} True if the whole category should be skipped
 */
const isIgnoredAlsCategory = (category) => {
  const lower = category.toLowerCase()
  return ALS_IGNORED_CATEGORY_MARKERS.some((marker) => lower.includes(marker))
}

/**
 * Check if a row is a filtration location row (to be ignored)
 * @param {*} analyteName - Cell A value
 * @returns {boolean} True if the row should be ignored
 */
const isFiltrationLocationRow = (analyteName) => {
  return typeof analyteName === 'string' && /filtration location/i.test(analyteName)
}

/**
 * Extract analytes from the ALS COA worksheet
 * For each sample column (from D), builds sampleInfo and reads analyte rows after row 13
 * @param {Object} worksheet - XLSX worksheet
 * @returns {Array} Array of analyte objects
 */
const extractAlsCoaAnalytes = (worksheet) => {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1')
  const lastRow = range.e.r + 1
  const lastCol = range.e.c + 1
  const analytes = []

  for (let col = 4; col <= lastCol; col++) {
    const sampleInfo = buildAlsSampleInfo(worksheet, col)
    if (!hasAlsSampleData(sampleInfo)) {
      continue
    }

    let currentCategory = ''
    let skipCategory = false
    for (let row = 14; row <= lastRow; row++) {
      const analyteName = getCellValue(worksheet, row, 1)
      if (analyteName === null || analyteName === '') {
        continue
      }

      // Stop at the "Qualifier Legend" footer section (not part of the analyte table)
      if (analyteName === ALS_FOOTER_MARKER) {
        break
      }

      // Ignore filtration location (sample preparation) rows
      if (isFiltrationLocationRow(analyteName)) {
        continue
      }

      const category = extractAlsCategory(analyteName)
      if (category !== null) {
        currentCategory = category
        skipCategory = isIgnoredAlsCategory(category)
        continue
      }

      // Skip analytes under an ignored category (e.g., Extraction/Cleanup Standards)
      if (skipCategory) {
        continue
      }

      analytes.push({
        analyte: analyteName,
        unit: getCellValue(worksheet, row, 3),
        category: currentCategory,
        rl: getCellValue(worksheet, row, 2),
        result: getCellValue(worksheet, row, col),
        sampleInfo,
      })
    }
  }

  return analytes
}

/**
 * Perform QC check by comparing two analyte lists
 * @param {Object} inputs
 * @param {Array} inputs.analyteList1 - First analyte list
 * @param {Array} inputs.analyteList2 - Second analyte list
 * @returns {Object} Comparison result with differences
 */
export const qcCheck = async ({ analyteList1, analyteList2 }) => {
  validateQcCheckInputs(analyteList1, analyteList2)

  const differences = compareAnalyteLists(analyteList1, analyteList2)

  return { differences, hasDifferences: differences.length > 0 }
}

/**
 * Validate QC check inputs
 * @param {Array} analyteList1 - First analyte list
 * @param {Array} analyteList2 - Second analyte list
 */
const validateQcCheckInputs = (analyteList1, analyteList2) => {
  if (!analyteList1) {
    throw new Error('Analyte list 1 is required')
  }
  if (!analyteList2) {
    throw new Error('Analyte list 2 is required')
  }
  if (!Array.isArray(analyteList1)) {
    throw new Error('Analyte list 1 must be an array')
  }
  if (!Array.isArray(analyteList2)) {
    throw new Error('Analyte list 2 must be an array')
  }
}

/**
 * Fields to ignore during comparison
 * Supports both top-level fields and nested field paths (e.g., 'sampleInfo.samplingLocationCode')
 */
const IGNORED_FIELDS = [
  'rl',
  'analyzed',
  'qualifier',
  'sampleInfo.samplingLocationCode',
  'sampleInfo.samplingLocationName',
  'sampleInfo.labSampleComment',
  'sampleInfo.sampleCode',
]

/**
 * Check if a field should be ignored
 * @param {string} fieldPath - Field path (e.g., 'rl', 'sampleInfo.samplingLocationCode')
 * @returns {boolean} True if field should be ignored
 */
const shouldIgnoreField = (fieldPath) => {
  return IGNORED_FIELDS.includes(fieldPath)
}

/**
 * Check if analyte should be ignored (e.g., surrogates)
 * @param {string} analyteName - Analyte name
 * @returns {boolean} True if analyte should be ignored
 */
const shouldIgnoreAnalyte = (analyteName) => {
  if (typeof analyteName !== 'string') return false
  return analyteName.toLowerCase().startsWith('surrogate:')
}

/**
 * Normalize analyte name for comparison
 * Rules:
 * - Case insensitive
 * - "... + ..." = "...+..." (normalize spaces around +)
 * - "... & ..." = "... and ..." (normalize & to and)
 * - "{analyte}, {type}" = "{analyte} ({type})" where type is dissolved/total
 * - "{analyte}, {type} as ..." = "{analyte} ({type})" (remove "as ..." suffix)
 * - "{analyte}, {type} (as ...)" = "{analyte} ({type})" (remove "(as ...)" suffix)
 * - "{analyte} ({type}, as ...)" = "{analyte} ({type})" (remove ", as ..." in parens)
 * - "{analyte} ({type}, by ...)" = "{analyte} ({type})" (remove ", by ..." in parens)
 * - "{type} {analyte}" = "{analyte} ({type})" (reorder type prefix)
 * - "{analyte}, {type}, {text}" = "{type} {analyte}, {text}" (text is kept, so it must match)
 * - "{A}, {P}-{N}-" = "{P}-{N}-{A}" (locant/prefix reorder; N = number list, P = optional prefix)
 * @param {string} analyteName - Analyte name
 * @returns {string} Normalized analyte name (lowercase)
 */
const normalizeAnalyteName = (analyteName) => {
  if (typeof analyteName !== 'string') return String(analyteName).toLowerCase()
  
  let name = analyteName.toLowerCase().trim()
  
  // Normalize spaces around + symbol: "... + ..." = "...+..."
  name = name.replace(/\s*\+\s*/g, '+')
  
  // Normalize & to and: "... & ..." = "... and ..."
  name = name.replace(/\s*&\s*/g, ' and ')
  
  // Normalize conductivity: "conductivity (ec)" = "conductivity"
  if (name === 'conductivity (ec)') {
    return 'conductivity'
  }
  
  // Normalize MTBE: "methyl tert-butyl ether (mtbe)" = "methyl tert-butyl ether"
  if (name === 'methyl tert-butyl ether (mtbe)') {
    return 'methyl tert-butyl ether'
  }

  // Normalize locant/prefix form: "{A}, {P}-{N}-" = "{P}-{N}-{A}"
  // A = analyte name, N = comma-separated number list, P = optional prefix (e.g. "trans")
  // e.g. "Dichloropropylene, trans-1,3-" = "trans-1,3-Dichloropropylene", "Dichloroethane, 1,1-" = "1,1-Dichloroethane"
  const locantMatch = name.match(/^(.+?),\s*([a-z]+-)?(\d+(?:,\d+)*)-$/i)
  if (locantMatch) {
    const analyte = locantMatch[1].trim()
    const prefix = locantMatch[2] || ''
    const numbers = locantMatch[3]
    return `${prefix}${numbers}-${analyte}`
  }

  // Handle "{type} {analyte}" format (type as prefix)
  const prefixMatch = name.match(/^(dissolved|total)\s+(.+)$/i)
  if (prefixMatch) {
    return `${prefixMatch[2].trim()} (${prefixMatch[1].toLowerCase()})`
  }
  
  // Handle "{analyte}, {type} as ..." or "{analyte}, {type} (as ...)" format
  const commaAsMatch = name.match(/^(.+),\s*(dissolved|total)(?:\s+as\s+.+|\s*\(as\s+[^)]+\))?$/i)
  if (commaAsMatch) {
    return `${commaAsMatch[1].trim()} (${commaAsMatch[2].toLowerCase()})`
  }
  
  // Handle "{analyte} ({type})" or "{analyte} ({type}, ...)" format (any suffix after type)
  const parenMatch = name.match(/^(.+)\s*\((dissolved|total)(?:,\s*[^)]+)?\)$/i)
  if (parenMatch) {
    return `${parenMatch[1].trim()} (${parenMatch[2].toLowerCase()})`
  }
  
  // Handle simple "{analyte}, {type}" format
  const simpleCommaMatch = name.match(/^(.+),\s*(dissolved|total)$/i)
  if (simpleCommaMatch) {
    return `${simpleCommaMatch[1].trim()} (${simpleCommaMatch[2].toLowerCase()})`
  }

  // Handle "{analyte}, {type}, {text}" format, same result as "{type} {analyte}, {text}"
  const commaTextMatch = name.match(/^(.+?),\s*(dissolved|total),\s*(.+)$/i)
  if (commaTextMatch) {
    const [, analyte, type, text] = commaTextMatch
    return `${analyte.trim()}, ${text.trim()} (${type.toLowerCase()})`
  }
  
  return name
}

/**
 * Remove all spaces from a string for comparison
 * @param {string} str - String to process
 * @returns {string} String with all spaces removed
 */
const removeSpaces = (str) => {
  if (typeof str !== 'string') return String(str)
  return str.replace(/\s+/g, '')
}

/**
 * Cross-field equivalences for sampleInfo comparison between list 1 and list 2
 * list1Field in list 1 maps to list2Field in list 2, compared after removing spaces
 */
const SAMPLE_INFO_CROSS_FIELD_EQUIVALENCES = [
  { list1Field: 'clientSampleId', list2Field: 'samplingLocationName' },
]

/**
 * Check if two values match after removing spaces (case-insensitive)
 * value2 (samplingLocationName) may be double-pipe "||" separated - a match on any part passes
 * @param {string} value1 - Value from list 1
 * @param {string} value2 - Value from list 2 (may be "||" separated)
 * @returns {boolean} True if value1 matches value2 (or any of its "||"-separated parts)
 */
const matchesAfterRemovingSpaces = (value1, value2) => {
  if (value1 == null || value2 == null) return false
  const normalized1 = removeSpaces(String(value1)).toLowerCase()
  return String(value2)
    .split('||')
    .some((part) => removeSpaces(part).toLowerCase() === normalized1)
}

/**
 * Normalize unit value: "µg/L" = "μg/L" (normalize micro symbol)
 * @param {string} unit - Unit string
 * @returns {string} Normalized unit
 */
const normalizeUnitValue = (unit) => {
  if (typeof unit !== 'string') return String(unit)
  // Normalize different micro symbols (µ U+00B5 and μ U+03BC)
  return unit.replace(/\u00B5/g, '\u03BC')
}

/**
 * Create a unique key for an analyte based on labSampleId, category, and normalized analyte name
 * Uses normalized analyte name to match different formats like "{analyte}, {type}" and "{analyte} ({type})"
 * @param {Object} analyte - Analyte object
 * @returns {string} Unique key
 */
const createAnalyteKey = (analyte) => {
  const labSampleId = analyte.sampleInfo?.labSampleId || ''
  const category = analyte.category || ''
  const analyteName = normalizeAnalyteName(analyte.analyte || '')
  return `${labSampleId}|${category}|${analyteName}`.toLowerCase()
}

/**
 * Build a map of analytes by their unique key
 * Filters out analytes that should be ignored (e.g., surrogates)
 * @param {Array} analytes - Array of analyte objects
 * @returns {Map} Map of key to analyte
 */
const buildAnalyteMap = (analytes) => {
  const map = new Map()
  for (const analyte of analytes) {
    // Skip surrogates and other ignored analytes
    if (shouldIgnoreAnalyte(analyte.analyte)) {
      continue
    }
    const key = createAnalyteKey(analyte)
    map.set(key, analyte)
  }
  return map
}

/**
 * Normalize result value: "< {value}" = "<{value}"
 * @param {string} value - Result value
 * @returns {string} Normalized value
 */
const normalizeResultValue = (value) => {
  if (typeof value !== 'string') return String(value)
  // Remove space after < symbol
  return value.replace(/^<\s+/, '<')
}

/**
 * Month name to number mapping for date parsing
 */
const MONTH_MAP = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
}

/**
 * Parse date from various formats to a normalized string
 * Supports: "yyyy-MM-dd", "dd-MMM-yy" and "dd-MMM-yyyy" (2-digit year: 26 -> 2026)
 * @param {string} dateStr - Date string
 * @returns {string} Normalized date string (yyyy-MM-dd)
 */
const normalizeDateValue = (dateStr) => {
  if (typeof dateStr !== 'string') return String(dateStr)

  // Try yyyy-MM-dd format
  const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (isoMatch) {
    return dateStr
  }

  // Try dd-MMM-yy or dd-MMM-yyyy format (e.g., "15-Jan-26", "22-May-2026")
  const dMyMatch = dateStr.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/)
  if (dMyMatch) {
    const day = dMyMatch[1].padStart(2, '0')
    const monthName = dMyMatch[2].toLowerCase()
    const yearRaw = dMyMatch[3]
    const month = MONTH_MAP[monthName]
    if (month !== undefined) {
      const fullYear = expandYear(yearRaw)
      return `${fullYear}-${String(month + 1).padStart(2, '0')}-${day}`
    }
  }

  return dateStr
}

/**
 * Expand a year to 4 digits: 4-digit years are kept as-is, 2-digit years assume 20xx (< 50) or 19xx
 * @param {string} yearRaw - Year string (2 or 4 digits)
 * @returns {string} 4-digit year
 */
const expandYear = (yearRaw) => {
  if (yearRaw.length === 4) return yearRaw
  return parseInt(yearRaw) < 50 ? `20${yearRaw}` : `19${yearRaw}`
}

/**
 * Normalize time value: ignore timezone like "MDT"
 * @param {string} timeStr - Time string
 * @returns {string} Normalized time string (HH:mm)
 */
const normalizeTimeValue = (timeStr) => {
  if (typeof timeStr !== 'string') return String(timeStr)
  // Remove timezone suffix (e.g., " MDT", " PST")
  return timeStr.replace(/\s+[A-Z]{2,4}$/, '').trim()
}

/**
 * Check if a time value is an empty/placeholder time ("00:00", "0:00", 0)
 * @param {*} value - Time value
 * @returns {boolean} True if it represents no time
 */
const isEmptyTimeValue = (value) => {
  if (value === 0 || value === '0') return true
  if (typeof value !== 'string') return false
  const t = normalizeTimeValue(value)
  return t === '00:00' || t === '0:00'
}

/**
 * Check if a value is blank text (empty or whitespace only)
 * @param {*} value - Value to check
 * @returns {boolean} True if the value is blank text
 */
const isBlankText = (value) => typeof value === 'string' && value.trim() === ''

/**
 * Canonicalize values that should be treated as missing during comparison
 * (blank text in any field, and collectionTime "00:00")
 * @param {*} value - Value to canonicalize
 * @param {string} fieldPath - Field path
 * @returns {*} null if the value should be treated as missing, otherwise the value unchanged
 */
const canonicalizeMissingForComparison = (value, fieldPath) => {
  if (isBlankText(value)) return null
  if (
    (fieldPath === 'sampleInfo.collectionTime' || fieldPath === 'collectionTime') &&
    isEmptyTimeValue(value)
  ) {
    return null
  }
  return value
}

/**
 * Normalize value based on field path
 * @param {*} value - Value to normalize
 * @param {string} fieldPath - Field path
 * @returns {*} Normalized value
 */
const normalizeValueForComparison = (value, fieldPath) => {
  if (value === null || value === undefined) return value
  
  if (fieldPath === 'result') {
    return normalizeResultValue(value)
  }
  if (fieldPath === 'sampleInfo.collectionDate' || fieldPath === 'collectionDate') {
    return normalizeDateValue(value)
  }
  if (fieldPath === 'sampleInfo.collectionTime' || fieldPath === 'collectionTime') {
    return normalizeTimeValue(value)
  }
  if (fieldPath === 'analyte') {
    return normalizeAnalyteName(value)
  }
  if (fieldPath === 'unit') {
    return normalizeUnitValue(value)
  }
  
  return value
}

/**
 * Check if unit comparison should be skipped for a given analyte
 * @param {string} analyteName - Analyte name
 * @returns {boolean} True if unit comparison should be skipped
 */
const shouldSkipUnitComparisonForAnalyte = (analyteName) => {
  if (typeof analyteName !== 'string') return false
  return analyteName.toLowerCase().trim() === 'ph'
}

/**
 * Compare two values, handling nested objects
 * @param {*} value1 - First value
 * @param {*} value2 - Second value
 * @param {string} fieldPath - Current field path
 * @param {Object} context - Optional context with analyte info
 * @returns {Array} Array of differences
 */
const compareValues = (value1, value2, fieldPath, context = {}) => {
  if (shouldIgnoreField(fieldPath)) {
    return []
  }

  // Skip analyte name comparison for cross-list equivalent analytes
  if (fieldPath === 'analyte' && context.isCrossListEquivalent) {
    return []
  }

  // Skip unit comparison for pH analyte
  if (fieldPath === 'unit' && shouldSkipUnitComparisonForAnalyte(context.analyteName)) {
    return []
  }

  const differences = []

  // Treat placeholder values (e.g., collectionTime "00:00") as missing so they equal a blank
  const v1 = canonicalizeMissingForComparison(value1, fieldPath)
  const v2 = canonicalizeMissingForComparison(value2, fieldPath)

  if (v1 === null || v1 === undefined) {
    if (v2 !== null && v2 !== undefined) {
      differences.push({
        type: 'missing_in_list1',
        field: fieldPath,
        value2,
      })
    }
    return differences
  }

  if (v2 === null || v2 === undefined) {
    differences.push({
      type: 'missing_in_list2',
      field: fieldPath,
      value1,
    })
    return differences
  }

  if (typeof v1 === 'object' && typeof v2 === 'object') {
    return compareObjects(v1, v2, fieldPath, context)
  }

  // Normalize values before comparison
  const normalizedValue1 = normalizeValueForComparison(v1, fieldPath)
  const normalizedValue2 = normalizeValueForComparison(v2, fieldPath)

  if (String(normalizedValue1).toLowerCase() !== String(normalizedValue2).toLowerCase()) {
    differences.push({
      type: 'mismatch',
      field: fieldPath,
      value1,
      value2,
    })
  }

  return differences
}

/**
 * Compare two objects recursively
 * Handles sampleInfo cross-field equivalences: clientSampleId (list 1) matches
 * samplingLocationName (list 2) after removing spaces
 * @param {Object} obj1 - First object
 * @param {Object} obj2 - Second object
 * @param {string} parentPath - Parent field path
 * @param {Object} context - Optional context with analyte info
 * @returns {Array} Array of differences
 */
const compareObjects = (obj1, obj2, parentPath = '', context = {}) => {
  const differences = []
  const allKeys = new Set([...Object.keys(obj1 || {}), ...Object.keys(obj2 || {})])

  // Build set of keys handled by cross-field equivalences for sampleInfo
  const crossFieldHandled1 = new Set()
  const crossFieldHandled2 = new Set()

  if (parentPath === 'sampleInfo') {
    const prefix = 'sampleInfo.'
    for (const equiv of SAMPLE_INFO_CROSS_FIELD_EQUIVALENCES) {
      const val1 = obj1?.[equiv.list1Field]
      const val2 = obj2?.[equiv.list2Field]

      if (val1 != null || val2 != null) {
        if (matchesAfterRemovingSpaces(val1, val2)) {
          // Values match after removing spaces - no difference to report
          crossFieldHandled1.add(equiv.list1Field)
          crossFieldHandled2.add(equiv.list2Field)
        } else if (val1 != null && val2 != null) {
          // Both exist but don't match
          differences.push({
            type: 'mismatch',
            field: prefix + equiv.list1Field + ' / ' + prefix + equiv.list2Field,
            value1: val1,
            value2: val2,
          })
          crossFieldHandled1.add(equiv.list1Field)
          crossFieldHandled2.add(equiv.list2Field)
        }
        // If one is null, let normal comparison handle it
      }
    }
  }

  for (const key of allKeys) {
    // Skip keys already handled by cross-field equivalences
    if (crossFieldHandled1.has(key) || crossFieldHandled2.has(key)) {
      continue
    }
    const fieldPath = parentPath ? `${parentPath}.${key}` : key
    const diffs = compareValues(obj1?.[key], obj2?.[key], fieldPath, context)
    differences.push(...diffs)
  }

  return differences
}

/**
 * Compare two analyte objects
 * @param {Object} analyte1 - First analyte
 * @param {Object} analyte2 - Second analyte
 * @param {string} key - Analyte key for identification
 * @param {Object} options - Comparison options
 * @param {boolean} options.isCrossListEquivalent - If true, skip analyte name comparison
 * @returns {Object|null} Difference object or null if no differences
 */
const compareAnalytes = (analyte1, analyte2, key, options = {}) => {
  const analyteName = analyte1?.analyte || analyte2?.analyte
  const context = { analyteName, isCrossListEquivalent: options.isCrossListEquivalent }
  const fieldDifferences = compareObjects(analyte1, analyte2, '', context)

  if (fieldDifferences.length > 0) {
    return {
      key,
      analyte: analyteName,
      labSampleId: analyte1?.sampleInfo?.labSampleId || analyte2?.sampleInfo?.labSampleId,
      category: analyte1?.category || analyte2?.category,
      differences: fieldDifferences,
    }
  }

  return null
}

/**
 * Cross-list equivalence rules
 * These are special cases where an analyte in list 1 should match a different analyte name in list 2
 * Format: { list1Name, list2Name, category } - all in lowercase
 */
const CROSS_LIST_EQUIVALENCES = [
  {
    list1Name: 'Phosphorus, Total (as P)',
    list2Name: 'Phosphorus (total, APHA 4500-P)',
    category: 'General Parameters',
  },
]

/**
 * Find cross-list equivalent key for an analyte
 * @param {Object} analyte - Analyte to find equivalent for
 * @param {Map} targetMap - Map of analytes to search in
 * @param {string} direction - 'forward' (list1 -> list2) or 'reverse' (list2 -> list1)
 * @returns {string|null} The equivalent key in the target map, or null if no equivalence
 */
const findCrossListEquivalentKey = (analyte, targetMap, direction = 'forward') => {
  const analyteName = (analyte.analyte || '').toLowerCase().trim()
  const category = (analyte.category || '').toLowerCase().trim()
  const labSampleId = analyte.sampleInfo?.labSampleId || ''

  // Determine which rule fields to use based on direction
  const sourceField = direction === 'forward' ? 'list1Name' : 'list2Name'
  const targetField = direction === 'forward' ? 'list2Name' : 'list1Name'

  for (const rule of CROSS_LIST_EQUIVALENCES) {
    const sourceNameMatch = analyteName === rule[sourceField].toLowerCase()
    const categoryMatch = category === rule.category.toLowerCase()
    
    if (sourceNameMatch && categoryMatch) {
      // Build the key for the equivalent analyte in the target map
      const equivalentKey =
        `${labSampleId}|${analyte.category}|${normalizeAnalyteName(rule[targetField])}`.toLowerCase()
      if (targetMap.has(equivalentKey)) {
        return equivalentKey
      }
    }
  }
  return null
}

/**
 * Compare two analyte lists and find all differences
 * @param {Array} list1 - First analyte list
 * @param {Array} list2 - Second analyte list
 * @returns {Array} Array of difference objects
 */
const compareAnalyteLists = (list1, list2) => {
  const map1 = buildAnalyteMap(list1)
  const map2 = buildAnalyteMap(list2)
  const allKeys = new Set([...map1.keys(), ...map2.keys()])
  const differences = []
  const processedCrossListPairs = new Set()

  for (const key of allKeys) {
    const analyte1 = map1.get(key)
    const analyte2 = map2.get(key)

    if (!analyte1) {
      // Check if this analyte in list 2 has a cross-list equivalent in list 1
      const equivalentKey = findCrossListEquivalentKey(analyte2, map1, 'reverse')
      if (equivalentKey && !processedCrossListPairs.has(`${equivalentKey}|${key}`)) {
        // This will be handled when we process the equivalent key from list 1
        processedCrossListPairs.add(`${equivalentKey}|${key}`)
        continue
      }
      differences.push({
        key,
        type: 'missing_in_list1',
        analyte: analyte2.analyte,
        labSampleId: analyte2.sampleInfo?.labSampleId,
        category: analyte2.category,
      })
      continue
    }

    if (!analyte2) {
      // Check if this analyte in list 1 has a cross-list equivalent in list 2
      const equivalentKey = findCrossListEquivalentKey(analyte1, map2, 'forward')
      if (equivalentKey) {
        // Found a cross-list equivalent, compare them instead (skip analyte name comparison)
        const equivalentAnalyte2 = map2.get(equivalentKey)
        processedCrossListPairs.add(`${key}|${equivalentKey}`)
        const diff = compareAnalytes(analyte1, equivalentAnalyte2, key, { isCrossListEquivalent: true })
        if (diff) {
          differences.push(diff)
        }
        continue
      }
      differences.push({
        key,
        type: 'missing_in_list2',
        analyte: analyte1.analyte,
        labSampleId: analyte1.sampleInfo?.labSampleId,
        category: analyte1.category,
      })
      continue
    }

    const diff = compareAnalytes(analyte1, analyte2, key)
    if (diff) {
      differences.push(diff)
    }
  }

  return differences
}

/**
 * Generate report by logging into WirelessWater and navigating to the lab report
 * @param {Object} inputs
 * @param {string} inputs.labReportId - Lab report ID (required)
 * @param {string} inputs.labName - Lab name, "CARO" or "ALS" (required)
 * @returns {Object} Result with success status, labReportId, and reportPath
 */
export const generateReport = async ({ labReportId, labName }) => {
  validateLabReportIdInput(labReportId)
  validateLabNameInput(labName)

  const connectionId = await loginToWirelessWater()
  await navigateToLabArchive(connectionId)
  await selectLabAndOpenSummary(connectionId, labName, labReportId)
  const reportPath = await waitForDownloadToComplete(connectionId, labReportId)
  await closeBrowser(connectionId)

  return { success: true, labReportId, reportPath }
}

/**
 * Validate lab name input
 * @param {string} labName - Lab name
 */
const validateLabNameInput = (labName) => {
  if (!labName) {
    throw new Error('Lab name is required')
  }
}

/**
 * Client dropdown options for each lab name
 * CARO has a single client; ALS is tried across multiple locations until one succeeds
 */
const LAB_CLIENT_OPTIONS = {
  CARO: ['CARO Analytical Services'],
  ALS: ['ALS Burnaby', 'ALS Calgary', 'ALS Edmonton'],
}

/**
 * Get the client dropdown options for a lab name
 * @param {string} labName - Lab name ("CARO" or "ALS")
 * @returns {string[]} Client option(s) to try in the dropdown
 */
const getLabClientOptions = (labName) => {
  const options = LAB_CLIENT_OPTIONS[String(labName).toUpperCase()]
  if (!options) {
    throw new Error(`Unknown lab name: ${labName}`)
  }
  return options
}

/**
 * Select the lab client, search for the report, and open its summary view
 * For ALS, each candidate location is tried until the report is found
 * @param {string} connectionId - Browser connection ID
 * @param {string} labName - Lab name ("CARO" or "ALS")
 * @param {string} labReportId - Lab report ID
 */
const selectLabAndOpenSummary = async (connectionId, labName, labReportId) => {
  const clientOptions = getLabClientOptions(labName)

  for (const client of clientOptions) {
    // Selecting a client navigates back to the main page, so return to the lab archive
    // via the main-page button (navigating by URL would reset the lab back to the default)
    await selectClient(connectionId, client)
    await goToLabArchiveViaMainButton(connectionId)
    await searchForLabReport(connectionId, labReportId)

    if (await hasSummaryLink(connectionId)) {
      await openLabReportSummary(connectionId)
      return
    }
  }

  throw new Error(`Lab report '${labReportId}' not found for lab '${labName}'`)
}

/**
 * Go to the lab archive by clicking the main-page button (preserves the selected lab,
 * unlike navigating to the URL directly which resets it to the default lab)
 * @param {string} connectionId - Browser connection ID
 */
const goToLabArchiveViaMainButton = async (connectionId) => {
  await clickElement({
    connectionId,
    selector: 'a.mainbutton_bg[href="/labarchive"]',
    waitForNavigation: true,
  })
  await waitForSearchBox(connectionId)
}

/**
 * Select a client from the Clients dropdown
 * Selecting a client triggers a navigation back to the main page, so wait for it to settle
 * @param {string} connectionId - Browser connection ID
 * @param {string} client - Client name to select
 */
const selectClient = async (connectionId, client) => {
  await selectFromDropdown({
    connectionId,
    selector: '#Clients',
    value: client,
    waitForNavigation: true,
  })
}

/**
 * Wait for the lab archive search box to be ready
 * @param {string} connectionId - Browser connection ID
 */
const waitForSearchBox = async (connectionId) => {
  await waitForElement({
    connectionId,
    selector: '#txtSearch1',
    timeoutSeconds: 15,
  })
}

/**
 * Check if the lab report summary link is present on the page
 * @param {string} connectionId - Browser connection ID
 * @returns {boolean} True if the summary link exists
 */
const hasSummaryLink = async (connectionId) => {
  const { found } = await findElements({
    connectionId,
    selector: SUMMARY_LINK_SELECTOR,
  })
  return found
}

/**
 * Wait for the download to complete and return the downloaded file path
 * @param {string} connectionId - Browser connection ID
 * @param {string} labReportId - Lab report ID to find the downloaded file
 * @returns {string|null} Path to the downloaded report file
 */
const waitForDownloadToComplete = async (connectionId, labReportId) => {
  const result = await waitForDownload({
    connectionId,
    timeoutSeconds: 60,
  })
  
  // Find the downloaded Excel file in the Downloads folder
  const downloadFolder = getDownloadFolder()
  const reportPath = await findExcelFileByLabReportId(downloadFolder, labReportId)
  
  return reportPath
}

/**
 * Close the browser
 * @param {string} connectionId - Browser connection ID
 */
const closeBrowser = async (connectionId) => {
  await closeBrowserWindow({ connectionId })
}

/**
 * Get the host base URL based on the environment (same NODE_ENV convention as the db)
 * dev -> http://localhost, qa -> https://waterqualitydata.net, prod -> https://wirelesswater.com
 * @returns {string} Host base URL (no trailing slash)
 */
const getHost = () => {
  if (process.env.NODE_ENV === 'development') return 'http://localhost'
  if (process.env.NODE_ENV === 'production') return 'https://wirelesswater.com'
  return 'https://waterqualitydata.net'
}

/**
 * Login to WirelessWater website
 * @returns {string} Browser connection ID
 */
const loginToWirelessWater = async () => {
  const { connectionId } = await openBrowserWindow({
    browserType: 'chrome',
    url: `${getHost()}/Account/LogOn?ReturnUrl=%2fmain`,
  })

  await enterText({
    connectionId,
    selector: '#username',
    text: 'WW_LAB',
  })

  await enterText({
    connectionId,
    selector: '#password',
    text: 'WW_LAB_PASSWORD',
  })

  await clickElement({
    connectionId,
    selector: 'button.filter',
  })

  await wait({ seconds: 3 })

  return connectionId
}

/**
 * Navigate to lab archive page
 * @param {string} connectionId - Browser connection ID
 */
const navigateToLabArchive = async (connectionId) => {
  await navigate({
    connectionId,
    url: `${getHost()}/labarchive`,
  })
}

/**
 * Search for a lab report by ID
 * @param {string} connectionId - Browser connection ID
 * @param {string} labReportId - Lab report ID
 */
const searchForLabReport = async (connectionId, labReportId) => {
  await enterText({
    connectionId,
    selector: '#txtSearch1',
    text: labReportId,
  })

  await clickElement({
    connectionId,
    selector: 'a[title="Search"]',
  })

  await wait({ seconds: 3 })
}

/**
 * CSS selector for the lab report summary view link
 */
const SUMMARY_LINK_SELECTOR = 'a[href^="/LabArchive/SummaryView/"]'

/**
 * Open the lab report summary view
 * @param {string} connectionId - Browser connection ID
 */
const openLabReportSummary = async (connectionId) => {
  await clickElement({
    connectionId,
    selector: SUMMARY_LINK_SELECTOR,
  })
}

