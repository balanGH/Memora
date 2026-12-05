import { app, shell, BrowserWindow, ipcMain, dialog, nativeTheme, session } from 'electron'
import { join } from 'path'
import { spawn, ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { randomBytes } from 'crypto'
import { createServer } from 'net'

let backend: ChildProcess | null = null
let mainWindow: BrowserWindow | null = null
let backendPort = 0
let quitting = false

/** What the window needs to know when the backend isn't running. */
interface BackendStatus {
  running: boolean
  /** short, plain-language reason when it stopped unexpectedly */
  error: string | null
  /** last lines of backend output, for the details panel */
  detail: string
}
let backendStatus: BackendStatus = { running: false, error: null, detail: '' }
const recentOutput: string[] = []

function rememberOutput(chunk: string): void {
  for (const line of chunk.split(/\r?\n/)) {
    if (!line.trim()) continue
    recentOutput.push(line)
    if (recentOutput.length > 40) recentOutput.shift()
  }
}

/** The most telling line of a crash: the exception message, if any. */
function crashReason(): string {
  const lines = [...recentOutput].reverse()
  const exc = lines.find((l) => /^\w*(Error|Exception):\s/.test(l.trim()))
  if (exc) return exc.trim().replace(/^\w*(Error|Exception):\s*/, '')
  return lines.find((l) => /error/i.test(l))?.trim() ?? 'The backend stopped unexpectedly.'
}

function setBackendStatus(next: BackendStatus): void {
  backendStatus = next
  mainWindow?.webContents.send('backend:status', backendStatus)
}

const isDev = !app.isPackaged
const TOKEN_HEADER = 'X-Memora-Token'

// Logging must never take the app down. If whatever reads our stdout goes
// away (terminal closed, launcher exited), writes fail with EPIPE; an
// unhandled 'error' on the stream would crash the main process with a
// "JavaScript error occurred in the main process" dialog.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', () => {})
}
function log(...args: unknown[]): void {
  try {
    console.log(...args)
  } catch {
    // stdout unavailable: drop the line
  }
}
// Per-launch secret shared only with the backend process. Electron adds it to
// the renderer's requests (see installAuthHeader), so it never appears in
// renderer code, URLs or logs, and other local programs or web pages can't use
// the API. MEMORA_API_TOKEN may be preset (scripted runs / debugging).
const API_TOKEN = process.env['MEMORA_API_TOKEN'] || randomBytes(32).toString('hex')

/**
 * Resolve the Python interpreter for the backend. In dev we prefer the venv
 * created by `npm run backend:install`; otherwise fall back to system python.
 */
function resolvePython(): string {
  const venvWin = join(__dirname, '../../backend/.venv/Scripts/python.exe')
  const venvNix = join(__dirname, '../../backend/.venv/bin/python')
  if (existsSync(venvWin)) return venvWin
  if (existsSync(venvNix)) return venvNix
  return process.platform === 'win32' ? 'python' : 'python3'
}

/** A free localhost port, so a stale or foreign process on a fixed port can't
 *  receive the app's traffic. MEMORA_PORT overrides (scripted runs). */
function freePort(): Promise<number> {
  const fixed = Number(process.env['MEMORA_PORT'])
  if (fixed > 0) return Promise.resolve(fixed)
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

function startBackend(port: number): void {
  const python = resolvePython()
  const script = join(__dirname, '../../backend/run.py')
  if (!existsSync(script)) {
    log('[memora] backend script not found at', script)
    return
  }
  backend = spawn(python, [script], {
    env: {
      ...process.env,
      MEMORA_HOST: '127.0.0.1',
      MEMORA_PORT: String(port),
      MEMORA_API_TOKEN: API_TOKEN,
      // backend exits by itself if this app dies (it waits on our process).
      // Not via a stdin pipe: a pipe read blocked DLL loading in the backend.
      MEMORA_PARENT_PID: String(process.pid),
      PYTHONUNBUFFERED: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  })
  recentOutput.length = 0
  setBackendStatus({ running: true, error: null, detail: '' })
  backend.stdout?.on('data', (d) => {
    rememberOutput(d.toString())
    log('[backend]', d.toString().trim())
  })
  backend.stderr?.on('data', (d) => {
    rememberOutput(d.toString())
    log('[backend]', d.toString().trim())
  })
  backend.on('exit', (code) => {
    log('[memora] backend exited', code)
    backend = null
    // Tell the window, so it explains the problem instead of sitting empty
    // with failed requests (e.g. a library upgraded by a newer Memora).
    if (!quitting) {
      setBackendStatus({
        running: false,
        error: code === 0 ? 'The backend stopped.' : crashReason(),
        detail: recentOutput.slice(-25).join('\n')
      })
    }
  })
}

/** Ask the backend to finish the current item, close the database and exit;
 *  kill it only if it hasn't exited after `timeoutMs`. */
async function stopBackend(timeoutMs = 4000): Promise<void> {
  const proc = backend
  if (!proc) return
  const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()))
  try {
    await fetch(`http://127.0.0.1:${backendPort}/api/admin/shutdown`, {
      method: 'POST',
      headers: { [TOKEN_HEADER]: API_TOKEN },
      signal: AbortSignal.timeout(1500)
    })
  } catch {
    // backend not responding: fall through to the timeout / kill
  }
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((r) => setTimeout(() => r(true), timeoutMs))
  ])
  if (timedOut && !proc.killed) proc.kill()
  backend = null
}

/** Add the API token to every request the app makes to its own backend
 *  (fetch, <img>, <video>), and nothing else. */
function installAuthHeader(port: number): void {
  const filter = { urls: [`http://127.0.0.1:${port}/*`] }
  session.defaultSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    details.requestHeaders[TOKEN_HEADER] = API_TOKEN
    callback({ requestHeaders: details.requestHeaders })
  })
}

function isAppUrl(url: string): boolean {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl && url.startsWith(devUrl)) return true
  return url.startsWith('file://')
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 940,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1115' : '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The preload only uses contextBridge + ipcRenderer, which work sandboxed.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())

  // Only web links leave the app (map attribution etc.); never file:, custom
  // protocols or anything else a crafted link could point at.
  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const { protocol } = new URL(details.url)
      if (protocol === 'https:' || protocol === 'http:') shell.openExternal(details.url)
    } catch {
      // malformed URL: ignore
    }
    return { action: 'deny' }
  })
  // The window itself never navigates away from the app.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (isDev && devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// ---- IPC ------------------------------------------------------------------

ipcMain.handle('backend:port', () => backendPort)
ipcMain.handle('backend:status', () => backendStatus)
ipcMain.handle('backend:restart', () => {
  if (!backend) startBackend(backendPort)
  return backendStatus
})

ipcMain.handle('dialog:pickFolder', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ['openDirectory', 'multiSelections']
  })
  return result.canceled ? [] : result.filePaths
})

ipcMain.handle('dialog:pickExportDir', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: 'Choose export destination',
    properties: ['openDirectory', 'createDirectory']
  })
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
})

ipcMain.handle('theme:get', () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'))

// ---- App lifecycle --------------------------------------------------------

app.whenReady().then(async () => {
  backendPort = await freePort()
  installAuthHeader(backendPort)
  startBackend(backendPort)
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Graceful shutdown: let the backend stop its workers and close the database
// before the app exits, instead of killing it mid-write.
app.on('before-quit', (event) => {
  if (quitting || !backend) return
  event.preventDefault()
  quitting = true
  stopBackend().finally(() => app.quit())
})
