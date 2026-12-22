import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopSettings, SidecarStatus } from './sidecar'

export interface KaroDesktopBridge {
  getStatus: () => Promise<SidecarStatus | null>
  getSettings: () => Promise<DesktopSettings>
  saveSettings: (
    partial: Partial<DesktopSettings>,
    restartBackend?: boolean
  ) => Promise<{ settings: DesktopSettings; status: SidecarStatus | null }>
  restartBackend: () => Promise<SidecarStatus | null>
  openDataDir: () => Promise<string>
  saveJsonFile: (filename: string, content: string) => Promise<string>
}

const bridge: KaroDesktopBridge = {
  getStatus: () => ipcRenderer.invoke('karo:get-status'),
  getSettings: () => ipcRenderer.invoke('karo:get-settings'),
  saveSettings: (partial, restartBackend = true) =>
    ipcRenderer.invoke('karo:save-settings', partial, restartBackend),
  restartBackend: () => ipcRenderer.invoke('karo:restart-backend'),
  openDataDir: () => ipcRenderer.invoke('karo:open-data-dir'),
  saveJsonFile: (filename, content) => ipcRenderer.invoke('karo:save-json-file', filename, content),
}

contextBridge.exposeInMainWorld('karoDesktop', bridge)
