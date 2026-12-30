import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  safeStorage,
  screen,
  shell,
  Tray,
} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { type AiKeyTestInput, testAiConfiguration } from './aiKeyTester'
import {
  createBackupArchive,
  getBackupsDir,
  listBackups,
  restoreBackupArchive,
  runWeeklyAutoBackupIfDue,
  validateBackupZip,
} from './backupManager'
import { DndManager } from './dndManager'
import { registerMediaIpc, registerMediaProtocol } from './media'
import type { SyncedTimerState, TimerCommandPayload } from './preload'
import { DEFAULT_SETTINGS, DEFAULT_SUBJECTS, DesktopSettings, DesktopTheme, FlaskSidecar } from './sidecar'
import {
  consumeLocalStorageImport,
  copyBusinessDataToTarget,
  getStorageLocationInfo,
  resolveStartupUserDataDir,
  validateMigrationTarget,
  writeStoragePointer,
} from './storageManager'
import { DesktopUpdater } from './updater'

const THEME_WINDOW_BG: Record<Exclude<DesktopTheme, 'dark'>, string> = {
  light: '#f5f1e8',
  cuphead: '#f3e7ce',
  espresso: '#15110f',
  twilight: '#100f1b',
  rose: '#0c0910',
  obsidian: '#101013',
}

function normalizeTheme(raw: unknown): Exclude<DesktopTheme, 'dark'> {
  if (raw === 'matcha') return 'rose'
  if (
    raw === 'light' ||
    raw === 'cuphead' ||
    raw === 'espresso' ||
    raw === 'twilight' ||
    raw === 'rose' ||
    raw === 'obsidian'
  ) {
    return raw
  }
  return 'espresso'
}

// 允许沉浸壁纸视频与自然环境白噪音无需额外手势即可平滑淡入
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'karo-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

const PROJECT_ROOT = path.resolve(__dirname, '..')
// 打包态下静态图标/内置音视频与独立后端随 extraResources 落在 process.resourcesPath；开发态直接读仓库根目录
const RESOURCES_ROOT = app.isPackaged ? process.resourcesPath : PROJECT_ROOT
// 启动早期（requestSingleInstanceLock / whenReady 之前）解析自定义数据存储目录，使数据库、素材与缓存全部落入用户指定盘符
const DEFAULT_USER_DATA_DIR = app.getPath('userData')
const RESOLVED_USER_DATA_DIR = resolveStartupUserDataDir(DEFAULT_USER_DATA_DIR)
if (RESOLVED_USER_DATA_DIR !== DEFAULT_USER_DATA_DIR) {
  app.setPath('userData', RESOLVED_USER_DATA_DIR)
}

let mainWindow: BrowserWindow | null = null
let floatingWindow: BrowserWindow | null = null
let snipWindow: BrowserWindow | null = null
let snipSourceImage: Electron.NativeImage | null = null
let snipDisplayBounds: Electron.Rectangle | null = null
let snipScaleFactor = 1
let snipHidMain = false
let tray: Tray | null = null
let sidecar: FlaskSidecar | null = null
let dndManager: DndManager | null = null
let updater: DesktopUpdater | null = null

let isQuitting = false
let isImmersive = false
let preImmersiveState: { wasMaximized: boolean; bounds: Electron.Rectangle } | null = null
let lastTimerState: SyncedTimerState = {
  active: false,
  status: 'idle',
  mode: 'pomodoro',
  subject: '未分类',
  displayTime: '25:00',
  subtitle: '就绪',
  progress: 0,
}

function normalizeSubjects(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_SUBJECTS]
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const cleaned = item.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20).trim()
    if (!cleaned || cleaned === '未分类' || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= 30) break
  }
  return out
}

interface PersistedSettings extends Omit<DesktopSettings, 'llmApiKey' | 'visionApiKey'> {
  llmApiKey?: string
  visionApiKey?: string
  llmApiKeyEnc?: string
  visionApiKeyEnc?: string
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'desktop-settings.json')
}

function encryptSecret(plain: string): { enc?: string; raw?: string } {
  const trimmed = plain.trim()
  if (!trimmed) return {}
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return { enc: safeStorage.encryptString(trimmed).toString('base64') }
    }
  } catch {
    // fallback
  }
  return { raw: trimmed }
}

function decryptSecret(enc?: string, legacyRaw?: string): string {
  if (enc) {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(enc, 'base64'))
      }
    } catch {
      return ''
    }
  }
  return (legacyRaw || '').trim()
}

function loadSettings(): DesktopSettings {
  const filePath = getSettingsPath()
  try {
    if (!fs.existsSync(filePath)) return { ...DEFAULT_SETTINGS }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedSettings>
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      llmApiKey: decryptSecret(parsed?.llmApiKeyEnc, parsed?.llmApiKey),
      visionApiKey: decryptSecret(parsed?.visionApiKeyEnc, parsed?.visionApiKey),
      aiDailyQuota: Number(parsed?.aiDailyQuota) || DEFAULT_SETTINGS.aiDailyQuota,
      ocrDailyQuota: Number(parsed?.ocrDailyQuota) || DEFAULT_SETTINGS.ocrDailyQuota,
      theme: normalizeTheme(parsed?.theme),
      closeToTray: Boolean(parsed?.closeToTray),
      focusSceneId: typeof parsed?.focusSceneId === 'string' && parsed.focusSceneId ? parsed.focusSceneId : DEFAULT_SETTINGS.focusSceneId,
      focusAutoImmersive: Boolean(parsed?.focusAutoImmersive),
      focusAutoDnd: Boolean(parsed?.focusAutoDnd),
      focusAmbientId: typeof parsed?.focusAmbientId === 'string' ? parsed.focusAmbientId : DEFAULT_SETTINGS.focusAmbientId,
      focusAmbientVolume:
        typeof parsed?.focusAmbientVolume === 'number'
          ? Math.max(0, Math.min(1, parsed.focusAmbientVolume))
          : DEFAULT_SETTINGS.focusAmbientVolume,
      focusMusicVolume:
        typeof parsed?.focusMusicVolume === 'number'
          ? Math.max(0, Math.min(1, parsed.focusMusicVolume))
          : DEFAULT_SETTINGS.focusMusicVolume,
      subjects: normalizeSubjects(parsed?.subjects),
    }
  } catch {
    return { ...DEFAULT_SETTINGS, subjects: [...DEFAULT_SUBJECTS] }
  }
}

function saveSettings(partial: Partial<DesktopSettings>): DesktopSettings {
  const merged: DesktopSettings = {
    ...loadSettings(),
    ...partial,
  }
  merged.subjects = normalizeSubjects(merged.subjects)
  const llmSecret = encryptSecret(merged.llmApiKey)
  const visionSecret = encryptSecret(merged.visionApiKey)

  const persisted: PersistedSettings = {
    llmBaseUrl: merged.llmBaseUrl,
    llmModel: merged.llmModel,
    visionBaseUrl: merged.visionBaseUrl,
    visionModel: merged.visionModel,
    aiDailyQuota: merged.aiDailyQuota,
    ocrDailyQuota: merged.ocrDailyQuota,
    autoLoginPhone: merged.autoLoginPhone,
    theme: merged.theme,
    closeToTray: merged.closeToTray,
    focusSceneId: merged.focusSceneId,
    focusAutoImmersive: merged.focusAutoImmersive,
    focusAutoDnd: merged.focusAutoDnd,
    focusAmbientId: merged.focusAmbientId,
    focusAmbientVolume: merged.focusAmbientVolume,
    focusMusicVolume: merged.focusMusicVolume,
    subjects: merged.subjects,
    ...(llmSecret.enc ? { llmApiKeyEnc: llmSecret.enc } : llmSecret.raw ? { llmApiKey: llmSecret.raw } : {}),
    ...(visionSecret.enc
      ? { visionApiKeyEnc: visionSecret.enc }
      : visionSecret.raw
        ? { visionApiKey: visionSecret.raw }
        : {}),
  }

  const filePath = getSettingsPath()
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(persisted, null, 2), { encoding: 'utf8', mode: 0o600 })
  return merged
}

async function loadAppRoute(win: BrowserWindow, hash = ''): Promise<void> {
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    await win.loadURL(hash ? `${devUrl}/#${hash}` : devUrl)
    return
  }
  const indexHtml = path.join(PROJECT_ROOT, 'dist', 'index.html')
  await win.loadFile(indexHtml, hash ? { hash } : undefined)
}

function getAppIconPath(): string {
  const icoPath = path.join(RESOURCES_ROOT, 'resources', 'icons', 'xingye-icon.ico')
  const pngPath = path.join(RESOURCES_ROOT, 'resources', 'icons', 'xingye-icon.png')
  if (process.platform === 'win32' && fs.existsSync(icoPath)) return icoPath
  return pngPath
}

function buildTrayIcon(): Electron.NativeImage {
  const trayPng = path.join(RESOURCES_ROOT, 'resources', 'icons', 'xingye-tray.png')
  if (fs.existsSync(trayPng)) {
    return nativeImage.createFromPath(trayPng).resize({ width: 16, height: 16, quality: 'best' })
  }
  const fallbackPng = path.join(RESOURCES_ROOT, 'resources', 'icons', 'xingye-icon.png')
  if (fs.existsSync(fallbackPng)) {
    return nativeImage.createFromPath(fallbackPng).resize({ width: 16, height: 16, quality: 'best' })
  }
  return nativeImage.createEmpty()
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function setImmersiveMode(enable: boolean): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false
  if (enable === isImmersive) return isImmersive

  if (enable) {
    preImmersiveState = {
      wasMaximized: mainWindow.isMaximized(),
      bounds: mainWindow.getNormalBounds(),
    }
    isImmersive = true
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.setFullScreen(true)
    mainWindow.focus()
  } else {
    isImmersive = false
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false)
    }
    if (preImmersiveState) {
      if (preImmersiveState.wasMaximized) {
        mainWindow.maximize()
      } else {
        mainWindow.setBounds(preImmersiveState.bounds)
      }
      preImmersiveState = null
    }
  }

  mainWindow.webContents.send('karo:immersive-changed', isImmersive)
  refreshTrayMenu()
  return isImmersive
}

function createFloatingWindow(): BrowserWindow {
  const display = screen.getPrimaryDisplay()
  const { width, height } = display.workAreaSize
  const winW = 296
  const winH = 114

  const win = new BrowserWindow({
    width: winW,
    height: winH,
    x: width - winW - 26,
    y: height - winH - 26,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    transparent: false,
    backgroundColor: '#131722',
    title: '星页 · 专注悬浮窗',
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  win.setAlwaysOnTop(true, 'floating')
  void loadAppRoute(win, '/floating-timer')
  win.webContents.once('did-finish-load', () => {
    win.webContents.send('karo:timer-state-sync', lastTimerState)
  })
  win.on('closed', () => {
    floatingWindow = null
    refreshTrayMenu()
  })
  return win
}

function toggleFloatingTimer(show?: boolean): boolean {
  const visible = Boolean(floatingWindow && !floatingWindow.isDestroyed() && floatingWindow.isVisible())
  const target = show === undefined ? !visible : show
  if (target) {
    if (!floatingWindow || floatingWindow.isDestroyed()) {
      floatingWindow = createFloatingWindow()
    } else {
      floatingWindow.show()
      floatingWindow.setAlwaysOnTop(true, 'floating')
      floatingWindow.webContents.send('karo:timer-state-sync', lastTimerState)
    }
  } else if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.hide()
  }
  refreshTrayMenu()
  return target
}

function refreshTrayMenu(): void {
  if (!tray) return
  const tip =
    lastTimerState.status === 'ongoing'
      ? `星页 · ${lastTimerState.subject} ${lastTimerState.displayTime}`
      : lastTimerState.status === 'paused'
        ? `星页 · 已暂停 ${lastTimerState.displayTime}`
        : '星页'
  tray.setToolTip(tip)

  const floatOpen = Boolean(floatingWindow && !floatingWindow.isDestroyed() && floatingWindow.isVisible())
  const dndOn = Boolean(dndManager?.getStatus().enabled)

  const menu = Menu.buildFromTemplate([
    { label: '打开星页', click: () => focusMainWindow() },
    { label: '截屏识题 (Ctrl+Shift+Q)', click: () => void startScreenSnip(false) },
    { type: 'separator' },
    {
      label: lastTimerState.status === 'ongoing' ? `暂停专注 (${lastTimerState.displayTime})` : '开始 / 继续专注',
      click: () => {
        mainWindow?.webContents.send('karo:timer-command', { action: 'toggle' } satisfies TimerCommandPayload)
      },
    },
    {
      label: isImmersive ? '退出全屏沉浸自习室' : '进入全屏沉浸自习室',
      click: () => setImmersiveMode(!isImmersive),
    },
    {
      label: floatOpen ? '隐藏置顶悬浮小窗' : '打开置顶悬浮小窗',
      click: () => toggleFloatingTimer(),
    },
    {
      label: dndOn ? '关闭专注勿扰' : '开启专注勿扰',
      enabled: process.platform === 'win32',
      click: () => {
        void dndManager?.setEnabled(!dndOn)
      },
    },
    { type: 'separator' },
    {
      label: '完全退出星页',
      click: () => {
        isQuitting = true
        app.quit()
      },
    },
  ])
  tray.setContextMenu(menu)
}

function closeSnipWindow(restoreMain: boolean): void {
  const wasHid = snipHidMain
  snipHidMain = false
  snipSourceImage = null
  snipDisplayBounds = null
  if (snipWindow && !snipWindow.isDestroyed()) {
    snipWindow.close()
  }
  snipWindow = null
  if (restoreMain || wasHid) {
    focusMainWindow()
  }
}

async function startScreenSnip(hideMainFirst = false): Promise<boolean> {
  if (snipWindow && !snipWindow.isDestroyed()) {
    snipWindow.focus()
    return true
  }
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  const scaleFactor = display.scaleFactor || 1
  const physW = Math.max(1, Math.round(display.bounds.width * scaleFactor))
  const physH = Math.max(1, Math.round(display.bounds.height * scaleFactor))

  snipHidMain = false
  if (hideMainFirst && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.hide()
    snipHidMain = true
    await new Promise((r) => setTimeout(r, 150))
  }

  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: physW, height: physH },
    })
    const matched =
      sources.find((s) => s.display_id && s.display_id === String(display.id)) || sources[0]
    if (!matched || matched.thumbnail.isEmpty()) {
      if (snipHidMain) focusMainWindow()
      snipHidMain = false
      return false
    }

    snipSourceImage = matched.thumbnail
    snipDisplayBounds = display.bounds
    snipScaleFactor = scaleFactor

    snipWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      fullscreenable: false,
      backgroundColor: '#000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })
    snipWindow.setAlwaysOnTop(true, 'screen-saver')
    snipWindow.on('closed', () => {
      snipWindow = null
      snipSourceImage = null
    })
    await loadAppRoute(snipWindow, '/snip-overlay')
    snipWindow.focus()
    return true
  } catch {
    closeSnipWindow(true)
    return false
  }
}

function createTray(): void {
  if (tray) return
  tray = new Tray(buildTrayIcon())
  tray.on('click', () => focusMainWindow())
  tray.on('double-click', () => focusMainWindow())
  refreshTrayMenu()
}

async function createWindow() {
  const settings = loadSettings()
  const initBg = THEME_WINDOW_BG[normalizeTheme(settings.theme)]
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    title: '星页',
    icon: getAppIconPath(),
    backgroundColor: initBg,
    autoHideMenuBar: true,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('karo:window-maximized-changed', true)
  })
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('karo:window-maximized-changed', false)
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (devUrl && targetUrl.startsWith(devUrl)) return
    event.preventDefault()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  mainWindow.on('leave-full-screen', () => {
    if (!isImmersive) return
    isImmersive = false
    preImmersiveState = null
    mainWindow?.webContents.send('karo:immersive-changed', false)
    refreshTrayMenu()
  })

  mainWindow.on('close', (event) => {
    if (!isQuitting && loadSettings().closeToTray) {
      event.preventDefault()
      if (isImmersive) setImmersiveMode(false)
      mainWindow?.hide()
      return
    }
    if (!isQuitting) {
      isQuitting = true
      if (floatingWindow && !floatingWindow.isDestroyed()) {
        floatingWindow.destroy()
        floatingWindow = null
      }
    }
  })

  if (devUrl) {
    await mainWindow.loadURL(devUrl)
  } else {
    await mainWindow.loadFile(path.join(PROJECT_ROOT, 'dist', 'index.html'))
  }

  mainWindow.on('closed', () => {
    isImmersive = false
    preImmersiveState = null
    mainWindow = null
  })
}

function registerIpc() {
  ipcMain.handle('karo:get-status', () => sidecar?.getStatus() ?? null)
  ipcMain.handle('karo:get-settings', () => loadSettings())

  ipcMain.handle('karo:save-settings', async (_event, partial: Partial<DesktopSettings>, restartBackend = true) => {
    const next = saveSettings(partial)
    if (mainWindow && !mainWindow.isDestroyed() && partial.theme) {
      mainWindow.setBackgroundColor(THEME_WINDOW_BG[normalizeTheme(next.theme)])
    }
    let status = sidecar?.getStatus() ?? null
    if (restartBackend && sidecar) {
      status = await sidecar.start(next)
    }
    return { settings: next, status }
  })

  ipcMain.handle(
    'karo:window-control',
    (_e, action: 'minimize' | 'toggleMaximize' | 'close' | 'isMaximized') => {
      if (!mainWindow || mainWindow.isDestroyed()) return false
      if (action === 'minimize') {
        mainWindow.minimize()
        return true
      }
      if (action === 'toggleMaximize') {
        if (mainWindow.isMaximized()) mainWindow.unmaximize()
        else mainWindow.maximize()
        return mainWindow.isMaximized()
      }
      if (action === 'close') {
        mainWindow.close()
        return true
      }
      return mainWindow.isMaximized()
    }
  )

  ipcMain.handle('karo:restart-backend', async () => {
    if (!sidecar) return null
    return sidecar.start(loadSettings())
  })

  ipcMain.handle('karo:test-ai-config', async (_event, input: AiKeyTestInput) => {
    return testAiConfiguration(input)
  })

  ipcMain.handle('karo:open-data-dir', async () => {
    const dir = app.getPath('userData')
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle('karo:get-storage-info', () =>
    getStorageLocationInfo(app.getPath('userData'), DEFAULT_USER_DATA_DIR)
  )

  ipcMain.handle('karo:consume-local-storage-import', () =>
    consumeLocalStorageImport(app.getPath('userData'))
  )

  ipcMain.handle('karo:migrate-data-dir', async () => {
    const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
    const currentDir = app.getPath('userData')
    const picked = await dialog.showOpenDialog(owner!, {
      title: '选择星页新的数据存储目录',
      defaultPath: currentDir,
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: '选择此目录',
    })
    if (picked.canceled || !picked.filePaths?.[0]) {
      return { canceled: true }
    }

    const validation = validateMigrationTarget(currentDir, picked.filePaths[0])
    if (!validation.valid || !validation.resolvedDir) {
      return { canceled: false, error: validation.error || '目标目录无效' }
    }

    const targetDir = validation.resolvedDir
    let mode: 'migrate' | 'overwrite' | 'use-existing' = 'migrate'

    if (validation.hasExistingDb) {
      const box = await dialog.showMessageBox(owner!, {
        type: 'question',
        title: '目标目录已存在星页数据',
        message: `检测到「${targetDir}」中已有星页数据库，请选择处理方式：`,
        detail:
          '· 直接使用已有数据：直接切换到该目录，不覆盖其中记录；\n' +
          '· 用当前数据覆盖：先将目标目录原数据库自动备份为 .bak 文件，再迁移当前数据。',
        buttons: ['直接使用已有数据', '用当前数据覆盖迁移', '取消'],
        defaultId: 0,
        cancelId: 2,
      })
      if (box.response === 2) return { canceled: true }
      mode = box.response === 0 ? 'use-existing' : 'overwrite'
    } else {
      const rootNote = validation.appendedSubfolder
        ? `\n（为避免文件散落在磁盘根目录，已自动为你创建子目录：${targetDir}）`
        : ''
      const box = await dialog.showMessageBox(owner!, {
        type: 'question',
        title: '确认迁移数据位置',
        message: `确定将星页数据迁移到以下目录吗？`,
        detail: `${targetDir}${rootNote}\n\n星页会先安全停掉本地数据库服务、完整拷贝你的专注记录/笔记/错题/壁纸/学伴素材，校验无误后自动重启生效。`,
        buttons: ['确认迁移并重启', '取消'],
        defaultId: 0,
        cancelId: 1,
      })
      if (box.response !== 0) return { canceled: true }
    }

    let localStorageEntries: Array<[string, string]> | null = null
    if (mode !== 'use-existing' && mainWindow && !mainWindow.isDestroyed()) {
      try {
        const raw = await mainWindow.webContents.executeJavaScript(
          'JSON.stringify(Object.entries(window.localStorage))'
        )
        if (typeof raw === 'string') {
          const parsed: unknown = JSON.parse(raw)
          if (Array.isArray(parsed)) {
            localStorageEntries = parsed as Array<[string, string]>
          }
        }
      } catch {
        // non-fatal
      }
    }

    // 停掉后端释放 SQLite 文件句柄与 WAL 锁
    try {
      await sidecar?.stop()
    } catch {
      // continue
    }

    if (mode !== 'use-existing') {
      try {
        copyBusinessDataToTarget(currentDir, targetDir, {
          backupExistingTargetDb: mode === 'overwrite',
          localStorageEntries,
        })
      } catch (err) {
        // 迁移失败时恢复当前目录服务，确保原数据与当前会话零影响
        try {
          await sidecar?.start(loadSettings())
        } catch {
          // ignore
        }
        return {
          canceled: false,
          error: err instanceof Error ? err.message : '迁移数据时发生错误，已保留原目录',
        }
      }
    }

    writeStoragePointer(DEFAULT_USER_DATA_DIR, targetDir)

    try {
      await dndManager?.setEnabled(false)
    } catch {
      // ignore
    }
    globalShortcut.unregisterAll()

    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 180)

    return {
      canceled: false,
      migrated: true,
      mode,
      targetDir,
    }
  })

  ipcMain.handle('karo:save-json-file', async (_event, filename: string, content: string) => {
    const exportDir = path.join(app.getPath('userData'), 'exports')
    fs.mkdirSync(exportDir, { recursive: true })
    const baseName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_') || 'karo-export.json'
    const target = path.join(exportDir, baseName)
    fs.writeFileSync(target, content, 'utf8')
    await shell.showItemInFolder(target)
    return target
  })

  ipcMain.handle('karo:save-png-file', async (_event, filename: string, dataUrl: string) => {
    const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
    const exportDir = path.join(app.getPath('userData'), 'exports')
    fs.mkdirSync(exportDir, { recursive: true })
    const safeName =
      path.basename(filename || 'xingye-report.png').replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_') ||
      'xingye-report.png'
    const picked = await dialog.showSaveDialog(owner!, {
      title: '保存星页学习周报图片',
      defaultPath: path.join(exportDir, safeName),
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
    if (picked.canceled || !picked.filePath) return { canceled: true }
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '')
    fs.writeFileSync(picked.filePath, Buffer.from(base64, 'base64'))
    await shell.showItemInFolder(picked.filePath)
    return { canceled: false, path: picked.filePath }
  })

  // One-click ZIP Backup & Restore (with automatic weekly backups)
  ipcMain.handle('karo:backup-list', () => listBackups(app.getPath('userData')))

  ipcMain.handle('karo:backup-open-dir', async () => {
    const dir = getBackupsDir(app.getPath('userData'))
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle('karo:backup-create', async (_e, choosePath = false) => {
    const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
    const userDataDir = app.getPath('userData')
    let targetZipPath: string | undefined

    if (choosePath) {
      const now = new Date()
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
      const picked = await dialog.showSaveDialog(owner!, {
        title: '导出星页完整数据备份',
        defaultPath: path.join(getBackupsDir(userDataDir), `xingye-backup-${stamp}.zip`),
        filters: [{ name: '星页备份压缩包 (.zip)', extensions: ['zip'] }],
      })
      if (picked.canceled || !picked.filePath) return { canceled: true }
      targetZipPath = picked.filePath
    }

    try {
      // 停掉后端使 SQLite WAL 完整刷入主库，确保备份 100% 原子一致
      await sidecar?.stop()
      const record = createBackupArchive(userDataDir, {
        kind: 'manual',
        appVersion: app.getVersion(),
        targetZipPath,
      })
      await sidecar?.start(loadSettings())
      if (choosePath) {
        await shell.showItemInFolder(record.fullPath)
      }
      return { canceled: false, record, list: listBackups(userDataDir) }
    } catch (err) {
      try {
        await sidecar?.start(loadSettings())
      } catch {
        // ignore
      }
      return {
        canceled: false,
        error: err instanceof Error ? err.message : '创建备份失败',
      }
    }
  })

  ipcMain.handle('karo:backup-restore', async (_e, specifiedZipPath?: string) => {
    const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
    const userDataDir = app.getPath('userData')
    let zipPath = (specifiedZipPath || '').trim()

    if (!zipPath) {
      const picked = await dialog.showOpenDialog(owner!, {
        title: '选择星页数据备份文件 (.zip)',
        defaultPath: getBackupsDir(userDataDir),
        properties: ['openFile'],
        filters: [{ name: '星页备份压缩包 (.zip)', extensions: ['zip'] }],
      })
      if (picked.canceled || !picked.filePaths?.[0]) return { canceled: true }
      zipPath = picked.filePaths[0]
    }

    const check = validateBackupZip(zipPath)
    if (!check.valid) {
      return { canceled: false, error: check.error || '备份文件无效' }
    }

    const box = await dialog.showMessageBox(owner!, {
      type: 'warning',
      title: '确认从备份恢复星页数据',
      message: `确定从「${path.basename(zipPath)}」恢复数据吗？`,
      detail:
        `备份内含 ${check.fileCount ?? 0} 个业务文件（数据库 ${((check.dbBytes ?? 0) / 1024).toFixed(1)} KB）。\n\n` +
        '为确保数据万无一失，星页会先自动把当前数据另存一份 pre-restore 安全快照到 backups 目录，完成恢复后自动重启生效。',
      buttons: ['确认恢复并重启', '取消'],
      defaultId: 0,
      cancelId: 1,
    })
    if (box.response !== 0) return { canceled: true }

    try {
      await sidecar?.stop()
      const res = restoreBackupArchive(userDataDir, zipPath, app.getVersion())
      try {
        await dndManager?.setEnabled(false)
      } catch {
        // ignore
      }
      globalShortcut.unregisterAll()
      setTimeout(() => {
        app.relaunch()
        app.exit(0)
      }, 180)
      return {
        canceled: false,
        restored: true,
        restoredFiles: res.restoredFiles,
        preRestoreFilename: res.preRestoreBackup?.filename,
      }
    } catch (err) {
      try {
        await sidecar?.start(loadSettings())
      } catch {
        // ignore
      }
      return {
        canceled: false,
        error: err instanceof Error ? err.message : '恢复备份失败，已保留原数据',
      }
    }
  })

  // Auto-Updater (GitHub Releases via electron-updater)
  ipcMain.handle('karo:updater-get-state', () => updater?.getState() ?? null)
  ipcMain.handle('karo:updater-check', async () => updater?.checkForUpdates(false) ?? null)
  ipcMain.handle('karo:updater-download', async () => updater?.downloadUpdate() ?? null)
  ipcMain.handle('karo:updater-install', () => {
    if (!updater) return false
    updater.installAndRestart(async () => {
      isQuitting = true
      globalShortcut.unregisterAll()
      try {
        await dndManager?.dispose()
      } catch {
        // ignore
      }
      try {
        await sidecar?.stop()
      } catch {
        // ignore
      }
    })
    return true
  })

  // Immersive Full-Screen
  ipcMain.handle('karo:immersive-set', (_e, enable: boolean) => setImmersiveMode(Boolean(enable)))
  ipcMain.handle('karo:immersive-get', () => isImmersive)

  // Floating Mini Timer & Tray Sync
  ipcMain.handle('karo:floating-toggle', (_e, show?: boolean) => toggleFloatingTimer(show))
  ipcMain.handle('karo:floating-status', () =>
    Boolean(floatingWindow && !floatingWindow.isDestroyed() && floatingWindow.isVisible())
  )
  ipcMain.handle('karo:focus-main', () => focusMainWindow())

  ipcMain.on('karo:timer-state-sync', (_e, state: SyncedTimerState) => {
    lastTimerState = state
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.webContents.send('karo:timer-state-sync', state)
    }
    refreshTrayMenu()
  })

  ipcMain.on('karo:timer-command', (_e, cmd: TimerCommandPayload) => {
    if (cmd.action === 'focusMain') {
      focusMainWindow()
      return
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('karo:timer-command', cmd)
    }
  })

  // Windows Per-Process DND
  ipcMain.handle('karo:dnd-get-status', () =>
    dndManager
      ? dndManager.getStatus()
      : { enabled: false, supported: process.platform === 'win32', platform: process.platform, mutedApps: [] }
  )
  ipcMain.handle('karo:dnd-set-enabled', async (_e, enable: boolean) => {
    if (!dndManager) {
      return { enabled: false, supported: false, platform: process.platform, mutedApps: [] }
    }
    const status = await dndManager.setEnabled(Boolean(enable))
    refreshTrayMenu()
    return status
  })

  ipcMain.handle('karo:snip-start', (_e, hideMainFirst = true) =>
    startScreenSnip(Boolean(hideMainFirst))
  )
  ipcMain.handle('karo:snip-get-screenshot', () => {
    if (!snipSourceImage) return null
    return { dataUrl: snipSourceImage.toDataURL() }
  })
  ipcMain.handle('karo:snip-cancel', () => {
    closeSnipWindow(false)
    return true
  })
  ipcMain.handle(
    'karo:snip-confirm',
    (_e, rect: { x: number; y: number; width: number; height: number }) => {
      if (!snipSourceImage || !snipDisplayBounds) {
        closeSnipWindow(true)
        return false
      }
      const imgSize = snipSourceImage.getSize()
      const sx = imgSize.width / Math.max(1, snipDisplayBounds.width)
      const sy = imgSize.height / Math.max(1, snipDisplayBounds.height)
      const x = Math.max(0, Math.min(imgSize.width - 1, Math.round(rect.x * sx)))
      const y = Math.max(0, Math.min(imgSize.height - 1, Math.round(rect.y * sy)))
      const w = Math.max(1, Math.min(imgSize.width - x, Math.round(rect.width * sx)))
      const h = Math.max(1, Math.min(imgSize.height - y, Math.round(rect.height * sy)))
      const cropped = snipSourceImage.crop({ x, y, width: w, height: h })
      const dataUrl = `data:image/png;base64,${cropped.toPNG().toString('base64')}`

      closeSnipWindow(true)
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('karo:snip-captured', { dataUrl })
      }
      return true
    }
  )

  registerMediaIpc(RESOURCES_ROOT, app.getPath('userData'))
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    focusMainWindow()
  })

  app.whenReady().then(async () => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.xingye.study')
    }
    const userDataDir = app.getPath('userData')
    registerMediaProtocol(RESOURCES_ROOT, userDataDir)
    registerIpc()

    dndManager = new DndManager({
      recoveryFilePath: path.join(userDataDir, 'dnd-recovery.json'),
      getExcludePids: () => {
        const pids = [process.pid]
        try {
          for (const m of app.getAppMetrics()) {
            if (m.pid) pids.push(m.pid)
          }
        } catch {
          // ignore
        }
        return pids
      },
      onStatusChanged: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('karo:dnd-changed', status)
        }
        refreshTrayMenu()
      },
    })
    void dndManager.recoverStaleSessions().catch(() => {})

    // 启动期在 SQLite 尚未加锁前检查每周自动备份（若满 7 天自动创建并最多保留 5 份）
    try {
      runWeeklyAutoBackupIfDue(userDataDir, app.getVersion())
    } catch {
      // non-fatal: never block startup
    }

    sidecar = new FlaskSidecar(PROJECT_ROOT, userDataDir, {
      isPackaged: app.isPackaged,
      resourcesRoot: RESOURCES_ROOT,
    })
    await sidecar.start(loadSettings())
    await createWindow()
    createTray()

    updater = new DesktopUpdater({
      onStateChanged: (st) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('karo:updater-state-changed', st)
        }
      },
    })
    updater.init()
    try {
      globalShortcut.register('CommandOrControl+Shift+Q', () => {
        void startScreenSnip(false)
      })
    } catch {
      // ignore hotkey conflict
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (isQuitting || !loadSettings().closeToTray)) {
      app.quit()
    }
  })

  let cleanupStarted = false
  app.on('before-quit', (event) => {
    isQuitting = true
    if (cleanupStarted) return
    cleanupStarted = true
    event.preventDefault()

    globalShortcut.unregisterAll()
    updater?.dispose()
    if (snipWindow && !snipWindow.isDestroyed()) {
      snipWindow.destroy()
      snipWindow = null
    }
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.destroy()
      floatingWindow = null
    }

    const dndClean = dndManager ? dndManager.dispose().catch(() => {}) : Promise.resolve()
    const sidecarClean = sidecar ? sidecar.stop().catch(() => {}) : Promise.resolve()
    const timeout = new Promise<void>((r) => setTimeout(r, 3500))

    void Promise.race([Promise.all([dndClean, sidecarClean]), timeout]).finally(() => {
      app.quit()
    })
  })
}
