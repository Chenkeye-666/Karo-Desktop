import { app, BrowserWindow, ipcMain, safeStorage, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_SETTINGS, DesktopSettings, FlaskSidecar } from './sidecar'

const PROJECT_ROOT = path.resolve(__dirname, '..')
let mainWindow: BrowserWindow | null = null
let sidecar: FlaskSidecar | null = null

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
    // fallback below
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
      theme: parsed?.theme === 'light' ? 'light' : 'dark',
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function saveSettings(partial: Partial<DesktopSettings>): DesktopSettings {
  const merged: DesktopSettings = {
    ...loadSettings(),
    ...partial,
  }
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

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    title: 'Karo — 个人 AI 学习工作台',
    backgroundColor: '#0f1120',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  // 安全与体验护栏：阻止拖拽 PDF/图片偏出投放区时把整个客户端导航成文件浏览器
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

  if (devUrl) {
    await mainWindow.loadURL(devUrl)
  } else {
    await mainWindow.loadFile(path.join(PROJECT_ROOT, 'dist', 'index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function registerIpc() {
  ipcMain.handle('karo:get-status', () => {
    return sidecar?.getStatus() ?? null
  })

  ipcMain.handle('karo:get-settings', () => {
    return loadSettings()
  })

  ipcMain.handle('karo:save-settings', async (_event, partial: Partial<DesktopSettings>, restartBackend = true) => {
    const next = saveSettings(partial)
    let status = sidecar?.getStatus() ?? null
    if (restartBackend && sidecar) {
      status = await sidecar.start(next)
    }
    return { settings: next, status }
  })

  ipcMain.handle('karo:restart-backend', async () => {
    if (!sidecar) return null
    return sidecar.start(loadSettings())
  })

  ipcMain.handle('karo:open-data-dir', async () => {
    const dir = app.getPath('userData')
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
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
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    registerIpc()
    sidecar = new FlaskSidecar(PROJECT_ROOT, app.getPath('userData'))
    await sidecar.start(loadSettings())
    await createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  let isQuitting = false
  app.on('before-quit', (event) => {
    if (isQuitting || !sidecar) return
    isQuitting = true
    event.preventDefault()
    void sidecar.stop().finally(() => {
      app.quit()
    })
  })
}
