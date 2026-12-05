import { contextBridge, ipcRenderer } from 'electron'

export interface BackendStatus {
  running: boolean
  error: string | null
  detail: string
}

const api = {
  /** Port the local FastAPI backend is listening on. */
  getBackendPort: (): Promise<number> => ipcRenderer.invoke('backend:port'),
  /** Whether the backend is running, and why not if it stopped. */
  getBackendStatus: (): Promise<BackendStatus> => ipcRenderer.invoke('backend:status'),
  /** Start the backend again after it stopped. */
  restartBackend: (): Promise<BackendStatus> => ipcRenderer.invoke('backend:restart'),
  /** Called whenever the backend starts or stops; returns an unsubscribe. */
  onBackendStatus: (cb: (s: BackendStatus) => void): (() => void) => {
    const listener = (_e: unknown, s: BackendStatus): void => cb(s)
    ipcRenderer.on('backend:status', listener)
    return () => ipcRenderer.removeListener('backend:status', listener)
  },
  /** Open the native folder picker; returns selected absolute paths. */
  pickFolders: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickFolder'),
  /** Pick a single destination folder for export; null if cancelled. */
  pickExportDir: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickExportDir'),
  /** OS-level dark/light preference at startup. */
  getSystemTheme: (): Promise<'dark' | 'light'> => ipcRenderer.invoke('theme:get')
}

export type MemoraApi = typeof api

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('memora', api)
} else {
  // @ts-ignore - fallback when context isolation is disabled
  window.memora = api
}
