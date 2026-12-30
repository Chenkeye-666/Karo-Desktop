import { contextBridge, ipcRenderer } from 'electron'
import type { AiKeyTestInput, AiKeyTestResult } from './aiKeyTester'
import type { BackupListInfo, BackupRecord } from './backupManager'
import type { DndStatus } from './dndManager'
import type { CompanionMediaMap, CompanionSlot, CustomAudioTrack, CustomWallpaper } from './media'
import type { DesktopSettings, SidecarStatus } from './sidecar'
import type { StorageLocationInfo } from './storageManager'
import type { UpdaterState } from './updater'

export interface SyncedTimerState {
  active: boolean
  status: 'idle' | 'ongoing' | 'paused'
  mode: 'pomodoro' | 'focus' | 'countdown'
  subject: string
  displayTime: string
  subtitle: string
  progress: number
}

export interface TimerCommandPayload {
  action: 'toggle' | 'complete' | 'abort' | 'focusMain'
}

export interface KaroDesktopBridge {
  getStatus: () => Promise<SidecarStatus | null>
  getSettings: () => Promise<DesktopSettings>
  saveSettings: (
    partial: Partial<DesktopSettings>,
    restartBackend?: boolean
  ) => Promise<{ settings: DesktopSettings; status: SidecarStatus | null }>
  testAiConfig: (input: AiKeyTestInput) => Promise<AiKeyTestResult>
  restartBackend: () => Promise<SidecarStatus | null>
  openDataDir: () => Promise<string>
  getStorageInfo: () => Promise<StorageLocationInfo>
  migrateDataDir: () => Promise<{
    canceled?: boolean
    migrated?: boolean
    mode?: 'migrate' | 'overwrite' | 'use-existing'
    targetDir?: string
    error?: string
  }>
  consumeLocalStorageImport: () => Promise<Array<[string, string]> | null>
  saveJsonFile: (filename: string, content: string) => Promise<string>
  savePngFile: (filename: string, dataUrl: string) => Promise<{ canceled?: boolean; path?: string }>

  // One-click ZIP Backup & Restore (with weekly auto-backup)
  listBackups: () => Promise<BackupListInfo>
  openBackupsDir: () => Promise<string>
  createBackup: (choosePath?: boolean) => Promise<{
    canceled?: boolean
    record?: BackupRecord
    list?: BackupListInfo
    error?: string
  }>
  restoreBackup: (zipPath?: string) => Promise<{
    canceled?: boolean
    restored?: boolean
    restoredFiles?: number
    preRestoreFilename?: string
    error?: string
  }>

  // Auto-Updater (GitHub Releases)
  getUpdaterState: () => Promise<UpdaterState | null>
  checkForUpdates: () => Promise<UpdaterState | null>
  downloadUpdate: () => Promise<UpdaterState | null>
  installUpdate: () => Promise<boolean>
  onUpdaterStateChanged: (cb: (state: UpdaterState) => void) => () => void

  // Immersive Full-Screen Study Room
  setImmersive: (enable: boolean) => Promise<boolean>
  isImmersive: () => Promise<boolean>
  onImmersiveChanged: (cb: (immersive: boolean) => void) => () => void

  // Floating Mini Timer & Tray Sync
  toggleFloatingTimer: (show?: boolean) => Promise<boolean>
  isFloatingTimerOpen: () => Promise<boolean>
  syncTimerState: (state: SyncedTimerState) => void
  onTimerStateSync: (cb: (state: SyncedTimerState) => void) => () => void
  sendTimerCommand: (cmd: TimerCommandPayload) => void
  onTimerCommand: (cb: (cmd: TimerCommandPayload) => void) => () => void
  focusMainWindow: () => Promise<void>
  windowControl: (action: 'minimize' | 'toggleMaximize' | 'close' | 'isMaximized') => Promise<boolean>
  onWindowMaximizedChanged: (cb: (maximized: boolean) => void) => () => void

  // Global Screen Snip OCR
  startScreenSnip: (hideMainFirst?: boolean) => Promise<boolean>
  getSnipScreenshot: () => Promise<{ dataUrl: string } | null>
  confirmSnipRect: (rect: { x: number; y: number; width: number; height: number }) => Promise<boolean>
  cancelSnip: () => Promise<boolean>
  onSnipCaptured: (cb: (payload: { dataUrl: string }) => void) => () => void

  // Windows Per-Process DND
  getDndStatus: () => Promise<DndStatus>
  setDndEnabled: (enabled: boolean) => Promise<DndStatus>
  onDndChanged: (cb: (status: DndStatus) => void) => () => void

  // Custom Wallpapers & Local Study Music
  listWallpapers: () => Promise<CustomWallpaper[]>
  importWallpaper: () => Promise<{ canceled?: boolean; error?: string; wallpaper?: CustomWallpaper }>
  importWallpaperEngine: () => Promise<{ canceled?: boolean; error?: string; wallpaper?: CustomWallpaper }>
  removeWallpaper: (filename: string) => Promise<boolean>
  listSounds: () => Promise<CustomAudioTrack[]>
  importSounds: () => Promise<{ canceled?: boolean; error?: string; sounds?: CustomAudioTrack[] }>
  removeSound: (filename: string) => Promise<boolean>
  importCompanionAvatar: () => Promise<{
    canceled?: boolean
    error?: string
    avatar?: { filename: string; url: string }
  }>
  listCompanionMedia: () => Promise<CompanionMediaMap>
  importCompanionSlotMedia: (
    avatarId: string,
    slot: CompanionSlot
  ) => Promise<{ canceled?: boolean; error?: string; media?: CompanionMediaMap }>
  removeCompanionSlotMedia: (avatarId: string, slot: CompanionSlot) => Promise<CompanionMediaMap>
  removeAllCompanionMedia: (avatarId: string) => Promise<CompanionMediaMap>
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const bridge: KaroDesktopBridge = {
  getStatus: () => ipcRenderer.invoke('karo:get-status'),
  getSettings: () => ipcRenderer.invoke('karo:get-settings'),
  saveSettings: (partial, restartBackend = true) =>
    ipcRenderer.invoke('karo:save-settings', partial, restartBackend),
  testAiConfig: (input) => ipcRenderer.invoke('karo:test-ai-config', input),
  restartBackend: () => ipcRenderer.invoke('karo:restart-backend'),
  openDataDir: () => ipcRenderer.invoke('karo:open-data-dir'),
  getStorageInfo: () => ipcRenderer.invoke('karo:get-storage-info'),
  migrateDataDir: () => ipcRenderer.invoke('karo:migrate-data-dir'),
  consumeLocalStorageImport: () => ipcRenderer.invoke('karo:consume-local-storage-import'),
  saveJsonFile: (filename, content) => ipcRenderer.invoke('karo:save-json-file', filename, content),
  savePngFile: (filename, dataUrl) => ipcRenderer.invoke('karo:save-png-file', filename, dataUrl),

  listBackups: () => ipcRenderer.invoke('karo:backup-list'),
  openBackupsDir: () => ipcRenderer.invoke('karo:backup-open-dir'),
  createBackup: (choosePath = false) => ipcRenderer.invoke('karo:backup-create', choosePath),
  restoreBackup: (zipPath) => ipcRenderer.invoke('karo:backup-restore', zipPath),

  getUpdaterState: () => ipcRenderer.invoke('karo:updater-get-state'),
  checkForUpdates: () => ipcRenderer.invoke('karo:updater-check'),
  downloadUpdate: () => ipcRenderer.invoke('karo:updater-download'),
  installUpdate: () => ipcRenderer.invoke('karo:updater-install'),
  onUpdaterStateChanged: (cb) => subscribe('karo:updater-state-changed', cb),

  setImmersive: (enable) => ipcRenderer.invoke('karo:immersive-set', enable),
  isImmersive: () => ipcRenderer.invoke('karo:immersive-get'),
  onImmersiveChanged: (cb) => subscribe('karo:immersive-changed', cb),

  toggleFloatingTimer: (show) => ipcRenderer.invoke('karo:floating-toggle', show),
  isFloatingTimerOpen: () => ipcRenderer.invoke('karo:floating-status'),
  syncTimerState: (state) => ipcRenderer.send('karo:timer-state-sync', state),
  onTimerStateSync: (cb) => subscribe('karo:timer-state-sync', cb),
  sendTimerCommand: (cmd) => ipcRenderer.send('karo:timer-command', cmd),
  onTimerCommand: (cb) => subscribe('karo:timer-command', cb),
  focusMainWindow: () => ipcRenderer.invoke('karo:focus-main'),
  windowControl: (action) => ipcRenderer.invoke('karo:window-control', action),
  onWindowMaximizedChanged: (cb) => subscribe('karo:window-maximized-changed', cb),

  startScreenSnip: (hideMainFirst = true) => ipcRenderer.invoke('karo:snip-start', hideMainFirst),
  getSnipScreenshot: () => ipcRenderer.invoke('karo:snip-get-screenshot'),
  confirmSnipRect: (rect) => ipcRenderer.invoke('karo:snip-confirm', rect),
  cancelSnip: () => ipcRenderer.invoke('karo:snip-cancel'),
  onSnipCaptured: (cb) => subscribe('karo:snip-captured', cb),

  getDndStatus: () => ipcRenderer.invoke('karo:dnd-get-status'),
  setDndEnabled: (enabled) => ipcRenderer.invoke('karo:dnd-set-enabled', enabled),
  onDndChanged: (cb) => subscribe('karo:dnd-changed', cb),

  listWallpapers: () => ipcRenderer.invoke('karo:media-list-wallpapers'),
  importWallpaper: () => ipcRenderer.invoke('karo:media-import-wallpaper'),
  importWallpaperEngine: () => ipcRenderer.invoke('karo:media-import-wallpaper-engine'),
  removeWallpaper: (filename) => ipcRenderer.invoke('karo:media-remove-wallpaper', filename),
  listSounds: () => ipcRenderer.invoke('karo:media-list-sounds'),
  importSounds: () => ipcRenderer.invoke('karo:media-import-sounds'),
  removeSound: (filename) => ipcRenderer.invoke('karo:media-remove-sound', filename),
  importCompanionAvatar: () => ipcRenderer.invoke('karo:media-import-avatar'),
  listCompanionMedia: () => ipcRenderer.invoke('karo:media-list-companions'),
  importCompanionSlotMedia: (avatarId, slot) =>
    ipcRenderer.invoke('karo:media-import-companion-slot', avatarId, slot),
  removeCompanionSlotMedia: (avatarId, slot) =>
    ipcRenderer.invoke('karo:media-remove-companion-slot', avatarId, slot),
  removeAllCompanionMedia: (avatarId) =>
    ipcRenderer.invoke('karo:media-remove-companion-all', avatarId),
}

contextBridge.exposeInMainWorld('karoDesktop', bridge)
