import { app } from 'electron'
import { autoUpdater, type ProgressInfo, type UpdateInfo } from 'electron-updater'

export type UpdaterStatus =
  | 'idle'
  | 'unsupported'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdaterState {
  status: UpdaterStatus
  currentVersion: string
  availableVersion: string | null
  releaseNotes: string | null
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
  message: string
  checkedAt: string | null
}

function formatReleaseNotes(raw: UpdateInfo['releaseNotes']): string | null {
  if (!raw) return null
  if (typeof raw === 'string') return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400) || null
  if (Array.isArray(raw)) {
    const joined = raw
      .map((item) => (typeof item?.note === 'string' ? item.note : ''))
      .filter(Boolean)
      .join(' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return joined.slice(0, 400) || null
  }
  return null
}

export class DesktopUpdater {
  private state: UpdaterState
  private readonly onStateChanged?: (state: UpdaterState) => void
  private initialized = false
  private startupTimer: NodeJS.Timeout | null = null

  constructor(options?: { onStateChanged?: (state: UpdaterState) => void }) {
    this.onStateChanged = options?.onStateChanged
    const currentVersion = app.getVersion()
    this.state = app.isPackaged
      ? {
          status: 'idle',
          currentVersion,
          availableVersion: null,
          releaseNotes: null,
          percent: 0,
          transferred: 0,
          total: 0,
          bytesPerSecond: 0,
          message: `当前版本 v${currentVersion}`,
          checkedAt: null,
        }
      : {
          status: 'unsupported',
          currentVersion,
          availableVersion: null,
          releaseNotes: null,
          percent: 0,
          transferred: 0,
          total: 0,
          bytesPerSecond: 0,
          message: `当前为开发模式 (v${currentVersion})，安装打包版后自动启用在线更新`,
          checkedAt: null,
        }
  }

  public getState(): UpdaterState {
    return { ...this.state }
  }

  private patchState(patch: Partial<UpdaterState>): UpdaterState {
    this.state = { ...this.state, ...patch }
    this.onStateChanged?.(this.getState())
    return this.getState()
  }

  public init(): void {
    if (this.initialized || !app.isPackaged) return
    this.initialized = true

    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false

    autoUpdater.on('checking-for-update', () => {
      this.patchState({
        status: 'checking',
        message: '正在检查星页新版本…',
      })
    })

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      this.patchState({
        status: 'available',
        availableVersion: info.version,
        releaseNotes: formatReleaseNotes(info.releaseNotes),
        percent: 0,
        checkedAt: new Date().toISOString(),
        message: `发现新版本 v${info.version}，点击即可下载升级`,
      })
    })

    autoUpdater.on('update-not-available', () => {
      this.patchState({
        status: 'not-available',
        availableVersion: null,
        releaseNotes: null,
        percent: 0,
        checkedAt: new Date().toISOString(),
        message: `已是最新版本 (v${this.state.currentVersion})`,
      })
    })

    autoUpdater.on('download-progress', (p: ProgressInfo) => {
      const pct = Math.max(0, Math.min(100, Math.round(p.percent)))
      this.patchState({
        status: 'downloading',
        percent: pct,
        transferred: p.transferred,
        total: p.total,
        bytesPerSecond: p.bytesPerSecond,
        message: `正在下载更新包 ${pct}%`,
      })
    })

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      this.patchState({
        status: 'downloaded',
        availableVersion: info.version,
        releaseNotes: formatReleaseNotes(info.releaseNotes) ?? this.state.releaseNotes,
        percent: 100,
        message: `新版本 v${info.version} 已下载完成，重启星页即可生效`,
      })
    })

    autoUpdater.on('error', (err: Error) => {
      const raw = err?.message || '检查更新失败'
      const friendly = /404|Cannot find latest\.yml|ENOTFOUND|ERR_INTERNET_DISCONNECTED|ETIMEDOUT/i.test(raw)
        ? '暂时无法连接更新服务器（可能尚未发布新版或网络未连通）'
        : `检查更新遇到问题：${raw.slice(0, 120)}`
      this.patchState({
        status: 'error',
        checkedAt: new Date().toISOString(),
        message: friendly,
      })
    })

    // 启动 6 秒后静默检查一次，避免阻塞主窗口和后端启动
    this.startupTimer = setTimeout(() => {
      void this.checkForUpdates(true)
    }, 6000)
  }

  public async checkForUpdates(silent = false): Promise<UpdaterState> {
    if (!app.isPackaged) {
      return this.getState()
    }
    this.init()
    if (this.state.status === 'checking' || this.state.status === 'downloading') {
      return this.getState()
    }
    try {
      await autoUpdater.checkForUpdates()
    } catch (err) {
      if (silent) {
        // 静默检查失败不打扰用户，回到 idle 保持界面清爽
        this.patchState({
          status: 'idle',
          message: `当前版本 v${this.state.currentVersion}`,
        })
      } else {
        const msg = err instanceof Error ? err.message : '检查更新失败'
        this.patchState({
          status: 'error',
          checkedAt: new Date().toISOString(),
          message: /404|Cannot find latest\.yml|ENOTFOUND|ETIMEDOUT/i.test(msg)
            ? '暂时无法连接更新服务器（尚未发布线上 Release 或当前网络不可达）'
            : `检查更新失败：${msg.slice(0, 120)}`,
        })
      }
    }
    return this.getState()
  }

  public async downloadUpdate(): Promise<UpdaterState> {
    if (!app.isPackaged) return this.getState()
    if (this.state.status === 'downloading' || this.state.status === 'downloaded') {
      return this.getState()
    }
    try {
      this.patchState({ status: 'downloading', percent: 0, message: '正在开始下载更新包…' })
      await autoUpdater.downloadUpdate()
    } catch (err) {
      this.patchState({
        status: 'error',
        message: `下载更新失败：${err instanceof Error ? err.message.slice(0, 120) : '未知错误'}`,
      })
    }
    return this.getState()
  }

  public installAndRestart(beforeInstall?: () => Promise<void>): void {
    if (!app.isPackaged || this.state.status !== 'downloaded') return
    const runInstall = () => {
      autoUpdater.quitAndInstall(false, true)
    }
    if (beforeInstall) {
      void beforeInstall().finally(runInstall)
    } else {
      runInstall()
    }
  }

  public dispose(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
  }
}
