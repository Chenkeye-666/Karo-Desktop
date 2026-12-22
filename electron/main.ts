import { app, BrowserWindow, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_SETTINGS, DesktopSettings, FlaskSidecar } from './sidecar'

const PROJECT_ROOT = path.resolve(__dirname, '..')
let mainWindow: BrowserWindow | null = null
let sidecar: FlaskSidecar | null = null

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'desktop-settings.json')
}

function loadSettings(): DesktopSettings {
  const filePath = getSettingsPath()
  try {
    if (!fs.existsSync(filePath)) return { ...DEFAULT_SETTINGS }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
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
  const filePath = getSettingsPath()
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(merged, null, 2), 'utf8')
  return merged
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    title: 'Karo — 个人 AI 学习工作台',
    backgroundColor: '#121324',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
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
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_')
    const target = path.join(exportDir, safeName)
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
