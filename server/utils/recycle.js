import { execFile } from 'child_process'
import { access } from 'fs/promises'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

const BATCH_SIZE = 50

// ALLOWUNDO (use the Recycle Bin) + NOCONFIRMATION + SILENT + NOERRORUI: never opens a dialog,
// which would block the server
const RECYCLE_SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Recycler {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct FileOp {
    public IntPtr hwnd; public uint wFunc; public string pFrom; public string pTo;
    public ushort fFlags; public bool aborted; public IntPtr mappings; public string title;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHFileOperation(ref FileOp op);
  public static void Send(string path) {
    var op = new FileOp { wFunc = 3, pFrom = path + "\\0\\0", fFlags = 0x0454 };
    SHFileOperation(ref op);
  }
}
'@
foreach ($path in ($env:RECYCLE_PATHS | ConvertFrom-Json)) { [Recycler]::Send($path) }
`

/**
 * Move files to the Windows Recycle Bin
 * @param {string[]} paths - Absolute file paths (required)
 * @returns {Promise<Object>} { deleted, failed } lists of paths
 */
export const recycleFiles = async (paths) => {
  if (!Array.isArray(paths) || paths.length === 0) throw new Error('File paths are required')

  for (let i = 0; i < paths.length; i += BATCH_SIZE) {
    await recycleBatch(paths.slice(i, i + BATCH_SIZE))
  }
  return splitByExistence(paths)
}

const recycleBatch = (paths) =>
  execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', RECYCLE_SCRIPT], {
    env: { ...process.env, RECYCLE_PATHS: JSON.stringify(paths) },
  })

const splitByExistence = async (paths) => {
  const exists = await Promise.all(paths.map(fileExists))
  return {
    deleted: paths.filter((_, i) => !exists[i]),
    failed: paths.filter((_, i) => exists[i]),
  }
}

export const fileExists = async (filePath) => {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}
